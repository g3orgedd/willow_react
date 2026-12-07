use super::Result;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub const FIRST: u8 = 1;
pub const LAST: u8 = 2;
pub const ACK: u8 = 4;
pub const NAK: u8 = 8;
pub const CRC: u8 = 16;
pub const CREDITS: u8 = 32;
pub const ASYNC: u8 = 64;
pub const INFORMATION_REQUEST: u16 = 0x5001;
pub const INFORMATION_RESPONSE: u16 = 0x5002;

pub fn crc16(data: &[u8]) -> u16 {
    let mut crc = 0u16;
    for &byte in data {
        let mut high = crc & 0xff00;
        for _ in 0..8 {
            high = (high << 1) ^ if high & 0x8000 != 0 { 0x1021 } else { 0 };
        }
        crc = ((crc & 0xff) << 8) ^ high ^ u16::from(byte);
    }
    crc
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Frame {
    pub flags: u8,
    pub sequence: u16,
    pub packet: u16,
    pub payload: Vec<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub credits: Option<u32>,
    #[serde(default)]
    pub crc_valid: bool,
    #[serde(default)]
    pub byte_length: usize,
}

pub fn encode_frame(
    payload: &[u8],
    sequence: u16,
    packet: u16,
    mut flags: u8,
    credits: Option<u32>,
) -> Result<Vec<u8>> {
    if flags > 0x7f {
        return Err("Invalid frame flags".into());
    }
    if credits.is_some() {
        flags |= CREDITS;
    }
    let header = if flags & CREDITS != 0 { 14 } else { 10 };
    let has_crc = flags & CRC != 0 && !payload.is_empty();
    let total = header + payload.len() + if has_crc { 2 } else { 0 };
    if total > 0xffff {
        return Err("Frame exceeds the 16-bit wire length".into());
    }
    let mut out = vec![0; total];
    out[0] = 0xa5;
    out[1] = flags;
    out[2..4].copy_from_slice(&(total as u16).to_le_bytes());
    out[4..6].copy_from_slice(&sequence.to_le_bytes());
    out[6..8].copy_from_slice(&packet.to_le_bytes());
    if header == 14 {
        out[8..12].copy_from_slice(&credits.unwrap_or(0).to_le_bytes());
    }
    out[header - 2] = 0xe4;
    out[header - 1] = !out[..header - 1]
        .iter()
        .fold(0u8, |sum, byte| sum.wrapping_add(*byte));
    out[header..header + payload.len()].copy_from_slice(payload);
    if has_crc {
        out[total - 2..].copy_from_slice(&crc16(payload).to_le_bytes());
    }
    Ok(out)
}

#[derive(Default)]
pub struct FrameDecoder {
    pending: Vec<u8>,
    limit: usize,
}
impl FrameDecoder {
    pub fn new(limit: usize) -> Result<Self> {
        if !(10..=65535).contains(&limit) {
            return Err("Invalid frame limit".into());
        }
        Ok(Self {
            pending: Vec::new(),
            limit,
        })
    }
    pub fn push(&mut self, chunk: &[u8]) -> Result<Vec<Frame>> {
        let limit = if self.limit == 0 { 65535 } else { self.limit };
        self.pending.extend_from_slice(chunk);
        let mut frames = Vec::new();
        let mut start = 0;
        while self.pending.len() - start >= 2 {
            let p = &self.pending[start..];
            if p[0] != 0xa5 || p[1] & 0x80 != 0 {
                return Err("Invalid ZBC2 frame prefix".into());
            }
            let flags = p[1];
            let header = if flags & CREDITS != 0 { 14 } else { 10 };
            if p.len() < 4 {
                break;
            }
            let total = u16::from_le_bytes([p[2], p[3]]) as usize;
            if total < header || total > limit {
                return Err("Invalid ZBC2 frame length".into());
            }
            if p.len() < header {
                break;
            }
            if p[header - 2] != 0xe4 {
                return Err("Invalid ZBC2 header marker".into());
            }
            let sum = p[..header].iter().fold(0u8, |a, b| a.wrapping_add(*b));
            if sum != 0xff && (flags & CRC != 0 || p[header - 1] != 0) {
                return Err("ZBC2 header checksum mismatch".into());
            }
            if p.len() < total {
                break;
            }
            let has_crc = flags & CRC != 0 && total > header;
            if has_crc && total < header + 2 {
                return Err("Missing ZBC2 payload CRC".into());
            }
            let end = total - if has_crc { 2 } else { 0 };
            let payload = p[header..end].to_vec();
            if has_crc && u16::from_le_bytes([p[end], p[end + 1]]) != crc16(&payload) {
                return Err("ZBC2 payload CRC mismatch".into());
            }
            frames.push(Frame {
                flags,
                sequence: u16::from_le_bytes([p[4], p[5]]),
                packet: u16::from_le_bytes([p[6], p[7]]),
                payload,
                credits: if flags & CREDITS != 0 {
                    Some(u32::from_le_bytes(p[8..12].try_into().unwrap()))
                } else {
                    None
                },
                crc_valid: true,
                byte_length: total,
            });
            start += total;
        }
        self.pending.drain(..start);
        if self.pending.len() > limit {
            return Err("ZBC2 receive buffer limit exceeded".into());
        }
        Ok(frames)
    }
    pub fn finish(&self) -> Result<()> {
        if self.pending.is_empty() {
            Ok(())
        } else {
            Err("Truncated ZBC2 frame".into())
        }
    }
}

pub fn encode_ack(frame: &Frame, version: u16, negative: bool) -> Result<Vec<u8>> {
    let mut flags =
        (frame.flags | if negative { NAK } else { ACK }) & !if negative { ACK } else { NAK };
    if version < 4 {
        flags &= !CRC;
    }
    encode_frame(
        &[],
        frame.sequence,
        frame.packet,
        flags,
        frame.credits.map(|v| v.rotate_left(16)),
    )
}

pub fn encode_message(kind: u16, body: &[u8]) -> Result<Vec<u8>> {
    let size = u32::try_from(body.len() + 6).map_err(|_| "Message too large")?;
    let mut out = Vec::with_capacity(size as usize);
    out.extend_from_slice(&kind.to_le_bytes());
    out.extend_from_slice(&size.to_le_bytes());
    out.extend_from_slice(body);
    Ok(out)
}
pub fn decode_message(data: &[u8]) -> Result<(u16, &[u8])> {
    if data.len() < 6 || u32::from_le_bytes(data[2..6].try_into().unwrap()) as usize != data.len() {
        return Err("Invalid ZBC2 message length".into());
    }
    Ok((u16::from_le_bytes([data[0], data[1]]), &data[6..]))
}
pub fn encode_information_request(tags: &[u16]) -> Result<Vec<u8>> {
    let count = u16::try_from(tags.len()).map_err(|_| "Invalid information tags")?;
    let mut body = count.to_le_bytes().to_vec();
    for tag in tags {
        body.extend_from_slice(&tag.to_le_bytes());
    }
    encode_message(INFORMATION_REQUEST, &body)
}
#[derive(Clone, Debug, Serialize)]
pub struct InformationTag {
    pub tag: u16,
    pub value: Vec<u8>,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Information {
    pub tags: Vec<InformationTag>,
    pub protocol_version: u16,
    pub capability_flags: u32,
}
pub fn decode_information_response(data: &[u8]) -> Result<Information> {
    let (kind, body) = decode_message(data)?;
    if kind != INFORMATION_RESPONSE || body.len() < 2 {
        return Err("Expected an information response".into());
    }
    let count = u16::from_le_bytes([body[0], body[1]]);
    let mut result = Information {
        tags: Vec::new(),
        protocol_version: 2,
        capability_flags: 0,
    };
    let mut offset = 2;
    for _ in 0..count {
        if offset + 4 > body.len() {
            return Err("Truncated information tag".into());
        }
        let tag = u16::from_le_bytes([body[offset], body[offset + 1]]);
        let len = u16::from_le_bytes([body[offset + 2], body[offset + 3]]) as usize;
        if len < 4 || offset + len > body.len() {
            return Err("Invalid information tag length".into());
        }
        let value = body[offset + 4..offset + len].to_vec();
        if tag == 7 {
            if len != 10 {
                return Err("Invalid communications version tag".into());
            }
            result.protocol_version = u16::from_le_bytes([value[0], value[1]]);
            result.capability_flags = u32::from_le_bytes(value[2..6].try_into().unwrap());
        }
        result.tags.push(InformationTag { tag, value });
        offset += len;
    }
    if offset != body.len() {
        return Err("Unexpected data after information tags".into());
    }
    Ok(result)
}
pub fn encode_xml_message(xml: &str, unicode: bool, response: bool) -> Result<Vec<u8>> {
    if xml.contains('\0') {
        return Err("Invalid XML string".into());
    }
    let value: Vec<u8> = if unicode {
        xml.encode_utf16().flat_map(u16::to_le_bytes).collect()
    } else {
        xml.chars()
            .map(|c| {
                if c.is_ascii() {
                    c.to_string()
                } else {
                    format!("&#{};", c as u32)
                }
            })
            .collect::<String>()
            .into_bytes()
    };
    let size = if value.is_empty() {
        0
    } else {
        value.len() + 2 - (value.len() & 1)
    };
    if !unicode && size > 65535 {
        return Err("Byte XML exceeds the 16-bit string length".into());
    }
    let width = if unicode { 4 } else { 2 };
    let mut body = vec![0; width + size];
    if unicode {
        body[..4].copy_from_slice(&(size as u32).to_le_bytes());
    } else {
        body[..2].copy_from_slice(&(size as u16).to_le_bytes());
    }
    body[width..width + value.len()].copy_from_slice(&value);
    encode_message(
        match (unicode, response) {
            (true, true) => 0x5113,
            (true, false) => 0x5112,
            (false, true) => 0x5013,
            _ => 0x5012,
        },
        &body,
    )
}
pub fn decode_xml_message(data: &[u8], legacy_encoding: &str) -> Result<String> {
    let (kind, body) = decode_message(data)?;
    let unicode = kind == 0x5112 || kind == 0x5113;
    if !unicode && kind != 0x5012 && kind != 0x5013 {
        return Err("Expected an XML message".into());
    }
    let width = if unicode { 4 } else { 2 };
    if body.len() < width {
        return Err("Missing XML string length".into());
    }
    let size = if unicode {
        u32::from_le_bytes(body[..4].try_into().unwrap()) as usize
    } else {
        u16::from_le_bytes([body[0], body[1]]) as usize
    };
    if size != body.len() - width || unicode && size % 2 != 0 {
        return Err("Invalid XML string length".into());
    }
    let value = &body[width..];
    if size > 0 && (value[size - 1] != 0 || unicode && (size < 2 || value[size - 2] != 0)) {
        return Err("Missing XML string terminator".into());
    }
    let text = if unicode {
        String::from_utf16_lossy(
            &value
                .chunks_exact(2)
                .map(|c| u16::from_le_bytes([c[0], c[1]]))
                .collect::<Vec<_>>(),
        )
    } else {
        let enc = encoding_rs::Encoding::for_label(legacy_encoding.as_bytes())
            .ok_or("Unsupported legacy encoding")?;
        enc.decode_without_bom_handling_and_without_replacement(value)
            .ok_or("Invalid XML text encoding")?
            .into_owned()
    };
    Ok(text.trim_end_matches('\0').to_string())
}

#[derive(Clone, Debug, Serialize)]
pub struct AssembledMessage {
    pub sequence: u16,
    pub flags: u8,
    pub payload: Vec<u8>,
}
struct Entry {
    payload: Vec<u8>,
    next_packet: u16,
    flags: u8,
    last_packet: Option<u16>,
    last_payload: Vec<u8>,
}
pub struct MessageAssembler {
    active: HashMap<(u16, bool), Entry>,
    max_bytes: usize,
    max_pending: usize,
}
impl Default for MessageAssembler {
    fn default() -> Self {
        Self::new(16 * 1024 * 1024, 8)
    }
}
impl MessageAssembler {
    pub fn new(max_bytes: usize, max_pending: usize) -> Self {
        Self {
            active: HashMap::new(),
            max_bytes,
            max_pending,
        }
    }
    pub fn push(&mut self, frame: &Frame) -> Result<Option<AssembledMessage>> {
        if frame.flags & (ACK | NAK) != 0 {
            return Ok(None);
        }
        let key = (frame.sequence, frame.flags & ASYNC != 0);
        if frame.flags & FIRST != 0 {
            if frame.packet != 0 {
                return Err("First ZBC2 fragment has a nonzero packet number".into());
            }
            if let Some(entry) = self.active.get(&key) {
                if entry.last_packet == Some(0) && entry.last_payload == frame.payload {
                    return Ok(None);
                }
                return Err("Conflicting first ZBC2 fragment".into());
            }
            if self.active.len() >= self.max_pending {
                return Err("Too many pending ZBC2 messages".into());
            }
            self.active.insert(
                key,
                Entry {
                    payload: Vec::new(),
                    next_packet: 0,
                    flags: frame.flags,
                    last_packet: None,
                    last_payload: Vec::new(),
                },
            );
        }
        let entry = self
            .active
            .get_mut(&key)
            .ok_or("ZBC2 fragment arrived before the first packet")?;
        if entry.last_packet == Some(frame.packet) && entry.last_payload == frame.payload {
            return Ok(None);
        }
        if frame.packet != entry.next_packet {
            return Err("ZBC2 fragment is out of order".into());
        }
        if entry.payload.len() + frame.payload.len() > self.max_bytes {
            self.active.remove(&key);
            return Err("ZBC2 message limit exceeded".into());
        }
        entry.payload.extend_from_slice(&frame.payload);
        entry.last_packet = Some(frame.packet);
        entry.last_payload = frame.payload.clone();
        entry.next_packet = frame.packet.wrapping_add(1);
        if frame.flags & LAST == 0 {
            return Ok(None);
        }
        let entry = self.active.remove(&key).unwrap();
        decode_message(&entry.payload)?;
        Ok(Some(AssembledMessage {
            sequence: frame.sequence,
            flags: entry.flags | LAST,
            payload: entry.payload,
        }))
    }
    pub fn finish(&self) -> Result<()> {
        if self.active.is_empty() {
            Ok(())
        } else {
            Err("Truncated ZBC2 message".into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn hex(s: &str) -> Vec<u8> {
        s.as_bytes()
            .chunks_exact(2)
            .map(|c| u8::from_str_radix(std::str::from_utf8(c).unwrap(), 16).unwrap())
            .collect()
    }
    #[test]
    fn original_com_handshake() {
        let expected = hex("a513180000000000e44b01500c0000000200010007008cab");
        let actual = encode_frame(
            &encode_information_request(&[1, 7]).unwrap(),
            0,
            0,
            0x13,
            None,
        )
        .unwrap();
        assert_eq!(actual, expected);
        let mut decoder = FrameDecoder::default();
        let mut frames = Vec::new();
        for b in &actual {
            frames.extend(decoder.push(&[*b]).unwrap());
        }
        decoder.finish().unwrap();
        assert_eq!(
            encode_ack(&frames[0], 2, false).unwrap(),
            hex("a5070a0000000000e465")
        );
        assert_eq!(crc16(&actual[10..actual.len() - 2]), 0xab8c);
    }
    #[test]
    fn xml_encodings_and_corruption() {
        let xml = "<Params><Str id=\"Имя\">А&amp;Б 😀</Str></Params>";
        let bytes = encode_xml_message(xml, true, false).unwrap();
        assert_eq!(decode_xml_message(&bytes, "windows-1251").unwrap(), xml);
        assert!(decode_xml_message(
            &encode_xml_message(xml, false, false).unwrap(),
            "windows-1251"
        )
        .unwrap()
        .contains("&#128512;"));
        let mut bytes = encode_frame(&bytes, 1, 0, 0x13, None).unwrap();
        bytes[20] ^= 1;
        assert!(FrameDecoder::default()
            .push(&bytes)
            .unwrap_err()
            .contains("CRC"));
    }
}
