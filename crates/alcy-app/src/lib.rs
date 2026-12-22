//! Application use cases and ports for Alcy.

mod agent;
mod documentation;
mod documentation_workspace;
pub use documentation_workspace::*;
mod documentation_markdown;
mod documentation_theme;
pub use agent::*;
pub use documentation::*;
pub use documentation_markdown::*;
pub use documentation_theme::*;
mod compare_responses;
mod credential_store;
mod dynamic_variables;
mod evaluate_condition;
mod evaluate_value_monitors;
mod execute_flow;
mod execute_request;
mod flow_check;
mod flow_export;
mod flow_import;
pub use flow_check::{FlowIssue, FlowIssueSeverity, check_flow};
pub use flow_export::{
    FlowExportContext, FlowExportRequest, PreparedFlowExport, prepare_flow_export,
};
pub use flow_import::decode_flow_import;
mod flow_form;
mod flow_graph;
pub use flow_form::{
    FlowHumanInteraction, FormAnswers, FormOptionPage, NoHumanInteraction, PreparedFlowForm,
    prepare_flow_form, validate_form_definition,
};
mod flow_output;
mod iteration_data;
mod json_path;
mod load_execution;
mod load_flow;
mod mock_control;
mod node_reference;
mod request_body_display;
mod request_executor;
mod resolve_number_setting;
mod resolve_request_variables;
mod resolve_variables;
mod run_collection;
mod run_variables;
mod usage;
mod version_control;

pub use alcy_load::LoadVuState;
pub use alcy_load::{
    Arrival, LoadExecutor, LoadSchedule, LoadScheduleError, LoadScheduleMode, LoadStage,
};
pub use alcy_load::{
    LoadMetricError, LoadMetricKind, LoadMetricRegistry, LoadMetricSelector, LoadMetricSnapshot,
    LoadMetricStatistic, LoadThreshold, LoadThresholdComparison, LoadThresholdResult,
    MAX_LOAD_METRIC_SERIES,
};
pub use compare_responses::{
    BodyDiff, ComparedOutcome, MAX_RESPONSE_DIFF_BYTES, ResponseComparison, ResponseDiffHunk,
    compare_responses,
};
pub use credential_store::{CredentialError, CredentialStore};
pub use evaluate_value_monitors::{
    MAX_MONITOR_CANDIDATES, MonitorCandidate, ValueFinding, evaluate_value_monitors,
};
pub use execute_flow::{
    FlowCancellation, FlowInteraction, FlowNodeOutcome, FlowNodeSkipReason, FlowRunError,
    FlowRunSink, FlowRunSummary, MAX_SLEEP_MS, MAX_WHILE_ITERATIONS, RequestCallDetails,
    execute_flow, execute_flow_interactive,
};
pub use execute_request::execute_request;
pub use flow_output::{
    FLOW_OUTPUT_PAGE_BYTES, FLOW_OUTPUT_PAGE_SIZE, FlowOutputField, FlowOutputPage,
    inspect_flow_output, read_flow_output_value,
};
pub use iteration_data::{
    IterationData, IterationDataError, MAX_ITERATION_DATA_BYTES, MAX_ITERATION_DATA_ROWS,
    parse_iteration_data,
};
pub use load_execution::{
    LOAD_PROGRESS_INTERVAL, LoadExecutionError, LoadRequestSample, LoadRunAccumulator,
    LoadRunProgress, LoadRunReport, LoadRunSink, LoadRunSummary, execute_load_flow,
    execute_load_flow_report, execute_load_plan, execute_load_plan_report,
};
pub use load_flow::{
    LoadCheckPlan, LoadDatasetAssets, LoadExtractPlan, LoadFlowError, LoadFlowPlan,
    LoadFlowPreview, LoadIterationAction, LoadMetricPlan, LoadRequestPlan, LoadScenarioPlan,
    LoadScenarioPreview, LoadScriptPhase, LoadScriptPlan, LoadSessionPlan, LoadTimerPlan,
    plan_load_flow, plan_load_flow_with_datasets, preview_load_flow,
    preview_load_flow_with_datasets,
};
pub use mock_control::{
    CapturedRequest, MockControlError, MockRouteSummary, MockRunHandle, MockServerControl,
    NoMockServers,
};
pub use node_reference::{NodeReferenceError, NodeRunHistory};
pub use request_body_display::request_body_for_display;
pub use request_executor::{InstrumentedResponse, RequestExecutionTimings, RequestExecutor};
pub use resolve_request_variables::{
    ResolveRequestError, apply_route_parameters, resolve_request_variables,
};
pub use resolve_variables::{
    Substitution, TemplateError, is_only_placeholders, resolve_template_for_display,
    resolve_variables,
};
pub use run_collection::{
    CollectionRunPlan, CollectionRunSink, CollectionRunStep, CollectionRunSummary, NextStep,
    RunIteration, RunStepReport, StepResult, run_collection, step_variables,
};
pub use usage::{
    ImportSource, MAX_RECENT_USAGE_EVENTS, MAX_USAGE_IDENTIFIER_LEN, MockServerOrigin,
    MonitorChange, RequestExecuted, ShortcutChange, StatusClass, USAGE_EVENT_SCHEMA_VERSION,
    UTC_OFFSET_RANGE_MINUTES, UsageEnvelope, UsageEvent, UsageEventSink, UsageHub, UsageIdentifier,
    UsageOutcome, WorkspaceOpenKind, millis,
};
pub use version_control::{
    ChangeSelection, ChangedItem, CommitAction, ConflictSide, DiffHunk, DiffLine, DiffLineKind,
    Discarded, FieldChange, FileDiff, FileMerge, FileStatus, ItemChangeKind, ItemResolution,
    MAX_DIFF_BYTES, MAX_DIFF_LINES, PreviewField, PullOutcome, PullPreview, PushOutcome,
    RemoteError, RemoteFileMeta, RemoteRepository, Resolution, ResolutionPreview,
    ResolutionPreviewInput, StructuredFileChanges, VersionControlError, VersionStatus,
    WorkspaceFiles, content_hash, discard_changes, file_diff, local_file_status, merge_file,
    preview_conflict_resolution, preview_pull, pull_changes, push_changes, push_selected_changes,
    resolve_conflict, structured_file_changes, structured_file_changes_from_content,
    version_status,
};
