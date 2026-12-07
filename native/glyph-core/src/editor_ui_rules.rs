//! Editor UI decisions. DOM nodes, measurements, translation and event ownership
//! stay with the host; this module returns stable indices and declarative plans.
use crate::ciff::lossless::truthy;
use serde_json::{json, Value};

fn items(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn number(value: &Value) -> f64 {
    value.as_f64().unwrap_or_else(|| match value.as_str() {
        Some("Infinity") => f64::INFINITY,
        Some("-Infinity") => f64::NEG_INFINITY,
        _ => f64::NAN,
    })
}
fn numeric(value: f64) -> Value {
    if value.is_nan() {
        json!("NaN")
    } else if value == f64::INFINITY {
        json!("Infinity")
    } else if value == f64::NEG_INFINITY {
        json!("-Infinity")
    } else {
        json!(value)
    }
}
fn edit_number(value: f64) -> Value {
    if value.is_finite() && !(value == 0.0 && value.is_sign_negative()) {
        json!(value)
    } else {
        json!({"__glyphEditorUiNumber":if value==0.0 {"-0".into()} else {crate::ciff::counter::number_string(value)}})
    }
}
fn min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.min(b)
    }
}
fn max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.max(b)
    }
}
fn round(value: f64) -> f64 {
    if value - value.floor() >= 0.5 {
        value.ceil()
    } else {
        value.floor()
    }
}
fn menu(args: &Value, phase: &str) -> Value {
    let rect = &args["rect"];
    let viewport = &args["viewport"];
    let left = number(&viewport["left"]);
    let top = number(&viewport["top"]);
    let vw = number(&viewport["width"]);
    let vh = number(&viewport["height"]);
    let width = number(&rect["width"]);
    let requested = number(&args["requestedWidth"]);
    let preferred = if requested.is_finite() && requested > 0.0 {
        requested
    } else {
        width
    };
    let width = min(max(preferred, 120.0), max(0.0, vw - 16.0));
    if phase == "menuWidth" {
        return json!({"width":numeric(width.floor()),"maxHeight":280});
    }
    let below = top + vh - 8.0 - number(&rect["bottom"]) - 4.0;
    let above = number(&rect["top"]) - 4.0 - top - 8.0;
    let open_above = below < number(&args["preferredHeight"]) && above > below;
    let available = max(0.0, if open_above { above } else { below });
    if phase == "menuHeight" {
        return json!({"maxHeight":numeric(min(min(280.0,available),max(0.0,vh-16.0)).floor())});
    }
    let rendered = number(&args["renderedHeight"]);
    let preferred_left = number(&rect["left"])
        + if args["centered"] == true {
            (number(&rect["width"]) - width) / 2.0
        } else {
            0.0
        };
    let x = max(left + 8.0, min(preferred_left, left + vw - 8.0 - width));
    let y = max(
        top + 8.0,
        min(
            if open_above {
                number(&rect["top"]) - 4.0 - rendered
            } else {
                number(&rect["bottom"]) + 4.0
            },
            top + vh - 8.0 - rendered,
        ),
    );
    json!({"left":numeric(round(x)),"top":numeric(round(y))})
}

