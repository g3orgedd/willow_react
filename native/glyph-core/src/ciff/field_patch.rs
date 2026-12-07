use super::{lossless::*, writer};
use serde_json::{json, Value};

pub fn optional_attributes(block: &str, data: &Value) -> Result<String> {
    let mut result = block.to_string();
    for (name, key) in [
        ("Static", "staticAttr"),
        ("Parse", "parseAttr"),
        ("Reference", "referenceAttr"),
    ] {
        let Some(value) = data.get(key) else {
            continue;
        };
        if value.as_str() == attribute(&result, name)?.as_deref() && !value.is_null() {
            continue;
        }
        let value = (!value.is_null()).then(|| js_string(value));
        result = set_attribute(&result, name, value.as_deref(), false)?;
    }
    Ok(result)
}
pub fn native_properties(block: &str, data: &Value) -> Result<String> {
    let mut result = block.to_string();
    for (tag, key) in [
        ("Locale", "locale"),
        ("Calendar", "calendar"),
        ("Encryption", "encryption"),
    ] {
        let Some(value) = data.get(key) else {
            continue;
        };
        let source = child(&result, tag)?.map(|n| scalar_text(&n.text));
        let desired = (!value.is_null()).then(|| js_string(value));
        if source == desired {
            continue;
        }
        let omit = value.is_null()
            || (key == "locale" && value == "EN-GB")
            || (key == "calendar" && (js_number(value) == 1.0 || value == "CAL_GREGORIAN"))
            || (key == "encryption" && value == "");
        result = if omit {
            remove_child(&result, tag)?
        } else {
            scalar(&result, tag, Some(value), false, true, OBJECT_ORDER)?
        };
    }
    Ok(result)
}
pub fn source_data(block: &str, source: Option<&Value>) -> Result<String> {
    let Some(source) = source else {
        return Ok(block.into());
    };
    let range = child(block, "SrcData")?;
    if source.is_null() {
        return remove_child(block, "SrcData");
    }
    let Some(range) = range else {
        return insert_child(block, "SrcData", &writer::source_data(source), OBJECT_ORDER);
    };
    let original = &block[range.start..range.end];
    let mut src = original.to_string();
    if range.self_closing {
        if nonnull(source, "connStr").is_none() && nonnull(source, "srcSQL").is_none() {
            return Ok(block.into());
        }
        src = expand(&src)?;
    }
    for (tag, key) in [("ConnStr", "connStr"), ("SrcSQL", "srcSQL")] {
        let Some(value) = source.get(key) else {
            continue;
        };
        if child(&src, tag)?.map(|n| scalar_text(&n.text)).as_deref() == value.as_str() {
            continue;
        }
        if key == "connStr" && (value.is_null() || value == "") {
            src = remove_child(&src, tag)?;
        } else {
            let v = if value.is_null() {
                json!("")
            } else {
                value.clone()
            };
            src = scalar(&src, tag, Some(&v), true, true, &["ConnStr", "SrcSQL"])?;
        }
    }
    if src != original && child(&src, "SrcSQL")?.is_none() {
        src = scalar(
            &src,
            "SrcSQL",
            Some(&json!("")),
            true,
            true,
            &["ConnStr", "SrcSQL"],
        )?;
    }
    Ok(replace(block, range.start, range.end, &src))
}
pub fn text_font(block: &str, text: &Value) -> Result<String> {
    let properties = [
        ("Face", "face"),
        ("Family", "family"),
        ("Pitch", "pitch"),
        ("PitchResolution", "pitchResolution"),
        ("XMag", "xMag"),
        ("YMag", "yMag"),
        ("TTSize", "ttSize"),
        ("TxtDir", "txtDir"),
        ("CharSpace", "charSpace"),
    ];
    let has_font = properties
        .iter()
        .any(|(_, key)| nonnull(text, key).is_some());
    let has_style = nonnull(text, "bold").is_some() || nonnull(text, "italic").is_some();
    let range = child(block, "Text")?;
    if range.is_none() && !has_font && !has_style {
        return Ok(block.into());
    }
    let mut text_block = range
        .as_ref()
        .map(|n| block[n.start..n.end].to_string())
        .unwrap_or_else(|| "<Text/>".into());
    if XmlRoot::empty(&text_block)? {
        if !has_font && !has_style {
            return Ok(block.into());
        }
        text_block = expand(&text_block)?;
    }
    let font_range = child(&text_block, "Font")?;
    if font_range.is_some() || has_font {
        let mut font = font_range
            .as_ref()
            .map(|n| text_block[n.start..n.end].to_string())
            .unwrap_or_else(|| "<Font/>".into());
        if XmlRoot::empty(&font)? && has_font {
            font = expand(&font)?;
        }
        for (tag, key) in properties {
            font = scalar(&font, tag, text.get(key), tag == "Face", true, FONT_ORDER)?;
        }
        text_block = if let Some(n) = font_range {
            replace(&text_block, n.start, n.end, &font)
        } else {
            insert_child(&text_block, "Font", &font, TEXT_ORDER)?
        };
    }
    for (tag, key) in [("Bold", "bold"), ("Italic", "italic")] {
        if let Some(value) = nonnull(text, key) {
            let value = if let Some(b) = value.as_bool() {
                json!(u8::from(b))
            } else {
                value.clone()
            };
            text_block = scalar(
                &text_block,
                tag,
                Some(&value),
                false,
                js_number(&value) != 0.0,
                TEXT_ORDER,
            )?;
        }
    }
    if let Some(weight) = nonnull(text, "boldWeight") {
        text_block = patch_child(&text_block, "Bold", |bold| {
            let value = js_string(weight);
            if attribute(bold, "Weight")?.as_deref() == Some(&value) {
                Ok(bold.into())
            } else {
                set_attribute(bold, "Weight", Some(&value), false)
            }
        })?;
    }
    if let Some(n) = range {
        Ok(replace(block, n.start, n.end, &text_block))
    } else {
        insert_child(block, "Text", &text_block, FIELD_ORDER)
    }
}
struct XmlRoot;
impl XmlRoot {
    fn empty(block: &str) -> Result<bool> {
        let doc = super::xml::XmlDocument::parse(block)?;
        Ok(doc.elements[doc.root].self_closing)
    }
}

