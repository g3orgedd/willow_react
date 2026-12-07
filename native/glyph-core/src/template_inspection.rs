//! Read-only template inspection and semantic comparison. The browser retains
//! DOM identities; parsing, reference checks, geometry and differences live here.
use crate::ciff::{
    datamatrix,
    lossless::js_string,
    parser::{code128_source_segments, qr_settings},
    XmlDocument,
};
use crate::clst::calculated_data::{ResolveOptions, Resolver};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

fn child(doc: &XmlDocument, node: Option<usize>, tag: &str) -> Option<usize> {
    node.and_then(|i| doc.child(i, tag))
}
fn text<'a>(doc: &'a XmlDocument, node: Option<usize>, tag: &str, default: &'a str) -> &'a str {
    child(doc, node, tag)
        .map(|i| doc.elements[i].text.as_str())
        .unwrap_or(default)
}
fn attr<'a>(doc: &'a XmlDocument, node: Option<usize>, name: &str) -> Option<&'a str> {
    node.and_then(|i| doc.elements[i].attributes.get(name).map(String::as_str))
}
fn js_number(s: &str) -> f64 {
    let s = s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    if s.is_empty() {
        return 0.;
    }
    for (prefix, radix) in [("0x", 16), ("0b", 2), ("0o", 8)] {
        if s.to_lowercase().starts_with(prefix) {
            return u64::from_str_radix(&s[2..], radix)
                .map(|n| n as f64)
                .unwrap_or(f64::NAN);
        }
    }
    s.parse().unwrap_or(f64::NAN)
}
fn num(doc: &XmlDocument, node: Option<usize>, tag: &str, default: f64) -> f64 {
    let s = text(doc, node, tag, "");
    let n = js_number(s);
    if !s.trim().is_empty() && n.is_finite() {
        n
    } else {
        default
    }
}
fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}
fn n(v: &Value, k: &str) -> f64 {
    v.get(k).and_then(Value::as_f64).unwrap_or(0.)
}
fn b(v: &Value, k: &str) -> bool {
    v.get(k).and_then(Value::as_bool).unwrap_or(false)
}
fn objects(doc: &XmlDocument, node: usize) -> Vec<usize> {
    let Some(data) = doc.child(node, "Data") else {
        return vec![];
    };
    let mut result: Vec<_> = doc
        .children(data)
        .filter(|&i| doc.elements[i].name == "Object")
        .enumerate()
        .map(|(index, i)| {
            (
                i,
                attr(doc, Some(i), "Index")
                    .map(js_number)
                    .unwrap_or(index as f64),
            )
        })
        .collect();
    result.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal));
    result.into_iter().map(|v| v.0).collect()
}
fn model_object(doc: &XmlDocument, node: Option<usize>) -> Value {
    let source = child(doc, node, "SrcField");
    let fixed = child(doc, node, "FixedLen");
    let variable = child(doc, node, "VarText");
    let mut result = json!({"dataType":child(doc,node,"DataType").map(|_|num(doc,node,"DataType",0.)),"defaultValue":text(doc,node,"Default",""),"hasVarText":variable.is_some(),"userEnterData":text(doc,variable,"UserEnterData",""),"staticAttr":attr(doc,node,"Static"),"maxChars":num(doc,node,"MaxNoOfChars",0.),"fixedLen":fixed.is_some(),"padChar":text(doc,fixed,"PadChar"," "),"padMode":text(doc,fixed,"PadMode",""),"srcField":attr(doc,source,"SrcFieldName"),"startChar":num(doc,source,"StartChar",0.),"noOfChars":num(doc,source,"NoOfChars",0.),"selectMode":text(doc,source,"SelectMode",""),"calendar":text(doc,node,"Calendar",""),"locale":text(doc,node,"Locale",""),"encryption":text(doc,node,"Encryption","")});
    if child(doc, node, "SrcData").is_some() {
        result["srcData"] = json!({});
    }
    result
}
fn issue(severity: &str, code: &str, field: Option<&Value>, detail: Option<&str>) -> Value {
    let mut v = json!({"severity":severity,"code":code});
    if let Some(f) = field {
        v["field"] = f["name"].clone();
        v["subImage"] = f["subImage"].clone();
    }
    if let Some(d) = detail {
        v["detail"] = json!(d);
    }
    v
}
pub fn bounds(field: &Value) -> Value {
    let sideways = n(field, "orientation") == 90. || n(field, "orientation") == 270.;
    json!({"x":n(field,"x"),"y":n(field,"y"),"width":n(field,if sideways{"height"}else{"width"}),"height":n(field,if sideways{"width"}else{"height"})})
}
fn digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|c| c.is_ascii_digit())
}
fn remove_mode(value: &str) -> String {
    let lower = value.to_lowercase();
    for suffix in ["continuous", "intermittent"] {
        if lower.ends_with(suffix) {
            let prefix = &value[..value.len() - suffix.len()];
            let prefix = prefix.trim_end();
            if let Some(prefix) = prefix.strip_suffix('-') {
                return prefix.trim_end().into();
            }
        }
    }
    value.into()
}
fn resolve_values(doc: &XmlDocument, fields: &mut [Value], nodes: &[usize], calculate: bool) {
    let groups: HashSet<_> = fields
        .iter()
        .map(|v| v["subImage"].as_u64().unwrap())
        .collect();
    for group in groups {
        let indices: Vec<_> = fields
            .iter()
            .enumerate()
            .filter_map(|(i, v)| (v["subImage"].as_u64() == Some(group)).then_some(i))
            .collect();
        let models: Vec<_> = indices.iter().map(|&i| {
            let f = &fields[i];
            let objects = objects(doc, nodes[i]);
            let mut data = model_object(doc, objects.first().copied());
            data["hasMultipleDataObjects"] = json!(objects.len() > 1);
            if child(doc, child(doc, Some(nodes[i]), "Barcode"), "Code128").is_some() {
                if let Some(segments) = code128_source_segments(doc, nodes[i]) {
                    data["code128Segments"] = json!(segments);
                }
            }
            let barcode = if s(f, "symbol").is_empty() {
                Value::Null
            } else {
                let segments: Vec<_> = objects.iter().enumerate().map(|(index, &id)| {
                    let mut model = model_object(doc, Some(id));
                    model["index"] = json!(index);
                    model
                }).collect();
                json!({"dataMatrix":{"symbolSize":f["symbol"],"segments":segments}})
            };
            json!({"name":f["name"],"fldType":f["type"],"calcData":text(doc,Some(nodes[i]),"CalcData",s(f,"value")),"data":data,"barcode":barcode})
        }).collect();
        let mut options = ResolveOptions::default();
        for (i, model) in models.iter().enumerate() {
            options
                .dynamic
                .insert(i, Some(s(model, "calcData").encode_utf16().collect()));
        }
        let mut resolver = Resolver::new(&models, options);
        let values = if calculate {
            resolver.prepare().ok()
        } else {
            None
        };
        for (local, &i) in indices.iter().enumerate() {
            if let Some(Some(value)) = values.as_ref().and_then(|v| v.get(local)) {
                fields[i]["value"] = json!(String::from_utf16_lossy(value));
            } else if !s(&fields[i], "symbol").is_empty() {
                let value: String = fields[i]["segments"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|seg| {
                        indices
                            .iter()
                            .find(|&&j| s(&fields[j], "name") == s(seg, "source"))
                            .map(|&j| s(&fields[j], "value"))
                            .unwrap_or(s(seg, "value"))
                    })
                    .collect();
                fields[i]["value"] = json!(value);
            } else if !["FixedText", "Barcode"].contains(&s(&fields[i], "type")) {
                fields[i]["value"] = json!(text(
                    doc,
                    Some(nodes[i]),
                    "CalcData",
                    s(&fields[i], "value")
                ));
            }
            if values.is_some() {
                if let Some(Some(segments)) = resolver.segment_values.get(&local) {
                    for (position, segment) in fields[i]["segments"]
                        .as_array_mut()
                        .unwrap()
                        .iter_mut()
                        .enumerate()
                    {
                        if let Some(value) = segments.get(position) {
                            segment["value"] = json!(String::from_utf16_lossy(value));
                        }
                    }
                }
            }
        }
    }
}
fn gs1_issues(
    doc: &XmlDocument,
    node: usize,
    field: &Value,
    lookup: &HashMap<String, usize>,
    fields: &[Value],
) -> Vec<Value> {
    let segments = field["segments"].as_array().unwrap();
    let gs1 = doc
        .elements
        .iter()
        .find(|v| {
            v.start > doc.elements[node].start && v.end < doc.elements[node].end && v.name == "GS1"
        })
        .map(|v| v.text.to_lowercase())
        .unwrap_or_default();
    if !s(field, "value").starts_with("~1")
        && !s(field, "value").starts_with('è')
        && gs1 != "true"
        && gs1 != "1"
        && !segments.iter().any(|v| s(v, "source") == "GTIN")
    {
        return vec![];
    }
    let mut result = vec![];
    let mut warn = |code, detail| result.push(issue("warning", code, Some(field), detail));
    if !s(field, "value").starts_with("~1") {
        warn("fnc1", None);
    }
    let values: Vec<_> = segments
        .iter()
        .map(|v| {
            lookup
                .get(s(v, "source"))
                .map(|&i| s(&fields[i], "value"))
                .unwrap_or(s(v, "value"))
        })
        .collect();
    let marker = |index: usize| {
        let value = values.get(index).copied().unwrap_or("");
        ["~1", "~d029", "\u{1d}"]
            .into_iter()
            .find_map(|prefix| value.strip_prefix(prefix))
            .unwrap_or(value)
    };
    let source_is = |index: usize, name: &str| {
        let source = segments.get(index).map_or("", |v| s(v, "source"));
        // Object sets can add numeric suffixes to referenced fields.
        source == name
            || source
                .strip_prefix(name)
                .and_then(|suffix| suffix.strip_prefix('_'))
                .is_some_and(|suffix| suffix.split('_').all(digits))
    };
    let party_code = marker(0) == "01"
        && (source_is(1, "GTIN") || source_is(1, "GTIN2"))
        && marker(2) == "11"
        && source_is(3, "PRODUCT_DATE");
    for (i, segment) in segments.iter().enumerate() {
        let source = s(segment, "source");
        if !source.starts_with('C') || !digits(&source[1..]) {
            continue;
        }
        let ai = marker(i);
        if ai == "01" || ai == "02" {
            let gtin = values.get(i + 1).copied().unwrap_or("");
            if gtin.len() != 14 || !digits(gtin) {
                warn("gtin", None);
            } else {
                let sum: u32 = gtin
                    .bytes()
                    .take(13)
                    .enumerate()
                    .map(|(p, d)| (d - b'0') as u32 * if p % 2 == 0 { 3 } else { 1 })
                    .sum();
                if (10 - sum % 10) % 10 != (gtin.as_bytes()[13] - b'0') as u32 {
                    warn("gtinCheck", None);
                }
            }
        }
        if !["10", "21", "91", "92", "93"].contains(&ai) {
            continue;
        }
        let payload = values.get(i + 1).copied();
        if let Some(value) = payload {
            if value.is_empty()
                || value.encode_utf16().count() > if ai == "10" || ai == "21" { 20 } else { 90 }
            {
                warn("aiLength", Some(ai));
            }
        }
        if let Some(next) = values.get(i + 2) {
            // Glyph party codes allow the box counter directly after the batch.
            if party_code
                && ai == "10"
                && source_is(i + 1, "SN")
                && marker(i + 2) == "21"
                && source_is(i + 3, "BOX_COUNTER")
            {
                continue;
            }
            if !["~d029", "~1", "\u{1d}"]
                .iter()
                .any(|separator| payload.unwrap_or("").ends_with(separator))
                && !["~d029", "~1", "\u{1d}"]
                    .iter()
                    .any(|separator| next.starts_with(separator))
            {
                warn("separator", Some(ai));
            }
        }
    }
    result
}
pub fn inspect(xml: &str, name: &str, calculate: bool, encode: bool) -> Result<Value, String> {
    inspect_with_encoders(xml, name, calculate, encode, encode)
}

