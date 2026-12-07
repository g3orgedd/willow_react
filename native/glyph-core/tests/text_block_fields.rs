use glyph_core::{ciff, dispatch};
use serde_json::{json, Value};

fn parse(xml: &str) -> Value {
    ciff::dispatch("parser.field", &json!({"xml":xml})).unwrap()
}
fn supplied() -> (&'static str, Value) {
    let xml = include_str!("fixtures/text-block.ciff");
    let doc = ciff::XmlDocument::parse(xml).unwrap();
    let (id, node) = doc.elements.iter().enumerate().find(|(_, node)| node.name == "Field").unwrap();
    (&xml[node.start..node.end], ciff::parser::parse_field(&doc, id))
}

#[test]
fn supplied_block_retains_frame_multiline_data_and_exact_source_xml() {
    let (source, field) = supplied();
    assert_eq!(field["fldType"], "ComplexText");
    assert_eq!(field["geom"], json!({"x":225.0,"y":142.0,"w":2000.0,"h":2000.0}));
    assert_eq!(field["block"], json!({
        "clsid":"{9A1D9CED-4EA5-11D5-8DAE-0050DAFE8A9F}",
        "width":2000.0,"height":2000.0,"minFontSize":4.0,
        "justification":null,"hyphenation":null,"compatibility":0.0
    }));
    assert_eq!(field["data"]["defaultValue"], "Block Field\n1\n2\n3\n4\n5");
    assert_eq!(ciff::field_patch::existing(source, &field, field["calcData"].as_str().unwrap(), None, None).unwrap(), source);
    let mut moved = field.clone();
    moved["geom"]["x"] = json!(300);
    assert_eq!(ciff::field_patch::existing(source, &moved, field["calcData"].as_str().unwrap(), None, None).unwrap(),
        source.replacen("<X>225</X>", "<X>300</X>", 1));
}

#[test]
fn block_settings_patch_only_direct_children_and_reopen() {
    let source = r#"<Field Name="B"><FldType>ComplexText</FldType><X>0</X><Y>0</Y><W>2000</W><H>1200</H><Data><Object Reference=""><DataType>0</DataType><Default><![CDATA[one
two]]></Default></Object></Data><Text><Font><Pitch>10</Pitch></Font><Block Compatibility="0" Vendor="keep"><BlkW>2000</BlkW><BlkH>1200</BlkH><MinFontSize>4</MinFontSize><Future><BlkW>999</BlkW></Future></Block></Text></Field>"#;
    let mut field = parse(source);
    field["block"]["width"] = json!(1500.0);
    field["block"]["minFontSize"] = json!(6.0);
    field["block"]["justification"] = json!("Right");
    field["block"]["hyphenation"] = json!(1.0);
    let changed = ciff::field_patch::existing(source, &field, "", None, None).unwrap();
    assert!(changed.contains("<Block Compatibility=\"0\" Vendor=\"keep\">"));
    assert!(changed.contains("<Future><BlkW>999</BlkW></Future>"));
    assert!(changed.contains("<BlkJustify>Right</BlkJustify><Hyphenation>1</Hyphenation>"));
    assert_eq!(parse(&changed)["block"], field["block"]);
}

#[test]
fn new_blocks_have_native_identity_and_survive_placement_history_and_reload() {
    let options = json!({"value":"Новая строка\nВторая строка","width":1800,"height":1200,
        "text":{"pitch":10,"face":"Arial"},"block":{"minFontSize":5,"justification":"Centre","hyphenation":1}});
    let field = dispatch("editorCreation.create", &json!({"fldType":"ComplexText","options":options,
        "existingNames":["Field00"],"nativeFonts":true})).unwrap()["field"].clone();
    assert_eq!(field["name"], "Field01");
    assert!(field.get("_nativeTextGeometryDirty").is_none());
    assert_eq!(field["geom"]["w"], 1800.0);
    let xml = ciff::field_patch::new_field(&field, field["calcData"].as_str().unwrap(), None, None).unwrap();
    assert!(xml.contains("<CLSID>{9A1D9CED-4EA5-11D5-8DAE-0050DAFE8A9F}</CLSID>"));
    assert!(xml.contains("<Block Compatibility=\"0\"><BlkW>1800</BlkW><BlkH>1200</BlkH><MinFontSize>5</MinFontSize><BlkJustify>Centre</BlkJustify><Hyphenation>1</Hyphenation></Block>"));
    let reloaded = parse(&xml);
    assert_eq!(reloaded["block"]["width"], 1800.0);
    assert_eq!(reloaded["data"]["defaultValue"], options["value"]);
    let draft = dispatch("placementPreview.drafts", &json!({"request":{
        "kind":"field","fldType":"ComplexText","options":options
    }})).unwrap();
    assert_eq!(draft[0]["block"], field["block"]);
    assert_eq!(draft[0]["geom"]["x"], 0);
    let snapshot = glyph_core::template_session::editor_snapshot(&json!({"fields":[field]}), &json!([]));
    assert_eq!(snapshot["fields"][0]["block"], draft[0]["block"]);
    let mut legacy_field = reloaded.clone();
    legacy_field.as_object_mut().unwrap().remove("block");
    let restored = dispatch("snapshot.restore", &json!({"snapshot":json!({"fields":[legacy_field]}).to_string(),
        "line1":"","line2":xml,"gridOptions":[1],"gridMm":1})).unwrap();
    assert_eq!(restored["state"]["fields"][0]["block"], reloaded["block"]);
}

#[test]
fn empty_optional_block_and_unknown_metadata_are_lossless() {
    let source = r#"<Field Name="B"><FldType>ComplexText</FldType><X>0</X><Y>0</Y><W>0</W><H>0</H><Data/><Text><Font/><Block Vendor="v"/></Text></Field>"#;
    let field = parse(source);
    assert_eq!(ciff::field_patch::existing(source, &field, "", None, None).unwrap(), source);
}

#[test]
fn native_placement_keeps_sub_dot_frame_dimensions_and_top_left_anchor() {
    let field = json!({"fldType":"ComplexText","block":{"width":2001,"height":1201},
        "geom":{"x":225,"y":142,"w":2001,"h":1201}});
    let entry = json!({"width":240,"height":144,"request":{"xRes":1200,"yRes":1200,"face":"Arial"}});
    let metrics = dispatch("placementPreview.nativeMetrics", &json!({"field":field,
        "entry":entry,"vector":false,"scale":4})).unwrap();
    assert_eq!(metrics["geom"], json!({"w":2001,"h":1201}));
    let offset = dispatch("placementPreview.nativeOffset", &json!({"item":{"field":field,
        "nativeEntry":entry},"scale":4})).unwrap();
    assert_eq!(offset, json!({"x":0.0,"y":0.0}));
}
