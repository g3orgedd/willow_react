//! Editor document model imported from the established CIFF load path.
use super::{datamatrix, geometry, xml::XmlDocument};
use serde_json::{json, Value};

fn direct(doc: &XmlDocument, parent: Option<usize>, path: &[&str]) -> Option<usize> {
    path.iter()
        .try_fold(parent?, |id, name| doc.child(id, name))
}
fn descendants(doc: &XmlDocument, parent: usize, name: &str) -> Vec<usize> {
    let p = &doc.elements[parent];
    doc.elements
        .iter()
        .enumerate()
        .filter_map(|(id, n)| (n.start > p.start && n.end <= p.end && n.name == name).then_some(id))
        .collect()
}
fn descendant_path(doc: &XmlDocument, parent: Option<usize>, path: &[&str]) -> Option<usize> {
    let parent = parent?;
    let (first, rest) = path.split_first()?;
    descendants(doc, parent, first)
        .into_iter()
        .find_map(|id| direct(doc, Some(id), rest))
}
fn raw_text(doc: &XmlDocument, id: Option<usize>) -> Option<&str> {
    id.map(|id| doc.elements[id].text.as_str())
}
fn opt_text<'a>(doc: &'a XmlDocument, id: Option<usize>, path: &[&str]) -> Option<&'a str> {
    raw_text(doc, direct(doc, id, path))
}
fn text<'a>(doc: &'a XmlDocument, id: Option<usize>, path: &[&str]) -> &'a str {
    opt_text(doc, id, path).unwrap_or("")
}
fn attr<'a>(doc: &'a XmlDocument, id: Option<usize>, key: &str) -> Option<&'a str> {
    id.and_then(|id| doc.elements[id].attributes.get(key).map(String::as_str))
}
fn norm(value: &str) -> String {
    value.replace("\r\n", "\n").replace('\r', "\n")
}

/// parseInt(...,10), retaining the legacy prefix parsing contract.
pub fn parse_int(value: Option<&str>, fallback: Option<f64>) -> Option<f64> {
    let Some(value) = value else {
        return fallback;
    };
    let value = value.trim();
    let mut end = 0;
    for (i, b) in value.bytes().enumerate() {
        if b.is_ascii_digit() || i == 0 && matches!(b, b'+' | b'-') {
            end = i + 1;
        } else {
            break;
        }
    }
    value[..end]
        .parse::<f64>()
        .ok()
        .filter(|v| v.is_finite())
        .or(fallback)
}
pub fn parse_float(value: Option<&str>, fallback: Option<f64>) -> Option<f64> {
    let Some(value) = value else {
        return fallback;
    };
    let value = value.trim();
    let mut end = 0;
    for (i, b) in value.bytes().enumerate() {
        if b.is_ascii_digit() || matches!(b, b'+' | b'-' | b'.' | b'e' | b'E') {
            end = i + 1;
        } else {
            break;
        }
    }
    while end > 0 {
        if let Ok(v) = value[..end].parse::<f64>() {
            return v.is_finite().then_some(v).or(fallback);
        }
        end -= 1;
    }
    fallback
}
fn int(doc: &XmlDocument, id: Option<usize>, path: &[&str], fallback: Option<f64>) -> Option<f64> {
    parse_int(opt_text(doc, id, path), fallback)
}
fn int_text(
    doc: &XmlDocument,
    id: Option<usize>,
    path: &[&str],
    fallback: Option<f64>,
) -> Option<f64> {
    parse_int(Some(text(doc, id, path)), fallback)
}
fn orientation(value: Option<&str>) -> i32 {
    match parse_int(value, Some(0.0)).unwrap_or(0.0) as i64 {
        90 => 90,
        180 => 180,
        270 => 270,
        _ => 0,
    }
}
fn date_locale(kind: &str, format: &str, data: &str) -> Option<&'static str> {
    if kind != "DateText" && kind != "OffsetDateText" {
        return None;
    }
    Some(
        if format.replace('\'', "").contains("MMM")
            && data.chars().any(|c| matches!(c, 'А'..='я' | 'Ё' | 'ё'))
        {
            "ru"
        } else {
            "en"
        },
    )
}
fn symbol_name(value: Option<&str>) -> String {
    let s = value.unwrap_or("").trim();
    if s.is_empty() {
        "22X22".into()
    } else if s.eq_ignore_ascii_case("auto") {
        "Auto".into()
    } else {
        s.to_uppercase()
    }
}