const BLOCK_ORDER: &[&str] = &["BlkW", "BlkH", "MinFontSize", "BlkJustify", "Hyphenation"];
/// Text blocks keep an independent frame and their native layout properties.
/// Patch only known direct children so future vendor extensions survive edits.
pub fn text_block(field: &str, properties: &Value) -> Result<String> {
    if !properties.is_object() { return Ok(field.into()); }
    let range = child(field, "Text")?;
    let mut text = range.as_ref().map(|n| field[n.start..n.end].to_owned())
        .unwrap_or_else(|| "<Text><Font/></Text>".into());
    if XmlRoot::empty(&text)? { text = expand(&text)?; }
    let block_range = child(&text, "Block")?;
    let mut block = block_range.as_ref().map(|n| text[n.start..n.end].to_owned())
        .unwrap_or_else(|| "<Block></Block>".into());
    if XmlRoot::empty(&block)? && ["width", "height", "minFontSize", "justification", "hyphenation"]
        .iter().any(|key| nonnull(properties, key).is_some()) { block = expand(&block)?; }
    if let Some(compatibility) = nonnull(properties, "compatibility") {
        let value = js_string(compatibility);
        if attribute(&block, "Compatibility")?.as_deref() != Some(&value) {
            block = set_attribute(&block, "Compatibility", Some(&value), false)?;
        }
    }
    for (tag, key) in [("BlkW", "width"), ("BlkH", "height"),
        ("MinFontSize", "minFontSize"), ("BlkJustify", "justification"), ("Hyphenation", "hyphenation")] {
        if let Some(value) = nonnull(properties, key) {
            let value = value.as_bool().map(|v| json!(u8::from(v))).unwrap_or_else(|| value.clone());
            block = scalar(&block, tag, Some(&value), false, true, BLOCK_ORDER)?;
        }
    }
    text = if let Some(n) = block_range { replace(&text, n.start, n.end, &block) }
        else { insert_child(&text, "Block", &block, TEXT_ORDER)? };
    if let Some(n) = range { Ok(replace(field, n.start, n.end, &text)) }
    else { insert_child(field, "Text", &text, FIELD_ORDER) }
}

const GRAPHIC_ORDER: &[&str] = &["GfxW", "GfxH", "StaticGfx", "VariableGfx", "EmbeddedGfx"];
const GRAPHIC_SETTINGS: &[&str] = &["AspectRatio", "ResizeFrame", "LogoReferencePrinter"];
fn graphic_subtype(graphic: &Value) -> &'static str {
    if graphic["embedded"] == true { "EmbeddedGfx" }
    else if graphic["static"] == false { "VariableGfx" }
    else { "StaticGfx" }
}
/// The bitmap is a data-object value (path or ##ASCII## bytes), not text/font
/// content. Source ranges preserve all unrecognised graphic extensions.
fn graphic_block(block: &str, graphic: &Value, new: bool) -> Result<String> {
    let mut result = block.to_owned();
    for (tag, key) in [("GfxW", "width"), ("GfxH", "height")] {
        result = scalar(&result, tag, graphic.get(key), false, new, GRAPHIC_ORDER)?;
    }
    let subtype = graphic_subtype(graphic);
    let existing = ["StaticGfx", "VariableGfx", "EmbeddedGfx"].iter()
        .find_map(|tag| child(&result, tag).ok().flatten().map(|range| (*tag, range)));
    if new || existing.is_some() {
        let mut settings = existing.as_ref().filter(|(tag, _)| *tag == subtype)
            .map(|(_, range)| result[range.start..range.end].to_owned())
            .unwrap_or_else(|| format!("<{subtype}/>"));
        for (tag, key, default) in [
            ("AspectRatio", "aspectRatio", 1.0),
            ("ResizeFrame", "resizeFrame", 0.0),
            ("LogoReferencePrinter", "logoReferencePrinter", 0.0),
        ] {
            let value = graphic.get(key).filter(|value| !value.is_null());
            let create = value.is_some_and(|value| js_number(value) != default);
            if create && XmlRoot::empty(&settings)? { settings = expand(&settings)?; }
            settings = scalar(&settings, tag, value, false, create, GRAPHIC_SETTINGS)?;
        }
        result = if let Some((_, range)) = existing {
            replace(&result, range.start, range.end, &settings)
        } else { insert_child(&result, subtype, &settings, GRAPHIC_ORDER)? };
    }
    Ok(result)
}

pub fn src_field(block: &str, segment: &Value) -> Result<String> {
    let Some(value) = segment.get("srcField") else {
        return Ok(block.into());
    };
    let range = child(block, "SrcField")?;
    if !truthy(value) {
        return remove_child(block, "SrcField");
    }
    let Some(range) = range else {
        return insert_child(
            block,
            "SrcField",
            &writer::source_field(segment),
            OBJECT_ORDER,
        );
    };
    let mut source = block[range.start..range.end].to_string();
    let name = js_string(value);
    if attribute(&source, "SrcFieldName")?.as_deref() != Some(&name) {
        source = set_attribute(&source, "SrcFieldName", Some(&name), false)?;
    }
    let props = [
        ("StartChar", "startChar"),
        ("NoOfChars", "noOfChars"),
        ("SelectMode", "selectMode"),
    ];
    if XmlRoot::empty(&source)?
        && props
            .iter()
            .any(|(_, key)| nonnull(segment, key).is_some_and(|v| js_number(v) != 0.0))
    {
        source = expand(&source)?;
    }
    if !XmlRoot::empty(&source)? {
        for (tag, key) in props {
            source = optional_scalar(
                &source,
                tag,
                segment.get(key),
                false,
                true,
                false,
                &["StartChar", "NoOfChars", "SelectMode"],
            )?;
        }
    }
    Ok(replace(block, range.start, range.end, &source))
}

