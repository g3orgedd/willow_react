//! Stateless preference and browser version rules. Storage, clocks and UUIDs are host inputs.
use regex::Regex;
use serde_json::{json, Map, Value};
use std::{collections::HashSet, net::IpAddr};
type Result<T> = std::result::Result<T, String>;
fn trim(value: &str) -> &str {
    value.trim_matches(crate::js_whitespace)
}
fn length(value: &str) -> usize {
    value.encode_utf16().count()
}
fn slice(value: &str, end: usize) -> String {
    String::from_utf16_lossy(&value.encode_utf16().take(end).collect::<Vec<_>>())
}
fn text<'a>(value: &'a Value, key: &str) -> &'a str {
    value[key].as_str().unwrap_or("")
}
pub fn valid_endpoint(value: &Value) -> bool {
    let (Some(host), Some(port)) = (value["host"].as_str(), value["port"].as_f64()) else {
        return false;
    };
    if length(host) > 64
        || !port.is_finite()
        || port.fract() != 0.0
        || !(1.0..=65535.0).contains(&port)
    {
        return false;
    }
    host.parse::<IpAddr>().is_ok()
}
fn endpoint_key(endpoint: &Value) -> String {
    json!([trim(text(endpoint, "host")), endpoint["port"]]).to_string()
}
fn web_url(host: &str) -> String {
    format!(
        "http://{}/",
        if host.contains(':') {
            format!("[{host}]")
        } else {
            host.into()
        }
    )
}
fn profiles(stored: &Value) -> Value {
    let mut seen = HashSet::new();
    let result = stored
        .as_array()
        .into_iter()
        .flatten()
        .take(40)
        .filter_map(|entry| {
            let (Some(id), Some(name)) = (entry["id"].as_str(), entry["name"].as_str()) else {
                return None;
            };
            if id.is_empty()
                || length(id) > 80
                || seen.contains(id)
                || trim(name).is_empty()
                || length(name) > 80
                || !valid_endpoint(entry)
            {
                return None;
            }
            seen.insert(id.to_owned());
            let mut value = entry.clone();
            value["webUrl"] = json!(web_url(text(entry, "host")));
            Some(value)
        })
        .collect::<Vec<_>>();
    json!(result)
}
fn valid_activity(entry: &Value, stored: bool) -> bool {
    [
        "read", "apply", "list", "upload", "download", "delete", "backup", "restore",
    ]
    .contains(&text(entry, "action"))
        && ["success", "error", "cancel"].contains(&text(entry, "status"))
        && valid_endpoint(&entry["endpoint"])
        && ["name", "detail"]
            .iter()
            .all(|key| entry.get(key).is_none_or(Value::is_string))
        && (!stored || entry["id"].is_string() && entry["at"].as_f64().is_some_and(f64::is_finite))
}
fn operations(stored: &Value) -> Vec<Value> {
    let mut result = stored
        .as_array()
        .into_iter()
        .flatten()
        .filter(|v| valid_activity(v, true))
        .cloned()
        .collect::<Vec<_>>();
    if result.len() > 150 {
        result.drain(..result.len() - 150);
    }
    result
}
fn valid_job(job: &Value) -> bool {
    let Some(name) = job["name"].as_str() else {
        return false;
    };
    let Some(base) = name.get(..name.len().saturating_sub(5)) else {
        return false;
    };
    name.get(name.len().saturating_sub(5)..)
        .is_some_and(|s| s.eq_ignore_ascii_case(".ciff"))
        && (1..=240).contains(&length(base))
        && !base.chars().any(|c| c == '/' || c == '\\' || c <= '\u{1f}')
        && (job.get("size").is_some_and(Value::is_null)
            || job["size"]
                .as_f64()
                .is_some_and(|n| n.is_finite() && n >= 0.0))
}
fn printer_error(detail: &str, russian: bool) -> String {
    for (pattern, ru, en) in [
        (
            r"(?i)timed?\s*out|timeout|ETIMEDOUT",
            "Принтер не ответил. Проверьте адрес и подключение.",
            "The printer did not respond. Check the address and connection.",
        ),
        (
            r"(?i)ECONNREFUSED|ECONNRESET|unreachable|ENET|EHOST",
            "Нет подключения к принтеру.",
            "Cannot connect to the printer.",
        ),
        (
            r"(?i)readback differs|content.*differ|несовпад",
            "Проверка файла не пройдена. Обновите список шаблонов.",
            "File verification failed. Refresh the template list.",
        ),
        (
            r"(?i)denied|read.only|permission|отказ",
            "Принтер отклонил операцию.",
            "The printer rejected the operation.",
        ),
        (
            r"(?i)^Error invoking remote method",
            "Не удалось выполнить операцию.",
            "The operation failed.",
        ),
    ] {
        if Regex::new(pattern).unwrap().is_match(detail) {
            return if russian { ru.into() } else { en.into() };
        }
    }
    slice(
        &Regex::new(r"(?i)^Error:\s*").unwrap().replace(detail, ""),
        400,
    )
}
fn stored_versions(args: &Value) -> Result<Vec<Value>> {
    let Some(raw) = args["raw"].as_str().filter(|s| !s.is_empty()) else {
        return Ok(vec![]);
    };
    let parsed: Value = serde_json::from_str(raw).map_err(|_| "Invalid version storage.")?;
    parsed
        .as_array()
        .filter(|rows| {
            rows.iter()
                .all(|r| r["id"].is_string() && r["xml"].is_string() && r["name"].is_string())
        })
        .cloned()
        .ok_or_else(|| "Invalid version storage.".into())
}
pub fn dispatch(action: &str, args: &Value) -> Result<Value> {
    match action {
        "validEndpoint" => Ok(json!(valid_endpoint(&args["value"]))),
        "endpointKey" => Ok(json!(endpoint_key(&args["endpoint"]))),
        "webUrl" => Ok(json!(web_url(text(args, "host")))),
        "listProfiles" => Ok(profiles(&args["stored"])),
        "saveProfiles" => Ok(json!(args["profiles"]
            .as_array()
            .ok_or("Profiles must be an array.")?
            .iter()
            .take(40)
            .cloned()
            .collect::<Vec<_>>())),
        "listOperations" => Ok(json!(operations(&args["stored"]))),
        "validActivity" => Ok(json!(valid_activity(&args["activity"], false))),
        "appendOperation" => {
            let activity = &args["activity"];
            if !valid_activity(activity, false) {
                return Ok(Value::Null);
            }
            let mut entry = activity.clone();
            for (key, max) in [("name", 240), ("detail", 4000)] {
                if let Some(value) = activity[key].as_str() {
                    entry[key] = json!(slice(value, max));
                }
            }
            entry["at"] = args["at"].clone();
            entry["id"] = args["id"].clone();
            let mut entries = operations(&args["stored"]);
            entries.push(entry);
            if entries.len() > 150 {
                entries.remove(0);
            }
            Ok(json!(entries))
        }
        "loadCatalog" => {
            let key = endpoint_key(&args["endpoint"]);
            let jobs = &args["stored"][&key];
            Ok(
                if jobs
                    .as_array()
                    .is_some_and(|rows| rows.len() <= 5000 && rows.iter().all(valid_job))
                {
                    jobs.clone()
                } else {
                    Value::Null
                },
            )
        }
        "saveCatalog" => {
            let key = endpoint_key(&args["endpoint"]);
            let mut records = args["stored"].as_object().cloned().unwrap_or_default();
            records.shift_remove(&key);
            let start = records.len().saturating_sub(19);
            let mut records: Map<String, Value> = records.into_iter().skip(start).collect();
            records.insert(
                key,
                json!(args["jobs"]
                    .as_array()
                    .ok_or("Jobs must be an array.")?
                    .iter()
                    .take(5000)
                    .cloned()
                    .collect::<Vec<_>>()),
            );
            Ok(Value::Object(records))
        }
        "printerError" => Ok(json!(printer_error(
            text(args, "detail"),
            args["russian"] == true
        ))),
        "versionsList" => {
            let mut records = stored_versions(args)?;
            for row in &mut records {
                row.as_object_mut().unwrap().shift_remove("xml");
            }
            Ok(json!(records))
        }
        "versionsGet" => stored_versions(args)?
            .into_iter()
            .find(|row| row["id"] == args["id"])
            .ok_or_else(|| "Version not found.".into()),
        "versionsSave" => {
            let mut records = stored_versions(args)?;
            let request = &args["request"];
            if let Some(same) = records.iter().find(|row| {
                ["xml", "name", "reason", "label"]
                    .iter()
                    .all(|k| row.get(k) == request.get(k))
                    && row.get("endpoint").map(Value::to_string)
                        == request.get("endpoint").map(Value::to_string)
            }) {
                return Ok(json!({"changed":false,"result":same}));
            }
            let bytes = text(request, "xml").len();
            if records.len() >= 100 || bytes > 8 * 1024 * 1024 {
                return Err("Version storage is full.".into());
            }
            let mut record = request.clone();
            record["id"] = args["id"].clone();
            record["createdAt"] = args["createdAt"].clone();
            record["bytes"] = json!(bytes);
            records.insert(0, record.clone());
            Ok(json!({"changed":true,"result":record,"records":records}))
        }
        "versionsRename" => {
            let records = stored_versions(args)?
                .into_iter()
                .map(|mut row| {
                    if row["id"] == args["id"] {
                        row["label"] = args["label"].clone();
                    }
                    row
                })
                .collect::<Vec<_>>();
            Ok(json!(records))
        }
        "versionsRemove" => Ok(json!(stored_versions(args)?
            .into_iter()
            .filter(|row| row["id"] != args["id"])
            .collect::<Vec<_>>())),
        "versionError" => {
            let message = text(args, "message");
            let ru = args["russian"] == true;
            let output = if Regex::new("(?i)full|quota").unwrap().is_match(message) {
                if ru {
                    "Хранилище версий заполнено."
                } else {
                    "Version storage is full."
                }
            } else if Regex::new("(?i)integrity|invalid version index|Invalid version storage")
                .unwrap()
                .is_match(message)
            {
                if ru {
                    "Не удалось прочитать сохранённую версию."
                } else {
                    "Could not read the saved version."
                }
            } else if ru {
                "Не удалось сохранить или открыть версию."
            } else {
                "Could not save or open the version."
            };
            Ok(json!(output))
        }
        _ => Err(format!("Unknown preference method: {action}")),
    }
}
