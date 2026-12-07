//! Editor date/time formatting. Local Date setters stay at the host boundary
//! so timezone/DST behavior follows the same operating-system timezone.
use crate::{
    ciff::counter::number_string,
    clst::calculated_data::{self, DateParts},
};
use serde_json::{json, Value};
type Result<T> = std::result::Result<T, String>;
fn units(value: &Value) -> Vec<u16> {
    if let Some(number) = value.get("number").and_then(Value::as_str) {
        return number.encode_utf16().collect();
    }
    if value.is_null() {
        vec![]
    } else {
        calculated_data::to_units(value)
    }
}
fn value(units: &[u16]) -> Value {
    json!({"units":units})
}
fn truthy(value: &Value) -> bool {
    if let Some(v) = value.get("units").and_then(Value::as_array) {
        return !v.is_empty();
    }
    if value.get("number").is_some() {
        return value["number"] != "NaN";
    }
    match value {
        Value::Null => false,
        Value::Bool(v) => *v,
        Value::String(v) => !v.is_empty(),
        Value::Number(v) => v.as_f64().is_some_and(|v| v != 0.0),
        _ => true,
    }
}
fn normalized(value: &Value) -> Vec<u16> {
    units(value)
        .into_iter()
        .filter(|unit| *unit != 39)
        .collect()
}
fn tokens(time: bool) -> &'static [&'static str] {
    if time {
        &["HH", "hh", "h", "mm", "m", "ss", "s"]
    } else {
        &["yyyy", "yy", "MMM", "MM", "dd"]
    }
}
fn token_at(input: &[u16], time: bool) -> Option<&'static str> {
    tokens(time).iter().copied().find(|token| {
        input
            .iter()
            .copied()
            .take(token.len())
            .eq(token.bytes().map(u16::from))
    })
}
fn split(input: &[u16], time: bool) -> (Vec<&'static str>, Vec<u16>) {
    let mut selected = Vec::new();
    let mut rest = Vec::new();
    let mut at = 0;
    while at < input.len() {
        if let Some(token) = token_at(&input[at..], time) {
            selected.push(token);
            at += token.len();
        } else {
            rest.push(input[at]);
            at += 1;
        }
    }
    (selected, rest)
}
fn default_separator(time: bool) -> u16 {
    if time {
        58
    } else {
        46
    }
}
fn format_parts(method: &str, args: &Value) -> Value {
    let time = args["time"] == true;
    let input = normalized(&args["value"]);
    let (parts, rest) = split(&input, time);
    if method == "tokens" {
        return json!(parts);
    }
    if method == "normalize" {
        return value(&input);
    }
    if method == "separator" {
        let separator = if input.is_empty() {
            Some(default_separator(time))
        } else {
            rest.first().copied()
        };
        let separator = separator.map(|unit| if !time && unit == 47 { 46 } else { unit });
        return value(&separator.into_iter().collect::<Vec<_>>());
    }
    if method == "preset" {
        return value(&if parts.is_empty() {
            if time { "HH:mm" } else { "dd/MM/yy" }
                .encode_utf16()
                .collect::<Vec<_>>()
        } else {
            parts
                .join(if time { ":" } else { "/" })
                .encode_utf16()
                .collect::<Vec<_>>()
        });
    }
    let separator = if args["separator"].is_null() {
        vec![default_separator(time)]
    } else {
        units(&args["separator"])
    };
    let separator = if separator.is_empty() {
        separator
    } else {
        [vec![39], separator, vec![39]].concat()
    };
    let mut output = Vec::new();
    for (index, part) in parts.iter().enumerate() {
        if index > 0 {
            output.extend(&separator);
        }
        output.extend(part.encode_utf16());
    }
    value(&output)
}
fn date_parts(args: &Value) -> Option<DateParts> {
    let date = &args["date"];
    if date["valid"] != true {
        return None;
    }
    Some(DateParts {
        year: date["year"].as_i64()? as i32,
        month: date["month"].as_u64()? as u32,
        day: date["day"].as_u64()? as u32,
        hour: date["hour"].as_u64()? as u32,
        minute: date["minute"].as_u64()? as u32,
        second: date["second"].as_u64()? as u32,
    })
}
fn format(args: &Value) -> Value {
    let time = args["time"] == true;
    let raw = &args["field"]["data"]["defaultValue"];
    let mut source = if truthy(raw) { normalized(raw) } else { vec![] };
    if source.is_empty() {
        source = if time { "HH:mm" } else { "dd.MM.yy" }
            .encode_utf16()
            .collect();
    }
    let parts = date_parts(args);
    let locale = &args["field"]["data"]["dateLocale"];
    let native_field = |format: &str| json!({"fldType":if time{"TimeText"}else{"DateText"},"data":{"defaultValue":format,"dateLocale":locale}});
    if let (Some(date), Ok(source)) = (parts, String::from_utf16(&source)) {
        return value(
            &calculated_data::resolve_dynamic(&native_field(&source), date, &[]).unwrap(),
        );
    }
    // Invalid Date and unpaired UTF-16 units are representable in JavaScript.
    // Keep those exact while sharing all normal token rendering with ClSt.
    let mut output = Vec::new();
    let mut at = 0;
    while at < source.len() {
        if let Some(token) = token_at(&source[at..], time) {
            let replacement = if let Some(date) = parts {
                calculated_data::resolve_dynamic(&native_field(token), date, &[]).unwrap()
            } else {
                match token {
                    "hh" | "h" => "12",
                    "yy" => "aN",
                    "MMM" => "undefined",
                    _ => "NaN",
                }
                .encode_utf16()
                .collect()
            };
            output.extend(replacement);
            at += token.len();
        } else {
            output.push(source[at]);
            at += 1;
        }
    }
    value(&output)
}
fn parse_integer(value: &Value) -> f64 {
    let source = match value {
        Value::Number(v) => number_string(v.as_f64().unwrap_or(f64::NAN)),
        _ => String::from_utf16_lossy(&units(value)),
    };
    let source = source.trim();
    let sign = usize::from(source.starts_with(['+', '-']));
    let length = source.as_bytes()[sign..]
        .iter()
        .take_while(|value| value.is_ascii_digit())
        .count();
    if length == 0 {
        return 0.0;
    }
    source[..sign + length]
        .parse::<f64>()
        .ok()
        .filter(|n| n.is_finite())
        .unwrap_or(0.0)
}
fn offset_step(args: &Value) -> Value {
    let start = args["step"].as_u64().unwrap_or(0) as usize;
    for (index, (key, component, method)) in [
        ("y", "year", "setFullYear"),
        ("m", "monthIndex", "setMonth"),
        ("d", "day", "setDate"),
    ]
    .into_iter()
    .enumerate()
    .skip(start)
    {
        let delta = parse_integer(&args["delta"][key]);
        if delta == 0.0 {
            continue;
        }
        let current = args["date"][component].as_f64().unwrap_or(f64::NAN);
        return json!({"method":method,"value":current+delta,"step":index+1});
    }
    json!({"done":true})
}
fn entry_mode(field: &Value) -> &'static str {
    let data = &field["data"];
    if !truthy(data) {
        return "fixed";
    }
    if data["textEntryMode"] == "user" {
        return "user";
    }
    if data["textEntryMode"] == "fixed" {
        return "fixed";
    }
    if let Some(value) = data["hasVarText"].as_bool() {
        return if value { "user" } else { "fixed" };
    }
    if field["fldType"] == "FixedText"
        && data["staticAttr"] == "0"
        && ["userEnterData", "mask"]
            .iter()
            .any(|key| !empty(&data[key]))
    {
        "user"
    } else {
        "fixed"
    }
}
fn empty(value: &Value) -> bool {
    value.is_null()
        || value == ""
        || value
            .get("units")
            .and_then(Value::as_array)
            .is_some_and(Vec::is_empty)
}
fn is_user(field: &Value) -> bool {
    field["fldType"] == "FixedText" && entry_mode(field) == "user"
}
pub fn dispatch(method: &str, args: &Value) -> Result<Value> {
    Ok(match method {
        "normalize" | "tokens" | "separator" | "preset" | "build" => format_parts(method, args),
        "format" => format(args),
        "offsetStep" => offset_step(args),
        "offsetForField" => {
            let field = &args["field"];
            if field["fldType"] != "OffsetDateText" {
                Value::Null
            } else {
                args["offsets"]
                    .as_array()
                    .and_then(|offsets| {
                        offsets
                            .iter()
                            .find(|offset| offset.get("name") == field["data"].get("offsetRef"))
                    })
                    .map(|offset| offset["default"].clone())
                    .unwrap_or(Value::Null)
            }
        }
        "dynamicKind" => match args["field"]["fldType"].as_str() {
            Some("TimeText") => json!("time"),
            Some("DateText" | "OffsetDateText") => json!("date"),
            _ => Value::Null,
        },
        "inferLocale" => {
            let kind = args["fldType"].as_str().unwrap_or("");
            let source = normalized(&args["format"]);
            if !["DateText", "OffsetDateText"].contains(&kind) {
                Value::Null
            } else {
                json!(if source.windows(3).any(|p| p == [77, 77, 77])
                    && units(&args["calculated"])
                        .iter()
                        .any(|unit| (0x410..=0x44f).contains(unit) || [0x401, 0x451].contains(unit))
                {
                    "ru"
                } else {
                    "en"
                })
            }
        }
        "entryMode" => json!(entry_mode(&args["field"])),
        "isUser" => json!(is_user(&args["field"])),
        "subtype" => {
            let field = &args["field"];
            if field["fldType"] == "FixedText" {
                json!(if is_user(field) {
                    "UserEnteredText"
                } else {
                    "FixedText"
                })
            } else if truthy(&field["fldType"]) {
                field["fldType"].clone()
            } else {
                json!("")
            }
        }
        "wantsVarText" => {
            let field = &args["field"];
            let data = &field["data"];
            json!(
                truthy(data)
                    && if field["fldType"] == "FixedText" {
                        is_user(field)
                    } else {
                        ["userEnterData", "mask"]
                            .iter()
                            .any(|key| !empty(&data[key]))
                    }
            )
        }
        "storedChoice" => {
            let field = &args["field"];
            let paths = if is_user(field) {
                ["/data/userEnterData", "/data/defaultValue", "/calcData"]
            } else {
                ["/calcData", "/data/defaultValue", "/data/userEnterData"]
            };
            json!(paths
                .into_iter()
                .find(|path| field.pointer(path).is_some_and(truthy)))
        }
        _ => return Err(format!("Unknown dynamic editor operation: {method}")),
    })
}
