//! CIFF pre-save compatibility rules. Source strings are inspected without
//! reserializing unknown fields. Browser/GDI measurements arrive as snapshots.
use crate::clst::calculated_data::{filter_for_xml, select_source};
use regex::Regex;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    sync::OnceLock,
};
type Result<T> = std::result::Result<T, String>;
fn trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}
pub(crate) fn string(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        _ => v.to_string(),
    }
}
pub(crate) fn number(v: &Value) -> f64 {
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
        Value::String(s) => {
            let s = trim(s);
            if s.is_empty() {
                0.0
            } else if let Some(s) = s.strip_prefix("0x").or_else(|| s.strip_prefix("0X")) {
                u64::from_str_radix(s, 16)
                    .map(|n| n as f64)
                    .unwrap_or(f64::NAN)
            } else {
                s.parse().unwrap_or(f64::NAN)
            }
        }
        _ => f64::NAN,
    }
}
pub(crate) fn strict_int(s: Option<&str>) -> f64 {
    let s = trim(s.unwrap_or(""));
    let digits = s
        .strip_prefix('+')
        .or_else(|| s.strip_prefix('-'))
        .unwrap_or(s);
    if !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()) {
        s.parse().unwrap_or(f64::NAN)
    } else {
        f64::NAN
    }
}
fn strict_num(s: Option<&str>) -> f64 {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$").unwrap());
    let s = trim(s.unwrap_or(""));
    if re.is_match(s) {
        s.parse().unwrap_or(f64::NAN)
    } else {
        f64::NAN
    }
}
fn add(errors: &mut Vec<String>, message: impl Into<String>) {
    let message = message.into();
    if !message.is_empty() && !errors.contains(&message) {
        errors.push(message);
    }
}
fn tokens() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?s)<!\[CDATA\[.*?\]\]>|<!--.*?-->|<\?.*?\?>|<![^>]*>|<[^>]+>").unwrap()
    })
}
fn tag(token: &str) -> &str {
    token
        .trim_start_matches('<')
        .trim_start_matches('/')
        .trim_start()
        .split(|c: char| c.is_whitespace() || c == '/' || c == '>')
        .next()
        .unwrap_or("")
}
#[derive(Clone, Copy)]
struct Range {
    start: usize,
    end: usize,
    empty: bool,
}
fn find(xml: &str, name: &str) -> Option<Range> {
    let mut start = None;
    let mut depth = 0;
    for m in tokens().find_iter(xml) {
        let token = m.as_str();
        if token.starts_with("<!") || token.starts_with("<?") || tag(token) != name {
            continue;
        }
        let closing = token.starts_with("</");
        let empty = token.trim_end_matches('>').trim_end().ends_with('/');
        if start.is_none() {
            if closing {
                continue;
            }
            start = Some(m.start());
            if empty {
                return Some(Range {
                    start: m.start(),
                    end: m.end(),
                    empty: true,
                });
            }
            depth = 1;
        } else if closing {
            depth -= 1;
            if depth == 0 {
                return Some(Range {
                    start: start.unwrap(),
                    end: m.end(),
                    empty: false,
                });
            }
        } else if !empty {
            depth += 1;
        }
    }
    None
}
pub(crate) fn block<'a>(xml: &'a str, name: &str) -> Option<&'a str> {
    find(xml, name).map(|r| &xml[r.start..r.end])
}
fn children(xml: &str, name: Option<&str>) -> Vec<Range> {
    let Some(open) = xml.find('>') else {
        return vec![];
    };
    let Some(close) = xml.rfind("</").filter(|c| *c > open) else {
        return vec![];
    };
    let inner = &xml[open + 1..close];
    let mut depth = 0usize;
    let mut target: Option<(usize, String)> = None;
    let mut out = Vec::new();
    for m in tokens().find_iter(inner) {
        let token = m.as_str();
        if token.starts_with("<!") || token.starts_with("<?") {
            continue;
        }
        let tag = tag(token);
        if tag.is_empty() {
            continue;
        }
        let closing = token.starts_with("</");
        let empty = token.trim_end_matches('>').trim_end().ends_with('/');
        let start = open + 1 + m.start();
        let end = open + 1 + m.end();
        if closing {
            if depth == 1 && target.as_ref().is_some_and(|(_, n)| n == tag) {
                out.push(Range {
                    start: target.take().unwrap().0,
                    end,
                    empty: false,
                });
            }
            depth = depth.saturating_sub(1);
        } else {
            if depth == 0 && name.is_none_or(|n| n == tag) {
                if empty {
                    out.push(Range {
                        start,
                        end,
                        empty: true,
                    });
                } else {
                    target = Some((start, tag.into()));
                }
            }
            if !empty {
                depth += 1;
            }
        }
    }
    out
}
fn direct<'a>(xml: &'a str, name: &str) -> Option<&'a str> {
    children(xml, Some(name))
        .first()
        .map(|r| &xml[r.start..r.end])
}
fn decode_entities(value: &str) -> String {
    static HEX: OnceLock<Regex> = OnceLock::new();
    static DEC: OnceLock<Regex> = OnceLock::new();
    let hex = HEX.get_or_init(|| Regex::new(r"(?i)&#x([0-9a-f]+);").unwrap());
    let dec = DEC.get_or_init(|| Regex::new(r"&#(\d+);").unwrap());
    let text = hex.replace_all(value, |cap: &regex::Captures<'_>| {
        u32::from_str_radix(&cap[1], 16)
            .ok()
            .and_then(char::from_u32)
            .map(|c| c.to_string())
            .unwrap_or_else(|| cap[0].into())
    });
    let text = dec.replace_all(&text, |cap: &regex::Captures<'_>| {
        cap[1]
            .parse::<u32>()
            .ok()
            .and_then(char::from_u32)
            .map(|c| c.to_string())
            .unwrap_or_else(|| cap[0].into())
    });
    text.replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}
