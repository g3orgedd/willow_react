use glyph_core::{ciff, dispatch};
use serde_json::{json, Value};

const PAYLOAD: &str = "05000159380829261103644G2LUZ7100";
const FIELD: &str = r#"<Field Name="fs_batch_code"><FldType>Barcode</FldType><CLSID>{43C2458C-D5B0-11D4-800A-005004D10645}</CLSID><X>2508</X><Y>258</Y><W>7150</W><H>1742</H><Ln>1</Ln><Orientation>270</Orientation><CalcData><![CDATA[05000159380829261103644G2LUZ7100]]></CalcData><LoggedField></LoggedField><Data><Object Reference=""><DataType>5</DataType><Default><![CDATA[05000159380829261103644G2LUZ7100]]></Default><SrcField SrcFieldName="fs_lot"/></Object></Data><Barcode><Mag>250</Mag><BcH>1742</BcH><HR><HRFont><Family>DontCare</Family><Pitch>20</Pitch></HRFont></HR><CheckDigit>1</CheckDigit><Code128/></Barcode></Field>"#;

fn parse(xml: &str) -> Value {
    ciff::dispatch("parser.field", &json!({"xml":xml})).unwrap()
}

#[test]
fn rotated_linked_barcode_roundtrips_and_edits_only_requested_values() {
    let mut field = parse(FIELD);
    let barcode = &field["barcode"];
    assert_eq!(barcode["nativeType"], 1);
    assert_eq!(barcode["code128"]["mag"], 250.0);
    assert_eq!(barcode["code128"]["hr"]["pitch"], 20.0);
    assert_eq!(barcode["bcH"], 1742.0);
    assert_eq!(field["orientation"], 270);
    assert_eq!(field["data"]["srcField"], "fs_lot");
    assert!(field["text"].is_null());
    assert_eq!(ciff::field_patch::existing(FIELD, &field, PAYLOAD, None, None).unwrap(), FIELD);

    field["barcode"]["code128"]["mag"] = json!(333);
    field["data"]["srcField"] = json!("Lot 2");
    let changed = ciff::field_patch::existing(FIELD, &field, PAYLOAD, None, None).unwrap();
    assert_eq!(changed, FIELD.replace("fs_lot", "Lot 2").replace("<Mag>250", "<Mag>333"));

    let mut legacy = field;
    legacy["barcode"] = Value::Null;
    let restored = dispatch("snapshot.restore", &json!({"snapshot":json!({"fields":[legacy]}).to_string(),
        "line1":"","line2":FIELD,"gridOptions":[1],"gridMm":1})).unwrap();
    assert_eq!(restored["state"]["fields"][0]["barcode"], parse(FIELD)["barcode"]);
}

#[test]
fn new_barcode_and_placement_share_geometry_and_do_not_add_datamatrix_helpers() {
    let options = json!({"barcodeType":"Code128","value":"ABC123","mag":333,"width":4833,"bcH":750});
    let plan = dispatch("editorCreation.create", &json!({"fldType":"Barcode","options":options,"existingNames":["Field00"]})).unwrap();
    assert!(plan["composition"].is_null());
    assert_eq!(plan["helpers"], json!([]));
    let field = &plan["field"];
    assert_eq!(field["name"], "Field01");
    let draft = dispatch("placementPreview.drafts", &json!({"request":{"kind":"field","fldType":"Barcode","options":options}})).unwrap();
    assert_eq!(draft[0]["barcode"], field["barcode"]);
    assert_eq!(draft[0]["geom"]["w"], field["geom"]["w"]);
    assert_eq!(draft[0]["geom"]["x"], 0);
    let xml = ciff::field_patch::new_field(field, "ABC123", None, None).unwrap();
    let reloaded = parse(&xml);
    assert_eq!(reloaded["barcode"]["code128"]["mag"], 333.0);
    assert_eq!(reloaded["geom"]["w"], 4833.0);
    assert_eq!(reloaded["data"]["dataType"], 0.0);
    assert_eq!(reloaded["data"]["defaultValue"], "ABC123");
    assert!(xml.contains("<HR><HRFont/></HR><CheckDigit>1</CheckDigit><Code128/>"));
    assert!(!xml.contains("<Text>"));
    assert!(!xml.contains("<DataMatrix"));
    assert_eq!(ciff::field_patch::existing(&xml,&reloaded,"ABC123",None,None).unwrap(), xml);
}

