use glyph_core::{ciff, dispatch};
use serde_json::{json, Value};

fn parse(xml: &str) -> Value {
    ciff::dispatch("parser.field", &json!({"xml":xml})).unwrap()
}

#[test]
fn supplied_rotated_logo_retains_source_dimensions_and_lossless_xml() {
    let xml = include_str!("fixtures/saturn-graphic.ciff");
    let document = ciff::XmlDocument::parse(xml).unwrap();
    let fields: Vec<_> = document.elements.iter().enumerate()
        .filter(|(_, node)| node.name == "Field").collect();
    let (id, node) = fields.last().unwrap();
    let field = ciff::parser::parse_field(&document, *id);
    assert_eq!(field["fldType"], "StaticGraphic");
    assert_eq!(field["orientation"], 270);
    assert_eq!(field["geom"]["w"], 950.0);
    assert_eq!(field["geom"]["h"], 1858.0);
    assert_eq!(field["graphic"], json!({
        "clsid":"{6AE09851-D80F-11D4-8DAE-0050DAFE8A9F}",
        "width":2667.0,"height":5208.0,"static":true,"embedded":false,
        "aspectRatio":1.0,"resizeFrame":0.0,"logoReferencePrinter":0.0
    }));
    assert!(field["text"].is_null());
    let source = &xml[node.start..node.end];
    let unchanged = ciff::field_patch::existing(source, &field,
        field["calcData"].as_str().unwrap(), None, None).unwrap();
    assert_eq!(unchanged, source);
    let mut moved = field.clone();
    moved["geom"]["x"] = json!(100);
    let changed = ciff::field_patch::existing(source, &moved,
        moved["calcData"].as_str().unwrap(), None, None).unwrap();
    assert_eq!(changed, source.replacen("<X>25</X>", "<X>100</X>", 1));
}

#[test]
fn graphic_settings_are_nested_and_unknown_extensions_survive() {
    let xml = r#"<Field Name="Logo"><FldType>StaticGraphic</FldType><X>0</X><Y>0</Y><W>100</W><H>200</H><CalcData><![CDATA[C:\logo.bmp]]></CalcData><Data><Object Reference=""><DataType>0</DataType><Default><![CDATA[C:\logo.bmp]]></Default></Object></Data><Graphic Vendor="keep"><GfxW>300</GfxW><GfxH>400</GfxH><StaticGfx><AspectRatio>0</AspectRatio><ResizeFrame>1</ResizeFrame><LogoReferencePrinter>1</LogoReferencePrinter><Future>yes</Future></StaticGfx><Extra/></Graphic></Field>"#;
    let mut field = parse(xml);
    assert_eq!(field["graphic"]["aspectRatio"], 0.0);
    assert_eq!(field["graphic"]["resizeFrame"], 1.0);
    assert_eq!(field["graphic"]["logoReferencePrinter"], 1.0);
    assert_eq!(ciff::field_patch::existing(xml, &field, "C:\\logo.bmp", None, None).unwrap(), xml);
    field["graphic"]["aspectRatio"] = json!(1);
    assert_eq!(ciff::field_patch::existing(xml, &field, "C:\\logo.bmp", None, None).unwrap(),
        xml.replace("<AspectRatio>0</AspectRatio>", "<AspectRatio>1</AspectRatio>"));
}

#[test]
fn new_image_placement_and_undo_keep_graphics_without_text_properties() {
    let options = json!({"sourcePath":"##ASCII##424D", "width":1140,"height":2230,
        "graphic":{"width":2667,"height":5208,"embedded":true,"static":false}});
    let field = dispatch("editorCreation.create", &json!({
        "fldType":"StaticGraphic","options":options,"existingNames":["Field00"]
    })).unwrap()["field"].clone();
    assert_eq!(field["name"], "Field01");
    assert_eq!(field["geom"]["w"], 1140.0);
    assert!(field["text"].is_null());
    let xml = ciff::field_patch::new_field(&field, field["calcData"].as_str().unwrap(), None, None).unwrap();
    assert!(!xml.contains("<Text>"));
    assert!(xml.contains("<Graphic><GfxW>2667</GfxW><GfxH>5208</GfxH><EmbeddedGfx/></Graphic>"));
    let reloaded = parse(&xml);
    assert_eq!(reloaded["graphic"]["embedded"], true);
    assert_eq!(reloaded["data"]["defaultValue"], "##ASCII##424D");
    let draft = dispatch("placementPreview.drafts", &json!({"request":{
        "kind":"field","fldType":"StaticGraphic","options":options
    }})).unwrap();
    assert_eq!(draft[0]["graphic"], field["graphic"]);
    assert_eq!(draft[0]["geom"]["x"], 0);
    let snapshot = glyph_core::template_session::editor_snapshot(&json!({"fields":[field]}), &json!([]));
    assert_eq!(snapshot["fields"][0]["graphic"], draft[0]["graphic"]);
    assert_eq!(dispatch("rendererRules.selection.textBounds", &json!({"field":draft[0]})).unwrap(), false);
    assert_eq!(dispatch("rendererRules.selection.textBounds", &json!({"field":{"fldType":"Graphic"}})).unwrap(), true);
    assert_eq!(dispatch("rendererRules.selection.textBounds", &json!({"field":{"fldType":"VendorLogo","graphic":true}})).unwrap(), false);
}
