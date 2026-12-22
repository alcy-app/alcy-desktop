//! Names that produce a new value each time they are used, such as
//! `{{$guid}}`. They follow the names used by the formats Alcy imports.

pub const DYNAMIC_VARIABLES: [&str; 5] = [
    "$guid",
    "$randomUUID",
    "$timestamp",
    "$isoTimestamp",
    "$randomInt",
];

pub fn is_dynamic_variable(name: &str) -> bool {
    DYNAMIC_VARIABLES.contains(&name)
}
