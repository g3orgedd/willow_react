//! Printer, library and version workspace rules. React retains opaque objects,
//! locale folding/Intl sorting and asynchronous effects; Rust returns plans/indices.
use crate::printer::config;
use serde_json::{json, Map, Value};
use std::collections::HashSet;
type Result<T> = std::result::Result<T, String>;

fn text(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}
fn array(v: &Value) -> Result<&Vec<Value>> {
    v.as_array()
        .ok_or_else(|| "Invalid workspace array.".into())
}
fn strings(v: &Value) -> Result<Vec<String>> {
    array(v)?
        .iter()
        .map(|v| {
            v.as_str()
                .map(String::from)
                .ok_or_else(|| "Invalid workspace name.".into())
        })
        .collect()
}
fn object(v: &Value) -> Result<Map<String, Value>> {
    v.as_object()
        .cloned()
        .ok_or_else(|| "Invalid workspace object.".into())
}
fn normalize(v: &Value) -> &str {
    text(v).trim_matches(crate::js_whitespace)
}
fn size_key(value: &str) -> String {
    value
        .chars()
        .filter(|c| !crate::js_whitespace(*c))
        .map(|c| match c {
            'x' | 'х' => '×',
            ',' => '.',
            _ => c,
        })
        .collect()
}
fn unique(values: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut seen = HashSet::new();
    values
        .into_iter()
        .filter(|value| seen.insert(value.clone()))
        .collect()
}
fn indices(names: &[String], selected: &[String]) -> Vec<usize> {
    let selected: HashSet<_> = selected.iter().collect();
    names
        .iter()
        .enumerate()
        .filter_map(|(index, name)| selected.contains(name).then_some(index))
        .collect()
}

