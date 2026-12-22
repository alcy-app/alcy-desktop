//! Scripts of collections and folders, inherited by the requests inside them
//! (ADR 0085). Like inherited authentication, they are resolved from the tree
//! right before a send and never copied into the request.

use crate::collection::{Collection, Folder, SavedRequest, find_saved_request};

/// Pre-request and post-response scripts of a collection or folder.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ScopeScripts {
    pub pre_request: String,
    pub post_response: String,
}

impl ScopeScripts {
    /// Whether any phase would run: a script with only whitespace is skipped.
    pub fn is_empty(&self) -> bool {
        self.pre_request.trim().is_empty() && self.post_response.trim().is_empty()
    }
}

/// Order of the post-response scripts of a request and its ancestors. The
/// pre-request ones always go from the collection to the request.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum PostScriptOrder {
    /// Collection, folders, request.
    #[default]
    OuterFirst,
    /// Request, folders, collection.
    InnerFirst,
}

impl PostScriptOrder {
    /// Stable key used on disk and across the IPC boundary; empty is the
    /// default order, so collections without it do not change.
    pub fn as_key(self) -> &'static str {
        match self {
            Self::OuterFirst => "",
            Self::InnerFirst => "innerFirst",
        }
    }

    pub fn from_key(key: &str) -> Self {
        match key {
            "innerFirst" => Self::InnerFirst,
            _ => Self::OuterFirst,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScriptOrigin {
    Collection,
    Folder,
    Request,
}

/// One script of a phase and where it came from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScriptSegment {
    pub origin: ScriptOrigin,
    /// Name of the collection or folder; empty for the request itself.
    pub name: String,
    pub source: String,
}

impl ScriptSegment {
    /// Names where an inherited script lives; `None` for the request's own.
    pub fn label(&self) -> Option<String> {
        match self.origin {
            ScriptOrigin::Collection => Some(format!("coleção {}", self.name)),
            ScriptOrigin::Folder => Some(format!("pasta {}", self.name)),
            ScriptOrigin::Request => None,
        }
    }
}

/// Where a saved request sits and the scripts it inherits from there.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct InheritedScripts {
    /// Empty for an unsaved request, as is `path`.
    pub request_id: String,
    /// Names from the collection to the request.
    pub path: Vec<String>,
    /// From the collection to the closest folder; scopes without scripts are
    /// left out.
    scopes: Vec<(ScriptOrigin, String, ScopeScripts)>,
    order: PostScriptOrder,
}

impl InheritedScripts {
    pub fn has_pre_request(&self) -> bool {
        self.scopes
            .iter()
            .any(|(_, _, scripts)| !scripts.pre_request.trim().is_empty())
    }

    pub fn has_post_response(&self) -> bool {
        self.scopes
            .iter()
            .any(|(_, _, scripts)| !scripts.post_response.trim().is_empty())
    }

    /// The same place without any script, for collections that are not trusted.
    pub fn without_scripts(self) -> Self {
        Self {
            scopes: Vec::new(),
            ..self
        }
    }

    /// Every pre-request script of a send, in order. `own` is the request's.
    pub fn pre_request(&self, own: &str) -> Vec<ScriptSegment> {
        let mut segments = self.segments(|scripts| &scripts.pre_request);
        segments.extend(own_segment(own));
        segments
    }

    /// Every post-response script of a send, in order. `own` is the request's.
    pub fn post_response(&self, own: &str) -> Vec<ScriptSegment> {
        let mut segments = self.segments(|scripts| &scripts.post_response);
        segments.extend(own_segment(own));
        if self.order == PostScriptOrder::InnerFirst {
            segments.reverse();
        }
        segments
    }

    fn segments(&self, phase: impl Fn(&ScopeScripts) -> &String) -> Vec<ScriptSegment> {
        self.scopes
            .iter()
            .filter(|(_, _, scripts)| !phase(scripts).trim().is_empty())
            .map(|(origin, name, scripts)| ScriptSegment {
                origin: *origin,
                name: name.clone(),
                source: phase(scripts).clone(),
            })
            .collect()
    }
}

fn own_segment(source: &str) -> Option<ScriptSegment> {
    (!source.trim().is_empty()).then(|| ScriptSegment {
        origin: ScriptOrigin::Request,
        name: String::new(),
        source: source.to_string(),
    })
}

