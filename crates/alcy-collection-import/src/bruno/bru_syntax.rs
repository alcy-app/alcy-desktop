//! Reads the blocks of a `.bru` file. A block starts at the first column with
//! `label {` and ends at a line with only `}` there; what is inside is
//! indented, so braces and quotes of a script never matter.

/// `name: value` in a dictionary block; a leading `~` disables it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(super) struct Pair {
    pub name: String,
    pub value: String,
    pub enabled: bool,
}

struct Block<'a> {
    label: &'a str,
    lines: Vec<&'a str>,
}

pub(super) struct BruFile<'a> {
    blocks: Vec<Block<'a>>,
}

impl<'a> BruFile<'a> {
    pub fn parse(source: &'a str) -> Self {
        let mut blocks = Vec::new();
        let mut lines = source.trim_start_matches('\u{feff}').lines();
        while let Some(line) = lines.next() {
            let line = line.trim_end();
            if line.starts_with(char::is_whitespace) {
                continue;
            }
            if let Some((label, items)) =
                line.strip_suffix(']').and_then(|line| line.split_once('['))
            {
                blocks.push(Block {
                    label: label.trim(),
                    lines: vec![items],
                });
                continue;
            }
            let (label, end) = match (line.strip_suffix('{'), line.strip_suffix('[')) {
                (Some(label), _) => (label, "}"),
                (_, Some(label)) => (label, "]"),
                _ => continue,
            };
            blocks.push(Block {
                label: label.trim(),
                lines: lines
                    .by_ref()
                    .take_while(|line| line.trim_end() != end)
                    .collect(),
            });
        }
        Self { blocks }
    }

    fn block(&self, label: &str) -> Option<&Block<'a>> {
        self.blocks.iter().find(|block| block.label == label)
    }

    pub fn has(&self, label: &str) -> bool {
        self.block(label).is_some()
    }

    /// Text of a script, body or documentation block, without its indentation.
    pub fn text(&self, label: &str) -> Option<String> {
        self.block(label).map(|block| {
            outdent(&block.lines, 2)
                .trim_matches('\n')
                .trim_end()
                .to_string()
        })
    }

    /// Names of a `label [ a, b ]` block.
    pub fn names(&self, label: &str) -> Vec<Pair> {
        self.block(label)
            .into_iter()
            .flat_map(|block| block.lines.iter())
            .flat_map(|line| line.split(','))
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .map(|name| Pair {
                name: name.trim_start_matches('~').trim().to_string(),
                value: String::new(),
                enabled: !name.starts_with('~'),
            })
            .collect()
    }

    pub fn field(&self, label: &str, name: &str) -> Option<String> {
        self.pairs(label)
            .into_iter()
            .find(|pair| pair.enabled && pair.name == name)
            .map(|pair| pair.value)
            .filter(|value| !value.is_empty())
    }

    pub fn pairs(&self, label: &str) -> Vec<Pair> {
        let mut pairs = Vec::new();
        let Some(block) = self.block(label) else {
            return pairs;
        };
        let mut lines = block.lines.iter().copied();
        while let Some(line) = lines.next() {
            let line = line.trim();
            let enabled = !line.starts_with('~');
            let Some((name, value)) = split_pair(line.trim_start_matches('~').trim_start()) else {
                continue;
            };
            let value = match value.strip_prefix("'''") {
                None => value.to_string(),
                Some(first) => match first.split_once("'''") {
                    Some((inline, _)) => inline.to_string(),
                    None => {
                        let text: Vec<&str> = lines
                            .by_ref()
                            .take_while(|line| !line.trim_start().starts_with("'''"))
                            .collect();
                        outdent(&text, 4)
                    }
                },
            };
            if !name.is_empty() {
                pairs.push(Pair {
                    name,
                    value,
                    enabled,
                });
            }
        }
        pairs
    }
}

/// `name: value`, or `"name with: colon": value`.
fn split_pair(line: &str) -> Option<(String, &str)> {
    if let Some(quoted) = line.strip_prefix('"') {
        let mut name = String::new();
        let mut chars = quoted.char_indices();
        while let Some((at, char)) = chars.next() {
            match char {
                '\\' => name.extend(chars.next().map(|(_, char)| char)),
                '"' => {
                    let value = quoted[at + 1..].trim_start().strip_prefix(':')?;
                    return Some((name, value.trim()));
                }
                _ => name.push(char),
            }
        }
        return None;
    }
    let (name, value) = line.split_once(':')?;
    // An annotation such as `@description('a: b')`, not a pair.
    if name.starts_with('@') && name.contains('(') {
        return None;
    }
    Some((name.trim().to_string(), value.trim()))
}

fn outdent(lines: &[&str], spaces: usize) -> String {
    lines
        .iter()
        .map(|line| {
            let indented = line.len() - line.trim_start_matches(' ').len();
            &line[indented.min(spaces)..]
        })
        .collect::<Vec<_>>()
        .join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    const FILE: &str = "meta {\n  name: Don't stop\n  seq: 2\n}\n\nheaders {\n  Accept: application/json\n  ~X-Off: 1\n  \"X: odd\": a:b\n  long: '''\n    one\n      two\n  '''\n}\n\nscript:pre-request {\n  if (a) {\n    call('it\\'s }');\n  }\n}\n\ndocs {\n  get {\n    text\n}\n\nvars:secret [\n  token,\n  ~old\n]\n";

    #[test]
    fn blocks_end_only_at_the_first_column() {
        let file = BruFile::parse(FILE);

        assert_eq!(
            file.text("script:pre-request").unwrap(),
            "if (a) {\n  call('it\\'s }');\n}"
        );
        // A label inside the text of another block is not a block.
        assert!(!file.has("get"));
        assert_eq!(file.field("meta", "name").unwrap(), "Don't stop");
    }

    #[test]
    fn pairs_keep_disabled_quoted_and_multi_line_values() {
        let pairs = BruFile::parse(FILE).pairs("headers");

        let read: Vec<_> = pairs
            .iter()
            .map(|pair| (&*pair.name, &*pair.value, pair.enabled))
            .collect();
        assert_eq!(
            read,
            [
                ("Accept", "application/json", true),
                ("X-Off", "1", false),
                ("X: odd", "a:b", true),
                ("long", "one\n  two", true),
            ]
        );
    }

    #[test]
    fn lists_are_read_in_one_or_several_lines() {
        let names = |source: &str| -> Vec<(String, bool)> {
            BruFile::parse(source)
                .names("vars:secret")
                .into_iter()
                .map(|pair| (pair.name, pair.enabled))
                .collect()
        };
        let expected = [("token".to_string(), true), ("old".to_string(), false)];
        assert_eq!(names(FILE), expected);
        assert_eq!(names("vars:secret [token, ~old]\n"), expected);
    }
}
