//! CLARiSOFT-compatible automatic Code 128 sets for ASCII text.
use serde::Serialize;
use serde_json::{json, Value};

// ISO/IEC 15417 symbol values in alternating bar and space widths.
#[rustfmt::skip]
const PATTERNS: [&str; 107] = [
    "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
    "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
    "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
    "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
    "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
    "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
    "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
    "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
    "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
    "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
    "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
];

#[derive(Clone, Copy, PartialEq, Eq)]
enum CodeSet {
    A,
    B,
    C,
}

impl CodeSet {
    fn start(self) -> u8 {
        match self {
            Self::A => 103,
            Self::B => 104,
            Self::C => 105,
        }
    }

    fn switch(self) -> u8 {
        match self {
            Self::A => 101,
            Self::B => 100,
            Self::C => 99,
        }
    }
}

fn required_text_set(byte: u8) -> Option<CodeSet> {
    match byte {
        0..=31 => Some(CodeSet::A),
        96..=127 => Some(CodeSet::B),
        _ => None,
    }
}

#[derive(Serialize)]
pub struct Symbol {
    codewords: Vec<u8>,
    runs: String,
    modules: usize,
}

pub fn encode(value: &str) -> Option<Symbol> {
    if value.is_empty() || !value.is_ascii() {
        return None;
    }

    let bytes = value.as_bytes();
    let mut digits = vec![0; bytes.len() + 1];
    let mut text_sets = vec![None; bytes.len() + 1];
    for (i, &byte) in bytes.iter().enumerate().rev() {
        if byte.is_ascii_digit() {
            digits[i] = digits[i + 1] + 1;
        }
        text_sets[i] = required_text_set(byte).or(text_sets[i + 1]);
    }

    let mut set = if digits[0] >= 4 || (digits[0] == 2 && bytes.len() == 2) {
        CodeSet::C
    } else {
        text_sets[0].unwrap_or(CodeSet::B)
    };
    let mut codewords = Vec::with_capacity(bytes.len() + 3);
    codewords.push(set.start());
    let mut i = 0;
    while i < bytes.len() {
        if set == CodeSet::C {
            if digits[i] >= 2 {
                codewords.push(10 * (bytes[i] - b'0') + (bytes[i + 1] - b'0'));
                i += 2;
                continue;
            }
            set = text_sets[i].unwrap_or(CodeSet::B);
            codewords.push(set.switch());
        } else if digits[i] >= 4 && digits[i] % 2 == 0 {
            set = CodeSet::C;
            codewords.push(set.switch());
            continue;
        }

        let byte = bytes[i];
        if let Some(required) = required_text_set(byte).filter(|&required| required != set) {
            if text_sets[i + 1] == Some(required) {
                set = required;
                codewords.push(set.switch());
            } else {
                codewords.push(98); // SHIFT for one character.
            }
        }
        codewords.push(if byte < 32 { byte + 64 } else { byte - 32 });
        i += 1;
    }

    let mut checksum = usize::from(codewords[0]);
    for (i, &word) in codewords.iter().enumerate().skip(1) {
        checksum = (checksum + (i % 103) * usize::from(word)) % 103;
    }
    codewords.extend([checksum as u8, 106]);
    let runs = codewords
        .iter()
        .map(|&word| PATTERNS[usize::from(word)])
        .collect();
    let modules = (codewords.len() - 1) * 11 + 13;
    Some(Symbol {
        codewords,
        runs,
        modules,
    })
}

pub(crate) fn dispatch(action: &str, args: &Value) -> Result<Value, String> {
    match action {
        "encode" => Ok(json!(args["value"].as_str().and_then(encode))),
        _ => Err(format!("Unknown Code 128 operation: {action}")),
    }
}
