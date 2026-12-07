//! Reusable object-set graph rules and canvas sample-data validation.
use crate::clst::calculated_data;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
type Result<T> = std::result::Result<T, String>;
fn text(v: &Value) -> String {
    if v.is_null() {
        String::new()
    } else {
        String::from_utf16_lossy(&calculated_data::to_units(v))
    }
}
fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(v) => *v,
        Value::String(v) => !v.is_empty(),
        Value::Number(v) => v.as_f64().is_some_and(|v| v != 0.0),
        _ => true,
    }
}
fn number(v: &Value) -> f64 {
    match v {
        Value::Null => 0.0,
        Value::Bool(v) => {
            if *v {
                1.0
            } else {
                0.0
            }
        }
        Value::Number(v) => v.as_f64().unwrap_or(f64::NAN),
        _ => {
            let s = text(v);
            let s = s.trim();
            if s.is_empty() {
                0.0
            } else {
                s.parse().unwrap_or(f64::NAN)
            }
        }
    }
}
fn values(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn sources(field: &Value) -> impl Iterator<Item = &Value> {
    std::iter::once(&field["data"])
        .chain(values(&field["barcode"]["dataMatrix"]["segments"]).iter())
}
fn supported(field: &Value) -> bool {
    if !truthy(&field["name"])
        || !truthy(&field["data"])
        || !truthy(&field["geom"])
        || ![
            "FixedText",
            "ComplexText",
            "DateText",
            "OffsetDateText",
            "TimeText",
            "CounterText",
            "Barcode",
        ]
        .contains(&field["fldType"].as_str().unwrap_or(""))
    {
        return false;
    }
    if ["x", "y", "w", "h"]
        .iter()
        .any(|key| !field["geom"][key].as_f64().is_some_and(f64::is_finite))
    {
        return false;
    }
    if field["fldType"] == "ComplexText" && !field["block"].is_object() { return false; }
    if field["fldType"] == "Barcode" && !field["barcode"]["code128"].is_object() && !field["barcode"]["qr"].is_object() {
        field["barcode"]["dataMatrix"]["segments"].is_array()
    } else {
        !truthy(&field["data"]["srcData"]) && !truthy(&field["data"]["hasMultipleDataObjects"])
    }
}
fn named_values(v: &Value) -> HashMap<String, Value> {
    values(v)
        .iter()
        .filter(|pair| pair.is_array())
        .map(|pair| (text(&pair[0]), pair[1].clone()))
        .collect()
}
fn map_names(incoming: &Value, existing: &Value) -> Value {
    let existing: HashSet<_> = values(existing).iter().map(text).collect();
    let mut occupied = existing.clone();
    occupied.extend(values(incoming).iter().map(text));
    let mut result = Map::new();
    for name in values(incoming) {
        let name = text(name);
        let mut mapped = name.clone();
        if existing.contains(&name) {
            let mut suffix = 2;
            while occupied.contains(&format!("{name}_{suffix}")) {
                suffix += 1;
            }
            mapped = format!("{name}_{suffix}");
            occupied.insert(mapped.clone());
        }
        result.insert(name, json!(mapped));
    }
    Value::Object(result)
}
fn capture(args: &Value) -> Result<Value> {
    let selected = values(&args["selected"]);
    if args["hasDocument"] != true || selected.is_empty() {
        return Err("selection".into());
    }
    let mut names = Vec::new();
    let mut name_set = HashSet::new();
    for value in selected {
        let name = text(value);
        if name_set.insert(name.clone()) {
            names.push(name);
        }
    }
    let lookup = named_values(&args["lookup"]);
    let mut offset_names = HashSet::new();
    let mut index = 0;
    while index < names.len() {
        let field = lookup.get(&names[index]).ok_or("reference")?;
        if !supported(field) {
            return Err("unsupported".into());
        }
        for data in sources(field) {
            if truthy(&data["srcField"]) {
                let name = text(&data["srcField"]);
                if name_set.insert(name.clone()) {
                    names.push(name);
                }
            }
            if truthy(&data["offsetRef"]) {
                offset_names.insert(text(&data["offsetRef"]));
            }
        }
        index += 1;
    }
    let offsets: Vec<_> = values(&args["offsets"])
        .iter()
        .filter(|offset| offset_names.contains(&text(&offset["name"])))
        .cloned()
        .collect();
    if offsets.len() != offset_names.len() {
        return Err("reference".into());
    }
    let fields: Vec<_> = values(&args["fields"])
        .iter()
        .filter(|field| name_set.contains(&text(&field["name"])))
        .cloned()
        .collect();
    if fields.len() != name_set.len() {
        return Err("reference".into());
    }
    Ok(json!({"fields":fields,"offsets":offsets,"selected":selected}))
}
fn prepare_insert(args: &Value) -> Result<Value> {
    if args["hasDocument"] != true {
        return Err("template".into());
    }
    let data = &args["data"];
    let mut fields = values(&data["fields"]).to_vec();
    let mut offsets = values(&data["offsets"]).to_vec();
    let selected = values(&data["selected"]);
    if fields.is_empty()
        || number(&args["existingFieldCount"]) + fields.len() as f64 > 2000.0
        || !fields.iter().all(supported)
    {
        return Err("unsupported".into());
    }
    let field_names = map_names(
        &json!(fields.iter().map(|f| f["name"].clone()).collect::<Vec<_>>()),
        &args["existingFieldNames"],
    );
    let offset_names = map_names(
        &json!(offsets
            .iter()
            .map(|f| f["name"].clone())
            .collect::<Vec<_>>()),
        &args["existingOffsetNames"],
    );
    if field_names.as_object().unwrap().len() != fields.len()
        || offset_names.as_object().unwrap().len() != offsets.len()
        || selected.is_empty()
        || selected
            .iter()
            .any(|name| field_names.get(text(name)).is_none())
    {
        return Err("reference".into());
    }
    let remap = |data: &mut Value| -> Result<()> {
        for (key, map) in [("srcField", &field_names), ("offsetRef", &offset_names)] {
            if truthy(&data[key]) {
                data[key] = map.get(text(&data[key])).cloned().ok_or("reference")?;
            }
        }
        Ok(())
    };
    for field in &mut fields {
        field["name"] = field_names[&text(&field["name"])].clone();
        field["sourceName"] = Value::Null;
        field["_konva"] = Value::Null;
        remap(&mut field["data"])?;
        if let Some(segments) = field
            .get_mut("barcode")
            .and_then(|v| v.get_mut("dataMatrix"))
            .and_then(|v| v.get_mut("segments"))
            .and_then(Value::as_array_mut)
        {
            for segment in segments {
                remap(segment)?;
            }
        }
    }
    for offset in &mut offsets {
        offset["name"] = offset_names[&text(&offset["name"])].clone();
        offset["sourceName"] = Value::Null;
    }
    let flags = if offsets.is_empty() {
        json!({})
    } else {
        json!({"dateOffsetsLoaded":true,"dateOffsetsDirty":true})
    };
    Ok(
        json!({"fields":fields,"offsets":offsets,"selected":selected.iter().map(|name|field_names[&text(name)].clone()).collect::<Vec<_>>(),"flags":flags}),
    )
}
fn place_insert(args: &Value) -> Value {
    let mut model = args["model"].clone();
    let delta = &args["delta"];
    for field in model["fields"].as_array_mut().unwrap() {
        if truthy(&field["printed"]) {
            for axis in ["x", "y"] {
                field["geom"][axis] = json!(number(&field["geom"][axis]) + number(&delta[axis]));
            }
        }
    }
    model
}
fn verify_insert(args: &Value) -> Result<Value> {
    let b = &args["bounds"];
    let a = &args["area"];
    let inside = b.is_null()
        || (number(&b["x"]) >= number(&a["x"]) - 0.001
            && number(&b["y"]) >= number(&a["y"]) - 0.001
            && number(&b["x"]) + number(&b["w"]) <= number(&a["x"]) + number(&a["w"]) + 0.001
            && number(&b["y"]) + number(&b["h"]) <= number(&a["y"]) + number(&a["h"]) + 0.001);
    if inside {
        Ok(Value::Null)
    } else {
        Err("size".into())
    }
}
fn user_entered(field: &Value) -> bool {
    if field["fldType"] != "FixedText" {
        return false;
    }
    let data = &field["data"];
    match data["textEntryMode"].as_str() {
        Some("user") => true,
        Some("fixed") => false,
        _ => match data["hasVarText"].as_bool() {
            Some(v) => v,
            None => {
                data["staticAttr"] == "0"
                    && ["userEnterData", "mask"]
                        .iter()
                        .any(|key| !data[key].is_null() && data[key] != "")
            }
        },
    }
}
fn field_kind(field: &Value) -> Option<&'static str> {
    if [
        "srcField",
        "srcData",
        "encryption",
        "hasMultipleDataObjects",
    ]
    .iter()
    .any(|key| truthy(&field["data"][key]))
    {
        return None;
    }
    if field["fldType"] == "CounterText" {
        Some("counter")
    } else if user_entered(field) {
        Some("text")
    } else {
        None
    }
}
fn describe(args: &Value) -> Value {
    let mut fields = Vec::new();
    let mut dynamic = false;
    for field in values(&args["fields"]) {
        if let Some(kind) = field_kind(field) {
            fields.push(json!({"name":field["name"],"kind":kind,"valueUnits":calculated_data::stored_text(field)}));
        }
        dynamic |= calculated_data::can_resolve_dynamic(field)
            || values(&field["barcode"]["dataMatrix"]["segments"])
                .iter()
                .any(|segment| {
                    if truthy(&segment["srcField"]) {
                        return false;
                    }
                    let kind = match number(&segment["dataType"]) {
                        1.0 => "TimeText",
                        2.0 => "DateText",
                        3.0 => "OffsetDateText",
                        _ => return false,
                    };
                    calculated_data::can_resolve_dynamic(&json!({"fldType":kind,"data":segment}))
                });
    }
    json!({"fields":fields,"dateTime":dynamic})
}
fn sample_values(args: &Value) -> Result<Value> {
    let lookup = named_values(&args["lookup"]);
    let mut result = Map::new();
    let mut accepted = Vec::new();
    for (index, input) in values(&args["inputs"]).iter().enumerate() {
        let name = text(&input["name"]);
        let Some(field) = lookup.get(&name) else {
            continue;
        };
        let Some(kind) = field_kind(field) else {
            continue;
        };
        if input["isString"] != true {
            continue;
        }
        let units = calculated_data::to_units(&input["value"]);
        if units.len() > 4096 || units.contains(&0) {
            continue;
        }
        let padded = if kind == "counter" {
            if units.iter().any(|u| !(48..=57).contains(u)) {
                continue;
            }
            let length = number(&field["data"]["counter"]["noOfChars"]);
            let length = if length.is_nan() {
                0
            } else {
                length.clamp(0.0, 4096.0).trunc() as usize
            };
            if units.is_empty() || units.len() >= length {
                units
            } else {
                let mut padded = vec![48; length - units.len()];
                padded.extend(units);
                padded
            }
        } else {
            calculated_data::pad_fixed(&units, &field["data"])?
        };
        result.insert(name, json!(padded));
        accepted.push(index);
    }
    Ok(
        json!({"active":args["validDate"]==true||!result.is_empty(),"values":result.into_iter().map(|(name,value)|json!([name,value])).collect::<Vec<_>>(),"acceptedIndices":accepted}),
    )
}
fn object_sets_read(args: &Value) -> Result<Value> {
    let source = args["raw"].as_str().unwrap_or("[]");
    let parsed: Value = serde_json::from_str(source).map_err(|_| "storage")?;
    let entries = parsed.as_array().ok_or("storage")?;
    Ok(json!(entries
        .iter()
        .filter(|entry| entry["id"].is_string()
            && entry["name"].is_string()
            && ["fields", "offsets", "selected"]
                .iter()
                .all(|key| entry["data"][key].is_array()))
        .cloned()
        .collect::<Vec<_>>()))
}
fn object_sets_write(args: &Value) -> Result<Value> {
    // Keep the host's JSON byte spelling; native owns the UTF-16 quota rule.
    let text = if let Some(serialized) = args["serialized"].as_str() {
        serialized.to_owned()
    } else {
        serde_json::to_string(&args["records"]).map_err(|_| "storage")?
    };
    if text.encode_utf16().count() > 1_000_000 {
        return Err("storage".into());
    }
    Ok(json!(text))
}
fn js_space(character: char) -> bool {
    matches!(character,'\u{0009}'..='\u{000d}'|'\u{0020}'|'\u{00a0}'|'\u{1680}'|'\u{2000}'..='\u{200a}'|'\u{2028}'|'\u{2029}'|'\u{202f}'|'\u{205f}'|'\u{3000}'|'\u{feff}')
}
fn object_sets_remove(args: &Value) -> Value {
    let records = values(&args["records"]);
    let index = records
        .iter()
        .position(|entry| entry.get("id") == args.get("id"));
    let next: Vec<_> = records
        .iter()
        .filter(|entry| entry.get("id") != args.get("id"))
        .cloned()
        .collect();
    let selected = index
        .and_then(|index| next.get(index))
        .or_else(|| next.last())
        .map(|entry| entry["id"].clone())
        .unwrap_or(json!(""));
    json!({"records":next,"selectedId":selected})
}
pub fn dispatch(namespace: &str, method: &str, args: &Value) -> Result<Value> {
    match (namespace, method) {
        ("objectSets", "state") => Ok(
            json!({"canInsert":args["hasDocument"]==true,"selectionCount":values(&args["selected"]).len()}),
        ),
        ("objectSets", "supported") => Ok(json!(supported(&args["field"]))),
        ("objectSets", "mapNames") => {
            let mapped = map_names(&args["incoming"], &args["existing"]);
            Ok(json!(mapped
                .as_object()
                .unwrap()
                .iter()
                .map(|(key, value)| json!([key, value]))
                .collect::<Vec<_>>()))
        }
        ("objectSets", "capture") => capture(args),
        ("objectSets", "prepareInsert") => prepare_insert(args),
        ("objectSets", "placeInsert") => Ok(place_insert(args)),
        ("objectSets", "verifyInsert") => verify_insert(args),
        ("objectSets", "storageRead") => object_sets_read(args),
        ("objectSets", "storageWrite") => object_sets_write(args),
        ("objectSets", "storageLabel") => Ok(json!(text(&args["value"]).trim_matches(js_space))),
        ("objectSets", "storageCheckName") => {
            if values(&args["existingFolded"])
                .iter()
                .any(|value| value == &args["folded"])
            {
                Err("duplicate".into())
            } else {
                Ok(Value::Null)
            }
        }
        ("objectSets", "storageAppend") => {
            let mut records = values(&args["records"]).to_vec();
            records.push(args["record"].clone());
            Ok(json!(records))
        }
        ("objectSets", "storageRemove") => Ok(object_sets_remove(args)),
        ("testData", "kind") => Ok(json!(field_kind(&args["field"]))),
        ("testData", "describe") => Ok(describe(args)),
        ("testData", "values") => sample_values(args),
        _ => Err(format!(
            "Unknown editor support operation: {namespace}.{method}"
        )),
    }
}
