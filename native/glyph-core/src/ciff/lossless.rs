//! Source-range editing shared by the CIFF field and metadata writers.
use super::xml::{escape_text, wrap_cdata, XmlDocument, XmlElement};
use serde_json::Value;
pub type Result<T> = std::result::Result<T, String>;
pub const OBJECT_ORDER: &[&str] = &[
    "DataType",
    "Locale",
    "Calendar",
    "Encryption",
    "MaxNoOfChars",
    "Default",
    "FixedLen",
    "PriceData",
    "Checksum",
    "SrcField",
    "SrcData",
    "VarText",
    "OffsetDate",
    "CounterText",
];
pub const FIELD_ORDER: &[&str] = &[
    "FldType",
    "CLSID",
    "Displayed",
    "X",
    "Y",
    "W",
    "H",
    "Ln",
    "Orientation",
    "OverrideThis",
    "Inverse",
    "Mirror",
    "RenderMode",
    "CalcData",
    "LoggedField",
    "Origin",
    "MarkSet",
    "Data",
    "Clip",
    "Text",
    "Barcode",
    "Graphic",
];
pub const FONT_ORDER: &[&str] = &[
    "Face",
    "Family",
    "Pitch",
    "PitchResolution",
    "XMag",
    "YMag",
    "TTSize",
    "TxtDir",
    "CharSpace",
];
pub const TEXT_ORDER: &[&str] = &[
    "Font",
    "Bold",
    "Italic",
    "DblSpace",
    "Block",
    "Escapement",
    "FixedWidth",
    "MultiStroke",
];
pub fn js_string(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Null => "null".into(),
        Value::Number(n) => super::counter::number_string(n.as_f64().unwrap_or(f64::NAN)),
        _ => v.to_string(),
    }
}
pub fn js_number(v: &Value) -> f64 {
    match v {
        Value::Null => 0.0,
        Value::Bool(v) => {
            if *v {
                1.0
            } else {
                0.0
            }
        }
        Value::Number(n) => n.as_f64().unwrap_or(f64::NAN),
        Value::String(s) => {
            let s = s.trim();
            if s.is_empty() {
                0.0
            } else if s.starts_with("0x") || s.starts_with("0X") {
                u128::from_str_radix(&s[2..], 16)
                    .map(|v| v as f64)
                    .unwrap_or(f64::NAN)
            } else {
                s.parse().unwrap_or(f64::NAN)
            }
        }
        _ => f64::NAN,
    }
}
pub fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(_) => js_number(v) != 0.0,
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}
pub fn nonnull<'a>(value: &'a Value, key: &str) -> Option<&'a Value> {
    value.get(key).filter(|v| !v.is_null())
}
pub fn scalar_text(value: &str) -> String {
    value.replace("\r\n", "\n").replace('\r', "\n")
}
pub fn child(block: &str, tag: &str) -> Result<Option<XmlElement>> {
    let doc = XmlDocument::parse(block)?;
    Ok(doc.child(doc.root, tag).map(|i| doc.elements[i].clone()))
}
pub fn children(block: &str, tag: &str) -> Result<Vec<XmlElement>> {
    let doc = XmlDocument::parse(block)?;
    Ok(doc
        .children(doc.root)
        .filter(|&i| doc.elements[i].name == tag)
        .map(|i| doc.elements[i].clone())
        .collect())
}
pub fn replace(block: &str, start: usize, end: usize, value: &str) -> String {
    format!("{}{}{}", &block[..start], value, &block[end..])
}
pub fn expand(block: &str) -> Result<String> {
    let doc = XmlDocument::parse(block)?;
    let root = &doc.elements[doc.root];
    if !root.self_closing {
        return Ok(block.into());
    }
    let slash = block[..root.end]
        .rfind('/')
        .ok_or("Malformed empty element")?;
    Ok(format!(
        "{}></{}>{}",
        &block[..slash],
        root.name,
        &block[root.end..]
    ))
}
pub fn remove_child(block: &str, tag: &str) -> Result<String> {
    Ok(if let Some(n) = child(block, tag)? {
        replace(block, n.start, n.end, "")
    } else {
        block.into()
    })
}
pub fn insert_child(block: &str, tag: &str, xml: &str, order: &[&str]) -> Result<String> {
    let doc = XmlDocument::parse(block)?;
    let root = &doc.elements[doc.root];
    if root.self_closing {
        return Err(format!("Invalid parent block while writing {tag}."));
    }
    let index = order
        .iter()
        .position(|&t| t == tag)
        .map(|i| i + 1)
        .unwrap_or(0);
    let before = order[index..]
        .iter()
        .find_map(|tag| doc.child(doc.root, tag).map(|id| doc.elements[id].start))
        .unwrap_or(root.close_start);
    Ok(replace(block, before, before, xml))
}
pub fn scalar(
    block: &str,
    tag: &str,
    value: Option<&Value>,
    cdata: bool,
    insert: bool,
    order: &[&str],
) -> Result<String> {
    let Some(value) = value.filter(|v| !v.is_null()) else {
        return Ok(block.into());
    };
    let text = js_string(value);
    let encoded = if cdata {
        wrap_cdata(&text)
    } else {
        escape_text(&text)
    };
    let Some(node) = child(block, tag)? else {
        return if insert {
            insert_child(block, tag, &format!("<{tag}>{encoded}</{tag}>"), order)
        } else {
            Ok(block.into())
        };
    };
    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    let source = scalar_text(&node.text);
    if source == normalized
        || value.is_number()
            && !source.trim().is_empty()
            && js_number(&Value::String(source)) == js_number(value)
    {
        return Ok(block.into());
    }
    if node.self_closing {
        let opened = expand(&block[node.start..node.end])?;
        let at = opened.rfind("</").unwrap();
        return Ok(replace(
            block,
            node.start,
            node.end,
            &replace(&opened, at, at, &encoded),
        ));
    }
    Ok(replace(block, node.open_end, node.close_start, &encoded))
}
pub fn patch_child<F>(block: &str, tag: &str, patch: F) -> Result<String>
where
    F: FnOnce(&str) -> Result<String>,
{
    let Some(node) = child(block, tag)? else {
        return Ok(block.into());
    };
    if node.self_closing {
        return Ok(block.into());
    }
    let next = patch(&block[node.start..node.end])?;
    Ok(replace(block, node.start, node.end, &next))
}
pub fn first_object<F>(block: &str, patch: F) -> Result<String>
where
    F: FnOnce(&str) -> Result<String>,
{
    patch_child(block, "Data", |data| patch_child(data, "Object", patch))
}