fn qr_properties(source: &str, barcode: &Value) -> Result<String> {
    let order = &["Mag", "MagRnd", "BcH", "HR", "CheckDigit", "QuietMargin", "XOffSet", "BarcodePrinting", "QR"];
    let mut result = scalar(source, "BcH", barcode.get("bcH"), false, true, order)?;
    let quiet = &barcode["quietMargin"];
    result = scalar(&result, "QuietMargin", Some(quiet), false, js_number(quiet) != 1.0, order)?;
    let Some(node) = child(&result, "QR")? else { return Ok(result) };
    let mut settings = result[node.start..node.end].to_owned();
    let doc = super::xml::XmlDocument::parse(&settings)?;
    let before = super::parser::qr_settings(&doc, Some(doc.root));
    let qr = &barcode["qr"];
    let order = &["ModuleSize", "QRVersion", "QRErrorLevel", "QRMirror"];
    for (tag, key) in order.iter().zip(["moduleSize", "version", "errorLevel", "mirror"]) {
        let Some(value) = nonnull(qr, key) else { continue };
        if !before[key].is_null() && js_number(value) == js_number(&before[key]) { continue; }
        let encoded = match key {
            "version" if js_number(value) == 0.0 => json!("AUTO"),
            "errorLevel" => {
                let level = js_number(value);
                if level.fract() != 0.0 || !(0.0..=3.0).contains(&level) {
                    return Err("Invalid QR error correction level".into());
                }
                json!(["L", "M", "Q", "H"][level as usize])
            }
            _ => value.clone(),
        };
        settings = scalar(&expand(&settings)?, tag, Some(&encoded), false, true, order)?;
    }
    Ok(replace(&result, node.start, node.end, &settings))
}

