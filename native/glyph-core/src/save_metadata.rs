//! Lossless save metadata, offsets, reference mappings and ClSt input assembly.
use crate::{
    ciff::{
        lossless as l,
        xml::{escape_text, XmlDocument, XmlElement},
    },
    validation as v,
};
use regex::Regex;
use serde_json::{json, Value};
type Result<T> = std::result::Result<T, String>;
const SUBHEADER_ORDER: &[&str] = &[
    "ImageWidth",
    "ImageHeight",
    "MaxImageWidth",
    "MaxImageHeight",
    "XRes",
    "YRes",
    "CurrentOrientation",
];
fn val<'a>(value: &'a Value, key: &str) -> Option<&'a Value> {
    value.get(key).filter(|v| !v.is_null())
}
fn string(v: &Value) -> String {
    v::string(v)
}
fn number(v: &Value) -> f64 {
    v::number(v)
}
fn find(xml: &str, tag: &str) -> Result<Option<XmlElement>> {
    let doc = XmlDocument::parse(xml)?;
    Ok(doc.elements.iter().find(|n| n.name == tag).cloned())
}
fn direct_header(xml: &str) -> Result<XmlElement> {
    let doc = XmlDocument::parse(xml)?;
    let root = doc
        .elements
        .iter()
        .position(|n| n.name == "ImageDesign")
        .ok_or("Header not found")?;
    let result = doc
        .children(root)
        .find(|i| doc.elements[*i].name == "Header")
        .map(|i| doc.elements[i].clone())
        .ok_or_else(|| "Header not found".into());
    result
}
fn insert_before(block: &str, closing: &str, insert: &str) -> Result<String> {
    let at = block
        .rfind(closing)
        .ok_or_else(|| format!("closingTag not found: {closing}"))?;
    Ok(l::replace(block, at, at, insert))
}
fn exact_capabilities(args: &Value) -> Value {
    let model = string(&args["docMeta"]["printerModel"]);
    args["profiles"]
        .get(model.trim())
        .cloned()
        .unwrap_or(Value::Null)
}
pub fn required_values(args: &Value) -> Value {
    let sub = &args["subImage"];
    let cap = exact_capabilities(args);
    let source = number(&sub["xRes"]);
    let x = if source > 0.0 {
        format_resolution(&json!(source))
    } else {
        cap["xResText"]
            .as_str()
            .map(str::to_owned)
            .unwrap_or_else(|| format_resolution(&cap["xRes"]))
    };
    let mut result = serde_json::Map::new();
    for (tag, key, fallback) in [
        ("ImageWidth", "width", None),
        ("ImageHeight", "height", None),
        ("MaxImageWidth", "maxWidth", Some("width")),
        ("MaxImageHeight", "maxHeight", Some("height")),
    ] {
        let value = val(sub, key)
            .or_else(|| fallback.and_then(|k| val(sub, k)))
            .map(string)
            .unwrap_or_default();
        result.insert(tag.into(), json!(value));
    }
    result.insert("XRes".into(), json!(x));
    if let Some(y) = val(sub, "yRes") {
        result.insert("YRes".into(), json!(format_resolution(y)));
    }
    result.insert(
        "CurrentOrientation".into(),
        json!(val(sub, "orientation")
            .map(string)
            .unwrap_or_else(|| "0".into())),
    );
    Value::Object(result)
}
fn format_resolution(value: &Value) -> String {
    let n = number(value);
    if n.is_finite() && n > 0.0 {
        format!("{n:.6}")
    } else {
        if value.is_null() {
            "0".into()
        } else {
            string(value)
        }
    }
}
fn build_subheader(args: &Value) -> String {
    let values = required_values(args);
    let fields = SUBHEADER_ORDER
        .iter()
        .filter_map(|tag| {
            values
                .get(*tag)
                .map(|value| format!("<{tag}>{}</{tag}>", escape_text(&string(value))))
        })
        .collect::<String>();
    format!("<SubHeader FormatName=\"Default\" PrinterFormatName=\"Default\">{fields}</SubHeader>")
}
fn patch_header(xml: &str, args: &Value) -> Result<Value> {
    let header = direct_header(xml)?;
    let block = l::expand(&xml[header.start..header.end])?;
    let cap = exact_capabilities(args);
    let meta = &args["docMeta"];
    let designed = if cap.is_null() {
        string(&meta["designedFor"]).trim().to_string()
    } else {
        let mode = if string(&meta["printMode"])
            .trim()
            .eq_ignore_ascii_case("Continuous")
        {
            "Continuous"
        } else {
            "Intermittent"
        };
        format!("{} - {mode}", string(&meta["printerModel"]).trim())
    };
    let block = l::set_attribute(&block, "DesignedFor", Some(&designed), false)?;
    Ok(json!({"xml":l::replace(xml,header.start,header.end,&block),"designedFor":designed}))
}
pub fn read_clst(header: &str) -> Result<String> {
    let children = l::children(header, "ClStVersionInfo")?;
    if children.len() != 1 || children[0].self_closing {
        return Ok(String::new());
    }
    let node = &children[0];
    let inner = &header[node.open_end..node.close_start];
    let re = Regex::new(r"(?s)<!\[CDATA\[.*?\]\]>").unwrap();
    let rest = re.replace_all(inner, "");
    if Regex::new(r"<[^>]*>").unwrap().is_match(&rest) {
        return Ok(String::new());
    }
    Ok(v::decode_text(inner, false))
}
pub fn patch_clst(header: &str, value: &str) -> Result<String> {
    let children = l::children(header, "ClStVersionInfo")?;
    if children.len() > 1 {
        let mut output = header.to_string();
        for child in children.iter().rev() {
            output = l::replace(&output, child.start, child.end, "");
        }
        return patch_clst(&output, value);
    }
    let encoded = escape_text(value);
    let Some(node) = children.first() else {
        let at = header
            .find('>')
            .ok_or("Header opening tag not found while writing ClStVersionInfo")?
            + 1;
        return Ok(l::replace(
            header,
            at,
            at,
            &format!("<ClStVersionInfo>{encoded}</ClStVersionInfo>"),
        ));
    };
    if node.self_closing {
        let block = l::expand(&header[node.start..node.end])?;
        let at = block.rfind("</").unwrap();
        return Ok(l::replace(
            header,
            node.start,
            node.end,
            &l::replace(&block, at, at, &encoded),
        ));
    }
    let source = &header[node.open_end..node.close_start];
    if v::decode_text(source, true) == value
        && crate::clst::version_info::decode(source, 0, 0, None, None, false).is_ok()
    {
        return Ok(header.into());
    }
    Ok(l::replace(
        header,
        node.open_end,
        node.close_start,
        &encoded,
    ))
}
fn patch_subimage_reference(xml: &str, args: &Value) -> Result<Value> {
    let sub = find(xml, "SubImage")?.ok_or("SubImage not found")?;
    let block = &xml[sub.start..sub.end];
    let reference = val(&args["subImage"], "imageReference")
        .map(string)
        .unwrap_or_else(|| "1".into());
    let source = l::attribute(block, "ImageReference")?;
    let output = if source.is_none() && reference == "1" || source.as_deref() == Some(&reference) {
        xml.into()
    } else {
        l::replace(
            xml,
            sub.start,
            sub.end,
            &l::set_attribute(block, "ImageReference", Some(&reference), false)?,
        )
    };
    Ok(json!({"xml":output,"imageReference":reference}))
}
fn upsert(block: &str, tag: &str, value: &str, order: &[&str]) -> Result<String> {
    let Some(close) = block.rfind("</") else {
        return Err(format!("Invalid parent block while writing {tag}."));
    };
    let open = block
        .find('>')
        .ok_or_else(|| format!("Invalid parent block while writing {tag}."))?;
    if close <= open {
        return Err(format!("Invalid parent block while writing {tag}."));
    }
    if let Some(node) = l::child(block, tag)?.filter(|n| !n.self_closing) {
        return Ok(l::replace(
            block,
            node.open_end,
            node.close_start,
            &escape_text(value),
        ));
    }
    let at = order
        .iter()
        .position(|t| *t == tag)
        .map(|i| i + 1)
        .unwrap_or(0);
    let mut insert = close;
    for next in &order[at..] {
        let re = Regex::new(&format!(r"<{}(?:\s[^>]*)?>", regex::escape(next))).unwrap();
        if let Some(m) = re.find(&block[open + 1..close]) {
            insert = open + 1 + m.start();
            break;
        }
    }
    Ok(l::replace(
        block,
        insert,
        insert,
        &format!("<{tag}>{}</{tag}>", escape_text(value)),
    ))
}
fn patch_subheader(xml: &str, args: &Value) -> Result<String> {
    let sub = find(xml, "SubImage")?.ok_or("SubImage not found")?;
    let subblock = &xml[sub.start..sub.end];
    let next = if let Some(sh) = find(subblock, "SubHeader")? {
        let mut block = subblock[sh.start..sh.end].to_string();
        let values = required_values(args);
        for tag in SUBHEADER_ORDER {
            let Some(value) = values.get(*tag) else {
                continue;
            };
            let value = string(value);
            if v::text(&block, tag).is_some_and(|s| number(&json!(s)) == number(&json!(value))) {
                continue;
            }
            block = upsert(&block, tag, &value, SUBHEADER_ORDER)?;
        }
        if args["subImage"].get("yRes").is_some_and(Value::is_null) {
            block = l::remove_child(&block, "YRes")?;
        }
        l::replace(subblock, sh.start, sh.end, &block)
    } else {
        let at = subblock.find('>').ok_or("SubImage opening tag not found")? + 1;
        l::replace(subblock, at, at, &build_subheader(args))
    };
    Ok(l::replace(xml, sub.start, sub.end, &next))
}
fn map_xml(reference: &str) -> String {
    format!(
        "<Map SubIMageRef=\"{}\">{}</Map>",
        l::escape_attribute(reference, '"'),
        escape_text(reference)
    )
}
fn mapping_xml(reference: &str) -> String {
    format!("<ImageMapping>{}</ImageMapping>", map_xml(reference))
}
fn patch_mapping(xml: &str, args: &Value) -> Result<String> {
    let reference = val(&args["subImage"], "imageReference")
        .map(string)
        .unwrap_or_else(|| "1".into());
    let source = args["sourceXml"].as_str().unwrap_or("");
    let original = v::block(source, "SubImage")
        .and_then(|b| v::attribute(b, "ImageReference"))
        .unwrap_or_else(|| "1".into());
    if original == reference {
        return Ok(xml.into());
    }
    let root = find(xml, "ImageDesign")?.ok_or("ImageDesign root not found")?;
    let block = &xml[root.start..root.end];
    let output = if let Some(settings) = find(block, "GenericSettings")? {
        let settings_block = &block[settings.start..settings.end];
        let next_settings = if let Some(mapping) = find(settings_block, "ImageMapping")? {
            let mapping_block = &settings_block[mapping.start..mapping.end];
            let re = Regex::new(r"(?s)<Map\b[^>]*>.*?</Map>").unwrap();
            let target = re.find_iter(mapping_block).find(|m| {
                let candidate = m.as_str();
                v::attribute(candidate, "SubIMageRef").is_some_and(|s| s.trim() == reference)
                    || candidate
                        .find('>')
                        .zip(candidate.rfind("</Map>"))
                        .is_some_and(|(a, b)| {
                            v::decode_text(candidate[a + 1..b].trim(), false) == reference
                        })
            });
            let next_mapping = if let Some(target) = target {
                let map =
                    l::set_attribute(target.as_str(), "SubIMageRef", Some(&reference), false)?;
                let a = map
                    .find('>')
                    .ok_or("ImageMapping Map opening tag not found")?
                    + 1;
                let b = map.rfind("</Map>").unwrap();
                l::replace(
                    mapping_block,
                    target.start(),
                    target.end(),
                    &l::replace(&map, a, b, &escape_text(&reference)),
                )
            } else {
                insert_before(mapping_block, "</ImageMapping>", &map_xml(&reference))?
            };
            l::replace(settings_block, mapping.start, mapping.end, &next_mapping)
        } else {
            insert_before(
                settings_block,
                "</GenericSettings>",
                &mapping_xml(&reference),
            )?
        };
        l::replace(block, settings.start, settings.end, &next_settings)
    } else {
        insert_before(
            block,
            "</ImageDesign>",
            &format!(
                "<GenericSettings>{}</GenericSettings>",
                mapping_xml(&reference)
            ),
        )?
    };
    Ok(l::replace(xml, root.start, root.end, &output))
}
fn normalize_delta(value: &Value) -> Result<Value> {
    let mut out = serde_json::Map::new();
    for key in ["y", "m", "d"] {
        let n = val(value, key).map(number).unwrap_or(0.0);
        if !n.is_finite() || n.fract() != 0.0 {
            return Err(format!(
                "DateOffset DefaultOffset.{key} must be an integer."
            ));
        }
        out.insert(key.into(), json!(n));
    }
    Ok(Value::Object(out))
}
fn current(value: &Value) -> Value {
    json!({"y":value.get("y").map(number),"m":value.get("m").map(number),"d":value.get("d").map(number)})
}
fn current_valid(value: &Value) -> bool {
    v::valid_calendar(
        number(&value["y"]),
        number(&value["m"]),
        number(&value["d"]),
    )
}
fn number_text(v: &Value) -> String {
    crate::ciff::counter::number_string(number(v))
}
fn default_xml(value: &Value) -> String {
    let mut text = String::from("<DefaultOffset>");
    for (tag, key) in [("Day", "d"), ("Month", "m"), ("Year", "y")] {
        if number(&value[key]) != 0.0 {
            text.push_str(&format!("<{tag}>{}</{tag}>", number_text(&value[key])));
        }
    }
    text.push_str("</DefaultOffset>");
    text
}
fn current_xml(value: &Value) -> String {
    format!(
        "<CurrentOffset><Day>{}</Day><Month>{}</Month><Year>{}</Year></CurrentOffset>",
        number_text(&value["d"]),
        number_text(&value["m"]),
        number_text(&value["y"])
    )
}
fn build_offset(offset: &Value) -> Result<String> {
    let delta = normalize_delta(&offset["default"])?;
    let current = current(&offset["current"]);
    let name = string(&offset["name"]);
    if !current_valid(&current) {
        return Err(format!(
            "DateOffset \"{name}\" has an invalid CurrentOffset."
        ));
    }
    Ok(format!(
        "<DateOffset Name=\"{}\">{}{}</DateOffset>",
        l::escape_attribute(&name, '"'),
        default_xml(&delta),
        current_xml(&current)
    ))
}
fn date_part(block: &str, tag: &str, value: &Value, order: &[&str]) -> Result<String> {
    let n = number(value);
    let text = number_text(value);
    if let Some(node) = l::child(block, tag)? {
        if node.self_closing {
            if n == 0.0 {
                return Ok(block.into());
            }
            let expanded = l::expand(&block[node.start..node.end])?;
            let at = expanded.rfind("</").unwrap();
            return Ok(l::replace(
                block,
                node.start,
                node.end,
                &l::replace(&expanded, at, at, &escape_text(&text)),
            ));
        }
        let source = v::decode_text(&block[node.open_end..node.close_start], true);
        if v::strict_int(Some(source.trim())) == n {
            return Ok(block.into());
        }
        return Ok(l::replace(
            block,
            node.open_end,
            node.close_start,
            &escape_text(&text),
        ));
    }
    l::insert_child(
        block,
        tag,
        &format!("<{tag}>{}</{tag}>", escape_text(&text)),
        order,
    )
}
fn patch_offset_child(
    block: &str,
    tag: &str,
    values: &Value,
    required: bool,
    canonical: &str,
) -> Result<String> {
    let Some(node) = l::child(block, tag)? else {
        return l::insert_child(block, tag, canonical, &["DefaultOffset", "CurrentOffset"]);
    };
    let mut child = l::expand(&block[node.start..node.end])?;
    for (part, key) in [("Day", "d"), ("Month", "m"), ("Year", "y")] {
        if !required && l::child(&child, part)?.is_none() && number(&values[key]) == 0.0 {
            continue;
        }
        child = date_part(&child, part, &values[key], &["Day", "Month", "Year"])?;
    }
    Ok(l::replace(block, node.start, node.end, &child))
}
fn patch_existing_offset(block: &str, offset: &Value) -> Result<String> {
    let delta = normalize_delta(&offset["default"])?;
    let current = current(&offset["current"]);
    let name = string(&offset["name"]);
    if !current_valid(&current) {
        return Err(format!(
            "DateOffset \"{name}\" has an invalid CurrentOffset."
        ));
    }
    let named = l::set_attribute(block, "Name", Some(&name), false)?;
    let default = patch_offset_child(&named, "DefaultOffset", &delta, false, &default_xml(&delta))?;
    patch_offset_child(
        &default,
        "CurrentOffset",
        &current,
        true,
        &current_xml(&current),
    )
}
fn patch_offsets(xml: &str, args: &Value) -> Result<String> {
    let header = direct_header(xml)?;
    let h = &xml[header.start..header.end];
    let offsets = args["dateOffsets"]
        .as_array()
        .ok_or("Date offsets must be an array.")?;
    let mut matched = vec![false; offsets.len()];
    let mut output = String::new();
    let mut cursor = 0;
    for node in l::children(h, "DateOffset")? {
        let block = &h[node.start..node.end];
        let source = l::attribute(block, "Name")?.unwrap_or_default();
        let target = offsets.iter().enumerate().find(|(i, o)| {
            !matched[*i]
                && val(o, "sourceName")
                    .or_else(|| val(o, "name"))
                    .map(string)
                    .unwrap_or_default()
                    == source
        });
        output.push_str(&h[cursor..node.start]);
        if let Some((i, offset)) = target {
            matched[i] = true;
            output.push_str(&patch_existing_offset(block, offset)?);
        }
        cursor = node.end;
    }
    output.push_str(&h[cursor..]);
    let new = offsets
        .iter()
        .enumerate()
        .filter(|(i, _)| !matched[*i])
        .map(|(_, o)| build_offset(o))
        .collect::<Result<Vec<_>>>()?
        .join("");
    output = insert_before(&output, "</Header>", &new)?;
    Ok(l::replace(xml, header.start, header.end, &output))
}
fn build_template(xml: &str, args: &Value) -> Result<Value> {
    let root = find(xml, "ImageDesign")?.ok_or("ImageDesign not found for ClStVersionInfo.")?;
    let root = &xml[root.start..root.end];
    let header = l::child(root, "Header")?;
    let count = if let Some(h) = header {
        l::children(&root[h.start..h.end], "DateOffset")?.len()
    } else {
        0
    };
    let mut images = Vec::new();
    for (index, image) in l::children(root, "SubImage")?.iter().enumerate() {
        let image = &root[image.start..image.end];
        let mut fields = Vec::new();
        for field in l::children(image, "Field")? {
            let field = &image[field.start..field.end];
            let name = l::attribute(field, "Name")?.unwrap_or_default();
            let prepared = if index == 0 {
                args["preparedValues"].get(&name)
            } else {
                None
            };
            let calculated = prepared.cloned().unwrap_or_else(|| {
                json!(
                    v::text(&field.replace("\r\n", "\n").replace('\r', "\n"), "CalcData")
                        .unwrap_or_default()
                        .replace("\r\n", "\n")
                        .replace('\r', "\n")
                )
            });
            fields.push(
                json!({"name":name,"fldType":v::text(field,"FldType"),"calculatedData":calculated}),
            );
        }
        images.push(json!({"fields":fields}));
    }
    Ok(json!({"dateOffsets":(0..count).map(|_|json!({})).collect::<Vec<_>>(),"subImages":images}))
}
pub fn dispatch(action: &str, args: &Value) -> Result<Value> {
    let xml = args["xml"].as_str().unwrap_or("");
    match action {
        "exactCapabilities" => Ok(exact_capabilities(args)),
        "normalizeCapabilities" => {
            let cap = exact_capabilities(args);
            let mut sub = args["subImage"].clone();
            if cap.is_null() || !sub.is_object() {
                return Ok(json!({"capabilities":null,"subImage":sub}));
            }
            for (maximum, image) in [("maxWidth", "width"), ("maxHeight", "height")] {
                if val(&sub, maximum).is_none() {
                    if let Some(value) = val(&sub, image).cloned() {
                        sub[maximum] = value;
                    }
                }
            }
            if !(number(&sub["xRes"]) > 0.0) {
                sub["xRes"] = json!(number(&cap["xRes"]));
            }
            Ok(json!({"capabilities":cap,"subImage":sub}))
        }
        "patchHeader" => patch_header(xml, args),
        "readHeaderClst" => Ok(json!(read_clst(xml)?)),
        "patchHeaderClst" => Ok(json!(patch_clst(xml, &string(&args["value"]))?)),
        "patchDocumentClst" => {
            let h = direct_header(xml)?;
            Ok(json!(l::replace(
                xml,
                h.start,
                h.end,
                &patch_clst(&xml[h.start..h.end], &string(&args["value"]))?
            )))
        }
        "readDocumentClst" => {
            let h = direct_header(xml)?;
            Ok(json!(read_clst(&xml[h.start..h.end])?))
        }
        "patchSubImageReference" => patch_subimage_reference(xml, args),
        "patchSubHeader" => Ok(json!(patch_subheader(xml, args)?)),
        "patchImageMapping" => Ok(json!(patch_mapping(xml, args)?)),
        "requiredSubHeader" => Ok(required_values(args)),
        "buildSubHeader" => Ok(json!(build_subheader(args))),
        "formatResolution" => Ok(json!(format_resolution(&args["value"]))),
        "patchDateOffsets" => Ok(json!(patch_offsets(xml, args)?)),
        "patchExistingDateOffset" => Ok(json!(patch_existing_offset(xml, &args["offset"])?)),
        "buildDateOffset" => Ok(json!(build_offset(&args["offset"])?)),
        "buildDefaultOffset" => Ok(json!(default_xml(&args["value"]))),
        "buildCurrentOffset" => Ok(json!(current_xml(&args["value"]))),
        "normalizeDateDelta" => normalize_delta(&args["value"]),
        "buildClstTemplate" => build_template(xml, args),
        _ => Err(format!("Unknown save metadata method: {action}")),
    }
}
