//! Compatible Glyph backup ZIPs. Raw CIFF bytes are never decoded or transcoded.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::HashSet, io::Read};
type Result<T> = std::result::Result<T, String>;
const ERROR: &str = "Invalid printer archive.";
const MAX_FILE: usize = 8 * 1024 * 1024;
const MAX_TOTAL: usize = 128 * 1024 * 1024;
const MAX_ENTRIES: usize = 2048;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct File {
    pub name: String,
    #[serde(with = "byte_data")]
    pub data: Vec<u8>,
}
mod byte_data {
    use super::*;
    pub fn serialize<S: serde::Serializer>(
        data: &[u8],
        serializer: S,
    ) -> std::result::Result<S::Ok, S::Error> {
        serializer.serialize_str(&STANDARD.encode(data))
    }
    pub fn deserialize<'de, D: serde::Deserializer<'de>>(
        deserializer: D,
    ) -> std::result::Result<Vec<u8>, D::Error> {
        let value = Value::deserialize(deserializer)?;
        crate::printer::rpc::bytes(&value).map_err(serde::de::Error::custom)
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Endpoint {
    pub host: String,
    pub port: u16,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Archive {
    pub endpoint: Endpoint,
    pub created_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub configuration: Option<String>,
    pub jobs: Vec<File>,
}
#[derive(Serialize, Deserialize)]
struct Entry {
    name: String,
    size: usize,
    sha256: String,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    format: String,
    version: u32,
    endpoint: Endpoint,
    created_at: String,
    files: Vec<Entry>,
}

pub fn valid_job_name(name: &str) -> bool {
    name.encode_utf16().count() <= 240
        && name.to_ascii_lowercase().ends_with(".ciff")
        && !name.starts_with('.')
        && name.trim() == name
        && !name
            .chars()
            .any(|c| c <= '\u{1f}' || "\\/:*?\"<>|".contains(c))
}
fn valid_path(name: &str) -> bool {
    name == "manifest.json"
        || name == "configuration.xml"
        || name.strip_prefix("jobs/").is_some_and(valid_job_name)
}
pub fn sha256(data: &[u8]) -> String {
    format!("{:x}", Sha256::digest(data))
}
fn u16_at(data: &[u8], at: usize) -> Result<u16> {
    Ok(u16::from_le_bytes(
        data.get(at..at + 2)
            .ok_or(ERROR)?
            .try_into()
            .map_err(|_| ERROR)?,
    ))
}
fn u32_at(data: &[u8], at: usize) -> Result<u32> {
    Ok(u32::from_le_bytes(
        data.get(at..at + 4)
            .ok_or(ERROR)?
            .try_into()
            .map_err(|_| ERROR)?,
    ))
}
fn put16(data: &mut [u8], at: usize, value: u16) {
    data[at..at + 2].copy_from_slice(&value.to_le_bytes());
}
fn put32(data: &mut [u8], at: usize, value: u32) {
    data[at..at + 4].copy_from_slice(&value.to_le_bytes());
}
fn utf8(data: &[u8]) -> Result<&str> {
    std::str::from_utf8(data).map_err(|_| ERROR.into())
}

pub fn create_stored_zip(files: &[File]) -> Result<Vec<u8>> {
    if files.is_empty() || files.len() > MAX_ENTRIES {
        return Err(ERROR.into());
    }
    let mut local = Vec::new();
    let mut central = Vec::new();
    let mut names = HashSet::new();
    let mut total = 0;
    for file in files {
        total += file.data.len();
        if !valid_path(&file.name)
            || !names.insert(file.name.to_lowercase())
            || file.data.len() > MAX_FILE
            || total > MAX_TOTAL
        {
            return Err(ERROR.into());
        }
        let name = file.name.as_bytes();
        let crc = crc32fast::hash(&file.data);
        let mut header = [0u8; 30];
        put32(&mut header, 0, 0x04034b50);
        put16(&mut header, 4, 20);
        put16(&mut header, 6, 0x800);
        put32(&mut header, 14, crc);
        put32(&mut header, 18, file.data.len() as u32);
        put32(&mut header, 22, file.data.len() as u32);
        put16(&mut header, 26, name.len() as u16);
        let mut record = [0u8; 46];
        put32(&mut record, 0, 0x02014b50);
        put16(&mut record, 4, 20);
        put16(&mut record, 6, 20);
        put16(&mut record, 8, 0x800);
        put32(&mut record, 16, crc);
        put32(&mut record, 20, file.data.len() as u32);
        put32(&mut record, 24, file.data.len() as u32);
        put16(&mut record, 28, name.len() as u16);
        put32(&mut record, 42, local.len() as u32);
        central.extend_from_slice(&record);
        central.extend_from_slice(name);
        local.extend_from_slice(&header);
        local.extend_from_slice(name);
        local.extend_from_slice(&file.data);
    }
    let mut end = [0u8; 22];
    put32(&mut end, 0, 0x06054b50);
    put16(&mut end, 8, files.len() as u16);
    put16(&mut end, 10, files.len() as u16);
    put32(&mut end, 12, central.len() as u32);
    put32(&mut end, 16, local.len() as u32);
    local.extend(central);
    local.extend_from_slice(&end);
    Ok(local)
}
pub fn read_zip(data: &[u8]) -> Result<Vec<File>> {
    if data.len() < 22 || data.len() > MAX_TOTAL + 1024 * 1024 {
        return Err(ERROR.into());
    }
    let end = (data.len().saturating_sub(65557)..=data.len() - 22)
        .rev()
        .find(|&at| u32_at(data, at).ok() == Some(0x06054b50))
        .ok_or(ERROR)?;
    if end + 22 + u16_at(data, end + 20)? as usize != data.len() {
        return Err(ERROR.into());
    }
    let count = u16_at(data, end + 10)? as usize;
    let directory_size = u32_at(data, end + 12)? as usize;
    let directory_offset = u32_at(data, end + 16)? as usize;
    if u16_at(data, end + 4)? != 0
        || u16_at(data, end + 6)? != 0
        || count != u16_at(data, end + 8)? as usize
        || count == 0
        || count > MAX_ENTRIES
        || directory_offset.checked_add(directory_size) != Some(end)
    {
        return Err(ERROR.into());
    }
    let mut files = Vec::new();
    let mut names = HashSet::new();
    let mut cursor = directory_offset;
    let mut total = 0;
    for _ in 0..count {
        if cursor + 46 > end || u32_at(data, cursor)? != 0x02014b50 {
            return Err(ERROR.into());
        }
        let flags = u16_at(data, cursor + 8)?;
        let method = u16_at(data, cursor + 10)?;
        let crc = u32_at(data, cursor + 16)?;
        let compressed = u32_at(data, cursor + 20)? as usize;
        let size = u32_at(data, cursor + 24)? as usize;
        let name_length = u16_at(data, cursor + 28)? as usize;
        let extra_length = u16_at(data, cursor + 30)? as usize;
        let comment_length = u16_at(data, cursor + 32)? as usize;
        let start = u32_at(data, cursor + 42)? as usize;
        total += size;
        if flags & !0x808 != 0
            || ![0, 8].contains(&method)
            || size > MAX_FILE
            || total > MAX_TOTAL
            || compressed > MAX_TOTAL
            || cursor + 46 + name_length + extra_length + comment_length > end
            || start.saturating_add(30) > directory_offset
        {
            return Err(ERROR.into());
        }
        let name = utf8(&data[cursor + 46..cursor + 46 + name_length])?.to_string();
        if !valid_path(&name)
            || !names.insert(name.to_lowercase())
            || u16_at(data, cursor + 34)? != 0
            || u32_at(data, start)? != 0x04034b50
            || u16_at(data, start + 6)? != flags
            || u16_at(data, start + 8)? != method
        {
            return Err(ERROR.into());
        }
        let local_name_length = u16_at(data, start + 26)? as usize;
        let local_extra = u16_at(data, start + 28)? as usize;
        if utf8(
            data.get(start + 30..start + 30 + local_name_length)
                .ok_or(ERROR)?,
        )? != name
        {
            return Err(ERROR.into());
        }
        let payload_start = start + 30 + local_name_length + local_extra;
        if payload_start.saturating_add(compressed) > directory_offset
            || (flags & 8 == 0
                && (u32_at(data, start + 14)? != crc
                    || u32_at(data, start + 18)? as usize != compressed
                    || u32_at(data, start + 22)? as usize != size))
        {
            return Err(ERROR.into());
        }
        let compressed_data = &data[payload_start..payload_start + compressed];
        let payload = if method == 8 {
            let mut output = Vec::with_capacity(size.min(65536));
            flate2::read::DeflateDecoder::new(compressed_data)
                .take((size + 1) as u64)
                .read_to_end(&mut output)
                .map_err(|_| ERROR)?;
            output
        } else {
            compressed_data.to_vec()
        };
        if payload.len() != size || crc32fast::hash(&payload) != crc {
            return Err(ERROR.into());
        }
        files.push(File {
            name,
            data: payload,
        });
        cursor += 46 + name_length + extra_length + comment_length;
    }
    if cursor != end {
        return Err(ERROR.into());
    }
    Ok(files)
}

pub fn create(archive: Archive) -> Result<Vec<u8>> {
    let mut contents = Vec::new();
    if let Some(configuration) = archive.configuration {
        contents.push(File {
            name: "configuration.xml".into(),
            data: configuration.into_bytes(),
        });
    }
    contents.extend(archive.jobs.into_iter().map(|file| File {
        name: format!("jobs/{}", file.name),
        data: file.data,
    }));
    let manifest = Manifest {
        format: "glyph-printer-backup".into(),
        version: 1,
        endpoint: archive.endpoint,
        created_at: archive.created_at,
        files: contents
            .iter()
            .map(|f| Entry {
                name: f.name.clone(),
                size: f.data.len(),
                sha256: sha256(&f.data),
            })
            .collect(),
    };
    contents.insert(
        0,
        File {
            name: "manifest.json".into(),
            data: serde_json::to_vec_pretty(&manifest).map_err(|_| ERROR)?,
        },
    );
    create_stored_zip(&contents)
}
pub fn parse(data: &[u8]) -> Result<Archive> {
    let mut files = read_zip(data)?;
    let index = files
        .iter()
        .position(|f| f.name == "manifest.json")
        .ok_or(ERROR)?;
    let manifest_file = files.remove(index);
    if manifest_file.data.len() > 1024 * 1024 {
        return Err(ERROR.into());
    }
    let manifest: Manifest = serde_json::from_slice(&manifest_file.data).map_err(|_| ERROR)?;
    if manifest.format != "glyph-printer-backup"
        || manifest.version != 1
        || manifest.files.len() != files.len()
        || manifest.endpoint.host.encode_utf16().count() > 255
        || manifest.endpoint.port == 0
        || (chrono::DateTime::parse_from_rfc3339(&manifest.created_at).is_err()
            && chrono::DateTime::parse_from_rfc2822(&manifest.created_at).is_err())
    {
        return Err(ERROR.into());
    }
    let mut checked = HashSet::new();
    for entry in manifest.files {
        let file = files.iter().find(|f| f.name == entry.name).ok_or(ERROR)?;
        if !checked.insert(entry.name)
            || entry.size != file.data.len()
            || entry.sha256 != sha256(&file.data)
        {
            return Err(ERROR.into());
        }
    }
    let configuration = match files.iter().position(|f| f.name == "configuration.xml") {
        Some(index) => Some(String::from_utf8(files.remove(index).data).map_err(|_| ERROR)?),
        None => None,
    };
    for file in &mut files {
        file.name = file.name.strip_prefix("jobs/").ok_or(ERROR)?.to_string();
    }
    Ok(Archive {
        endpoint: manifest.endpoint,
        created_at: manifest.created_at,
        configuration,
        jobs: files,
    })
}
pub fn dispatch(method: &str, args: &Value) -> Result<Value> {
    match method {
        "crc32" => Ok(json!(crc32fast::hash(&crate::printer::rpc::bytes(
            &args["data"]
        )?))),
        "sha256" => Ok(json!(sha256(&crate::printer::rpc::bytes(&args["data"])?))),
        "validJobName" => Ok(json!(args["name"].as_str().is_some_and(valid_job_name))),
        "createStoredZip" => Ok(json!(STANDARD.encode(create_stored_zip(
            &serde_json::from_value::<Vec<File>>(args["files"].clone()).map_err(|_| ERROR)?
        )?))),
        "readZip" => serde_json::to_value(read_zip(&crate::printer::rpc::bytes(&args["data"])?)?)
            .map_err(|_| ERROR.into()),
        "create" => Ok(json!(STANDARD.encode(create(
            serde_json::from_value(args.clone()).map_err(|_| ERROR)?
        )?))),
        "parse" => serde_json::to_value(parse(&crate::printer::rpc::bytes(&args["data"])?)?)
            .map_err(|_| ERROR.into()),
        _ => Err(format!("Unknown archive method: {method}")),
    }
}
