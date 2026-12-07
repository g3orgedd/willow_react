//! Exact ECC200/ASCII preview encoder used by Glyph, including its supported
//! symbol table and UTF-16/tilde token semantics. No barcode library substitution.
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Token {
    Fnc1,
    Byte { value: u8 },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SymbolInfo {
    pub name: String,
    pub symbol_rows: usize,
    pub symbol_cols: usize,
    pub data_region_rows: usize,
    pub data_region_cols: usize,
    pub region_rows: usize,
    pub region_cols: usize,
    pub data_codewords: usize,
    pub error_codewords: usize,
    pub data_rows: usize,
    pub data_cols: usize,
}

pub fn symbols() -> Vec<SymbolInfo> {
    [
        (14, 12, 1, 8, 10),
        (16, 14, 1, 12, 12),
        (18, 16, 1, 18, 14),
        (20, 18, 1, 22, 18),
        (22, 20, 1, 30, 20),
        (24, 22, 1, 36, 24),
        (26, 24, 1, 44, 28),
        (32, 14, 2, 62, 36),
        (36, 16, 2, 86, 42),
    ]
    .into_iter()
    .map(|(size, region, count, data, error)| SymbolInfo {
        name: format!("{size}X{size}"),
        symbol_rows: size,
        symbol_cols: size,
        data_region_rows: region,
        data_region_cols: region,
        region_rows: count,
        region_cols: count,
        data_codewords: data,
        error_codewords: error,
        data_rows: region * count,
        data_cols: region * count,
    })
    .collect()
}

pub fn tokenize(value: &str) -> Vec<Token> {
    let text: Vec<u16> = value.encode_utf16().collect();
    tokenize_utf16(&text)
}

pub fn tokenize_utf16(text: &[u16]) -> Vec<Token> {
    let mut tokens = Vec::new();
    let mut i = 0;
    while i < text.len() {
        if text[i] == b'~' as u16 {
            if text.get(i + 1) == Some(&(b'1' as u16)) {
                tokens.push(Token::Fnc1);
                i += 2;
                continue;
            }
            if text.get(i + 1) == Some(&(b'd' as u16))
                && i + 5 <= text.len()
                && text[i + 2..i + 5].iter().all(|&c| (48..=57).contains(&c))
            {
                let number = (text[i + 2] - 48) * 100 + (text[i + 3] - 48) * 10 + text[i + 4] - 48;
                tokens.push(Token::Byte {
                    value: number.min(255) as u8,
                });
                i += 5;
                continue;
            }
        }
        tokens.push(Token::Byte {
            value: if text[i] <= 255 { text[i] as u8 } else { 63 },
        });
        i += 1;
    }
    tokens
}

pub fn encode_ascii(tokens: &[Token]) -> Vec<u8> {
    let mut result = Vec::new();
    let mut i = 0;
    while i < tokens.len() {
        match tokens[i] {
            Token::Fnc1 => result.push(232),
            Token::Byte { value } => {
                if value.is_ascii_digit() {
                    if let Some(Token::Byte { value: next }) = tokens.get(i + 1) {
                        if next.is_ascii_digit() {
                            result.push(130 + (value - 48) * 10 + (next - 48));
                            i += 2;
                            continue;
                        }
                    }
                }
                if value > 127 {
                    result.extend([235, value - 127]);
                } else {
                    result.push(value + 1);
                }
            }
        }
        i += 1;
    }
    result
}

// CLARiSOFT selects C40 on a measured equal-cost GS1 suffix. Keep the ASCII
// symbol selection and padding; incomplete C40 triples use the ordinary path.
fn prefer_c40_suffix(tokens: &[Token], ascii: &mut Vec<u8>, capacity: usize) {
    if !matches!(tokens.first(), Some(Token::Fnc1)) || ascii.len() >= capacity {
        return;
    }
    let digits = tokens[1..].iter().take_while(|t| matches!(t, Token::Byte {value} if value.is_ascii_digit())).count();
    let pairs = digits / 2;
    let tail = &tokens[1 + pairs * 2..];
    let basic = |value: u8| value.is_ascii_uppercase() || value.is_ascii_digit();
    if pairs == 0 || tail.len() < 6 || !tail[..6].iter().all(|t| matches!(t,Token::Byte{value} if basic(*value))) {
        return;
    }
    let mut values = Vec::with_capacity(tail.len());
    for token in tail {
        let Token::Byte {value} = *token else { return };
        match value {
            b'A'..=b'Z' => values.push(value - b'A' + 14),
            b'0'..=b'9' => values.push(value - b'0' + 4),
            b'a'..=b'z' => values.extend([2, value - 96]),
            29 => values.extend([0, 29]),
            _ => return,
        }
    }
    let prefix = 1 + pairs;
    if values.len() % 3 != 0 || prefix + 2 + (values.len() / 3) * 2 != ascii.len() {
        return;
    }
    ascii.truncate(prefix);
    ascii.push(230); // C40 latch
    for triple in values.chunks_exact(3) {
        let word = 1600 * u16::from(triple[0]) + 40 * u16::from(triple[1]) + u16::from(triple[2]) + 1;
        ascii.extend(word.to_be_bytes());
    }
    ascii.push(254); // return to ASCII for the pad
}

fn multiply(mut a: u8, mut b: u8) -> u8 {
    let mut result = 0;
    while b != 0 {
        if b & 1 != 0 {
            result ^= a;
        }
        let high = a & 0x80 != 0;
        a <<= 1;
        if high {
            a ^= 0x2d;
        }
        b >>= 1;
    }
    result
}

pub fn error_codewords(data: &[u8], count: usize) -> Result<Vec<u8>, String> {
    if count > 255 || data.len() > 256 {
        return Err("DataMatrix codeword limit exceeded".into());
    }
    let mut generator = vec![1];
    let mut root = 1;
    for _ in 1..=count {
        root = multiply(root, 2);
        let mut next = vec![0; generator.len() + 1];
        for (i, &value) in generator.iter().enumerate() {
            next[i] ^= value;
            next[i + 1] ^= multiply(value, root);
        }
        generator = next;
    }
    let mut buffer = data.to_vec();
    buffer.resize(data.len() + count, 0);
    for i in 0..data.len() {
        let factor = buffer[i];
        if factor != 0 {
            for j in 1..generator.len() {
                buffer[i + j] ^= multiply(generator[j], factor);
            }
        }
    }
    Ok(buffer[data.len()..].to_vec())
}

pub fn finalize(data: &[u8], capacity: usize, error_count: usize) -> Result<Vec<u8>, String> {
    if capacity > 256 || data.len() > capacity {
        return Err("Data too long for symbol".into());
    }
    let mut result = data.to_vec();
    if result.len() < capacity {
        result.push(129);
    }
    while result.len() < capacity {
        let pseudo = ((149 * (result.len() + 1)) % 253) + 1;
        let value = 129 + pseudo;
        result.push(if value <= 254 {
            value as u8
        } else {
            (value - 254) as u8
        });
    }
    let error = error_codewords(&result, error_count)?;
    result.extend(error);
    Ok(result)
}

struct Placement<'a> {
    bits: Vec<i8>,
    rows: i32,
    cols: i32,
    codewords: &'a [u8],
}
impl Placement<'_> {
    fn index(&self, row: i32, col: i32) -> usize {
        (row * self.cols + col) as usize
    }
    fn has(&self, row: i32, col: i32) -> bool {
        self.bits[self.index(row, col)] >= 0
    }
    fn set(&mut self, row: i32, col: i32, value: bool) {
        let index = self.index(row, col);
        self.bits[index] = i8::from(value);
    }
    fn module(&mut self, mut row: i32, mut col: i32, pos: usize, bit: u8) {
        if row < 0 {
            row += self.rows;
            col += 4 - ((self.rows + 4) % 8);
        }
        if col < 0 {
            col += self.cols;
            row += 4 - ((self.cols + 4) % 8);
        }
        let word = self.codewords.get(pos).copied().unwrap_or(0);
        self.set(row, col, word & (1 << (8 - bit)) != 0);
    }
    fn pattern(&mut self, pos: usize, points: &[(i32, i32); 8]) {
        for (i, &(row, col)) in points.iter().enumerate() {
            self.module(row, col, pos, (i + 1) as u8);
        }
    }
    fn utah(&mut self, row: i32, col: i32, pos: usize) {
        self.pattern(
            pos,
            &[
                (row - 2, col - 2),
                (row - 2, col - 1),
                (row - 1, col - 2),
                (row - 1, col - 1),
                (row - 1, col),
                (row, col - 2),
                (row, col - 1),
                (row, col),
            ],
        );
    }
    fn corner(&mut self, number: u8, pos: usize) {
        let (r, c) = (self.rows, self.cols);
        let points = match number {
            1 => [
                (r - 1, 0),
                (r - 1, 1),
                (r - 1, 2),
                (0, c - 2),
                (0, c - 1),
                (1, c - 1),
                (2, c - 1),
                (3, c - 1),
            ],
            2 => [
                (r - 3, 0),
                (r - 2, 0),
                (r - 1, 0),
                (0, c - 4),
                (0, c - 3),
                (0, c - 2),
                (0, c - 1),
                (1, c - 1),
            ],
            3 => [
                (r - 3, 0),
                (r - 2, 0),
                (r - 1, 0),
                (0, c - 2),
                (0, c - 1),
                (1, c - 1),
                (2, c - 1),
                (3, c - 1),
            ],
            _ => [
                (r - 1, 0),
                (r - 1, c - 1),
                (0, c - 3),
                (0, c - 2),
                (0, c - 1),
                (1, c - 3),
                (1, c - 2),
                (1, c - 1),
            ],
        };
        self.pattern(pos, &points);
    }
    fn fill(&mut self) {
        let (mut row, mut col, mut pos) = (4, 0, 0);
        loop {
            if row == self.rows && col == 0 {
                self.corner(1, pos);
                pos += 1;
            }
            if row == self.rows - 2 && col == 0 && self.cols % 4 != 0 {
                self.corner(2, pos);
                pos += 1;
            }
            if row == self.rows - 2 && col == 0 && self.cols % 8 == 4 {
                self.corner(3, pos);
                pos += 1;
            }
            if row == self.rows + 4 && col == 2 && self.cols % 8 == 0 {
                self.corner(4, pos);
                pos += 1;
            }
            loop {
                if row < self.rows && col >= 0 && !self.has(row, col) {
                    self.utah(row, col, pos);
                    pos += 1;
                }
                row -= 2;
                col += 2;
                if !(row >= 0 && col < self.cols) {
                    break;
                }
            }
            row += 1;
            col += 3;
            loop {
                if row >= 0 && col < self.cols && !self.has(row, col) {
                    self.utah(row, col, pos);
                    pos += 1;
                }
                row += 2;
                col -= 2;
                if !(row < self.rows && col >= 0) {
                    break;
                }
            }
            row += 3;
            col += 1;
            if !(row < self.rows || col < self.cols) {
                break;
            }
        }
        if !self.has(self.rows - 1, self.cols - 1) {
            self.set(self.rows - 1, self.cols - 1, true);
            self.set(self.rows - 2, self.cols - 2, true);
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub matrix: Option<Vec<Vec<u8>>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub symbol_info: Option<SymbolInfo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

pub fn resolve_symbol(name: &str, codeword_count: usize) -> Option<SymbolInfo> {
    let name = name.trim().to_ascii_uppercase();
    let table = symbols();
    if name.is_empty() || name == "AUTO" {
        table
            .iter()
            .find(|s| codeword_count <= s.data_codewords)
            .or_else(|| table.last())
            .cloned()
    } else {
        table.into_iter().find(|s| s.name == name)
    }
}

pub fn preview(symbol: &str, tokens: &[Token]) -> Preview {
    let build = || -> Result<(Vec<Vec<u8>>, SymbolInfo), String> {
        let mut data = encode_ascii(tokens);
        let info = resolve_symbol(symbol, data.len()).ok_or_else(|| {
            format!(
                "Unsupported {}",
                if symbol.is_empty() { "Auto" } else { symbol }
            )
        })?;
        if data.len() > info.data_codewords {
            return Err(format!("Data too long for {}", info.name));
        }
        prefer_c40_suffix(tokens, &mut data, info.data_codewords);
        let words = finalize(&data, info.data_codewords, info.error_codewords)?;
        let mut placement = Placement {
            bits: vec![-1; info.data_rows * info.data_cols],
            rows: info.data_rows as i32,
            cols: info.data_cols as i32,
            codewords: &words,
        };
        placement.fill();
        let mut matrix = Vec::new();
        for row in 0..info.data_rows {
            if row % info.data_region_rows == 0 {
                matrix.push(
                    (0..info.symbol_cols)
                        .map(|col| u8::from(col % 2 == 0))
                        .collect(),
                );
            }
            let mut output = Vec::new();
            for col in 0..info.data_cols {
                if col % info.data_region_cols == 0 {
                    output.push(1);
                }
                output.push(u8::from(placement.bits[row * info.data_cols + col] == 1));
                if col % info.data_region_cols == info.data_region_cols - 1 {
                    output.push(u8::from(row % 2 == 0));
                }
            }
            matrix.push(output);
            if row % info.data_region_rows == info.data_region_rows - 1 {
                matrix.push(vec![1; info.symbol_cols]);
            }
        }
        Ok((matrix, info))
    };
    match build() {
        Ok((matrix, info)) => Preview {
            ok: true,
            matrix: Some(matrix),
            symbol_info: Some(info),
            message: None,
        },
        Err(message) => Preview {
            ok: false,
            matrix: None,
            symbol_info: None,
            message: Some(message),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_gs1_equal_cost_suffixes_preserve_clarisoft_codewords() {
        // Codewords recovered from field rasters drawn by the native component.
        let prefix = [232,131,135,130,131,189,168,138,159,151];
        for (suffix, expected) in [
            ("5EW2J4~d02993s6DJ", vec![230,59,53,41,33,4,150,44,36,65,64,254]),
            ("8PQ4R7~d02993n8AB", vec![230,79,167,54,228,4,150,44,31,77,64,254]),
            ("A1C2E3~d02993s4ZX", vec![230,88,89,40,88,4,150,44,36,56,62,254]),
            ("abcdef~d02993s6DJ", vec![98,99,100,101,102,103,30,223,116,55,69,75]),
        ] {
            let tokens = tokenize(&format!("~1010500015938082921{suffix}"));
            let mut words = encode_ascii(&tokens);
            prefer_c40_suffix(&tokens, &mut words, 30);
            assert_eq!(words, [prefix.as_slice(), &expected].concat());
        }
    }
    #[test]
    fn utf16_and_escape_token_contract() {
        assert_eq!(
            tokenize("~101~d029é😀"),
            vec![
                Token::Fnc1,
                Token::Byte { value: 48 },
                Token::Byte { value: 49 },
                Token::Byte { value: 29 },
                Token::Byte { value: 233 },
                Token::Byte { value: 63 },
                Token::Byte { value: 63 }
            ]
        );
        assert_eq!(encode_ascii(&tokenize("~101")), vec![232, 131]);
    }
    #[test]
    fn every_supported_symbol_has_exact_geometry_and_finders() {
        for info in symbols() {
            let p = preview(&info.name, &tokenize("1234"));
            assert!(p.ok);
            let m = p.matrix.unwrap();
            assert_eq!(m.len(), info.symbol_rows);
            assert!(m.iter().all(|r| r.len() == info.symbol_cols));
            assert!(m.last().unwrap().iter().all(|&v| v == 1));
        }
    }
    #[test]
    fn overflow_is_not_silently_truncated() {
        assert!(!preview("14X14", &tokenize(&"A".repeat(9))).ok);
        assert!(!preview("Auto", &tokenize(&"A".repeat(87))).ok);
    }
}