pub(crate) fn decode_text(value: &str, do_trim: bool) -> String {
    static CDATA: OnceLock<Regex> = OnceLock::new();
    let re = CDATA.get_or_init(|| Regex::new(r"(?s)<!\[CDATA\[(.*?)\]\]>").unwrap());
    let value = if do_trim { trim(value) } else { value };
    let mut result = String::new();
    let mut cursor = 0;
    for cap in re.captures_iter(value) {
        let m = cap.get(0).unwrap();
        result.push_str(&decode_entities(&value[cursor..m.start()]));
        result.push_str(&cap[1]);
        cursor = m.end();
    }
    result.push_str(&decode_entities(&value[cursor..]));
    result
}
fn content(xml: &str) -> Option<&str> {
    let open = xml.find('>')?;
    let close = xml.rfind("</").filter(|v| *v > open)?;
    Some(&xml[open + 1..close])
}
pub(crate) fn text(xml: &str, name: &str) -> Option<String> {
    direct(xml, name)
        .and_then(content)
        .map(|s| decode_text(s, true))
}
fn first_text(xml: &str, name: &str) -> Option<String> {
    let re = Regex::new(&format!(
        r"(?s)<{}(?:\s[^>]*)?>(.*?)</{}>",
        regex::escape(name),
        regex::escape(name)
    ))
    .unwrap();
    re.captures(xml).map(|c| decode_text(&c[1], true))
}
pub(crate) fn attribute(xml: &str, name: &str) -> Option<String> {
    let open = xml.split_once('>').map(|(s, _)| s).unwrap_or(xml);
    let re = Regex::new(&format!(
        r#"(?is)\s{}\s*=\s*(?:"([^"]*)"|'([^']*)')"#,
        regex::escape(name)
    ))
    .unwrap();
    re.captures(open)
        .map(|c| decode_entities(c.get(1).or_else(|| c.get(2)).unwrap().as_str()))
}
fn orientation(value: &Value) -> i32 {
    let s = string(value);
    let s = trim(&s);
    let mut end = 0;
    for (i, c) in s.char_indices() {
        if c.is_ascii_digit() || i == 0 && (c == '+' || c == '-') {
            end = i + c.len_utf8();
        } else {
            break;
        }
    }
    let n = s[..end].parse::<i32>().unwrap_or(0);
    if [0, 90, 180, 270].contains(&n) {
        n
    } else {
        0
    }
}
pub fn valid_calendar(y: f64, m: f64, d: f64) -> bool {
    if ![y, m, d].iter().all(|v| v.is_finite() && v.fract() == 0.0)
        || !(1.0..=9999.0).contains(&y)
        || !(1.0..=12.0).contains(&m)
        || d < 1.0
    {
        return false;
    }
    let leap = (y as u32) % 4 == 0 && ((y as u32) % 100 != 0 || (y as u32) % 400 == 0);
    let days = match m as u32 {
        2 => {
            if leap {
                29
            } else {
                28
            }
        }
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    };
    d <= days as f64
}