pub fn infer_module_size(field: &Value) -> Option<f64> {
    let dm = &field["barcode"]["dataMatrix"];
    let info = datamatrix::symbols()
        .into_iter()
        .find(|info| Some(info.name.as_str()) == dm["symbolSize"].as_str())?;
    let quiet = (field["barcode"]["quietMargin"].as_f64().unwrap_or(0.0) + 0.5)
        .floor()
        .max(0.0);
    let mut candidates = Vec::new();
    for (axis, total) in [
        ("w", info.symbol_cols as f64 + quiet * 2.0),
        ("h", info.symbol_rows as f64 + quiet * 2.0),
    ] {
        let size = field["geom"][axis].as_f64().unwrap_or(0.0) / 100.0 / total;
        if size.is_finite() && size > 0.0 {
            candidates.push(size);
        }
    }
    if candidates.is_empty() {
        return None;
    }
    let size = (candidates.iter().sum::<f64>() / candidates.len() as f64).clamp(0.08, 5.0);
    let mut nearest = 0.08;
    let mut distance = (nearest - size).abs();
    for dot in 1..=60 {
        let option = (dot as f64 / 12.0 * 100.0).round() / 100.0;
        let d = (option - size).abs();
        if d < distance {
            nearest = option;
            distance = d;
        }
    }
    Some(nearest)
}

pub fn parse_segments(doc: &XmlDocument, field: usize) -> Vec<Value> {
    let mut objects = Vec::new();
    for data in descendants(doc, field, "Data") {
        objects.extend(
            doc.children(data)
                .filter(|&id| doc.elements[id].name == "Object"),
        );
    }
    objects.sort_unstable();
    objects.dedup();
    let mut segments = Vec::new();
    for (index, id) in objects.into_iter().enumerate() {
        let o = Some(id);
        let data_type = parse_int(
            raw_text(doc, descendant_path(doc, o, &["DataType"])),
            Some(5.0),
        )
        .unwrap_or(5.0);
        let default = norm(raw_text(doc, descendant_path(doc, o, &["Default"])).unwrap_or(""));
        segments.push(json!({
            "index":parse_int(attr(doc,o,"Index"),Some(index as f64)).unwrap_or(index as f64),"sourceObjectIndex":index,
            "srcField":attr(doc,descendant_path(doc,o,&["SrcField"]),"SrcFieldName"),"defaultValue":default,"dataType":data_type,
            "startChar":int(doc,o,&["SrcField","StartChar"],None),"noOfChars":int(doc,o,&["SrcField","NoOfChars"],None),"selectMode":opt_text(doc,o,&["SrcField","SelectMode"]),
            "staticAttr":attr(doc,o,"Static"),"fixedLen":direct(doc,o,&["FixedLen"]).is_some(),"maxChars":opt_text(doc,o,&["MaxNoOfChars"]).and_then(geometry::parse_dimension),
            "padChar":opt_text(doc,o,&["FixedLen","PadChar"]),"padMode":opt_text(doc,o,&["FixedLen","PadMode"]),
            "hasVarText":direct(doc,o,&["VarText"]).is_some(),"userEnterData":opt_text(doc,o,&["VarText","UserEnterData"]).map(norm),
            "calendar":opt_text(doc,o,&["Calendar"]),"locale":opt_text(doc,o,&["Locale"]),"encryption":opt_text(doc,o,&["Encryption"]),
            "offsetRef":attr(doc,direct(doc,o,&["OffsetDate"]),"SrcOffset"),"dateLocale":date_locale(if data_type==2.0{"DateText"}else if data_type==3.0{"OffsetDateText"}else{""},&default,"")
        }));
    }
    segments.sort_by(|a, b| {
        a["index"]
            .as_f64()
            .unwrap_or(0.0)
            .total_cmp(&b["index"].as_f64().unwrap_or(0.0))
    });
    for (index, segment) in segments.iter_mut().enumerate() {
        segment["index"] = json!(index);
    }
    segments
}

