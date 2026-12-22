//! Notices when the interface stops working and brings it back.
//!
//! The WebView runs in processes of its own. When one of them dies or hangs,
//! the app keeps running behind a dark window that takes no input. A thread
//! asks the page from time to time whether the interface is on screen; after
//! several bad answers in a row it reloads the page and, if that is not
//! enough, restarts the app. What was open comes back from disk (tab session,
//! HAR recording).
//!
//! Only a visible window is checked: a hidden or minimized one may have its
//! page suspended by the system. An interface that never came up is left
//! alone, since reloading would only repeat the failure.

use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, SystemTime};

use tauri::{AppHandle, Manager, Runtime, WebviewWindow};

use crate::window_state::MAIN_WINDOW;

const PROBE_INTERVAL: Duration = Duration::from_secs(3);
/// How long the page, or the app's main thread, has to answer.
const ANSWER_TIMEOUT: Duration = Duration::from_secs(5);

/// `alive` once React has something on screen. The error page a WebView shows
/// in place of a page whose process died has no `#root`.
const PROBE_SCRIPT: &str =
    "document.getElementById('root')?.childElementCount > 0 ? 'alive' : 'blank'";

/// A page that answers without the interface is broken for good (about 9 s).
const BLANK_LIMIT: u32 = 3;
/// A page that does not answer may only be busy, so it gets longer (about 32 s).
const SILENT_LIMIT: u32 = 4;
/// Bad answers tolerated while a reloaded page starts.
const RELOAD_LIMIT: u32 = 6;
/// Reloads that worked, close to each other, before restarting instead.
const MAX_RELOADS: u32 = 2;
/// Good answers in a row after which earlier reloads are forgotten (10 min).
const HEALTHY_PROBES: u32 = 200;

/// Written before a restart, so one that does not help is not repeated.
const RESTART_MARKER: &str = "webview-restart";
const RESTART_COOLDOWN: Duration = Duration::from_secs(10 * 60);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Answer {
    Alive,
    /// The page answered, but the interface is not on it.
    Blank,
    Silent,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Action {
    Wait,
    Reload,
    Restart,
}

/// Decides what to do from the sequence of answers.
#[derive(Debug, Default)]
struct Watchdog {
    /// The interface came up at least once.
    started: bool,
    /// A reload was asked for and the interface is not back yet.
    reloading: bool,
    blank: u32,
    silent: u32,
    healthy: u32,
    reloads: u32,
}

impl Watchdog {
    fn observe(&mut self, answer: Answer) -> Action {
        match answer {
            Answer::Alive => {
                self.started = true;
                self.reloading = false;
                self.blank = 0;
                self.silent = 0;
                self.healthy += 1;
                if self.healthy >= HEALTHY_PROBES {
                    self.reloads = 0;
                }
                return Action::Wait;
            }
            _ if !self.started => return Action::Wait,
            Answer::Blank => {
                self.blank += 1;
                // It answered: whatever kept it busy is over.
                self.silent = 0;
            }
            Answer::Silent => self.silent += 1,
        }
        self.healthy = 0;
        let failed = if self.reloading {
            self.blank + self.silent >= RELOAD_LIMIT
        } else {
            self.blank >= BLANK_LIMIT || self.silent >= SILENT_LIMIT
        };
        if !failed {
            return Action::Wait;
        }
        self.blank = 0;
        self.silent = 0;
        // A page that did not come back will not answer to another reload.
        if self.reloading || self.reloads >= MAX_RELOADS {
            return Action::Restart;
        }
        self.reloads += 1;
        self.reloading = true;
        Action::Reload
    }
}

/// Watches the main window until it closes.
pub fn spawn<R: Runtime>(app: &AppHandle<R>, app_data_dir: PathBuf) {
    let app = app.clone();
    let spawned = std::thread::Builder::new()
        .name("alcy-webview-watchdog".to_string())
        .spawn(move || watch(&app, &app_data_dir));
    if spawned.is_err() {
        log::warn!(target: "alcy::webview", "interface watchdog failed to start");
    }
}

fn watch<R: Runtime>(app: &AppHandle<R>, app_data_dir: &Path) {
    let mut watchdog = Watchdog::default();
    loop {
        std::thread::sleep(PROBE_INTERVAL);
        let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
            return;
        };
        if !is_on_screen(app, &window) {
            continue;
        }
        let answer = probe(&window);
        match watchdog.observe(answer) {
            Action::Wait => {}
            Action::Reload => {
                log::error!(
                    target: "alcy::webview",
                    "the interface stopped working ({answer:?}); reloading it"
                );
                if let Err(error) = window.reload() {
                    log::error!(target: "alcy::webview", "reload failed: {error}");
                }
            }
            Action::Restart => {
                if !may_restart(&app_data_dir.join(RESTART_MARKER)) {
                    log::error!(
                        target: "alcy::webview",
                        "the interface is still not working after a restart; giving up"
                    );
                    return;
                }
                log::error!(
                    target: "alcy::webview",
                    "the interface keeps failing ({answer:?}); restarting the app"
                );
                app.request_restart();
                return;
            }
        }
    }
}