pub fn subheader(block: &str, errors: &mut Vec<String>, allowed: Option<&Vec<Value>>) -> Value {
    let mut result = serde_json::Map::new();
    for (key, tag) in [
        ("width", "ImageWidth"),
        ("height", "ImageHeight"),
        ("maxWidth", "MaxImageWidth"),
        ("maxHeight", "MaxImageHeight"),
    ] {
        let value = strict_int(text(block, tag).as_deref());
        if !value.is_finite() || value.fract() != 0.0 || value < 0.0 {
            add(errors, format!("{tag} must be a non-negative integer."));
        }
        result.insert(key.into(), json!(value));
    }
    let x = strict_num(text(block, "XRes").as_deref());
    if !x.is_finite() || x <= 0.0 {
        add(errors, "XRes must be a positive number.");
    }
    let raw = text(block, "YRes");
    let y = if raw.is_none() {
        x
    } else {
        strict_num(raw.as_deref())
    };
    if !y.is_finite() || y <= 0.0 {
        add(errors, "YRes must be a positive number when supplied.");
    }
    let rotation = strict_int(text(block, "CurrentOrientation").as_deref());
    let valid = allowed
        .map(|a| a.iter().any(|v| v.as_f64() == Some(rotation)))
        .unwrap_or_else(|| [0.0, 90.0, 180.0, 270.0].contains(&rotation));
    if !valid {
        add(errors, "CurrentOrientation is invalid.");
    }
    result.insert("xRes".into(), json!(x));
    result.insert("yRes".into(), json!(y));
    result.insert("orientation".into(), json!(rotation));
    Value::Object(result)
}
pub fn image_mapping(xml: &str, reference: &str, errors: &mut Vec<String>) {
    let mapping = block(xml, "GenericSettings").and_then(|b| block(b, "ImageMapping"));
    let Some(mapping) = mapping.filter(|_| !reference.is_empty()) else {
        return;
    };
    let re = Regex::new(r"(?s)<Map\b[^>]*>.*?</Map>").unwrap();
    let found = re.find_iter(mapping).any(|m| {
        let block = m.as_str();
        trim(&attribute(block, "SubIMageRef").unwrap_or_default()) == reference
            && decode_entities(trim(content(block).unwrap_or(""))) == reference
    });
    if !found {
        add(
            errors,
            "ImageMapping does not reference the active SubImage.",
        );
    }
}
pub fn date_offsets(xml: &str, errors: &mut Vec<String>) {
    let root = block(xml, "ImageDesign").unwrap_or("");
    let header = direct(root, "Header").unwrap_or("");
    let mut names = HashSet::new();
    for range in children(header, Some("DateOffset")) {
        let b = &header[range.start..range.end];
        let name = attribute(b, "Name").unwrap_or_default();
        let name = trim(&name);
        if name.is_empty() {
            add(errors, "DateOffset Name is missing.");
        } else if !names.insert(name.to_string()) {
            add(errors, format!("Duplicate DateOffset Name: {name}."));
        }
        let shown = if name.is_empty() { "?" } else { name };
        if let Some(default) = direct(b, "DefaultOffset") {
            for tag in ["Year", "Month", "Day"] {
                if let Some(raw) = text(default, tag) {
                    let n = strict_int(Some(&raw));
                    if !n.is_finite() || n.fract() != 0.0 {
                        add(
                            errors,
                            format!("DateOffset \"{shown}\" has an invalid DefaultOffset {tag}."),
                        );
                    }
                }
            }
        } else {
            add(
                errors,
                format!("DateOffset \"{shown}\" has no DefaultOffset."),
            );
        }
        if let Some(current) = direct(b, "CurrentOffset") {
            if !valid_calendar(
                strict_int(text(current, "Year").as_deref()),
                strict_int(text(current, "Month").as_deref()),
                strict_int(text(current, "Day").as_deref()),
            ) {
                add(
                    errors,
                    format!("DateOffset \"{shown}\" has an invalid CurrentOffset calendar date."),
                );
            }
        } else {
            add(
                errors,
                format!("DateOffset \"{shown}\" has no CurrentOffset."),
            );
        }
    }
    for image in children(root, Some("SubImage")) {
        let image = &root[image.start..image.end];
        for field in children(image, Some("Field")) {
            let field = &image[field.start..field.end];
            for data in children(field, Some("Data")) {
                let data = &field[data.start..data.end];
                for object in children(data, Some("Object")) {
                    let object = &data[object.start..object.end];
                    for offset in children(object, Some("OffsetDate")) {
                        let offset = &object[offset.start..offset.end];
                        let reference = attribute(offset, "SrcOffset").unwrap_or_default();
                        let reference = trim(&reference);
                        if reference.is_empty() || !names.contains(reference) {
                            add(
                                errors,
                                format!(
                                    "Missing DateOffset target: {}.",
                                    if reference.is_empty() {
                                        "(empty)"
                                    } else {
                                        reference
                                    }
                                ),
                            );
                        }
                    }
                }
            }
        }
    }
}
fn filter(value: &str) -> String {
    String::from_utf16_lossy(&filter_for_xml(&value.encode_utf16().collect::<Vec<_>>()))
}
fn source_value(block: &str) -> String {
    first_text(block, "UserEnterData")
        .or_else(|| text(block, "CalcData"))
        .or_else(|| first_text(block, "Default"))
        .unwrap_or_default()
}
pub fn datamatrix(xml: &str, args: &Value, errors: &mut Vec<String>) {
    let image = block(xml, "SubImage").unwrap_or("");
    let mut names = HashSet::new();
    let mut fields = Vec::new();
    let mut by_name = HashMap::new();
    for range in children(image, Some("Field")) {
        let b = &image[range.start..range.end];
        let name = attribute(b, "Name").unwrap_or_default();
        let name = trim(&name).to_string();
        if name.is_empty() {
            add(errors, "Field Name is missing.");
        } else if !names.insert(name.clone()) {
            add(errors, format!("Duplicate Field Name: {name}."));
        } else {
            by_name.insert(name.clone(), b);
            fields.push((name, b));
        }
    }
    let models = args["fields"].as_array().map(Vec::as_slice).unwrap_or(&[]);
    let new_names: HashSet<_> = models
        .iter()
        .filter(|f| f.get("sourceName").is_none_or(Value::is_null))
        .map(|f| string(&f["name"]))
        .collect();
    for (field_name, b) in fields {
        if text(b, "FldType").as_deref() != Some("Barcode") {
            continue;
        }
        let model = args["modelByName"]
            .get(&field_name)
            .or_else(|| {
                models
                    .iter()
                    .find(|f| f["name"].as_str() == Some(&field_name))
            })
            .unwrap_or(&Value::Null);
        let strict = new_names.contains(&field_name);
        let data = block(b, "Data").unwrap_or("");
        let mut segments = Vec::new();
        for (index, range) in children(data, Some("Object")).into_iter().enumerate() {
            let object = &data[range.start..range.end];
            let object_index = attribute(object, "Index");
            if strict {
                if index == 0 && object_index.is_some() {
                    add(
                        errors,
                        format!("DataMatrix \"{field_name}\" first Object must not have Index."),
                    );
                }
                if index > 0 && object_index.as_deref() != Some(&index.to_string()) {
                    add(errors,format!("DataMatrix \"{field_name}\" Object #{index} must have Index=\"{index}\"."));
                }
            }
            let default = first_text(object, "Default").unwrap_or_default();
            segments.push(default.clone());
            let re = Regex::new(r"<SrcField\b[^>]*>").unwrap();
            let Some(src) = re.find(object) else { continue };
            let reference = attribute(src.as_str(), "SrcFieldName").unwrap_or_default();
            let reference = trim(&reference);
            let Some(source) = by_name.get(reference).filter(|_| !reference.is_empty()) else {
                add(
                    errors,
                    format!(
                        "Missing DataMatrix SrcField target: {}.",
                        if reference.is_empty() {
                            "(empty)"
                        } else {
                            reference
                        }
                    ),
                );
                continue;
            };
            let value = args["sourceValues"]
                .get(reference)
                .map(string)
                .unwrap_or_else(|| source_value(source));
            let selection = json!({"startChar":first_text(object,"StartChar"),"noOfChars":first_text(object,"NoOfChars"),"selectMode":first_text(object,"SelectMode")});
            let selected = select_source(&value.encode_utf16().collect::<Vec<_>>(), &selection);
            let expected = String::from_utf16_lossy(&filter_for_xml(&selected));
            if default != expected {
                add(errors,format!("DataMatrix \"{field_name}\" Default for SrcField \"{reference}\" is \"{default}\", expected \"{expected}\"."));
            }
        }
        let has_model = model["barcode"]
            .get("dataMatrix")
            .is_some_and(|v| !v.is_null() && v != false);
        if !has_model && !Regex::new(r"<DataMatrix\b").unwrap().is_match(b) {
            continue;
        }
        let current = args["segmentValues"]
            .get(&field_name)
            .and_then(Value::as_array);
        let prepared = args["preparedValues"]
            .get(&field_name)
            .filter(|v| !v.is_null());
        let expected = filter(&if current.is_none() && prepared.is_some() {
            string(prepared.unwrap())
        } else {
            current
                .map(|v| v.iter().map(string).collect::<Vec<_>>())
                .unwrap_or(segments)
                .join("")
        });
        let actual = text(b, "CalcData").unwrap_or_default();
        if actual != expected {
            add(errors,format!("DataMatrix \"{field_name}\" CalcData is inconsistent with its ordered Data Objects."));
        }
        if trim(&text(b, "CLSID").unwrap_or_default()).is_empty() {
            add(
                errors,
                format!("DataMatrix \"{field_name}\" CLSID is missing."),
            );
        }
        if let Some(height) = first_text(b, "BcH") {
            let numeric = number(&json!(height));
            let model_height = model["barcode"]
                .get("bcH")
                .filter(|v| !v.is_null() && !trim(&string(v)).is_empty());
            if !numeric.is_finite() {
                add(
                    errors,
                    format!("DataMatrix \"{field_name}\" BcH is not numeric."),
                );
            } else if model_height
                .is_some_and(|v| number(v).is_finite() && numeric != (number(v) + 0.5).floor())
            {
                add(
                    errors,
                    format!("DataMatrix \"{field_name}\" BcH does not match the editor model."),
                );
            }
        } else {
            add(
                errors,
                format!("DataMatrix \"{field_name}\" BcH is missing."),
            );
        }
        if strict {
            let mut expected_children = vec!["FldType", "CLSID"];
            if model["printed"] == false {
                expected_children.push("Displayed");
            }
            expected_children.extend(["X", "Y", "W", "H"]);
            if model
                .get("ln")
                .is_some_and(|v| !v.is_null() && number(v) != 0.0)
            {
                expected_children.push("Ln");
            }
            if orientation(&model["orientation"]) != 0 {
                expected_children.push("Orientation");
            }
            if !expected.is_empty() {
                expected_children.push("CalcData");
            }
            if model.get("loggedField").is_some_and(|v| v != "Not Logged") {
                expected_children.push("LoggedField");
            }
            expected_children.extend(["Data", "Barcode"]);
            let actual_children: Vec<_> = children(b, None)
                .iter()
                .map(|r| tag(&b[r.start..r.end]))
                .collect();
            if actual_children != expected_children {
                add(errors,format!("DataMatrix \"{field_name}\" does not use the canonical ClariSoft child order."));
            }
        }
    }
}
pub fn ciff(args: &Value) -> Result<Value> {
    let line1 = string(&args["line1"]);
    let line2 = string(&args["line2"]);
    let mut errors = Vec::new();
    let declaration =
        Regex::new(r#"(?i)^<\?xml\b[^?]*\bencoding\s*=\s*(?:"UTF-16"|'UTF-16')[^?]*\?>$"#).unwrap();
    if !declaration.is_match(&line1) {
        add(
            &mut errors,
            "XML declaration must specify encoding=\"UTF-16\".",
        );
    }
    if line1.contains(['\r', '\n']) {
        add(
            &mut errors,
            "CIFF XML declaration must occupy a single line.",
        );
    }
    if let Some(parse_error) = args["xmlParseError"].as_str().filter(|s| !s.is_empty()) {
        add(
            &mut errors,
            format!("Generated XML is not well formed: {parse_error}"),
        );
    }
    let root = Regex::new(r"^\s*<ImageDesign\b[^>]*>")
        .unwrap()
        .find(&line2);
    if root.is_none() || !Regex::new(r"</ImageDesign>\s*$").unwrap().is_match(&line2) {
        add(&mut errors, "ImageDesign root is missing.");
    } else if trim(&attribute(root.unwrap().as_str(), "Version").unwrap_or_default()).is_empty() {
        add(&mut errors, "ImageDesign Version is missing.");
    }
    let root_block = block(&line2, "ImageDesign").unwrap_or("");
    if let Some(header) = direct(root_block, "Header") {
        if trim(&attribute(header, "DesignedFor").unwrap_or_default()).is_empty() {
            add(&mut errors, "Header DesignedFor is missing.");
        }
        let units = text(header, "Units").unwrap_or_default();
        if crate::ciff::geometry::parse_measurement_units(&units) != Some(0)
            || args.get("docUnits").is_some_and(|v| !v.is_null() && v != 0)
        {
            add(
                &mut errors,
                "Only CIFF hundredths-of-millimetre coordinates (Units=0) are supported.",
            );
        }
        let clst_ranges = children(header, Some("ClStVersionInfo"));
        let clst = if clst_ranges.len() == 1 && !clst_ranges[0].empty {
            let range = clst_ranges[0];
            let inner = content(&header[range.start..range.end]).unwrap_or("");
            let without = Regex::new(r"(?s)<!\[CDATA\[.*?\]\]>")
                .unwrap()
                .replace_all(inner, "");
            if Regex::new(r"<[^>]*>").unwrap().is_match(&without) {
                String::new()
            } else {
                decode_text(inner, false)
            }
        } else {
            String::new()
        };
        if crate::clst::version_info::decode(&clst, 0, 0, None, None, false).is_err() {
            add(&mut errors, "Header ClStVersionInfo is missing or invalid.");
        }
    } else {
        add(&mut errors, "Header is missing.");
    }
    let mut reference = String::new();
    if let Some(image) = block(&line2, "SubImage") {
        reference = attribute(image, "ImageReference")
            .map(|s| trim(&s).into())
            .unwrap_or_default();
        if let Some(header) = block(image, "SubHeader") {
            subheader(header, &mut errors, args["allowedOrientations"].as_array());
        } else {
            add(&mut errors, "SubHeader is missing.");
        }
    } else {
        add(&mut errors, "SubImage is missing.");
    }
    image_mapping(&line2, &reference, &mut errors);
    date_offsets(&line2, &mut errors);
    datamatrix(&line2, args, &mut errors);
    if let Some(items) = args["hardwareErrors"].as_array() {
        for error in items {
            add(&mut errors, string(error));
        }
    }
    if args["hardwareValidationAvailable"] == false {
        add(&mut errors, "Hardware bounds validation is unavailable.");
    }
    let unique = |key: &str| {
        let mut names = Vec::new();
        if let Some(values) = args[key].as_array() {
            for value in values {
                let value = string(value);
                if !names.contains(&value) {
                    names.push(value);
                }
            }
        }
        names
    };
    let printable = unique("invalidPrintableFieldNames");
    let hardware = unique("invalidHardwareFieldNames");
    Ok(
        json!({"ok":errors.is_empty()&&printable.is_empty()&&hardware.is_empty(),"structuralErrors":errors,"invalidPrintableFieldNames":printable,"invalidHardwareFieldNames":hardware}),
    )
}
fn bounds(v: &Value) -> [f64; 4] {
    [
        number(&v["x"]),
        number(&v["y"]),
        number(&v["w"]),
        number(&v["h"]),
    ]
}
fn inside(b: [f64; 4], a: [f64; 4]) -> bool {
    b[0] >= a[0] - 0.001
        && b[1] >= a[1] - 0.001
        && b[0] + b[2] <= a[0] + a[2] + 0.001
        && b[1] + b[3] <= a[1] + a[3] + 0.001
}
pub fn field_bounds(args: &Value, hardware: bool) -> Value {
    let area = bounds(&args["area"]);
    let mut invalid = Vec::new();
    let source = &args["source"];
    let fields = args["fields"].as_array().map(Vec::as_slice).unwrap_or(&[]);
    let original = source["fields"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    let unchanged = source["workspaceWidth"].as_f64() == Some(area[2])
        && source["workspaceHeight"].as_f64() == Some(area[3]);
    if args["hasDocument"] == true
        && area[2].is_finite()
        && area[3].is_finite()
        && if hardware {
            area[2] > 0.0 && area[3] > 0.0
        } else {
            area[2] >= 0.0 && area[3] >= 0.0
        }
    {
        for (index, field) in fields.iter().enumerate() {
            if field["printed"] != true || hardware && field.get("geom").is_none_or(Value::is_null)
            {
                continue;
            }
            if inside(bounds(&args["renderedBounds"][index]), area) {
                continue;
            }
            if !hardware && unchanged {
                if let Some(old) = field
                    .get("sourceName")
                    .filter(|v| !v.is_null())
                    .and_then(|name| original.iter().find(|f| f.get("name") == Some(name)))
                {
                    let mut nominal = bounds(&old["geom"]);
                    if [90, 270].contains(&orientation(&old["orientation"])) {
                        nominal.swap(2, 3);
                    }
                    if old["printed"] == true
                        && !inside(nominal, area)
                        && orientation(&field["orientation"]) as f64 == number(&old["orientation"])
                        && ["x", "y", "w", "h"]
                            .iter()
                            .all(|k| number(&field["geom"][k]) == number(&old["geom"][k]))
                    {
                        continue;
                    }
                }
            }
            invalid.push(string(&field["name"]));
        }
    }
    json!(invalid)
}
pub fn hardware_status(args: &Value) -> Value {
    let nonnegative = |v: &Value| {
        let v = number(v);
        if v.is_nan() {
            0.0
        } else {
            v.max(0.0)
        }
    };
    let w = nonnegative(&args["width"]);
    let h = nonnegative(&args["height"]);
    let mw = nonnegative(&args["maxWidth"]);
    let mh = nonnegative(&args["maxHeight"]);
    let wx = w > 0.0 && mw > 0.0 && w > mw;
    let hx = h > 0.0 && mh > 0.0 && h > mh;
    json!({"width":w,"height":h,"maxWidth":mw,"maxHeight":mh,"widthExceeded":wx,"heightExceeded":hx,"exceeded":wx||hx})
}
pub fn dispatch(action: &str, args: &Value) -> Result<Value> {
    match action {
        "ciff" => ciff(args),
        "subheader" => {
            let mut errors = Vec::new();
            let dimensions = subheader(
                args["xml"].as_str().unwrap_or(""),
                &mut errors,
                args["allowedOrientations"].as_array(),
            );
            Ok(json!({"dimensions":dimensions,"errors":errors}))
        }
        "dateOffsets" | "imageMapping" | "dataMatrix" => {
            let mut errors = Vec::new();
            let xml = args["xml"].as_str().unwrap_or("");
            match action {
                "dateOffsets" => date_offsets(xml, &mut errors),
                "imageMapping" => image_mapping(
                    xml,
                    args["imageReference"].as_str().unwrap_or(""),
                    &mut errors,
                ),
                _ => datamatrix(xml, args, &mut errors),
            }
            Ok(json!(errors))
        }
        "calendarDate" => Ok(json!(valid_calendar(
            number(&args["y"]),
            number(&args["m"]),
            number(&args["d"])
        ))),
        "printableBounds" => Ok(field_bounds(args, false)),
        "hardwareBounds" => Ok(field_bounds(args, true)),
        "hardwareStatus" => Ok(hardware_status(args)),
        "hardwareErrors" => {
            let status = hardware_status(args);
            if status["exceeded"] == true {
                let mm = |key: &str| format!("{:.2}", (number(&status[key]) + 0.5).floor() / 100.0);
                Ok(json!([format!("Template size exceeds selected printer hardware limits: {} x {} mm > {} x {} mm.",mm("width"),mm("height"),mm("maxWidth"),mm("maxHeight"))]))
            } else {
                Ok(json!([]))
            }
        }
        _ => Err(format!("Unknown validation action: {action}")),
    }
}
