//! Canonical new Data/Object serializers. Existing imported objects continue to
//! use range patches; these builders are never used to rebuild unknown fields.
use super::xml::{escape_text, wrap_cdata};
use serde_json::Value;

fn property<'a>(data: &'a Value, key: &str) -> Option<&'a Value> {
    data.get(key).filter(|v| !v.is_null())
}
fn string(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        Value::Null => "null".into(),
        Value::Array(values) => values
            .iter()
            .map(|v| {
                if v.is_null() {
                    String::new()
                } else {
                    string(v)
                }
            })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(_) => "[object Object]".into(),
        _ => value.to_string(),
    }
}
fn text(data: &Value, key: &str) -> String {
    property(data, key).map(string).unwrap_or_default()
}
fn number(value: &Value) -> f64 {
    match value {
        Value::Null => 0.0,
        Value::Bool(b) => {
            if *b {
                1.0
            } else {
                0.0
            }
        }
        Value::Number(n) => n.as_f64().unwrap_or(f64::NAN),
        Value::String(s) => {
            if s.trim().is_empty() {
                0.0
            } else {
                s.trim().parse().unwrap_or(f64::NAN)
            }
        }
        _ => f64::NAN,
    }
}
fn truthy(value: Option<&Value>) -> bool {
    value.is_some_and(|v| match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64() != Some(0.0),
        Value::String(s) => !s.is_empty(),
        _ => true,
    })
}
fn attr(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

pub fn source_field(data: &Value) -> String {
    if !truthy(data.get("srcField")) {
        return String::new();
    }
    let mut children = String::new();
    for (tag, key) in [
        ("StartChar", "startChar"),
        ("NoOfChars", "noOfChars"),
        ("SelectMode", "selectMode"),
    ] {
        if let Some(v) = property(data, key) {
            if number(v) != 0.0 {
                children += &format!("<{tag}>{}</{tag}>", attr(&string(v)));
            }
        }
    }
    let open = format!(
        "<SrcField SrcFieldName=\"{}\"",
        attr(&text(data, "srcField"))
    );
    if children.is_empty() {
        format!("{open}/>")
    } else {
        format!("{open}>{children}</SrcField>")
    }
}

pub fn fixed_length(data: &Value) -> String {
    let mut children = String::new();
    if let Some(v) = property(data, "padChar") {
        let character = if v.is_number() {
            let units = [number(v) as i64 as u16];
            String::from_utf16_lossy(&units)
        } else {
            string(v)
        };
        if character != " " {
            children += &format!("<PadChar>{}</PadChar>", wrap_cdata(&character));
        }
    }
    if let Some(v) = property(data, "padMode") {
        if number(v) != 0.0 && v.as_str() != Some("Left") {
            let mode = if number(v) == 1.0 {
                "Right".to_string()
            } else {
                string(v)
            };
            children += &format!("<PadMode>{}</PadMode>", attr(&mode));
        }
    }
    if children.is_empty() {
        "<FixedLen/>".into()
    } else {
        format!("<FixedLen>{children}</FixedLen>")
    }
}

pub fn object_attributes(data: &Value, index: usize) -> String {
    let mut result = if index != 0 {
        format!(" Index=\"{index}\"")
    } else {
        String::new()
    };
    for (attribute, key, default) in [("Static", "staticAttr", 1.0), ("Parse", "parseAttr", 0.0)] {
        if let Some(value) = property(data, key) {
            if number(value) != default {
                result += &format!(" {attribute}=\"{}\"", attr(&string(value)));
            }
        }
    }
    match data.get("referenceAttr") {
        Some(Value::Null) => {}
        value => {
            result += &format!(
                " Reference=\"{}\"",
                attr(&value.map(string).unwrap_or_default())
            )
        }
    }
    result
}

pub fn default_value(value: &Value) -> String {
    let value = if value.is_null() {
        String::new()
    } else {
        string(value)
    };
    if value.is_empty() {
        String::new()
    } else {
        format!("<Default>{}</Default>", wrap_cdata(&value))
    }
}

pub fn variable_text(data: &Value) -> String {
    let mask = text(data, "mask");
    let value = property(data, "userEnterData")
        .or_else(|| property(data, "defaultValue"))
        .map(string)
        .unwrap_or_default();
    let mut children = String::new();
    if !mask.is_empty() {
        children += &format!("<Mask>{}</Mask>", wrap_cdata(&mask));
    }
    if !value.is_empty() {
        children += &format!("<UserEnterData>{}</UserEnterData>", wrap_cdata(&value));
    }
    if children.is_empty() {
        "<VarText/>".into()
    } else {
        format!("<VarText>{children}</VarText>")
    }
}

pub fn native_properties(data: &Value) -> String {
    let mut result = String::new();
    for (tag, key) in [
        ("Locale", "locale"),
        ("Calendar", "calendar"),
        ("Encryption", "encryption"),
    ] {
        if let Some(value) = property(data, key) {
            let s = string(value);
            if (key == "locale" && s == "EN-GB")
                || (key == "calendar" && (number(value) == 1.0 || s == "CAL_GREGORIAN"))
                || (key == "encryption" && s.is_empty())
            {
                continue;
            }
            result += &format!("<{tag}>{}</{tag}>", escape_text(&s));
        }
    }
    result
}

pub fn source_data(source: &Value) -> String {
    if !truthy(Some(source)) {
        return String::new();
    }
    let conn = text(source, "connStr");
    format!(
        "<SrcData>{}<SrcSQL>{}</SrcSQL></SrcData>",
        if conn.is_empty() {
            String::new()
        } else {
            format!("<ConnStr>{}</ConnStr>", wrap_cdata(&conn))
        },
        wrap_cdata(&text(source, "srcSQL"))
    )
}

pub fn datamatrix_object(segment: &Value, index: usize) -> String {
    let mut result = format!(
        "<Object{}><DataType>{}</DataType>{}",
        object_attributes(segment, index),
        property(segment, "dataType")
            .map(string)
            .unwrap_or_else(|| "5".into()),
        native_properties(segment)
    );
    if let Some(max) = property(segment, "maxChars") {
        if number(max) != 0.0 {
            result += &format!("<MaxNoOfChars>{}</MaxNoOfChars>", escape_text(&string(max)));
        }
    }
    result += &default_value(&segment["defaultValue"]);
    if segment["fixedLen"] == Value::Bool(true) {
        result += &fixed_length(segment);
    }
    result += &source_field(segment);
    if truthy(segment.get("srcData")) {
        result += &source_data(&segment["srcData"]);
    }
    if truthy(segment.get("hasVarText")) {
        result += &variable_text(segment);
    }
    if truthy(segment.get("offsetRef")) {
        result += &format!(
            "<OffsetDate SrcOffset=\"{}\"/>",
            attr(&text(segment, "offsetRef"))
        );
    }
    result + "</Object>"
}

fn fixed_two_positive(value: f64) -> f64 {
    // JavaScript toFixed rounds the exact binary value, unlike round(x*100).
    // Dimensions have already been clamped to [0.01,106.67], so u128 is ample.
    let bits = value.to_bits();
    let exponent = ((bits >> 52) & 0x7ff) as i32 - 1023 - 52;
    let mantissa = ((bits & ((1u64 << 52) - 1)) | (1u64 << 52)) as u128;
    let numerator = mantissa * 100;
    let rounded = if exponent >= 0 {
        numerator << exponent
    } else {
        let denominator = 1u128 << (-exponent);
        (numerator + denominator / 2) / denominator
    };
    rounded as f64 / 100.0
}
pub fn empty_template(args: &Value) -> Result<String, String> {
    use super::geometry::{known_printer_capabilities, PRINTER_MODELS};
    let raw = args.get("printerModel").map(string).unwrap_or_default();
    let raw = raw.trim();
    let model = if PRINTER_MODELS.contains(&raw) {
        raw.to_string()
    } else if ["6530", "6420", "6330", "6320"].contains(&raw) {
        format!("DataFlex {raw}(53mm)")
    } else {
        PRINTER_MODELS[0].into()
    };
    let mode = if args["printMode"] == "Continuous" {
        "Continuous"
    } else {
        "Intermittent"
    };
    let caps = known_printer_capabilities(&model).ok_or("Unknown target printer")?;
    let dimension = |key: &str, max: u64| {
        let max_mm = max as f64 / 100.0;
        let value = args
            .get(key)
            .map(number)
            .filter(|v| v.is_finite() && *v > 0.0)
            .unwrap_or(max_mm);
        let mm = fixed_two_positive(value.min(max_mm).max(0.01));
        ((mm * 100.0 + 0.5).floor() as u64).min(max)
    };
    let width = dimension("widthMm", caps.max_image_width);
    let height = dimension("heightMm", caps.max_image_height);
    let clst = args["clStVersionInfo"]
        .as_str()
        .ok_or("Missing generated ClStVersionInfo")?;
    Ok(format!("<?xml version=\"1.0\" encoding=\"UTF-16\"?>\r\n<ImageDesign Version=\"23\" xml:space=\"default\"><Header DesignedFor=\"{}\"><ClStVersionInfo>{clst}</ClStVersionInfo></Header><SubImage ImageReference=\"1\"><SubHeader FormatName=\"Default\" PrinterFormatName=\"Default\"><ImageWidth>{width}</ImageWidth><ImageHeight>{height}</ImageHeight><MaxImageWidth>{width}</MaxImageWidth><MaxImageHeight>{height}</MaxImageHeight><XRes>{:.6}</XRes><CurrentOrientation>0</CurrentOrientation></SubHeader></SubImage><GenericSettings><ImageMapping><Map SubIMageRef=\"1\">1</Map></ImageMapping></GenericSettings></ImageDesign>",attr(&format!("{model} - {mode}")),caps.x_res))
}

pub fn dispatch(method: &str, args: &Value) -> Result<Value, String> {
    let data = args.get("data").unwrap_or(&Value::Null);
    let index = args.get("index").and_then(Value::as_u64).unwrap_or(0) as usize;
    let output = match method {
        "srcField" => source_field(data),
        "fixedLen" => fixed_length(data),
        "objectAttributes" => object_attributes(data, index),
        "default" => default_value(data),
        "varText" => variable_text(data),
        "nativeProperties" => native_properties(data),
        "srcData" => source_data(data),
        "dataMatrixObject" => datamatrix_object(data, index),
        "emptyTemplate" => empty_template(args)?,
        _ => return Err(format!("Unknown CIFF object writer: {method}")),
    };
    Ok(Value::String(output))
}