fn code128_properties(source: &str, barcode: &Value) -> Result<String> {
    let code = &barcode["code128"];
    let mut result = source.to_owned();
    let order = &["Mag","MagRnd","BcH","HR","CheckDigit","QuietMargin","XOffSet","BarcodePrinting","Code128"];
    for (tag, value) in [("Mag",&code["mag"]),("BcH",&barcode["bcH"]),("CheckDigit",&code["checkDigit"]),("QuietMargin",&barcode["quietMargin"])] {
        let insert = tag != "QuietMargin" || js_number(value) != 1.0;
        result = scalar(&result, tag, Some(value), false, insert, order)?;
    }
    let hr = &code["hr"];
    let hr_fields = [("HRDisplayed", "displayed"), ("HRPos", "position"), ("HRPrintCheckDigit", "printCheckDigit")];
    let font_fields = [("Face", "face"), ("Family", "family"), ("Pitch", "pitch")];
    let has_font = font_fields.iter().any(|(_, key)| nonnull(hr, key).is_some());
    if has_font || hr_fields.iter().any(|(_, key)| nonnull(hr, key).is_some()) {
        let hr_order = &["HRDisplayed", "HRPos", "HRFont", "HRPrintCheckDigit"];
        let range = child(&result, "HR")?;
        let mut block = match &range {
            Some(node) => expand(&result[node.start..node.end])?,
            None => String::from("<HR><HRFont/></HR>"),
        };
        if range.as_ref().is_some_and(|node| node.self_closing) || (has_font && child(&block, "HRFont")?.is_none()) {
            block = insert_child(&block, "HRFont", "<HRFont/>", hr_order)?;
        }
        for (tag, key) in hr_fields {
            // A missing HRDisplayed means off. Retain explicit source values.
            let insert = key != "displayed" || hr[key].as_f64() != Some(0.0);
            block = scalar(&block, tag, hr.get(key), false, insert, hr_order)?;
        }
        if has_font {
            if let Some(node) = child(&block, "HRFont")? {
                let mut font = expand(&block[node.start..node.end])?;
                for (tag, key) in font_fields {
                    font = scalar(&font, tag, hr.get(key), tag == "Face", true, FONT_ORDER)?;
                }
                block = replace(&block, node.start, node.end, &font);
            }
        }
        result = if let Some(node) = range {
            replace(&result, node.start, node.end, &block)
        } else {
            insert_child(&result, "HR", &block, order)?
        };
    }
    let features = [("BearerBars", "bearerBars"), ("BearerBox", "bearerBox"), ("HGauge", "hGauge"),
        ("BearerSize", "bearerSize"), ("QMSize", "qmSize"), ("ManualCode128Encoding", "manualEncoding")];
    let feature_order = &["BearerBars", "BearerBox", "HGauge", "ThickThinRatio", "IntelligentEan128", "BearerSize", "QMSize", "LegacyC128Enc", "ManualCode128Encoding", "CorrectCheckDigit"];
    if let Some(node) = child(&result, "Code128")? {
        let should_insert = |key| nonnull(code, key).is_some_and(|value| {
            !matches!(key, "bearerBars" | "bearerBox" | "hGauge") || js_number(value) != 0.0
        });
        if features.iter().any(|(_, key)| should_insert(key)) || (!node.self_closing && features.iter().any(|(_, key)| nonnull(code, key).is_some())) {
            let mut subtype = expand(&result[node.start..node.end])?;
            for (tag, key) in features {
                subtype = scalar(&subtype, tag, code.get(key), false, should_insert(key), feature_order)?;
            }
            result = replace(&result, node.start, node.end, &subtype);
        }
    }
    Ok(result)
}
pub fn datamatrix_object(block: &str, segment: &Value) -> Result<String> {
    let mut result = expand(block)?;
    result = scalar(
        &result,
        "DataType",
        Some(nonnull(segment, "dataType").unwrap_or(&json!(5))),
        false,
        true,
        OBJECT_ORDER,
    )?;
    result = optional_scalar(
        &result,
        "Default",
        segment.get("defaultValue"),
        true,
        false,
        true,
        OBJECT_ORDER,
    )?;
    result = optional_attributes(&result, segment)?;
    result = native_properties(&result, segment)?;
    result = optional_scalar(
        &result,
        "MaxNoOfChars",
        segment.get("maxChars"),
        false,
        true,
        false,
        OBJECT_ORDER,
    )?;
    let fixed = child(&result, "FixedLen")?.is_some();
    if segment["fixedLen"] == true && !fixed {
        result = insert_child(
            &result,
            "FixedLen",
            &writer::fixed_length(segment),
            OBJECT_ORDER,
        )?;
    }
    if segment["fixedLen"] == false && fixed {
        result = remove_child(&result, "FixedLen")?;
    }
    result = src_field(&result, segment)?;
    source_data(&result, segment.get("srcData"))
}
pub fn datamatrix_objects(block: &str, segments: &[Value], rebuild: bool) -> Result<String> {
    let Some(data) = child(block, "Data")? else {
        return Ok(block.into());
    };
    let mut source = block[data.start..data.end].to_string();
    if rebuild {
        source = expand(&source)?;
    }
    let ranges = children(&source, "Object")?;
    let original = ranges
        .iter()
        .map(|range| source[range.start..range.end].to_string())
        .collect::<Vec<_>>();
    if !rebuild {
        let mut patched = source.clone();
        for (index, range) in ranges.iter().enumerate().rev() {
            let segment = segments
                .iter()
                .find(|s| s["sourceObjectIndex"].as_u64() == Some(index as u64))
                .or_else(|| {
                    segments
                        .get(index)
                        .filter(|s| s.get("sourceObjectIndex").is_none_or(Value::is_null))
                });
            if let Some(segment) = segment {
                patched = replace(
                    &patched,
                    range.start,
                    range.end,
                    &datamatrix_object(&original[index], segment)?,
                );
            }
        }
        return Ok(replace(block, data.start, data.end, &patched));
    }
    let mut used = std::collections::HashSet::new();
    let mut objects = Vec::new();
    for (index, segment) in segments.iter().enumerate() {
        let identity = segment.get("sourceObjectIndex");
        let mut selected = identity
            .and_then(Value::as_u64)
            .map(|i| i as usize)
            .filter(|i| *i < original.len() && !used.contains(i));
        if identity.is_none() {
            let mut matching = Vec::new();
            for (i, object) in original.iter().enumerate() {
                if used.contains(&i) {
                    continue;
                }
                let source_ref = child(object, "SrcField")?
                    .map(|n| attribute(&object[n.start..n.end], "SrcFieldName"))
                    .transpose()?
                    .flatten();
                let data_type = child(object, "DataType")?.map(|n| n.text);
                let default = child(object, "Default")?
                    .map(|n| n.text)
                    .unwrap_or_default();
                let target_ref = nonnull(segment, "srcField").map(js_string);
                if source_ref == target_ref
                    && js_number(&data_type.map(Value::String).unwrap_or(Value::Null))
                        == js_number(nonnull(segment, "dataType").unwrap_or(&json!(5)))
                    && (source_ref.is_some()
                        || default
                            == nonnull(segment, "defaultValue")
                                .map(js_string)
                                .unwrap_or_default())
                {
                    matching.push(i);
                }
            }
            if matching.len() == 1 {
                selected = Some(matching[0]);
            }
        }
        if let Some(selected) = selected {
            used.insert(selected);
            let mut object = datamatrix_object(&original[selected], segment)?;
            let source_index = attribute(&object, "Index")?;
            if index == 0 {
                if source_index
                    .as_ref()
                    .is_some_and(|v| js_number(&json!(v)) != 0.0)
                {
                    object = set_attribute(&object, "Index", None, true)?;
                }
            } else if source_index
                .as_ref()
                .is_none_or(|v| js_number(&json!(v)) != index as f64)
            {
                object = set_attribute(&object, "Index", Some(&index.to_string()), false)?;
            }
            objects.push(object);
        } else {
            objects.push(writer::datamatrix_object(segment, index));
        }
    }
    let mut output = String::new();
    let mut cursor = 0;
    for (index, range) in ranges.iter().enumerate() {
        output += &source[cursor..range.start];
        output += objects.get(index).map(String::as_str).unwrap_or("");
        cursor = range.end;
    }
    output += &source[cursor..];
    if objects.len() > ranges.len() {
        let at = output
            .rfind("</Data>")
            .ok_or("Data closing tag is missing")?;
        output = replace(&output, at, at, &objects[ranges.len()..].join(""));
    }
    Ok(replace(block, data.start, data.end, &output))
}

pub fn wants_var(field: &Value) -> bool {
    let data = &field["data"];
    if field["fldType"] == "FixedText" {
        if data["textEntryMode"] == "user" {
            return true;
        }
        if data["textEntryMode"] == "fixed" {
            return false;
        }
        if let Some(has) = data["hasVarText"].as_bool() {
            return has;
        }
        return data["staticAttr"] == "0"
            && (nonnull(data, "userEnterData").is_some_and(|v| v != "")
                || nonnull(data, "mask").is_some_and(|v| v != ""));
    }
    nonnull(data, "userEnterData").is_some_and(|v| v != "")
        || nonnull(data, "mask").is_some_and(|v| v != "")
}
fn max_chars(block: &str, value: &Value) -> Result<String> {
    let range = child(block, "MaxNoOfChars")?;
    let source = range
        .as_ref()
        .filter(|n| !n.self_closing)
        .map(|n| json!(n.text));
    if !numeric_max(value) {
        return if source.as_ref().is_some_and(numeric_max) {
            remove_child(block, "MaxNoOfChars")
        } else {
            Ok(block.into())
        };
    }
    if source
        .as_ref()
        .is_some_and(|s| numeric_max(s) && js_number(s) == js_number(value))
    {
        return Ok(block.into());
    }
    scalar(
        block,
        "MaxNoOfChars",
        Some(&json!(js_number(value))),
        false,
        true,
        OBJECT_ORDER,
    )
}

