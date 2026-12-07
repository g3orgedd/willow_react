use super::*;
use std::collections::HashSet;

fn selected(args: &Value) -> Vec<Value> {
    let names = list(&args["selected"])
        .iter()
        .filter(|value| value.is_u64())
        .cloned()
        .collect::<Vec<_>>();
    if !names.is_empty() {
        return names;
    }
    if truthy(&args["primaryValue"]) && args["primary"].is_u64() {
        vec![args["primary"].clone()]
    } else {
        Vec::new()
    }
}
fn set_selected(args: &Value) -> Value {
    let mut seen = HashSet::new();
    let names = list(&args["names"])
        .iter()
        .filter_map(Value::as_u64)
        .filter(|index| seen.insert(*index))
        .collect::<Vec<_>>();
    let primary = args["primary"]
        .as_u64()
        .filter(|index| truthy(&args["primaryValue"]) && names.contains(index))
        .or_else(|| names.last().copied());
    json!({"names":names,"primary":primary})
}
fn list_selection(args: &Value) -> Value {
    let visible = list(&args["visible"]);
    let target = &args["name"];
    if truthy(&args["shift"]) {
        let anchor = if visible.contains(&args["anchor"]) {
            &args["anchor"]
        } else if visible.contains(&args["selectedName"]) {
            &args["selectedName"]
        } else {
            &Value::Null
        };
        let from = visible.iter().position(|name| name == anchor);
        let to = visible.iter().position(|name| name == target);
        if let (Some(from), Some(to)) = (from, to) {
            return json!({"names":visible[from.min(to)..=from.max(to)],"changeAnchor":false});
        }
    }
    json!({"names":[target],"changeAnchor":true})
}
fn graphic(field: &Value) -> bool {
    truthy(&field["graphic"]) || matches!(field["fldType"].as_str(),
        Some("StaticGraphic" | "VariableGraphic" | "EmbeddedGraphic"))
}
fn presentation(args: &Value) -> Result<Value> {
    let field = &args["field"];
    let kind = field["fldType"].as_str().unwrap_or("");
    let (icon, key) = match kind {
        "Barcode" if truthy(&field["barcode"]["qr"]) => ("qr", "tool.qr"),
        "Barcode" if truthy(&field["barcode"]["code128"]) => ("barcode", "tool.code128"),
        "Barcode" if truthy(&field["barcode"]["dataMatrix"]) => {
            let dm = &field["barcode"]["dataMatrix"];
            let symbol = if truthy(&dm["symbolSize"]) {
                trimmed(&dm["symbolSize"])
            } else {
                String::new()
            };
            let suffix = symbol
                .find(['x', 'X', '×'])
                .and_then(|index| {
                    let left = symbol[..index].trim_matches(crate::js_whitespace);
                    let right = symbol[index..]
                        .chars()
                        .next()
                        .map(|ch| &symbol[index + ch.len_utf8()..])?
                        .trim_matches(crate::js_whitespace);
                    (!left.is_empty()
                        && !right.is_empty()
                        && left.bytes().all(|c| c.is_ascii_digit())
                        && right.bytes().all(|c| c.is_ascii_digit()))
                    .then(|| format!("{left}×{right}"))
                })
                .unwrap_or(symbol);
            return Ok(
                json!({"icon":"/resourses/Icons/datamatrix_24dp.svg","key":"tool.datamatrix","suffix":suffix}),
            );
        }
        "FixedText" => (
            "text_fields",
            if crate::editor_dynamic::dispatch("isUser", &json!({"field":field}))? == true {
                "field.userEnteredText"
            } else {
                "field.fixedText"
            },
        ),
        "ComplexText" => ("printer/description", "tool.textBlock"),
        "DateText" => ("calendar_month", "tool.date"),
        "OffsetDateText" => ("calendar_month", "field.offsetDate"),
        "TimeText" => ("clock_loader", "tool.time"),
        "CounterText" => ("decimal_increase", "tool.counter"),
        "StaticGraphic" | "VariableGraphic" | "EmbeddedGraphic" => ("toolbox/image", "tool.image"),
        _ => return Ok(json!({"icon":"/resourses/Icons/text_fields_24dp.svg","fallback":true})),
    };
    Ok(json!({"icon":format!("/resourses/Icons/{icon}_24dp.svg"),"key":key,"suffix":""}))
}
fn list_rows(args: &Value) -> Value {
    let fields = list(&args["fields"]);
    let printed = fields
        .iter()
        .filter(|field| truthy(&field["printed"]))
        .count();
    let query = trimmed(&args["query"]);
    let candidates = fields
        .iter()
        .enumerate()
        .filter(|(_, field)| {
            args["filter"] == "printed" && truthy(&field["printed"])
                || args["filter"] == "hidden" && !truthy(&field["printed"])
        })
        .map(|(index, _)| index)
        .collect::<Vec<_>>();
    if !query.is_empty() && args.get("nameKeys").is_none() {
        return json!({"request":"nameKeys","indices":candidates});
    }
    let indices = candidates
        .into_iter()
        .filter(|&index| {
            query.is_empty()
                || args["nameKeys"][index.to_string()]
                    .as_str()
                    .unwrap_or("")
                    .contains(&query)
        })
        .collect::<Vec<_>>();
    json!({"counts":{"printed":printed,"hidden":fields.len()-printed},"empty":!query.is_empty()&&indices.is_empty(),"indices":indices})
}
pub(super) fn dispatch(method: &str, args: &Value) -> Result<Value> {
    Ok(match method {
        "get" => json!(selected(args)),
        "set" => set_selected(args),
        "has" => json!(args["name"].is_u64() && selected(args).contains(&args["name"])),
        "list" => list_selection(args),
        "menu" => json!(!truthy(&args["selected"])),
        "presentation" => return presentation(args),
        "rows" => list_rows(args),
        "textBounds" => json!(
            truthy(&args["field"])
                && !graphic(&args["field"])
                && !(args["field"]["fldType"] == "Barcode"
                    && (truthy(&args["field"]["barcode"]["dataMatrix"]) || truthy(&args["field"]["barcode"]["code128"]) || truthy(&args["field"]["barcode"]["qr"])))
        ),
        "visibility" => {
            let field = &args["field"];
            let text = truthy(field)
                && !graphic(field)
                && !(field["fldType"] == "Barcode" && (truthy(&field["barcode"]["dataMatrix"]) || truthy(&field["barcode"]["code128"]) || truthy(&field["barcode"]["qr"])));
            if args["selectionOnly"] == true {
                json!(
                    text && !truthy(&field["printed"])
                        && !truthy(&args["showHidden"])
                        && truthy(&args["selected"])
                )
            } else if !truthy(field) {
                json!(false)
            } else if truthy(&field["printed"]) {
                field["printed"].clone()
            } else if truthy(&args["showHidden"]) {
                args["showHidden"].clone()
            } else {
                json!(text && truthy(&args["selected"]))
            }
        }
        _ => return Err(format!("Unknown renderer selection rule: {method}")),
    })
}
