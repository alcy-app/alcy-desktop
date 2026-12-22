mod commands;
mod logging;
mod mock_runtime;
mod webview_watchdog;
mod window_state;

use alcy_agent::AgentHttpClient;
use alcy_app::UsageHub;
use alcy_graphql::ReqwestGraphqlExecutor;
use alcy_platform::KeyringCredentialStore;
use alcy_rest::ReqwestRestExecutor;
use alcy_storage::{
    ApiDocsStore, CustomCaCertificateStore, GeneralSettingsStore, GitIdentityStore,
    HarSessionStore, LocalSecrets, ProxySettingsStore, RecentWorkspacesStore, SchemaStore,
    ScriptTrustStore, SecuritySettingsStore, TlsSettingsStore, UpdateSettingsStore,
    UsagePreferencesStore,
};
use commands::agent::{
    AgentPaths, AgentRuns, cancel_agent_turn, clear_agent_api_key, compact_agent_session,
    delete_agent_session, get_agent_settings, list_agent_models, list_agent_sessions,
    load_agent_session, save_agent_settings, set_agent_api_key, start_agent_turn,
    submit_agent_tool_result,
};
use commands::api_docs::get_request_docs;
use commands::app_logs::{AppLogLocation, write_frontend_logs};
use commands::body_files::{
    check_body_files, clear_body_file_grants, copy_body_file_into_workspace,
    count_body_file_grants, pick_body_file,
};
use commands::cancel_flow::cancel_flow;
use commands::cancel_graphql_request::cancel_graphql_request;
use commands::cancel_load_flow::cancel_load_flow;
use commands::collections::{
    PreparedImports, commit_prepared_import, discard_prepared_import, expand_import_paths,
    export_collections, get_prepared_import_script, import_collections,
    import_collections_from_text, import_collections_from_url, list_collections,
    prepare_import_from_path, prepare_import_from_text, prepare_import_from_url, save_collections,
    serialize_collections,
};
use commands::custom_ca_certificates::{
    add_custom_ca_certificate, apply_saved_custom_ca_certificates, list_custom_ca_certificates,
    remove_custom_ca_certificate,
};
use commands::documentation::{DocumentationState, cancel_documentation_job, documentation};
use commands::environments::{list_environments, save_environments};
use commands::execute_collection_run::{
    CollectionRunOutputs, cancel_collection_run, execute_collection_run, get_collection_run_output,
    get_collection_run_request_body, preview_iteration_data,
};
use commands::execute_flow::execute_flow;
use commands::execute_graphql_request::execute_graphql_request;
use commands::execute_load_flow::execute_load_flow;
use commands::execute_rest_request::execute_rest_request;
use commands::execution_registry::ExecutionRegistry;
use commands::export_collection_run_report::export_collection_run_report;
use commands::export_flow::{export_flow, preview_flow_export};
use commands::export_har::export_har;
use commands::export_png::export_png;
use commands::export_webclient::{export_webclient, preview_webclient_export};
use commands::flow_execution_registry::FlowExecutionRegistry;
use commands::flow_human_input::{list_flow_form_options, submit_flow_form};
use commands::flow_run_outputs::{FlowRunOutputs, get_flow_node_output, release_flow_run};
use commands::flows::{check_flow, list_flows, save_flows};
use commands::general_settings::{
    HistoryPreferencesState, apply_saved_general_settings, get_general_settings,
    is_previous_install, save_general_settings,
};
use commands::get_load_run_history::{get_load_run_history, get_load_run_samples};
use commands::grpc::{
    GrpcCalls, GrpcSchemaCache, close_grpc_send, execute_grpc_request, load_grpc_schema,
    send_grpc_message,
};
use commands::har_session::{
    clear_har_session, open_har_session, read_interrupted_har_session,
    resolve_interrupted_har_session, write_har_session,
};
use commands::history::{
    get_collection_run_history, get_flow_run_history, get_history_entry, list_history,
};
use commands::import_fetcher::ImportFetcher;
use commands::import_flow::{analyze_flow_import, import_flow};
use commands::inspect_flow_output::{
    FlowOutputQueries, cancel_flow_output_query, inspect_flow_node_output,
};
use commands::inspect_load_dataset::inspect_load_dataset;
use commands::load_dataset_assets::copy_load_dataset_asset;
use commands::load_schema::load_schema;
use commands::load_test_import::{analyze_load_test_import, commit_load_test_import};
use commands::local_git::{
    LocalGitProvider, abort_git_merge, clone_git_workspace, create_git_branch, delete_git_branch,
    fetch_git_remote, finish_git_merge, get_git_commit_changes, get_git_history, get_git_identity,
    get_git_state, inspect_workspace_folder, merge_git_branch, pull_git_remote, push_git_remote,
    restore_git_file, save_git_identity, set_git_remote, switch_git_branch, trust_git_folder,
};
use commands::mcp_server::{
    McpServerState, attach_mcp_bridge, detach_mcp_bridge, get_mcp_server_connection,
    get_mcp_server_status, regenerate_mcp_server_token, save_mcp_server_settings,
};
use commands::mock_servers::{
    MockServerRuntime, clear_mock_calls, delete_mock_server, get_mock_server, list_mock_calls,
    list_mock_servers, save_mock_server, start_mock_server, stop_mock_server, validate_mock_server,
};
use commands::notify_when_unfocused::notify_when_unfocused;
use commands::open_external_url::open_external_url;
use commands::picked_paths::{PickedPaths, pick_paths, record_dropped_paths};
use commands::preview_load_flow::preview_load_flow;
use commands::proxy_settings::{
    ProxyApplyState, apply_saved_settings, get_proxy_settings, save_proxy_settings,
    test_proxy_settings,
};
use commands::read_har_archive::read_har_archive;
use commands::read_response_body_chunk::read_response_body_chunk;
use commands::release_response_body::release_response_body;
use commands::remote_command::RemoteHttpClients;
use commands::remote_content_cache::VersionControlCaches;
use commands::response_body_cache::ResponseBodyCache;
use commands::save_response_body::save_response_body;
use commands::script_trust::{
    get_workspace_script_trust, set_collection_script_trust, set_workspace_script_trust,
};
use commands::security_settings::{get_security_settings, save_security_settings};
use commands::send_history::{compare_request_sends, list_request_sends, set_send_baseline};
use commands::session_cookies::{
    SessionCookies, clear_session_cookies, delete_session_cookie, list_session_cookies,
};
use commands::tab_session::{load_tab_session, save_tab_session};
use commands::tls_settings::{apply_saved_tls_settings, get_tls_settings, save_tls_settings};
use commands::updates::{
    PendingUpdate, cancel_update_operation, check_for_update, download_update, get_update_settings,
    install_update_and_restart, set_update_check_on_startup, set_update_include_prereleases,
};
use commands::usage_events::{
    USAGE_SHUTDOWN_DEADLINE, activate_usage_events, get_usage_events_status,
    list_recent_usage_events, record_usage_event, set_usage_events_enabled,
};
use commands::value_monitors::{evaluate_value_monitors, list_value_monitors, save_value_monitors};
use commands::version_control::{
    VersionControlFiles, cancel_version_control_operation, commit_and_push, discard_changes,
    get_file_diff, get_local_version_status, get_structured_file_changes, get_version_status,
    get_workspace_link, link_workspace, preview_conflict_resolution, preview_pull_changes,
    pull_changes, resolve_conflict, unlink_workspace, version_environments,
};
use commands::websocket::{
    WebSocketSessions, close_websocket, execute_websocket_request, send_websocket_message,
};
use commands::workspace_operation_coordinator::WorkspaceOperationCoordinator;
use commands::workspace_roots::{WorkspaceRoots, guard_workspace_roots};
use commands::workspaces::{
    create_workspace, get_workspace_file_stamps, get_workspace_removal_options,
    list_recent_workspaces, open_workspace, open_workspace_folder, remove_workspace,
    rename_workspace, rename_workspace_folder,
};
use tauri::Manager;

