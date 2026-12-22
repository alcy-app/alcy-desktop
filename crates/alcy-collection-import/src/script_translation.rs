//! Converts scripts of other tools to Alcy's API. The script is parsed and
//! only the references to the source tool change: comments, formatting and
//! everything else stay as they were.
//!
//! An API with an exact equivalent becomes `al.*`. Any other use (an alias, a
//! destructuring, an object with no equal) keeps its code and gets one line at
//! the top, such as `const pm = al.compat('postman');`.

mod rules;

use std::collections::{BTreeMap, BTreeSet};

use oxc_allocator::Allocator;
use oxc_ast::AstKind;
use oxc_ast::Visit;
use oxc_ast::ast::{
    Argument, AssignmentExpression, AssignmentTarget, BindingIdentifier, CallExpression,
    Expression, ExpressionStatement, IdentifierReference, ObjectProperty, ObjectPropertyKind,
    Program, PropertyKey, StaticMemberExpression, VariableDeclaration, VariableDeclarationKind,
};
use oxc_ast::visit::walk;
use oxc_parser::{ParseOptions, Parser};
use oxc_span::{GetSpan, SourceType, Span};

use crate::load_test::k6_syntax::nesting_overflow;
use rules::{Arguments, Module, Use};

/// Bracket nesting past which a script is not analyzed, so that the parser
/// never exhausts [`STACK_BYTES`].
const MAX_NESTING: usize = 400;
const STACK_BYTES: usize = 32 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScriptDialect {
    Postman,
    Insomnia,
    Bruno,
}

/// Something the person should know about a converted script.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum ScriptNoteKind {
    /// The script does not parse, here or in the source tool; kept as it was.
    SyntaxError,
    /// Too deeply nested to analyze; kept as it was.
    NotAnalyzed,
    /// Fails with a clear message when it runs.
    Unsupported,
    /// `require` of something Alcy cannot load.
    UnknownModule,
    /// Makes HTTP calls of its own.
    Network,
    /// Downloads an npm package the first time it runs.
    NpmPackage,
    /// Global variables, kept in the collection.
    Globals,
}