pub(crate) fn code128_source_segments(doc: &XmlDocument, field: usize) -> Option<Vec<Value>> {
    let data = direct(doc, Some(field), &["Data"])?;
    let objects: Vec<_> = doc.children(data)
        .filter(|&id| doc.elements[id].name == "Object")
        .collect();
    if objects.len() < 2 || !objects.iter().all(|&id| {
        let object = Some(id);
        int_text(doc, object, &["DataType"], None) == Some(5.0)
            && attr(doc, direct(doc, object, &["SrcField"]), "SrcFieldName").is_some_and(|name| !name.is_empty())
            && ["SrcData", "Encryption", "FixedLen", "VarText"].iter().all(|tag| direct(doc, object, &[*tag]).is_none())
            && parse_int(attr(doc, object, "Parse"), Some(0.0)).unwrap_or(0.0) == 0.0
            && attr(doc, object, "Reference").is_none_or(|reference| reference.is_empty())
    }) {
        return None;
    }
    let segments = parse_segments(doc, field);
    (segments.len() == objects.len()).then_some(segments)
}

pub(crate) fn qr_settings(doc: &XmlDocument, qr: Option<usize>) -> Value {
    let level = opt_text(doc, qr, &["QRErrorLevel"]).unwrap_or("M").trim();
    let error_level = ["L", "M", "Q", "H"].iter().position(|v| level.eq_ignore_ascii_case(v));
    json!({
        "moduleSize":int(doc,qr,&["ModuleSize"],Some(100.0)),
        "version":int(doc,qr,&["QRVersion"],Some(0.0)),
        "errorLevel":error_level,
        "mirror":int(doc,qr,&["QRMirror"],Some(0.0))
    })
}