pub fn dispatch(method: &str, args: &Value) -> Result<Value, String> {
    Ok(match method {
        "fontModel" => {
            let faces = items(&args["faces"]);
            let styles = items(&args["styles"]);
            let mut options = items(&args["available"]).to_vec();
            let mut missing = Vec::new();
            for (i, face) in faces.iter().enumerate() {
                if !options.contains(face) {
                    options.push(face.clone());
                    missing.push(i);
                }
            }
            let mixed_face = faces.iter().any(|f| Some(f) != faces.first());
            let mixed_style = styles.iter().any(|s| Some(s) != styles.first());
            json!({"missing":missing,"mixedFace":mixed_face,"face":if mixed_face {json!("")}else{faces.first().cloned().unwrap_or(Value::Null)},
                "mixedStyle":mixed_style,"style":if mixed_style {json!("")}else{styles.first().cloned().unwrap_or(Value::Null)},
                "unavailable":items(&args["unavailable"]).contains(&json!(true))})
        }
        "fontStyleEdit" => {
            if !truthy(&args["style"]) {
                Value::Null
            } else {
                let style = args["style"]
                    .as_str()
                    .ok_or("Font style must be a string")?;
                json!({"bold":style.contains("bold"),"italic":style.contains("italic")})
            }
        }
        "segmentEdit" => {
            let count = args["count"].as_u64().ok_or("Invalid segment count")? as usize;
            if count > 1_000_000 {
                return Err("Segment count exceeds the supported allocation limit".into());
            }
            let index = args["index"].as_i64().unwrap_or(-1);
            let mut order = (0..count).collect::<Vec<_>>();
            let action = args["action"].as_str().unwrap_or("");
            let mut result = json!({});
            match action {
                "add" => {
                    result["append"] =
                        json!({"index":count,"srcField":null,"defaultValue":"","dataType":5});
                }
                "del" => {
                    // JavaScript splice clamps both positive and negative indices.
                    let at = if index < 0 {
                        (count as i64 + index).max(0) as usize
                    } else {
                        (index as usize).min(count)
                    };
                    if at < count {
                        order.remove(at);
                    }
                    result["order"] = json!(order);
                }
                "up" if index > 0 && (index as usize) < count => {
                    order.swap(index as usize - 1, index as usize);
                    result["order"] = json!(order);
                }
                "down" if index >= 0 && (index as usize) + 1 < count => {
                    order.swap(index as usize + 1, index as usize);
                    result["order"] = json!(order);
                }
                "source" => {
                    result["patch"] = json!({"srcField":if truthy(&args["value"]) {args["value"].clone()}else{Value::Null}});
                }
                "default" => {
                    result["patch"] = json!({"defaultValue":args["value"]});
                }
                _ => {}
            }
            result
        }
        "fieldModel" => {
            let kind = args["type"].as_str().unwrap_or("");
            let matrix = kind == "Barcode" && args["hasMatrix"] == true;
            let graphic = matches!(kind, "StaticGraphic" | "VariableGraphic" | "EmbeddedGraphic");
            let date = kind == "DateText" || kind == "OffsetDateText";
            let time = kind == "TimeText";
            json!({"matrix":matrix,"maxCharacters":!matrix && !date && !time && !graphic,"fixed":kind=="FixedText",
                "counter":kind=="CounterText","dynamic":date || time || kind=="CounterText", "dateTime":date || time,
                "date":date,"time":time,"offset":kind=="OffsetDateText","dateType":if kind=="OffsetDateText" {"calculated"}else{"current"}})
        }
        "dateTypeEdit" => {
            let calculated = args["value"] == "calculated";
            let next = if calculated {
                "OffsetDateText"
            } else {
                "DateText"
            };
            json!({"type":next,"changed":args["type"]!=next,"offset":calculated})
        }
        "numericEdit" => {
            let value = number(&args["value"]);
            let kind = args["kind"].as_str().unwrap_or("");
            if kind == "counterValue" {
                json!(crate::ciff::counter::number_string(max(0.0, round(value))))
            } else {
                edit_number(match kind {
                    "dimension" => max(1.0, value),
                    "xMag" => max(
                        number(&args["min"]),
                        min(number(&args["max"]), round(value)),
                    ),
                    "counterDigits" | "counterStep" => max(1.0, round(value)),
                    "quietMargin" => max(0.0, round(value)),
                    _ => return Err(format!("Unknown inspector numeric edit: {kind}")),
                })
            }
        }
        "menuWidth" | "menuHeight" | "menuPosition" => menu(args, method),
        "preferences" => json!(items(&args["entries"])
            .iter()
            .filter(|entry| entry[1].is_boolean())
            .cloned()
            .collect::<Vec<_>>()),
        "sections" => {
            let names = items(&args["names"]);
            let mut order = items(&args["order"]).to_vec();
            for name in names {
                if !order.contains(name) {
                    order.push(name.clone());
                }
            }
            json!(order
                .iter()
                .filter_map(|name| {
                    let indices = names
                        .iter()
                        .enumerate()
                        .filter_map(|(i, n)| (n == name).then_some(i))
                        .collect::<Vec<_>>();
                    (!indices.is_empty()).then(|| json!({"name":name,"indices":indices}))
                })
                .collect::<Vec<_>>())
        }
        "selection" => {
            let name = &args["name"];
            let additive = args["additive"] == true;
            if !truthy(name) {
                json!({"set":!additive,"names":[],"activate":false,"preferred":null})
            } else {
                let mut selected = if additive {
                    items(&args["selected"]).to_vec()
                } else {
                    vec![]
                };
                if additive && args["toggle"] == true && selected.contains(name) {
                    selected.retain(|v| v != name);
                } else if !selected.contains(name) {
                    selected.push(name.clone());
                }
                json!({"set":true,"names":selected,"activate":args["exists"]==true,"preferred":name})
            }
        }
        "dependents" => json!(items(&args["fields"])
            .iter()
            .enumerate()
            .filter_map(|(index, f)| (f["hasMatrix"] == true
                && (!truthy(&args["source"]) || items(&f["sources"]).contains(&args["source"])))
            .then_some(index))
            .collect::<Vec<_>>()),
        "editable" => json!(args["type"] == "FixedText"),
        "focusIssue" => {
            let issue = &args["issue"];
            let eligible = !truthy(&issue["subImage"])
                && issue["code"] != "name"
                && args["hasDocument"] == true
                && args["hasField"] == true;
            let section = if issue["code"] == "bounds" || issue["code"] == "overlap" {
                "geometry"
            } else if args["hasMatrix"] == true {
                "datamatrix"
            } else {
                "content"
            };
            json!({"eligible":eligible,"section":section})
        }
        "stringOptions" => {
            let current = &args["current"];
            let options = items(&args["options"]);
            let mut values = Vec::new();
            let mut indices = Vec::new();
            let custom = truthy(current) && !options.contains(current);
            if custom {
                values.push(current.clone());
            }
            for (index, value) in options.iter().enumerate() {
                if !values.contains(value) {
                    values.push(value.clone());
                    indices.push(index);
                }
            }
            json!({"custom":custom,"indices":indices})
        }
        "dateOptions" => {
            let format = args["format"].as_str().unwrap_or("");
            let format = if format.is_empty() {
                "dd/MM/yy"
            } else {
                format
            };
            let locale = args["locale"].as_str().unwrap_or("");
            let locale = if locale.is_empty() { "en" } else { locale };
            let current = format!("{format}::{locale}");
            let options = items(&args["options"]);
            let custom = !options.contains(&json!(current));
            let mut values = if custom { vec![json!(current)] } else { vec![] };
            let mut indices = Vec::new();
            for (index, value) in options.iter().enumerate() {
                if !values.contains(value) {
                    values.push(value.clone());
                    indices.push(index);
                }
            }
            json!({"current":current,"format":format,"locale":locale,"custom":custom,"indices":indices})
        }
        "separatorValue" => {
            let current = if args["value"].is_null() {
                &args["fallback"]
            } else {
                &args["value"]
            };
            if items(&args["options"]).contains(current) {
                current.clone()
            } else {
                args["fallback"].clone()
            }
        }
        "separatorKey" => match args["value"].as_str() {
            Some("") => json!("separator.none"),
            Some(" ") => json!("separator.space"),
            Some(":") => json!("separator.colon"),
            Some(".") => json!("separator.dot"),
            Some(",") => json!("separator.comma"),
            Some("-") => json!("separator.dash"),
            Some("\\") => json!("separator.backslash"),
            _ => Value::Null,
        },
        "textModal" => {
            let mode = args["presetMode"] == true;
            let rows=items(&args["presets"]).iter().map(|p| {
                let exists=p["exists"]==true; let checked=p["checked"]==true && !exists;
                let visible=mode && checked;
                let preview=if truthy(&p["value"]) {p["value"].clone()} else {p["defaultPreview"].clone()};
                json!({"disabled":exists,"checked":checked,"showVariant":visible,"preview":preview})
            }).collect::<Vec<_>>();
            let selected = rows
                .iter()
                .enumerate()
                .filter_map(|(i, r)| (r["checked"] == true).then_some(i))
                .collect::<Vec<_>>();
            let missing = selected.iter().any(|i| {
                args["presets"][*i]["hasVariants"] == true && !truthy(&args["presets"][*i]["value"])
            });
            json!({"rows":rows,"selectedCount":selected.len(),"disabled":mode && (selected.is_empty() || missing)})
        }
        "matrixModal" => {
            json!({"snLength":if args["snValue"]=="0000000000000" {"13"}else{"6"},"disabled":!truthy(&args["symbolSize"]) || !truthy(&args["snValue"])})
        }
        _ => return Err(format!("Unknown editor UI rule: {method}")),
    })
}
