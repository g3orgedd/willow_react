//! Load geometry/profile repair and CIFF save envelope rules.
use regex::Regex;
use serde_json::{json, Map, Value};
type Result<T> = std::result::Result<T, String>;
fn trim(s: &str) -> &str {
    s.trim_matches(|c: char| c != '\u{85}' && (c.is_whitespace() || c == '\u{feff}'))
}
fn string(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        Value::Number(n) => crate::ciff::counter::number_string(n.as_f64().unwrap_or(f64::NAN)),
        Value::Bool(v) => v.to_string(),
        Value::Array(a) => a.iter().map(string).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}
fn number(value: &Value) -> f64 {
    if let Value::Array(_) = value {
        return number(&json!(string(value)));
    }
    if let Some(s) = value.as_str() {
        let s = trim(s);
        for (prefix, radix) in [("0b", 2), ("0B", 2), ("0o", 8), ("0O", 8)] {
            if let Some(s) = s.strip_prefix(prefix) {
                return u64::from_str_radix(s, radix)
                    .map(|n| n as f64)
                    .unwrap_or(f64::NAN);
            }
        }
    }
    crate::validation::number(value)
}
fn dimension(value: &Value) -> Option<u64> {
    let text = string(value);
    let text = trim(&text);
    if text.is_empty() || !text.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let n = text.parse::<f64>().ok()?;
    if n <= 9007199254740991.0 && n.fract() == 0.0 {
        Some(n as u64)
    } else {
        None
    }
}
fn valid_dimension(value: &Value) -> bool {
    if value.is_null() || value == "" {
        return false;
    }
    let n = number(value);
    n.is_finite() && n.fract() == 0.0 && (0.0..=9007199254740991.0).contains(&n)
}
fn dimensions(sub: &Value, cap: &Value) -> Value {
    json!({"width":dimension(&sub["maxWidth"]).or_else(||dimension(&sub["width"])).or_else(||dimension(&cap["maxImageWidth"])).unwrap_or(0),"height":dimension(&sub["maxHeight"]).or_else(||dimension(&sub["height"])).or_else(||dimension(&cap["maxImageHeight"])).unwrap_or(0)})
}
fn measurement(value: &Value) -> Option<u8> {
    match trim(&string(value)).to_lowercase().as_str() {
        "" | "hmm" | "0" => Some(0),
        "dots" | "1" => Some(1),
        _ => None,
    }
}
fn known(args: &Value) -> Value {
    let model = string(&args["printerModel"]);
    args["profiles"]
        .get(trim(&model))
        .cloned()
        .unwrap_or(Value::Null)
}
fn capabilities(args: &Value) -> Value {
    let model = string(&args["printerModel"]);
    let model = if trim(&model).is_empty() {
        trim(args["defaultModel"].as_str().unwrap_or(""))
    } else {
        trim(&model)
    };
    if let Some(cap) = args["profiles"].get(model) {
        return cap.clone();
    }
    let head = Regex::new(r"(?i)\((32|53|107)mm\)").unwrap();
    head.captures(model)
        .and_then(|m| args["heads"].get(format!("{}mm", &m[1])))
        .cloned()
        .unwrap_or(Value::Null)
}
fn repair(args: &Value) -> Value {
    let model = string(&args["printerModel"]);
    let model = trim(&model);
    let cap = known(args);
    let known = args["models"]
        .as_array()
        .is_some_and(|models| models.iter().any(|v| v == model))
        && !cap.is_null();
    if !known {
        return json!({"updates":{},"result":{"changed":false,"printerModel":model,"knownProfile":false,"changes":[]}});
    }
    let sub = &args["subImage"];
    let dims = dimensions(sub, &cap);
    let mut updates = Map::new();
    let mut changes = Vec::new();
    let mut preserved = Vec::new();
    for (key, value, zero) in [
        ("maxWidth", &dims["width"], true),
        ("maxHeight", &dims["height"], true),
        ("xRes", &cap["xRes"], false),
    ] {
        if let Some(source) = sub[key]
            .as_f64()
            .filter(|n| n.is_finite() && if zero { *n >= 0.0 } else { *n > 0.0 })
        {
            if source != number(value) {
                preserved
                    .push(json!({"key":key,"sourceValue":source,"capabilityValue":number(value)}));
            }
        } else {
            updates.insert(key.into(), value.clone());
            changes.push(key);
        }
    }
    json!({"updates":updates,"result":{"changed":!changes.is_empty(),"printerModel":model,"knownProfile":true,"changes":changes,"preservedDifferences":preserved}})
}
fn apply_capabilities(args: &Value) -> Value {
    let cap = if args["options"]["allowHeadFallback"] == true {
        capabilities(args)
    } else {
        known(args)
    };
    let sub = &args["subImage"];
    if cap.is_null() || sub.is_null() {
        return json!({"capabilities":null,"updates":{}});
    }
    let mut updates = Map::new();
    for (key, workspace, image, maximum) in [
        ("maxWidth", "workspaceWidth", "width", "maxImageWidth"),
        ("maxHeight", "workspaceHeight", "height", "maxImageHeight"),
    ] {
        if !valid_dimension(&sub[key]) {
            let value = [&sub[workspace], &sub[image], &cap[maximum]]
                .into_iter()
                .find(|v| valid_dimension(v))
                .cloned()
                .unwrap_or(Value::Null);
            updates.insert(key.into(), value);
        }
    }
    if args["options"]["updateResolution"] == true || !(number(&sub["xRes"]) > 0.0) {
        updates.insert("xRes".into(), cap["xRes"].clone());
    }
    if args["options"]["updateResolution"] == true {
        updates.insert(
            "yRes".into(),
            cap.get("yRes")
                .filter(|v| !v.is_null())
                .unwrap_or(&cap["xRes"])
                .clone(),
        );
    }
    json!({"capabilities":cap,"updates":updates})
}
fn normalize_declaration(value: &Value) -> Result<String> {
    let value = string(value);
    let value = trim(value.strip_prefix('\u{feff}').unwrap_or(&value));
    if !Regex::new(r"(?i)^<\?xml(?-u:\b)[^?]*\?>$")
        .unwrap()
        .is_match(value)
    {
        return Err("CIFF XML declaration is missing or invalid.".into());
    }
    let encoding = Regex::new(r#"(?i)(?-u:\b)encoding\s*=\s*(?:"[^"']*"|'[^"']*')"#).unwrap();
    if encoding.is_match(value) {
        Ok(encoding.replace(value, "encoding=\"UTF-16\"").into_owned())
    } else {
        Ok(format!(
            "{} encoding=\"UTF-16\"?>",
            &value[..value.len() - 2]
        ))
    }
}
fn sanitize(value: &Value) -> String {
    let value = string(value);
    let name = Regex::new(r#"[\\/:*?"<>|]+"#)
        .unwrap()
        .replace_all(trim(&value), "-");
    let name = Regex::new(r"[\x00-\x1f]+").unwrap().replace_all(&name, " ");
    let name = Regex::new(
        r"[\t-\r \u{a0}\u{1680}\u{2000}-\u{200a}\u{2028}\u{2029}\u{202f}\u{205f}\u{3000}\u{feff}]+",
    )
    .unwrap()
    .replace_all(&name, " ");
    trim(name.trim_matches(['.', ' '])).into()
}
pub fn dispatch(action: &str, args: &Value) -> Result<Value> {
    match action {
        "uploadFilesError" => {
            let files = args["files"]
                .as_array()
                .ok_or("Invalid upload file snapshot.")?;
            if files.len() > 1000
                || files.iter().map(|f| number(&f["size"])).sum::<f64>() > 128.0 * 1024.0 * 1024.0
            {
                return Ok(json!("invalidBatch"));
            }
            let mut names = std::collections::HashSet::new();
            for file in files {
                let size = number(&file["size"]);
                if !file["name"]
                    .as_str()
                    .is_some_and(crate::archive::valid_job_name)
                    || size < 1.0
                    || size > 8.0 * 1024.0 * 1024.0
                    || !names.insert(
                        file["nameKey"]
                            .as_str()
                            .ok_or("Missing locale filename key.")?,
                    )
                {
                    return Ok(json!("invalid"));
                }
            }
            Ok(Value::Null)
        }
        "archiveCountValid" => Ok(json!(number(&args["count"]) <= 1000.0)),
        "archiveFileValid" => Ok(json!(number(&args["size"]) <= 129.0 * 1024.0 * 1024.0)),
        "archiveProgress" => {
            let total = number(&args["total"]) + number(&args["received"]);
            Ok(json!({"total":total,"valid":total<=128.0*1024.0*1024.0}))
        }
        "dimension" => Ok(json!(dimension(&args["value"]))),
        "measurement" => Ok(json!(measurement(&args["value"]))),
        "dimensions" => Ok(dimensions(&args["subImage"], &args["capabilities"])),
        "geometryError" => {
            let units = string(&args["units"]);
            let units = trim(&units);
            let headers = args["headers"].as_array();
            let invalid = headers.is_none_or(|rows| {
                rows.is_empty()
                    || rows.iter().any(|h| {
                        dimension(&h["ImageWidth"]).is_none()
                            || dimension(&h["ImageHeight"]).is_none()
                            || ["MaxImageWidth", "MaxImageHeight"]
                                .iter()
                                .any(|tag| h.get(tag).is_some_and(|v| dimension(v).is_none()))
                    })
            });
            if measurement(&json!(units)) == Some(0) && !invalid {
                Ok(Value::Null)
            } else {
                Ok(
                    json!({"key":if measurement(&json!(units))!=Some(0){"dialog.fileOpenError.unsupportedUnits"}else{"dialog.fileOpenError.invalidDimensions"},"units":if units.is_empty(){"hmm"}else{units},"invalidDimensions":invalid}),
                )
            }
        }
        "knownCapabilities" => Ok(known(args)),
        "capabilities" => Ok(capabilities(args)),
        "repair" => Ok(repair(args)),
        "applyCapabilities" => Ok(apply_capabilities(args)),
        "normalizeDeclaration" => Ok(json!(normalize_declaration(&args["value"])?)),
        "outputText" => {
            let patched = &args["patched"];
            let first = string(&patched["line1"]);
            let second = string(&patched["line2"]);
            if first.is_empty() || second.is_empty() {
                return Err(
                    "CIFF output is missing the XML declaration or ImageDesign document.".into(),
                );
            }
            if first.contains(['\r', '\n']) {
                return Err("CIFF XML declaration must occupy a single line.".into());
            }
            Ok(json!(format!("{first}\r\n{second}\r\n")))
        }
        "sanitizeName" => Ok(json!(sanitize(&args["value"]))),
        "downloadName" => {
            let name = sanitize(&args["value"]);
            Ok(json!(
                if name.is_empty() || Regex::new(r"(?i)\.(ciff|xml)$").unwrap().is_match(&name) {
                    name
                } else {
                    format!("{name}.ciff")
                }
            ))
        }
        _ => Err(format!("Unknown load/save rule: {action}")),
    }
}
