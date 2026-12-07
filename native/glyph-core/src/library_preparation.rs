//! Renderer-side library finalization rules, independent of the font service.
use crate::ciff::XmlDocument;
use serde_json::{json, Value};
fn children(doc: &XmlDocument, parent: usize, name: &str) -> Vec<usize> {
    doc.elements
        .iter()
        .enumerate()
        .filter(|(_, e)| e.parent == Some(parent) && e.name == name)
        .map(|(i, _)| i)
        .collect()
}
fn text(doc: &XmlDocument, parent: usize, name: &str) -> String {
    doc.child(parent, name)
        .map(|i| doc.elements[i].text.clone())
        .unwrap_or_default()
}
pub fn dispatch(method: &str, a: &Value) -> Result<Value, String> {
    match method {
        "plan" => {
            let fields = a["fields"].as_array().ok_or("LIBRARY_VALUE")?;
            let mut requests = Vec::new();
            for change in a["changes"].as_array().ok_or("LIBRARY_VALUE")? {
                let matches: Vec<_> = fields
                    .iter()
                    .enumerate()
                    .filter(|(_, f)| {
                        f["name"] == change["field"]
                            && f["subImage"].as_i64() == change["image"].as_i64().map(|i| i - 1)
                    })
                    .collect();
                if matches.len() != 1 {
                    return Err("LIBRARY_VALUE".into());
                }
                let (index, field) = matches[0];
                if field["printed"] != true || change["after"] == "" {
                    continue;
                }
                if a["fonts"] != true
                    || field["value"] != change["after"]
                    || a["issues"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .any(|i| i["code"] == "bounds" && i["field"] == field["name"])
                {
                    return Err("LIBRARY_GEOMETRY".into());
                }
                requests.push(index);
            }
            let doc = XmlDocument::parse(a["xml"].as_str().ok_or("LIBRARY_VALUE")?)
                .map_err(|_| "LIBRARY_VALUE")?;
            let header = doc.child(doc.root, "Header").ok_or("LIBRARY_VALUE")?;
            let images:Vec<_>=children(&doc,doc.root,"SubImage").into_iter().map(|image|json!({"fields":children(&doc,image,"Field").into_iter().map(|f|json!({"name":doc.elements[f].attributes.get("Name").cloned().unwrap_or_default(),"fldType":text(&doc,f,"FldType"),"calculatedData":text(&doc,f,"CalcData")})).collect::<Vec<_>>()})).collect();
            let count: usize = images
                .iter()
                .map(|i| i["fields"].as_array().unwrap().len())
                .sum();
            let template = json!({"dateOffsetCount":children(&doc,header,"DateOffset").len(),"subImages":images});
            let original = text(&doc, header, "ClStVersionInfo");
            Ok(
                json!({"requests":requests,"template":template,"original":original.trim_matches(crate::js_whitespace),"counts":{"dateOffsetCount":template["dateOffsetCount"],"subImageCount":template["subImages"].as_array().unwrap().len(),"fieldCount":count}}),
            )
        }
        "measurement" => {
            let n = |v: &Value| v.as_f64().unwrap_or(f64::NAN);
            let r = |v: f64| (v + 0.5).floor();
            let w = r(n(&a["measured"]["width"]) * 10000.0 / n(&a["request"]["xRes"]));
            let h = r(n(&a["measured"]["height"]) * 10000.0 / n(&a["request"]["yRes"]));
            if !(w > 0.0
                && h > 0.0
                && w <= r(n(&a["field"]["width"]) * 100.0)
                && h <= r(n(&a["field"]["height"]) * 100.0))
            {
                return Err("LIBRARY_GEOMETRY".into());
            }
            Ok(json!(true))
        }
        _ => Err(format!("Unknown library preparation method: {method}")),
    }
}
