//! Reads and writes the existing Glyph index.json + UUID.xml store unchanged.
use chrono::{DateTime, SecondsFormat, Utc};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{fs, io::Write, path::PathBuf};
use uuid::Builder;

const MAX_XML_BYTES: usize = 8 * 1024 * 1024;
const MAX_RECORDS: usize = 400;
const MAX_TOTAL_BYTES: u64 = 128 * 1024 * 1024;
type Result<T> = std::result::Result<T, String>;

pub struct Store {
    directory: PathBuf,
}
impl Store {
    pub fn new(directory: PathBuf) -> Self {
        Self { directory }
    }
    fn index(&self) -> Result<Vec<Value>> {
        let data = match fs::read(self.directory.join("index.json")) {
            Ok(data) => data,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
            Err(error) => return Err(error.to_string()),
        };
        let records: Vec<Value> =
            serde_json::from_slice(&data).map_err(|_| "Invalid version index.")?;
        if records.len() > MAX_RECORDS
            || records.iter().any(|row| {
                valid_id(&row["id"]).is_err()
                    || !row["name"].is_string()
                    || row["bytes"].as_u64().is_none()
            })
        {
            return Err("Invalid version index.".into());
        }
        Ok(records)
    }
    fn write_index(&self, records: &[Value]) -> Result<()> {
        fs::create_dir_all(&self.directory).map_err(|e| e.to_string())?;
        let temporary = self.directory.join(format!("index-{}.tmp", new_id()?));
        let result = (|| {
            let mut file = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&temporary)
                .map_err(|e| e.to_string())?;
            let bytes = serde_json::to_vec(records).map_err(|e| e.to_string())?;
            file.write_all(&bytes)
                .and_then(|_| file.sync_all())
                .map_err(|e| e.to_string())?;
            drop(file);
            fs::rename(&temporary, self.directory.join("index.json")).map_err(|e| e.to_string())
        })();
        // Only this call's unique temporary file is removed.
        let _ = fs::remove_file(temporary);
        result
    }
    pub fn dispatch(&self, method: &str, args: &Value) -> Result<Value> {
        match method {
            "list" => Ok(Value::Array(self.index()?)),
            "get" => {
                let id = valid_id(args)?;
                let mut record = self
                    .index()?
                    .into_iter()
                    .find(|r| r["id"] == id)
                    .ok_or("Version not found.")?;
                let bytes = fs::read(self.directory.join(format!("{id}.xml")))
                    .map_err(|e| e.to_string())?;
                if record["bytes"].as_u64() != Some(bytes.len() as u64)
                    || record["sha256"] != sha256(&bytes)
                {
                    return Err("Version integrity check failed.".into());
                }
                record["xml"] = Value::String(
                    String::from_utf8(bytes).map_err(|_| "Invalid UTF-8 version contents.")?,
                );
                Ok(record)
            }
            "save" => self.save(args),
            "rename" => {
                let id = valid_id(&args["id"])?;
                let label = short_text(&args["label"], 100)?;
                let mut records = self.index()?;
                let record = records
                    .iter_mut()
                    .find(|r| r["id"] == id)
                    .ok_or("Version not found.")?;
                record["label"] = json!(label);
                let result = record.clone();
                self.write_index(&records)?;
                Ok(result)
            }
            "remove" => {
                let id = valid_id(args)?;
                let mut records = self.index()?;
                records.retain(|r| r["id"] != id);
                self.write_index(&records)?;
                match fs::remove_file(self.directory.join(format!("{id}.xml"))) {
                    Ok(()) => (),
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
                    Err(error) => return Err(error.to_string()),
                }
                Ok(Value::Null)
            }
            _ => Err(format!("Unknown versions method: {method}")),
        }
    }
    fn save(&self, args: &Value) -> Result<Value> {
        let xml = args["xml"]
            .as_str()
            .filter(|s| !s.trim().is_empty() && s.len() <= MAX_XML_BYTES)
            .ok_or("Invalid version contents.")?;
        let name = short_text(&args["name"], 260)?;
        let label = if args["label"].is_null() {
            ""
        } else {
            short_text(&args["label"], 100)?
        };
        let reason = args["reason"]
            .as_str()
            .filter(|r| ["manual", "send", "replace"].contains(r))
            .ok_or("Invalid version reason.")?;
        let endpoint = match args
            .get("endpoint")
            .filter(|v| !v.is_null() && **v != Value::Bool(false))
        {
            Some(endpoint) => {
                let host = short_text(&endpoint["host"], 100)?;
                let port = endpoint["port"]
                    .as_u64()
                    .filter(|p| (1..=65535).contains(p))
                    .ok_or("Invalid endpoint.")?;
                Some(json!({"host": host, "port": port}))
            }
            None => None,
        };
        let mut records = self.index()?;
        let digest = sha256(xml.as_bytes());
        if let Some(same) = records.iter().find(|r| {
            r["sha256"] == digest
                && r["name"] == name
                && r["label"] == label
                && r["reason"] == reason
                && r.get("endpoint") == endpoint.as_ref()
        }) {
            return Ok(same.clone());
        }
        if records.len() >= MAX_RECORDS
            || records
                .iter()
                .try_fold(xml.len() as u64, |sum, r| {
                    sum.checked_add(r["bytes"].as_u64().unwrap_or(MAX_TOTAL_BYTES))
                })
                .filter(|sum| *sum <= MAX_TOTAL_BYTES)
                .is_none()
        {
            return Err("Version storage is full.".into());
        }
        let id = new_id()?;
        let mut record = json!({"id": id, "name": name, "label": label, "reason": reason,
            "createdAt": DateTime::<Utc>::from(std::time::SystemTime::now()).to_rfc3339_opts(SecondsFormat::Millis, true), "bytes": xml.len(), "sha256": digest});
        if let Some(endpoint) = endpoint {
            record["endpoint"] = endpoint;
        }
        fs::create_dir_all(&self.directory).map_err(|e| e.to_string())?;
        let path = self.directory.join(format!("{id}.xml"));
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map_err(|e| e.to_string())?;
        if let Err(error) = file.write_all(xml.as_bytes()).and_then(|_| file.sync_all()) {
            drop(file);
            let _ = fs::remove_file(path);
            return Err(error.to_string());
        }
        drop(file);
        records.insert(0, record.clone());
        if let Err(error) = self.write_index(&records) {
            let _ = fs::remove_file(path);
            return Err(error);
        }
        Ok(record)
    }
}
fn sha256(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn new_id() -> Result<String> {
    let mut bytes = [0; 16];
    getrandom::getrandom(&mut bytes).map_err(|e| e.to_string())?;
    Ok(Builder::from_random_bytes(bytes).into_uuid().to_string())
}
fn valid_id(value: &Value) -> Result<&str> {
    value
        .as_str()
        .filter(|id| {
            id.len() == 36
                && id
                    .bytes()
                    .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c) || c == b'-')
        })
        .ok_or_else(|| "Invalid version identifier.".into())
}
fn short_text(value: &Value, limit: usize) -> Result<&str> {
    value
        .as_str()
        .filter(|text| {
            text.encode_utf16().count() <= limit
                && !text
                    .chars()
                    .any(|c| matches!(c as u32, 0..=8 | 11..=12 | 14..=31))
        })
        .ok_or_else(|| "Invalid version metadata.".into())
}
