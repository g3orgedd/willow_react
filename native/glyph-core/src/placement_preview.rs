//! Detached placement drafts and pointer geometry. Browser objects, native-font
//! IO, DOM identity and generation cancellation remain in the host adapter.
use crate::{
    ciff::{counter, datamatrix, dm_geometry, lossless::truthy},
    clst::calculated_data,
    dm_editor, editor, editor_creation::DEFAULT_FIXED_TEXT, editor_dynamic, preview, template_snapshot,
};
use serde_json::{json, Map, Value};
type Result<T> = std::result::Result<T, String>;
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn text(v: &Value) -> String {
    if v.is_null() {
        String::new()
    } else {
        template_snapshot::string(v)
    }
}
fn units(v: &Value) -> Vec<u16> {
    calculated_data::to_units(v)
}
fn string_value(value: Vec<u16>) -> Value {
    String::from_utf16(&value)
        .map(Value::String)
        .unwrap_or_else(|_| json!({"units":value}))
}
fn n(v: &Value) -> f64 {
    match v {
        Value::Null => 0.,
        Value::Bool(v) => {
            if *v {
                1.
            } else {
                0.
            }
        }
        Value::Number(v) => v.as_f64().unwrap_or(f64::NAN),
        Value::String(v) => {
            let v = v.trim_matches(crate::js_whitespace);
            if v.is_empty() {
                0.
            } else {
                v.parse().unwrap_or(f64::NAN)
            }
        }
        Value::Object(v) if v.contains_key("$placementNumber") => n(&v["$placementNumber"]),
        _ => f64::NAN,
    }
}
fn property(v: &Value, k: &str) -> f64 {
    v.get(k).map(n).unwrap_or(f64::NAN)
}
fn round(v: f64) -> f64 {
    if v == 0. || !v.is_finite() {
        v
    } else if v >= -0.5 && v < 0. {
        -0.
    } else {
        (v + 0.5).floor()
    }
}
fn num(v: f64) -> Value {
    if v.is_finite() && !(v == 0. && v.is_sign_negative()) {
        json!(v)
    } else {
        json!({"$placementNumber":if v.is_nan(){"NaN"}else if v==0.{"-0"}else if v.is_sign_positive(){"Infinity"}else{"-Infinity"}})
    }
}
fn min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == 0. && b == 0. {
        if a.is_sign_negative() || b.is_sign_negative() {
            -0.
        } else {
            0.
        }
    } else {
        a.min(b)
    }
}
fn max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == 0. && b == 0. {
        if a.is_sign_negative() && b.is_sign_negative() {
            -0.
        } else {
            0.
        }
    } else {
        a.max(b)
    }
}
fn point(x: f64, y: f64) -> Value {
    json!({"x":num(x),"y":num(y)})
}
fn helper_max(name: &str, value: &[u16], specs: &Value) -> Value {
    let spec = &specs[name];
    if !truthy(spec) {
        Value::Null
    } else if name == "SN" && [6, 13].contains(&value.len()) {
        json!(value.len())
    } else {
        spec.get("maxChars").cloned().unwrap_or(Value::Null)
    }
}
fn helper_value(args: &Value, name: &Value, fallback: &Value, force: bool) -> Result<Vec<u16>> {
    let name_text = text(name);
    let existing = list(&args["lookupEntries"])
        .iter()
        .find(|entry| entry[0] == *name)
        .map(|entry| &entry[1])
        .unwrap_or(&args["lookup"][&name_text]);
    let current = if truthy(existing) {
        calculated_data::stored_text(existing)
    } else {
        vec![]
    };
    let value = if force || current.is_empty() {
        units(fallback)
    } else {
        current
    };
    let party = list(&args["fields"]).iter().any(|field| {
        dm_editor::field_composition(
            field,
            field
                .pointer("/barcode/dataMatrix/symbolSize")
                .and_then(Value::as_str)
                .unwrap_or(""),
        )
        .starts_with("party")
            && list(&field["barcode"]["dataMatrix"]["segments"])
                .iter()
                .any(|segment| segment["srcField"] == *name)
    });
    let maximum = if existing.get("sourceName").is_some_and(|v| !v.is_null()) || party {
        existing["data"]
            .get("maxChars")
            .cloned()
            .unwrap_or(Value::Null)
    } else {
        helper_max(&name_text, &value, &args["specs"])
    };
    let mut data = existing
        .get("data")
        .filter(|v| v.is_object())
        .cloned()
        .unwrap_or(json!({}));
    for (key, v) in [
        ("dataType", json!(0)),
        ("defaultValue", json!({"units":value})),
        ("maxChars", maximum.clone()),
        ("fixedLen", json!(!maximum.is_null())),
        ("staticAttr", json!("0")),
        ("parseAttr", Value::Null),
        ("hasVarText", json!(true)),
        ("textEntryMode", json!("user")),
        ("userEnterData", json!({"units":value})),
        ("mask", json!("")),
    ] {
        data[key] = v;
    }
    if args["resolveCalculated"] == false {
        return Ok(value);
    }
    // Retain imported external/encrypted/multiple-data policy as well as the
    // ordinary padding rules. Placement models the same detached FixedText
    // helper as commit, resolved against an explicitly empty source lookup.
    let fields = [json!({
        "sourceName":existing.get("sourceName").unwrap_or(&Value::Null),
        "name":name,"fldType":"FixedText","calcData":{"units":value},"data":data,
    })];
    let mut resolver = calculated_data::Resolver::new(
        &fields,
        calculated_data::ResolveOptions {
            lookup: Some(Default::default()),
            ..Default::default()
        },
    );
    Ok(resolver.resolve(0)?.unwrap_or(value))
}
fn base(config: &Value) -> Value {
    editor::base_field(config, false)
}
fn dm_draft(args: &Value) -> Result<Value> {
    let symbol = dm_editor::normalize_symbol(&text(&args["options"]["symbolSize"]), "22X22");
    let recipe = &args["compositions"][dm_editor::composition(&symbol)];
    if recipe.is_null() {
        return Err("DataMatrix placement composition is unavailable.".into());
    }
    let mut values: Map<String, Value> = recipe["fixedFields"]
        .as_object()
        .cloned()
        .unwrap_or_default();
    let sn = if args["options"]["snValue"] == "0000000000000" {
        "0000000000000"
    } else {
        "000000"
    };
    for (name, fallback, force) in [
        ("GTIN", "00000000000000", false),
        ("SN", sn, true),
        ("KRIPTO", "0000", false),
        (
            "KRIPTO2",
            "00000000000000000000000000000000000000000000",
            false,
        ),
    ] {
        values.insert(
            name.into(),
            string_value(helper_value(args, &json!(name), &json!(fallback), force)?),
        );
    }
    let mut tokens_value = Vec::new();
    let segments: Vec<_> = list(&recipe["requiredSegments"])
        .iter()
        .enumerate()
        .map(|(index, name)| {
            let value = values
                .get(&text(name))
                .filter(|v| !v.is_null())
                .cloned()
                .unwrap_or(json!(""));
            let value_units: Vec<_> = units(&value)
                .into_iter()
                .take_while(|&unit| unit != 0)
                .collect();
            tokens_value.extend(datamatrix::tokenize_utf16(&value_units));
            json!({"index":index,"srcField":null,"dataType":0,"defaultValue":value})
        })
        .collect();
    let mut field = base(
        &json!({"name":"__placement_datamatrix__","fldType":"Barcode","geom":{"x":0,"y":0,"w":1200,"h":1200},"ln":1}),
    );
    field["barcode"] = json!({"clsid":"{7A4AA4CF-F5CD-11D4-8DAE-0050DAFE8A9F}","quietMargin":0,"bcH":null,"dataMatrix":{"moduleSize":0.5,"symbolSize":symbol,"segments":segments,"structureDirty":true}});
    let tokens = serde_json::to_value(tokens_value).map_err(|e| e.to_string())?;
    let size = dm_geometry::dispatch("size", &json!({"field":field,"tokens":tokens}))?;
    if !size.is_null() {
        field["barcode"]["dataMatrix"]["moduleSize"] = size["moduleSize"].clone();
        field["geom"]["w"] = num(round(n(&size["w"]) * 100.));
        field["geom"]["h"] = num(round(n(&size["h"]) * 100.));
    }
    let bch = dm_geometry::dispatch("bch", &json!({"field":field,"tokens":tokens}))?;
    if !bch.is_null() {
        field["barcode"]["bcH"] = bch;
    }
    Ok(field)
}
fn drafts(args: &Value) -> Result<Value> {
    let request = &args["request"];
    if request["kind"] == "textPresets" {
        let mut fields = vec![];
        for entry in list(&request["resolved"]) {
            let preset = &entry["preset"];
            if !truthy(preset) || list(&args["existingNames"]).contains(&preset["name"]) {
                continue;
            }
            let raw = entry
                .get("value")
                .filter(|v| !v.is_null())
                .cloned()
                .unwrap_or(json!(""));
            let value = units(&raw);
            let readable = String::from_utf16_lossy(&value);
            let max_chars = helper_max(&text(&preset["name"]), &value, &args["specs"]);
            let max_chars = if max_chars.is_null() {
                preset["maxChars"].clone()
            } else {
                max_chars
            };
            let mut field = base(
                &json!({"name":preset["name"],"fldType":"FixedText","value":readable,"printed":preset["printed"],"maxChars":max_chars,"pitch":10,"userEntered":preset["mode"]=="user","staticAttr":if preset["mode"]=="user"{json!("0")}else{Value::Null},"geom":{"x":0,"y":round(fields.len() as f64*5.*100.),"w":editor::text_width(&json!(readable),&json!(10),&json!(100)),"h":editor::text_height(&json!(10),&json!(10))}}),
            );
            let value = string_value(value);
            field["calcData"] = value.clone();
            field["data"]["defaultValue"] = value.clone();
            if preset["mode"] == "user" {
                field["data"]["userEnterData"] = value;
            }
            fields.push(field);
        }
        return Ok(json!(fields));
    }
    if request["kind"] != "field" {
        return Ok(json!([]));
    }
    let kind = request["fldType"].as_str().unwrap_or("");
    let barcode_type = request["options"]["barcodeType"].as_str();
    if kind == "StaticGraphic" || kind == "ComplexText" || (kind == "Barcode" && matches!(barcode_type, Some("Code128" | "QR"))) {
        let mut field = crate::editor_creation::dispatch("create", &json!({
            "fldType":kind,"options":request["options"],"existingNames":[],"nativeFonts":false
        }))?["field"].clone();
        field["name"] = json!(match kind {
            "ComplexText" => "__placement_block__", "Barcode" if barcode_type == Some("QR") => "__placement_qr__",
            "Barcode" => "__placement_code128__", _ => "__placement_image__"
        });
        field["geom"]["x"] = json!(0);
        field["geom"]["y"] = json!(0);
        return Ok(json!([field]));
    }
    if kind == "Barcode" {
        let mut dm_args = args.clone();
        dm_args["options"] = request["options"].clone();
        return Ok(json!([dm_draft(&dm_args)?]));
    }
    if ![
        "FixedText",
        "DateText",
        "OffsetDateText",
        "TimeText",
        "CounterText",
    ]
    .contains(&kind)
    {
        return Ok(json!([]));
    }
    let mut field = base(
        &json!({"name":"__placement_text__","fldType":kind,"geom":{"x":0,"y":0,"w":1200,"h":400}}),
    );
    match kind {
        "FixedText" => {
            let value = json!(DEFAULT_FIXED_TEXT);
            field["geom"]["w"] = json!(editor::text_width(&value, &field["text"]["pitch"], &field["text"]["xMag"]));
            field["calcData"] = value.clone();
            field["data"]["defaultValue"] = value;
        }
        "DateText" | "OffsetDateText" | "TimeText" => {
            let time = kind == "TimeText";
            let value = editor_dynamic::dispatch(
                "build",
                &json!({"time":time,"value":if time{"HH:mm"}else{"dd/MM/yy"},"separator":if time{":"}else{"."}}),
            )?;
            field["data"]["defaultValue"] = string_value(units(&value));
            if !time {
                field["data"]["offsetRef"] = Value::Null;
            }
        }
        "CounterText" => {
            field["data"]["counter"] = json!({"noOfChars":4,"significance":0,"startVal":"1","endVal":"9999","stepSize":1,"clrStCntType":""});
            field =
                counter::dispatch("normalize", &json!({"field":field,"preserveCurrent":false}))?;
        }
        _ => {}
    }
    Ok(json!([field]))
}
fn native_offset(item: &Value, scale: f64) -> Result<Value> {
    let entry = &item["nativeEntry"];
    if !truthy(entry) || item["field"]["block"].is_object() || item["field"]["fldType"] == "ComplexText" {
        return Ok(point(0., 0.));
    }
    let field = &item["field"];
    let quarter = field["orientation"] == 90 || field["orientation"] == 270;
    let width = n(&entry["width"]) * 100.
        / n(&entry["request"][if quarter { "yRes" } else { "xRes" }])
        * scale;
    let height = n(&entry["height"]) * 100.
        / n(&entry["request"][if quarter { "xRes" } else { "yRes" }])
        * scale;
    preview::dispatch(
        "offset",
        &json!({"geom":field["geom"],"orientation":field["orientation"],"request":entry["request"],"width":num(width),"height":num(height),"scale":scale}),
    )
}
fn axis(bounds_start: f64, bounds_size: f64, origin: f64, area_start: f64, area_size: f64) -> f64 {
    let minimum = max(area_start - bounds_start, area_start - origin);
    let maximum = area_start + area_size - (bounds_start + bounds_size);
    if bounds_size > area_size || minimum > maximum {
        round(minimum)
    } else {
        round(max(minimum, min(maximum, 0.)))
    }
}
fn positions(args: &Value) -> Result<Value> {
    let items = list(&args["items"]);
    let stack = args["stack"] == true;
    let stack_height = round((4. + (items.len().saturating_sub(1) as f64) * 5.) * 100.);
    let py = property(&args["position"], "y");
    let stack_y = if stack {
        max(0., min(n(&args["height"]) - stack_height, py))
    } else {
        py
    };
    let scale = n(&args["scale"]);
    let area = &args["area"];
    let mut result = vec![];
    for (index, item) in items.iter().enumerate() {
        let mut x = property(&args["position"], "x");
        let mut y = stack_y
            + if stack {
                round(index as f64 * 5. * 100.)
            } else {
                0.
            };
        if args["snap"] == true {
            let step = max(1., round(n(&args["snapMm"]) * 100.));
            x = round(x / step) * step;
            y = round(y / step) * step;
        }
        let mut local = item.clone();
        local["field"]["geom"]["x"] = num(x);
        local["field"]["geom"]["y"] = num(y);
        if truthy(&item["field"]["printed"]) && n(&area["w"]) > 0. && n(&area["h"]) > 0. {
            let offset = native_offset(&local, scale)?;
            let bounds = &item["bounds"];
            let bx = x + round((n(&bounds["x"]) + n(&offset["x"])) / scale * 100.);
            let by = y + round((n(&bounds["y"]) + n(&offset["y"])) / scale * 100.);
            let width = max(1., round(n(&bounds["width"]) / scale * 100.));
            let height = max(1., round(n(&bounds["height"]) / scale * 100.));
            x = max(
                round(n(&area["x"])),
                round(x + axis(bx, width, x, n(&area["x"]), n(&area["w"]))),
            );
            y = max(
                round(n(&area["y"])),
                round(y + axis(by, height, y, n(&area["y"]), n(&area["h"]))),
            );
        }
        result.push(point(x, y));
    }
    Ok(json!(result))
}
fn pointer_decision(args: &Value) -> Value {
    if args["sameDocument"] != true || args["sameRequest"] != true {
        return json!({"action":"stop"});
    }
    if args["event"]["pointerType"] == "touch" {
        return json!({"action":"hide","updatePointer":true,"pointer":null});
    }
    let event = truthy(&args["event"]);
    let pointer = if event {
        json!({"clientX":args["event"]["clientX"],"clientY":args["event"]["clientY"]})
    } else {
        args["pointer"].clone()
    };
    let same = |a: &Value, b: &Value| {
        a == b && a.get("$placementNumber").and_then(Value::as_str) != Some("NaN")
    };
    let hidden = !truthy(&pointer)
        || n(&args["count"]) == 0.
        || !same(&args["artworkZoom"], &args["zoom"])
        || !same(&args["artworkDpr"], &args["dpr"])
        || truthy(&args["panning"])
        || truthy(&args["space"])
        || truthy(&args["mobilePan"]);
    json!({"action":if hidden{"hide"}else{"layout"},"updatePointer":event,"pointer":pointer})
}
fn pointer_frame(args: &Value) -> Result<Value> {
    let x = n(&args["pointer"]["clientX"]) - n(&args["rect"]["left"]);
    let y = n(&args["pointer"]["clientY"]) - n(&args["rect"]["top"]);
    let lx = x - n(&args["stage"]["x"]);
    let ly = y - n(&args["stage"]["y"]);
    let scale = n(&args["scale"]);
    if x < 0.
        || y < 0.
        || x > n(&args["rect"]["width"])
        || y > n(&args["rect"]["height"])
        || lx < 0.
        || ly < 0.
        || lx > n(&args["width"]) / 100. * scale
        || ly > n(&args["height"]) / 100. * scale
    {
        return Ok(json!({"visible":false}));
    }
    let mut input = args.clone();
    input["position"] = point(round(lx / scale * 100.), round(ly / scale * 100.));
    let coords = positions(&input)?;
    let mut transforms = vec![];
    for (item, position) in list(&args["items"]).iter().zip(list(&coords)) {
        let mut local = item.clone();
        local["field"]["geom"]["x"] = position["x"].clone();
        local["field"]["geom"]["y"] = position["y"].clone();
        let offset = native_offset(&local, scale)?;
        let ox = item
            .get("canvasOrigin")
            .filter(|v| truthy(v))
            .map(|v| n(&v["x"]))
            .unwrap_or(0.);
        let oy = item
            .get("canvasOrigin")
            .filter(|v| truthy(v))
            .map(|v| n(&v["y"]))
            .unwrap_or(0.);
        transforms.push(transform(
            n(&args["stage"]["x"]) + n(&position["x"]) / 100. * scale + ox + n(&offset["x"]) - x,
            n(&args["stage"]["y"]) + n(&position["y"]) / 100. * scale + oy + n(&offset["y"]) - y,
        ));
    }
    Ok(
        json!({"visible":true,"positions":coords,"transform":transform(x,y),"transforms":transforms}),
    )
}
fn transform(x: f64, y: f64) -> String {
    format!(
        "translate3d({}px, {}px, 0)",
        counter::number_string(x),
        counter::number_string(y)
    )
}
pub fn dispatch(method: &str, args: &Value) -> Result<Value> {
    Ok(match method {
        "clearFlags" => json!([
            "_nativeTextGeometryDirty",
            "_nativeTextFontDirty",
            "_nativeDynamicTextLayoutSignature"
        ]),
        "helperValue" => {
            json!({"units":helper_value(args,&args["name"],args.get("fallback").unwrap_or(&json!("undefined")),truthy(&args["force"]))?})
        }
        "dmDraft" => dm_draft(args)?,
        "drafts" => drafts(args)?,
        "nativeOffset" => native_offset(&args["item"], n(&args["scale"]))?,
        "positions" => positions(args)?,
        "pointerDecision" => pointer_decision(args),
        "pointerFrame" => pointer_frame(args)?,
        "nativeRequestValid" => json!(["xRes", "yRes"].iter().all(|key| args["request"][key]
            .as_f64()
            .is_some_and(|v| v.is_finite() && v > 0.))),
        "nativeResultValid" => json!(["width", "height"].iter().all(|key| args["result"][key]
            .as_f64()
            .is_some_and(|v| v.is_finite() && v > 0.))),
        "nativeMetrics" => {
            let e = &args["entry"];
            let scale = n(&args["scale"]);
            let w = n(&e["width"]) * 100. / n(&e["request"]["xRes"]) * scale;
            let h = n(&e["height"]) * 100. / n(&e["request"]["yRes"]) * scale;
            let vector = args["vector"] == true;
            let geom = if args["field"]["block"].is_object() || args["field"]["fldType"] == "ComplexText" {
                json!({"w":args["field"]["geom"]["w"],"h":args["field"]["geom"]["h"]})
            } else {
                json!({"w":num(max(1.,round(n(&e["width"])*10000./n(&e["request"]["xRes"])))),"h":num(max(1.,round(n(&e["height"])*10000./n(&e["request"]["yRes"]))))})
            };
            json!({"geom":geom,"width":num(w),"height":num(h),"scaleX":num(if vector{w/n(&e["width"])}else{1.}),"scaleY":num(if vector{h/n(&e["height"])}else{1.}),"style":{"native":true,"vector":vector,"fontFamily":e["request"]["face"],"measuredTextBounds":{"x":0,"y":0,"width":num(if vector{n(&e["width"])}else{w}),"height":num(if vector{n(&e["height"])}else{h})},"fontSize":num(if vector{n(&e["height"])}else{h}),"scaleX":num(if vector{w/n(&e["width"])}else{1.}),"scaleY":num(if vector{h/n(&e["height"])}else{1.})}})
        }
        "rasterBounds" => {
            let b = &args["bounds"];
            let ink = &args["ink"];
            let left = (min(n(&b["x"]), n(&ink["x"])) - 2.).floor();
            let top = (min(n(&b["y"]), n(&ink["y"])) - 2.).floor();
            let right =
                (max(n(&b["x"]) + n(&b["width"]), n(&ink["x"]) + n(&ink["width"])) + 2.).ceil();
            let bottom = (max(
                n(&b["y"]) + n(&b["height"]),
                n(&ink["y"]) + n(&ink["height"]),
            ) + 2.)
                .ceil();
            let dpr = n(&args["dpr"]);
            json!({"x":num(left),"y":num(top),"width":num(max(1.,right-left)),"height":num(max(1.,bottom-top)),"pixelRatio":num(max(1.,if dpr==0.||dpr.is_nan(){1.}else{dpr}))})
        }
        "key" => {
            let fields: Vec<_> = list(&args["fields"])
                .iter()
                .enumerate()
                .map(|(i, f)| {
                    let mut key = json!([
                        f["fldType"],
                        f["geom"],
                        f["text"],
                        f["data"],
                        f["barcode"],
                        args["values"][i],
                        args["keys"][i]
                    ]);
                    if f["block"].is_object() { key.as_array_mut().unwrap().push(f["block"].clone()); }
                    key
                })
                .collect();
            json!(template_snapshot::stringify_utf16(
                &json!([args["zoom"], args["dpr"], fields]),
                Some("units")
            ))
        }
        "cachePlan" => {
            let mut keys = list(&args["existingKeys"]).to_vec();
            let mut add = vec![];
            for (index, entry) in list(&args["entries"]).iter().enumerate() {
                if entry["native"] == true
                    && entry["key"] == entry["currentKey"]
                    && !keys.contains(&entry["key"])
                {
                    keys.push(entry["key"].clone());
                    add.push(index);
                }
            }
            let mut remove = vec![];
            let limit = n(&args["limit"]);
            while !keys.is_empty() && keys.len() as f64 > limit {
                remove.push(keys.remove(0));
            }
            json!({"add":add,"remove":remove})
        }
        _ => return Err(format!("Unknown placement-preview method: {method}")),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn imported_helper_preserves_native_padding_and_raw_utf16_units() {
        let args = json!({"lookupEntries":[["GTIN",{"sourceName":"imported","name":"GTIN","fldType":"FixedText","data":{"userEnterData":"A","textEntryMode":"user","maxChars":4,"padChar":"😀","padMode":"Right"}}]],"fields":[],"specs":{"GTIN":{"maxChars":14}}});
        assert_eq!(
            helper_value(&args, &json!("GTIN"), &json!("fallback"), false).unwrap(),
            vec![0xd83d, 0xd83d, 0xd83d, 65]
        );
    }
    #[test]
    fn native_rounding_retains_negative_zero_and_oversized_left_anchor() {
        assert!(round(-0.1).is_sign_negative());
        assert!(round(-0.).is_sign_negative());
        assert_eq!(axis(12., 130., 10., 0., 100.), -10.);
    }
    #[test]
    fn commit_cache_preserves_first_entry_and_evicts_in_insertion_order() {
        let result=dispatch("cachePlan",&json!({"existingKeys":["old1","old2"],"limit":2,"entries":[{"native":true,"key":"new","currentKey":"new"},{"native":true,"key":"new","currentKey":"new"},{"native":true,"key":"stale","currentKey":"different"}]})).unwrap();
        assert_eq!(result, json!({"add":[0],"remove":["old1"]}));
    }
}
