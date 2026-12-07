//! Creation and source-preserving text geometry of editor field models.
use serde_json::{json, Value};

fn number(value: &Value) -> f64 {
    match value {
        Value::Null => 0.0,
        Value::Bool(v) => {
            if *v {
                1.0
            } else {
                0.0
            }
        }
        Value::Number(v) => v.as_f64().unwrap_or(f64::NAN),
        Value::String(s) => {
            let s = s.trim();
            if s.is_empty() {
                0.0
            } else {
                s.parse().unwrap_or(f64::NAN)
            }
        }
        _ => f64::NAN,
    }
}
fn text(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        _ => value.to_string(),
    }
}
fn truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(v) => *v,
        Value::Number(v) => v.as_f64().is_some_and(|n| n != 0.0),
        Value::String(v) => !v.is_empty(),
        _ => true,
    }
}
fn present(value: &Value, key: &str, fallback: Value) -> Value {
    value
        .get(key)
        .filter(|v| !v.is_null())
        .cloned()
        .unwrap_or(fallback)
}
pub fn normalize_pitch(value: &Value) -> Option<f64> {
    if value.is_null() || value == "" {
        return None;
    }
    let n = (number(value) + 0.5).floor();
    if n.is_finite() && n > 0.0 {
        Some(n)
    } else {
        None
    }
}
pub fn text_height(pitch: &Value, fallback: &Value) -> f64 {
    let pitch = normalize_pitch(pitch)
        .or_else(|| normalize_pitch(fallback))
        .unwrap_or(10.0);
    if pitch == 3.0 {
        133.0
    } else if pitch == 8.0 {
        325.0
    } else if pitch == 10.0 {
        392.0
    } else {
        ((pitch * 0.4 * 100.0) + 0.5).floor().max(1.0)
    }
}
pub fn text_width(value: &Value, pitch: &Value, x_mag: &Value) -> f64 {
    let pitch = normalize_pitch(pitch).unwrap_or(10.0);
    let input_mag = number(x_mag);
    let x_mag = if input_mag.is_finite() && input_mag > 0.0 {
        input_mag
    } else {
        100.0
    };
    let text = text(value);
    let count = text.chars().count();
    if count == 0 {
        return 1200.0;
    }
    let tilde = text.chars().filter(|&c| c == '~').count();
    (((count as f64 * pitch * 19.167 + tilde as f64 * 16.0 * (pitch / 10.0)) * (x_mag / 100.0))
        + 0.5)
        .floor()
        .max(1.0)
}
pub fn inferred_pitch(field: &Value) -> Option<f64> {
    let height = number(&field["geom"]["h"]);
    if !height.is_finite() || height <= 0.0 {
        return None;
    }
    let pitch = ((height / 100.0) / 0.4 + 0.5).floor();
    if pitch > 0.0 {
        Some(pitch)
    } else {
        None
    }
}
pub fn effective_pitch(field: &Value, fallback: &Value) -> Value {
    normalize_pitch(&field["text"]["pitch"])
        .or_else(|| normalize_pitch(&field["text"]["defaultPitch"]))
        .or_else(|| inferred_pitch(field))
        .map(|v| json!(v))
        .unwrap_or_else(|| fallback.clone())
}
pub fn base_field(config: &Value, native_fonts: bool) -> Value {
    let kind = if truthy(&config["fldType"]) {
        text(&config["fldType"])
    } else {
        "FixedText".into()
    };
    let pitch = normalize_pitch(&config["pitch"]).unwrap_or(10.0);
    let value = text(&config["value"]);
    let user = truthy(&config["userEntered"]);
    let fixed = kind == "FixedText";
    let date = kind == "DateText" || kind == "OffsetDateText";
    let default_type = match kind.as_str() {
        "TimeText" => 1,
        "DateText" => 2,
        "OffsetDateText" => 3,
        "CounterText" => 4,
        "Barcode" => 5,
        _ => 0,
    };
    let geom = if truthy(&config["geom"]) {
        config["geom"].clone()
    } else {
        json!({"x":200,"y":200,
        "w":text_width(&json!(value),&json!(pitch),&config["xMag"]),"h":text_height(&json!(pitch),&json!(10))})
    };
    let mut result = json!({"sourceName":null,"name":if truthy(&config["name"]) {config["name"].clone()} else {json!("Field")},
        "fldType":kind,"printed":config["printed"]!=false,"geom":geom,"ln":config["ln"],"orientation":0,"calcData":value,
        "data": {"dataType":present(config,"dataType",json!(default_type)),"defaultValue":value,"maxChars":config["maxChars"],
            "fixedLen":present(config,"fixedLen",json!(user&&!config["maxChars"].is_null())),
            "staticAttr":config.get("staticAttr").cloned().unwrap_or(if fixed {Value::Null}else{json!("0")}),
            "parseAttr":config.get("parseAttr").cloned().unwrap_or(if date||kind=="TimeText" {json!("1")}else{Value::Null}),
            "referenceAttr":config.get("referenceAttr").cloned().unwrap_or(json!("")),"srcData":if truthy(&config["srcData"]) {config["srcData"].clone()}else{Value::Null},
            "hasVarText":user,"textEntryMode":if fixed {json!(if user {"user"}else{"fixed"})}else{Value::Null},
            "userEnterData":if user {value.as_str()}else{""},"mask":"","offsetRef":if truthy(&config["offsetRef"]) {config["offsetRef"].clone()}else{Value::Null},
            "dateLocale":present(config,"dateLocale",if date {json!("en")}else{Value::Null}),
            "counter":{"noOfChars":null,"significance":0,"startVal":null,"endVal":null,"stepSize":null,"clrStCntType":""}},
        "text":{"pitch":pitch,"xMag":config["xMag"]},"barcode":if truthy(&config["barcode"]) {config["barcode"].clone()}else{Value::Null},"_konva":null});
    if native_fonts && kind != "Barcode" {
        result["_nativeTextGeometryDirty"] = json!(true);
    }
    result
}
pub fn dispatch(method: &str, args: &Value) -> Result<Value, String> {
    match method {
        "normalizePitch" => Ok(json!(normalize_pitch(&args["value"]))),
        "textHeight" => Ok(json!(text_height(&args["pitch"], &args["fallback"]))),
        "textWidth" => Ok(json!(text_width(
            &args["value"],
            &args["pitch"],
            &args["xMag"]
        ))),
        "inferPitch" => Ok(json!(inferred_pitch(&args["field"]))),
        "effectivePitch" => Ok(effective_pitch(&args["field"], &args["fallback"])),
        "baseField" => Ok(base_field(&args["config"], args["nativeFonts"] == true)),
        _ => Err(format!("Unknown editor method: {method}")),
    }
}
