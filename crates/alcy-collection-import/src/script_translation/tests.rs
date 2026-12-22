use super::*;

fn postman(source: &str) -> Translation {
    translate(source, ScriptDialect::Postman)
}

fn assert_exact(source: &str, expected: &str) {
    let result = postman(source);
    assert_eq!(result.source, expected);
    assert!(!result.uses_compat, "{}", result.source);
}

fn kinds(result: &Translation) -> Vec<ScriptNoteKind> {
    result.notes.iter().map(|note| note.kind).collect()
}

#[test]
fn only_references_change() {
    assert_exact(
        "pm.test('pm.environment'); // pm.test\nvar s = `pm.response ${pm.environment.get('a')}`;",
        "al.test('pm.environment'); // pm.test\nvar s = `pm.response ${al.environment.get('a')}`;",
    );
    assert_exact(
        "var s = v.replace(/'/g, ''); pm.environment.set('s', s / 2);",
        "var s = v.replace(/'/g, ''); al.environment.set('s', s / 2);",
    );
    assert_exact(
        "const preço = '1'; pm.environment.set('p', preço);",
        "const preço = '1'; al.environment.set('p', preço);",
    );
}

#[test]
fn a_typical_test_script_becomes_idiomatic() {
    let result = postman(
        "pm.test(\"Status 200\", function () {\n    pm.response.to.have.status(200);\n});\n\
         const body = pm.response.json();\n\
         pm.expect(pm.response.code).to.be.oneOf([200, 201]);\n\
         pm.expect(pm.response.responseTime).to.be.below(200);\n\
         pm.collectionVariables.set('token', body.token);\nconsole.log(body);",
    );
    assert_eq!(
        result.source,
        "al.test(\"Status 200\", function () {\n    al.response.to.have.status(200);\n});\n\
         const body = al.response.json();\n\
         al.expect(al.response.status).to.be.oneOf([200, 201]);\n\
         al.expect(al.response.time).to.be.below(200);\n\
         al.collection.set('token', body.token);\nconsole.log(body);"
    );
    assert!(result.notes.is_empty());
}

#[test]
fn request_changes_become_idiomatic() {
    assert_exact(
        "pm.request.headers.upsert({key: 'A', value: pm.environment.get('a')});\n\
         pm.request.addHeader({ key: 'B', value: '2' });\npm.request.removeHeader('C');\n\
         pm.request.method = 'POST';\npm.request.body.raw = JSON.stringify({ a: 1 });\n\
         const signed = pm.request.method + pm.request.url.toString();",
        "al.request.headers.set('A', al.environment.get('a'));\n\
         al.request.headers.add('B', '2');\nal.request.headers.remove('C');\n\
         al.request.method = 'POST';\nal.request.body = JSON.stringify({ a: 1 });\n\
         const signed = al.request.method.toUpperCase() + al.request.url;",
    );
}

#[test]
fn aliases_and_dynamic_access_keep_their_code() {
    for source in [
        "const h = pm.request.headers; h.add({ key: 'a', value: 'b' });",
        "const { environment, test } = pm;",
        "const scope = 'environment'; pm[scope].get('a');",
        "if (pm.response) { }",
        "const code = pm.response?.code;",
        "[1].forEach(pm.environment.unset);",
        "pm.request.headers.upsert(header);",
        "pm.request.headers.upsert({ key: 'a', /* why */ value: 'b' });",
    ] {
        let result = postman(source);
        assert_eq!(
            result.source,
            format!("const pm = al.compat('postman');\n\n{source}")
        );
        assert!(result.uses_compat && result.notes.is_empty(), "{source}");
    }
}

#[test]
fn names_of_the_script_are_not_the_tools() {
    for source in [
        "const pm = local; pm.test('x', fn);",
        "function run(pm) { return pm.environment.get('a'); }",
        "const tests = []; tests.push(1);",
        "data = { a: 1 }; use(data.a);",
        "for (const request of list) { send(request); }",
        "var o = { fetch: f, tests: 1 }; o.fetch(); o.tests = 2; /x/.test(s);",
    ] {
        assert_exact(source, source);
    }
    assert_exact(
        "function own(pm) { return pm.environment; }\npm.environment.set('a', 1);",
        "function own(pm) { return pm.environment; }\nal.environment.set('a', 1);",
    );
}

#[test]
fn the_old_sandbox_is_converted() {
    assert_exact(
        "var json = JSON.parse(responseBody);\ntests['Status ' + responseCode.code] = responseCode.code === 200;\n\
         tests.fast = responseTime < 200;\npostman.setEnvironmentVariable('id', json.id);\nsend({ responseBody });",
        "var json = JSON.parse(al.response.body);\nal.test('Status ' + al.response.status, () => { al.expect(al.response.status === 200).toBeTruthy(); });\n\
         al.test('fast', () => { al.expect(al.response.time < 200).toBeTruthy(); });\nal.environment.set('id', json.id);\nsend({ responseBody: al.response.body });",
    );
    assert_exact(
        "tests.has = responseBody.has('a');",
        "al.test('has', () => { al.expect(al.response.body.includes('a')).toBeTruthy(); });",
    );
    let result = postman("const xml = xml2Json(responseBody); tests[a] = b, tests[c] = d;");
    assert_eq!(
        result.source,
        "const { tests, xml2Json } = al.compat('postman-legacy');\n\nconst xml = xml2Json(al.response.body); tests[a] = b, tests[c] = d;"
    );
}

