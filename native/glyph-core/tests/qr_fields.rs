use glyph_core::{ciff, dispatch};
use serde_json::{json, Value};

const FIELD: &str = concat!(
    r#"<Field Name="Field01"><FldType>Barcode</FldType><CLSID>{7A4AA4CF-F5CD-11D4-8DAE-0050DAFE8A9F}</CLSID>"#,
    "<X>4217</X><Y>1050</Y><W>1025</W><H>1025</H><Ln>1</Ln><CalcData><![CDATA[ABC]]></CalcData>",
    r#"<Data><Object Reference=""><DataType>0</DataType><MaxNoOfChars>10</MaxNoOfChars><Default><![CDATA[ABC]]></Default></Object></Data>"#,
    "<Barcode><BcH>1025</BcH><HR><HRFont/></HR><QR><ModuleSize>25</ModuleSize><QRVersion>4</QRVersion></QR></Barcode></Field>",
);

fn parse(xml: &str) -> Value {
    ciff::dispatch("parser.field", &json!({"xml":xml})).unwrap()
}

fn patch(xml: &str, field: &Value, value: &str) -> String {
    ciff::field_patch::existing(xml, field, value, None, None).unwrap()
}

#[test]
fn videojet_qr_roundtrips_and_only_edited_settings_change() {
    let source = FIELD.replace("<QR>", r#"<QR keep="1"><Extension><QRVersion>99</QRVersion></Extension>"#);
    let mut field = parse(&source);
    assert_eq!(field["barcode"]["nativeType"], 18);
    assert!(field["text"].is_null());
    assert_eq!(field["barcode"]["qr"]["version"], 4.0);
    assert_eq!(field["barcode"]["qr"]["moduleSize"], 25.0);
    assert_eq!(field["barcode"]["qr"]["errorLevel"], 1);
    assert!(field["barcode"]["quietMargin"].is_null());
    assert_eq!(patch(&source, &field, "ABC"), source);

    field["barcode"]["qr"] = json!({"moduleSize":50,"version":40,"errorLevel":3,"mirror":1});
    field["barcode"]["quietMargin"] = json!(0);
    field["barcode"]["bcH"] = json!(8850);
    field["geom"]["w"] = json!(8850);
    field["geom"]["h"] = json!(8850);
    field["data"]["defaultValue"] = json!("DEF");
    let edited = patch(&source, &field, "DEF");
    let expected = source.replace("ABC", "DEF").replace("1025", "8850")
        .replace("<QR keep", "<QuietMargin>0</QuietMargin><QR keep")
        .replace("<ModuleSize>25", "<ModuleSize>50").replace("<QRVersion>4", "<QRVersion>40")
        .replace("</QR>", "<QRErrorLevel>H</QRErrorLevel><QRMirror>1</QRMirror></QR>");
    assert_eq!(edited, expected);
    let reopened = parse(&edited);
    assert_eq!(reopened["barcode"]["qr"]["errorLevel"], 3);
    assert_eq!(patch(&edited, &reopened, "DEF"), edited);
}

#[test]
fn optional_settings_keep_vendor_defaults_spelling_and_unknown_data() {
    let original = "<QR><ModuleSize>25</ModuleSize><QRVersion>4</QRVersion></QR>";
    for (subtype, level) in [
        ("<QR/>", Some(1)),
        ("<QR><QRVersion>AUTO</QRVersion><QRErrorLevel>M</QRErrorLevel></QR>", Some(1)),
        ("<QR><ModuleSize>025</ModuleSize><QRErrorLevel>Q</QRErrorLevel><QRMirror>01</QRMirror></QR>", Some(2)),
        ("<QR><QRErrorLevel>vendor</QRErrorLevel></QR>", None),
    ] {
        let source = FIELD.replace(original, subtype);
        let mut field = parse(&source);
        assert_eq!(field["barcode"]["qr"]["errorLevel"].as_u64(), level);
        assert_eq!(patch(&source, &field, "ABC"), source);
        field["barcode"]["qr"]["errorLevel"] = json!(0);
        let edited = patch(&source, &field, "ABC");
        assert!(edited.contains("<QRErrorLevel>L</QRErrorLevel>"));
        assert_eq!(parse(&edited)["barcode"]["qr"]["errorLevel"], 0);
    }

    let other = r#"<Object Index="1"><DataType>5</DataType><SrcField SrcFieldName="GTIN"/></Object>"#;
    let multi = FIELD.replace("</Data>", &format!("{other}</Data>"));
    let mut field = parse(&multi);
    field["barcode"]["qr"]["version"] = json!(0);
    assert_eq!(patch(&multi, &field, "ABC"), multi.replace("<QRVersion>4", "<QRVersion>AUTO"));

    let linked = FIELD.replace("<DataType>0", "<DataType>5")
        .replace("</Object>", r#"<SrcField SrcFieldName="GTIN"><StartChar>2</StartChar><NoOfChars>3</NoOfChars></SrcField></Object>"#);
    let mut field = parse(&linked);
    field["barcode"]["qr"]["mirror"] = json!(1);
    assert_eq!(patch(&linked, &field, "ABC"), linked.replace("</QR>", "<QRMirror>1</QRMirror></QR>"));
    assert_eq!(parse(&patch(&linked, &field, "ABC"))["data"], field["data"]);
    field["barcode"]["qr"]["mirror"] = json!(0);
    field["data"]["srcField"] = json!("renamed");
    let renamed = patch(&linked, &field, "ABC");
    assert_eq!(renamed, linked.replace("GTIN", "renamed"));
    field["data"]["srcField"] = Value::Null;
    field["data"]["dataType"] = json!(0);
    assert_eq!(patch(&renamed, &field, "ABC"), FIELD);
}

#[test]
fn new_qr_has_a_single_literal_object_and_old_snapshots_recover_the_subtype() {
    let options = json!({"barcodeType":"QR", "value":"ABC", "errorLevel":2});
    let plan = dispatch("editorCreation.create", &json!({"fldType":"Barcode","options":options})).unwrap();
    assert!(plan["composition"].is_null());
    assert_eq!(plan["helpers"], json!([]));
    let field = &plan["field"];
    assert_eq!(field["geom"]["w"], 1025.0);
    assert_eq!(field["barcode"]["bcH"], field["geom"]["h"]);
    assert_eq!(field["data"]["dataType"], 0);
    let xml = ciff::field_patch::new_field(field, "ABC", None, None).unwrap();
    assert!(xml.contains("<QR><ModuleSize>25</ModuleSize><QRVersion>4</QRVersion><QRErrorLevel>Q</QRErrorLevel></QR>"));
    assert!(!xml.contains("<Text>"));
    assert_eq!(patch(&xml, &parse(&xml), "ABC"), xml);
    let mut older = parse(FIELD);
    older["barcode"] = Value::Null;
    let restored = dispatch("snapshot.restore", &json!({"snapshot":json!({"fields":[older]}).to_string(),
        "line1":"","line2":FIELD,"gridOptions":[1],"gridMm":1})).unwrap();
    assert_eq!(restored["state"]["fields"][0]["barcode"], parse(FIELD)["barcode"]);
}

#[test]
fn malformed_creation_options_are_rejected_before_commit() {
    for (key, value) in [("version", json!(41)), ("errorLevel", json!(4)), ("mirror", json!(2)),
        ("quietMargin", json!(-1)), ("moduleSize", json!(0)), ("width", json!(0)), ("value", json!(""))] {
        let mut options = json!({"barcodeType":"QR"});
        options[key] = value;
        assert!(dispatch("editorCreation.create", &json!({"fldType":"Barcode","options":options})).is_err());
    }
}