pub fn existing(
    block: &str,
    field: &Value,
    calculated: &str,
    module: Option<f64>,
    bch: Option<f64>,
) -> Result<String> {
    let source_type = child(block, "FldType")?.map(|n| n.text);
    let mut output = set_attribute(block, "Name", field["name"].as_str(), true)?;
    output = scalar(
        &output,
        "FldType",
        field.get("fldType"),
        false,
        false,
        FIELD_ORDER,
    )?;
    for (tag, key) in [("X", "x"), ("Y", "y"), ("W", "w"), ("H", "h")] {
        output = scalar(
            &output,
            tag,
            field["geom"].get(key),
            false,
            false,
            FIELD_ORDER,
        )?;
    }
    output = scalar(&output, "Ln", field.get("ln"), false, true, FIELD_ORDER)?;
    let orientation = field["orientation"]
        .as_i64()
        .filter(|v| [90, 180, 270].contains(v))
        .unwrap_or(0);
    output = scalar(
        &output,
        "Orientation",
        Some(&json!(orientation)),
        false,
        orientation != 0,
        FIELD_ORDER,
    )?;
    if !truthy(&field["printed"]) {
        output = scalar(
            &output,
            "Displayed",
            Some(&json!(0)),
            false,
            true,
            FIELD_ORDER,
        )?;
    } else if child(&output, "Displayed")?.is_some_and(|n| !n.self_closing && n.text.trim() == "0")
    {
        output = remove_child(&output, "Displayed")?;
    }
    let calculated: String = calculated
        .chars()
        .filter(|&c| matches!(c, '\t' | '\n' | '\r') || c >= ' ')
        .collect();
    output = scalar(
        &output,
        "CalcData",
        Some(&json!(calculated)),
        true,
        !calculated.is_empty(),
        FIELD_ORDER,
    )?;
    if let Some(logged) = field.get("loggedField") {
        if logged == "Not Logged" {
            output = remove_child(&output, "LoggedField")?;
        } else {
            let value = if logged.is_null() {
                json!("")
            } else {
                logged.clone()
            };
            output = scalar(
                &output,
                "LoggedField",
                Some(&value),
                false,
                true,
                FIELD_ORDER,
            )?;
        }
    }
    let is_qr = field["barcode"]["qr"].is_object();
    if is_qr || field["barcode"]["code128"].is_object() {
        let data = &field["data"];
        if let Some(segments) = data["code128Segments"].as_array() {
            output = datamatrix_objects(&output, segments, truthy(&data["code128StructureDirty"]))?;
        } else if !truthy(&data["hasMultipleDataObjects"]) {
            output = first_object(&output, |object| {
                let value = &data["defaultValue"];
                let object = scalar(object, "DataType", data.get("dataType"), false, true, OBJECT_ORDER)?;
                let object = scalar(&object, "Default", Some(value), true, truthy(value), OBJECT_ORDER)?;
                if is_qr {
                    if let Some(node) = child(&object, "SrcField")? {
                        // The QR inspector leaves imported slices untouched. Renaming a
                        // source changes only its name, including in vendor-extended nodes.
                        let source = &object[node.start..node.end];
                        if attribute(source, "SrcFieldName")?.as_deref() == data["srcField"].as_str() {
                            return Ok(object);
                        }
                        return src_field(&object, &json!({"srcField":data["srcField"]}));
                    }
                }
                src_field(&object, data)
            })?;
        }
        let patch = if is_qr { qr_properties } else { code128_properties };
        return patch_child(&output, "Barcode", |b| patch(b, &field["barcode"]));
    }
    if field["fldType"] == "Barcode" && !field["barcode"]["dataMatrix"].is_null() {
        let barcode = &field["barcode"];
        let dm = &barcode["dataMatrix"];
        let height = bch.ok_or("DataMatrix BcH is missing")?;
        output = patch_child(&output, "Barcode", |b| {
            let mut b = scalar(
                b,
                "BcH",
                Some(&json!(super::counter::number_string(height))),
                false,
                true,
                &["BcH", "HR", "QuietMargin", "DataMatrix"],
            )?;
            if let Some(quiet) = nonnull(barcode, "quietMargin") {
                b = scalar(
                    &b,
                    "QuietMargin",
                    Some(&json!(js_string(quiet))),
                    false,
                    true,
                    &["BcH", "HR", "QuietMargin", "DataMatrix"],
                )?;
            }
            Ok(b)
        })?;
        output = patch_child(&output, "Barcode", |b| {
            patch_child(b, "DataMatrix", |matrix| {
                let mut result = matrix.to_string();
                if let Some(module) = module {
                    let source = child(&result, "ModuleSize")?;
                    let equivalent = source
                        .as_ref()
                        .and_then(|n| super::geometry::parse_module_size(&n.text))
                        .is_some_and(|v| (v - module).abs() < 1e-9);
                    if !equivalent {
                        if let Some(source) = source {
                            if !source.self_closing
                                && &result[source.start..source.open_end] == "<ModuleSize>"
                            {
                                result = replace(
                                    &result,
                                    source.open_end,
                                    source.close_start,
                                    &((module * 100.0 + 0.5).floor() as i64).to_string(),
                                );
                            }
                        }
                    }
                }
                if let Some(source) = child(&result, "SymbolSize")? {
                    let symbol = normalize_symbol(
                        nonnull(dm, "symbolSize")
                            .map(js_string)
                            .as_deref()
                            .unwrap_or(""),
                    );
                    if normalize_symbol(&source.text) != symbol
                        && !source.self_closing
                        && &result[source.start..source.open_end] == "<SymbolSize>"
                    {
                        result = replace(&result, source.open_end, source.close_start, &symbol);
                    }
                }
                Ok(result)
            })
        })?;
        return datamatrix_objects(
            &output,
            dm["segments"]
                .as_array()
                .ok_or("DataMatrix segments are missing")?,
            truthy(&dm["structureDirty"]),
        );
    }
    let data = &field["data"];
    output = first_object(&output, |object| {
        let mut object = scalar(
            object,
            "DataType",
            data.get("dataType"),
            false,
            false,
            FIELD_ORDER,
        )?;
        object = scalar(
            &object,
            "Default",
            Some(nonnull(data, "defaultValue").unwrap_or(&json!(""))),
            true,
            false,
            FIELD_ORDER,
        )?;
        object = optional_attributes(&object, data)?;
        object = native_properties(&object, data)?;
        source_data(&object, data.get("srcData"))
    })?;
    if field["fldType"] == "FixedText" {
        output = first_object(&output, |object| {
            let has = child(object, "VarText")?.is_some();
            let want = wants_var(field);
            if !want && has {
                remove_child(object, "VarText")
            } else if want && !has {
                insert_child(
                    object,
                    "VarText",
                    &writer::variable_text(data),
                    OBJECT_ORDER,
                )
            } else {
                Ok(object.into())
            }
        })?;
    }
    output = first_object(&output, |object| {
        patch_child(object, "VarText", |v| {
            let v = scalar(
                v,
                "UserEnterData",
                Some(nonnull(data, "userEnterData").unwrap_or(&json!(""))),
                true,
                false,
                FIELD_ORDER,
            )?;
            scalar(
                &v,
                "Mask",
                Some(nonnull(data, "mask").unwrap_or(&json!(""))),
                true,
                false,
                FIELD_ORDER,
            )
        })
    })?;
    output = first_object(&output, |object| max_chars(object, &data["maxChars"]))?;
    output = first_object(&output, |object| {
        let has = child(object, "FixedLen")?.is_some();
        if data["fixedLen"] == true && !has {
            insert_child(object, "FixedLen", "<FixedLen/>", OBJECT_ORDER)
        } else if data["fixedLen"] != true && has {
            remove_child(object, "FixedLen")
        } else {
            Ok(object.into())
        }
    })?;
    if field["fldType"] == "CounterText" {
        output = first_object(&output, |object| {
            patch_child(object, "CounterText", |c| {
                patch_child(c, "SubCnt", |sub| {
                    let counter = &data["counter"];
                    let mut sub = sub.to_string();
                    for (tag, key, cdata) in [
                        ("NoOfChars", "noOfChars", false),
                        ("StartVal", "startVal", true),
                        ("EndVal", "endVal", true),
                        ("StepSize", "stepSize", false),
                        ("ClrStCntType", "clrStCntType", false),
                    ] {
                        sub = scalar(&sub, tag, counter.get(key), cdata, false, FIELD_ORDER)?;
                    }
                    set_attribute(
                        &sub,
                        "Significance",
                        Some(
                            &nonnull(counter, "significance")
                                .map(js_string)
                                .unwrap_or_else(|| "0".into()),
                        ),
                        true,
                    )
                })
            })
        })?;
    }
    output = first_object(&output, |object| {
        let range = child(object, "OffsetDate")?;
        if field["fldType"] == "OffsetDateText" && truthy(&data["offsetRef"]) {
            let reference = js_string(&data["offsetRef"]);
            if let Some(n) = range {
                let changed = set_attribute(
                    &object[n.start..n.end],
                    "SrcOffset",
                    Some(&reference),
                    false,
                )?;
                Ok(replace(object, n.start, n.end, &changed))
            } else {
                insert_child(
                    object,
                    "OffsetDate",
                    &format!(
                        "<OffsetDate SrcOffset=\"{}\"/>",
                        escape_attribute(&reference, '"')
                    ),
                    OBJECT_ORDER,
                )
            }
        } else if let Some(n) = range {
            let source = attribute(&object[n.start..n.end], "SrcOffset")?;
            if source_type.as_deref() != field["fldType"].as_str()
                || source.is_some() && nonnull(data, "offsetRef").is_none()
            {
                Ok(replace(object, n.start, n.end, ""))
            } else {
                Ok(object.into())
            }
        } else {
            Ok(object.into())
        }
    })?;
    if field["graphic"].is_object() {
        patch_child(&output, "Graphic", |block| graphic_block(block, &field["graphic"], false))
    } else {
        text_block(&text_font(&output, &field["text"])?, &field["block"])
    }
}
pub fn normalize_symbol(value: &str) -> String {
    let value = value.trim();
    if value.is_empty() {
        "22X22".into()
    } else if value.eq_ignore_ascii_case("auto") {
        "Auto".into()
    } else {
        value.to_uppercase()
    }
}

