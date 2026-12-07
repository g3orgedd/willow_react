//! CLARiSOFT-compatible segmentation and mask selection for QR Model 2.
use qrcodegen::{Mask, QrCode, QrCodeEcc, QrSegment, Version};
use serde::Serialize;
use serde_json::{json, Value};
use std::fmt::Write;

const MAX_INPUT_UNITS: usize = 7089;
const ALPHANUMERIC: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";
const CORRECTION_LEVELS: [QrCodeEcc; 4] = [
    QrCodeEcc::Low,
    QrCodeEcc::Medium,
    QrCodeEcc::Quartile,
    QrCodeEcc::High,
];

#[derive(Serialize)]
pub struct Artwork {
    size: i32,
    total: i32,
    quiet: i32,
    path: String,
}

#[derive(PartialEq, Eq)]
enum Mode {
    Numeric,
    Alphanumeric,
    Byte,
}

fn numeric_bits(len: usize) -> usize {
    (len * 10).div_ceil(3)
}

fn alpha_bits(len: usize) -> usize {
    (len * 11).div_ceil(2)
}

// Compute mode changes on ASCII bytes. A scan only stops at an ASCII byte
// or the end of the string, so supplementary characters stay intact in Byte mode.
fn segments(value: &str, version: u8) -> Vec<QrSegment> {
    let version_band = usize::from((version.max(1) + 7) / 17);
    let numeric_header = 14 + 2 * version_band;
    let alpha_header = 13 + 2 * version_band;
    let bytes = value.as_bytes();
    let byte_at = |i| bytes.get(i).copied().unwrap_or(0);
    let alpha_at = |i| ALPHANUMERIC.contains(&byte_at(i));
    let mut result = Vec::new();
    let mut start = 0;
    while start < bytes.len() {
        let mut end = start;
        let mut mode = Mode::Byte;
        if byte_at(start).is_ascii_digit() {
            while byte_at(end).is_ascii_digit() {
                end += 1;
            }
            let count = end - start;
            mode = Mode::Numeric;
            if byte_at(end) >= 128 && numeric_header + numeric_bits(count) > 8 * count {
                mode = Mode::Byte;
            } else if alpha_at(end)
                && numeric_header + numeric_bits(count) + 6 > alpha_bits(count + 1)
            {
                mode = Mode::Alphanumeric;
            }
        } else if alpha_at(start) {
            mode = Mode::Alphanumeric;
        }

        if mode == Mode::Alphanumeric {
            end = start;
            while alpha_at(end) {
                if !byte_at(end).is_ascii_digit() {
                    end += 1;
                    continue;
                }
                let mut next = end + 1;
                while byte_at(next).is_ascii_digit() {
                    next += 1;
                }
                // Split a digit run only if the smaller payload pays for the header.
                if alpha_bits(end - start) + numeric_header + numeric_bits(next - end)
                    < alpha_bits(next - start)
                {
                    break;
                }
                end = next;
            }
            if byte_at(end) >= 128 && alpha_header + alpha_bits(end - start) > 8 * (end - start) {
                mode = Mode::Byte;
            }
        }

        let segment = match mode {
            Mode::Byte => {
                while end < bytes.len() && !alpha_at(end) {
                    end += 1;
                }
                QrSegment::make_bytes(&bytes[start..end])
            }
            Mode::Alphanumeric => QrSegment::make_alphanumeric(&value[start..end]),
            Mode::Numeric => QrSegment::make_numeric(&value[start..end]),
        };
        result.push(segment);
        start = end;
    }
    result
}

fn encode_first_mask(
    value: &str,
    version: u8,
    error_level: u8,
) -> Option<(Vec<QrSegment>, QrCode)> {
    if version > 40
        || value.is_empty()
        || value.contains('\0')
        || value.encode_utf16().take(MAX_INPUT_UNITS + 1).count() > MAX_INPUT_UNITS
    {
        return None;
    }
    let correction = *CORRECTION_LEVELS.get(usize::from(error_level))?;
    let segments = segments(value, version);
    let min_version = Version::new(version.max(1));
    let max_version = if version == 0 {
        Version::MAX
    } else {
        min_version
    };
    let code = QrCode::encode_segments_advanced(
        &segments,
        correction,
        min_version,
        max_version,
        Some(Mask::new(0)),
        false,
    )
    .ok()?;
    Some((segments, code))
}

pub fn fits(value: &str, version: u8, error_level: u8) -> bool {
    encode_first_mask(value, version, error_level).is_some()
}

