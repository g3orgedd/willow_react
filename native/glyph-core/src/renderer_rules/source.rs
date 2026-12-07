use super::*;
use crate::ciff::geometry::{calculate_image_bounds, BoundsBarcode, BoundsField, Geometry};
use std::collections::HashMap;

fn child_text(node: &Value, tag: &str) -> Value {
    list(&node["children"])
        .iter()
        .find(|child| child["tag"] == tag)
        .map(|child| child["text"].clone())
        .unwrap_or(json!(""))
}
fn snapshot(args: &Value) -> Value {
    let source = &args["source"];
    if source.is_null() {
        return Value::Null;
    }
    let children = list(&source["children"]);
    let header = children
        .iter()
        .find(|child| child["tag"] == "SubHeader")
        .unwrap_or(&Value::Null);
    let fields=children.iter().filter(|child|child["tag"]=="Field").map(|field|{
        let mut geom=json!({});for key in ["X","Y","W","H"] {geom[key.to_lowercase()]=integer(&child_text(field,key),json!(0));}
            json!({"name":nullable_string(&field["name"]),"printed":trimmed(&child_text(field,"Displayed"))!="0","orientation":numeric(orientation(&child_text(field,"Orientation"))),"geom":geom})
    }).collect::<Vec<_>>();
    let width = integer(&child_text(header, "ImageWidth"), Value::Null);
    let height = integer(&child_text(header, "ImageHeight"), Value::Null);
    let max_width = integer(&child_text(header, "MaxImageWidth"), Value::Null);
    let max_height = integer(&child_text(header, "MaxImageHeight"), Value::Null);
    json!({"hasImageSize":is_number(&width)&&is_number(&height)&&n(&width)>=0.0&&n(&height)>=0.0,
        "workspaceWidth":if max_width.is_null(){width.clone()}else{max_width},"workspaceHeight":if max_height.is_null(){height.clone()}else{max_height},"width":width,"height":height,"fields":fields})
}
fn resolve_name(field: &Value, source: &HashMap<String, &Value>) -> Option<String> {
    let name = field.get("sourceName").filter(|value| !value.is_null())?;
    let original = string(name);
    if source.contains_key(&original) {
        return Some(original);
    }
    let current = nullable_string(&field["name"]);
    Some(if source.contains_key(&current) {
        current
    } else {
        original
    })
}
fn difference(args: &Value) -> Value {
    let source = &args["source"];
    if source.is_null() {
        return json!({"sourceAvailable":false,"changed":true,"reasons":["source-unavailable"],"sourceWidth":null,"sourceHeight":null,"hasSourceImageSize":false});
    }
    let originals = list(&source["fields"]);
    let fields = list(&args["fields"]);
    let by_name: HashMap<_, _> = originals
        .iter()
        .map(|field| (string(&field["name"]), field))
        .collect();
    let mut matches: HashMap<String, Vec<&Value>> = HashMap::new();
    for field in fields {
        if let Some(name) = resolve_name(field, &by_name) {
            matches.entry(name).or_default().push(field);
        }
    }
    let mut reasons = Vec::new();
    for original in originals {
        let name = string(&original["name"]);
        let candidates = matches.get(&name).map(Vec::as_slice).unwrap_or(&[]);
        if candidates.len() > 1 {
            reasons.push(format!("topology:duplicate:{name}"));
        }
        let Some(field) = candidates.first() else {
            if truthy(&original["printed"]) {
                reasons.push(format!("topology:removed:{name}"));
            }
            continue;
        };
        if truthy(&field["printed"]) != truthy(&original["printed"]) {
            reasons.push(format!("visibility:{name}"));
            continue;
        }
        if !truthy(&original["printed"]) {
            continue;
        }
        if orientation(&field["orientation"]) != n(&original["orientation"]) {
            reasons.push(format!("orientation:{name}"));
        }
        if ["x", "y", "w", "h"]
            .iter()
            .any(|key| number(field["geom"].get(key)) != number(original["geom"].get(key)))
        {
            reasons.push(format!("geometry:{name}"));
        }
    }
    for (index, field) in fields.iter().enumerate() {
        if truthy(&field["printed"])
            && resolve_name(field, &by_name).is_none_or(|name| !by_name.contains_key(&name))
        {
            reasons.push(format!(
                "topology:added:{}",
                if truthy(&field["name"]) {
                    string(&field["name"])
                } else {
                    index.to_string()
                }
            ));
        }
    }
    json!({"sourceAvailable":true,"changed":!reasons.is_empty(),"reasons":reasons,"sourceWidth":source["width"],"sourceHeight":source["height"],"hasSourceImageSize":source["hasImageSize"]})
}
fn bounds(fields: &Value) -> Value {
    let fields = list(fields)
        .iter()
        .filter(|field| field["printed"] != false && truthy(&field["geom"]))
        .map(|field| {
            let geom = &field["geom"];
            let barcode = &field["barcode"]["nativeType"];
            let native_type = barcode
                .as_f64()
                .filter(|value| {
                    value.is_finite()
                        && value.fract() == 0.0
                        && *value >= i32::MIN as f64
                        && *value <= i32::MAX as f64
                })
                .map(|value| value as i32);
            BoundsField {
                printed: true,
                geom: Geometry {
                    x: number(geom.get("x")),
                    y: number(geom.get("y")),
                    w: number(geom.get("w")),
                    h: number(geom.get("h")),
                },
                orientation: orientation(&field["orientation"]) as i32,
                fld_type: nullable_string(&field["fldType"]),
                barcode: Some(BoundsBarcode { native_type }),
            }
        })
        .collect::<Vec<_>>();
    let size = calculate_image_bounds(&fields);
    json!({"width":numeric(size.width),"height":numeric(size.height)})
}
fn used_size(args: &Value) -> Value {
    let sub = &args["subImage"];
    if !truthy(sub) {
        return json!({"size":{"width":0,"height":0},"updates":null});
    }
    let diff = &args["sourceDiff"];
    if !truthy(diff) {
        return json!({"request":"sourceDiff"});
    }
    let preserved = truthy(&diff["sourceAvailable"])
        && !truthy(&diff["changed"])
        && truthy(&diff["hasSourceImageSize"]);
    let size = if preserved {
        json!({"width":diff["sourceWidth"],"height":diff["sourceHeight"]})
    } else {
        bounds(&args["fields"])
    };
    let mut updates = json!({"width":size["width"],"height":size["height"],"usedSizeDirty":false});
    if !preserved
        && sub["printerType"] == "Line"
        && is_number(&sub["maxWidth"])
        && n(&sub["maxWidth"]).is_finite()
        && n(&size["width"]) > n(&sub["maxWidth"])
    {
        updates["maxWidth"] = size["width"].clone();
        updates["workspaceWidth"] = size["width"].clone();
    }
    json!({"size":size,"updates":updates})
}
fn hardware_validation(args: &Value) -> Value {
    let validation = &args["validation"];
    let prefix = nullable_string(&args["prefix"]);
    let mut result = validation
        .as_object()
        .cloned()
        .map(Value::Object)
        .unwrap_or(json!({}));
    for key in ["invalidPrintableFieldNames", "invalidHardwareFieldNames"] {
        result[key] = if truthy(&validation[key]) {
            validation[key].clone()
        } else {
            json!([])
        };
    }
    let mut errors = list(&validation["structuralErrors"])
        .iter()
        .filter(|error| !string(error).starts_with(&prefix))
        .cloned()
        .collect::<Vec<_>>();
    errors.extend_from_slice(list(&args["errors"]));
    result["structuralErrors"] = json!(errors);
    result
}
pub(super) fn dispatch(method: &str, args: &Value) -> Result<Value> {
    Ok(match method {
        "snapshot" => snapshot(args),
        "diff" => difference(args),
        "usedSize" => used_size(args),
        "hardwareValidation" => hardware_validation(args),
        _ => return Err(format!("Unknown renderer source rule: {method}")),
    })
}
