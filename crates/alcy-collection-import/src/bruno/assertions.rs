//! Turns the parts of a request that are not code, but act like it, into
//! readable script: assertions and variables taken from the response.

use super::bru_syntax::Pair;

const UNARY: [&str; 13] = [
    "isEmpty",
    "isNotEmpty",
    "isNull",
    "isUndefined",
    "isDefined",
    "isTruthy",
    "isFalsy",
    "isJson",
    "isNumber",
    "isString",
    "isBoolean",
    "isArray",
    "isNotNull",
];

const BINARY: [&str; 15] = [
    "eq",
    "neq",
    "gt",
    "gte",
    "lt",
    "lte",
    "in",
    "notIn",
    "contains",
    "notContains",
    "length",
    "matches",
    "notMatches",
    "startsWith",
    "endsWith",
];

/// `al.variables.set` for each variable of the request itself, which Alcy
/// does not have.
pub(super) fn request_variables(variables: &[Pair]) -> String {
    lines(variables, |pair| {
        format!(
            "al.variables.set({}, {});",
            quote(&pair.name),
            template(&pair.value)
        )
    })
}

/// Variables whose value is an expression over the response.
pub(super) fn captures(variables: &[Pair]) -> String {
    lines(variables, |pair| {
        let name = pair.name.trim_start_matches('@');
        format!("bru.setVar({}, {});", quote(name), pair.value)
    })
}

/// Each assertion as a test named after it.
pub(super) fn tests(assertions: &[Pair]) -> String {
    lines(assertions, |pair| {
        format!(
            "test({}, () => {{\n  {}\n}});",
            quote(&format!("{}: {}", pair.name, pair.value)),
            check(&pair.name, &pair.value)
        )
    })
}

fn lines(pairs: &[Pair], write: impl Fn(&Pair) -> String) -> String {
    pairs
        .iter()
        .filter(|pair| pair.enabled && !pair.name.is_empty())
        .map(write)
        .collect::<Vec<_>>()
        .join("\n")
}

fn check(actual: &str, rule: &str) -> String {
    let rule = rule.trim();
    let (word, rest) = rule.split_once(char::is_whitespace).unwrap_or((rule, ""));
    let rest = rest.trim();
    if UNARY.contains(&word) && rest.is_empty() {
        let assertion = match word {
            "isEmpty" => "to.be.empty",
            "isNotEmpty" => "to.not.be.empty",
            "isNull" => "to.be.null",
            "isNotNull" => "to.not.be.null",
            "isUndefined" => "to.be.undefined",
            "isDefined" => "to.not.be.undefined",
            "isTruthy" => return format!("expect(Boolean({actual})).to.be.true;"),
            "isFalsy" => return format!("expect(Boolean({actual})).to.be.false;"),
            "isJson" => "to.be.an('object')",
            "isNumber" => "to.be.a('number')",
            "isString" => "to.be.a('string')",
            "isBoolean" => "to.be.a('boolean')",
            _ => "to.be.an('array')",
        };
        return format!("expect({actual}).{assertion};");
    }
    if word == "between" {
        let bounds = list(rest);
        return format!("expect({actual}).to.be.within({bounds});");
    }
    // Without an operator the rule is the expected value itself.
    let (operator, expected) = if BINARY.contains(&word) {
        (word, rest)
    } else {
        ("eq", rule)
    };
    // The value of a variable is always text.
    if expected.contains("{{") && matches!(operator, "eq" | "neq") {
        let not = if operator == "neq" { "not." } else { "" };
        return format!(
            "expect(String({actual})).to.{not}equal({});",
            literal(expected)
        );
    }
    let assertion = match operator {
        "eq" => format!("to.equal({})", literal(expected)),
        "neq" => format!("to.not.equal({})", literal(expected)),
        "gt" => format!("to.be.above({})", literal(expected)),
        "gte" => format!("to.be.at.least({})", literal(expected)),
        "lt" => format!("to.be.below({})", literal(expected)),
        "lte" => format!("to.be.at.most({})", literal(expected)),
        "in" => format!("to.be.oneOf([{}])", list(expected)),
        "notIn" => format!("to.not.be.oneOf([{}])", list(expected)),
        "contains" => format!("to.include({})", literal(expected)),
        "notContains" => format!("to.not.include({})", literal(expected)),
        "length" => format!("to.have.lengthOf({})", literal(expected)),
        "matches" => format!("to.match({})", pattern(expected)),
        "notMatches" => format!("to.not.match({})", pattern(expected)),
        operator => {
            return format!(
                "expect(String({actual}).{operator}({})).to.be.true;",
                template(unquote(expected))
            );
        }
    };
    format!("expect({actual}).{assertion};")
}