fn inspect_with_encoders(
    xml: &str,
    name: &str,
    calculate: bool,
    encode_data_matrix: bool,
    encode_qr: bool,
) -> Result<Value, String> {
    let lower = xml.to_ascii_lowercase();
    if xml.encode_utf16().count() > 8 * 1024 * 1024
        || lower.contains("<!doctype")
        || lower.contains("<!entity")
    {
        return Err("XML".into());
    }
    let doc = XmlDocument::parse(xml.trim_start_matches('\u{feff}')).map_err(|_| "XML")?;
    let root = doc.root;
    if doc.elements[root].name != "ImageDesign"
        || doc.elements.iter().any(|v| v.name == "parsererror")
    {
        return Err("XML".into());
    }
    let header = doc.child(root, "Header");
    let images: Vec<_> = doc
        .children(root)
        .filter(|&i| doc.elements[i].name == "SubImage")
        .collect();
    let first = images
        .first()
        .and_then(|&i| doc.child(i, "SubHeader"))
        .ok_or("XML")?;
    if images
        .iter()
        .map(|&i| {
            doc.children(i)
                .filter(|&f| doc.elements[f].name == "Field")
                .count()
        })
        .sum::<usize>()
        > 2000
    {
        return Err("FIELDS".into());
    }
    let model = remove_mode(attr(&doc, header, "DesignedFor").unwrap_or(""));
    let width = num(
        &doc,
        Some(first),
        "MaxImageWidth",
        num(&doc, Some(first), "ImageWidth", 0.),
    );
    let height = num(
        &doc,
        Some(first),
        "MaxImageHeight",
        num(&doc, Some(first), "ImageHeight", 0.),
    );
    let mut issues = vec![];
    if !["", "hmm", "0"].contains(
        &text(&doc, header, "Units", "")
            .trim()
            .to_lowercase()
            .as_str(),
    ) {
        issues.push(issue("error", "units", None, None));
    }
    let mut fields = vec![];
    let mut nodes = vec![];
    for (sub_index, &image) in images.iter().enumerate() {
        let sh = doc.child(image, "SubHeader");
        for tag in [
            "ImageWidth",
            "ImageHeight",
            "MaxImageWidth",
            "MaxImageHeight",
        ] {
            if (!tag.starts_with("Max") || child(&doc, sh, tag).is_some())
                && !digits(text(&doc, sh, tag, "").trim())
            {
                issues.push(issue("error", "dimensions", None, None));
            }
        }
        let mut names = HashSet::new();
        for node in doc
            .children(image)
            .filter(|&i| doc.elements[i].name == "Field")
        {
            let id = Some(node);
            let name = attr(&doc, id, "Name").unwrap_or("");
            if name.is_empty() || !names.insert(name) {
                issues.push(
                    json!({"severity":"error","code":"name","field":name,"subImage":sub_index}),
                );
            }
            let objects = objects(&doc, node);
            let primary = objects.first().copied();
            let barcode = child(&doc, id, "Barcode");
            let dm = child(&doc, barcode, "DataMatrix");
            let text_node = child(&doc, id, "Text");
            let font = child(&doc, text_node, "Font");
            let mut field = json!({"name":name,"type":text(&doc,id,"FldType","FixedText"),"printed":text(&doc,id,"Displayed","").trim()!="0","x":num(&doc,id,"X",0.)/100.,"y":num(&doc,id,"Y",0.)/100.,"width":num(&doc,id,"W",0.)/100.,"height":num(&doc,id,"H",0.)/100.,"orientation":((num(&doc,id,"Orientation",0.)%360.)+360.)%360.,"value":text(&doc,primary,"Default",text(&doc,id,"CalcData","")),"face":text(&doc,font,"Face","Arial"),"pitch":num(&doc,font,"Pitch",13.),"pitchResolution":num(&doc,font,"PitchResolution",1.),"xMag":num(&doc,font,"XMag",100.),"yMag":num(&doc,font,"YMag",100.),"charSpace":num(&doc,font,"CharSpace",0.),"bold":num(&doc,text_node,"Bold",0.)!=0.,"italic":num(&doc,text_node,"Italic",0.)!=0.,"quiet":num(&doc,barcode,"QuietMargin",0.),"module":num(&doc,dm,"ModuleSize",50.)/100.,"segments":[],"maxChars":child(&doc,primary,"MaxNoOfChars").map(|_|num(&doc,primary,"MaxNoOfChars",0.)),"subImage":sub_index});
            if dm.is_some() {
                field["symbol"] = json!(text(&doc, dm, "SymbolSize", "Auto"));
                field["segments"]=json!(objects.iter().map(|&id|json!({"source":attr(&doc,child(&doc,Some(id),"SrcField"),"SrcFieldName").unwrap_or(""),"value":text(&doc,Some(id),"Default","")})).collect::<Vec<_>>());
            }
            fields.push(field);
            nodes.push(node);
        }
    }
    resolve_values(&doc, &mut fields, &nodes, calculate);
    let mut lookups: HashMap<u64, HashMap<String, usize>> = HashMap::new();
    for (i, f) in fields.iter().enumerate() {
        lookups
            .entry(f["subImage"].as_u64().unwrap())
            .or_default()
            .insert(s(f, "name").into(), i);
    }
    for i in 0..fields.len() {
        let lookup = &lookups[&fields[i]["subImage"].as_u64().unwrap()];
        if !s(&fields[i], "symbol").is_empty() && s(&fields[i], "value").is_empty() {
            let value: String = fields[i]["segments"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| {
                    lookup
                        .get(s(v, "source"))
                        .map(|&j| s(&fields[j], "value"))
                        .unwrap_or(s(v, "value"))
                })
                .collect();
            fields[i]["value"] = json!(value);
        }
        let f = &fields[i];
        let objects = objects(&doc, nodes[i]);
        let primary = objects.first().copied();
        let literal_qr = child(&doc, doc.child(nodes[i], "Barcode"), "QR").is_some()
            && num(&doc, primary, "DataType", 0.) == 0.
            && child(&doc, primary, "VarText").is_none();
        if !s(f, "symbol").is_empty() {
            for segment in f["segments"].as_array().unwrap() {
                if !s(segment, "source").is_empty() && !lookup.contains_key(s(segment, "source")) {
                    issues.push(issue(
                        "error",
                        "reference",
                        Some(f),
                        Some(s(segment, "source")),
                    ));
                }
            }
            issues.extend(gs1_issues(&doc, nodes[i], f, lookup, &fields));
            if encode_data_matrix
                && !datamatrix::preview(s(f, "symbol"), &datamatrix::tokenize(s(f, "value"))).ok
            {
                issues.push(issue("error", "capacity", Some(f), None));
            }
        } else if !literal_qr && n(f, "maxChars") > 0.
            && (s(f, "value").encode_utf16().count() as f64) > n(f, "maxChars")
        {
            issues.push(issue(
                "error",
                "length",
                Some(f),
                Some(&js_string(&f["maxChars"])),
            ));
        }
        if let Some(reference) =
            attr(&doc, child(&doc, primary, "SrcField"), "SrcFieldName").filter(|s| !s.is_empty())
        {
            if !lookup.contains_key(reference) {
                issues.push(issue("error", "reference", Some(f), Some(reference)));
            }
        }
        if let Some(reference) =
            attr(&doc, child(&doc, primary, "OffsetDate"), "SrcOffset").filter(|s| !s.is_empty())
        {
            if !header.is_some_and(|h| {
                doc.children(h).any(|i| {
                    doc.elements[i].name == "DateOffset"
                        && attr(&doc, Some(i), "Name") == Some(reference)
                })
            }) {
                issues.push(issue("error", "offset", Some(f), Some(reference)));
            }
        }
        if !b(f, "printed") {
            continue;
        }
        let sh = doc.child(
            images[f["subImage"].as_u64().unwrap() as usize],
            "SubHeader",
        );
        let aw = num(&doc, sh, "MaxImageWidth", num(&doc, sh, "ImageWidth", 0.)) / 100.;
        let ah = num(&doc, sh, "MaxImageHeight", num(&doc, sh, "ImageHeight", 0.)) / 100.;
        let rect = bounds(f);
        if n(&rect, "x") < 0.
            || n(&rect, "y") < 0.
            || n(&rect, "width") <= 0.
            || n(&rect, "height") <= 0.
            || n(&rect, "x") + n(&rect, "width") > aw + 0.001
            || n(&rect, "y") + n(&rect, "height") > ah + 0.001
        {
            issues.push(issue("error", "bounds", Some(f), None));
        }
        if !s(f, "symbol").is_empty() && n(f, "quiet") < 1. {
            issues.push(issue("warning", "quiet", Some(f), None));
        }
    }
    let printable: Vec<_> = fields
        .iter()
        .filter(|f| b(f, "printed"))
        .map(|f| (f, bounds(f)))
        .collect();
    let mut overlap = 0;
    'pairs: for i in 0..printable.len() {
        for j in i + 1..printable.len() {
            let (a, ar) = &printable[i];
            let (b, br) = &printable[j];
            if a["subImage"] != b["subImage"] {
                continue;
            }
            if (n(ar, "x") + n(ar, "width")).min(n(br, "x") + n(br, "width"))
                - n(ar, "x").max(n(br, "x"))
                > 0.01
                && (n(ar, "y") + n(ar, "height")).min(n(br, "y") + n(br, "height"))
                    - n(ar, "y").max(n(br, "y"))
                    > 0.01
            {
                let mut v = issue("warning", "overlap", Some(a), None);
                v["related"] = b["name"].clone();
                issues.push(v);
                overlap += 1;
                if overlap == 100 {
                    break 'pairs;
                }
            }
        }
    }
    let lower = model.to_lowercase();
    let limit = [("(32mm)", 3200.), ("(53mm)", 5333.), ("(107mm)", 10667.)]
        .into_iter()
        .filter_map(|(p, v)| lower.find(p).map(|i| (i, v)))
        .min_by_key(|v| v.0)
        .map(|v| v.1);
    if limit.is_some_and(|limit| width > limit || height > 7500.) {
        issues.push(issue("error", "hardware", None, None));
    }
    if encode_qr {
        for (field, &node) in fields.iter().zip(&nodes) {
            let barcode = doc.child(node, "Barcode");
            let Some(qr) = child(&doc, barcode, "QR").filter(|_| s(field, "type") == "Barcode") else {
                continue;
            };
            let settings = qr_settings(&doc, Some(qr));
            let version = n(&settings, "version");
            let error_level = settings["errorLevel"].as_u64().unwrap_or(1) as u8;
            if !(0.0..=40.0).contains(&version)
                || !crate::qr::fits(s(field, "value"), version as u8, error_level)
            {
                issues.push(issue("error", "qrCapacity", Some(field), None));
            }
        }
    }
    Ok(
        json!({"name":name,"model":model,"widthMm":width/100.,"heightMm":height/100.,"fields":fields,"issues":issues,"xRes":num(&doc,Some(first),"XRes",0.12),"yRes":num(&doc,Some(first),"YRes",num(&doc,Some(first),"XRes",0.12))}),
    )
}

