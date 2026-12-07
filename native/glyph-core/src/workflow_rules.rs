//! Wizard presentation plans and tab geometry. DOM identities, focus and scrolling
//! are host effects; source models, printer/save algorithms are unchanged.
use crate::ciff::lossless::{js_number, truthy};
use serde_json::{json, Value};
fn text(v: &Value) -> String {
    crate::template_snapshot::string(v)
}
fn number(v: &Value) -> f64 {
    if let Some(s) = v.get("__glyphWorkflowNumber").and_then(Value::as_str) {
        return match s {
            "NaN" => f64::NAN,
            "Infinity" => f64::INFINITY,
            "-Infinity" => f64::NEG_INFINITY,
            "-0" => -0.,
            _ => f64::NAN,
        };
    }
    js_number(v)
}
fn output(v: f64) -> Value {
    if !v.is_finite() || v == 0. && v.is_sign_negative() {
        json!({"__glyphWorkflowNumber":if v.is_nan(){"NaN"}else if v==0.{"-0"}else if v>0.{"Infinity"}else{"-Infinity"}})
    } else {
        json!(v)
    }
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn clamp(min: f64, max: f64, v: f64) -> f64 {
    if min.is_nan() || max.is_nan() || v.is_nan() {
        f64::NAN
    } else {
        min.max(max.min(v))
    }
}
fn title(step: &Value) -> Value {
    let key = text(step);
    ["choose", "base", "source", "dm", "fields", "summary"]
        .iter()
        .enumerate()
        .find(|(i, _)| i.to_string() == key)
        .map(|(_, v)| json!(v))
        .unwrap_or(Value::Null)
}
fn replace_literal(source: &str, needle: char, replacement: &str, first: bool) -> String {
    // String.replace's literal replacement tokens use the ORIGINAL source for
    // $` and $', even for a global replacement; there are no capture groups.
    let mut result = String::new();
    let mut cursor = 0;
    for (at, c) in source.char_indices() {
        if c != needle {
            continue;
        }
        result.push_str(&source[cursor..at]);
        let end = at + c.len_utf8();
        let mut chars = replacement.chars();
        while let Some(c) = chars.next() {
            if c != '$' {
                result.push(c);
                continue;
            }
            match chars.next() {
                Some('$') => result.push('$'),
                Some('&') => result.push(needle),
                Some('`') => result.push_str(&source[..at]),
                Some('\'') => result.push_str(&source[end..]),
                Some(c) => {
                    result.push('$');
                    result.push(c);
                }
                None => result.push('$'),
            }
        }
        cursor = end;
        if first {
            break;
        }
    }
    result.push_str(&source[cursor..]);
    result
}
fn summary(args: &Value) -> Result<Value, String> {
    let d = &args["draft"];
    let mode = &d["dataSourceMode"];
    let party = mode == "party-code";
    let mut selected = vec![];
    for (key, label) in [
        ("productDate", "fieldProductDate"),
        ("expirationDate", "fieldExpirationDate"),
        ("party", "fieldParty"),
        ("team", "fieldTeam"),
        ("rNum", "fieldRNum"),
        ("packingDate", "fieldPackingDate"),
        ("time", "fieldTime"),
    ] {
        if crate::preset_recipe::dispatch("fieldAvailable", &json!({"key":key,"sourceMode":mode}))?
            != true
            || !truthy(&d["fields"][key]["enabled"])
        {
            continue;
        }
        let f = &d["fields"][key];
        let format = text(&f["format"]);
        let sep = text(&f["separator"]);
        let details = if mode == "server-full" {
            vec![json!({"key":"server"})]
        } else if party {
            vec![json!({"key":"printerInput"})]
        } else if key == "time" {
            vec![
                json!({"key":"printer"}),
                json!({"text":replace_literal(&format,':',&sep,false)}),
            ]
        } else {
            let mut parts = vec![
                json!({"key":if f["generation"]=="printer-offset"{"dateCalculated"}else{"dateCurrent"}}),
                json!({"text":replace_literal(&format,'/',&sep,false)}),
            ];
            if format.contains("MMM") {
                parts.push(json!({"key":if f["locale"]=="ru"{"localeRu"}else{"localeEn"}}));
            }
            if f["generation"] == "printer-offset" {
                parts.push(json!({"key":"offsetSummary","values":f["offset"]}));
            }
            parts
        };
        selected.push(json!({"key":key,"label":label,"details":details}));
    }
    let symbol = if truthy(&d["dataMatrix"]["symbolSize"]) {
        text(&d["dataMatrix"]["symbolSize"])
    } else {
        String::new()
    };
    let symbol = if let Some((_, c)) = symbol.char_indices().find(|(_, c)| *c == 'x' || *c == 'X') {
        replace_literal(&symbol, c, " × ", true)
    } else {
        symbol
    };
    Ok(
        json!({"partyCode":party,"selected":selected,"symbolSize":symbol,
      "sourceLabel":if party{"sourcePartyCode"}else if mode=="server-full"{"sourceServerFull"}else{"sourcePrinterRest"},
      "sourceDescription":if party{"sourcePartyCodeDescription"}else if mode=="server-full"{"sourceServerFullDescription"}else{"sourcePrinterRestDescription"}}),
    )
}
fn action(a: &Value) -> Value {
    let action = a["action"].as_str().unwrap_or("");
    if action == "next" && !truthy(&a["valid"]) {
        return json!({"render":false,"updates":[],"controls":[]});
    }
    let mut updates = Vec::new();
    let mut controls = Vec::new();
    let update = |path: &[&str], value: Option<&Value>| {
        let mut item = serde_json::Map::new();
        item.insert("path".into(), json!(path));
        if let Some(value) = value {
            item.insert("value".into(), value.clone());
        }
        Value::Object(item)
    };
    match action {
        "kind" => updates.push(update(&["creationKind"], a.get("value"))),
        "source" => updates.push(update(&["dataSourceMode"], a.get("value"))),
        "sn" => controls.push(json!({"id":"builderSnValue","value":if a["value"]=="13"{"0000000000000"}else{"000000"}})),
        "counter" => updates.push(update(&["partyCode","withBoxCounter"],Some(&json!(a["value"]=="true")))),
        "gtin" => updates.push(update(&["partyCode","gtinFieldName"],a.get("value"))),
        "weight" => {
            updates.push(update(&["partyCode","withWeight"],Some(&json!(a["value"]=="true"))));
            if a["value"]=="true" {
                updates.push(update(&["dataMatrix","symbolSize"],Some(&json!("24X24"))));
                controls.push(json!({"id":"builderSymbolSize","value":"24X24"}));
            }
        },
        _=>{},
    }
    let mut plan = json!({"render":true,"updates":updates,"controls":controls});
    if action == "next" {
        plan["step"] = if let Some(step) = a["step"].as_str() {
            json!(format!("{step}1"))
        } else {
            output(a.get("step").map(number).unwrap_or(f64::NAN) + 1.)
        };
    }
    if action == "back" {
        let step = a.get("step").map(number).unwrap_or(f64::NAN) - 1.;
        plan["step"] = output(if step.is_nan() { step } else { step.max(0.) });
    }
    plan
}

pub fn dispatch(method: &str, a: &Value) -> Result<Value, String> {
    Ok(match method {
        "action" => action(a),
        "summary" => return summary(a),
        "step" => {
            let d = &a["draft"];
            let step = &a["step"];
            let count = if d["creationKind"] == "empty" { 1 } else { 5 };
            let choices = |values: &Value, selected: &Value, fallback: &str| {
                list(values).iter().map(|v|json!({"selected":v==selected,"tabIndex":if v==selected||!truthy(selected)&&v==fallback{0}else{-1}})).collect::<Vec<_>>()
            };
            json!({"title":title(step),"stepCount":count,"hideProgress":step==0,"showProgressText":truthy(step),"create":d["creationKind"]=="empty"&&step==1||step==5,
       "kinds":choices(&a["kinds"],&d["creationKind"],"empty"),"sources":choices(&a["sources"],&d["dataSourceMode"],"server-full"),"progress":list(&a["progress"]).iter().map(|v|json!({"hidden":number(v)>count as f64,"complete":number(v)<number(step),"current":v==step,"title":title(v)})).collect::<Vec<_>>()})
        }
        "navigation" => {
            let i = number(&a["index"]);
            let len = number(&a["length"]);
            let key = a["key"].as_str().unwrap_or("");
            output(if a["tab"] == true {
                if i < 0. {
                    if a["shift"] == true {
                        len - 1.
                    } else {
                        0.
                    }
                } else {
                    (i + if a["shift"] == true { -1. } else { 1. } + len) % len
                }
            } else {
                match key {
                    "Home" => 0.,
                    "End" => len - 1.,
                    _ => {
                        (i + if key == "ArrowDown" || key == "ArrowRight" {
                            1.
                        } else {
                            -1.
                        } + len)
                            % len
                    }
                }
            })
        }
        "snLength" => json!(if a["value"] == "0000000000000" {
            "13"
        } else {
            "6"
        }),
        "undoButtons" => {
            json!({"undoDisabled":number(&a["undo"])<=1.,"redoDisabled":number(&a["redo"])==0.})
        }
        "reusable" => json!(
            a["hasTab"] == true
                && a["hasDocument"] != true
                && !truthy(&a["dirty"])
                && a["count"] == 1
        ),
        "scrollVisible" => {
            let current = number(&a["scrollLeft"]);
            let left = number(&a["active"]["left"]);
            let list_left = number(&a["list"]["left"]);
            if left < list_left {
                output((current - (list_left - left)).max(0.))
            } else if number(&a["active"]["right"]) > number(&a["list"]["right"]) {
                output(current + (left - list_left))
            } else {
                Value::Null
            }
        }
        "scrollTail" => {
            let widths = list(&a["widths"]);
            let gap = number(&a["gap"]);
            let width = number(&a["clientWidth"]);
            let sum = widths.iter().fold(0., |acc, v| acc + number(v))
                + gap * (widths.len().saturating_sub(1)) as f64;
            let hidden = sum <= width;
            json!({"hidden":hidden,"basis":output(if hidden{0.}else{(width-number(widths.last().unwrap_or(&Value::Null))-gap).max(0.)})})
        }
        "scrollSnap" => {
            let current = number(&a["scrollLeft"]);
            let left = number(&a["left"]);
            let targets = list(&a["tabs"]);
            if targets.is_empty() {
                Value::Null
            } else {
                let mut nearest = current + number(&targets[0]) - left;
                for v in &targets[1..] {
                    let target = current + number(v) - left;
                    if (target - current).abs() < (nearest - current).abs() {
                        nearest = target;
                    }
                }
                output(clamp(
                    0.,
                    (number(&a["scrollWidth"]) - number(&a["clientWidth"])).max(0.),
                    nearest,
                ))
            }
        }
        "menuPosition" => {
            let width = number(&a["menu"]["width"]);
            let height = number(&a["menu"]["height"]);
            let vw = number(&a["viewport"]["width"]);
            let vh = number(&a["viewport"]["height"]);
            let anchor = &a["anchor"];
            let (left, mut top) = if anchor["type"] == "point" {
                (number(&anchor["x"]), number(&anchor["y"]))
            } else {
                (
                    number(&anchor["right"]) - width,
                    number(&anchor["bottom"]) + 5.,
                )
            };
            if top + height > vh - 8. {
                top = if anchor["type"] == "point" {
                    number(&anchor["y"]) - height
                } else {
                    number(&anchor["top"]) - height - 5.
                };
            }
            json!({"left":output((clamp(8.,(vw-width-8.).max(8.),left)+0.5).floor()),"top":output((clamp(8.,(vh-height-8.).max(8.),top)+0.5).floor())})
        }
        "tabMenu" => {
            let tabs = list(&a["tabs"]);
            let reference = &a["reference"];
            let mut actions = serde_json::Map::new();
            for action in list(&a["actions"]) {
                let key = text(action);
                let disabled = if key == "rename" {
                    !tabs.iter().any(|t| t["id"] == *reference)
                } else {
                    crate::template_session::dispatch(
                        "closeIds",
                        &json!({"tabs":tabs,"reference":reference,"action":key}),
                    )?
                    .as_array()
                    .is_none_or(Vec::is_empty)
                };
                actions.insert(key, json!(disabled));
            }
            json!({"closeKey":if a["source"]=="context"{"tabs.closePlain"}else{"tabs.closeCurrent"},"disabled":actions})
        }
        "closeModal" => {
            let ids = list(&a["ids"]);
            let tabs = list(&a["tabs"]);
            let find = |id: &Value| tabs.iter().find(|t| t["id"] == *id);
            let count = ids
                .iter()
                .filter(|id| find(id).is_some_and(|tab| truthy(&tab["isDirty"])))
                .count();
            let batch = ids.len() > 1;
            json!({"batch":batch,"count":count,"title":ids.first().and_then(|id|find(id)).map(|t|&t["title"]).filter(|v|!v.is_null()).cloned().unwrap_or(json!("")),"singular":if a["language"]=="ru"{count%10==1&&count%100!=11}else{count==1}})
        }
        "topbar" => {
            let fallback = text(&a["fallback"]);
            let title = a
                .get("title")
                .filter(|v| !v.is_null())
                .map(text)
                .unwrap_or(fallback.clone());
            let title = title.trim_matches(crate::js_whitespace);
            let parts = ["printerModel", "headWidth", "printMode"]
                .iter()
                .map(|key| &a["details"][key])
                .filter(|v| truthy(v))
                .map(text)
                .collect::<Vec<_>>()
                .join(" · ");
            json!({"title":if title.is_empty(){fallback.as_str()}else{title},"dirty":truthy(&a["dirty"]),"meta":if parts.is_empty(){"—"}else{&parts}})
        }
        _ => return Err(format!("Unknown workflow rule: {method}")),
    })
}
