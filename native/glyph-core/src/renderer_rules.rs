//! Renderer models and editor decisions. The host owns DOM/Konva references.
mod selection;
mod source;
mod template;
mod canvas;

use crate::{ciff::counter::number_string, clst::calculated_data};
use serde_json::{json, Value};
type Result<T> = std::result::Result<T, String>;

fn list(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn string(value: &Value) -> String {
    if let Some(number) = value.get("__glyphRendererNumber").and_then(Value::as_str) {
        return if number == "-0" {
            "0".into()
        } else {
            number.into()
        };
    }
    if value.is_number() {
        return number_string(value.as_f64().unwrap_or(f64::NAN));
    }
    String::from_utf16_lossy(&calculated_data::to_units(value))
}
fn nullable_string(value: &Value) -> String {
    if value.is_null() {
        String::new()
    } else {
        string(value)
    }
}
fn trimmed(value: &Value) -> String {
    nullable_string(value)
        .trim_matches(crate::js_whitespace)
        .into()
}
fn number(value: Option<&Value>) -> f64 {
    let Some(value) = value else {
        return f64::NAN;
    };
    if let Some(number) = value.get("__glyphRendererNumber").and_then(Value::as_str) {
        return number.parse().unwrap_or(f64::NAN);
    }
    match value {
        Value::Null => 0.0,
        Value::Bool(value) => {
            if *value {
                1.0
            } else {
                0.0
            }
        }
        Value::Number(value) => value.as_f64().unwrap_or(f64::NAN),
        _ => {
            let text = string(value);
            let text = text.trim_matches(crate::js_whitespace);
            if text.is_empty() {
                return 0.0;
            }
            if text == "Infinity" || text == "+Infinity" {
                return f64::INFINITY;
            }
            if text == "-Infinity" {
                return f64::NEG_INFINITY;
            }
            for (prefix, radix) in [("0x", 16), ("0b", 2), ("0o", 8)] {
                if text.to_ascii_lowercase().starts_with(prefix) {
                    return u128::from_str_radix(&text[2..], radix)
                        .map(|value| value as f64)
                        .unwrap_or(f64::NAN);
                }
            }
            if !text
                .bytes()
                .all(|byte| byte.is_ascii_digit() || b".+-eE".contains(&byte))
            {
                return f64::NAN;
            }
            text.parse().unwrap_or(f64::NAN)
        }
    }
}
fn n(value: &Value) -> f64 {
    number(Some(value))
}
fn is_number(value: &Value) -> bool {
    value.is_number() || value.get("__glyphRendererNumber").is_some()
}
fn strict_equal(left: &Value, right: &Value) -> bool {
    if is_number(left) && is_number(right) {
        n(left) == n(right)
    } else {
        left == right
    }
}
fn numeric(value: f64) -> Value {
    if !value.is_finite() {
        json!({"__glyphRendererNumber":number_string(value)})
    } else if value == 0.0 && value.is_sign_negative() {
        json!({"__glyphRendererNumber":"-0"})
    } else {
        json!(value)
    }
}
fn truthy(value: &Value) -> bool {
    if value.get("__glyphRendererNumber").is_some() {
        let value = n(value);
        return value != 0.0 && !value.is_nan();
    }
    crate::ciff::lossless::truthy(value)
}
fn integer(value: &Value, fallback: Value) -> Value {
    if value.is_null() {
        return fallback;
    }
    let text = string(value);
    let text = text.trim_matches(crate::js_whitespace);
    let digits = text
        .strip_prefix('+')
        .or_else(|| text.strip_prefix('-'))
        .unwrap_or(text);
    let count = digits.bytes().take_while(u8::is_ascii_digit).count();
    if count == 0 {
        return fallback;
    }
    let sign = if text.starts_with('-') { -1.0 } else { 1.0 };
    let value = digits[..count].parse::<f64>().unwrap_or(f64::NAN) * sign;
    if value.is_finite() {
        numeric(value)
    } else {
        fallback
    }
}
fn orientation(value: &Value) -> f64 {
    let value = n(&integer(value, json!(0)));
    if [0.0, 90.0, 180.0, 270.0].contains(&value) {
        value
    } else {
        0.0
    }
}
fn round(value: f64) -> f64 {
    if !value.is_finite() || value.fract() == 0.0 {
        return value;
    }
    let floor = value.floor();
    let rounded = if value - floor >= 0.5 {
        floor + 1.0
    } else {
        floor
    };
    if rounded == 0.0 {
        rounded.copysign(value)
    } else {
        rounded
    }
}
fn maximum(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == 0.0 && b == 0.0 {
        if a.is_sign_negative() && b.is_sign_negative() {
            -0.0
        } else {
            0.0
        }
    } else {
        a.max(b)
    }
}
fn minimum(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == 0.0 && b == 0.0 {
        if a.is_sign_negative() || b.is_sign_negative() {
            -0.0
        } else {
            0.0
        }
    } else {
        a.min(b)
    }
}
fn round_two(value: f64) -> f64 {
    if !value.is_finite() || value.abs() >= 1e21 {
        return value;
    }
    if value.abs() < 0.005 {
        return if value < 0.0 { -0.0 } else { 0.0 };
    }
    let bits = value.abs().to_bits();
    let exponent = ((bits >> 52) & 0x7ff) as i32 - 1023 - 52;
    let numerator = (((bits & ((1u64 << 52) - 1)) | (1u64 << 52)) as u128) * 100;
    let rounded = if exponent >= 0 {
        numerator << exponent
    } else {
        let denominator = 1u128 << (-exponent);
        (numerator + denominator / 2) / denominator
    };
    value.signum() * rounded as f64 / 100.0
}
pub fn dispatch(method: &str, args: &Value) -> Result<Value> {
    if let Some(method) = method.strip_prefix("canvas.") {
        return canvas::dispatch(method, args);
    }
    if let Some(method) = method.strip_prefix("source.") {
        return source::dispatch(method, args);
    }
    if let Some(method) = method.strip_prefix("selection.") {
        return selection::dispatch(method, args);
    }
    if let Some(method) = method.strip_prefix("template.") {
        return template::dispatch(method, args);
    }
    Err(format!("Unknown renderer rule: {method}"))
}
