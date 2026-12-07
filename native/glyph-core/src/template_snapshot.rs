//! Compatibility migrations for persisted editor snapshots and template tabs.
//! Existing JSON order and unknown properties survive every schema upgrade.
use crate::ciff::{
    counter::number_string,
    geometry::known_printer_capabilities,
    lossless::{js_number, truthy},
    parser::parse_int,
    XmlDocument,
};
use regex::Regex;
use serde_json::{json, Map, Value};

pub(crate) fn string(value: &Value) -> String {
    match value {
        Value::Null => "null".into(),
        Value::String(v) => v.clone(),
        Value::Bool(v) => v.to_string(),
        Value::Number(v) => number_string(v.as_f64().unwrap_or(0.)),
        Value::Array(values) => values
            .iter()
            .map(|v| {
                if v.is_null() {
                    String::new()
                } else {
                    string(v)
                }
            })
            .collect::<Vec<_>>()
            .join(","),
        _ => "[object Object]".into(),
    }
}
fn nonnull<'a>(v: &'a Value, k: &str) -> Option<&'a Value> {
    v.get(k).filter(|v| !v.is_null())
}
fn str_value(v: Option<&Value>) -> String {
    v.filter(|v| !v.is_null()).map(string).unwrap_or_default()
}
fn regex(pattern: &str) -> Regex {
    Regex::new(pattern).expect("static migration expression")
}
/// JSON.stringify preserves insertion order except array-index property names.
pub(crate) fn stringify(v: &Value) -> String {
    stringify_utf16(v, None)
}
/// Snapshot text can contain native BSTRs with lone surrogate code units. The
/// host marks those values with a collision-free per-request transport key.
pub(crate) fn stringify_utf16(v: &Value, marker: Option<&str>) -> String {
    match v {
        Value::Number(n) => number_string(n.as_f64().unwrap_or(0.)),
        Value::Array(values) => format!(
            "[{}]",
            values
                .iter()
                .map(|v| stringify_utf16(v, marker))
                .collect::<Vec<_>>()
                .join(",")
        ),
        Value::Object(values) => {
            if let Some(units) = marker
                .filter(|_| values.len() == 1)
                .and_then(|key| values.get(key))
                .and_then(Value::as_array)
            {
                let units: Vec<_> = units
                    .iter()
                    .map(|v| v.as_u64().unwrap_or(0) as u16)
                    .collect();
                let mut output = String::from("\"");
                for decoded in char::decode_utf16(units) {
                    match decoded {
                        Err(value) => {
                            output.push_str(&format!("\\u{:04x}", value.unpaired_surrogate()))
                        }
                        Ok(c) => {
                            let encoded = serde_json::to_string(&c.to_string()).unwrap();
                            output.push_str(&encoded[1..encoded.len() - 1]);
                        }
                    }
                }
                output.push('"');
                return output;
            }
            let index = |key: &str| {
                key.parse::<u32>()
                    .ok()
                    .filter(|&n| n != u32::MAX && n.to_string() == key)
            };
            let mut keys: Vec<_> = values.keys().collect();
            keys.sort_by(|a, b| match (index(a), index(b)) {
                (Some(a), Some(b)) => a.cmp(&b),
                (Some(_), None) => std::cmp::Ordering::Less,
                (None, Some(_)) => std::cmp::Ordering::Greater,
                _ => std::cmp::Ordering::Equal,
            });
            format!(
                "{{{}}}",
                keys.iter()
                    .map(|key| format!(
                        "{}:{}",
                        serde_json::to_string(key).unwrap(),
                        stringify_utf16(&values[*key], marker)
                    ))
                    .collect::<Vec<_>>()
                    .join(",")
            )
        }
        _ => v.to_string(),
    }
}
pub fn persisted_number(xml: &str, tag: &str) -> Option<f64> {
    let re = Regex::new(&format!("(?i)<{tag}(?:\\s[^>]*)?>([^<]*)</{tag}>")).ok()?;
    let found = re.captures(xml)?;
    let text = found[1].trim();
    if text.is_empty() {
        return None;
    }
    let value = js_number(&json!(text));
    (value.is_finite() && value >= 0.).then_some(value)
}
fn open_tag<'a>(xml: &'a str, tag: &str, insensitive: bool) -> Option<&'a str> {
    let re = regex(&format!(
        "{}<{}\\b[^>]*>",
        if insensitive { "(?i)" } else { "" },
        regex::escape(tag)
    ));
    re.find(xml).map(|m| m.as_str())
}
fn raw_attribute(open: &str, name: &str) -> Option<String> {
    let re = regex(&format!("(?i)\\s{}\\s*=\\s*([\"'])", regex::escape(name)));
    let found = re.captures(open)?;
    let start = found.get(0)?.end();
    let quote = found.get(1)?.as_str();
    let rest = &open[start..];
    Some(rest[..rest.find(quote)?].into())
}
pub fn decode_attribute(input: &str) -> Result<String, String> {
    let mut result = input.to_string();
    for (pattern, radix) in [("(?i)&#x([0-9a-f]+);", 16), ("&#([0-9]+);", 10)] {
        let re = regex(pattern);
        let mut next = String::new();
        let mut offset = 0;
        for found in re.captures_iter(&result) {
            let all = found.get(0).unwrap();
            next.push_str(&result[offset..all.start()]);
            let code = u32::from_str_radix(&found[1], radix).map_err(|_| "Invalid code point")?;
            if code > 0x10ffff {
                return Err("Invalid code point".into());
            }
            next.push(char::from_u32(code).unwrap_or('\u{fffd}'));
            offset = all.end();
        }
        next.push_str(&result[offset..]);
        result = next;
    }
    for (a, b) in [
        ("&quot;", "\""),
        ("&apos;", "'"),
        ("&lt;", "<"),
        ("&gt;", ">"),
        ("&amp;", "&"),
    ] {
        result = result.replace(a, b);
    }
    Ok(result)
}
pub fn attribute(open: &str, name: &str) -> Result<Option<String>, String> {
    raw_attribute(open, name)
        .map(|v| decode_attribute(&v))
        .transpose()
}
pub fn designed_for(xml: &str) -> String {
    open_tag(xml, "Header", true)
        .and_then(|v| raw_attribute(v, "DesignedFor"))
        .unwrap_or_default()
        .trim()
        .into()
}
pub fn model_name(value: &str) -> String {
    regex("(?i)\\s*-\\s*(Intermittent|Continuous)\\s*$")
        .replace(value, "")
        .trim()
        .into()
}
fn blocks<'a>(xml: &'a str, tag: &str, insensitive: bool) -> Vec<&'a str> {
    let tag = regex::escape(tag);
    regex(&format!(
        "{}<{tag}\\b[^>]*>[\\s\\S]*?</{tag}>",
        if insensitive { "(?i)" } else { "" }
    ))
    .find_iter(xml)
    .map(|m| m.as_str())
    .collect()
}
pub fn named_blocks(xml: &str, tag: &str) -> Result<Vec<(String, String)>, String> {
    let mut values = vec![];
    for block in blocks(xml, tag, false) {
        let open = open_tag(block, tag, false).unwrap_or("");
        if let Some(name) = attribute(open, "Name")? {
            if !values.iter().any(|(n, _)| *n == name) {
                values.push((name, block.into()));
            }
        }
    }
    Ok(values)
}
pub fn dm_dirty(field: &Value, source: &str) -> Result<bool, String> {
    let dm = field.pointer("/barcode/dataMatrix");
    let Some(segments) = dm
        .and_then(|v| v.get("segments"))
        .and_then(Value::as_array)
        .filter(|_| !source.is_empty())
    else {
        return Ok(dm.is_some_and(truthy));
    };
    let Some(data) = regex("<Data(?:\\s[^>]*)?>[\\s\\S]*?</Data>").find(source) else {
        return Ok(true);
    };
    let mut src = vec![];
    for (position, block) in blocks(data.as_str(), "Object", false).iter().enumerate() {
        let raw = attribute(open_tag(block, "Object", false).unwrap_or(""), "Index")?;
        let order = raw
            .as_deref()
            .and_then(|value| parse_int(Some(value), None))
            .filter(|v| v.is_finite())
            .unwrap_or(position as f64);
        let source = open_tag(block, "SrcField", false)
            .map(|v| attribute(v, "SrcFieldName").map(|n| json!(n.unwrap_or_default())))
            .transpose()?
            .unwrap_or(Value::Null);
        src.push((order, position, source));
    }
    src.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
    Ok(src.len() != segments.len()
        || src
            .iter()
            .zip(segments)
            .any(|(a, b)| &a.2 != b.get("srcField").unwrap_or(&Value::Null)))
}
pub fn upgrade_geometry(snapshot: &mut Value, raw: &Value) {
    if !snapshot.get("subImage").is_some_and(truthy) || !raw.get("line2").is_some_and(truthy) {
        return;
    }
    let source = str_value(
        snapshot
            .pointer("/sourceXml/line2")
            .filter(|v| !v.is_null())
            .or_else(|| raw.get("line2")),
    );
    let Some(header) = blocks(&source, "SubHeader", true).first().copied() else {
        return;
    };
    let Some(sub) = snapshot.get_mut("subImage").and_then(Value::as_object_mut) else {
        return;
    };
    if !sub.contains_key("yRes") {
        sub.insert(
            "yRes".into(),
            json!(persisted_number(header, "YRes").filter(|&v| v > 0.)),
        );
        for axis in ["Width", "Height"] {
            let raw_max = persisted_number(header, &format!("MaxImage{axis}"));
            let raw_image = persisted_number(header, &format!("Image{axis}"));
            let workspace = format!("workspace{axis}");
            let max = format!("max{axis}");
            let current = sub
                .get(&workspace)
                .filter(|v| !v.is_null())
                .or_else(|| sub.get(&max));
            let value = current.map(js_number).unwrap_or(f64::NAN);
            if raw_max == Some(0.) && (Some(value) == raw_image || value == 0.) {
                sub.insert(workspace, json!(0));
                sub.insert(max, json!(0));
            }
        }
    }
    if let Some(meta) = snapshot.get_mut("docMeta").and_then(Value::as_object_mut) {
        if meta.get("units").is_none_or(Value::is_null) {
            meta.insert("units".into(), json!(0));
        }
    }
}
pub fn attach_source(input: &Value, raw: &Value, has_dom: bool) -> Value {
    let Some(source) = input.as_str() else {
        return input.clone();
    };
    if !raw["line1"].is_string() || !raw["line2"].is_string() {
        return input.clone();
    }
    let Ok(mut snapshot) = serde_json::from_str::<Value>(source) else {
        return input.clone();
    };
    if snapshot.is_array() {
        return json!(stringify(&snapshot));
    }
    if !snapshot.is_object() {
        return input.clone();
    }
    upgrade_geometry(&mut snapshot, raw);
    if nonnull(&snapshot, "sourceXml").is_some() {
        return json!(stringify(&snapshot));
    }
    if has_dom && !str_value(raw.get("line2")).is_empty() {
        if let Ok(doc) = XmlDocument::parse(&format!(
            "{}\n{}",
            str_value(raw.get("line1")),
            str_value(raw.get("line2"))
        )) {
            if let Some(image) = doc.child(doc.root, "SubImage") {
                let mut source_fields = std::collections::HashMap::new();
                for id in doc
                    .children(image)
                    .filter(|&i| doc.elements[i].name == "Field")
                {
                    source_fields.insert(doc.elements[id].attributes.get("Name").cloned(), id);
                }
                if let Some(fields) = snapshot.get_mut("fields").and_then(Value::as_array_mut) {
                    for f in fields {
                        if f.get("sourceName") == Some(&Value::Null) {
                            continue;
                        }
                        let name = nonnull(f, "sourceName")
                            .or_else(|| f.get("name"))
                            .and_then(Value::as_str)
                            .map(str::to_owned);
                        if let Some(&id) = source_fields.get(&name) {
                            if doc.child(id, "Ln").is_none() {
                                f["ln"] = Value::Null;
                            }
                        }
                    }
                }
            }
        }
    }
    snapshot["sourceXml"] = json!({"line1":raw["line1"],"line2":raw["line2"]});
    json!(stringify(&snapshot))
}
pub fn attach_state(state: &Value, has_dom: bool) -> Value {
    if !truthy(state) {
        return state.clone();
    }
    let mut result = state.clone();
    let mut history = state
        .get("history")
        .filter(|v| v.is_object())
        .cloned()
        .unwrap_or_else(|| json!({}));
    for branch in ["undo", "redo"] {
        if let Some(values) = history.get_mut(branch).and_then(Value::as_array_mut) {
            for value in values {
                *value = attach_source(value, &state["raw"], has_dom);
            }
        }
    }
    if let Some(snapshot) = state.get("editorSnapshot") {
        result["editorSnapshot"] = attach_source(snapshot, &state["raw"], has_dom);
    }
    result["history"] = history;
    result
}
fn unchanged(snapshot: &Value) -> Value {
    json!({"snapshot":snapshot,"changed":false})
}
fn restore_graphic_model(field: &mut Value, sources: &[(String, String)]) -> bool {
    if field["graphic"].is_object() || !field["fldType"].as_str().unwrap_or("").ends_with("Graphic") {
        return false;
    }
    let name = nonnull(field, "sourceName").or_else(|| field.get("name"));
    let Some((_, source)) = sources.iter().find(|(key, _)| name == Some(&json!(key))) else {
        return false;
    };
    let Ok(doc) = XmlDocument::parse(source) else { return false; };
    let source_field = crate::ciff::parser::parse_field(&doc, doc.root);
    if !source_field["graphic"].is_object() { return false; }
    field["graphic"] = source_field["graphic"].clone();
    field["text"] = Value::Null;
    true
}
fn missing_imported_property(field: &Value) -> Option<&'static str> {
    if field["fldType"] == "ComplexText" && !field["block"].is_object() { Some("block") }
    else if field["fldType"] == "Barcode" && field.get("sourceName") != Some(&Value::Null) {
        if field["barcode"].is_null() { Some("barcode") }
        else if field["barcode"]["code128"].is_object() && CODE128_OPTION_KEYS.iter().any(|key| field["barcode"]["code128"].get(key).is_none()) { Some("code128") }
        else { None }
    }
    else { None }
}
const CODE128_OPTION_KEYS: [&str; 5] = ["bearerBars", "bearerBox", "hGauge", "bearerSize", "qmSize"];
fn restore_imported_property(field: &mut Value, sources: &[(String, String)]) -> bool {
    let Some(key) = missing_imported_property(field) else { return false };
    let name = nonnull(field, "sourceName").or_else(|| field.get("name"));
    let Some((_, source)) = sources.iter().find(|(key, _)| name == Some(&json!(key))) else { return false; };
    let Ok(doc) = XmlDocument::parse(source) else { return false; };
    let source_field = crate::ciff::parser::parse_field(&doc, doc.root);
    if key == "code128" {
        let code = &mut field["barcode"]["code128"];
        let source_code = &source_field["barcode"]["code128"];
        if !source_code.is_object() { return false; }
        for key in CODE128_OPTION_KEYS {
            if code.get(key).is_none() { code[key] = source_code[key].clone(); }
        }
        return true;
    }
    if !source_field[key].is_object() { return false; }
    if key == "barcode" && !source_field[key]["code128"].is_object() && !source_field[key]["qr"].is_object() { return false; }
    field[key] = source_field[key].clone();
    if key == "barcode" { field["text"] = Value::Null; }
    true
}
fn dimension(value: Option<&Value>) -> Option<f64> {
    let v = value.filter(|v| !v.is_null() && v.as_str() != Some(""))?;
    let n = js_number(v);
    (n.is_finite() && n >= 0. && n <= 9007199254740991. && n.fract() == 0.).then_some(n)
}
pub fn migrate_dimensions(input: &Value, raw: &str, version: f64, use_capabilities: bool) -> Value {
    let Some(source) = input.as_str().filter(|s| !s.is_empty()) else {
        return unchanged(input);
    };
    if !regex("(?i)<SubImage\\b").is_match(raw) {
        return unchanged(input);
    }
    let Ok(mut snapshot) = serde_json::from_str::<Value>(source) else {
        return unchanged(input);
    };
    if !snapshot["subImage"].is_object() {
        return unchanged(input);
    }
    let source_line = str_value(
        snapshot
            .pointer("/sourceXml/line2")
            .filter(|v| !v.is_null())
            .or(Some(&json!(raw))),
    );
    if !regex("(?i)<SubHeader\\b").is_match(&source_line) {
        return unchanged(input);
    }
    let raw_designed = designed_for(&source_line);
    let snapshot_designed = str_value(snapshot.pointer("/docMeta/designedFor"))
        .trim()
        .to_owned();
    let model = model_name(if snapshot_designed.is_empty() {
        &raw_designed
    } else {
        &snapshot_designed
    });
    let caps = if use_capabilities {
        known_printer_capabilities(&model)
    } else {
        None
    };
    let target_changed = !snapshot_designed.is_empty()
        && !raw_designed.is_empty()
        && snapshot_designed != raw_designed;
    let sub = &mut snapshot["subImage"];
    let previous = stringify(sub);
    let mut content_changed = false;
    for (axis, cap) in [
        ("Width", caps.as_ref().map(|c| c.max_image_width as f64)),
        ("Height", caps.as_ref().map(|c| c.max_image_height as f64)),
    ] {
        let raw_image = persisted_number(&source_line, &format!("Image{axis}"));
        let raw_max = persisted_number(&source_line, &format!("MaxImage{axis}"));
        let workspace_key = format!("workspace{axis}");
        let max_key = format!("max{axis}");
        let workspace = dimension(sub.get(&workspace_key));
        let snapshot_max = dimension(sub.get(&max_key));
        let explicit = workspace.is_some() && workspace != raw_image;
        let legacy_max = version == 1.
            && !target_changed
            && raw_max.is_some()
            && snapshot_max.is_some()
            && snapshot_max != raw_max;
        let edited = if explicit {
            workspace
        } else if legacy_max {
            snapshot_max
        } else {
            None
        };
        let physical = edited
            .or(raw_max)
            .or(raw_image)
            .or(snapshot_max)
            .or_else(|| dimension(sub.get(axis.to_lowercase())))
            .or(cap);
        if let Some(size) = physical {
            sub[&workspace_key] = json!(size);
            sub[&max_key] = json!(size);
            content_changed |= edited.is_some() && edited != raw_max;
            content_changed |= raw_max.is_none() && snapshot_max != Some(size);
        }
    }
    let changed = stringify(sub) != previous;
    json!({"snapshot":if changed{json!(stringify(&snapshot))}else{input.clone()},"changed":changed,"contentChanged":content_changed})
}
pub fn migrate_model(input: &Value, raw: &str) -> Result<Value, String> {
    let Some(source) = input.as_str().filter(|s| !s.is_empty()) else {
        return Ok(unchanged(input));
    };
    let Ok(mut snapshot) = serde_json::from_str::<Value>(source) else {
        return Ok(unchanged(input));
    };
    if snapshot.is_null()
        || ["fields", "dateOffsets"].iter().any(|key| {
            snapshot
                .get(key)
                .is_some_and(|v| truthy(v) && !v.is_array())
        })
    {
        return Err("TypeError: Invalid persisted snapshot collection".into());
    }
    let raw_fields = named_blocks(raw, "Field")?;
    let mut changed = false;
    if let Some(fields) = snapshot.get_mut("fields").and_then(Value::as_array_mut) {
        for f in fields {
            changed |= restore_graphic_model(f, &raw_fields);
            changed |= restore_imported_property(f, &raw_fields);
            if f.get("sourceName").is_none() {
                f["sourceName"] = if raw_fields
                    .iter()
                    .any(|(name, _)| f.get("name") == Some(&json!(name)))
                {
                    f["name"].clone()
                } else {
                    Value::Null
                };
                changed = true;
            }
            if f.pointer("/barcode/dataMatrix").is_some_and(truthy)
                && !f
                    .pointer("/barcode/dataMatrix/structureDirty")
                    .is_some_and(Value::is_boolean)
            {
                let name = nonnull(f, "sourceName").or_else(|| f.get("name"));
                let source = raw_fields
                    .iter()
                    .find(|(key, _)| name == Some(&json!(key)))
                    .map(|(_, v)| v.as_str())
                    .unwrap_or("");
                let dirty = dm_dirty(f, source)?;
                f["barcode"]["dataMatrix"]["structureDirty"] = json!(dirty);
                changed = true;
            }
        }
    }
    let offsets = named_blocks(raw, "DateOffset")?;
    if let Some(values) = snapshot
        .get_mut("dateOffsets")
        .and_then(Value::as_array_mut)
    {
        for offset in values {
            if offset.get("sourceName").is_none() {
                offset["sourceName"] = if offsets
                    .iter()
                    .any(|(name, _)| offset.get("name") == Some(&json!(name)))
                {
                    offset["name"].clone()
                } else {
                    Value::Null
                };
                changed = true;
            }
        }
    }
    Ok(
        json!({"snapshot":if changed{json!(stringify(&snapshot))}else{input.clone()},"changed":changed}),
    )
}
pub fn fingerprint(state: &Value) -> Value {
    let raw = &state["raw"];
    if !truthy(&raw["line1"]) || !truthy(&raw["line2"]) || !truthy(&state["editorSnapshot"]) {
        return Value::Null;
    }
    let Some(source) = state["editorSnapshot"].as_str() else {
        return Value::Null;
    };
    let Ok(restored) = serde_json::from_str::<Value>(source) else {
        return Value::Null;
    };
    if restored.is_null() {
        return Value::Null;
    }
    let mut editor = Map::new();
    for key in ["docMeta", "subImage"] {
        if let Some(v) = restored.get(key) {
            editor.insert(key.into(), v.clone());
        }
    }
    editor.insert(
        "dateOffsets".into(),
        restored
            .get("dateOffsets")
            .filter(|v| v.is_array())
            .cloned()
            .unwrap_or_else(|| json!([])),
    );
    for key in ["dateOffsetsLoaded", "dateOffsetsDirty"] {
        editor.insert(key.into(), json!(truthy(&restored[key])));
    }
    let mut fields = vec![];
    if let Some(values) = restored.get("fields").and_then(Value::as_array) {
        for f in values {
            let mut field = Map::new();
            field.insert(
                "sourceName".into(),
                f.get("sourceName").cloned().unwrap_or(Value::Null),
            );
            for key in ["name", "fldType", "printed", "geom"] {
                if let Some(v) = f.get(key) {
                    field.insert(key.into(), v.clone());
                }
            }
            let orientation = f.get("orientation").map(js_number).unwrap_or(f64::NAN);
            field.insert(
                "orientation".into(),
                json!(if [0., 90., 180., 270.].contains(&orientation) {
                    orientation
                } else {
                    0.
                }),
            );
            for key in ["ln", "calcData", "data", "text", "barcode", "graphic", "block"] {
                if let Some(v) = f.get(key) {
                    field.insert(key.into(), v.clone());
                }
            }
            fields.push(Value::Object(field));
        }
    } else if restored.get("fields").is_some_and(truthy) {
        return Value::Null;
    }
    editor.insert("fields".into(), json!(fields));
    let grid = restored.get("gridMm").map(js_number).unwrap_or(f64::NAN);
    editor.insert(
        "gridMm".into(),
        json!(if [1., 3., 5., 10.].contains(&grid) {
            grid
        } else {
            1.
        }),
    );
    json!(stringify(
        &json!({"line1":string(&raw["line1"]),"line2":string(&raw["line2"]),"editorState":Value::Object(editor)})
    ))
}
pub fn migrate_state(
    state: &Value,
    version: f64,
    has_dom: bool,
    caps: bool,
) -> Result<Value, String> {
    let mut migrated = state.clone();
    let raw = str_value(state.pointer("/raw/line2"));
    let dimensions = migrate_dimensions(&state["editorSnapshot"], &raw, version, caps);
    let model = migrate_model(&dimensions["snapshot"], &raw)?;
    if state.get("editorSnapshot").is_some() {
        migrated["editorSnapshot"] = model["snapshot"].clone();
    }
    let mut history_changed = false;
    for branch in ["undo", "redo"] {
        if let Some(values) = migrated
            .pointer_mut(&format!("/history/{branch}"))
            .and_then(Value::as_array_mut)
        {
            for snapshot in values {
                let dimensions = migrate_dimensions(snapshot, &raw, version, caps);
                let model = migrate_model(&dimensions["snapshot"], &raw)?;
                history_changed |= truthy(&dimensions["changed"]) || truthy(&model["changed"]);
                *snapshot = model["snapshot"].clone();
            }
        }
    }
    let with_sources = attach_state(&migrated, has_dom);
    let source_changed = fingerprint(&migrated) != fingerprint(&with_sources);
    let schema = truthy(&dimensions["changed"]) || truthy(&model["changed"]) || source_changed;
    Ok(
        json!({"templateState":with_sources,"currentChanged":truthy(&dimensions["contentChanged"]),"schemaChanged":schema,"changed":schema||history_changed}),
    )
}
pub fn migrate_tabs(stored: &Value, has_dom: bool, caps: bool) -> Result<Value, String> {
    if !stored.is_object() {
        return Ok(Value::Null);
    }
    let version = stored["version"].as_f64().unwrap_or(f64::NAN);
    if version != 4. && (![1., 2., 3.].contains(&version) || !stored["tabs"].is_array()) {
        return Ok(Value::Null);
    }
    if version == 4. && !stored["tabs"].is_array() {
        return Ok(stored.clone());
    }
    let mut result = stored.clone();
    result["version"] = json!(4);
    for tab in result["tabs"].as_array_mut().unwrap() {
        if !truthy(&tab["templateState"]) {
            continue;
        }
        if version == 4. {
            let state = attach_state(&tab["templateState"], has_dom);
            let before = fingerprint(&tab["templateState"]);
            let after = fingerprint(&state);
            tab["templateState"] = state;
            if !truthy(&tab["isDirty"]) && before != after && !after.is_null() {
                tab["savedFingerprint"] = after;
            }
        } else {
            let migration = migrate_state(&tab["templateState"], version, has_dom, caps)?;
            let changed = truthy(&migration["currentChanged"]);
            let fp = if !changed && truthy(&migration["schemaChanged"]) && !truthy(&tab["isDirty"])
            {
                fingerprint(&migration["templateState"])
            } else {
                Value::Null
            };
            tab["templateState"] = migration["templateState"].clone();
            tab["isDirty"] = json!(changed || truthy(&tab["isDirty"]));
            if changed {
                tab["savedFingerprint"] = Value::Null;
            } else if !fp.is_null() {
                tab["savedFingerprint"] = fp;
            }
        }
    }
    Ok(result)
}
pub fn restored_dm_dirty(field: &Value, xml: &str) -> bool {
    let Some(segments) = field
        .pointer("/barcode/dataMatrix/segments")
        .and_then(Value::as_array)
    else {
        return false;
    };
    let Ok(doc) = XmlDocument::parse(xml) else {
        return true;
    };
    let image = if doc.elements[doc.root].name == "SubImage" {
        doc.root
    } else {
        doc.elements
            .iter()
            .position(|n| n.name == "SubImage")
            .unwrap_or(doc.root)
    };
    let name = str_value(nonnull(field, "sourceName").or_else(|| field.get("name")));
    let Some(source) = doc.children(image).find(|&i| {
        doc.elements[i].name == "Field" && doc.elements[i].attributes.get("Name") == Some(&name)
    }) else {
        return true;
    };
    let source_node = &doc.elements[source];
    let Some(data_id) = doc.elements.iter().position(|node| {
        node.name == "Data" && node.start > source_node.start && node.end <= source_node.end
    }) else {
        return true;
    };
    let data = &doc;
    let mut source_segments = vec![];
    for (position, id) in data
        .children(data_id)
        .filter(|&i| data.elements[i].name == "Object")
        .enumerate()
    {
        let node = &data.elements[id];
        let order = parse_int(
            node.attributes.get("Index").map(String::as_str),
            Some(position as f64),
        )
        .unwrap();
        let block = &data.source[node.start..node.end];
        let reference = open_tag(block, "SrcField", false).map(|v| {
            attribute(v, "SrcFieldName")
                .unwrap_or_default()
                .unwrap_or_default()
        });
        source_segments.push((order, position, reference));
    }
    source_segments.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
    source_segments.len() != segments.len()
        || source_segments
            .iter()
            .zip(segments)
            .any(|(source, segment)| {
                json!(source.2) != segment.get("srcField").cloned().unwrap_or(Value::Null)
            })
}
pub fn restore(args: &Value) -> Result<Value, String> {
    let source = args["snapshot"]
        .as_str()
        .ok_or("SyntaxError: Invalid snapshot JSON")?;
    let obj: Value = serde_json::from_str(source).map_err(|e| format!("SyntaxError: {e}"))?;
    if obj.is_null() {
        return Err("TypeError: Cannot restore null snapshot".into());
    }
    let mut state = Map::new();
    for key in ["docMeta", "subImage", "selectedName", "showHiddenOnCanvas"] {
        if let Some(v) = obj.get(key) {
            state.insert(key.into(), v.clone());
        }
    }
    let mut offsets = vec![];
    if let Some(values) = obj["dateOffsets"].as_array() {
        for value in values {
            let mut offset = value.clone();
            if offset.get("sourceName").is_none() {
                if let Some(name) = offset.get("name").cloned() {
                    offset["sourceName"] = name;
                }
            }
            offsets.push(offset);
        }
    } else if truthy(&obj["dateOffsets"]) {
        return Err("TypeError: Invalid snapshot date offsets".into());
    }
    state.insert("dateOffsets".into(), json!(offsets));
    for key in ["dateOffsetsLoaded", "dateOffsetsDirty"] {
        state.insert(key.into(), json!(truthy(&obj[key])));
    }
    state.insert(
        "selectedNames".into(),
        obj.get("selectedNames")
            .filter(|v| v.is_array())
            .cloned()
            .unwrap_or_else(|| {
                if truthy(&obj["selectedName"]) {
                    json!([obj["selectedName"]])
                } else {
                    json!([])
                }
            }),
    );
    let grid = obj.get("gridMm").map(js_number).unwrap_or(f64::NAN);
    let allowed = args["gridOptions"]
        .as_array()
        .is_some_and(|v| v.iter().any(|v| v.as_f64() == Some(grid)));
    if allowed {
        state.insert("gridMm".into(), json!(grid));
    } else if let Some(value) = args.get("gridMm") {
        state.insert("gridMm".into(), value.clone());
    }
    let mut validation = obj
        .get("validation")
        .filter(|v| v.is_object())
        .cloned()
        .unwrap_or(json!({}));
    for key in [
        "invalidPrintableFieldNames",
        "invalidHardwareFieldNames",
        "structuralErrors",
    ] {
        if !validation[key].is_array() {
            validation[key] = json!([]);
        }
    }
    state.insert("validation".into(), validation);
    let source_changed = truthy(&obj["sourceXml"])
        && (obj["sourceXml"].get("line1") != args.get("line1")
            || obj["sourceXml"].get("line2") != args.get("line2"));
    let line2 = if source_changed {
        str_value(obj.pointer("/sourceXml/line2"))
    } else {
        str_value(args.get("line2"))
    };
    let mut fields = vec![];
    let graphic_sources = if obj["fields"].as_array().is_some_and(|fields| fields.iter().any(|field|
        (!field["graphic"].is_object() && field["fldType"].as_str().unwrap_or("").ends_with("Graphic"))
        || missing_imported_property(field).is_some())) {
        named_blocks(&line2, "Field")?
    } else { vec![] };
    if let Some(values) = obj["fields"].as_array() {
        for value in values {
            let mut f = value.clone();
            restore_graphic_model(&mut f, &graphic_sources);
            restore_imported_property(&mut f, &graphic_sources);
            let orientation =
                parse_int(f.get("orientation").map(string).as_deref(), Some(0.)).unwrap();
            f["orientation"] = json!(if [0., 90., 180., 270.].contains(&orientation) {
                orientation
            } else {
                0.
            });
            if f.get("sourceName").is_none() {
                if let Some(name) = f.get("name").cloned() {
                    f["sourceName"] = name;
                }
            }
            f["_konva"] = Value::Null;
            if f.pointer("/barcode/dataMatrix").is_some_and(truthy)
                && !f
                    .pointer("/barcode/dataMatrix/structureDirty")
                    .is_some_and(Value::is_boolean)
            {
                let dirty = restored_dm_dirty(&f, &line2);
                f["barcode"]["dataMatrix"]["structureDirty"] = json!(dirty);
            }
            if f["fldType"] == "CounterText" {
                f = crate::ciff::counter::normalize(&f, true)?;
            }
            fields.push(f);
        }
    } else if truthy(&obj["fields"]) {
        return Err("TypeError: Invalid snapshot fields".into());
    }
    state.insert("fields".into(), json!(fields));
    Ok(
        json!({"state":Value::Object(state),"sourceChanged":source_changed,"sourceXml":obj["sourceXml"]}),
    )
}
pub fn dispatch(method: &str, args: &Value) -> Result<Value, String> {
    let str_arg = |k| str_value(args.get(k));
    let has_dom = args["hasDom"].as_bool().unwrap_or(true);
    let caps = args["capabilities"].as_bool().unwrap_or(true);
    let version = args.get("version").map(js_number).unwrap_or(3.);
    Ok(match method {
        "restore" => restore(args)?,
        "restoredDmDirty" => json!(restored_dm_dirty(&args["field"], &str_arg("xml"))),
        "nextFieldName" => {
            let names: std::collections::HashSet<_> = args["names"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|item| str_value(item.get("name").filter(|v| !v.is_null()).or(Some(item))))
                .collect();
            let mut index = 0;
            while names.contains(&format!("Field{index:02}")) {
                index += 1;
            }
            json!(format!("Field{index:02}"))
        }
        "number" => json!(persisted_number(&str_arg("xml"), &str_arg("tag"))),
        "designedFor" => json!(designed_for(&str_arg("xml"))),
        "modelName" => json!(model_name(&str_arg("value"))),
        "decodeAttribute" => json!(decode_attribute(&str_arg("value"))?),
        "attribute" => json!(attribute(&str_arg("xml"), &str_arg("name"))?),
        "namedBlocks" => json!(named_blocks(&str_arg("xml"), &str_arg("tag"))?),
        "dmDirty" => json!(dm_dirty(&args["field"], &str_arg("source"))?),
        "upgradeGeometry" => {
            let mut value = args["snapshot"].clone();
            upgrade_geometry(&mut value, &args["raw"]);
            value
        }
        "attachSource" => attach_source(&args["snapshot"], &args["raw"], has_dom),
        "attachState" => attach_state(&args["state"], has_dom),
        "dimensions" => migrate_dimensions(&args["snapshot"], &str_arg("xml"), version, caps),
        "model" => migrate_model(&args["snapshot"], &str_arg("xml"))?,
        "fingerprint" => fingerprint(&args["state"]),
        "state" => migrate_state(&args["state"], version, has_dom, caps)?,
        "tabs" => migrate_tabs(&args["stored"], has_dom, caps)?,
        _ => return Err(format!("Unknown snapshot method: {method}")),
    })
}
