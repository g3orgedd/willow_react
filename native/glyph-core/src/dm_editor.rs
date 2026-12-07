//! Interactive DataMatrix recipes, shared-helper conflicts and derived state.
//! Placement, DOM notifications and view refresh remain explicit host effects.
use crate::{
    ciff::lossless::{js_string, truthy},
    clst::calculated_data::stored_text,
    preset_recipe::party_composition,
};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
fn s<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(Value::as_str).unwrap_or("")
}
fn string(v: Option<&Value>) -> String {
    v.filter(|v| !v.is_null())
        .map(js_string)
        .unwrap_or_default()
}
fn text(field: &Value) -> String {
    String::from_utf16_lossy(&stored_text(field))
}
fn dm(f: &Value) -> &Value {
    f.pointer("/barcode/dataMatrix").unwrap_or(&Value::Null)
}
fn segments(f: &Value) -> &[Value] {
    dm(f)
        .get("segments")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[])
}
fn names(profile: &Value, key: &str) -> Vec<String> {
    profile[key]
        .as_array()
        .map(|v| v.iter().map(|v| string(Some(v))).collect())
        .unwrap_or_default()
}
fn lookup(fields: &[Value]) -> HashMap<String, usize> {
    fields
        .iter()
        .enumerate()
        .map(|(i, f)| (s(f, "name").into(), i))
        .collect()
}
fn entry_mode(field: &Value) -> &str {
    let data = &field["data"];
    if s(field, "fldType") != "FixedText" {
        return "fixed";
    }
    if ["user", "fixed"].contains(&s(data, "textEntryMode")) {
        return s(data, "textEntryMode");
    }
    if let Some(value) = data["hasVarText"].as_bool() {
        return if value { "user" } else { "fixed" };
    }
    if data["staticAttr"] == "0"
        && (!string(data.get("userEnterData")).is_empty() || !string(data.get("mask")).is_empty())
    {
        "user"
    } else {
        "fixed"
    }
}
pub fn normalize_symbol(value: &str, fallback: &str) -> String {
    let value = value.trim();
    if value.is_empty() {
        return fallback.into();
    }
    let value = value.to_uppercase();
    if value == "AUTO" {
        "Auto".into()
    } else {
        value
    }
}
pub fn composition(symbol: &str) -> &'static str {
    let symbol = normalize_symbol(symbol, "Auto");
    let pair = symbol.split_once('X');
    if pair.is_some_and(|(a, b)| {
        !a.is_empty()
            && !b.is_empty()
            && a.bytes().all(|v| v.is_ascii_digit())
            && b.bytes().all(|v| v.is_ascii_digit())
            && a.parse::<f64>().unwrap_or(0.).max(b.parse().unwrap_or(0.)) >= 32.
    }) {
        "long"
    } else {
        "short"
    }
}
pub fn field_composition(field: &Value, symbol: &str) -> &'static str {
    let names: HashSet<_> = segments(field).iter().map(|v| s(v, "srcField")).collect();
    let gtin = names.contains("GTIN2")
        || (names.contains("GTIN") && !names.contains("KRIPTO") && !names.contains("KRIPTO2"));
    if gtin && names.contains("PRODUCT_DATE") && names.contains("SN") {
        if names.contains("BOX_COUNTER") {
            "party-box"
        } else {
            "party"
        }
    } else {
        composition(symbol)
    }
}
fn segment_value(segment: &Value, lookup: &Value) -> String {
    lookup
        .get(s(segment, "srcField"))
        .filter(|v| truthy(v))
        .map(text)
        .unwrap_or_else(|| string(segment.get("defaultValue")))
}
fn calc(field: &Value, lookup: &Value) -> String {
    segments(field)
        .iter()
        .map(|v| segment_value(v, lookup))
        .collect()
}
pub fn sync(field: &Value, lookup: &Value) -> Value {
    let mut field = field.clone();
    let Some(values) = field
        .pointer_mut("/barcode/dataMatrix/segments")
        .and_then(Value::as_array_mut)
    else {
        return json!({"field":field,"changed":false});
    };
    let mut changed = false;
    for (i, segment) in values.iter_mut().enumerate() {
        if segment.get("index") != Some(&json!(i)) {
            segment["index"] = json!(i);
            changed = true;
        }
        let value = segment_value(segment, lookup);
        if string(segment.get("defaultValue")) != value {
            segment["defaultValue"] = json!(value);
            changed = true;
        }
    }
    let value = calc(&field, &Value::Null);
    if string(field.get("calcData")) != value {
        field["calcData"] = json!(value);
        changed = true;
    }
    json!({"field":field,"changed":changed})
}
pub fn validate(field: &Value, lookup: &Value) -> Vec<Value> {
    let mut result = vec![];
    if !dm(field)["segments"].is_array() {
        return result;
    }
    for (i, segment) in segments(field).iter().enumerate() {
        if segment.get("index") != Some(&json!(i)) {
            let mut issue = json!({"code":"segment-index","index":i,"expected":i});
            if let Some(actual) = segment.get("index") {
                issue["actual"] = actual.clone();
            }
            result.push(issue);
        }
        if truthy(&segment["srcField"]) {
            if let Some(source) = lookup.get(s(segment, "srcField")).filter(|v| truthy(v)) {
                let expected = text(source);
                let actual = string(segment.get("defaultValue"));
                if actual != expected {
                    result.push(json!({"code":"segment-default","index":i,"sourceName":segment["srcField"],"actual":actual,"expected":expected}));
                }
            } else {
                result.push(
                    json!({"code":"missing-source","index":i,"sourceName":segment["srcField"]}),
                );
            }
        }
    }
    let expected = calc(field, lookup);
    let actual = string(field.get("calcData"));
    if actual != expected {
        result.push(json!({"code":"calc-data","actual":actual,"expected":expected}));
    }
    result
}
pub fn conflicts(fields: &[Value], target: i64, composition: &str, profile: &Value) -> Vec<usize> {
    let by_name = lookup(fields);
    fields
        .iter()
        .enumerate()
        .filter_map(|(i, f)| {
            if i as i64 == target || !truthy(dm(f)) {
                return None;
            }
            let other = field_composition(f, s(dm(f), "symbolSize"));
            let conflict = if ["party", "party-box"].contains(&other)
                && ["party", "party-box"].contains(&composition)
            {
                segments(f).iter().any(|segment| {
                    let name = s(segment, "srcField");
                    let spec = &profile["helperSpecs"][name];
                    if !truthy(spec)
                        || !names(profile, "requiredSegments").contains(&name.to_string())
                    {
                        return false;
                    }
                    by_name.get(name).is_some_and(|&i| {
                        let helper = &fields[i];
                        s(helper, "fldType") != "FixedText"
                            || helper["data"]["maxChars"] != spec["maxChars"]
                            || entry_mode(helper) != s(spec, "mode")
                            || helper["data"]["hasVarText"] != json!(s(spec, "mode") == "user")
                            || helper["data"]["fixedLen"]
                                != json!(s(spec, "mode") == "user" && !spec["maxChars"].is_null())
                            || (s(spec, "mode") == "fixed"
                                && text(helper) != string(spec.get("defaultValue")))
                    })
                })
            } else {
                other != composition
            };
            conflict.then_some(i)
        })
        .collect()
}
fn recipe(field: &Value, name: &str, profiles: &Value, options: &Value) -> Value {
    if !["party", "party-box"].contains(&name) {
        return profiles[name].clone();
    }
    let segs = segments(field);
    let has = |name| segs.iter().any(|s| s.get("srcField") == Some(&json!(name)));
    let gtin = options
        .pointer("/partyCode/gtinFieldName")
        .filter(|v| truthy(v))
        .map(|v| string(Some(v)))
        .unwrap_or_else(|| {
            if has("GTIN") && !has("GTIN2") {
                "GTIN"
            } else {
                "GTIN2"
            }
            .into()
        });
    let weight = options
        .pointer("/partyCode/withWeight")
        .filter(|v| !v.is_null())
        .map(truthy)
        .unwrap_or_else(|| has("WEIGHT"));
    party_composition(name == "party-box", &gtin, weight)
}
pub fn plan(args: &Value) -> Value {
    let field = &args["field"];
    if !truthy(dm(field)) {
        return json!({"ok":false});
    }
    let mut options = args["options"].clone();
    let mut composition_name = s(args, "composition").to_string();
    let mut symbol = None;
    let mut preserve = false;
    if args["mode"] == "profile" {
        let profile = &args["profiles"][s(args, "profileName")];
        let proposed = if truthy(&profile["symbolSize"]) {
            string(profile.get("symbolSize"))
        } else {
            s(args, "profileName").into()
        };
        let fallback = if truthy(&dm(field)["symbolSize"]) {
            s(dm(field), "symbolSize")
        } else {
            "22X22"
        };
        symbol = Some(normalize_symbol(&proposed, fallback));
        if truthy(&profile["partyCode"]) {
            composition_name = if truthy(&profile["partyCode"]["withBoxCounter"]) {
                "party-box"
            } else {
                "party"
            }
            .into();
            if !options.is_object() {
                options = json!({});
            }
            options["partyCode"] = profile["partyCode"].clone();
        } else {
            composition_name = field_composition(field, symbol.as_ref().unwrap()).into();
            preserve = ["party", "party-box"].contains(&composition_name.as_str());
        }
    }
    if args["compositions"].get(&composition_name).is_none() {
        return json!({"ok":false});
    }
    let profile = recipe(field, &composition_name, &args["compositions"], &options);
    let empty = json!({});
    let helper = if preserve {
        options.get("helperProfile").unwrap_or(&empty)
    } else if truthy(&options["partyCode"]) {
        &profile
    } else {
        &empty
    };
    let fields = args["fields"].as_array().map(Vec::as_slice).unwrap_or(&[]);
    let conflict = conflicts(
        fields,
        args["target"].as_i64().unwrap_or(-1),
        &composition_name,
        helper,
    );
    if !conflict.is_empty() {
        return json!({"ok":false,"conflicts":conflict});
    }
    if preserve {
        return json!({"ok":true,"preserve":true,"symbol":symbol});
    }
    let required = names(&profile, "requiredSegments");
    let by_name = lookup(fields);
    if let Some(name) = required.iter().find(|name| {
        by_name
            .get(*name)
            .is_some_and(|&i| fields[i]["fldType"] == "Barcode")
    }) {
        return json!({"ok":false,"collision":name});
    }
    let reusable: Vec<_> = required
        .iter()
        .filter(|name| {
            args["aliases"].get(*name).is_some_and(|alias| {
                truthy(alias)
                    && !by_name.contains_key(*name)
                    && by_name.contains_key(alias.as_str().unwrap_or(""))
            })
        })
        .cloned()
        .collect();
    let allocate:Vec<_>=required.iter().filter(|name|!reusable.contains(name)).map(|name|json!({"name":name,"fixedValue":profile["fixedFields"][name],"spec":profile["helperSpecs"][name]})).collect();
    json!({"ok":true,"profile":profile,"options":options,"composition":composition_name,"symbol":symbol,"allocate":allocate})
}
pub fn migrate_aliases(args: &Value) -> Value {
    let mut fields = args["fields"].as_array().cloned().unwrap_or_default();
    let by_name = lookup(&fields);
    let mut aliases = serde_json::Map::new();
    for canonical in names(&args["profile"], "requiredSegments") {
        let legacy = s(&args["aliases"], &canonical);
        if !legacy.is_empty() && !by_name.contains_key(&canonical) {
            if let Some(&i) = by_name.get(legacy) {
                fields[i]["name"] = json!(canonical);
                aliases.insert(legacy.into(), json!(canonical));
            }
        }
    }
    let mut changed = vec![];
    for (i, f) in fields.iter_mut().enumerate() {
        if let Some(segments) = f
            .pointer_mut("/barcode/dataMatrix/segments")
            .and_then(Value::as_array_mut)
        {
            let mut updated = false;
            for segment in segments {
                if let Some(name) = aliases.get(s(segment, "srcField")) {
                    segment["srcField"] = name.clone();
                    updated = true;
                }
            }
            if updated {
                changed.push(i);
            }
        }
    }
    json!({"fields":fields,"aliases":aliases,"synchronize":changed})
}
pub fn commit(args: &Value) -> Value {
    let aliases = migrate_aliases(args);
    let mut fields = aliases["fields"].as_array().cloned().unwrap_or_default();
    let target = args["target"].as_u64().unwrap_or(usize::MAX as u64) as usize;
    if target >= fields.len() {
        return json!({"ok":false});
    }
    let profile = &args["profile"];
    let options = &args["options"];
    let disallowed = names(profile, "disallowedFields");
    let mut remove = vec![];
    if !disallowed.is_empty() && options.get("purgeDisallowedFields") != Some(&json!(false)) {
        let referenced: HashSet<_> = fields
            .iter()
            .enumerate()
            .filter(|(i, _)| *i != target)
            .flat_map(|(_, f)| {
                segments(f).iter().map(|s| {
                    s.get("srcField")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_owned()
                })
            })
            .collect();
        remove = disallowed
            .iter()
            .filter(|name| !referenced.contains(*name))
            .cloned()
            .collect();
    }
    let original_symbol = dm(&fields[target]).get("symbolSize").cloned();
    let old = segments(&fields[target]).to_vec();
    let by_name = lookup(&fields);
    let new_segments:Vec<_>=names(profile,"requiredSegments").iter().enumerate().map(|(index,name)|{let mut segment=old.iter().find(|v|s(v,"srcField")==name).cloned().unwrap_or_else(||json!({"index":index,"srcField":name,"defaultValue":by_name.get(name).and_then(|&i|fields[i].pointer("/data/defaultValue")).filter(|v|!v.is_null()).cloned().unwrap_or(json!("")),"dataType":5}));segment["index"]=json!(index);segment}).collect();
    fields[target]["barcode"]["dataMatrix"]["segments"] = json!(new_segments);
    fields[target]["barcode"]["dataMatrix"]["structureDirty"] = json!(true);
    if let Some(fixed) = profile["fixedFields"].as_object() {
        for (name, value) in fixed {
            if let Some(&i) = by_name.get(name) {
                let f = &mut fields[i];
                if truthy(&args["nativeFonts"]) && text(f) != string(Some(value)) {
                    f["_nativeTextGeometryDirty"] = json!(true);
                }
                f["printed"] = json!(false);
                f["fldType"] = json!("FixedText");
                f["calcData"] = value.clone();
                if !f["data"].is_object() {
                    f["data"] = json!({});
                }
                for (k, v) in [
                    ("dataType", json!(0)),
                    ("defaultValue", value.clone()),
                    ("hasVarText", json!(false)),
                    ("textEntryMode", json!("fixed")),
                    ("staticAttr", Value::Null),
                    ("userEnterData", json!("")),
                    ("mask", json!("")),
                ] {
                    f["data"][k] = v;
                }
                if truthy(&profile["helperSpecs"][name]) {
                    f["data"]["maxChars"] = profile["helperSpecs"][name]["maxChars"].clone();
                    f["data"]["fixedLen"] = json!(false);
                }
            }
        }
    }
    if truthy(&options["partyCode"]) {
        for name in names(profile, "requiredSegments") {
            if let Some(&i) = by_name.get(&name) {
                let f = &mut fields[i];
                let spec = &profile["helperSpecs"][&name];
                let stored = if f["fldType"] == "FixedText" {
                    text(f)
                } else {
                    String::new()
                };
                let value = if spec["mode"] == "fixed" || stored.is_empty() {
                    spec["defaultValue"].clone()
                } else {
                    json!(stored)
                };
                if truthy(&args["nativeFonts"])
                    && (f["fldType"] != "FixedText" || text(f) != string(Some(&value)))
                {
                    f["_nativeTextGeometryDirty"] = json!(true);
                }
                f["fldType"] = json!("FixedText");
                f["calcData"] = value.clone();
                let user = spec["mode"] == "user";
                for (k, v) in [
                    ("dataType", json!(0)),
                    ("defaultValue", value.clone()),
                    ("maxChars", spec["maxChars"].clone()),
                    ("editorMaxChars", spec["maxChars"].clone()),
                    ("fixedLen", json!(user && !spec["maxChars"].is_null())),
                    ("textEntryMode", spec["mode"].clone()),
                    ("hasVarText", json!(user)),
                    ("staticAttr", if user { json!("0") } else { Value::Null }),
                    ("parseAttr", Value::Null),
                    ("offsetRef", Value::Null),
                    ("userEnterData", if user { value } else { json!("") }),
                    (
                        "mask",
                        json!(if user && name == "SN" {
                            "0-9,A-Z,a-z"
                        } else {
                            ""
                        }),
                    ),
                ] {
                    f["data"][k] = v;
                }
            }
        }
    }
    if let Some(symbol) = original_symbol {
        fields[target]["barcode"]["dataMatrix"]["symbolSize"] = symbol;
    }
    json!({"ok":true,"fields":fields,"aliases":aliases["aliases"],"synchronize":aliases["synchronize"],"remove":remove,"target":target})
}
pub fn profile_errors(args: &Value) -> Vec<String> {
    let field = &args["field"];
    let symbol = s(args, "symbol");
    let composition = field_composition(field, symbol);
    let mut profile = args["compositions"][composition].clone();
    if !truthy(&profile) {
        return vec![];
    }
    if !truthy(dm(field)) {
        return vec!["No DataMatrix node.".into()];
    }
    let lookup = &args["lookup"];
    let src: Vec<_> = segments(field).iter().map(|v| s(v, "srcField")).collect();
    if ["party", "party-box"].contains(&composition) {
        profile = recipe(field, composition, &args["compositions"], &json!({}));
        let weight = &lookup["C5"];
        if src.contains(&"WEIGHT")
            && weight.get("sourceName").is_some_and(|v| !v.is_null())
            && weight["data"]["defaultValue"] == "3103"
        {
            profile["fixedFields"]["C5"] = json!("3103");
        }
        let index = |name| {
            src.iter()
                .position(|v| *v == name)
                .map(|i| i as i64)
                .unwrap_or(-1)
        };
        if index("C3") >= 0
            && index("C3") < index("PRODUCT_DATE")
            && index("C2") > index("PRODUCT_DATE")
        {
            profile["fixedFields"]["C2"] = json!("10");
            profile["fixedFields"]["C3"] = json!("11");
        }
    }
    if composition == "party-box"
        && !src.contains(&"WEIGHT")
        && !src.contains(&"C4")
        && src.contains(&"C5")
    {
        for value in profile["requiredSegments"].as_array_mut().unwrap() {
            if *value == "C4" {
                *value = json!("C5");
            }
        }
        if let Some(fixed) = profile["fixedFields"].as_object_mut() {
            let previous = std::mem::take(fixed);
            for (k, v) in previous {
                fixed.insert(if k == "C4" { "C5".into() } else { k }, v);
            }
        }
    }
    let mut errors = vec![];
    for name in names(&profile, "requiredSegments") {
        if !src.contains(&name.as_str()) {
            errors.push(format!("Missing segment SrcFieldName=\"{name}\""));
        }
    }
    for name in names(&profile, "disallowedFields") {
        if src.contains(&name.as_str()) {
            errors.push(format!("Disallowed segment \"{name}\" for {symbol}"));
        }
    }
    if let Some(fixed) = profile["fixedFields"].as_object() {
        for (name, value) in fixed {
            let field = &lookup[name];
            if !truthy(field) {
                errors.push(format!("Missing fixed field \"{name}\""));
                continue;
            }
            let actual = string(field.pointer("/data/defaultValue"));
            if field
                .pointer("/data/defaultValue")
                .filter(|v| !v.is_null())
                .unwrap_or(&json!(""))
                != value
            {
                errors.push(format!(
                    "Field \"{name}\" must be \"{}\", got \"{actual}\"",
                    string(Some(value))
                ));
            }
        }
    }
    for issue in validate(field, lookup) {
        errors.push(match s(&issue, "code") {
            "missing-source" => format!(
                "Missing segment SrcFieldName=\"{}\"",
                s(&issue, "sourceName")
            ),
            "segment-default" => format!(
                "Segment \"{}\" Default must be \"{}\", got \"{}\"",
                s(&issue, "sourceName"),
                s(&issue, "expected"),
                s(&issue, "actual")
            ),
            "segment-index" => format!(
                "Segment #{} has Index=\"{}\", expected \"{}\"",
                string(issue.get("index")),
                issue
                    .get("actual")
                    .map(js_string)
                    .unwrap_or("undefined".into()),
                string(issue.get("expected"))
            ),
            _ => format!(
                "DataMatrix CalcData must be \"{}\", got \"{}\"",
                s(&issue, "expected"),
                s(&issue, "actual")
            ),
        });
    }
    errors
}
fn helper_max(name: &str, value: &Value, specs: &Value) -> Value {
    let spec = &specs[name];
    if !truthy(spec) {
        return Value::Null;
    }
    let length = string(Some(value)).encode_utf16().count();
    if name == "SN" && [6, 13].contains(&length) {
        json!(length)
    } else {
        spec.get("maxChars").cloned().unwrap_or(Value::Null)
    }
}
fn selected_profile_errors(args: &Value, id: &str) -> Vec<Value> {
    let mut input = args.clone();
    input["symbol"] = dm(&args["field"])["symbolSize"].clone();
    let mut errors: Vec<_> = profile_errors(&input)
        .into_iter()
        .map(|v| json!({"literal":v}))
        .collect();
    let field = &args["field"];
    let matrix = dm(field);
    let profile = &args["profiles"][id];
    if !truthy(matrix) || !truthy(profile) {
        return errors;
    }
    if matrix["symbolSize"] != profile["symbolSize"] {
        errors.push(
            json!({"key":"datamatrix.profileSizeMismatch","params":{"size":profile["symbolSize"]}}),
        );
    }
    if truthy(&profile["partyCode"]) {
        let party = &profile["partyCode"];
        let recipe = party_composition(
            truthy(&party["withBoxCounter"]),
            s(party, "gtinFieldName"),
            truthy(&party["withWeight"]),
        );
        let required = names(&recipe, "requiredSegments");
        if segments(field).len() != required.len()
            || required
                .iter()
                .zip(segments(field))
                .any(|(name, seg)| s(seg, "srcField") != name)
        {
            errors.push(json!({"key":"datamatrix.profileSegmentsMismatch"}));
        }
        for name in required {
            let helper = &args["lookup"][&name];
            let spec = &recipe["helperSpecs"][&name];
            if !truthy(helper)
                || helper["fldType"] != "FixedText"
                || entry_mode(helper) != s(spec, "mode")
                || helper["data"]["maxChars"] != spec["maxChars"]
                || helper["data"]["fixedLen"]
                    != json!(spec["mode"] == "user" && !spec["maxChars"].is_null())
                || (spec["mode"] == "fixed" && text(helper) != string(spec.get("defaultValue")))
            {
                errors
                    .push(json!({"key":"datamatrix.profileFieldMismatch","params":{"name":name}}));
            }
        }
    }
    errors
}
pub fn dispatch(method: &str, args: &Value) -> Result<Value, String> {
    Ok(match method {
        "helperMax" => helper_max(s(args, "name"), &args["value"], &args["specs"]),
        "helperPlan" => {
            let name = s(args, "name");
            if args["exists"] == true {
                return Ok(json!({"exists":true}));
            }
            let explicit = args.get("spec").filter(|v| truthy(v));
            let fallback = json!({"mode":if args["fixedValue"].is_null(){"user"}else{"fixed"},"defaultValue":"","maxChars":null,"pitch":10});
            let spec = explicit
                .or_else(|| args["specs"].get(name))
                .or_else(|| args["catalog"].get(name))
                .unwrap_or(&fallback);
            let value = string(
                args.get("fixedValue")
                    .filter(|v| !v.is_null())
                    .or_else(|| spec.get("defaultValue").filter(|v| !v.is_null()))
                    .or_else(|| spec.get("value")),
            );
            let pitch = spec
                .get("pitch")
                .filter(|v| !v.is_null())
                .cloned()
                .unwrap_or(json!(10));
            let max = if explicit.is_some() {
                spec.get("maxChars").cloned().unwrap_or(Value::Null)
            } else {
                let helper = helper_max(name, &json!(value), &args["specs"]);
                if !helper.is_null() {
                    helper
                } else {
                    spec.get("maxChars").cloned().unwrap_or(Value::Null)
                }
            };
            let w = crate::editor::dispatch(
                "textWidth",
                &json!({"value":value,"pitch":pitch,"xMag":100}),
            )?;
            let h = crate::editor::dispatch("textHeight", &json!({"pitch":pitch,"fallback":10}))?;
            json!({"exists":false,"mode":spec["mode"],"editorMaxChars":spec.get("editorMaxChars").cloned().unwrap_or(Value::Null),"config":{"name":name,"ln":1,"value":value,"printed":false,"maxChars":max,"pitch":pitch,"xMag":null,"geom":{"x":0,"y":0,"w":w,"h":h}}})
        }
        "helperPlacement" => {
            let mut validation = args
                .get("validation")
                .filter(|v| v.is_object())
                .cloned()
                .unwrap_or(json!({}));
            let code = format!("hidden-field-space:{}", s(args, "name"));
            if args["success"] == true {
                if let Some(errors) = validation
                    .get_mut("structuralErrors")
                    .and_then(Value::as_array_mut)
                {
                    errors.retain(|v| v != &json!(code));
                }
            } else {
                for key in ["invalidPrintableFieldNames", "invalidHardwareFieldNames"] {
                    if !truthy(&validation[key]) {
                        validation[key] = json!([]);
                    }
                }
                let mut errors = vec![];
                for value in validation["structuralErrors"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .cloned()
                    .chain(std::iter::once(json!(code)))
                {
                    if !errors.contains(&value) {
                        errors.push(value);
                    }
                }
                validation["structuralErrors"] = json!(errors);
            }
            validation
        }
        "configureUser" => {
            let mut f = args["field"].clone();
            let name = s(args, "name");
            let current = text(&f);
            let next = if truthy(&args["options"]["forceValue"]) || current.is_empty() {
                args.get("fallbackValue")
                    .map(js_string)
                    .unwrap_or("undefined".into())
            } else {
                current
            };
            let party = args["fields"].as_array().into_iter().flatten().any(|f| {
                field_composition(f, s(dm(f), "symbolSize")).starts_with("party")
                    && segments(f).iter().any(|v| s(v, "srcField") == name)
            });
            f["printed"] = json!(false);
            f["fldType"] = json!("FixedText");
            f["calcData"] = json!(next);
            f["data"]["dataType"] = json!(0);
            f["data"]["defaultValue"] = json!(next);
            if f.get("sourceName").is_none_or(Value::is_null) && !party {
                f["data"]["maxChars"] = helper_max(name, &json!(next), &args["specs"]);
            }
            f["data"]["editorMaxChars"] = if party {
                f["data"].get("maxChars").cloned().unwrap_or(Value::Null)
            } else {
                args.get("maxChars")
                    .filter(|v| !v.is_null())
                    .or_else(|| args["specs"][name].get("editorMaxChars"))
                    .cloned()
                    .unwrap_or(Value::Null)
            };
            f["data"]["fixedLen"] = json!(f["data"].get("maxChars").is_some_and(|v| !v.is_null()));
            for (k, v) in [
                ("staticAttr", json!("0")),
                ("parseAttr", Value::Null),
                ("hasVarText", json!(true)),
                ("textEntryMode", json!("user")),
                ("userEnterData", json!(next)),
                ("mask", json!("")),
            ] {
                f["data"][k] = v;
            }
            f
        }
        "selectedProfileErrors" => json!(selected_profile_errors(args, s(args, "profileId"))),
        "appliedProfile" => {
            let field = &args["field"];
            let matrix = dm(field);
            if !truthy(matrix) {
                return Ok(json!(""));
            }
            let remembered = s(matrix, "appliedProfileId");
            if args["profiles"].get(remembered).is_some() {
                return Ok(json!(remembered));
            }
            let mut profiles: Vec<_> = args["profiles"]
                .as_object()
                .into_iter()
                .flatten()
                .filter(|(_, p)| p["symbolSize"] == matrix["symbolSize"])
                .collect();
            profiles.sort_by_key(|(_, p)| !truthy(&p["partyCode"]));
            json!(profiles
                .into_iter()
                .find(|(id, _)| selected_profile_errors(args, id).is_empty())
                .map(|(id, _)| id.as_str())
                .unwrap_or(""))
        }
        "purgeForComposition" => {
            let fields = args["fields"].as_array().map(Vec::as_slice).unwrap_or(&[]);
            let target = args["target"].as_i64().unwrap_or(-1);
            let referenced: HashSet<_> = fields
                .iter()
                .enumerate()
                .filter(|(i, _)| *i as i64 != target)
                .flat_map(|(_, f)| segments(f).iter().map(|v| s(v, "srcField").to_string()))
                .collect();
            json!(names(&args["profile"], "disallowedFields")
                .into_iter()
                .filter(|v| !referenced.contains(v))
                .collect::<Vec<_>>())
        }
        "purge" => {
            let fields = args["fields"].as_array().cloned().unwrap_or_default();
            let by_name = lookup(&fields);
            let removed: HashSet<_> = names(args, "names")
                .into_iter()
                .filter(|v| !v.is_empty() && by_name.contains_key(v))
                .collect();
            let mut retained = vec![];
            let mut synchronize = vec![];
            for (index, mut field) in fields.into_iter().enumerate() {
                if removed.contains(s(&field, "name")) {
                    continue;
                }
                if let Some(values) = field
                    .pointer_mut("/barcode/dataMatrix/segments")
                    .and_then(Value::as_array_mut)
                {
                    let before = values.len();
                    values.retain(|v| !removed.contains(s(v, "srcField")));
                    if before != values.len() {
                        for (i, v) in values.iter_mut().enumerate() {
                            v["index"] = json!(i);
                        }
                        field["barcode"]["dataMatrix"]["structureDirty"] = json!(true);
                        synchronize.push(index);
                    }
                }
                retained.push(json!({"index":index,"field":field}));
            }
            let selected = args["selectedNames"].as_array().map(|v| {
                v.iter()
                    .filter(|v| !removed.contains(v.as_str().unwrap_or("")))
                    .cloned()
                    .collect::<Vec<_>>()
            });
            json!({"changed":!removed.is_empty(),"retained":retained,"synchronize":synchronize,"selectedName":if removed.contains(s(args,"selectedName")){Value::Null}else{args["selectedName"].clone()},"selectedNames":selected})
        }
        "symbol" => json!(normalize_symbol(
            &string(args.get("value")),
            args.get("fallback")
                .and_then(Value::as_str)
                .unwrap_or("Auto")
        )),
        "composition" => json!(composition(&string(args.get("symbol")))),
        "fieldComposition" => json!(field_composition(
            &args["field"],
            args.get("symbol")
                .and_then(Value::as_str)
                .unwrap_or(s(dm(&args["field"]), "symbolSize"))
        )),
        "segmentValue" => json!(segment_value(&args["segment"], &args["lookup"])),
        "calc" => json!(calc(&args["field"], &args["lookup"])),
        "sync" => sync(&args["field"], &args["lookup"]),
        "validate" => json!(validate(&args["field"], &args["lookup"])),
        "conflicts" => json!(conflicts(
            args["fields"].as_array().map(Vec::as_slice).unwrap_or(&[]),
            args["target"].as_i64().unwrap_or(-1),
            s(args, "composition"),
            &args["profile"]
        )),
        "plan" => plan(args),
        "commit" => commit(args),
        "aliases" => migrate_aliases(args),
        "profileErrors" => json!(profile_errors(args)),
        "normalizeSegments" => json!(args["segments"]
            .as_array()
            .map(|v| v
                .iter()
                .filter(|v| truthy(v))
                .enumerate()
                .map(|(i, v)| {
                    let mut v = v.clone();
                    v["index"] = json!(i);
                    v
                })
                .collect::<Vec<_>>())
            .unwrap_or_default()),
        _ => return Err(format!("Unknown DM editor method: {method}")),
    })
}
