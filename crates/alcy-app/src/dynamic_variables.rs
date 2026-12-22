//! Values of `{{$guid}}` and the other names that change at each use.

use std::time::{SystemTime, UNIX_EPOCH};

use alcy_domain::iso_utc;

/// A new value for `name`, or `None` when it is not a dynamic variable.
pub(crate) fn dynamic_value(name: &str) -> Option<String> {
    let now = || {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |elapsed| elapsed.as_millis() as u64)
    };
    match name {
        "$guid" | "$randomUUID" => random::<16>().map(uuid_v4),
        "$timestamp" => Some((now() / 1000).to_string()),
        "$isoTimestamp" => Some(iso_utc(now())),
        // From 0 to 1000, like in the formats it comes from.
        "$randomInt" => random::<4>().map(|bytes| (u32::from_le_bytes(bytes) % 1001).to_string()),
        _ => None,
    }
}

fn random<const N: usize>() -> Option<[u8; N]> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).ok()?;
    Some(bytes)
}

fn uuid_v4(mut bytes: [u8; 16]) -> String {
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let hex: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    [
        &hex[..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..],
    ]
    .join("-")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_dynamic_variable_has_a_value() {
        for name in alcy_domain::DYNAMIC_VARIABLES {
            assert!(dynamic_value(name).is_some(), "{name}");
        }
        assert_eq!(dynamic_value("$other"), None);
    }

    #[test]
    fn guids_are_version_4_and_new_each_time() {
        assert_eq!(uuid_v4([0xff; 16]), "ffffffff-ffff-4fff-bfff-ffffffffffff");
        assert_ne!(dynamic_value("$guid"), dynamic_value("$guid"));
    }
}