#[test]
fn libraries_are_required_from_where_alcy_has_them() {
    let result = postman("const id = _.uniqueId(); const ajv = new (require('ajv'))();");
    assert_eq!(
        result.source,
        "const _ = require('lodash');\n\nconst id = _.uniqueId(); const ajv = new (require('npm:ajv@8.17.1'))();"
    );
    assert_eq!(kinds(&result), [ScriptNoteKind::NpmPackage]);
    assert_exact(
        "const _ = require('lodash');\nconst m = pm.require('moment');",
        "const _ = require('lodash');\nconst m = require('moment');",
    );
    let result = postman("const x = require('./helpers');");
    assert_eq!(kinds(&result), [ScriptNoteKind::UnknownModule]);
    assert_eq!(result.notes[0].api, "./helpers");
}

#[test]
fn notes_say_what_needs_attention() {
    let result = postman(
        "pm.sendRequest('https://a', () => {});\npm.sendRequest('https://b');\n\
         pm.globals.set('a', 1);\npm.vault.get('x');\npm.foo();",
    );
    assert_eq!(
        kinds(&result),
        [
            ScriptNoteKind::Unsupported,
            ScriptNoteKind::Unsupported,
            ScriptNoteKind::Network,
            ScriptNoteKind::Globals
        ]
    );
    assert_eq!(
        (result.notes[0].line, &*result.notes[0].api),
        (4, "pm.vault.get")
    );
    assert_eq!(result.notes[2].line, 1);
    assert!(result.source.contains("al.collection.set('a', 1)"));
    let result = postman("const { sendRequest } = pm; sendRequest('https://a');");
    assert_eq!(kinds(&result), [ScriptNoteKind::Network]);
}

#[test]
fn a_script_that_does_not_parse_is_kept_with_its_line() {
    let source = "const a = 1;\nconst = 2;";
    let result = postman(source);
    assert_eq!(result.source, source);
    assert_eq!(
        result.notes,
        [ScriptNote {
            kind: ScriptNoteKind::SyntaxError,
            line: 2,
            api: String::new()
        }]
    );
    let deep = format!("{}1{}", "(".repeat(100_000), ")".repeat(100_000));
    assert_eq!(kinds(&postman(&deep)), [ScriptNoteKind::NotAnalyzed]);
}

#[test]
fn top_level_await_and_return_are_accepted() {
    assert_exact(
        "if (!pm.environment.get('a')) return;\n",
        "if (!al.environment.get('a')) return;\n",
    );
    let result = postman("const res = await pm.sendRequest('https://a');");
    assert_eq!(
        result.source,
        "const pm = al.compat('postman');\n\nconst res = await pm.sendRequest('https://a');"
    );
}

#[test]
fn insomnia_scripts_use_the_environment_for_the_base_one() {
    let result = translate(
        "insomnia.baseEnvironment.set('a', 1);\ninsomnia.test('x', () => insomnia.expect(insomnia.response.code).to.eql(200));\ninsomnia.request.addHeader({ key: 'k', value: 'v' });",
        ScriptDialect::Insomnia,
    );
    assert_eq!(
        result.source,
        "al.environment.set('a', 1);\nal.test('x', () => al.expect(al.response.status).to.eql(200));\nal.request.headers.add('k', 'v');"
    );
    let result = translate(
        "insomnia.parentFolders.get('a').environment.set('x', 1);",
        ScriptDialect::Insomnia,
    );
    assert!(
        result
            .source
            .starts_with("const insomnia = al.compat('insomnia');\n")
    );
    assert!(result.notes.is_empty());
}

#[test]
fn bruno_scripts_become_idiomatic() {
    let result = translate(
        "test('ok', function () {\n  expect(res.getStatus()).to.equal(200);\n  expect(res.body.items[0].id).to.eql(1);\n});\n\
         bru.setEnvVar('t', res.getBody().token);\nbru.setVar('u', req.getUrl());\nreq.setHeader('a', 'b');",
        ScriptDialect::Bruno,
    );
    assert_eq!(
        result.source,
        "al.test('ok', function () {\n  al.expect(al.response.status).to.equal(200);\n  al.expect(al.response.data.items[0].id).to.eql(1);\n});\n\
         al.environment.set('t', al.response.data.token);\nal.runtime.set('u', al.request.url);\nal.request.headers.set('a', 'b');"
    );
    let result = translate(
        "const id = res('items[0].id'); await bru.sleep(10); bru.getProcessEnv('X'); suites.forEach(test);",
        ScriptDialect::Bruno,
    );
    assert!(
        result.source.starts_with(
            "const { test } = al;\nconst { bru, res } = al.compat('bruno');\n\nconst id = res("
        ),
        "{}",
        result.source
    );
    assert_eq!(kinds(&result), [ScriptNoteKind::Unsupported]);
}

#[test]
fn joined_scripts_are_separated_only_when_they_would_clash() {
    assert_eq!(join_scripts(&["a();"]), "a();");
    assert_eq!(
        join_scripts(&["const x = 1;", "function f() { return 1; }"]),
        "const x = 1;\n\nfunction f() { return 1; }"
    );
    assert_eq!(
        join_scripts(&["const x = 1;", "let x = 2;"]),
        "{\nconst x = 1;\n}\n{\nlet x = 2;\n}"
    );
    assert_eq!(
        join_scripts(&["if (a) return;", "await b();"]),
        "(() => {\nif (a) return;\n})();\nawait (async () => {\nawait b();\n})();"
    );
}