pub fn attribute(block: &str, name: &str) -> Result<Option<String>> {
    let doc = XmlDocument::parse(block)?;
    Ok(doc.elements[doc.root]
        .attributes
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case(name))
        .map(|(_, v)| v.clone()))
}
pub fn escape_attribute(value: &str, quote: char) -> String {
    let s = value
        .replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    if quote == '\'' {
        s.replace('\'', "&apos;")
    } else {
        s
    }
}
pub fn set_attribute(
    block: &str,
    name: &str,
    value: Option<&str>,
    only_existing: bool,
) -> Result<String> {
    let doc = XmlDocument::parse(block)?;
    let node = &doc.elements[doc.root];
    let open = &block[node.start..node.open_end];
    let bytes = open.as_bytes();
    let mut i = 1;
    while i < bytes.len() && !bytes[i].is_ascii_whitespace() && !matches!(bytes[i], b'>' | b'/') {
        i += 1;
    }
    while i < bytes.len() {
        let whitespace = i;
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let start = i;
        while i < bytes.len()
            && !bytes[i].is_ascii_whitespace()
            && !matches!(bytes[i], b'=' | b'>' | b'/')
        {
            i += 1;
        }
        if start == i {
            break;
        }
        let key = &open[start..i];
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if bytes.get(i) != Some(&b'=') {
            break;
        }
        i += 1;
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let quote = bytes[i];
        i += 1;
        let value_start = i;
        while i < bytes.len() && bytes[i] != quote {
            i += 1;
        }
        let value_end = i;
        i += 1;
        if key.eq_ignore_ascii_case(name) {
            return Ok(match value {
                Some(value) => replace(
                    block,
                    node.start + value_start,
                    node.start + value_end,
                    &escape_attribute(value, quote as char),
                ),
                None => replace(block, node.start + whitespace, node.start + i, ""),
            });
        }
    }
    let Some(value) = value else {
        return Ok(block.into());
    };
    if only_existing {
        return Ok(block.into());
    }
    let mut at = node.open_end - 1;
    if node.self_closing {
        at = block[node.start..at].rfind('/').unwrap() + node.start;
    } else {
        while at > node.start && block.as_bytes()[at - 1].is_ascii_whitespace() {
            at -= 1;
        }
    }
    Ok(replace(
        block,
        at,
        if node.self_closing {
            at
        } else {
            node.open_end - 1
        },
        &format!(" {name}=\"{}\"", escape_attribute(value, '"')),
    ))
}

pub fn numeric_max(value: &Value) -> bool {
    if value.is_null() || js_string(value).trim().is_empty() {
        return false;
    }
    let n = js_number(value);
    n.is_finite() && n >= 0.0 && n.fract() == 0.0 && n <= 9_007_199_254_740_991.0
}
pub fn optional_scalar(
    block: &str,
    tag: &str,
    value: Option<&Value>,
    cdata: bool,
    omit_zero: bool,
    omit_empty: bool,
    order: &[&str],
) -> Result<String> {
    let Some(value) = value else {
        return Ok(block.into());
    };
    let range = child(block, tag)?;
    let source_text = range.as_ref().map(|n| scalar_text(&n.text));
    let source = source_text.as_deref();
    if tag == "MaxNoOfChars"
        && value.is_null()
        && source.is_some_and(|s| !numeric_max(&Value::String(s.into())))
    {
        return Ok(block.into());
    }
    let desired = (!value.is_null()).then(|| js_string(value));
    if source == desired.as_deref() {
        return Ok(block.into());
    }
    if value.is_number()
        && source.is_some_and(|s| {
            !s.is_empty() && js_number(&Value::String(s.into())) == js_number(value)
        })
    {
        return Ok(block.into());
    }
    if value.is_null()
        || omit_zero && js_number(value) == 0.0
        || omit_empty && js_string(value).is_empty()
    {
        return remove_child(block, tag);
    }
    scalar(block, tag, Some(value), cdata, true, order)
}
