//! Counter editing/import normalization, preserving the old clamp/step rules.
use serde_json::{json, Value};

fn js_string(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        Value::Null => "null".into(),
        _ => value.to_string(),
    }
}
pub fn parse_number(value: Option<&Value>, fallback: Option<f64>) -> Option<f64> {
    let Some(value) = value.filter(|v| !v.is_null() && v.as_str() != Some("")) else {
        return fallback;
    };
    let text = js_string(value);
    let text = text.trim();
    let number = if text.is_empty() {
        Some(0.0)
    } else if text.starts_with("0x") || text.starts_with("0X") {
        u128::from_str_radix(&text[2..], 16).ok().map(|v| v as f64)
    } else if text.starts_with("0b") || text.starts_with("0B") {
        u128::from_str_radix(&text[2..], 2).ok().map(|v| v as f64)
    } else if text.starts_with("0o") || text.starts_with("0O") {
        u128::from_str_radix(&text[2..], 8).ok().map(|v| v as f64)
    } else {
        text.parse::<f64>().ok()
    };
    number
        .filter(|v| v.is_finite())
        .map(f64::trunc)
        .or(fallback)
}
fn digits(value: Option<&Value>, fallback: f64) -> Result<usize, String> {
    let digits = (parse_number(value, Some(fallback)).unwrap_or(fallback) + 0.5)
        .floor()
        .max(1.0);
    if digits > 1_000_000.0 {
        return Err("Counter digit count exceeds the supported allocation limit".into());
    }
    Ok(digits as usize)
}
pub fn number_string(value: f64) -> String {
    if value == 0.0 {
        return "0".into();
    }
    if value.is_infinite() {
        return if value.is_sign_positive() {
            "Infinity".into()
        } else {
            "-Infinity".into()
        };
    }
    if value.is_nan() {
        return "NaN".into();
    }
    if value.abs() >= 1e21 || value.abs() < 1e-6 {
        let scientific = format!("{value:e}");
        if let Some((mantissa, exp)) = scientific.split_once('e') {
            return format!(
                "{mantissa}e{}",
                if exp.starts_with('-') {
                    exp.to_string()
                } else {
                    format!("+{exp}")
                }
            );
        }
    }
    value.to_string()
}
pub fn maximum(chars: Option<&Value>) -> Result<f64, String> {
    let count = digits(chars, 1.0)?;
    Ok("9".repeat(count).parse::<f64>().unwrap_or(f64::INFINITY))
}
pub fn format_value(value: Option<&Value>, chars: Option<&Value>) -> Result<String, String> {
    let count = digits(chars, 1.0)?;
    let safe = parse_number(value, Some(0.0))
        .unwrap_or(0.0)
        .trunc()
        .max(0.0);
    let text = number_string(safe);
    Ok(format!(
        "{}{}",
        "0".repeat(count.saturating_sub(text.len())),
        text
    ))
}

pub fn normalize(field: &Value, preserve: bool) -> Result<Value, String> {
    if field["fldType"] != "CounterText" {
        return Ok(field.clone());
    }
    let mut field = field.clone();
    if !field["data"].is_object() {
        return Err("CounterText data is missing".into());
    }
    let mut counter = field["data"]
        .get("counter")
        .filter(|v| !v.is_null())
        .cloned()
        .unwrap_or_else(|| json!({}));
    if !counter.is_object() {
        return Err("CounterText counter must be an object".into());
    }
    let count = digits(counter.get("noOfChars"), 4.0)?;
    let maximum = maximum(Some(&json!(count)))?;
    let step = parse_number(counter.get("stepSize"), Some(1.0))
        .unwrap_or(1.0)
        .max(1.0);
    let current_source = field
        .get("calcData")
        .filter(|v| !v.is_null())
        .or_else(|| field["data"].get("defaultValue"));
    let start = parse_number(counter.get("startVal"), None)
        .or_else(|| parse_number(current_source, Some(1.0)))
        .unwrap_or(1.0)
        .max(0.0)
        .min(maximum);
    let mut end = parse_number(counter.get("endVal"), Some(maximum))
        .unwrap_or(maximum)
        .max(start)
        .min(maximum);
    end = (start + ((end - start) / step).floor() * step)
        .max(start)
        .min(maximum);
    let mut current = if preserve {
        parse_number(current_source, Some(start)).unwrap_or(start)
    } else {
        start
    };
    current = current.max(start).min(end);
    current = (start + ((current - start) / step).floor() * step)
        .max(start)
        .min(end);
    counter["noOfChars"] = json!(count);
    counter["significance"] =
        json!(parse_number(counter.get("significance"), Some(0.0)).unwrap_or(0.0));
    counter["startVal"] = json!(number_string(start));
    counter["endVal"] = json!(number_string(end));
    counter["stepSize"] = json!(step);
    if counter.get("clrStCntType").is_none_or(Value::is_null) {
        counter["clrStCntType"] = json!("");
    }
    field["data"]["counter"] = counter;
    field["data"]["dataType"] = json!(4);
    let value = format_value(Some(&json!(current)), Some(&json!(count)))?;
    field["data"]["defaultValue"] = json!(value);
    field["calcData"] = json!(value);
    Ok(field)
}

pub fn dispatch(method: &str, args: &Value) -> Result<Value, String> {
    match method {
        "normalize" => normalize(&args["field"], args["preserveCurrent"] != false),
        "maximum" => Ok(json!(maximum(args.get("noOfChars"))?)),
        "format" => Ok(json!(format_value(
            args.get("value"),
            args.get("noOfChars")
        )?)),
        "parse" => Ok(json!(parse_number(
            args.get("value"),
            args.get("fallback").and_then(Value::as_f64)
        ))),
        _ => Err(format!("Unknown counter method: {method}")),
    }
}