impl ScriptNoteKind {
    pub fn as_key(self) -> &'static str {
        match self {
            Self::SyntaxError => "syntaxError",
            Self::NotAnalyzed => "notAnalyzed",
            Self::Unsupported => "unsupported",
            Self::UnknownModule => "unknownModule",
            Self::Network => "network",
            Self::NpmPackage => "npmPackage",
            Self::Globals => "globals",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScriptNote {
    pub kind: ScriptNoteKind,
    /// Line in the original script.
    pub line: u32,
    pub api: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Translation {
    pub source: String,
    pub notes: Vec<ScriptNote>,
    /// Part of the script runs through `al.compat`.
    pub uses_compat: bool,
}

pub fn translate(source: &str, dialect: ScriptDialect) -> Translation {
    let kept = |kind, line| Translation {
        source: source.to_string(),
        notes: vec![ScriptNote {
            kind,
            line,
            api: String::new(),
        }],
        uses_compat: false,
    };
    if source.trim().is_empty() {
        return Translation {
            source: source.to_string(),
            notes: Vec::new(),
            uses_compat: false,
        };
    }
    on_large_stack(source, || analyze(source, dialect)).unwrap_or_else(|line| match line {
        Some(line) => kept(ScriptNoteKind::SyntaxError, line),
        None => kept(ScriptNoteKind::NotAnalyzed, 1),
    })
}

/// Joins scripts that ran on their own into one. They share the same scope
/// unless a name or an early `return` of one would reach another.
pub(crate) fn join_scripts(sources: &[&str]) -> String {
    let [first, rest @ ..] = sources else {
        return String::new();
    };
    if rest.is_empty() {
        return (*first).to_string();
    }
    let outlines: Vec<Outline> = sources
        .iter()
        .map(|source| {
            on_large_stack(source, || {
                let allocator = Allocator::default();
                parse(&allocator, source).map(|program| outline(&program))
            })
            .unwrap_or_default()
        })
        .collect();
    let mut names = BTreeSet::new();
    let collides = outlines
        .iter()
        .flat_map(|outline| outline.names.iter())
        .any(|name| !names.insert(name));
    let returns = outlines.iter().any(|outline| outline.returns);
    if !collides && !returns {
        return sources.join("\n\n");
    }
    sources
        .iter()
        .map(|source| {
            let source = source.trim_end();
            if !returns {
                format!("{{\n{source}\n}}")
            } else if source.contains("await") {
                format!("await (async () => {{\n{source}\n}})();")
            } else {
                format!("(() => {{\n{source}\n}})();")
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Names declared at the top of a script and whether it returns there.
#[derive(Default)]
struct Outline {
    names: BTreeSet<String>,
    returns: bool,
}

fn outline(program: &Program<'_>) -> Outline {
    #[derive(Default)]
    struct Returns {
        functions: usize,
        found: bool,
    }
    impl<'a> Visit<'a> for Returns {
        fn enter_node(&mut self, kind: AstKind<'a>) {
            match kind {
                AstKind::Function(_) | AstKind::ArrowFunctionExpression(_) => self.functions += 1,
                AstKind::ReturnStatement(_) if self.functions == 0 => self.found = true,
                _ => {}
            }
        }
        fn leave_node(&mut self, kind: AstKind<'a>) {
            if matches!(
                kind,
                AstKind::Function(_) | AstKind::ArrowFunctionExpression(_)
            ) {
                self.functions -= 1;
            }
        }
    }
    let mut scopes = Scopes::default();
    scopes.visit_program(program);
    let mut returns = Returns::default();
    returns.visit_program(program);
    Outline {
        names: scopes
            .declared
            .into_iter()
            .filter(|(_, span)| *span == program.span)
            .map(|(name, _)| name)
            .collect(),
        returns: returns.found,
    }
}

/// Runs `work` where the parser, which recurses, has room. The error is the
/// line of a syntax error, or `None` when the script was not analyzed.
fn on_large_stack<T: Send>(
    source: &str,
    work: impl FnOnce() -> Result<T, Option<u32>> + Send,
) -> Result<T, Option<u32>> {
    if nesting_overflow(source, MAX_NESTING).is_some() {
        return Err(None);
    }
    std::thread::scope(|scope| {
        std::thread::Builder::new()
            .name("alcy-script-import".to_string())
            .stack_size(STACK_BYTES)
            .spawn_scoped(scope, work)
            .ok()
            .and_then(|worker| worker.join().ok())
    })
    .unwrap_or(Err(None))
}

fn parse<'a>(allocator: &'a Allocator, source: &'a str) -> Result<Program<'a>, Option<u32>> {
    let options = ParseOptions {
        allow_return_outside_function: true,
        ..ParseOptions::default()
    };
    let parse = |source_type: SourceType| {
        let parsed = Parser::new(allocator, source, source_type)
            .with_options(options)
            .parse();
        if !parsed.panicked && parsed.errors.is_empty() {
            return Ok(parsed.program);
        }
        let at = parsed
            .errors
            .first()
            .and_then(|error| error.labels.as_ref())
            .and_then(|labels| labels.first())
            .map_or(0, |label| label.offset());
        Err(Some(line_at(source, at)))
    };
    // A plain script first, as old ones may not be valid modules; the module
    // form is the one that accepts `await` at the top level.
    parse(SourceType::cjs()).or_else(|error| {
        parse(SourceType::mjs()).map_err(|module_error| {
            if source.contains("await") {
                module_error
            } else {
                error
            }
        })
    })
}

fn analyze(source: &str, dialect: ScriptDialect) -> Result<Translation, Option<u32>> {
    let allocator = Allocator::default();
    let program = parse(&allocator, source)?;
    let mut scopes = Scopes::default();
    scopes.visit_program(&program);
    let mut rewriter = Rewriter {
        source,
        dialect,
        scopes: &scopes,
        edits: Vec::new(),
        notes: Vec::new(),
        compat: BTreeSet::new(),
        legacy: BTreeSet::new(),
        own_names: BTreeSet::new(),
        libraries: BTreeMap::new(),
    };
    rewriter.visit_program(&program);
    Ok(rewriter.finish())
}

fn line_at(source: &str, at: usize) -> u32 {
    let before = &source.as_bytes()[..at.min(source.len())];
    before.iter().filter(|byte| **byte == b'\n').count() as u32 + 1
}

/// Where the script declares names of its own.
#[derive(Default)]
struct Scopes {
    /// Name and the span in which it is visible.
    declared: Vec<(String, Span)>,
    /// Open spans; `true` for the ones a `var` belongs to.
    open: Vec<(Span, bool)>,
    is_var: bool,
}

impl Scopes {
    fn declare(&mut self, name: &str, to_function: bool) {
        let span = self
            .open
            .iter()
            .rev()
            .find(|(_, is_function)| *is_function || !to_function)
            .map(|(span, _)| *span);
        if let Some(span) = span {
            self.declared.push((name.to_string(), span));
        }
    }

    fn hides(&self, name: &str, at: Span) -> bool {
        self.declared.iter().any(|(declared, span)| {
            declared == name && span.start <= at.start && at.end <= span.end
        })
    }

    fn scope_of(kind: &AstKind<'_>) -> Option<bool> {
        match kind {
            AstKind::Program(_)
            | AstKind::Function(_)
            | AstKind::ArrowFunctionExpression(_)
            | AstKind::StaticBlock(_) => Some(true),
            AstKind::BlockStatement(_)
            | AstKind::ForStatement(_)
            | AstKind::ForInStatement(_)
            | AstKind::ForOfStatement(_)
            | AstKind::SwitchStatement(_)
            | AstKind::CatchClause(_) => Some(false),
            _ => None,
        }
    }
}

impl<'a> Visit<'a> for Scopes {
    fn enter_node(&mut self, kind: AstKind<'a>) {
        // The name of a declared function belongs to the scope around it.
        if let AstKind::Function(function) = &kind
            && function.is_declaration()
            && let Some(id) = &function.id
        {
            self.declare(&id.name, false);
        }
        if let Some(is_function) = Self::scope_of(&kind) {
            self.open.push((kind.span(), is_function));
        }
    }

    fn leave_node(&mut self, kind: AstKind<'a>) {
        if Self::scope_of(&kind).is_some() {
            self.open.pop();
        }
    }

    fn visit_variable_declaration(&mut self, it: &VariableDeclaration<'a>) {
        let outer = std::mem::replace(&mut self.is_var, it.kind == VariableDeclarationKind::Var);
        walk::walk_variable_declaration(self, it);
        self.is_var = outer;
    }

    fn visit_binding_identifier(&mut self, it: &BindingIdentifier<'a>) {
        self.declare(&it.name, self.is_var);
    }

    /// Assigning an undeclared name creates it: the script's, not the tool's.
    fn visit_assignment_expression(&mut self, it: &AssignmentExpression<'a>) {
        if let AssignmentTarget::AssignmentTargetIdentifier(target) = &it.left
            && let Some((span, _)) = self.open.first()
        {
            self.declared.push((target.name.to_string(), *span));
        }
        walk::walk_assignment_expression(self, it);
    }
}

/// `root.a.b`, with the end of each member.
struct Chain<'a> {
    root: &'a str,
    root_span: Span,
    members: Vec<&'a str>,
    ends: Vec<u32>,
    /// Members up to the first `?.`, which an equivalent cannot cross.
    plain: usize,
}

fn chain<'a>(expression: &'a StaticMemberExpression<'a>) -> Option<Chain<'a>> {
    let mut links = vec![expression];
    let mut object = &expression.object;
    let root = loop {
        match object {
            Expression::StaticMemberExpression(inner) => {
                links.push(inner);
                object = &inner.object;
            }
            Expression::Identifier(root) => break root,
            _ => return None,
        }
    };
    links.reverse();
    Some(Chain {
        root: root.name.as_str(),
        root_span: root.span,
        members: links
            .iter()
            .map(|link| link.property.name.as_str())
            .collect(),
        ends: links.iter().map(|link| link.property.span.end).collect(),
        plain: links
            .iter()
            .position(|link| link.optional)
            .unwrap_or(links.len()),
    })
}

struct Edit {
    span: Span,
    text: String,
}

struct Rewriter<'s> {
    source: &'s str,
    dialect: ScriptDialect,
    scopes: &'s Scopes,
    edits: Vec<Edit>,
    notes: Vec<ScriptNote>,
    /// Roots left in the code, which `al.compat` provides.
    compat: BTreeSet<String>,
    /// Names of the old Postman sandbox left in the code.
    legacy: BTreeSet<String>,
    /// `test` and `expect` used as values in Bruno scripts.
    own_names: BTreeSet<String>,
    /// Global name → module of the libraries used without `require`.
    libraries: BTreeMap<String, &'static str>,
}

impl Rewriter<'_> {
    fn is_free(&self, name: &str, at: Span) -> bool {
        !self.scopes.hides(name, at)
    }

    fn is_root(&self, name: &str, at: Span) -> bool {
        rules::roots(self.dialect).contains(&name) && self.is_free(name, at)
    }

    fn is_legacy(&self, name: &str, at: Span) -> bool {
        self.dialect == ScriptDialect::Postman
            && rules::LEGACY_NAMES.contains(&name)
            && self.is_free(name, at)
    }

    fn replace(&mut self, start: u32, end: u32, text: impl Into<String>) {
        self.edits.push(Edit {
            span: Span::new(start, end),
            text: text.into(),
        });
    }

    fn note(&mut self, kind: ScriptNoteKind, at: Span, api: impl Into<String>) {
        let note = ScriptNote {
            kind,
            line: line_at(self.source, at.start as usize),
            api: api.into(),
        };
        // One note per API is enough: the first place it appears.
        if !self
            .notes
            .iter()
            .any(|known| known.kind == note.kind && known.api == note.api)
        {
            self.notes.push(note);
        }
    }

    /// Converts a chain that starts at one of the tool's objects. Returns
    /// whether the call it belongs to was replaced along with its `()`.
    fn convert(&mut self, chain: &Chain<'_>, use_: Use, call: Option<&CallExpression<'_>>) -> bool {
        let root = chain.root;
        let api = format!("{root}.{}", chain.members.join("."));
        self.describe(chain, &api);
        let whole = chain.plain == chain.members.len();
        let path = chain.members.join(".");
        let start = chain.root_span.start;
        let end = chain.ends.last().copied().unwrap_or(start);

        if whole && use_ == Use::Write {
            if let Some(to) = rules::write(root, &path) {
                self.replace(start, end, to);
                return false;
            }
        } else {
            if whole
                && use_ == Use::Call
                && let Some(call) = call
                && let Some((to, arguments)) = rules::call(root, &path)
                && let Some(swallowed) = self.accept(call, arguments)
            {
                self.replace(start, if swallowed { call.span.end } else { end }, to);
                return swallowed;
            }
            if let Some((count, to)) = rules::value(root, &chain.members[..chain.plain]) {
                // `res.body = x` and `delete` change the object, not a copy.
                if use_ != Use::Write || chain.members.len() > count {
                    self.replace(start, chain.ends[count - 1], to);
                    return false;
                }
            }
        }
        self.keep(root);
        false
    }

    /// Leaves a root in the code, to be provided by `al.compat`.
    fn keep(&mut self, root: &str) {
        self.compat.insert(root.to_string());
    }

    /// Whether the arguments allow the exact equivalent, and whether the
    /// parentheses go away with it.
    fn accept(&mut self, call: &CallExpression<'_>, arguments: Arguments) -> Option<bool> {
        let first = call.arguments.first();
        match arguments {
            Arguments::Any => Some(false),
            Arguments::NoneBecomesValue => call.arguments.is_empty().then_some(true),
            Arguments::NoneBecomesCall => call.arguments.is_empty().then_some(false),
            Arguments::Name => (!matches!(
                first,
                None | Some(
                    Argument::ObjectExpression(_)
                        | Argument::ArrayExpression(_)
                        | Argument::FunctionExpression(_)
                        | Argument::ArrowFunctionExpression(_)
                        | Argument::SpreadElement(_)
                )
            ))
            .then_some(false),
            Arguments::Pair => {
                let [Argument::ObjectExpression(object)] = call.arguments.as_slice() else {
                    return None;
                };
                let [
                    ObjectPropertyKind::ObjectProperty(name),
                    ObjectPropertyKind::ObjectProperty(value),
                ] = object.properties.as_slice()
                else {
                    return None;
                };
                let is = |property: &ObjectProperty<'_>, expected: &str| {
                    !property.shorthand
                        && !property.computed
                        && !property.method
                        && property.key.static_name().as_deref() == Some(expected)
                };
                if !is(name, "key") || !is(value, "value") {
                    return None;
                }
                let (name, value) = (name.value.span(), value.value.span());
                let removed = [
                    Span::new(object.span.start, name.start),
                    Span::new(name.end, value.start),
                    Span::new(value.end, object.span.end),
                ];
                // A comment between the parts would be lost.
                if removed
                    .iter()
                    .any(|span| span.source_text(self.source).contains('/'))
                {
                    return None;
                }
                self.replace(removed[0].start, removed[0].end, "");
                self.replace(removed[1].start, removed[1].end, ", ");
                self.replace(removed[2].start, removed[2].end, "");
                Some(false)
            }
        }
    }

    fn describe(&mut self, chain: &Chain<'_>, api: &str) {
        let at = chain.root_span;
        if rules::is_unsupported(chain.root, &chain.members) {
            self.note(ScriptNoteKind::Unsupported, at, api);
        }
        match (chain.root, chain.members.first().copied()) {
            (_, Some("sendRequest")) => self.note(ScriptNoteKind::Network, at, api),
            ("pm" | "insomnia", Some("globals" | "baseGlobals")) => {
                self.note(
                    ScriptNoteKind::Globals,
                    at,
                    format!("{}.globals", chain.root),
                );
            }
            ("postman", Some(name)) if name.contains("Global") => {
                self.note(ScriptNoteKind::Globals, at, "postman.*GlobalVariable");
            }
            ("bru", Some(name)) if name.contains("GlobalEnv") => {
                self.note(ScriptNoteKind::Globals, at, "bru.*GlobalEnvVar");
            }
            _ => {}
        }
    }

    /// Points a `require` to where Alcy loads the module from.
    fn convert_require(&mut self, call: &CallExpression<'_>) {
        let Some(Argument::StringLiteral(name)) = call.arguments.first() else {
            self.note(ScriptNoteKind::UnknownModule, call.span, "require");
            return;
        };
        let module = name.value.as_str();
        match rules::module(module) {
            Module::Bundled => {
                if module == "axios" {
                    self.note(ScriptNoteKind::Network, call.span, module);
                }
            }
            Module::AsWritten => self.note(ScriptNoteKind::NpmPackage, call.span, module),
            Module::Npm(package) => {
                self.replace(name.span.start, name.span.end, format!("'{package}'"));
                self.note(ScriptNoteKind::NpmPackage, call.span, package);
            }
            Module::Unknown => self.note(ScriptNoteKind::UnknownModule, call.span, module),
        }
    }

    /// A name on its own, outside a chain that was converted.
    fn convert_name(&mut self, name: &str, at: Span) {
        if self.is_root(name, at) {
            // Taken apart or passed on: its network use is not in a chain.
            if self.source.contains("sendRequest") {
                self.note(ScriptNoteKind::Network, at, format!("{name}.sendRequest"));
            }
            self.keep(name);
        } else if self.is_legacy(name, at) {
            match name {
                "responseBody" => self.replace(at.start, at.end, "al.response.body"),
                "responseTime" => self.replace(at.start, at.end, "al.response.time"),
                _ => {
                    self.legacy.insert(name.to_string());
                }
            }
        } else if self.dialect == ScriptDialect::Bruno
            && matches!(name, "test" | "expect")
            && self.is_free(name, at)
        {
            self.own_names.insert(name.to_string());
        } else if name == "fetch" && self.is_free(name, at) {
            self.note(ScriptNoteKind::Unsupported, at, name);
        } else if name == "process" && self.is_free(name, at) {
            self.note(ScriptNoteKind::Unsupported, at, "process.env");
        } else if self.is_free(name, at)
            && let Some(module) = rules::global_library(self.dialect, name)
        {
            self.libraries.insert(name.to_string(), module);
            if let Module::Npm(package) = rules::module(module) {
                self.note(ScriptNoteKind::NpmPackage, at, package);
            }
        }
    }

    /// `tests['name'] = condition`, the assertion of the old sandbox.
    fn convert_legacy_test(&mut self, it: &ExpressionStatement<'_>) -> Option<(Span, Span)> {
        let Expression::AssignmentExpression(assignment) = &it.expression else {
            return None;
        };
        if !assignment.operator.is_assign() {
            return None;
        }
        let start = assignment.span.start;
        let value = assignment.right.span();
        let (object, name) = match &assignment.left {
            AssignmentTarget::ComputedMemberExpression(member) => {
                (&member.object, member.expression.span())
            }
            AssignmentTarget::StaticMemberExpression(member) => {
                (&member.object, member.property.span)
            }
            _ => return None,
        };
        let Expression::Identifier(object) = object else {
            return None;
        };
        if object.name != "tests" || !self.is_legacy("tests", object.span) {
            return None;
        }
        let is_static = matches!(
            &assignment.left,
            AssignmentTarget::StaticMemberExpression(_)
        );
        let quote = if is_static { "'" } else { "" };
        self.replace(start, name.start, format!("al.test({quote}"));
        self.replace(
            name.end,
            value.start,
            format!("{quote}, () => {{ al.expect("),
        );
        self.replace(value.end, assignment.span.end, "");
        self.replace(
            assignment.span.end,
            assignment.span.end,
            ").toBeTruthy(); })",
        );
        Some((name, value))
    }

    fn finish(mut self) -> Translation {
        self.edits
            .sort_by_key(|edit| (edit.span.start, edit.span.end));
        let mut header = String::new();
        for (name, module) in &self.libraries {
            let module = match rules::module(module) {
                Module::Npm(package) => package,
                _ => module,
            };
            header.push_str(&format!("const {name} = require('{module}');\n"));
        }
        // `postman` belongs to the old sandbox, together with its globals.
        if self.compat.remove("postman") {
            self.legacy.insert("postman".to_string());
        }
        let list = |names: &BTreeSet<String>| names.iter().cloned().collect::<Vec<_>>().join(", ");
        if !self.own_names.is_empty() {
            header.push_str(&format!("const {{ {} }} = al;\n", list(&self.own_names)));
        }
        if !self.compat.is_empty() {
            header.push_str(&match self.dialect {
                ScriptDialect::Postman => "const pm = al.compat('postman');\n".to_string(),
                ScriptDialect::Insomnia => "const insomnia = al.compat('insomnia');\n".to_string(),
                ScriptDialect::Bruno => {
                    format!("const {{ {} }} = al.compat('bruno');\n", list(&self.compat))
                }
            });
        }
        if !self.legacy.is_empty() {
            header.push_str(&format!(
                "const {{ {} }} = al.compat('postman-legacy');\n",
                list(&self.legacy)
            ));
        }
        if !header.is_empty() {
            header.push('\n');
        }

        let mut out = header;
        let mut at = 0;
        for edit in &self.edits {
            let (start, end) = (edit.span.start as usize, edit.span.end as usize);
            if start < at {
                continue;
            }
            out.push_str(&self.source[at..start]);
            out.push_str(&edit.text);
            at = end;
        }
        out.push_str(&self.source[at..]);
        self.notes.sort_by_key(|note| (note.kind, note.line));
        Translation {
            source: out,
            notes: self.notes,
            uses_compat: !self.compat.is_empty() || !self.legacy.is_empty(),
        }
    }
}

impl<'a> Visit<'a> for Rewriter<'_> {
    fn visit_call_expression(&mut self, it: &CallExpression<'a>) {
        let mut callee_done = false;
        match &it.callee {
            Expression::Identifier(callee)
                if callee.name == "require" && self.is_free("require", callee.span) =>
            {
                self.convert_require(it);
                callee_done = true;
            }
            Expression::Identifier(callee)
                if self.dialect == ScriptDialect::Bruno
                    && matches!(callee.name.as_str(), "test" | "expect")
                    && self.is_free(&callee.name, callee.span) =>
            {
                self.replace(
                    callee.span.start,
                    callee.span.end,
                    format!("al.{}", callee.name),
                );
                callee_done = true;
            }
            // The old sandbox gave texts a `has` of their own.
            Expression::StaticMemberExpression(member)
                if member.property.name == "has"
                    && matches!(&member.object, Expression::Identifier(object)
                        if object.name == "responseBody"
                            && self.is_legacy("responseBody", object.span)) =>
            {
                self.replace(
                    member.span.start,
                    member.span.end,
                    "al.response.body.includes",
                );
                callee_done = true;
            }
            Expression::StaticMemberExpression(member) => {
                if let Some(chain) = chain(member)
                    && self.is_root(chain.root, chain.root_span)
                {
                    if chain.members == ["require"] {
                        self.convert_require(it);
                    }
                    if self.convert(
                        &chain,
                        if it.optional { Use::Read } else { Use::Call },
                        Some(it),
                    ) {
                        return;
                    }
                    callee_done = true;
                }
            }
            _ => {}
        }
        if !callee_done {
            self.visit_expression(&it.callee);
        }
        for argument in &it.arguments {
            self.visit_argument(argument);
        }
    }

    fn visit_assignment_expression(&mut self, it: &AssignmentExpression<'a>) {
        if let AssignmentTarget::StaticMemberExpression(member) = &it.left
            && let Some(chain) = chain(member)
            && self.is_root(chain.root, chain.root_span)
        {
            // Only text can take the place of these properties.
            let takes_text =
                it.operator.is_assign() && !matches!(it.right, Expression::ObjectExpression(_));
            if takes_text {
                self.convert(&chain, Use::Write, None);
            } else {
                self.keep(chain.root);
            }
            self.visit_expression(&it.right);
            return;
        }
        walk::walk_assignment_expression(self, it);
    }

    fn visit_static_member_expression(&mut self, it: &StaticMemberExpression<'a>) {
        if let Some(chain) = chain(it) {
            if self.is_root(chain.root, chain.root_span) {
                self.convert(&chain, Use::Read, None);
                return;
            }
            if chain.root == "responseCode" && self.is_legacy(chain.root, chain.root_span) {
                let to = match chain.members[0] {
                    "code" => "al.response.status",
                    "name" => "al.response.statusText",
                    _ => {
                        self.legacy.insert(chain.root.to_string());
                        return;
                    }
                };
                self.replace(chain.root_span.start, chain.ends[0], to);
                return;
            }
        }
        walk::walk_static_member_expression(self, it);
    }

    fn visit_expression_statement(&mut self, it: &ExpressionStatement<'a>) {
        if self.convert_legacy_test(it).is_some()
            && let Expression::AssignmentExpression(assignment) = &it.expression
        {
            if let AssignmentTarget::ComputedMemberExpression(member) = &assignment.left {
                self.visit_expression(&member.expression);
            }
            self.visit_expression(&assignment.right);
            return;
        }
        walk::walk_expression_statement(self, it);
    }

    fn visit_object_property(&mut self, it: &ObjectProperty<'a>) {
        // `{ responseBody }` needs its name once the value changes.
        if it.shorthand
            && let PropertyKey::StaticIdentifier(key) = &it.key
            && matches!(key.name.as_str(), "responseBody" | "responseTime")
            && self.is_legacy(&key.name, key.span)
        {
            self.replace(key.span.start, key.span.start, format!("{}: ", key.name));
        }
        walk::walk_object_property(self, it);
    }

    fn visit_identifier_reference(&mut self, it: &IdentifierReference<'a>) {
        self.convert_name(&it.name, it.span);
    }
}

#[cfg(test)]
mod tests;