fn list(values: &str) -> String {
    values
        .trim_matches(['[', ']'])
        .split(',')
        .map(|value| literal(value.trim()))
        .collect::<Vec<_>>()
        .join(", ")
}

/// Numbers, `true`, `false`, `null` and `undefined` keep their type; anything
/// else is text.
fn literal(value: &str) -> String {
    let is_number = value.parse::<f64>().is_ok_and(f64::is_finite);
    if is_number || matches!(value, "true" | "false" | "null" | "undefined") {
        return value.to_string();
    }
    template(unquote(value))
}

fn unquote(value: &str) -> &str {
    ['\'', '"']
        .iter()
        .find_map(|quote| value.strip_prefix(*quote)?.strip_suffix(*quote))
        .unwrap_or(value)
}

fn pattern(value: &str) -> String {
    let is_literal = value.len() > 2
        && value.starts_with('/')
        && value.rsplit_once('/').is_some_and(|(before, flags)| {
            !before.is_empty() && flags.chars().all(|flag| flag.is_ascii_lowercase())
        });
    if is_literal {
        return value.to_string();
    }
    format!("new RegExp({})", template(unquote(value)))
}

fn template(value: &str) -> String {
    if value.contains("{{") {
        format!("al.variables.replaceIn({})", quote(value))
    } else {
        quote(value)
    }
}

fn quote(value: &str) -> String {
    let mut text = String::with_capacity(value.len() + 2);
    text.push('\'');
    for char in value.chars() {
        match char {
            '\'' => text.push_str("\\'"),
            '\\' => text.push_str("\\\\"),
            '\n' => text.push_str("\\n"),
            '\r' => text.push_str("\\r"),
            '\u{2028}' => text.push_str("\\u2028"),
            '\u{2029}' => text.push_str("\\u2029"),
            char => text.push(char),
        }
    }
    text.push('\'');
    text
}

#[cfg(test)]
mod rule_tests {
    use super::*;

    #[test]
    fn rules_become_the_assertion_a_person_would_write() {
        for (actual, rule, expected) in [
            ("res.status", "eq 200", "expect(res.status).to.equal(200);"),
            ("res.status", "200", "expect(res.status).to.equal(200);"),
            (
                "res.status",
                "in 200, 201",
                "expect(res.status).to.be.oneOf([200, 201]);",
            ),
            (
                "res.body.name",
                "eq 'Ada'",
                "expect(res.body.name).to.equal('Ada');",
            ),
            (
                "res.body.name",
                "contains it's",
                "expect(res.body.name).to.include('it\\'s');",
            ),
            (
                "res.body.list",
                "length 2",
                "expect(res.body.list).to.have.lengthOf(2);",
            ),
            (
                "res.body.id",
                "isDefined",
                "expect(res.body.id).to.not.be.undefined;",
            ),
            (
                "res.body.id",
                "between 1, 9",
                "expect(res.body.id).to.be.within(1, 9);",
            ),
            (
                "res.body.id",
                "matches /^a/i",
                "expect(res.body.id).to.match(/^a/i);",
            ),
            (
                "res.body.id",
                "matches ^\\d+$",
                "expect(res.body.id).to.match(new RegExp('^\\\\d+$'));",
            ),
            (
                "res.body.id",
                "startsWith a",
                "expect(String(res.body.id).startsWith('a')).to.be.true;",
            ),
            (
                "res.body.id",
                "eq {{id}}",
                "expect(String(res.body.id)).to.equal(al.variables.replaceIn('{{id}}'));",
            ),
        ] {
            assert_eq!(check(actual, rule), expected);
        }
    }
}
