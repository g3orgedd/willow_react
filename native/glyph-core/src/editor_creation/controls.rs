//! Numeric edit commits and multi-field font changes, independent of DOM.
use crate::{
    ciff::{counter::number_string, lossless::truthy},
    clst::calculated_data,
    editor,
};
use serde_json::{json, Value};
type Result<T> = std::result::Result<T, String>;
fn entries(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn text(v: &Value) -> String {
    if v.is_null() {
        String::new()
    } else {
        String::from_utf16_lossy(&calculated_data::to_units(v))
    }
}
fn number(v: &Value) -> f64 {
    if let Some(v) = v.get("__glyphControlNumber").and_then(Value::as_str) {
        return v.parse().unwrap_or(f64::NAN);
    }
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
            let s = s.trim_matches(crate::js_whitespace);
            if s.is_empty() {
                return 0.0;
            }
            for (prefix, radix) in [("0x", 16), ("0b", 2), ("0o", 8)] {
                if s.to_ascii_lowercase().starts_with(prefix) {
                    return u128::from_str_radix(&s[2..], radix)
                        .map(|n| n as f64)
                        .unwrap_or(f64::NAN);
                }
            }
            if s == "Infinity" || s == "+Infinity" {
                return f64::INFINITY;
            }
            if s == "-Infinity" {
                return f64::NEG_INFINITY;
            }
            if !s
                .bytes()
                .all(|v| v.is_ascii_digit() || b".+-eE".contains(&v))
            {
                return f64::NAN;
            }
            s.parse().unwrap_or(f64::NAN)
        }
    }
}
fn number_value(v: f64) -> Value {
    if v == 0.0 && v.is_sign_negative() {
        json!({"__glyphControlNumber":"-0"})
    } else if v.is_finite() {
        json!(v)
    } else {
        json!({"__glyphControlNumber":number_string(v)})
    }
}
fn boolean(v: &Value) -> bool {
    if v.get("__glyphControlNumber").is_some() {
        let n = number(v);
        return n != 0.0 && !n.is_nan();
    }
    truthy(v)
}
fn round(n: f64) -> f64 {
    if !n.is_finite() || n.fract() == 0.0 {
        return n;
    }
    let floor = n.floor();
    let rounded = if n - floor >= 0.5 { floor + 1.0 } else { floor };
    if rounded == 0.0 {
        rounded.copysign(n)
    } else {
        rounded
    }
}
fn max(a: f64, b: f64) -> f64 {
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
fn min(a: f64, b: f64) -> f64 {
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
fn size(value: &Value) -> Option<f64> {
    let n = round(number(value));
    n.is_finite().then(|| n.max(1.0))
}
fn numeric_input(args: &Value) -> Value {
    let opts = &args["options"];
    let commit = args["commit"] == true;
    let mut next = number(&args["raw"]);
    if !next.is_finite() {
        if !commit {
            return json!({"emit":false});
        }
        next = number(&args["initial"]);
    }
    if boolean(&opts["integer"]) {
        next = round(next);
    }
    if commit && !opts["min"].is_null() {
        next = max(number(&opts["min"]), next);
    }
    if commit && !opts["max"].is_null() {
        next = min(number(&opts["max"]), next);
    }
    if !commit
        && ((!opts["min"].is_null() && next < number(&opts["min"]))
            || (!opts["max"].is_null() && next > number(&opts["max"])))
    {
        return json!({"emit":false});
    }
    let duplicate = !args["last"].is_null() && number(&args["last"]) == next;
    let display = number_string(next);
    if duplicate {
        return if commit && text(&args["raw"]) != display {
            json!({"emit":false,"display":display})
        } else {
            json!({"emit":false})
        };
    }
    let mut result = json!({"emit":true,"value":number_value(next)});
    if commit {
        result["display"] = json!(display);
    }
    result
}
fn max_characters(args: &Value) -> Value {
    let current = args["initial"].as_f64()
        .filter(|n| n.fract() == 0.0 && *n >= 1.0 && *n <= 9007199254740991.0)
        .map(number_string)
        .unwrap_or_default();
    if args["initialize"] == true {
        return json!(current);
    }
    let next = number(&args["raw"]);
    let max = args["max"].as_f64().unwrap_or(f64::from(i32::MAX));
    if !next.is_finite() || next.fract() != 0.0 || next < 1.0 || next > max {
        json!({"accepted":false,"display":current})
    } else {
        json!({"accepted":true,"value":number_value(next),"display":number_string(next)})
    }
}
fn xmag(args: &Value) -> Value {
    let values: Vec<_> = entries(&args["fields"])
        .iter()
        .map(|field| {
            field["text"]
                .get("xMag")
                .filter(|v| !v.is_null())
                .cloned()
                .unwrap_or(json!(100))
        })
        .collect();
    if args["initialize"] == true {
        let same = |a: &Value, b: &Value| {
            if (a.is_number() || a.get("__glyphControlNumber").is_some())
                && (b.is_number() || b.get("__glyphControlNumber").is_some())
            {
                number(a) == number(b)
            } else {
                a == b
            }
        };
        return json!({"value":values.first(),"mixed":values.iter().any(|value|!values.first().is_some_and(|first|same(value,first)))});
    }
    if !args["value"].is_number() {
        return Value::Null;
    }
    let input_number = number(&args["value"]);
    if !input_number.is_finite() {
        return Value::Null;
    }
    let next = round(input_number).clamp(3.0, 500.0);
    if values
        .iter()
        .all(|value| value.is_number() && number(value) == next)
    {
        Value::Null
    } else {
        json!(next)
    }
}
fn pitch_edit(args: &Value) -> Value {
    let Some(next) = size(&args["value"]) else {
        return Value::Null;
    };
    if !args["last"].is_null()
        && number(&args["last"]) == next
        && entries(&args["fields"])
            .iter()
            .all(|field| size(&editor::effective_pitch(field, &json!(10))) == Some(next))
    {
        Value::Null
    } else {
        json!(next)
    }
}
fn font_change(args: &Value) -> Value {
    let targets: Vec<_> = entries(&args["fields"])
        .iter()
        .enumerate()
        .filter(|(_, field)| truthy(&field["text"]) && field["fldType"] != "Barcode")
        .collect();
    let changed = targets.iter().any(|(_, field)| {
        args["change"].as_object().is_some_and(|change| {
            change.iter().any(|(key, value)| {
                let current = if key == "face" {
                    field["face"].clone()
                } else {
                    json!(boolean(&field["text"][key]))
                };
                current != *value
            })
        })
    });
    if !changed {
        return json!({"changed":false,"targets":[]});
    }
    json!({"changed":true,"targets":targets.iter().map(|(index,field)|json!({"index":index,"fontDirty":boolean(&args["change"]["face"])&&field["face"]!=args["change"]["face"]&&args["nativeFonts"]==true})).collect::<Vec<_>>()})
}
pub fn dispatch(method: &str, args: &Value) -> Result<Value> {
    Ok(match method {
        "numberInput" => numeric_input(args),
        "maxCharacters" => max_characters(args),
        "xMag" => xmag(args),
        "pitchEdit" => pitch_edit(args),
        "fontChange" => font_change(args),
        _ => return Err(format!("Unknown editor control operation: {method}")),
    })
}
