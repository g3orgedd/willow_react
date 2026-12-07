//! Template editing sessions: history, semantic dirty state, tab transitions
//! and the state changes around lossless CIFF save. DOM and IO are host effects.
use crate::{
    ciff::{
        lossless::{js_number, truthy},
        parser::parse_int,
    },
    template_snapshot::{string as js_string, stringify_utf16},
};
use regex::Regex;
use serde_json::{json, Map, Value};
fn text(v: Option<&Value>) -> String {
    v.filter(|v| !v.is_null())
        .map(js_string)
        .unwrap_or_default()
}
fn s<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(Value::as_str).unwrap_or("")
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn trim(v: &str) -> &str {
    v.trim_matches(crate::js_whitespace)
}
fn copy(map: &mut Map<String, Value>, source: &Value, key: &str) {
    if let Some(v) = source.get(key) {
        map.insert(key.into(), v.clone());
    }
}
fn orientation(value: Option<&Value>) -> Value {
    let v = parse_int(value.map(js_string).as_deref(), Some(0.)).unwrap();
    json!(if [0., 90., 180., 270.].contains(&v) {
        v
    } else {
        0.
    })
}
pub fn editor_snapshot(state: &Value, selected: &Value) -> Value {
    let mut result = Map::new();
    let mut raw = Map::new();
    copy(&mut raw, state, "line1");
    copy(&mut raw, state, "line2");
    result.insert("sourceXml".into(), Value::Object(raw));
    for key in [
        "docMeta",
        "subImage",
        "dateOffsets",
        "dateOffsetsLoaded",
        "dateOffsetsDirty",
    ] {
        copy(&mut result, state, key);
    }
    let fields: Vec<_> = list(&state["fields"])
        .iter()
        .map(|f| {
            let mut out = Map::new();
            out.insert(
                "sourceName".into(),
                f.get("sourceName").cloned().unwrap_or(Value::Null),
            );
            for key in ["name", "fldType", "printed", "geom"] {
                copy(&mut out, f, key);
            }
            out.insert("orientation".into(), orientation(f.get("orientation")));
            for key in ["ln", "calcData", "data", "text", "barcode", "graphic", "block"] {
                copy(&mut out, f, key);
            }
            for key in ["_nativeTextGeometryDirty", "_nativeTextFontDirty"] {
                if truthy(&f[key]) {
                    out.insert(key.into(), json!(true));
                }
            }
            Value::Object(out)
        })
        .collect();
    result.insert("fields".into(), json!(fields));
    copy(&mut result, state, "selectedName");
    result.insert("selectedNames".into(), selected.clone());
    for key in ["showHiddenOnCanvas", "gridMm", "validation"] {
        copy(&mut result, state, key);
    }
    Value::Object(result)
}
pub fn fingerprint(
    state: &Value,
    snapshot: &Value,
    has_document: bool,
    marker: Option<&str>,
) -> Result<Value, String> {
    if !has_document || !truthy(&state["line1"]) || !truthy(&state["line2"]) {
        return Ok(json!("__empty_template__"));
    }
    let mut editor: Value = if let Some(snapshot) = snapshot.as_str() {
        serde_json::from_str(snapshot).map_err(|e| e.to_string())?
    } else {
        snapshot.clone()
    };
    let editor = editor.as_object_mut().ok_or("Snapshot must be an object")?;
    for key in [
        "sourceXml",
        "selectedName",
        "selectedNames",
        "showHiddenOnCanvas",
        "validation",
    ] {
        editor.shift_remove(key);
    }
    Ok(json!(stringify_utf16(
        &json!({"line1":state["line1"],"line2":state["line2"],"editorState":editor}),
        marker
    )))
}
fn history_transition(args: &Value) -> Value {
    let action = s(args, "action");
    let mut undo = list(&args["history"]["undo"]).to_vec();
    let mut redo = list(&args["history"]["redo"]).to_vec();
    let enabled = match action {
        "undo" => undo.len() > 1,
        "redo" => !redo.is_empty(),
        _ => true,
    };
    if !enabled {
        return json!({"enabled":false});
    }
    if args.get("snapshot").is_none() {
        return json!({"enabled":true,"needsSnapshot":true});
    }
    let mut restore = Value::Null;
    match action {
        "undo" => {
            restore = undo.pop().unwrap();
            redo.push(args["snapshot"].clone());
        }
        "redo" => {
            restore = redo.pop().unwrap();
            undo.push(args["snapshot"].clone());
        }
        _ => {
            if args["initial"] == true {
                undo = vec![args["snapshot"].clone()];
            } else {
                undo.push(args["snapshot"].clone());
            }
            redo.clear();
        }
    }
    json!({"enabled":true,"history":{"undo":undo,"redo":redo},"restore":restore,"clearStructuralErrors":action=="push"&&args["initial"]!=true,"markUsedSizeDirty":action=="push"&&args["initial"]!=true,"markDirty":args["initial"]!=true})
}
pub fn normalize_title(value: &str, fallback: &str) -> String {
    let raw = trim(value);
    let prefix = Regex::new(r"^[^\n\r\u{2028}\u{2029}]*[\\/]").unwrap();
    let basename = prefix.replace(raw, "");
    let lower = basename.to_lowercase();
    let end = if lower.ends_with(".ciff") {
        basename.len() - 5
    } else if lower.ends_with(".xml") {
        basename.len() - 4
    } else {
        basename.len()
    };
    let name = trim(&basename[..end]);
    if name.is_empty() {
        fallback.into()
    } else {
        name.into()
    }
}
fn printer_details(meta: &Value, modes: &Value) -> Value {
    let designed = text(meta.get("designedFor"));
    let designed = trim(&designed);
    let re = Regex::new(r"(?i)^(.*?)(?:\s*-\s*(Intermittent|Continuous))$").unwrap();
    let captures = re.captures(designed);
    let model = meta
        .get("printerModel")
        .filter(|v| truthy(v))
        .map(js_string)
        .unwrap_or_else(|| {
            captures
                .as_ref()
                .map(|m| m[1].to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or(designed.into())
        });
    let model = trim(&model);
    let head = Regex::new(r"(?i)\(\s*([\d.,]+)\s*mm\s*\)").unwrap();
    let width = head
        .captures(if model.is_empty() { designed } else { model })
        .map(|m| format!("{} mm", m[1].replacen(',', ".", 1)))
        .unwrap_or_default();
    let printer = trim(&head.replace(model, "")).to_string();
    let mode = meta
        .get("printMode")
        .filter(|v| truthy(v))
        .map(js_string)
        .unwrap_or_else(|| {
            captures
                .as_ref()
                .map(|v| v[2].to_string())
                .unwrap_or_default()
        });
    let mode = list(modes)
        .iter()
        .find(|v| text(Some(v)).to_lowercase() == trim(&mode).to_lowercase())
        .cloned()
        .unwrap_or(json!(""));
    json!({"printerModel":printer,"headWidth":width,"printMode":mode})
}
fn metadata(args: &Value) -> Value {
    let tab = &args["tab"];
    let active = tab["id"] == args["activeId"];
    let has = if active {
        args["hasDocument"] == true
    } else {
        truthy(&tab["templateState"]["raw"]["line2"])
    };
    let editor = if !has {
        json!({})
    } else if active {
        args["state"].clone()
    } else {
        serde_json::from_str(s(&tab["templateState"], "editorSnapshot")).unwrap_or(json!({}))
    };
    let dimension = |axis: &str| {
        let sub = &editor["subImage"];
        [
            format!("workspace{axis}"),
            format!("max{axis}"),
            axis.to_lowercase(),
        ]
        .iter()
        .filter_map(|key| sub.get(key))
        .filter(|v| !v.is_null() && v.as_str() != Some(""))
        .map(js_number)
        .find(|v| v.is_finite() && *v >= 0.)
        .map(|v| v / 100.)
    };
    let details = printer_details(&editor["docMeta"], &args["printModes"]);
    json!({"title":tab["title"],"printerModel":if truthy(&details["printerModel"]){details["printerModel"].clone()}else{json!("—")},"widthMm":dimension("Width"),"heightMm":dimension("Height"),"objectCount":list(&editor["fields"]).len(),"isDirty":truthy(&tab["isDirty"])})
}
fn close_ids(action: &str, reference: &Value, tabs: &[Value]) -> Vec<Value> {
    let index = tabs.iter().position(|v| v.get("id") == Some(reference));
    if action == "close-all" {
        return tabs.iter().map(|v| v["id"].clone()).collect();
    }
    let Some(index) = index else {
        return vec![];
    };
    match action {
        "close" => vec![reference.clone()],
        "close-others" => tabs
            .iter()
            .filter(|v| v["id"] != *reference)
            .map(|v| v["id"].clone())
            .collect(),
        "close-right" => tabs[index + 1..].iter().map(|v| v["id"].clone()).collect(),
        _ => vec![],
    }
}
fn next_active(tabs: &[Value], active: &Value, closed: &[Value]) -> Value {
    if !closed.contains(active) {
        return tabs
            .iter()
            .find(|v| &v["id"] == active)
            .map(|v| v["id"].clone())
            .unwrap_or(Value::Null);
    }
    let index = tabs
        .iter()
        .position(|v| &v["id"] == active)
        .map(|i| i as i64)
        .unwrap_or(-1);
    for i in index + 1..tabs.len() as i64 {
        if !closed.contains(&tabs[i as usize]["id"]) {
            return tabs[i as usize]["id"].clone();
        }
    }
    for i in (0..index).rev() {
        if !closed.contains(&tabs[i as usize]["id"]) {
            return tabs[i as usize]["id"].clone();
        }
    }
    Value::Null
}
fn normalized_ids(tabs: &[Value], ids: &Value) -> Vec<Value> {
    let mut result = vec![];
    for id in list(ids) {
        if !result.contains(id) && tabs.iter().any(|v| &v["id"] == id) {
            result.push(id.clone());
        }
    }
    result
}
fn close_plan(args: &Value) -> Value {
    let tabs = list(&args["tabs"]);
    let ids = normalized_ids(tabs, &args["ids"]);
    if ids.is_empty() {
        return json!({"ok":false});
    }
    let active = &args["activeId"];
    let requested = &args["options"]["activeTabIdBeforeClose"];
    let previous = if tabs.iter().any(|v| &v["id"] == requested) {
        requested
    } else {
        active
    };
    let next = next_active(tabs, previous, &ids);
    let mut retained = vec![];
    let mut closed = vec![];
    for (index, tab) in tabs.iter().enumerate() {
        if ids.contains(&tab["id"]) {
            closed.push(json!({"id":tab["id"],"title":tab["title"],"dirty":truthy(&tab["isDirty"]),"wasActive":&tab["id"]==previous}));
        } else {
            retained.push(index);
        }
    }
    json!({"ok":true,"ids":ids,"retained":retained,"closed":closed,"nextActiveId":next,"restoreEmpty":!truthy(&next),"restoreActive":truthy(&next)&&&next!=active})
}
fn request_close(args: &Value) -> Value {
    let tabs = list(&args["tabs"]);
    let ids = normalized_ids(tabs, &args["ids"]);
    if ids.is_empty() {
        return json!({"ok":false});
    }
    let options = &args["options"];
    json!({"ok":true,"hasDirty":tabs.iter().any(|t|ids.contains(&t["id"])&&truthy(&t["isDirty"])),"operation":{"tabIds":ids,"action":options.get("action").filter(|v|!v.is_null()).cloned().unwrap_or(json!("close")),"referenceTabId":options.get("referenceTabId").filter(|v|!v.is_null()).cloned().unwrap_or(ids[0].clone()),"activeTabIdBeforeClose":args["activeId"]}})
}
fn save_queue(args: &Value) -> Value {
    let operation = &args["operation"];
    if !truthy(operation) {
        return Value::Null;
    }
    let tabs = list(&args["tabs"]);
    let dirty: Vec<_> = list(&operation["tabIds"])
        .iter()
        .filter(|id| {
            tabs.iter()
                .any(|v| &&v["id"] == id && truthy(&v["isDirty"]))
        })
        .cloned()
        .collect();
    json!({"tabIds":operation["tabIds"],"dirtyTabIds":dirty,"activeTabIdBeforeClose":operation["activeTabIdBeforeClose"],"currentTabId":null})
}
fn next_save(args: &Value) -> Value {
    let operation = &args["operation"];
    if !truthy(operation) || truthy(&operation["currentTabId"]) {
        return json!({"kind":"idle"});
    }
    let next = list(&operation["dirtyTabIds"]).iter().find(|id| {
        list(&args["tabs"])
            .iter()
            .any(|v| &&v["id"] == id && truthy(&v["isDirty"]))
    });
    if let Some(id) = next {
        json!({"kind":"save","id":id,"switch":id!=&args["activeId"]})
    } else {
        json!({"kind":"close","ids":operation["tabIds"],"activeId":operation["activeTabIdBeforeClose"]})
    }
}
fn commit_save(args: &Value) -> Value {
    let prepared = &args["prepared"];
    if !truthy(&prepared["line1"]) || !truthy(&prepared["line2"]) {
        return json!({"ok":false});
    }
    let mut state = args["state"].clone();
    state["line1"] = prepared["line1"].clone();
    state["line2"] = prepared["line2"].clone();
    state["xmlText"] = json!(format!(
        "{}\n{}",
        text(prepared.get("line1")),
        text(prepared.get("line2"))
    ));
    state["lineEnding"] = json!("\r\n");
    state["dateOffsetsDirty"] = json!(false);
    if let Some(offsets) = state["dateOffsets"].as_array_mut() {
        for offset in offsets {
            if let Some(name) = offset.get("name").cloned() {
                offset["sourceName"] = name;
            }
        }
    }
    if truthy(&state["subImage"]) {
        state["subImage"]["usedSizeDirty"] = json!(false);
    }
    if let Some(fields) = state["fields"].as_array_mut() {
        for field in fields {
            let new_field = field.get("sourceName").is_none_or(Value::is_null);
            let fresh = new_field
                || field.pointer("/barcode/dataMatrix/structureDirty") == Some(&json!(true));
            let code128_changed = new_field || field["data"]["code128StructureDirty"] == true;
            if let Some(segments) = field.pointer_mut("/data/code128Segments").and_then(Value::as_array_mut) {
                if code128_changed {
                    for (i, segment) in segments.iter_mut().enumerate() {
                        segment["sourceObjectIndex"] = json!(i);
                    }
                }
                field["data"]["code128StructureDirty"] = json!(false);
            }
            if let Some(name) = field.get("name").cloned() {
                field["sourceName"] = name;
            }
            if field.pointer("/barcode/dataMatrix").is_some_and(truthy) {
                field["barcode"]["dataMatrix"]["structureDirty"] = json!(false);
                if fresh {
                    if let Some(segments) =
                        field["barcode"]["dataMatrix"]["segments"].as_array_mut()
                    {
                        for (i, v) in segments.iter_mut().enumerate() {
                            v["sourceObjectIndex"] = json!(i);
                        }
                    }
                }
            }
        }
    }
    json!({"ok":true,"state":state})
}
fn apply_calculated(args: &Value) -> Value {
    let fields = list(&args["fields"]);
    let values = &args["values"];
    let lookup: std::collections::HashMap<_, _> = fields
        .iter()
        .enumerate()
        .map(|(i, f)| (s(f, "name").to_string(), i))
        .collect();
    let select = |source: &Value| -> Option<Vec<u16>> {
        if !truthy(&source["srcField"]) {
            return None;
        }
        let value = lookup
            .get(s(source, "srcField"))
            .and_then(|&i| values.get(i))
            .filter(|v| !v.is_null())?;
        Some(crate::clst::calculated_data::select_source(
            &crate::clst::calculated_data::to_units(value),
            source,
        ))
    };
    json!(fields.iter().enumerate().map(|(i,f)|{
        let code128 = f.pointer("/data/code128Segments").and_then(Value::as_array);
        let sources = code128.map(Vec::as_slice).unwrap_or_else(|| list(&f["barcode"]["dataMatrix"]["segments"]));
        let segments:Vec<_>=sources.iter().enumerate().filter_map(|(index,segment)|select(segment).map(|units|json!({"index":index,"units":units}))).collect();
        let default=if code128.is_none() && f.pointer("/data/dataType").map(js_number)==Some(5.){select(&f["data"])}else{None};
        json!({"setCalculated":values.get(i).is_some_and(|v|!v.is_null()),"segments":segments,"defaultUnits":default})
    }).collect::<Vec<_>>())
}
fn clst_policy(args: &Value) -> Value {
    let meta = &args["meta"];
    let options = &args["options"];
    let original = text(
        options
            .get("originalClStVersionInfo")
            .filter(|v| !v.is_null())
            .or_else(|| meta.get("clStVersionInfo")),
    );
    let old_path = meta
        .get("sourceFileName")
        .filter(|v| truthy(v))
        .map(js_string)
        .unwrap_or_default();
    let include = meta["clStIncludeFileMetadata"] == true
        || crate::clst::version_info::recognize_file_metadata_mode(
            &original,
            Some(&old_path.encode_utf16().collect::<Vec<_>>()),
        );
    let path = options
        .get("sourcePath")
        .filter(|v| !v.is_null())
        .cloned()
        .unwrap_or(json!(old_path));
    json!({"includeFileMetadata":include,"sourcePath":path})
}
fn restore_tabs(args: &Value) -> Value {
    let stored = &args["stored"];
    if !stored.is_object() || !stored["tabs"].is_array() {
        return json!({"ok":false});
    }
    let tabs:Vec<_>=list(&stored["tabs"]).iter().filter(|tab|tab["id"].is_string()&&tab["title"].is_string()&&truthy(&tab["templateState"])&&tab["templateState"]["editorSnapshot"].is_string()).map(|tab|json!({"id":tab["id"],"templateId":tab.get("templateId").filter(|v|v.is_string()).unwrap_or(&tab["id"]),"title":normalize_title(s(tab,"title"),s(args,"fallback")),"templateState":tab["templateState"],"isDirty":truthy(&tab["isDirty"]),"savedFingerprint":tab.get("savedFingerprint").filter(|v|v.is_string()).cloned().unwrap_or(Value::Null)})).collect();
    let active = if tabs.iter().any(|v| v["id"] == stored["activeTabId"]) {
        stored["activeTabId"].clone()
    } else {
        tabs.first().map(|v| v["id"].clone()).unwrap_or(Value::Null)
    };
    json!({"ok":true,"tabs":tabs,"activeId":active})
}
pub fn dispatch(method: &str, args: &Value) -> Result<Value, String> {
    Ok(match method {
        "snapshot" => json!(stringify_utf16(
            &editor_snapshot(&args["state"], &args["selectedNames"]),
            args["utf16Marker"].as_str()
        )),
        "fingerprint" => fingerprint(
            &args["state"],
            args.get("snapshotValue").unwrap_or(&args["snapshot"]),
            args["hasDocument"] == true,
            args["utf16Marker"].as_str(),
        )?,
        "history" => history_transition(args),
        "title" => json!(normalize_title(
            &text(args.get("value")),
            s(args, "fallback")
        )),
        "nextTitle" => {
            let base = s(args, "base");
            let used = list(&args["tabs"]);
            let mut title = base.to_string();
            let mut index = 2;
            while used.iter().any(|v| v["title"] == title) {
                title = format!("{base} {index}");
                index += 1;
            }
            json!(title)
        }
        "printerDetails" => printer_details(&args["meta"], &args["printModes"]),
        "metadata" => metadata(args),
        "closeIds" => json!(close_ids(
            s(args, "action"),
            &args["reference"],
            list(&args["tabs"])
        )),
        "nextActive" => next_active(list(&args["tabs"]), &args["activeId"], list(&args["ids"])),
        "closePlan" => close_plan(args),
        "requestClose" => request_close(args),
        "saveQueue" => save_queue(args),
        "nextSave" => next_save(args),
        "restoreTabs" => restore_tabs(args),
        "dirty" => json!(if args["savedFingerprint"].is_null() {
            args["fingerprint"] != "__empty_template__"
        } else {
            args["fingerprint"] != args["savedFingerprint"]
        }),
        "canCommit" => {
            json!(truthy(&args["prepared"]["line1"]) && truthy(&args["prepared"]["line2"]))
        }
        "patchOffsets" => json!(
            truthy(&args["state"]["dateOffsetsLoaded"])
                && truthy(&args["state"]["dateOffsetsDirty"])
        ),
        "commitSave" => commit_save(args),
        "applyCalculated" => apply_calculated(args),
        "clstPolicy" => clst_policy(args),
        "resolveClst" => {
            if args["debugInfo"]["clStVersionInfo"].is_null() {
                return Err("Cannot calculate ClStVersionInfo: selected Field CalculatedData is unavailable.".into());
            }
            json!({"value":args["debugInfo"]["clStVersionInfo"],"shouldPatch":true,"generated":true,"includeFileMetadata":args["policy"]["includeFileMetadata"],"sourcePath":args["policy"]["sourcePath"],"debugInfo":args["debugInfo"]})
        }
        "formatErrors" => {
            let v = &args["validation"];
            let mut sections = vec![];
            for (key, prefix) in [
                ("structuralErrors", ""),
                (
                    "invalidPrintableFieldNames",
                    "Fields outside the printable area:\n",
                ),
                (
                    "invalidHardwareFieldNames",
                    "Fields outside printer hardware limits:\n",
                ),
            ] {
                let entries = list(&v[key]);
                if !entries.is_empty() {
                    sections.push(format!(
                        "{prefix}{}",
                        entries
                            .iter()
                            .map(|v| format!("- {}", js_string(v)))
                            .collect::<Vec<_>>()
                            .join("\n")
                    ));
                }
            }
            json!(sections.join("\n\n"))
        }
        _ => return Err(format!("Unknown template session method: {method}")),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dirty_fingerprint_ignores_selection_and_retains_numeric_object_order() {
        let state = json!({"line1":"declaration","line2":"source"});
        let snapshot = json!({"fields":[],"selectedName":"A","selectedNames":["A"],"validation":{"structuralErrors":["x"]},"extension":{"12":1,"2":2,"z":3}});
        assert_eq!(
            fingerprint(&state, &snapshot, true, None).unwrap(),
            json!(
                r#"{"line1":"declaration","line2":"source","editorState":{"fields":[],"extension":{"2":2,"12":1,"z":3}}}"#
            )
        );
    }
    #[test]
    fn closing_active_tab_selects_right_neighbor_then_left() {
        let tabs = json!([{"id":"a"},{"id":"b"},{"id":"c"}]);
        assert_eq!(
            next_active(list(&tabs), &json!("b"), &[json!("b")]),
            json!("c")
        );
        assert_eq!(
            next_active(list(&tabs), &json!("b"), &[json!("b"), json!("c")]),
            json!("a")
        );
    }
    #[test]
    fn utf16_json_quotes_unpaired_units_and_preserves_valid_pairs() {
        let value = json!({"name":{"wire":[0xd800,0x41,0xd83d,0xde00,0xdfff,10]}});
        assert_eq!(
            stringify_utf16(&value, Some("wire")),
            "{\"name\":\"\\ud800A😀\\udfff\\n\"}"
        );
        assert_eq!(
            stringify_utf16(&json!({"wire":[65]}), None),
            "{\"wire\":[65]}"
        );
    }
}