pub fn parse_field(doc: &XmlDocument, id: usize) -> Value {
    let node = Some(id);
    let name = attr(doc, node, "Name").unwrap_or("");
    let kind = text(doc, node, &["FldType"]);
    let kind = if kind.is_empty() { "FixedText" } else { kind };
    let calc = norm(text(doc, node, &["CalcData"]));
    let obj = direct(doc, node, &["Data", "Object"]);
    let graphic = direct(doc, node, &["Graphic"]);
    let default = norm(text(doc, obj, &["Default"]));
    let has_var = direct(doc, obj, &["VarText"]).is_some();
    let text_node = direct(doc, node, &["Text"]);
    let font = direct(doc, text_node, &["Font"]);
    let bold = direct(doc, text_node, &["Bold"]);
    let italic = direct(doc, text_node, &["Italic"]);
    let src_data = direct(doc, obj, &["SrcData"]);
    let counter = direct(doc, obj, &["CounterText", "SubCnt"]);
    let dm = descendant_path(doc, node, &["Barcode", "DataMatrix"]);
    let quiet = descendant_path(doc, node, &["Barcode", "QuietMargin"]);
    let bch = descendant_path(doc, node, &["Barcode", "BcH"]);
    let native_type = [
        ("Code128", 1),
        ("RSS14", 10),
        ("RSS14Truncated", 11),
        ("RSS14Stacked", 12),
        ("RSS14StackedOmni", 13),
        ("RSSLimited", 14),
        ("DataMatrix", 15),
        ("QR", 18),
    ]
    .into_iter()
    .find_map(|(tag, value)| direct(doc, node, &["Barcode", tag]).map(|_| value));
    let module_node = descendant_path(doc, dm, &["ModuleSize"]);
    let module = module_node.map(|module| {
        let number = parse_float(raw_text(doc, Some(module)), Some(0.5)).unwrap_or(0.5);
        geometry::parse_module_size(&number.to_string()).unwrap_or(0.5)
    });
    let matrix=dm.map(|_|json!({"moduleSize":module,"symbolSize":symbol_name(raw_text(doc,descendant_path(doc,dm,&["SymbolSize"]))),"segments":parse_segments(doc,id),"structureDirty":false}));
    let object_count = direct(doc, node, &["Data"])
        .map(|data| {
            doc.children(data)
                .filter(|&id| doc.elements[id].name == "Object")
                .count()
        })
        .unwrap_or(0);
    let mut field = json!({
        "sourceName":name,"name":name,"fldType":kind,"printed":text(doc,node,&["Displayed"]).trim()!="0",
        "geom":{"x":int_text(doc,node,&["X"],Some(0.0)),"y":int_text(doc,node,&["Y"],Some(0.0)),"w":int_text(doc,node,&["W"],Some(0.0)),"h":int_text(doc,node,&["H"],Some(0.0))},
        "ln":int_text(doc,node,&["Ln"],None),"orientation":orientation(opt_text(doc,node,&["Orientation"])),"calcData":calc,
        "data":{
            "dataType":int_text(doc,obj,&["DataType"],None),"defaultValue":default,"maxChars":opt_text(doc,obj,&["MaxNoOfChars"]).and_then(geometry::parse_dimension),
            "fixedLen":direct(doc,obj,&["FixedLen"]).is_some(),"padChar":opt_text(doc,obj,&["FixedLen","PadChar"]),"padMode":opt_text(doc,obj,&["FixedLen","PadMode"]),
            "srcField":attr(doc,direct(doc,obj,&["SrcField"]),"SrcFieldName"),"startChar":int(doc,obj,&["SrcField","StartChar"],None),"noOfChars":int(doc,obj,&["SrcField","NoOfChars"],None),"selectMode":opt_text(doc,obj,&["SrcField","SelectMode"]),
            "hasMultipleDataObjects":object_count>1,"calendar":opt_text(doc,obj,&["Calendar"]),"locale":opt_text(doc,obj,&["Locale"]),"encryption":opt_text(doc,obj,&["Encryption"]),
            "staticAttr":attr(doc,obj,"Static"),"parseAttr":attr(doc,obj,"Parse"),"referenceAttr":attr(doc,obj,"Reference"),
            "srcData":src_data.map(|src|json!({"connStr":opt_text(doc,Some(src),&["ConnStr"]),"srcSQL":opt_text(doc,Some(src),&["SrcSQL"])})),
            "hasVarText":has_var,"textEntryMode":if kind=="FixedText"{Some(if has_var{"user"}else{"fixed"})}else{None},
            "userEnterData":norm(text(doc,obj,&["VarText","UserEnterData"])),"mask":text(doc,obj,&["VarText","Mask"]),
            "offsetRef":attr(doc,direct(doc,obj,&["OffsetDate"]),"SrcOffset"),"dateLocale":date_locale(kind,&default,&calc),
            "counter":{"noOfChars":int(doc,counter,&["NoOfChars"],None),"significance":parse_int(attr(doc,counter,"Significance"),None),"startVal":opt_text(doc,counter,&["StartVal"]),"endVal":opt_text(doc,counter,&["EndVal"]),"stepSize":int(doc,counter,&["StepSize"],None),"clrStCntType":text(doc,counter,&["ClrStCntType"])}
        },
        "text":{"pitch":int(doc,font,&["Pitch"],None),"xMag":int(doc,font,&["XMag"],None),"defaultPitch":13,
            "face":opt_text(doc,font,&["Face"]),"family":opt_text(doc,font,&["Family"]),"pitchResolution":int(doc,font,&["PitchResolution"],None),"yMag":int(doc,font,&["YMag"],None),"ttSize":int(doc,font,&["TTSize"],None),"txtDir":opt_text(doc,font,&["TxtDir"]),"charSpace":int(doc,font,&["CharSpace"],None),
            "bold":bold.and_then(|_|parse_int(raw_text(doc,bold),Some(0.0))),"boldWeight":attr(doc,bold,"Weight"),"italic":italic.and_then(|_|parse_int(raw_text(doc,italic),Some(0.0)))},
        "barcode":if dm.is_some()||native_type.is_some(){Some(json!({"clsid":text(doc,node,&["CLSID"]),"quietMargin":quiet.and_then(|_|parse_int(raw_text(doc,quiet),Some(0.0))),"bcH":bch.and_then(|_|parse_int(raw_text(doc,bch),None)),"nativeType":native_type,"dataMatrix":matrix}))}else{None},
        "_konva":null
    });
    if native_type == Some(18) {
        let barcode = direct(doc, node, &["Barcode"]);
        let qr = direct(doc, barcode, &["QR"]);
        field["barcode"]["qr"] = qr_settings(doc, qr);
        field["barcode"]["bcH"] = json!(int(doc,barcode,&["BcH"],None));
        field["barcode"]["quietMargin"] = json!(int(doc,barcode,&["QuietMargin"],None));
        field["barcode"]["dataMatrix"] = Value::Null;
        field["text"] = Value::Null;
    }
    if native_type == Some(1) {
        let barcode = direct(doc, node, &["Barcode"]);
        let subtype = direct(doc, barcode, &["Code128"]);
        let hr = direct(doc, barcode, &["HR"]);
        let font = direct(doc, hr, &["HRFont"]);
        field["barcode"]["code128"] = json!({
            "mag":int(doc,barcode,&["Mag"],None),
            "checkDigit":int(doc,barcode,&["CheckDigit"],None),
            "manualEncoding":int(doc,subtype,&["ManualCode128Encoding"],None),
            "bearerBars":int(doc,subtype,&["BearerBars"],None),
            "bearerBox":int(doc,subtype,&["BearerBox"],None),
            "hGauge":int(doc,subtype,&["HGauge"],None),
            "bearerSize":int(doc,subtype,&["BearerSize"],None),
            "qmSize":int(doc,subtype,&["QMSize"],None),
            "hr":hr.map(|_|json!({
                "displayed":int(doc,hr,&["HRDisplayed"],None),
                "position":opt_text(doc,hr,&["HRPos"]),
                "printCheckDigit":int(doc,hr,&["HRPrintCheckDigit"],None),
                "face":opt_text(doc,font,&["Face"]),
                "family":opt_text(doc,font,&["Family"]),
                "pitch":int(doc,font,&["Pitch"],None)
            }))
        });
        if let Some(segments) = code128_source_segments(doc, id) {
            field["data"]["srcField"] = segments[0]["srcField"].clone();
            field["data"]["code128Segments"] = json!(segments);
        }
        field["text"] = Value::Null;
    }
    if field["barcode"]["dataMatrix"].is_object() && module.is_none() {
        field["barcode"]["dataMatrix"]["moduleSize"] = json!(infer_module_size(&field));
    }
    if let Some(block) = direct(doc, text_node, &["Block"]) {
        let block = Some(block);
        field["block"] = json!({
            "clsid":text(doc,node,&["CLSID"]),
            "width":int(doc,block,&["BlkW"],None),
            "height":int(doc,block,&["BlkH"],None),
            "minFontSize":int(doc,block,&["MinFontSize"],None),
            "justification":opt_text(doc,block,&["BlkJustify"]),
            "hyphenation":int(doc,block,&["Hyphenation"],None),
            "compatibility":parse_int(attr(doc,block,"Compatibility"),None)
        });
    }
    if graphic.is_some() {
        let subtype = ["StaticGfx", "VariableGfx", "EmbeddedGfx"].iter()
            .find_map(|tag| direct(doc, graphic, &[tag]));
        field["graphic"] = json!({
            "clsid":text(doc,node,&["CLSID"]),
            "width":int(doc,graphic,&["GfxW"],None),
            "height":int(doc,graphic,&["GfxH"],None),
            "static":direct(doc,graphic,&["StaticGfx"]).is_some(),
            "embedded":direct(doc,graphic,&["EmbeddedGfx"]).is_some(),
            "aspectRatio":int(doc,subtype,&["AspectRatio"],Some(1.0)),
            "resizeFrame":int(doc,subtype,&["ResizeFrame"],Some(0.0)),
            "logoReferencePrinter":int(doc,subtype,&["LogoReferencePrinter"],Some(0.0))
        });
        field["text"] = Value::Null;
    }
    field
}