fn text_properties(field: &Value) -> Value {
    let mut text = field
        .get("text")
        .filter(|v| v.is_object())
        .cloned()
        .unwrap_or_else(|| json!({}));
    let pitch_value = |value: Option<&Value>| {
        value
            .filter(|v| !v.is_null() && *v != "")
            .map(js_number)
            .map(|n| (n + 0.5).floor())
            .filter(|n| n.is_finite() && *n > 0.0)
    };
    let inferred = field["geom"]["h"]
        .as_f64()
        .filter(|v| v.is_finite() && *v > 0.0)
        .map(|h| (h / 100.0 / 0.4 + 0.5).floor())
        .filter(|v| *v > 0.0);
    text["pitch"] = json!(pitch_value(text.get("pitch"))
        .or_else(|| pitch_value(text.get("defaultPitch")))
        .or(inferred)
        .unwrap_or(10.0));
    for (key, value) in [
        ("face", json!("Arial")),
        ("family", json!(32)),
        ("pitch", json!(13)),
        ("pitchResolution", json!(1)),
        ("xMag", json!(100)),
        ("yMag", json!(100)),
        ("ttSize", json!(1)),
        ("txtDir", json!(0)),
        ("charSpace", json!(0)),
    ] {
        if let Some(source) = nonnull(&text, key) {
            if if value.is_number() {
                js_number(source) == js_number(&value)
            } else {
                source == &value
            } {
                text.as_object_mut().unwrap().remove(key);
            }
        }
    }
    if text["family"] == "Swiss" {
        text.as_object_mut().unwrap().remove("family");
    }
    if text["txtDir"] == "LeftToRight" {
        text.as_object_mut().unwrap().remove("txtDir");
    }
    text
}
fn new_counter(data: &Value) -> Result<String> {
    let counter = &data["counter"];
    let chars = nonnull(counter, "noOfChars").cloned().unwrap_or(json!(4));
    let start = nonnull(counter, "startVal")
        .map(js_string)
        .unwrap_or_else(|| "1".into());
    let end = nonnull(counter, "endVal")
        .map(js_string)
        .unwrap_or(super::counter::number_string(super::counter::maximum(
            Some(&chars),
        )?));
    let step = nonnull(counter, "stepSize").cloned().unwrap_or(json!(1));
    Ok(format!("<CounterText><SubCnt Significance=\"{}\"><NoOfChars>{}</NoOfChars>{}{}{}<ClrStCntType>{}</ClrStCntType></SubCnt></CounterText>",escape_attribute(&nonnull(counter,"significance").map(js_string).unwrap_or_else(||"0".into()),'"'),super::xml::escape_text(&js_string(&chars)),
        if start!="0"{format!("<StartVal>{}</StartVal>",super::xml::wrap_cdata(&start))}else{String::new()},if end!="9999"{format!("<EndVal>{}</EndVal>",super::xml::wrap_cdata(&end))}else{String::new()},if js_number(&step)!=1.0{format!("<StepSize>{}</StepSize>",super::xml::escape_text(&js_string(&step)))}else{String::new()},super::xml::escape_text(&nonnull(counter,"clrStCntType").map(js_string).unwrap_or_default())))
}
pub fn new_field(
    field: &Value,
    calculated: &str,
    module: Option<f64>,
    bch: Option<f64>,
) -> Result<String> {
    let kind = field["fldType"].as_str().unwrap_or("");
    let mut open = format!(
        "<Field Name=\"{}\"><FldType>{kind}</FldType>",
        escape_attribute(
            &nonnull(field, "name").map(js_string).unwrap_or_default(),
            '"'
        )
    );
    let barcode = &field["barcode"];
    let dm = &barcode["dataMatrix"];
    let is_dm = kind == "Barcode" && !dm.is_null();
    let is_code128 = kind == "Barcode" && barcode["code128"].is_object();
    if is_code128 {
        open += &format!("<CLSID>{}</CLSID>", super::xml::escape_text(
            barcode["clsid"].as_str().filter(|v| !v.is_empty()).unwrap_or("{43C2458C-D5B0-11D4-800A-005004D10645}")));
    }
    let is_qr = kind == "Barcode" && barcode["qr"].is_object();
    if is_dm || is_qr {
        open += &format!(
            "<CLSID>{}</CLSID>",
            nonnull(barcode, "clsid")
                .map(js_string)
                .unwrap_or_else(|| "{7A4AA4CF-F5CD-11D4-8DAE-0050DAFE8A9F}".into())
        );
    }
    if field["graphic"].is_object() {
        open += &format!("<CLSID>{}</CLSID>", super::xml::escape_text(
            field["graphic"]["clsid"].as_str().filter(|value| !value.is_empty())
                .unwrap_or("{6AE09851-D80F-11D4-8DAE-0050DAFE8A9F}")));
    }
    if field["block"].is_object() {
        open += &format!("<CLSID>{}</CLSID>", super::xml::escape_text(
            field["block"]["clsid"].as_str().filter(|value| !value.is_empty())
                .unwrap_or("{9A1D9CED-4EA5-11D5-8DAE-0050DAFE8A9F}")));
    }
    if !truthy(&field["printed"]) {
        open += "<Displayed>0</Displayed>";
    }
    for (tag, key) in [("X", "x"), ("Y", "y"), ("W", "w"), ("H", "h")] {
        open += &format!("<{tag}>{}</{tag}>", js_string(&field["geom"][key]));
    }
    if let Some(ln) = nonnull(field, "ln") {
        if js_number(ln) != 0.0 {
            open += &format!("<Ln>{}</Ln>", js_string(ln));
        }
    }
    let orientation = field["orientation"]
        .as_i64()
        .filter(|v| [90, 180, 270].contains(v))
        .unwrap_or(0);
    if orientation != 0 {
        open += &format!("<Orientation>{orientation}</Orientation>");
    }
    let calculated: String = calculated
        .chars()
        .filter(|&c| matches!(c, '\t' | '\n' | '\r') || c >= ' ')
        .collect();
    if !calculated.is_empty() {
        open += &format!(
            "<CalcData>{}</CalcData>",
            super::xml::wrap_cdata(&calculated)
        );
    }
    if let Some(logged) = field.get("loggedField") {
        if logged != "Not Logged" {
            open += &format!(
                "<LoggedField>{}</LoggedField>",
                super::xml::escape_text(&if logged.is_null() {
                    String::new()
                } else {
                    js_string(logged)
                })
            );
        }
    }
    if is_dm {
        open += "<Data>";
        for (index, segment) in dm["segments"]
            .as_array()
            .ok_or("DataMatrix segments are missing")?
            .iter()
            .enumerate()
        {
            open += &writer::datamatrix_object(segment, index);
        }
        open += "</Data>";
        let bch = bch.ok_or("DataMatrix BcH is missing")?;
        let module = module.ok_or("DataMatrix module size is missing")?;
        open += &format!(
            "<Barcode><BcH>{}</BcH><HR><HRFont/></HR>",
            super::counter::number_string(bch)
        );
        let quiet = nonnull(barcode, "quietMargin").cloned().unwrap_or(json!(0));
        if js_number(&quiet) != 1.0 {
            open += &format!("<QuietMargin>{}</QuietMargin>", js_string(&quiet));
        }
        open += "<DataMatrix>";
        let module = (module * 100.0 + 0.5).floor();
        if module != 100.0 {
            open += &format!(
                "<ModuleSize>{}</ModuleSize>",
                super::counter::number_string(module)
            );
        }
        let symbol = normalize_symbol(
            nonnull(dm, "symbolSize")
                .map(js_string)
                .as_deref()
                .unwrap_or(""),
        );
        if symbol != "Auto" {
            open += &format!("<SymbolSize>{symbol}</SymbolSize>");
        }
        return Ok(open + "</DataMatrix></Barcode></Field>");
    }
    let data = &field["data"];
    if is_code128 {
        if let Some(segments) = data["code128Segments"].as_array() {
            open += "<Data>";
            for (index, segment) in segments.iter().enumerate() {
                open += &writer::datamatrix_object(segment, index);
            }
            open += "</Data>";
            open += &code128_properties("<Barcode><HR><HRFont/></HR><Code128/></Barcode>", barcode)?;
            return Ok(open + "</Field>");
        }
    }
    let data_type = nonnull(data, "dataType")
        .cloned()
        .unwrap_or(json!(match kind {
            "TimeText" => 1,
            "DateText" => 2,
            "OffsetDateText" => 3,
            "CounterText" => 4,
            "Barcode" => 5,
            _ => 0,
        }));
    open += &format!(
        "<Data><Object{}><DataType>{}</DataType>{}",
        writer::object_attributes(data, 0),
        js_string(&data_type),
        writer::native_properties(data)
    );
    if let Some(max) = nonnull(data, "maxChars") {
        if js_number(max) != 0.0 {
            open += &format!("<MaxNoOfChars>{}</MaxNoOfChars>", js_string(max));
        }
    }
    open += &writer::default_value(&data["defaultValue"]);
    if data["fixedLen"] == true {
        open += &writer::fixed_length(data);
    }
    if wants_var(field) {
        open += &writer::variable_text(data);
    }
    if kind == "FixedText" && js_number(&data_type) == 6.0 && nonnull(data, "srcData").is_some() {
        open += &writer::source_data(&data["srcData"]);
    }
    open += &writer::source_field(data);
    if kind == "OffsetDateText" && js_number(&data_type) == 3.0 && truthy(&data["offsetRef"]) {
        open += &format!(
            "<OffsetDate SrcOffset=\"{}\"/>",
            escape_attribute(&js_string(&data["offsetRef"]), '"')
        );
    }
    if kind == "CounterText" {
        open += &new_counter(data)?;
    }
    open += "</Object></Data>";
    if is_qr {
        open += &qr_properties("<Barcode><HR><HRFont/></HR><QR/></Barcode>", barcode)?;
        return Ok(open + "</Field>");
    }
    if is_code128 {
        open += &code128_properties("<Barcode><HR><HRFont/></HR><Code128/></Barcode>", barcode)?;
        return Ok(open + "</Field>");
    }
    if field["graphic"].is_object() {
        open += &graphic_block("<Graphic></Graphic>", &field["graphic"], true)?;
        return Ok(open + "</Field>");
    }
    let font = text_font(
        "<Field><Text><Font/></Text></Field>",
        &text_properties(field),
    )?;
    let font = text_block(&font, &field["block"])?;
    open += font
        .strip_prefix("<Field>")
        .unwrap()
        .strip_suffix("</Field>")
        .unwrap();
    Ok(open + "</Field>")
}

