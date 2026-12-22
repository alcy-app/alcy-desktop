//! Match interactive ordering: pre-script on templates, resolution with updated variables, run cookies, transport and post-script (spec 0073).

use std::collections::HashSet;
use std::sync::Mutex;

use alcy_app::{
    CollectionRunStep, NextStep, NodeRunHistory, RequestExecutor, RunIteration, StepResult,
    request_body_for_display, resolve_request_variables, resolve_template_for_display,
    step_variables,
};
use alcy_domain::{
    EnvironmentVariable, ExecutionError, Request, RunTestResult, ScopedVariableChange,
    VariableScope,
};
use alcy_scripting::{NextRequest, ScriptIteration, ScriptVariable};

use crate::commands::cookie_jar::CookieJar;
use crate::commands::environments::EnvironmentVariableDto;
use crate::commands::protocol_dispatching_executor::ProtocolDispatchingExecutor;
use crate::commands::script_host::ScriptNetwork;
use crate::commands::scripting::{
    ScriptEffects, ScriptRun, ScriptedRequest, run_post_response, run_pre_request, script_failure,
};

pub(crate) struct CollectionRunStepExecutor<'a> {
    pub(crate) inner: ProtocolDispatchingExecutor<'a>,
    /// Some when cookies are shared between run requests.
    pub(crate) cookies: Option<CookieJar>,
    /// Ephemeral values shared only within this runner.
    pub(crate) runtime_variables: Mutex<Vec<ScriptVariable>>,
    /// Name of the active environment, empty without one.
    pub(crate) environment_name: String,
}

impl CollectionRunStepExecutor<'_> {
    fn runtime_snapshot(&self) -> Vec<ScriptVariable> {
        self.runtime_variables
            .lock()
            .map(|runtime| runtime.clone())
            .unwrap_or_default()
    }

    fn commit_runtime(&self, effects: &ScriptEffects) {
        if let Ok(mut runtime) = self.runtime_variables.lock() {
            *runtime = effects.runtime_variables.clone();
        }
    }
}

impl CollectionRunStep for CollectionRunStepExecutor<'_> {
    async fn run(
        &self,
        request: &Request,
        variables: &[EnvironmentVariable],
        scopes: &[VariableScope],
        iteration: &RunIteration,
    ) -> StepResult {
        // A JSON body runs without its comments, from the pre-request script on (spec 0146).
        let request = request.without_json_body_comments();
        let request = request.as_ref();
        let script_iteration = ScriptIteration {
            index: iteration.index,
            count: iteration.count,
            data: iteration
                .data
                .iter()
                .map(|(name, value)| ScriptVariable {
                    name: name.clone(),
                    value: value.clone(),
                })
                .collect(),
        };
        let mut environment: Vec<EnvironmentVariableDto> = variables
            .iter()
            .map(|variable| EnvironmentVariableDto {
                name: variable.name().to_string(),
                value: variable.value().to_string(),
                sensitive: variable.sensitive,
            })
            .collect();
        let mut scopes = scopes.to_vec();
        let mut effects = ScriptEffects {
            runtime_variables: self.runtime_snapshot(),
            ..ScriptEffects::default()
        };
        let mut scripted = ScriptedRequest::from_request(request);

        let script_run = ScriptRun {
            inherited: request.inherited_scripts.clone(),
            environment_name: self.environment_name.clone(),
            iteration: script_iteration,
            runner: true,
            network: Some(ScriptNetwork {
                rest: self.inner.rest,
                cookies: self.cookies.as_ref(),
            }),
        };
        if let Err(error) = run_pre_request(
            &script_run,
            &request.pre_request_script,
            &mut scripted,
            &mut environment,
            &mut scopes,
            &mut effects,
        )
        .await
        {
            self.commit_runtime(&effects);
            return failed(
                scripted.method,
                String::new(),
                None,
                script_failure(error),
                effects,
            );
        }

        if effects.skip_request {
            self.commit_runtime(&effects);
            let mut step = failed(
                scripted.method,
                String::new(),
                None,
                ExecutionError::Cancelled,
                effects,
            );
            step.skipped = true;
            return step;
        }

        let effective = match scripted.apply_to(request) {
            Ok(effective) => effective,
            Err(error) => {
                self.commit_runtime(&effects);
                return failed(scripted.method, String::new(), None, error, effects);
            }
        };
        // Iteration data overrides locals except names just written to environment by the current pre-script.
        let data: Vec<(String, String)> = iteration
            .data
            .iter()
            .filter(|(name, _)| {
                !effects
                    .environment_changes
                    .iter()
                    .any(|change| &change.name == name)
            })
            .cloned()
            .collect();
        let with_data = step_variables(&domain_variables(&environment), &scopes, &data)
            .into_iter()
            .map(|variable| EnvironmentVariableDto {
                name: variable.name().to_string(),
                value: variable.value().to_string(),
                sensitive: variable.sensitive,
            })
            .collect();
        let current_variables = domain_variables(&effects.overlay(with_data));
        let resolved_url =
            resolve_template_for_display(effective.endpoint.url(), &current_variables);
        let request_body = request_body_for_display(&effective, &current_variables);
        let mut resolved = match resolve_request_variables(
            &effective,
            &current_variables,
            &NodeRunHistory::new(),
            &HashSet::new(),
        ) {
            Ok(resolved) => resolved,
            Err(error) => {
                self.commit_runtime(&effects);
                return failed(
                    scripted.method,
                    resolved_url,
                    request_body,
                    ExecutionError::InvalidRequest(error.to_string()),
                    effects,
                );
            }
        };

        if request.document.protocol != alcy_domain::ProtocolId::Grpc
            && let Some(jar) = &self.cookies
        {
            jar.apply_to(&mut resolved);
        }

        let response = match self.inner.execute(&resolved).await {
            Ok(response) => response,
            Err(error) => {
                self.commit_runtime(&effects);
                return failed(scripted.method, resolved_url, request_body, error, effects);
            }
        };
        if request.document.protocol != alcy_domain::ProtocolId::Grpc
            && let Some(jar) = &self.cookies
        {
            jar.remember(resolved.endpoint.url(), &response);
        }

        let post_script_error = run_post_response(
            &script_run,
            &request.post_response_script,
            &scripted,
            &response,
            &environment,
            &scopes,
            &mut effects,
        )
        .await
        .err()
        .map(|error| script_failure(error).to_string());

        self.commit_runtime(&effects);
        let next = next_step(&effects);
        let (environment_changes, scoped_changes, logs, tests) = split_effects(effects);
        StepResult {
            method: scripted.method,
            resolved_url,
            request_body,
            response: Ok(response),
            environment_changes,
            scoped_changes,
            logs,
            tests,
            post_script_error,
            skipped: false,
            next,
        }
    }
}