fn run_penalty(runs: &mut [i32]) -> i32 {
    if runs[0] == 0 {
        runs[0] = -1;
    }
    let mut penalty = 0;
    for (i, &length) in runs.iter().enumerate() {
        if length >= 5 {
            penalty += length - 2;
        }
        if i < 3 || i % 2 == 0 || i + 2 >= runs.len() || length % 3 != 0 {
            continue;
        }
        let unit = length / 3;
        if runs[i - 2] == unit
            && runs[i - 1] == unit
            && runs[i + 1] == unit
            && runs[i + 2] == unit
            && (runs[i - 3] < 0
                || runs[i - 3] >= 4 * unit
                || runs.get(i + 3).is_none_or(|&after| after >= 4 * unit))
        {
            penalty += 40;
        }
    }
    penalty
}

fn add_module(runs: &mut Vec<i32>, previous: &mut bool, black: bool) {
    if black != *previous {
        *previous = black;
        runs.push(0);
    }
    *runs.last_mut().expect("white run is present") += 1;
}

// Score the symbol with both copies of format information left blank. Keep
// version information, the fixed dark module, and timing patterns in the score.
fn mask_penalty(code: &QrCode) -> i32 {
    let size = code.size();
    let sample = |x, y| {
        let format_row = y == 8 && ((x <= 8 && x != 6) || x >= size - 8);
        let format_col = x == 8 && ((y <= 8 && y != 6) || y >= size - 7);
        !format_row && !format_col && code.get_module(x, y)
    };
    let mut dark = 0;
    let mut penalty = 0;
    let mut row_runs = Vec::with_capacity(size as usize + 1);
    let mut col_runs = Vec::with_capacity(size as usize + 1);
    for i in 0..size {
        row_runs.clear();
        row_runs.push(0);
        col_runs.clear();
        col_runs.push(0);
        let (mut row_black, mut col_black) = (false, false);
        for j in 0..size {
            let row = sample(j, i);
            add_module(&mut row_runs, &mut row_black, row);
            add_module(&mut col_runs, &mut col_black, sample(i, j));
            dark += i32::from(row);
            if i > 0
                && j > 0
                && row == sample(j - 1, i)
                && row == sample(j, i - 1)
                && row == sample(j - 1, i - 1)
            {
                penalty += 3;
            }
        }
        penalty += run_penalty(&mut row_runs) + run_penalty(&mut col_runs);
    }
    penalty + 10 * ((dark * 100 / (size * size) - 50).abs() / 5)
}

pub fn artwork(
    value: &str,
    version: u8,
    error_level: u8,
    quiet: bool,
    mirror: bool,
) -> Option<Artwork> {
    let (segments, mut code) = encode_first_mask(value, version, error_level)?;
    let mut best = mask_penalty(&code);
    let correction = code.error_correction_level();
    let version = code.version();
    for mask in 1..8 {
        let candidate = QrCode::encode_segments_advanced(
            &segments,
            correction,
            version,
            version,
            Some(Mask::new(mask)),
            false,
        )
        .expect("the segments already fit this version");
        let penalty = mask_penalty(&candidate);
        if penalty < best {
            best = penalty;
            code = candidate;
        }
    }

    let size = code.size();
    let quiet = if quiet { 4 } else { 0 };
    let mut path = String::new();
    for y in 0..size {
        let mut x = 0;
        while x < size {
            if !code.get_module(x, y) {
                x += 1;
                continue;
            }
            let start = x;
            while x < size && code.get_module(x, y) {
                x += 1;
            }
            let length = x - start;
            let left = quiet + if mirror { size - x } else { start };
            write!(path, "M{} {}h{length}v1h-{length}z", left, quiet + y)
                .expect("writing to String is infallible");
        }
    }
    Some(Artwork {
        size,
        total: size + 2 * quiet,
        quiet,
        path,
    })
}

fn number_arg(args: &Value, key: &str, default: u8) -> Option<u8> {
    match args.get(key) {
        None | Some(Value::Null) => Some(default),
        Some(value) => u8::try_from(value.as_u64()?).ok(),
    }
}

pub(crate) fn dispatch(action: &str, args: &Value) -> Result<Value, String> {
    let input = args["value"].as_str().and_then(|value| {
        Some((
            value,
            number_arg(args, "version", 0)?,
            number_arg(args, "errorLevel", 1)?,
        ))
    });
    match action {
        "fits" => Ok(json!(input.is_some_and(|(value, version, error_level)| {
            fits(value, version, error_level)
        }))),
        "artwork" => {
            let quiet = args["quiet"].as_bool().unwrap_or(true);
            let mirror = args["mirror"].as_bool().unwrap_or(false);
            Ok(json!(input.and_then(|(value, version, error_level)| {
                artwork(value, version, error_level, quiet, mirror)
            })))
        }
        _ => Err(format!("Unknown QR operation: {action}")),
    }
}