/// Wrap the generated handler to log each invoked command name
/// through logging::log_invoke.
fn log_invocations<R: tauri::Runtime>(
    handler: impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static,
) -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
    move |invoke| {
        logging::log_invoke(invoke.message.command());
        handler(invoke)
    }
}

type ExtensionInvoke = Box<dyn Fn(tauri::ipc::Invoke) -> bool + Send + Sync>;
type ExtensionSetup =
    Box<dyn FnOnce(&mut tauri::App) -> Result<(), Box<dyn std::error::Error>> + Send>;

/// Additions a downstream build plugs into the app (see `run_with`): commands
/// of its own, invoked like the app's, and setup that runs after the app's.
pub struct Extension {
    /// Commands handled by `invoke`; they take precedence over the app's.
    /// They stay out of the app's IPC log: `invoke` logs what it needs.
    pub commands: &'static [&'static str],
    pub invoke: ExtensionInvoke,
    pub setup: ExtensionSetup,
}

/// Index of the extension that handles `command`, if any.
fn extension_for(extension_commands: &[&[&str]], command: &str) -> Option<usize> {
    extension_commands
        .iter()
        .position(|commands| commands.contains(&command))
}

/// Sends the extensions' commands to them and everything else to the app.
fn with_extension_commands(
    extension_commands: Vec<&'static [&'static str]>,
    extension_invokes: Vec<ExtensionInvoke>,
    app_commands: impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static,
) -> impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
    move |invoke| {
        let command = invoke.message.command();
        match extension_for(&extension_commands, command) {
            Some(index) => extension_invokes[index](invoke),
            None => app_commands(invoke),
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    run_with(Vec::new());
}

/// Runs the app with the given extensions.
pub fn run_with(extensions: Vec<Extension>) {
    let mut extension_commands = Vec::new();
    let mut extension_invokes = Vec::new();
    let mut extension_setups = Vec::new();
    for extension in extensions {
        extension_commands.push(extension.commands);
        extension_invokes.push(extension.invoke);
        extension_setups.push(extension.setup);
    }

    let context = tauri::generate_context!();
    // Usage events (spec 0142): dormant unless an extension registers a sink
    // in its setup and the interface activates the hub.
    let usage = UsageHub::new(
        context.package_info().version.to_string(),
        std::env::consts::OS,
    );

    tauri::Builder::default()
        .manage(usage.clone())
        .manage(alcy_app::DocumentThemes::default())
        .manage(ExecutionRegistry::default())
        .manage(GrpcSchemaCache::default())
        .manage(GrpcCalls::default())
        .manage(WebSocketSessions::default())
        .manage(WorkspaceOperationCoordinator::default())
        .manage(FlowExecutionRegistry::default())
        .manage(FlowRunOutputs::default())
        .manage(FlowOutputQueries::default())
        .manage(CollectionRunOutputs::default())
        .manage(ReqwestGraphqlExecutor::new())
        .manage(ReqwestRestExecutor::new())
        .manage(HistoryPreferencesState::default())
        .manage(ResponseBodyCache::default())
        .manage(MockServerRuntime::with_usage(usage))
        .manage(SessionCookies::default())
        .manage(ImportFetcher::new())
        .manage(PreparedImports::default())
        .manage(ApiDocsStore::new())
        .manage(KeyringCredentialStore::new("alcy"))
        .manage(AgentHttpClient::new())
        .manage(AgentRuns::default())
        .manage(PendingUpdate::default())
        .manage(PickedPaths::default())
        // Dropped files count as picked: read commands accept them (ADR 0081).
        .on_window_event(record_dropped_paths)
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        // Only Rust uses it (notify_when_unfocused); the WebView gets no notification permission.
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(window_state::plugin())
        .on_page_load(|webview, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Finished {
                window_state::show_main_window(webview.app_handle());
            }
            // A reload leaves no page to show or close open WebSocket
            // connections (they have no deadline): close them.
            if payload.event() == tauri::webview::PageLoadEvent::Started {
                webview
                    .app_handle()
                    .state::<WebSocketSessions>()
                    .close_all();
            }
        })
        .setup(move |app| {
            // Decide initial preferences for upgrading users before writing
            // anything into the application data directory.
            let previous_install = app
                .path()
                .app_data_dir()
                .is_ok_and(|dir| is_previous_install(&dir));
            // Prefer logs and backups beside the installed binary, using app
            // data when the installation does not allow writes.
            let alcy_dirs = logging::alcy_dirs(app)?;
            app.handle().plugin(logging::plugin(&alcy_dirs.logs))?;
            logging::spawn_expired_logs_cleanup(alcy_dirs.logs.clone());
            log::info!(
                target: "alcy::app",
                "Alcy {} iniciado ({}/{}, build {})",
                app.package_info().version,
                std::env::consts::OS,
                std::env::consts::ARCH,
                if cfg!(debug_assertions) { "debug" } else { "release" }
            );
            app.manage(AppLogLocation {
                backups: alcy_dirs.backups,
            });

            let app_data_dir = app.path().app_data_dir()?;
            commands::scripting::init_script_packages(app_data_dir.join("script-packages"));
            app.manage(SchemaStore::new(app_data_dir.join("schema-cache")));
            app.manage(VersionControlCaches::new(
                app_data_dir.join("version-control-cache"),
            ));
            let recent_workspaces =
                RecentWorkspacesStore::new(app_data_dir.join("recent-workspaces.json"));
            // Workspaces already open before spec 0162 keep running their
            // scripts: trust them once.
            let script_trust = ScriptTrustStore::new(app_data_dir.join("script-trust.json"));
            let known_roots: Vec<_> = recent_workspaces
                .load()
                .unwrap_or_default()
                .into_iter()
                .map(|entry| entry.root_path)
                .collect();
            if let Err(error) = script_trust.migrate(&known_roots) {
                log::warn!(target: "alcy::scripts", "script trust migration failed: {error}");
            }
            app.manage(script_trust);
            app.manage(WorkspaceRoots::new(recent_workspaces.clone()));
            app.manage(recent_workspaces);
            app.manage(ProxySettingsStore::new(
                app_data_dir.join("proxy-settings.json"),
            ));
            app.manage(LocalGitProvider::new(GitIdentityStore::new(
                app_data_dir.join("git-identity.json"),
            )));
            app.manage(AgentPaths {
                settings: app_data_dir.join("agent-settings.json"),
                sessions: app_data_dir.join("agent-sessions"),
            });
            app.manage(McpServerState::new(
                app_data_dir.join("mcp-server.json"),
                app.handle().clone(),
            ));
            tauri::async_runtime::spawn(commands::mcp_server::start_on_launch(
                app.handle().clone(),
            ));
            app.manage(DocumentationState::default());
            app.manage(UpdateSettingsStore::new(
                app_data_dir.join("update-settings.json"),
            ));
            // The person's telemetry choice applies before any extension
            // registers its sink. An unreadable file keeps usage events off.
            let usage_preferences =
                UsagePreferencesStore::new(app_data_dir.join("usage-preferences.json"));
            app.state::<UsageHub>()
                .set_enabled(usage_preferences.load().unwrap_or(false));
            app.manage(usage_preferences);
            app.manage(SecuritySettingsStore::new(
                app_data_dir.join("security-settings.json"),
            ));
            app.manage(alcy_storage::BodyFileGrantStore::new(
                app_data_dir.join("body-file-grants.json"),
            ));
            let custom_ca_store =
                CustomCaCertificateStore::new(app_data_dir.join("custom-ca-certificates.json"));
            apply_saved_custom_ca_certificates(
                &custom_ca_store,
                &app.state::<ReqwestGraphqlExecutor>(),
                &app.state::<ReqwestRestExecutor>(),
                &app.state::<ImportFetcher>(),
                RemoteHttpClients {
                    agent: &app.state::<AgentHttpClient>(),
                },
            );
            app.manage(custom_ca_store);
            let tls_settings = TlsSettingsStore::new(app_data_dir.join("tls-settings.json"));
            apply_saved_tls_settings(
                &tls_settings,
                &app.state::<ReqwestGraphqlExecutor>(),
                &app.state::<ReqwestRestExecutor>(),
            );
            app.manage(tls_settings);
            // Encrypt sensitive values using the system keyring, with a fallback
            // file outside workspaces.
            let local_secrets = LocalSecrets::new(
                Box::new(KeyringCredentialStore::new("alcy")),
                app_data_dir.join("local-secret.key"),
            );
            app.manage(VersionControlFiles::new(
                local_secrets.clone(),
                SecuritySettingsStore::new(app_data_dir.join("security-settings.json")),
            ));
            app.manage(HarSessionStore::new(
                app_data_dir.join("har-sessions"),
                local_secrets.clone(),
            ));
            app.manage(local_secrets);
            app.manage(ProxyApplyState::default());

            window_state::restore_main_window(app);

            let general_settings =
                GeneralSettingsStore::new(app_data_dir.join("general-settings.json"));
            apply_saved_general_settings(
                &general_settings,
                previous_install,
                &app.state::<ReqwestGraphqlExecutor>(),
                &app.state::<ReqwestRestExecutor>(),
                &app.state::<HistoryPreferencesState>(),
            );
            app.manage(general_settings);

            // Apply the saved proxy without delaying the window (PAC downloads
            // its script). Requests use a direct connection until it finishes.
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                apply_saved_settings(
                    &handle.state::<ProxySettingsStore>(),
                    &handle.state::<ProxyApplyState>(),
                    &handle.state::<ReqwestGraphqlExecutor>(),
                    &handle.state::<ReqwestRestExecutor>(),
                    &handle.state::<ImportFetcher>(),
                    RemoteHttpClients {
                        agent: &handle.state::<AgentHttpClient>(),
                    },
                )
                .await;
            });

            for setup in extension_setups {
                setup(app)?;
            }
            webview_watchdog::spawn(app.handle(), app_data_dir);

            Ok(())
        })
        // A `rootPath` must be a known workspace or a picked folder (ADR 0081).
        .invoke_handler(guard_workspace_roots(with_extension_commands(
            extension_commands,
            extension_invokes,
            log_invocations(tauri::generate_handler![
                activate_usage_events,
                record_usage_event,
                get_usage_events_status,
                set_usage_events_enabled,
                list_recent_usage_events,
                get_agent_settings,
                notify_when_unfocused,
                save_agent_settings,
                set_agent_api_key,
                clear_agent_api_key,
                list_agent_models,
                start_agent_turn,
                cancel_agent_turn,
                compact_agent_session,
                submit_agent_tool_result,
                list_agent_sessions,
                load_agent_session,
                delete_agent_session,
                get_mcp_server_status,
                save_mcp_server_settings,
                get_mcp_server_connection,
                regenerate_mcp_server_token,
                attach_mcp_bridge,
                detach_mcp_bridge,
                execute_graphql_request,
                execute_rest_request,
                execute_grpc_request,
                load_grpc_schema,
                send_grpc_message,
                close_grpc_send,
                execute_websocket_request,
                send_websocket_message,
                close_websocket,
                check_body_files,
                pick_body_file,
                pick_paths,
                copy_body_file_into_workspace,
                count_body_file_grants,
                clear_body_file_grants,
                cancel_graphql_request,
                list_environments,
                save_environments,
                list_flows,
                save_flows,
                preview_flow_export,
                export_flow,
                import_flow,
                analyze_flow_import,
                check_flow,
                list_mock_servers,
                get_mock_server,
                save_mock_server,
                validate_mock_server,
                delete_mock_server,
                start_mock_server,
                stop_mock_server,
                list_mock_calls,
                clear_mock_calls,
                analyze_load_test_import,
                commit_load_test_import,
                preview_load_flow,
                execute_load_flow,
                copy_load_dataset_asset,
                get_load_run_history,
                get_load_run_samples,
                list_value_monitors,
                save_value_monitors,
                load_tab_session,
                save_tab_session,
                evaluate_value_monitors,
                execute_flow,
                submit_flow_form,
                list_flow_form_options,
                get_flow_node_output,
                release_flow_run,
                inspect_flow_node_output,
                inspect_load_dataset,
                cancel_flow_output_query,
                cancel_flow,
                cancel_load_flow,
                execute_collection_run,
                cancel_collection_run,
                get_collection_run_output,
                get_collection_run_request_body,
                preview_iteration_data,
                export_collection_run_report,
                load_schema,
                get_request_docs,
                create_workspace,
                open_workspace,
                remove_workspace,
                get_workspace_removal_options,
                get_workspace_file_stamps,
                rename_workspace,
                rename_workspace_folder,
                open_workspace_folder,
                list_recent_workspaces,
                get_proxy_settings,
                save_proxy_settings,
                test_proxy_settings,
                list_custom_ca_certificates,
                add_custom_ca_certificate,
                remove_custom_ca_certificate,
                get_tls_settings,
                save_tls_settings,
                get_general_settings,
                save_general_settings,
                get_security_settings,
                save_security_settings,
                cancel_version_control_operation,
                get_workspace_link,
                link_workspace,
                unlink_workspace,
                version_environments,
                get_version_status,
                get_local_version_status,
                get_file_diff,
                get_structured_file_changes,
                commit_and_push,
                preview_conflict_resolution,
                preview_pull_changes,
                pull_changes,
                resolve_conflict,
                discard_changes,
                get_git_state,
                create_git_branch,
                switch_git_branch,
                delete_git_branch,
                merge_git_branch,
                finish_git_merge,
                abort_git_merge,
                get_git_history,
                get_git_commit_changes,
                restore_git_file,
                set_git_remote,
                fetch_git_remote,
                pull_git_remote,
                push_git_remote,
                clone_git_workspace,
                inspect_workspace_folder,
                trust_git_folder,
                get_git_identity,
                save_git_identity,
                list_collections,
                save_collections,
                export_collections,
                export_har,
                read_har_archive,
                open_har_session,
                write_har_session,
                clear_har_session,
                read_interrupted_har_session,
                resolve_interrupted_har_session,
                export_png,
                documentation,
                cancel_documentation_job,
                preview_webclient_export,
                export_webclient,
                import_collections,
                prepare_import_from_path,
                prepare_import_from_text,
                prepare_import_from_url,
                commit_prepared_import,
                get_workspace_script_trust,
                set_workspace_script_trust,
                set_collection_script_trust,
                discard_prepared_import,
                get_prepared_import_script,
                expand_import_paths,
                import_collections_from_text,
                serialize_collections,
                import_collections_from_url,
                list_history,
                open_external_url,
                get_history_entry,
                list_request_sends,
                compare_request_sends,
                set_send_baseline,
                get_flow_run_history,
                get_collection_run_history,
                read_response_body_chunk,
                release_response_body,
                save_response_body,
                get_update_settings,
                set_update_check_on_startup,
                set_update_include_prereleases,
                check_for_update,
                download_update,
                cancel_update_operation,
                install_update_and_restart,
                write_frontend_logs,
                list_session_cookies,
                delete_session_cookie,
                clear_session_cookies
            ]),
        )))
        .build(context)
        .expect("error while building tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                app.state::<UsageHub>().shutdown(USAGE_SHUTDOWN_DEADLINE);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::extension_for;

    #[test]
    fn an_extension_command_goes_to_the_extension_that_declares_it() {
        let commands: Vec<&[&str]> = vec![&["get_status"], &["save_note", "list_notes"]];

        assert_eq!(extension_for(&commands, "get_status"), Some(0));
        assert_eq!(extension_for(&commands, "list_notes"), Some(1));
        assert_eq!(extension_for(&commands, "execute_rest_request"), None);
        assert_eq!(extension_for(&[], "get_status"), None);
    }
}