fn failed(
    method: String,
    resolved_url: String,
    request_body: Option<String>,
    error: ExecutionError,
    effects: ScriptEffects,
) -> StepResult {
    let next = next_step(&effects);
    let (environment_changes, scoped_changes, logs, tests) = split_effects(effects);
    StepResult {
        method,
        resolved_url,
        request_body,
        response: Err(error),
        environment_changes,
        scoped_changes,
        logs,
        tests,
        post_script_error: None,
        skipped: false,
        next,
    }
}

fn next_step(effects: &ScriptEffects) -> Option<NextStep> {
    effects.next_request.as_ref().map(|next| match next {
        NextRequest::Request(target) => NextStep::Request(target.clone()),
        NextRequest::EndIteration => NextStep::EndIteration,
        NextRequest::StopRun => NextStep::StopRun,
    })
}

type SplitEffects = (
    Vec<(String, Option<String>)>,
    Vec<ScopedVariableChange>,
    Vec<String>,
    Vec<RunTestResult>,
);

fn split_effects(effects: ScriptEffects) -> SplitEffects {
    (
        effects
            .environment_changes
            .into_iter()
            .map(|change| (change.name, change.value))
            .collect(),
        effects.scoped_changes,
        effects.logs,
        effects
            .tests
            .into_iter()
            .map(|test| RunTestResult {
                name: test.name,
                passed: test.passed,
                message: test.message,
            })
            .collect(),
    )
}

/// Convert environment values to domain variables; exclude invalid names that cannot be referenced in templates.
fn domain_variables(environment: &[EnvironmentVariableDto]) -> Vec<EnvironmentVariable> {
    environment
        .iter()
        .filter_map(|variable| {
            EnvironmentVariable::new(
                variable.name.clone(),
                variable.value.clone(),
                variable.sensitive,
            )
            .ok()
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use alcy_domain::{Authentication, Endpoint, ProtocolId, RequestDocument};
    use alcy_graphql::ReqwestGraphqlExecutor;
    use alcy_rest::ReqwestRestExecutor;
    use wiremock::matchers::{body_string, method};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::*;

    #[tokio::test]
    async fn sends_a_json_body_without_its_comments() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(body_string("{\n  \"a\": 1\n}"))
            .respond_with(ResponseTemplate::new(200).set_body_string("{}"))
            .expect(1)
            .mount(&server)
            .await;
        let request = Request::new(
            Endpoint::new(server.uri()).unwrap(),
            RequestDocument::new(
                ProtocolId::Rest,
                "{\n  \"a\": 1,\n  // \"b\": {{missing}}\n}",
            ),
            "",
            vec![],
            Authentication::None,
        )
        .with_scripts("al.environment.set('a', String(al.request.json().a));", "");
        let graphql = ReqwestGraphqlExecutor::new();
        let rest = ReqwestRestExecutor::new();
        let step = CollectionRunStepExecutor {
            inner: ProtocolDispatchingExecutor {
                app: None,
                graphql: &graphql,
                rest: &rest,
                workspace_root: Path::new("."),
                body_files: &crate::commands::body_files::NO_BODY_FILES,
            },
            cookies: None,
            runtime_variables: Mutex::default(),
            environment_name: String::new(),
        };
        let iteration = RunIteration {
            index: 0,
            count: 1,
            data: vec![],
        };

        let result = step.run(&request, &[], &[], &iteration).await;

        assert_eq!(
            result.response.map(|response| response.status_code),
            Ok(200)
        );
        assert_eq!(
            result.environment_changes,
            vec![("a".to_string(), Some("1".to_string()))]
        );
        assert_eq!(result.request_body.as_deref(), Some("{\n  \"a\": 1\n}"));
    }
}