pub fn dispatch(action: &str, args: &Value) -> Result<Value> {
    match action {
        "libraryModels" => {
            let mut models = Map::new();
            for model in array(&args["models"])? {
                let label = normalize(&model["label"]);
                if !label.is_empty() {
                    models.insert(normalize(&model["folded"]).to_string(), json!(label));
                }
            }
            Ok(json!(models
                .into_iter()
                .map(|(value, label)| json!({"value":value,"label":label}))
                .collect::<Vec<_>>()))
        }
        "libraryView" => {
            let checked = strings(&args["checked"])?;
            let checked: HashSet<_> = checked.iter().map(String::as_str).collect();
            let query = normalize(&args["query"]);
            let model = text(&args["model"]);
            let size = size_key(text(&args["size"]));
            let mut visible = Vec::new();
            let mut selectable = Vec::new();
            let mut selected = 0;
            for (index, file) in array(&args["files"])?.iter().enumerate() {
                if !normalize(&file["foldedName"]).contains(query)
                    || (!model.is_empty() && normalize(&file["foldedModel"]) != model)
                    || !size_key(text(&file["dimension"])).contains(&size)
                {
                    continue;
                }
                visible.push(index);
                if file["unreadable"] != true {
                    selectable.push(index);
                    if checked.contains(text(&file["name"])) {
                        selected += 1;
                    }
                }
            }
            Ok(
                json!({"visible":visible,"selectable":selectable,"selectedVisible":selected,"all":!selectable.is_empty() && selected==selectable.len()}),
            )
        }
        "jobsView" => {
            let selected = strings(&args["selected"])?;
            let selected: HashSet<_> = selected.iter().map(String::as_str).collect();
            let query = text(&args["query"]);
            let mut visible = Vec::new();
            let mut marked = 0;
            for (index, job) in array(&args["jobs"])?.iter().enumerate() {
                if text(&job["folded"]).contains(query) {
                    visible.push(index);
                    if selected.contains(text(&job["name"])) {
                        marked += 1;
                    }
                }
            }
            Ok(
                json!({"visible":visible,"selectedVisible":marked,"all":!visible.is_empty() && marked==visible.len()}),
            )
        }
        "selectionPlan" => {
            let visible = strings(&args["visible"])?;
            let name = text(&args["name"]);
            let library = args["mode"] == "library";
            let start = args["anchor"]
                .as_str()
                .and_then(|anchor| visible.iter().position(|item| item == anchor));
            let end = visible.iter().position(|item| item == name);
            if args["shift"] == true {
                if let (Some(start), Some(end)) = (start, end) {
                    let mut plan = json!({"anchor":args["anchor"],"mode":if library {"append"} else {"range"},"names":visible[start.min(end)..=start.max(end)]});
                    if !library {
                        plan["visible"] = json!(visible);
                    }
                    return Ok(plan);
                }
            }
            let mode = if args["shift"] == true {
                if library {
                    "ensure"
                } else {
                    "append"
                }
            } else if library || args["toggle"] == true {
                "toggle"
            } else {
                "single"
            };
            Ok(json!({"anchor":name,"mode":mode,"names":[name]}))
        }
        "selectionApply" => {
            let previous = strings(&args["previous"])?;
            let plan = &args["plan"];
            let names = strings(&plan["names"])?;
            let selected = match text(&plan["mode"]) {
                "range" => {
                    let visible = strings(&plan["visible"])?;
                    previous
                        .into_iter()
                        .filter(|name| !visible.contains(name))
                        .chain(names)
                        .collect()
                }
                "append" => unique(previous.into_iter().chain(names)),
                "ensure" => {
                    if names.first().is_some_and(|name| previous.contains(name)) {
                        return Ok(json!({"selected":previous,"unchanged":true}));
                    }
                    previous.into_iter().chain(names).collect()
                }
                "toggle" => {
                    if names.first().is_some_and(|name| previous.contains(name)) {
                        previous
                            .into_iter()
                            .filter(|name| Some(name) != names.first())
                            .collect()
                    } else {
                        previous.into_iter().chain(names).collect()
                    }
                }
                "keep" => return Ok(json!({"selected":previous,"unchanged":true})),
                "single" => names,
                _ => return Err("Invalid selection plan.".into()),
            };
            Ok(json!({"selected":selected,"unchanged":false}))
        }
        "selectionAll" => {
            let previous = strings(&args["previous"])?;
            let visible = strings(&args["visible"])?;
            Ok(json!(if args["all"] == true {
                previous
                    .into_iter()
                    .filter(|name| !visible.contains(name))
                    .collect()
            } else {
                unique(previous.into_iter().chain(visible))
            }))
        }
        "selectionRetain" => {
            let previous = strings(&args["previous"])?;
            let names = strings(&args["names"])?;
            Ok(json!(previous
                .into_iter()
                .filter(|name| names.contains(name))
                .collect::<Vec<_>>()))
        }
        "selectedIndices" => Ok(json!(indices(
            &strings(&args["names"])?,
            &strings(&args["selected"])?
        ))),
        "libraryFinalize" => {
            let names = strings(&args["names"])?;
            let mut skipped = array(&args["skipped"])?.clone();
            for name in strings(&args["rejected"])? {
                skipped.push(json!({"name":name,"reason":"invalid"}));
            }
            let excluded: HashSet<_> = skipped.iter().map(|item| text(&item["name"])).collect();
            let retained: Vec<_> = names
                .iter()
                .enumerate()
                .filter_map(|(index, name)| (!excluded.contains(name.as_str())).then_some(index))
                .collect();
            let active = text(&args["active"]);
            let next = if !retained.is_empty() && !retained.iter().any(|i| names[*i] == active) {
                names[retained[0]].as_str()
            } else {
                active
            };
            Ok(json!({"indices":retained,"skipped":skipped,"active":next}))
        }
        "configurationChanges" => {
            let params: Vec<config::Param> =
                serde_json::from_value(args["params"].clone()).map_err(|e| e.to_string())?;
            let language: Option<config::Language> = args
                .get("language")
                .filter(|v| !v.is_null())
                .map(|v| serde_json::from_value(v.clone()))
                .transpose()
                .map_err(|e| e.to_string())?;
            let drafts = args["drafts"]
                .as_object()
                .ok_or("Invalid configuration drafts.")?;
            let mut changes = Vec::new();
            for (index, param) in params.iter().enumerate() {
                if let Some(value) = drafts
                    .get(&param.key)
                    .and_then(Value::as_str)
                    .filter(|value| *value != param.value)
                {
                    let length = args["draftLengths"][&param.key]
                        .as_u64()
                        .map(|n| n as usize)
                        .unwrap_or_else(|| value.encode_utf16().count());
                    changes.push(json!({"index":index,"value":value,"error":config::validate_with_length(param,value,language.as_ref(),length)}));
                }
            }
            Ok(json!(changes))
        }
        "configurationApply" => {
            let changes = array(&args["changes"])?;
            let invalid = changes.iter().any(|change| {
                change["error"]
                    .as_str()
                    .is_some_and(|error| !error.is_empty())
            });
            let live_current = args["hasLive"] == true
                && args["liveTarget"] == args["target"]
                && args["liveTrusted"] == true;
            let can_apply = args["bridge"] == true
                && args["sourceKind"] == "printer"
                && live_current
                && !changes.is_empty()
                && !invalid
                && args["busy"] != true
                && args["replacing"] != true;
            let requests: Vec<_> = changes.iter().map(|change| json!({"path":change["param"]["path"],"type":change["param"]["type"],"value":change["value"],"previousValue":change["param"]["value"]})).collect();
            Ok(
                json!({"invalid":invalid,"liveCurrent":live_current,"canApply":can_apply,"changes":requests}),
            )
        }
        "configurationDraft" => {
            let mut next = object(&args["previous"])?;
            let key = text(&args["key"]);
            if args["value"] == args["baseline"] {
                next.shift_remove(key);
            } else {
                next.insert(key.to_string(), args["value"].clone());
            }
            Ok(Value::Object(next))
        }
        "configurationMerge" => {
            let mut next = object(&args["previous"])?;
            if let Some(key) = args["removeKey"].as_str() {
                next.shift_remove(key);
            }
            for (key, value) in object(&args["staged"])? {
                next.insert(key, value);
            }
            Ok(Value::Object(next))
        }
        "versionsView" => {
            let records = array(&args["records"])?;
            let selected = records
                .iter()
                .position(|record| record["id"] == args["selected"]);
            let visible: Vec<_> = records
                .iter()
                .enumerate()
                .filter_map(|(index, record)| {
                    text(&record["folded"])
                        .contains(text(&args["query"]))
                        .then_some(index)
                })
                .collect();
            let rename = selected.is_some_and(|index| {
                !args["draft"].is_null()
                    && args["draft"]["id"] == records[index]["id"]
                    && text(&args["draft"]["label"]) != text(&records[index]["label"])
            });
            Ok(json!({"visible":visible,"selected":selected,"canRename":rename}))
        }
        _ => Err(format!("Unknown workspace rule: {action}")),
    }
}
