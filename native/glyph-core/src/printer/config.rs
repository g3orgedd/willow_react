//! Frontend CLARiTY configuration model, validation and conservative backup edits.
use super::Result;
use quick_xml::{events::Event, Reader};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};

const MAX_XML_LENGTH: usize = 16 * 1024 * 1024;
fn trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}
fn local(s: &str) -> &str {
    s.rsplit(':').next().unwrap_or(s)
}
fn normalize(s: &str) -> String {
    s.replace("\r\n", "\n").replace('\r', "\n")
}
fn decode(s: &str) -> Result<String> {
    quick_xml::escape::unescape(s)
        .map(|s| s.into_owned())
        .map_err(|e| e.to_string())
}
#[derive(Debug)]
struct Element {
    tag: String,
    attrs: BTreeMap<String, String>,
    text: String,
    children: Vec<usize>,
    start: usize,
    open_end: usize,
    close_start: usize,
    end: usize,
    empty: bool,
}
struct Document {
    elements: Vec<Element>,
    root: usize,
}
fn parse_xml(xml: &str, expected: &str) -> Result<Document> {
    if xml.is_empty()
        || xml.encode_utf16().count() > MAX_XML_LENGTH
        || xml.to_ascii_uppercase().contains("<!DOCTYPE")
        || xml.to_ascii_uppercase().contains("<!ENTITY")
    {
        return Err("Invalid configuration XML.".into());
    }
    let mut reader = Reader::from_str(xml);
    reader.config_mut().check_end_names = true;
    reader.config_mut().check_comments = true;
    let mut elements: Vec<Element> = Vec::new();
    let mut stack: Vec<usize> = Vec::new();
    let mut roots = Vec::new();
    loop {
        let start = reader.buffer_position() as usize;
        let event = reader
            .read_event()
            .map_err(|_| format!("Expected {expected} XML."))?;
        let end = reader.buffer_position() as usize;
        match event {
            Event::Start(ref tag) | Event::Empty(ref tag) => {
                if stack.len() > 512 || elements.len() > 500_000 {
                    return Err("Configuration XML exceeds limits.".into());
                }
                let empty = matches!(event, Event::Empty(_));
                let tag_name = std::str::from_utf8(tag.name().as_ref())
                    .map_err(|e| e.to_string())?
                    .to_string();
                let mut attrs = BTreeMap::new();
                for attr in tag.attributes() {
                    let attr = attr.map_err(|e| e.to_string())?;
                    let key = std::str::from_utf8(attr.key.as_ref())
                        .map_err(|e| e.to_string())?
                        .to_string();
                    let raw = reader
                        .decoder()
                        .decode(attr.value.as_ref())
                        .map_err(|e| e.to_string())?;
                    let value = decode(&normalize(&raw).replace(['\t', '\n'], " "))?;
                    attrs.insert(key, value);
                }
                let id = elements.len();
                if let Some(&parent) = stack.last() {
                    elements[parent].children.push(id);
                } else {
                    roots.push(id);
                }
                elements.push(Element {
                    tag: tag_name,
                    attrs,
                    text: String::new(),
                    children: Vec::new(),
                    start,
                    open_end: end,
                    close_start: end,
                    end,
                    empty,
                });
                if !empty {
                    stack.push(id);
                }
            }
            Event::End(_) => {
                let id = stack.pop().ok_or("Malformed configuration XML.")?;
                elements[id].close_start = start;
                elements[id].end = end;
            }
            Event::Text(value) => {
                let text = decode(&normalize(&value.decode().map_err(|e| e.to_string())?))?;
                if let Some(&id) = stack.last() {
                    elements[id].text.push_str(&text);
                } else if !trim(&text).is_empty() {
                    return Err(format!("Expected {expected} XML."));
                }
            }
            Event::CData(value) => {
                let id = stack
                    .last()
                    .copied()
                    .ok_or("Malformed configuration XML.")?;
                elements[id]
                    .text
                    .push_str(&normalize(&value.decode().map_err(|e| e.to_string())?));
            }
            Event::GeneralRef(value) => {
                let id = stack
                    .last()
                    .copied()
                    .ok_or("Malformed configuration XML.")?;
                elements[id].text.push_str(&decode(&format!(
                    "&{};",
                    value.decode().map_err(|e| e.to_string())?
                ))?);
            }
            Event::DocType(_) => return Err("Invalid configuration XML.".into()),
            Event::Eof => break,
            _ => {}
        }
    }
    if !stack.is_empty()
        || roots.len() != 1
        || local(&elements[roots[0]].tag) != expected
        || elements.iter().any(|n| n.tag == "parsererror")
    {
        return Err(format!("Expected {expected} XML."));
    }
    Ok(Document {
        elements,
        root: roots[0],
    })
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Param {
    pub key: String,
    pub path: Vec<String>,
    #[serde(rename = "type")]
    pub kind: String,
    pub value: String,
    pub attributes: BTreeMap<String, String>,
    pub has_children: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Tree {
    Group {
        key: String,
        path: Vec<String>,
        children: Vec<Tree>,
    },
    Parameter {
        key: String,
        path: Vec<String>,
        param: Param,
    },
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Configuration {
    #[serde(default)]
    pub xml: String,
    pub params: Vec<Param>,
    #[serde(default)]
    pub groups: Vec<Vec<String>>,
    #[serde(default)]
    pub tree: Vec<Tree>,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Language {
    #[serde(default)]
    pub labels: BTreeMap<String, String>,
    #[serde(default)]
    pub states: BTreeMap<String, Vec<State>>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct State {
    pub value: String,
    pub label: String,
}
fn key(path: &[String]) -> String {
    serde_json::to_string(path).unwrap()
}
pub fn parse_configuration(xml: &str) -> Result<Configuration> {
    struct Branch {
        key: String,
        path: Vec<String>,
        children: Vec<usize>,
        param: Option<Param>,
    }
    struct Model {
        params: Vec<Param>,
        groups: Vec<Vec<String>>,
        branches: Vec<Branch>,
        by_key: HashMap<String, usize>,
        seen: HashSet<String>,
        roots: Vec<usize>,
    }
    fn visit(
        doc: &Document,
        parent: usize,
        path: &[String],
        branch: Option<usize>,
        model: &mut Model,
    ) -> Result<()> {
        for &id in &doc.elements[parent].children {
            let element = &doc.elements[id];
            let Some(name) = element.attrs.get("id") else {
                continue;
            };
            let kind = local(&element.tag);
            if kind == "Col" && name.is_empty() {
                visit(doc, id, path, branch, model)?;
                continue;
            }
            if name.is_empty() {
                continue;
            }
            let mut next = path.to_vec();
            next.push(name.clone());
            let k = key(&next);
            if kind == "Col" {
                let target = if let Some(index) = model.by_key.get(&k) {
                    *index
                } else {
                    let index = model.branches.len();
                    model.groups.push(next.clone());
                    model.by_key.insert(k.clone(), index);
                    model.branches.push(Branch {
                        key: k,
                        path: next.clone(),
                        children: Vec::new(),
                        param: None,
                    });
                    if let Some(p) = branch {
                        model.branches[p].children.push(index);
                    } else {
                        model.roots.push(index);
                    }
                    index
                };
                visit(doc, id, &next, Some(target), model)?;
            } else {
                if !model.seen.insert(k.clone()) {
                    return Err(format!("Duplicate configuration path: {}", next.join("/")));
                }
                let param = Param {
                    key: k.clone(),
                    path: next.clone(),
                    kind: kind.into(),
                    value: if kind == "Str" {
                        element.text.clone()
                    } else {
                        trim(&element.text).into()
                    },
                    attributes: element.attrs.clone(),
                    has_children: !element.children.is_empty(),
                };
                model.params.push(param.clone());
                let index = model.branches.len();
                model.branches.push(Branch {
                    key: k,
                    path: next,
                    children: Vec::new(),
                    param: Some(param),
                });
                if let Some(p) = branch {
                    model.branches[p].children.push(index);
                } else {
                    model.roots.push(index);
                }
            }
        }
        Ok(())
    }
    fn tree(id: usize, model: &Model) -> Tree {
        let b = &model.branches[id];
        if let Some(param) = &b.param {
            Tree::Parameter {
                key: b.key.clone(),
                path: b.path.clone(),
                param: param.clone(),
            }
        } else {
            Tree::Group {
                key: b.key.clone(),
                path: b.path.clone(),
                children: b.children.iter().map(|i| tree(*i, model)).collect(),
            }
        }
    }
    let doc = parse_xml(xml, "Params")?;
    let mut model = Model {
        params: Vec::new(),
        groups: Vec::new(),
        branches: Vec::new(),
        by_key: HashMap::new(),
        seen: HashSet::new(),
        roots: Vec::new(),
    };
    visit(&doc, doc.root, &[], None, &mut model)?;
    if model.params.is_empty() {
        return Err("Configuration contains no parameters.".into());
    }
    let tree = model.roots.iter().map(|i| tree(*i, &model)).collect();
    Ok(Configuration {
        xml: xml.into(),
        params: model.params,
        groups: model.groups,
        tree,
    })
}
pub fn parse_language(xml: &str) -> Result<Language> {
    let doc = parse_xml(xml, "Language")?;
    let mut result = Language::default();
    for element in &doc.elements {
        if local(&element.tag) == "T" {
            if let (Some(id), Some(label)) = (
                element.attrs.get("id").filter(|s| !s.is_empty()),
                element.attrs.get("t"),
            ) {
                result.labels.insert(id.clone(), label.clone());
            }
        }
        if local(&element.tag) == "StateType" {
            if let Some(id) = element.attrs.get("id").filter(|s| !s.is_empty()) {
                let states = element
                    .children
                    .iter()
                    .filter_map(|i| {
                        let child = &doc.elements[*i];
                        if local(&child.tag) != "S" {
                            return None;
                        }
                        let value = child.attrs.get("id")?.clone();
                        Some(State {
                            label: child
                                .attrs
                                .get("t")
                                .cloned()
                                .unwrap_or_else(|| value.clone()),
                            value,
                        })
                    })
                    .collect();
                result.states.insert(id.clone(), states);
            }
        }
    }
    Ok(result)
}
fn decimal(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}
fn number(s: &str) -> f64 {
    let s = trim(s);
    if s.is_empty() {
        return 0.0;
    }
    for (prefix, radix) in [
        ("0x", 16),
        ("0X", 16),
        ("0b", 2),
        ("0B", 2),
        ("0o", 8),
        ("0O", 8),
    ] {
        if let Some(s) = s.strip_prefix(prefix) {
            return u64::from_str_radix(s, radix)
                .map(|n| n as f64)
                .unwrap_or(f64::NAN);
        }
    }
    s.parse().unwrap_or(f64::NAN)
}
pub fn editable(param: &Param) -> bool {
    let flags = param
        .attributes
        .get("flags")
        .filter(|s| decimal(s))
        .and_then(|s| s.parse::<u32>().ok());
    !param.has_children
        && ["Num", "Str", "Sta"].contains(&param.kind.as_str())
        && flags.is_some_and(|f| f & 0x120 == 0 && f & 2 != 0)
}
pub fn validate(param: &Param, value: &str, language: Option<&Language>) -> Option<&'static str> {
    validate_with_length(param, value, language, value.encode_utf16().count())
}
// A reversible BSTR transport may reserve supplementary Unicode scalars when
// all BMP placeholders occur in the input. Keep the original UTF16 measurement.
pub fn validate_with_length(
    param: &Param,
    value: &str,
    language: Option<&Language>,
    utf16_length: usize,
) -> Option<&'static str> {
    if param.has_children || !["Num", "Str", "Sta"].contains(&param.kind.as_str()) {
        return Some("unsupported");
    }
    if utf16_length > 65536
        || value
            .chars()
            .any(|c| matches!(c as u32,0..=8|11..=12|14..=31|0xfffe|0xffff))
    {
        return Some("xml");
    }
    let bound = |name: &str| {
        param
            .attributes
            .get(name)
            .filter(|s| !trim(s).is_empty())
            .map(|s| number(s))
            .unwrap_or(f64::NAN)
    };
    let lower = bound("min");
    let upper = bound("max");
    let measured = if param.kind == "Str" {
        utf16_length as f64
    } else {
        if trim(value).is_empty() || !number(value).is_finite() {
            return Some("number");
        }
        let digits = value
            .strip_prefix('+')
            .or_else(|| value.strip_prefix('-'))
            .unwrap_or(value);
        if !decimal(digits) || number(value).fract() != 0.0 {
            return Some("integer");
        }
        let n = number(value);
        if n < -2147483648.0 {
            return Some("minimum");
        }
        if n > 2147483647.0 {
            return Some("maximum");
        }
        n
    };
    if lower.is_finite() && measured < lower {
        return Some("minimum");
    }
    if upper.is_finite() && measured > upper {
        return Some("maximum");
    }
    let interval = param
        .attributes
        .get("interval")
        .map(|s| number(s))
        .unwrap_or(f64::NAN);
    if param.kind == "Num"
        && interval.is_finite()
        && interval.fract() == 0.0
        && interval > 0.0
        && (measured - if lower.is_finite() { lower } else { 0.0 }) % interval != 0.0
    {
        return Some("interval");
    }
    if param.kind == "Sta" {
        if let Some(options) = language.and_then(|l| {
            param
                .attributes
                .get("stateType")
                .and_then(|t| l.states.get(t))
        }) {
            if !options.is_empty() && !options.iter().any(|s| s.value == value) {
                return Some("state");
            }
        }
    }
    None
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreEntry {
    pub key: String,
    pub path: Vec<String>,
    pub value: String,
    pub current: Option<Param>,
    pub issue: Option<String>,
    pub validation_error: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestorePreview {
    pub entries: Vec<RestoreEntry>,
    pub unchanged_count: usize,
}
pub fn preview_restore(
    backup: &Configuration,
    current: &Configuration,
    language: Option<&Language>,
) -> Result<RestorePreview> {
    fn index(config: &Configuration) -> Result<HashMap<String, &Param>> {
        let mut map = HashMap::new();
        for param in &config.params {
            if map.insert(key(&param.path), param).is_some() {
                return Err(format!(
                    "Duplicate configuration path: {}",
                    param.path.join("/")
                ));
            }
        }
        Ok(map)
    }
    index(backup)?;
    let current = index(current)?;
    let mut entries = Vec::new();
    let mut unchanged_count = 0;
    for saved in &backup.params {
        let key = key(&saved.path);
        let live = current.get(&key).copied();
        if live.is_some_and(|p| p.kind == saved.kind && p.value == saved.value) {
            unchanged_count += 1;
            continue;
        }
        let mut validation_error = None;
        let issue = match live {
            None => Some("missing"),
            Some(live) if live.kind != saved.kind => Some("type"),
            Some(live) if saved.has_children || !editable(live) => Some("readonly"),
            Some(live) => {
                validation_error = validate(live, &saved.value, language).map(str::to_owned);
                if validation_error.is_some() {
                    Some("invalid")
                } else {
                    None
                }
            }
        };
        entries.push(RestoreEntry {
            key,
            path: saved.path.clone(),
            value: saved.value.clone(),
            current: live.cloned(),
            issue: issue.map(str::to_owned),
            validation_error,
        });
    }
    Ok(RestorePreview {
        entries,
        unchanged_count,
    })
}
pub fn stage_restore(
    preview: &RestorePreview,
    selected: &[String],
) -> Result<BTreeMap<String, String>> {
    let mut entries = HashMap::new();
    for entry in &preview.entries {
        if entries.insert(&entry.key, entry).is_some() {
            return Err("Duplicate restore preview path.".into());
        }
    }
    let mut seen = HashSet::new();
    let mut drafts = BTreeMap::new();
    for key in selected {
        if !seen.insert(key) {
            return Err("Duplicate restore selection.".into());
        }
        let entry = entries
            .get(key)
            .filter(|e| e.issue.is_none() && e.current.is_some())
            .ok_or("The selected backup parameter cannot be restored.")?;
        drafts.insert(key.clone(), entry.value.clone());
    }
    Ok(drafts)
}
pub fn serialize_backup(
    configuration: &Configuration,
    drafts: &BTreeMap<String, String>,
    language: Option<&Language>,
) -> Result<String> {
    let known: HashSet<_> = configuration.params.iter().map(|p| &p.key).collect();
    if drafts.keys().any(|k| !known.contains(k)) {
        return Err("Unknown backup parameter.".into());
    }
    let changes: Vec<_> = configuration
        .params
        .iter()
        .filter(|p| drafts.get(&p.key).is_some_and(|v| *v != p.value))
        .collect();
    let mut xml = configuration.xml.clone();
    if !changes.is_empty() {
        let doc = parse_xml(&xml, "Params")?;
        let mut elements = HashMap::new();
        fn visit(doc: &Document, id: usize, path: &[String], out: &mut HashMap<String, usize>) {
            for &id in &doc.elements[id].children {
                let child = &doc.elements[id];
                let Some(name) = child.attrs.get("id") else {
                    continue;
                };
                let mut next = path.to_vec();
                if !name.is_empty() {
                    next.push(name.clone());
                }
                if local(&child.tag) == "Col" {
                    visit(doc, id, &next, out);
                } else if !name.is_empty() {
                    out.insert(key(&next), id);
                }
            }
        }
        visit(&doc, doc.root, &[], &mut elements);
        let mut edits = Vec::new();
        for param in changes {
            let value = &drafts[&param.key];
            if !editable(param) || validate(param, value, language).is_some() {
                return Err(format!("Invalid backup value: {}", param.path.join("/")));
            }
            let element = &doc.elements[*elements
                .get(&param.key)
                .ok_or("Missing backup parameter.")?];
            let escaped = super::xml::escape_xml(value)?;
            if element.empty {
                let open = &xml[element.start..element.end];
                let slash = open.rfind('/').ok_or("Malformed backup parameter.")?;
                edits.push((
                    element.start,
                    element.end,
                    format!("{}>{escaped}</{}>", &open[..slash], element.tag),
                ));
            } else {
                edits.push((element.open_end, element.close_start, escaped));
            }
        }
        edits.sort_by_key(|e| std::cmp::Reverse(e.0));
        for (start, end, value) in edits {
            xml.replace_range(start..end, &value);
        }
    }
    // Preserve the original XML and unknown extensions; only edited leaf text and
    // the output encoding declaration change. Reopening has XMLSerializer parity.
    let re = regex::Regex::new(r#"(?i)(<\?xml[^?]*encoding\s*=\s*)["'][^"']+["']"#).unwrap();
    Ok(re.replace(&xml, "${1}\"UTF-8\"").into_owned())
}
pub fn display_value(param: &Param, value: &str, language: Option<&Language>) -> String {
    let label = (param.kind == "Sta")
        .then(|| {
            language?
                .states
                .get(param.attributes.get("stateType")?)?
                .iter()
                .find(|state| state.value == value)
                .map(|state| state.label.as_str())
        })
        .flatten()
        .filter(|label| !label.is_empty());
    label.map_or_else(|| value.to_string(), |label| format!("{value}: {label}"))
}

// Case folding is supplied by the host's locale API; selection, enum display,
// search and ancestor expansion are performed here. Indices let the renderer
// retain the original node/parameter objects after crossing JSON.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ViewNode {
    index: usize,
    kind: String,
    key: String,
    #[serde(default)]
    children: Vec<ViewNode>,
    #[serde(default)]
    param: Option<Param>,
    #[serde(default)]
    folded_path: String,
    #[serde(default)]
    folded_value: String,
    #[serde(default)]
    label_key: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ViewOptions {
    tree: Vec<ViewNode>,
    query: String,
    only_changes: bool,
    drafts: BTreeMap<String, String>,
    folded_drafts: BTreeMap<String, String>,
    collapsed: HashSet<String>,
    filtered_collapsed: HashSet<String>,
    language: Language,
}
fn view_rows(options: &ViewOptions) -> Result<Vec<Value>> {
    let query = options.query.trim_matches(crate::js_whitespace);
    let filtering = !query.is_empty() || options.only_changes;
    fn visit(
        nodes: &[ViewNode],
        depth: usize,
        parent: Option<&str>,
        options: &ViewOptions,
        query: &str,
        filtering: bool,
    ) -> Result<Vec<Value>> {
        let mut rows = Vec::new();
        for node in nodes {
            if node.kind == "parameter" {
                let param = node
                    .param
                    .as_ref()
                    .ok_or("Missing configuration row parameter.")?;
                let value = options.drafts.get(&node.key).unwrap_or(&param.value);
                if options.only_changes && *value == param.value {
                    continue;
                }
                if !query.is_empty() {
                    let folded_value = options
                        .folded_drafts
                        .get(&node.key)
                        .unwrap_or(&node.folded_value);
                    // Keep enum IDs case-sensitive, but search the localized label
                    // using the host's folded label and value snapshots.
                    let display = display_value(param, value, Some(&options.language));
                    let suffix = display.strip_prefix(value).unwrap_or("");
                    let label = options
                        .language
                        .labels
                        .get(&node.label_key)
                        .map(String::as_str)
                        .unwrap_or("");
                    let corpus = format!(
                        "{} {} {folded_value}{suffix} {label}",
                        node.folded_path, node.folded_value
                    );
                    if !corpus.contains(query) {
                        continue;
                    }
                }
                let mut row = json!({"index": node.index, "depth": depth});
                if let Some(parent) = parent {
                    row["parent"] = json!(parent);
                }
                rows.push(row);
            } else {
                let children = visit(
                    &node.children,
                    depth + 1,
                    Some(&node.key),
                    options,
                    query,
                    filtering,
                )?;
                if filtering && children.is_empty() {
                    continue;
                }
                let collapsed = if filtering {
                    &options.filtered_collapsed
                } else {
                    &options.collapsed
                };
                let expanded = !collapsed.contains(&node.key);
                let mut row = json!({"index": node.index, "depth": depth, "expanded": expanded});
                if let Some(parent) = parent {
                    row["parent"] = json!(parent);
                }
                rows.push(row);
                if expanded {
                    rows.extend(children);
                }
            }
        }
        Ok(rows)
    }
    visit(&options.tree, 0, None, options, query, filtering)
}

pub fn dispatch(action: &str, args: &Value) -> Result<Value> {
    fn from<T: serde::de::DeserializeOwned>(v: &Value) -> Result<T> {
        serde_json::from_value(v.clone())
            .map_err(|e| format!("Invalid configuration arguments: {e}"))
    }
    fn to<T: Serialize>(v: T) -> Result<Value> {
        serde_json::to_value(v).map_err(|e| e.to_string())
    }
    let language: Option<Language> = args
        .get("language")
        .filter(|v| !v.is_null())
        .map(from)
        .transpose()?;
    match action {
        "displayValue" => Ok(json!(display_value(
            &from(&args["param"])?,
            args["value"]
                .as_str()
                .ok_or("Invalid configuration value.")?,
            language.as_ref()
        ))),
        "rows" => to(view_rows(&from(args)?)?),
        "parseConfiguration" => to(parse_configuration(
            args["xml"].as_str().ok_or("Invalid configuration XML.")?,
        )?),
        "parseLanguage" => to(parse_language(
            args["xml"].as_str().ok_or("Invalid configuration XML.")?,
        )?),
        "isEditable" => Ok(json!(editable(&from(&args["param"])?))),
        "validateValue" => Ok(json!(validate(
            &from(&args["param"])?,
            args["value"]
                .as_str()
                .ok_or("Invalid configuration value.")?,
            language.as_ref()
        ))),
        "previewRestore" => to(preview_restore(
            &from(&args["backup"])?,
            &from(&args["current"])?,
            language.as_ref(),
        )?),
        "stageRestore" => to(stage_restore(
            &from(&args["preview"])?,
            &from::<Vec<String>>(&args["selectedKeys"])?,
        )?),
        "serializeBackup" => Ok(json!(serialize_backup(
            &from(&args["configuration"])?,
            &from(&args["drafts"])?,
            language.as_ref()
        )?)),
        _ => Err(format!("Unknown printer configuration method: {action}")),
    }
}
