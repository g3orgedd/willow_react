//! Interactive creation recipes and placement plans. The host commits models
//! and calls view measurements; field defaults and ordering rules live here.
mod controls;
use crate::{
    ciff::{
        counter, dm_geometry,
        lossless::{js_number, truthy},
    },
    clst::calculated_data,
    dm_editor, editor, editor_dynamic,
};
use serde_json::{json, Value};
use std::collections::HashSet;
type Result<T> = std::result::Result<T, String>;
pub(crate) const DEFAULT_FIXED_TEXT: &str = "DefaultText";
fn text(value: &Value) -> String {
    if value.is_null() {
        String::new()
    } else {
        String::from_utf16_lossy(&calculated_data::to_units(value))
    }
}
fn present(value: &Value, key: &str, fallback: Value) -> Value {
    value
        .get(key)
        .filter(|v| !v.is_null())
        .cloned()
        .unwrap_or(fallback)
}
fn rounded(n: f64) -> f64 {
    (n + 0.5).floor()
}
fn items(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn template(config: &Value, time: bool) -> Result<String> {
    let format = if truthy(&config["format"]) {
        config["format"].clone()
    } else {
        json!(if time { "HH:mm" } else { "dd/MM/yy" })
    };
    let result = editor_dynamic::dispatch(
        "build",
        &json!({"time":time,"value":format,"separator":config["separator"]}),
    )?;
    let units: Vec<_> = items(&result["units"])
        .iter()
        .map(|v| v.as_u64().unwrap_or(0) as u16)
        .collect();
    Ok(String::from_utf16_lossy(&units))
}
fn factory(kind: &str, config: &Value, native: bool, offset: &Value) -> Result<Value> {
    let mut config = if config.is_object() {
        config.clone()
    } else {
        json!({})
    };
    match kind {
        "fixed" => {
            config["fldType"] = json!("FixedText");
            config["userEntered"] = json!(false);
        }
        "server" | "input" => {
            config["fldType"] = json!("FixedText");
            config["userEntered"] = json!(true);
            config["staticAttr"] = json!("0");
        }
        "date" | "offset" => {
            config["fldType"] = json!(if kind == "offset" {
                "OffsetDateText"
            } else {
                "DateText"
            });
            config["value"] = json!(template(&config, false)?);
            config["dateLocale"] = if truthy(&config["locale"]) {
                config["locale"].clone()
            } else {
                json!("en")
            };
            if kind == "offset" {
                config["offsetRef"] = offset.clone();
            }
        }
        "time" => {
            config["fldType"] = json!("TimeText");
            config["value"] = json!(template(&config, true)?);
        }
        _ => return Err(format!("Unknown field factory: {kind}")),
    }
    config["value"] = json!(text(&config["value"]));
    Ok(editor::base_field(&config, native))
}
fn preset_field(args: &Value) -> Result<Value> {
    let preset = &args["preset"];
    let value = &args["value"];
    let max = dm_editor::dispatch(
        "helperMax",
        &json!({"name":preset["name"],"value":value,"specs":args["specs"]}),
    )?;
    let max = if max.is_null() {
        preset["maxChars"].clone()
    } else {
        max
    };
    let x = present(&args["position"], "x", json!(200));
    let y = present(&args["position"], "y", json!(200));
    let offset = rounded(js_number(&args["stackIndex"]) * 5.0 * 100.0);
    let y = if y.is_string() {
        json!(format!("{}{}", text(&y), counter::number_string(offset)))
    } else {
        json!(js_number(&y) + offset)
    };
    let config = json!({"name":preset["name"],"value":value,"printed":preset["printed"],"maxChars":max,"pitch":10,
        "geom":{"x":x,"y":y,"w":editor::text_width(&json!(text(value)),&json!(10),&json!(100)),"h":editor::text_height(&json!(10),&json!(10))}});
    factory(
        if preset["mode"] == "user" {
            "server"
        } else {
            "fixed"
        },
        &config,
        args["nativeFonts"] == true,
        &Value::Null,
    )
}
fn batch(args: &Value) -> Value {
    let existing: HashSet<_> = items(&args["existingNames"]).iter().map(text).collect();
    let indices: Vec<_> = items(&args["resolved"])
        .iter()
        .enumerate()
        .filter(|(_, entry)| !existing.contains(&text(&entry["preset"]["name"])))
        .map(|(i, _)| i)
        .collect();
    let stack_height = rounded((4.0 + indices.len().saturating_sub(1) as f64 * 5.0) * 100.0);
    json!({"indices":indices,"position":{"x":args["position"]["x"],"y":0.0_f64.max((js_number(&args["height"])-stack_height).min(js_number(&args["position"]["y"])))}})
}
fn selected_presets(args: &Value) -> Value {
    let ids: HashSet<_> = items(&args["checkboxes"])
        .iter()
        .filter(|box_| truthy(&box_["checked"]) && !truthy(&box_["disabled"]))
        .map(|box_| text(&box_["id"]))
        .collect();
    json!(items(&args["presets"])
        .iter()
        .enumerate()
        .filter(|(_, preset)| ids.contains(&text(&preset["id"])))
        .map(|(i, _)| i)
        .collect::<Vec<_>>())
}
fn selection_ready(args: &Value) -> Value {
    let entries = items(&args["resolved"]);
    let existing: HashSet<_> = items(&args["existingNames"]).iter().map(text).collect();
    json!(
        !entries.is_empty()
            && !entries
                .iter()
                .any(|entry| truthy(&entry["preset"]["values"]) && !truthy(&entry["value"]))
            && entries
                .iter()
                .any(|entry| !existing.contains(&text(&entry["preset"]["name"])))
    )
}
fn placement(args: &Value) -> Value {
    if args["geom"].is_null() || args["position"].is_null() {
        return Value::Null;
    }
    let mut x = js_number(args["position"].get("x").unwrap_or(&json!("NaN")));
    let mut y = js_number(args["position"].get("y").unwrap_or(&json!("NaN")));
    if !x.is_finite() || !y.is_finite() {
        return Value::Null;
    }
    if args["snap"] == true {
        let step = rounded(js_number(&args["snapMm"]) * 100.0).max(1.0);
        x = rounded(x / step) * step;
        y = rounded(y / step) * step;
    }
    if args["hasField"] == true {
        return json!({"x":x,"y":y});
    }
    json!({"x":x.min((js_number(&args["width"])-js_number(&args["geom"]["w"])).max(0.0)).max(0.0),"y":y.min((js_number(&args["height"])-js_number(&args["geom"]["h"])).max(0.0)).max(0.0)})
}
fn next_name(existing: &Value) -> String {
    let names: HashSet<_> = items(existing)
        .iter()
        .map(|value| text(value.get("name").filter(|v| !v.is_null()).unwrap_or(value)))
        .collect();
    let mut index = 0;
    while names.contains(&format!("Field{index:02}")) {
        index += 1;
    }
    format!("Field{index:02}")
}
fn create(args: &Value) -> Result<Value> {
    let kind = args["fldType"].as_str().unwrap_or("");
    let options = &args["options"];
    let barcode = kind == "Barcode";
    let mut field = editor::base_field(
        &json!({"name":next_name(&args["existingNames"]),"fldType":args["fldType"],"geom":{"x":200,"y":200,"w":1200,"h":if barcode{1200}else{400}},"ln":if barcode{json!(1)}else{Value::Null}}),
        args["nativeFonts"] == true,
    );
    match kind {
        "ComplexText" => {
            let dimension = |key: &str| {
                let value = js_number(options.get(key).filter(|v| !v.is_null())
                    .unwrap_or(&options["block"][key]));
                if value.is_finite() && value > 0.0 { rounded(value).max(1.0) } else { 2000.0 }
            };
            let width = dimension("width");
            let height = dimension("height");
            let value = options.get("value").map(text).unwrap_or_else(|| "Block Field".into());
            field["calcData"] = json!(value);
            field["data"]["defaultValue"] = json!(value);
            field["data"]["staticAttr"] = Value::Null;
            field["geom"]["w"] = json!(width);
            field["geom"]["h"] = json!(height);
            field["ln"] = json!(1);
            field["block"] = json!({
                "clsid":"{9A1D9CED-4EA5-11D5-8DAE-0050DAFE8A9F}",
                "width":width,"height":height,"minFontSize":4,
                "justification":null,"hyphenation":null,"compatibility":0
            });
            for key in ["minFontSize", "justification", "hyphenation", "compatibility"] {
                if let Some(value) = options["block"].get(key) {
                    field["block"][key] = value.clone();
                }
            }
            if let Some(properties) = options["text"].as_object() {
                for (key, value) in properties { field["text"][key] = value.clone(); }
            }
            // A block's saved W/H describe its frame, never a single line's ink.
            field.as_object_mut().unwrap().remove("_nativeTextGeometryDirty");
        }
        "StaticGraphic" => {
            let source = text(&options["sourcePath"]);
            let dimension = |key: &str| {
                let value = js_number(&options[key]);
                if value.is_finite() && value > 0.0 { rounded(value).max(1.0) } else { 1000.0 }
            };
            let width = dimension("width");
            let height = dimension("height");
            field["calcData"] = json!(source);
            field["data"]["defaultValue"] = json!(source);
            field["data"]["staticAttr"] = Value::Null;
            field["data"]["maxChars"] = json!(source.encode_utf16().count());
            field["geom"]["w"] = json!(width);
            field["geom"]["h"] = json!(height);
            field["ln"] = json!(1);
            field["text"] = Value::Null;
            field["graphic"] = json!({
                "clsid":"{6AE09851-D80F-11D4-8DAE-0050DAFE8A9F}",
                "width":width,"height":height,"static":true,"embedded":false,
                "aspectRatio":1,"resizeFrame":0,"logoReferencePrinter":0
            });
            if let Some(properties) = options["graphic"].as_object() {
                for (key, value) in properties {
                    field["graphic"][key] = value.clone();
                }
            }
            if field["graphic"]["embedded"] == true { field["graphic"]["static"] = json!(false); }
        }
        "FixedText" => {
            let value = json!(DEFAULT_FIXED_TEXT);
            field["geom"]["w"] = json!(editor::text_width(&value, &field["text"]["pitch"], &field["text"]["xMag"]));
            field["calcData"] = value.clone();
            field["data"]["defaultValue"] = value;
        }
        "DateText" | "OffsetDateText" => {
            field["data"]["defaultValue"] = json!(template(&json!({}), false)?)
        }
        "TimeText" => field["data"]["defaultValue"] = json!(template(&json!({}), true)?),
        "CounterText" => {
            field["data"]["counter"] = json!({"noOfChars":4,"significance":0,"startVal":"1","endVal":"9999","stepSize":1,"clrStCntType":""});
            field =
                counter::dispatch("normalize", &json!({"field":field,"preserveCurrent":false}))?;
        }
        _ => {}
    }
    let mut composition = Value::Null;
    let mut helpers = Vec::new();
    if barcode && options["barcodeType"] == "QR" {
        let value = present(options, "value", json!("12345678"));
        let version = present(options, "version", json!(4));
        let module = present(options, "moduleSize", json!(25));
        let level = present(options, "errorLevel", json!(1));
        let mirror = present(options, "mirror", json!(0));
        let quiet = &options["quietMargin"];
        let integer_in = |value: &Value, min: f64, max: f64| value.as_f64()
            .is_some_and(|n| n.fract() == 0.0 && (min..=max).contains(&n));
        if !integer_in(&version, 0.0, 40.0) || !integer_in(&module, 1.0, 500.0)
            || !integer_in(&level, 0.0, 3.0) || !integer_in(&mirror, 0.0, 1.0)
            || !(quiet.is_null() || integer_in(quiet, 0.0, 1.0)) {
            return Err("Invalid QR settings".into());
        }
        let valid_value = value.as_str().is_some_and(|s| !s.is_empty() && s.encode_utf16().count() <= 7089
            && !s.chars().any(|ch| ch < ' ' && !matches!(ch, '\t' | '\r' | '\n') || matches!(ch, '\u{fffe}' | '\u{ffff}')));
        if !valid_value { return Err("Invalid QR value".into()); }
        let modules = 17.0 + 4.0 * js_number(&version)
            + if quiet.is_null() || js_number(quiet) != 0.0 { 8.0 } else { 0.0 };
        // The host encoder chooses the version for Auto and quantizes the size for the active device.
        // Standalone fixed-version recipes use the standard DataFlex 12 dots/mm.
        if js_number(&version) == 0.0 && options["width"].is_null() { return Err("Auto QR requires a measured symbol".into()); }
        let dots = rounded(js_number(&module) * 0.12).max(1.0);
        let side = present(options, "width", json!(rounded(modules * dots / 0.12)));
        if !integer_in(&side, 1.0, i32::MAX as f64) { return Err("Invalid QR dimensions".into()); }
        field["geom"]["w"] = side.clone();
        field["geom"]["h"] = side.clone();
        field["calcData"] = value.clone();
        field["data"]["defaultValue"] = value;
        field["data"]["dataType"] = json!(0);
        field["data"]["staticAttr"] = Value::Null;
        field["text"] = Value::Null;
        field["barcode"] = json!({
            "clsid":"{7A4AA4CF-F5CD-11D4-8DAE-0050DAFE8A9F}", "nativeType":18,
            "dataMatrix":null, "quietMargin":quiet, "bcH":side,
            "qr":{"moduleSize":module,"version":version,"errorLevel":level,"mirror":mirror}
        });
    } else if barcode && options["barcodeType"] == "Code128" {
        // Width is measured by the shared Code 128 encoder at the renderer boundary.
        let value = present(options, "value", json!("12345678"));
        let height = present(options, "bcH", json!(1000));
        field["geom"]["w"] = present(options, "width", json!(2475));
        field["geom"]["h"] = height.clone();
        field["calcData"] = value.clone();
        field["data"]["defaultValue"] = value;
        field["data"]["srcField"] = options["srcField"].clone();
        field["data"]["dataType"] = json!(if truthy(&options["srcField"]) {5} else {0});
        field["data"]["staticAttr"] = Value::Null;
        field["text"] = Value::Null;
        field["barcode"] = json!({
            "clsid":"{43C2458C-D5B0-11D4-800A-005004D10645}", "nativeType":1,
            "dataMatrix":null, "quietMargin":options["quietMargin"], "bcH":height,
            "code128":{"mag":present(options,"mag",json!(250)), "checkDigit":1, "manualEncoding":null,
                "bearerBars":null, "bearerBox":null, "hGauge":null, "bearerSize":null, "qmSize":null,
                "hr":{"displayed":null,"position":null,"printCheckDigit":null,"face":null,"family":null,"pitch":null}}
        });
    } else if barcode {
        let symbol = dm_editor::normalize_symbol(&text(&options["symbolSize"]), "22X22");
        let recipe = dm_editor::composition(&symbol);
        composition = json!(recipe);
        let sn = if options["snValue"] == "0000000000000" {
            "0000000000000"
        } else {
            "000000"
        };
        field["barcode"] = json!({"clsid":"{7A4AA4CF-F5CD-11D4-8DAE-0050DAFE8A9F}","quietMargin":0,"bcH":null,"dataMatrix":{"moduleSize":dm_geometry::normalize(options.get("moduleSize")),"symbolSize":symbol,"segments":[],"structureDirty":true}});
        helpers = vec![
            json!(["GTIN", "00000000000000", 14, {}]),
            json!(["SN",sn,sn.len(),{"forceValue":true}]),
            json!(["KRIPTO", "0000", 4, {}]),
        ];
        if recipe == "long" {
            helpers.push(json!(["KRIPTO2", "0".repeat(44), 44, {}]));
        }
    }
    Ok(
        json!({"field":field,"composition":composition,"helpers":helpers,"createOffset":kind=="OffsetDateText"}),
    )
}
fn round_two(value: f64) -> f64 {
    if !value.is_finite() || value.abs() >= 1e21 {
        return value;
    }
    if value.abs() < 0.005 {
        return 0.0;
    }
    let abs = value.abs();
    let bits = abs.to_bits();
    let exponent = ((bits >> 52) & 0x7ff) as i32 - 1023 - 52;
    let mantissa = ((bits & ((1u64 << 52) - 1)) | (1u64 << 52)) as u128;
    let numerator = mantissa * 100;
    let rounded = if exponent >= 0 {
        numerator << exponent
    } else {
        let denominator = 1u128 << (-exponent);
        (numerator + denominator / 2) / denominator
    };
    value.signum() * rounded as f64 / 100.0
}
fn audit(args: &Value) -> Value {
    let field = &args["field"];
    let geometry = &field["geom"];
    let dm = &field["barcode"]["dataMatrix"];
    json!({"field":{"name":field["name"],"type":field["fldType"],"printed":truthy(&field["printed"]),"geometryInternal":geometry,"geometryMillimeters":{"x":round_two(js_number(&geometry["x"])/100.0),"y":round_two(js_number(&geometry["y"])/100.0),"width":round_two(js_number(&geometry["w"])/100.0),"height":round_two(js_number(&geometry["h"])/100.0)},"orientation":field["orientation"],"dataMatrix":if truthy(dm){json!({"symbolSize":dm["symbolSize"],"moduleSize":dm["moduleSize"],"segmentSources":items(&dm["segments"]).iter().map(|s|s["srcField"].clone()).collect::<Vec<_>>()})}else{Value::Null}},"requestedPosition":args["position"],"totalFieldCount":args["count"]})
}
pub fn dispatch(method: &str, args: &Value) -> Result<Value> {
    if let Some(method) = method.strip_prefix("controls.") {
        return controls::dispatch(method, args);
    }
    match method {
        "factory" => factory(
            &text(&args["kind"]),
            &args["config"],
            args["nativeFonts"] == true,
            &args["offsetName"],
        ),
        "textPreset" => preset_field(args),
        "batch" => Ok(batch(args)),
        "selectedPresets" => Ok(selected_presets(args)),
        "selectionReady" => Ok(selection_ready(args)),
        "placement" => Ok(placement(args)),
        "create" => create(args),
        "audit" => Ok(audit(args)),
        "nextName" => Ok(json!(next_name(&args["names"]))),
        "preflight" => Ok(if args["hasDocument"] != true {
            json!({"documentRequired":true})
        } else if args["fldType"] == "Barcode" && !matches!(args["options"]["barcodeType"].as_str(), Some("QR" | "Code128")) {
            json!({"composition":dm_editor::composition(&dm_editor::normalize_symbol(&text(&args["options"]["symbolSize"]),"22X22"))})
        } else {
            json!({})
        }),
        "commitKind" => Ok(if args["hasPosition"] != true {
            Value::Null
        } else {
            match args["request"]["kind"].as_str() {
                Some("field") => json!("field"),
                Some("textPresets") => json!("textPresets"),
                _ => Value::Null,
            }
        }),
        "fontStyle" => Ok(json!(if truthy(&args["field"]["text"]["bold"]) {
            if truthy(&args["field"]["text"]["italic"]) {
                "bold italic"
            } else {
                "bold"
            }
        } else if truthy(&args["field"]["text"]["italic"]) {
            "italic"
        } else {
            "normal"
        })),
        "fontSizeSupport" => Ok(json!(
            truthy(&args["field"]["text"]) && args["field"]["fldType"] != "Barcode"
                && !matches!(args["field"]["fldType"].as_str(), Some("StaticGraphic" | "VariableGraphic" | "EmbeddedGraphic"))
        )),
        "multiPitch" => {
            let sizes: Vec<_> = items(&args["fields"])
                .iter()
                .filter_map(|field| {
                    editor::normalize_pitch(&editor::effective_pitch(field, &json!(10)))
                })
                .collect();
            Ok(
                json!({"value":sizes.first(),"mixed":sizes.iter().any(|size|Some(size)!=sizes.first())}),
            )
        }
        _ => Err(format!("Unknown field creation method: {method}")),
    }
}