/// Whether the window is visible, asked on the main thread. No answer means
/// the app itself is busy, which says nothing about the page.
fn is_on_screen<R: Runtime>(app: &AppHandle<R>, window: &WebviewWindow<R>) -> bool {
    let (sender, receiver) = mpsc::channel();
    let window = window.clone();
    let asked = app.run_on_main_thread(move || {
        let on_screen =
            window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(true);
        let _ = sender.send(on_screen);
    });
    asked.is_ok() && receiver.recv_timeout(ANSWER_TIMEOUT).unwrap_or(false)
}

fn probe<R: Runtime>(window: &WebviewWindow<R>) -> Answer {
    let (sender, receiver) = mpsc::channel();
    let asked = window.eval_with_callback(PROBE_SCRIPT, move |answer| {
        let _ = sender.send(answer);
    });
    if asked.is_err() {
        return Answer::Silent;
    }
    match receiver.recv_timeout(ANSWER_TIMEOUT) {
        // The answer is JSON: `"alive"`. A dead process answers nothing or an
        // empty text, depending on the platform.
        Ok(answer) if answer.contains("alive") => Answer::Alive,
        Ok(_) => Answer::Blank,
        Err(_) => Answer::Silent,
    }
}

/// Records the restart about to happen, unless one just happened. Without the
/// record a restart could repeat forever, so failing to write it refuses too.
fn may_restart(marker: &Path) -> bool {
    let recent = std::fs::metadata(marker)
        .and_then(|metadata| metadata.modified())
        .is_ok_and(|modified| {
            SystemTime::now()
                .duration_since(modified)
                .map_or(true, |age| age < RESTART_COOLDOWN)
        });
    !recent && std::fs::write(marker, []).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn started() -> Watchdog {
        let mut watchdog = Watchdog::default();
        assert_eq!(watchdog.observe(Answer::Alive), Action::Wait);
        watchdog
    }

    /// Actions other than waiting, with the number of answers each one took.
    fn actions(watchdog: &mut Watchdog, answer: Answer, count: u32) -> Vec<(u32, Action)> {
        (1..=count)
            .map(|index| (index, watchdog.observe(answer)))
            .filter(|(_, action)| *action != Action::Wait)
            .collect()
    }

    #[test]
    fn a_blank_interface_is_reloaded_and_then_the_app_restarts() {
        let mut watchdog = started();

        assert_eq!(
            actions(&mut watchdog, Answer::Blank, 9),
            [(3, Action::Reload), (9, Action::Restart)]
        );
    }

    #[test]
    fn a_silent_page_gets_longer_before_it_is_reloaded() {
        let mut watchdog = started();

        assert_eq!(
            actions(&mut watchdog, Answer::Silent, 4),
            [(4, Action::Reload)]
        );
    }

    #[test]
    fn a_page_that_answers_again_was_only_busy() {
        let mut watchdog = started();

        for _ in 0..10 {
            assert!(actions(&mut watchdog, Answer::Silent, SILENT_LIMIT - 1).is_empty());
            assert_eq!(watchdog.observe(Answer::Alive), Action::Wait);
        }
    }

    #[test]
    fn an_interface_that_never_started_is_left_alone() {
        let mut watchdog = Watchdog::default();

        assert!(actions(&mut watchdog, Answer::Blank, 50).is_empty());
        assert!(actions(&mut watchdog, Answer::Silent, 50).is_empty());
    }

    #[test]
    fn repeated_crashes_restart_the_app_unless_it_stayed_healthy_between_them() {
        let mut watchdog = started();
        for _ in 0..MAX_RELOADS {
            assert_eq!(
                actions(&mut watchdog, Answer::Blank, BLANK_LIMIT),
                [(BLANK_LIMIT, Action::Reload)]
            );
            watchdog.observe(Answer::Alive);
        }
        assert!(actions(&mut watchdog, Answer::Alive, HEALTHY_PROBES).is_empty());
        assert_eq!(
            actions(&mut watchdog, Answer::Blank, BLANK_LIMIT),
            [(BLANK_LIMIT, Action::Reload)]
        );
        watchdog.observe(Answer::Alive);
        actions(&mut watchdog, Answer::Blank, BLANK_LIMIT);
        watchdog.observe(Answer::Alive);

        assert_eq!(
            actions(&mut watchdog, Answer::Blank, BLANK_LIMIT),
            [(BLANK_LIMIT, Action::Restart)]
        );
    }

    #[test]
    fn a_restart_is_not_repeated_right_away() {
        let dir = tempfile::tempdir().unwrap();
        let marker = dir.path().join(RESTART_MARKER);

        assert!(may_restart(&marker));
        assert!(!may_restart(&marker));

        let file = std::fs::File::options().write(true).open(&marker).unwrap();
        file.set_modified(SystemTime::now() - RESTART_COOLDOWN - Duration::from_secs(1))
            .unwrap();
        assert!(may_restart(&marker));
        assert!(!may_restart(&dir.path().join("missing").join("marker")));
    }
}