pub fn parse_document(doc: &XmlDocument, options: &Value) -> Value {
    let root = Some(doc.root);
    let header = direct(doc, root, &["Header"]);
    let designed = attr(doc, header, "DesignedFor").unwrap_or("").trim();
    let (model, mode) = regex::Regex::new(r"(?i)^(.*?)(?:\s*-\s*(Intermittent|Continuous))$")
        .unwrap()
        .captures(designed)
        .map(|m| {
            (
                m[1].trim().to_owned(),
                if m[2].eq_ignore_ascii_case("Intermittent") {
                    "Intermittent"
                } else {
                    "Continuous"
                }
                .to_owned(),
            )
        })
        .unwrap_or_else(|| (designed.to_owned(), String::new()));
    let source = options
        .get("sourceFileName")
        .filter(|v| !v.is_null())
        .or_else(|| options.get("sourcePath").filter(|v| !v.is_null()))
        .or_else(|| {
            (options["source"] == "file")
                .then(|| options.get("title"))
                .flatten()
        })
        .and_then(Value::as_str)
        .unwrap_or("");
    let clst = text(doc, header, &["ClStVersionInfo"]);
    let source_units: Vec<u16> = source.encode_utf16().collect();
    let metadata_mode =
        crate::clst::version_info::recognize_file_metadata_mode(clst, Some(&source_units));
    let mut offsets = Vec::new();
    if let Some(header) = header {
        for id in doc
            .children(header)
            .filter(|&id| doc.elements[id].name == "DateOffset")
        {
            let node = Some(id);
            let name = attr(doc, node, "Name").unwrap_or("");
            let def = direct(doc, node, &["DefaultOffset"]);
            let cur = direct(doc, node, &["CurrentOffset"]);
            let parts = |node| json!({"y":int_text(doc,node,&["Year"],Some(0.0)),"m":int_text(doc,node,&["Month"],Some(0.0)),"d":int_text(doc,node,&["Day"],Some(0.0))});
            offsets.push(json!({"sourceName":name,"name":name,"default":parts(def),"current":cur.map(|_|parts(cur))}));
        }
    }
    let sub = direct(doc, root, &["SubImage"]);
    let sh = direct(doc, sub, &["SubHeader"]);
    let width = geometry::parse_dimension(text(doc, sh, &["ImageWidth"]));
    let height = geometry::parse_dimension(text(doc, sh, &["ImageHeight"]));
    let yres = parse_float(Some(text(doc, sh, &["YRes"])), Some(0.0)).filter(|v| *v > 0.0);
    let fields: Vec<Value> = sub
        .map(|id| {
            doc.children(id)
                .filter(|&id| doc.elements[id].name == "Field")
                .map(|id| parse_field(doc, id))
                .collect()
        })
        .unwrap_or_default();
    json!({
        "docMeta":{"version":attr(doc,root,"Version"),"units":geometry::parse_measurement_units(text(doc,header,&["Units"])),"designedFor":designed,"clStVersionInfo":clst,"sourceFileName":source,"clStIncludeFileMetadata":metadata_mode,"printerModel":model,"printMode":mode},
        "dateOffsetsLoaded":!offsets.is_empty(),"dateOffsetsDirty":false,"dateOffsets":offsets,
        "subImage":{"imageReference":attr(doc,sub,"ImageReference").unwrap_or("1"),"width":width,"height":height,"maxWidth":geometry::parse_dimension(text(doc,sh,&["MaxImageWidth"])).or(width),"maxHeight":geometry::parse_dimension(text(doc,sh,&["MaxImageHeight"])).or(height),"xRes":parse_float(Some(text(doc,sh,&["XRes"])),Some(0.0)),"yRes":yres,"printerType":attr(doc,sh,"PrinterType").unwrap_or(&model).trim(),"orientation":int_text(doc,sh,&["CurrentOrientation"],Some(0.0)),"usedSizeDirty":false},
        "fields":fields
    })
}

pub fn dispatch(method: &str, args: &Value) -> Result<Value, String> {
    let xml = args["xml"].as_str().ok_or("Missing XML source")?;
    let document = XmlDocument::parse(xml)?;
    match method {
        "document" => Ok(parse_document(&document, &args["options"])),
        "field" => Ok(parse_field(&document, document.root)),
        "segments" => Ok(json!(parse_segments(&document, document.root))),
        _ => Err(format!("Unknown CIFF parser method: {method}")),
    }
}