pub fn dispatch(method: &str, args: &Value) -> Result<Value> {
    let block = args["block"].as_str().ok_or("Missing XML block")?;
    let result = match method {
        "existing" => existing(
            block,
            &args["field"],
            args["calculatedData"].as_str().unwrap_or(""),
            args["moduleSize"].as_f64(),
            args["bcH"].as_f64(),
        )?,
        "new" => new_field(
            &args["field"],
            args["calculatedData"].as_str().unwrap_or(""),
            args["moduleSize"].as_f64(),
            args["bcH"].as_f64(),
        )?,
        "fields" => patch_fields(block, args["fields"].as_array().ok_or("Missing fields")?)?,
        "textFont" => text_font(block, &args["text"])?,
        _ => return Err(format!("Unknown field patch operation: {method}")),
    };
    Ok(json!(result))
}

pub fn patch_fields(block: &str, fields: &[Value]) -> Result<String> {
    let doc = super::xml::XmlDocument::parse(block)?;
    let sub = doc
        .elements
        .iter()
        .find(|n| n.name == "SubImage")
        .ok_or("SubImage not found")?;
    let source = &block[sub.start..sub.end];
    let ranges = children(source, "Field")?;
    let mut by_name = std::collections::HashMap::new();
    for (index, spec) in fields.iter().enumerate() {
        if let Some(name) = nonnull(&spec["field"], "sourceName") {
            by_name.insert(js_string(name), index);
        }
    }
    let mut patched = std::collections::HashSet::new();
    let mut output = String::new();
    let mut cursor = 0;
    for range in ranges {
        output += &source[cursor..range.start];
        let original = &source[range.start..range.end];
        if let Some(index) =
            attribute(original, "Name")?.and_then(|name| by_name.get(&name).copied())
        {
            let spec = &fields[index];
            output += &existing(
                original,
                &spec["field"],
                spec["calculatedData"].as_str().unwrap_or(""),
                spec["moduleSize"].as_f64(),
                spec["bcH"].as_f64(),
            )?;
            patched.insert(index);
        }
        cursor = range.end;
    }
    output += &source[cursor..];
    let mut extra = String::new();
    for (index, spec) in fields.iter().enumerate() {
        if !patched.contains(&index) {
            extra += &new_field(
                &spec["field"],
                spec["calculatedData"].as_str().unwrap_or(""),
                spec["moduleSize"].as_f64(),
                spec["bcH"].as_f64(),
            )?;
        }
    }
    if !extra.is_empty() {
        let at = output
            .rfind("</SubImage>")
            .ok_or("SubImage closing tag is missing")?;
        output = replace(&output, at, at, &extra);
    }
    Ok(replace(block, sub.start, sub.end, &output))
}