fn ignored(doc: &XmlDocument, id: usize) -> bool {
    let node = &doc.elements[id];
    ["ClStVersionInfo", "LastDownloaded"].contains(&node.name.as_str())
        || (node.name == "CalcData" && node.parent.is_some_and(|p| doc.child(p, "Data").is_some()))
}
fn canonical(doc: &XmlDocument, id: usize) -> Option<Value> {
    if ignored(doc, id) {
        return None;
    }
    let node = &doc.elements[id];
    let attrs: Vec<_> = node
        .attributes
        .iter()
        .filter(|(k, v)| !(k.as_str() == "Reference" && v.is_empty()))
        .collect();
    let children: Vec<_> = doc.children(id).collect();
    Some(json!([
        node.name,
        attrs,
        if children.is_empty() {
            json!(node.text)
        } else {
            json!(children
                .into_iter()
                .filter_map(|i| canonical(doc, i))
                .collect::<Vec<_>>())
        }
    ]))
}
fn ordered_attributes(doc: &XmlDocument, id: usize) -> Vec<(String, String)> {
    let node = &doc.elements[id];
    let mut reader = quick_xml::Reader::from_str(&doc.source[node.start..node.open_end]);
    match reader.read_event() {
        Ok(quick_xml::events::Event::Start(tag)) | Ok(quick_xml::events::Event::Empty(tag)) => tag
            .attributes()
            .flatten()
            .filter_map(|a| {
                let key = std::str::from_utf8(a.key.as_ref()).ok()?;
                node.attributes.get(key).map(|v| (key.into(), v.clone()))
            })
            .collect(),
        _ => vec![],
    }
}
fn leaf_settings(doc: &XmlDocument) -> Vec<(String, String)> {
    fn put(result: &mut Vec<(String, String)>, key: String, value: String) {
        if let Some((_, v)) = result.iter_mut().find(|(k, _)| *k == key) {
            *v = value;
        } else {
            result.push((key, value));
        }
    }
    fn visit(doc: &XmlDocument, id: usize, path: String, result: &mut Vec<(String, String)>) {
        if ignored(doc, id) {
            return;
        }
        for (k, v) in ordered_attributes(doc, id) {
            if k != "Reference" || !v.is_empty() {
                put(result, format!("{path}/@{k}"), v);
            }
        }
        let children: Vec<_> = doc.children(id).collect();
        if children.is_empty() {
            put(result, path, doc.elements[id].text.clone());
        } else {
            let mut counts: HashMap<&str, usize> = HashMap::new();
            for id in children {
                let node = &doc.elements[id];
                let index = *counts.get(node.name.as_str()).unwrap_or(&0);
                counts.insert(&node.name, index + 1);
                let identity = node
                    .attributes
                    .get("Name")
                    .or_else(|| node.attributes.get("id"));
                let suffix = if let Some(identity) = identity {
                    format!("[{identity}]")
                } else if node.name == "Object" || node.name == "SubImage" || index > 0 {
                    format!(
                        "[{}]",
                        node.attributes
                            .get("Index")
                            .cloned()
                            .unwrap_or(index.to_string())
                    )
                } else {
                    String::new()
                };
                visit(doc, id, format!("{path}/{}{suffix}", node.name), result);
            }
        }
    }
    let mut result = vec![];
    visit(
        doc,
        doc.root,
        doc.elements[doc.root].name.clone(),
        &mut result,
    );
    result
}
fn without_fields(xml: &str) -> Result<XmlDocument, String> {
    let doc = XmlDocument::parse(xml)?;
    let mut source = String::new();
    let mut offset = 0;
    for node in &doc.elements {
        if node.name == "Field" && node.start >= offset {
            source.push_str(&doc.source[offset..node.start]);
            offset = node.end;
        }
    }
    source.push_str(&doc.source[offset..]);
    XmlDocument::parse(&source)
}
fn known(path: &str) -> bool {
    let Some(path) = path.strip_prefix("Field/") else {
        return false;
    };
    if [
        "@Name",
        "FldType",
        "Displayed",
        "X",
        "Y",
        "W",
        "H",
        "Orientation",
        "Text/Bold",
        "Text/Italic",
        "Text/Font/Face",
        "Text/Font/Pitch",
        "Text/Font/XMag",
        "Barcode/QuietMargin",
        "Barcode/DataMatrix/SymbolSize",
        "Barcode/DataMatrix/ModuleSize",
    ]
    .contains(&path)
    {
        return true;
    }
    if let Some(path) = path.strip_prefix("Data/Object[") {
        if let Some((index, rest)) = path.split_once(']') {
            return digits(index) && ["/Default", "/SrcField/@SrcFieldName"].contains(&rest);
        }
    }
    false
}
fn js(v: Option<&Value>) -> String {
    v.filter(|v| !v.is_null())
        .map(js_string)
        .unwrap_or_default()
}
fn pair(v: &Value, a: &str, b: &str, separator: &str) -> String {
    format!("{}{}{}", js(v.get(a)), separator, js(v.get(b)))
}
fn font(v: &Value) -> String {
    format!(
        "{}, {}, {}%{}{}",
        s(v, "face"),
        js(v.get("pitch")),
        js(v.get("xMag")),
        if b(v, "bold") { ", B" } else { "" },
        if b(v, "italic") { ", I" } else { "" }
    )
}
fn segments(v: &Value) -> String {
    v["segments"]
        .as_array()
        .map(|values| {
            values
                .iter()
                .map(|v| {
                    if !s(v, "source").is_empty() {
                        s(v, "source")
                    } else if !s(v, "value").is_empty() {
                        s(v, "value")
                    } else {
                        "—"
                    }
                })
                .collect::<Vec<_>>()
                .join(" → ")
        })
        .unwrap_or_default()
}
fn add(
    result: &mut Vec<Value>,
    field: &str,
    sub: Option<&Value>,
    property: &str,
    before: Option<&Value>,
    after: Option<&Value>,
) {
    if before == after {
        return;
    }
    let mut v = json!({"field":field,"property":property,"before":js(before),"after":js(after)});
    if let Some(sub) = sub {
        v["subImage"] = sub.clone();
    }
    result.push(v);
}
fn add_text(result: &mut Vec<Value>, field: &Value, property: &str, before: String, after: String) {
    add(
        result,
        s(field, "name"),
        field.get("subImage"),
        property,
        Some(&json!(before)),
        Some(&json!(after)),
    );
}
fn leaf_diff(result: &mut Vec<Value>, a: &XmlDocument, b: &XmlDocument, field: Option<&Value>) {
    if canonical(a, a.root) == canonical(b, b.root) {
        return;
    }
    let left = leaf_settings(a);
    let right = leaf_settings(b);
    let keys: Vec<_> = left
        .iter()
        .map(|(k, _)| k)
        .chain(
            right
                .iter()
                .filter(|(k, _)| !left.iter().any(|(l, _)| l == k))
                .map(|(k, _)| k),
        )
        .collect();
    for key in keys {
        if field.is_some() && known(key) {
            continue;
        }
        if field.is_none()
            && [
                "ImageDesign/SubImage[0]/SubHeader/MaxImageWidth",
                "ImageDesign/SubImage[0]/SubHeader/MaxImageHeight",
            ]
            .contains(&key.as_str())
            && result
                .iter()
                .any(|v| s(v, "property") == "size" && s(v, "field").is_empty())
        {
            continue;
        }
        let before = left.iter().find(|(k, _)| k == key).map(|(_, v)| json!(v));
        let after = right.iter().find(|(k, _)| k == key).map(|(_, v)| json!(v));
        add(
            result,
            field.map(|v| s(v, "name")).unwrap_or(""),
            field.and_then(|v| v.get("subImage")),
            key.strip_prefix(if field.is_some() {
                "Field/"
            } else {
                "ImageDesign/"
            })
            .unwrap_or(key),
            before.as_ref(),
            after.as_ref(),
        );
    }
}
pub fn compare(left: &Value, right: &Value) -> Result<Value, String> {
    let mut result = vec![];
    add(
        &mut result,
        "",
        None,
        "model",
        left.get("model"),
        right.get("model"),
    );
    add(
        &mut result,
        "",
        None,
        "size",
        Some(&json!(pair(left, "widthMm", "heightMm", " × "))),
        Some(&json!(pair(right, "widthMm", "heightMm", " × "))),
    );
    let lf = left["fields"]
        .as_array()
        .ok_or("Missing left inspection fields")?;
    let rf = right["fields"]
        .as_array()
        .ok_or("Missing right inspection fields")?;
    let key = |f: &Value| format!("{}/{}", js(f.get("subImage")), s(f, "name"));
    let mut keys = vec![];
    let mut a = HashMap::new();
    let mut b = HashMap::new();
    for f in lf {
        let k = key(f);
        if !a.contains_key(&k) {
            keys.push(k.clone());
        }
        a.insert(k, f);
    }
    for f in rf {
        let k = key(f);
        if !a.contains_key(&k) && !b.contains_key(&k) {
            keys.push(k.clone());
        }
        b.insert(k, f);
    }
    for key in keys {
        let av = a.get(&key).copied();
        let bv = b.get(&key).copied();
        let f = av.or(bv).unwrap();
        let (Some(av), Some(bv)) = (av, bv) else {
            result.push(json!({"field":f["name"],"subImage":f["subImage"],"property":if av.is_some(){"removed"}else{"added"},"before":av.map(|v|s(v,"type")).unwrap_or(""),"after":bv.map(|v|s(v,"type")).unwrap_or("")}));
            continue;
        };
        for property in ["type", "value", "printed"] {
            add(
                &mut result,
                s(f, "name"),
                f.get("subImage"),
                property,
                av.get(property),
                bv.get(property),
            );
        }
        add_text(
            &mut result,
            f,
            "position",
            pair(av, "x", "y", "; "),
            pair(bv, "x", "y", "; "),
        );
        add_text(
            &mut result,
            f,
            "size",
            pair(av, "width", "height", " × "),
            pair(bv, "width", "height", " × "),
        );
        add(
            &mut result,
            s(f, "name"),
            f.get("subImage"),
            "orientation",
            av.get("orientation"),
            bv.get("orientation"),
        );
        add_text(&mut result, f, "font", font(av), font(bv));
        if !s(av, "symbol").is_empty() || !s(bv, "symbol").is_empty() {
            for property in ["symbol", "module", "quiet"] {
                add(
                    &mut result,
                    s(f, "name"),
                    f.get("subImage"),
                    property,
                    av.get(property),
                    bv.get(property),
                );
            }
            add_text(&mut result, f, "segments", segments(av), segments(bv));
        }
        let ad = XmlDocument::parse(s(av, "sourceXml"))?;
        let bd = XmlDocument::parse(s(bv, "sourceXml"))?;
        leaf_diff(&mut result, &ad, &bd, Some(f));
    }
    leaf_diff(
        &mut result,
        &without_fields(s(left, "documentXml"))?,
        &without_fields(s(right, "documentXml"))?,
        None,
    );
    Ok(json!(result))
}
pub fn font_request(inspection: &Value, field: &Value, capability: &Value) -> Value {
    let nonzero = |values: &[f64]| {
        values
            .iter()
            .copied()
            .find(|v| *v != 0. && !v.is_nan())
            .unwrap_or(0.)
    };
    let x = nonzero(&[n(capability, "xRes"), n(inspection, "xRes"), 0.12]);
    let y = nonzero(&[
        n(capability, "yRes"),
        n(capability, "xRes"),
        n(inspection, "yRes"),
        x,
    ]);
    let mut v =
        json!({"text":field["value"],"xRes":(x*10000.+0.5).floor(),"yRes":(y*10000.+0.5).floor()});
    for key in [
        "face",
        "pitch",
        "pitchResolution",
        "xMag",
        "yMag",
        "charSpace",
        "bold",
        "italic",
    ] {
        v[key] = field[key].clone();
    }
    v
}
pub fn dispatch(method: &str, args: &Value) -> Result<Value, String> {
    let inspect_request = |name| {
        let encode = b(args, "encode");
        inspect_with_encoders(
            s(args, "xml"),
            name,
            b(args, "calculate"),
            encode,
            args["encodeQr"].as_bool().unwrap_or(encode),
        )
    };
    match method {
        "inspect" => inspect_request(s(args, "name")),
        "validate" => Ok(
            match inspect_request("") {
                Ok(v) => v["issues"].clone(),
                Err(e) => json!([{"severity":"error","code":if e=="FIELDS"{"fields"}else{"xml"}}]),
            },
        ),
        "bounds" => Ok(bounds(&args["field"])),
        "fontRequest" => Ok(font_request(
            &args["inspection"],
            &args["field"],
            &args["capability"],
        )),
        "compare" => compare(&args["left"], &args["right"]),
        _ => Err(format!("Unknown inspection method: {method}")),
    }
}
