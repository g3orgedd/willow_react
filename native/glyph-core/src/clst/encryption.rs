//! The independently reconstructed ClariSoft CEncryption network.
//!
//! Strings are UTF-16 code units, not Unicode scalar values: native BSTR input
//! permits NUL and a tag-data slice can end between a surrogate pair.

pub const CLST_SEED: u32 = 0x26e2_0115;
const ALPHABET: &[u8; 64] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!_";
const OUTPUT_BITS: usize = 25;
const INPUTS_PER_NODE: usize = 10;

pub struct Encryption {
    seed: u32,
    truth: [u8; 1024],
    selectors: [[usize; INPUTS_PER_NODE]; OUTPUT_BITS],
    outputs: [u8; OUTPUT_BITS],
    state: u16,
}

impl Encryption {
    pub fn state(&self) -> u16 {
        self.state
    }

    pub fn encrypt_word(&mut self, word: u16) -> u16 {
        let encoded = self.state ^ word;
        self.update(word);
        encoded
    }

    pub fn encode_word(word: u16) -> String {
        [
            ALPHABET[((word >> 11) & 31) as usize],
            ALPHABET[((word >> 5) & 63) as usize],
            ALPHABET[(word & 31) as usize],
        ]
        .into_iter()
        .map(char::from)
        .collect()
    }

    pub fn new(key: &[u16], seed: u32) -> Result<Self, String> {
        let key_len = key.iter().take_while(|&&word| word != 0).take(14).count();
        if key_len == 0 {
            return Err("CEncryption requires a non-empty key.".into());
        }
        let mut result = Self {
            seed,
            truth: [0; 1024],
            selectors: [[0; INPUTS_PER_NODE]; OUTPUT_BITS],
            outputs: [0; OUTPUT_BITS],
            state: 0,
        };
        for i in 0..1024 {
            result.truth[i] = (result.rand15() & 1) as u8;
        }
        for output in 0..OUTPUT_BITS {
            for index in 0..INPUTS_PER_NODE {
                loop {
                    let candidate = (result.rand15() % 41) as usize;
                    if !result.selectors[output][..index].contains(&candidate) {
                        result.selectors[output][index] = candidate;
                        break;
                    }
                }
            }
        }
        // The verified useKeyInputs=false path selects only the previous 25
        // output bits and 16 plaintext bits. Key content is deliberately not
        // connected; its NUL-terminated length determines the warm-up count.
        for _ in 0..key_len {
            result.update(0);
        }
        Ok(result)
    }

    fn rand15(&mut self) -> u32 {
        self.seed = self.seed.wrapping_mul(0x41c6_4e6d).wrapping_add(0x3039);
        (self.seed >> 16) & 0x7fff
    }

    fn update(&mut self, word: u16) {
        let mut next = [0; OUTPUT_BITS];
        for (output, selectors) in self.selectors.iter().enumerate() {
            let mut index = 0;
            for (bit, &input) in selectors.iter().enumerate() {
                let value = if input < OUTPUT_BITS {
                    self.outputs[input]
                } else {
                    ((word >> (input - OUTPUT_BITS)) & 1) as u8
                };
                index |= (value as usize) << bit;
            }
            next[output] = self.truth[index];
        }
        self.outputs = next;
        self.state = next[..16]
            .iter()
            .enumerate()
            .fold(0, |state, (i, &bit)| state | (u16::from(bit) << i));
    }

    pub fn encrypt(&mut self, text: &[u16]) -> String {
        let mut result = String::with_capacity(text.len() * 3);
        for &word in text {
            let encoded = self.state ^ word;
            self.update(word);
            result.push(ALPHABET[((encoded >> 11) & 31) as usize] as char);
            result.push(ALPHABET[((encoded >> 5) & 63) as usize] as char);
            result.push(ALPHABET[(encoded & 31) as usize] as char);
        }
        result
    }

    pub fn decrypt(&mut self, encoded: &str) -> Result<Vec<u16>, String> {
        if !is_encoded_text(encoded) {
            return Err("Invalid ClSt encoded UTF-16 triples.".into());
        }
        let mut result = Vec::with_capacity(encoded.len() / 3);
        for triple in encoded.as_bytes().chunks_exact(3) {
            let word = ((alphabet_index(triple[0]).unwrap() as u16) << 11)
                | ((alphabet_index(triple[1]).unwrap() as u16) << 5)
                | alphabet_index(triple[2]).unwrap() as u16;
            let plain = word ^ self.state;
            result.push(plain);
            self.update(plain);
        }
        Ok(result)
    }
}

fn alphabet_index(byte: u8) -> Option<usize> {
    ALPHABET.iter().position(|&value| value == byte)
}

pub fn is_encoded_text(value: &str) -> bool {
    value.len() % 3 == 0
        && value.as_bytes().chunks_exact(3).all(|triple| {
            matches!(alphabet_index(triple[0]), Some(0..=31))
                && alphabet_index(triple[1]).is_some()
                && matches!(alphabet_index(triple[2]), Some(0..=31))
        })
}

pub fn encrypt(text: &[u16], key: &[u16]) -> Result<String, String> {
    Ok(Encryption::new(key, CLST_SEED)?.encrypt(text))
}

pub fn decrypt(text: &str, key: &[u16]) -> Result<Vec<u16>, String> {
    Encryption::new(key, CLST_SEED)?.decrypt(text)
}

pub(crate) fn encrypt_key(text: &[u16], key: &str) -> Result<String, String> {
    encrypt(text, &key.encode_utf16().collect::<Vec<_>>())
}

pub(crate) fn decrypt_key(text: &str, key: &str) -> Result<Vec<u16>, String> {
    decrypt(text, &key.encode_utf16().collect::<Vec<_>>())
}