#[test]
fn feature_edits_preserve_source_extensions_and_load_into_older_snapshots() {
    let source = FIELD.replace("<Code128/>", concat!(
        "<Code128><BearerBars>001</BearerBars><BearerSize>320</BearerSize>",
        "<QMSize>500</QMSize><Extension keep=\"yes\"/></Code128>"
    ));
    let mut field = parse(&source);
    let code = &field["barcode"]["code128"];
    assert_eq!(code["bearerBars"], 1.0);
    assert_eq!(code["bearerSize"], 320.0);
    assert_eq!(code["qmSize"], 500.0);
    assert!(code["bearerBox"].is_null() && code["hGauge"].is_null());
    assert_eq!(ciff::field_patch::existing(&source, &field, PAYLOAD, None, None).unwrap(), source);

    let mut older = field.clone();
    let older_code = older["barcode"]["code128"].as_object_mut().unwrap();
    for key in ["bearerBars", "bearerBox", "hGauge", "bearerSize", "qmSize"] {
        older_code.remove(key);
    }
    older_code.insert("bearerBars".into(), json!(0));
    let restored = dispatch("snapshot.restore", &json!({
        "snapshot":json!({"fields":[older]}).to_string(), "line1":"", "line2":source,
        "gridOptions":[1], "gridMm":1
    })).unwrap();
    let restored_code = &restored["state"]["fields"][0]["barcode"]["code128"];
    assert_eq!(restored_code["bearerBars"], 0);
    assert_eq!(restored_code["bearerSize"], 320.0);
    assert_eq!(restored_code["qmSize"], 500.0);

    let code = &mut field["barcode"]["code128"];
    code["bearerBars"] = json!(0);
    code["bearerBox"] = json!(1);
    code["hGauge"] = json!(1);
    code["hr"]["displayed"] = json!(1);
    let edited = ciff::field_patch::existing(&source, &field, PAYLOAD, None, None).unwrap();
    assert!(edited.contains(concat!(
        "<Code128><BearerBars>0</BearerBars><BearerBox>1</BearerBox><HGauge>1</HGauge>",
        "<BearerSize>320</BearerSize><QMSize>500</QMSize><Extension keep=\"yes\"/></Code128>"
    )));
    assert!(edited.contains("<HR><HRDisplayed>1</HRDisplayed><HRFont><Family>DontCare</Family>"));
    let reloaded = parse(&edited);
    assert_eq!(reloaded["barcode"]["code128"]["bearerBars"], 0.0);
    assert_eq!(reloaded["barcode"]["code128"]["bearerBox"], 1.0);
    assert_eq!(reloaded["barcode"]["code128"]["hGauge"], 1.0);
}

#[test]
fn optional_features_expand_only_the_containers_requested_by_an_edit() {
    for hr in ["", "<HR/>"] {
        let source = FIELD.replace("<HR><HRFont><Family>DontCare</Family><Pitch>20</Pitch></HRFont></HR>", hr);
        let mut field = parse(&source);
        assert_eq!(ciff::field_patch::existing(&source, &field, PAYLOAD, None, None).unwrap(), source);
        field["barcode"]["quietMargin"] = json!(0);
        field["barcode"]["code128"]["hr"] = json!({"displayed":1});
        field["barcode"]["code128"]["bearerBars"] = json!(1);
        field["barcode"]["code128"]["bearerBox"] = json!(0);
        let edited = ciff::field_patch::existing(&source, &field, PAYLOAD, None, None).unwrap();
        assert!(edited.contains(concat!(
            "<HR><HRDisplayed>1</HRDisplayed><HRFont/></HR><CheckDigit>1</CheckDigit>",
            "<QuietMargin>0</QuietMargin><Code128><BearerBars>1</BearerBars></Code128>"
        )));
        assert_eq!(parse(&edited)["barcode"]["quietMargin"], 0.0);
    }
}