/// Scripts the saved request `request_id` inherits. An unknown id (an unsaved
/// tab) inherits none.
pub fn inherited_scripts(collections: &[Collection], request_id: &str) -> InheritedScripts {
    collections
        .iter()
        .find_map(|collection| {
            let mut chain = Vec::new();
            find_chain(
                collection.requests(),
                collection.folders(),
                request_id,
                &mut chain,
            )
            .then(|| {
                let root = (
                    ScriptOrigin::Collection,
                    collection.name().to_string(),
                    collection.scripts.clone(),
                );
                let folders = chain.iter().map(|folder: &&Folder| {
                    (
                        ScriptOrigin::Folder,
                        folder.name().to_string(),
                        folder.scripts.clone(),
                    )
                });
                let path = std::iter::once(collection.name())
                    .chain(chain.iter().map(|folder| folder.name()))
                    .chain(find_saved_request(collections, request_id).map(SavedRequest::name))
                    .map(str::to_string)
                    .collect();
                InheritedScripts {
                    request_id: request_id.to_string(),
                    path,
                    scopes: std::iter::once(root)
                        .chain(folders)
                        .filter(|(_, _, scripts)| !scripts.is_empty())
                        .collect(),
                    order: collection.post_script_order,
                }
            })
        })
        .unwrap_or_default()
}

/// Fills `chain` with the folders that contain `id`, from the outermost.
fn find_chain<'a>(
    requests: &[SavedRequest],
    folders: &'a [Folder],
    id: &str,
    chain: &mut Vec<&'a Folder>,
) -> bool {
    if requests.iter().any(|request| request.id == id) {
        return true;
    }
    for folder in folders {
        chain.push(folder);
        if find_chain(folder.requests(), folder.folders(), id, chain) {
            return true;
        }
        chain.pop();
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Authentication, Endpoint, ProtocolId, Request, RequestDocument};

    fn scripts(pre: &str, post: &str) -> ScopeScripts {
        ScopeScripts {
            pre_request: pre.into(),
            post_response: post.into(),
        }
    }

    fn tree(order: PostScriptOrder) -> Vec<Collection> {
        let request = SavedRequest::new(
            "r",
            "Request",
            Request::new(
                Endpoint::saved("https://api.example.test"),
                RequestDocument::new(ProtocolId::Rest, ""),
                "",
                vec![],
                Authentication::None,
            ),
        )
        .unwrap();
        let inner = Folder::new("f2", "Inner", vec![], vec![request])
            .unwrap()
            .with_scripts(scripts("inner pre", "inner post"));
        let quiet = Folder::new("f1", "Quiet", vec![inner], vec![])
            .unwrap()
            .with_scripts(scripts("  ", ""));
        vec![
            Collection::new("c", "API", vec![quiet], vec![])
                .unwrap()
                .with_scripts(scripts("root pre", "root post"), order),
        ]
    }

    fn sources(segments: &[ScriptSegment]) -> Vec<&str> {
        segments
            .iter()
            .map(|segment| segment.source.as_str())
            .collect()
    }

    #[test]
    fn runs_from_the_collection_to_the_request() {
        let inherited = inherited_scripts(&tree(PostScriptOrder::OuterFirst), "r");
        assert_eq!(inherited.path, ["API", "Quiet", "Inner", "Request"]);
        let pre = inherited.pre_request("own");
        assert_eq!(sources(&pre), ["root pre", "inner pre", "own"]);
        assert_eq!(pre[1].origin, ScriptOrigin::Folder);
        assert_eq!(pre[1].name, "Inner");
        assert_eq!(
            sources(&inherited.post_response("own")),
            ["root post", "inner post", "own"]
        );
    }

    #[test]
    fn inner_first_reverses_only_the_post_response_scripts() {
        let inherited = inherited_scripts(&tree(PostScriptOrder::InnerFirst), "r");
        assert_eq!(
            sources(&inherited.pre_request("own")),
            ["root pre", "inner pre", "own"]
        );
        assert_eq!(
            sources(&inherited.post_response("own")),
            ["own", "inner post", "root post"]
        );
    }

    #[test]
    fn an_unknown_request_inherits_nothing() {
        let inherited = inherited_scripts(&tree(PostScriptOrder::OuterFirst), "missing");
        assert_eq!(inherited, InheritedScripts::default());
        assert!(inherited.pre_request("  ").is_empty());
    }
}
