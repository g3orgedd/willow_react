//! Bounded, non-network XML dialect used by CLARiTY. Unknown nodes are retained.
use super::Result;
use regex::Regex;
use serde::{ser::SerializeMap, Deserialize, Serialize, Serializer};
use std::{
    collections::{HashMap, HashSet},
    sync::OnceLock,
};
pub const MAX_XML_BYTES: usize = 8 * 1024 * 1024;

fn serialize_attrs<S: Serializer>(
    attrs: &[(String, String)],
    serializer: S,
) -> std::result::Result<S::Ok, S::Error> {
    let mut map = serializer.serialize_map(Some(attrs.len()))?;
    for (key, value) in attrs {
        map.serialize_entry(key, value)?;
    }
    map.end()
}
#[derive(Clone, Debug, Serialize)]
pub struct Node {
    pub tag: String,
    #[serde(serialize_with = "serialize_attrs")]
    pub attrs: Vec<(String, String)>,
    pub children: Vec<Node>,
    pub text: String,
}
impl Node {
    pub fn attr(&self, name: &str) -> Option<&str> {
        self.attrs
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, v)| v.as_str())
    }
    fn empty(tag: &str) -> Self {
        Self {
            tag: tag.into(),
            attrs: Vec::new(),
            children: Vec::new(),
            text: String::new(),
        }
    }
}
fn normalize_lines(value: &str) -> String {
    value.replace("\r\n", "\n").replace('\r', "\n")
}
fn entity_pattern() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"&([^;]*);").unwrap())
}
pub fn decode_entities(text: &str, strict_amp: bool) -> Result<String> {
    let mut out = String::new();
    let mut end = 0;
    for cap in entity_pattern().captures_iter(text) {
        let matched = cap.get(0).unwrap();
        let gap = &text[end..matched.start()];
        if strict_amp && gap.contains('&') {
            return Err("Malformed XML entity.".into());
        }
        out.push_str(gap);
        let entity = &cap[1];
        let c = match entity {
            "amp" => '&',
            "lt" => '<',
            "gt" => '>',
            "quot" => '"',
            "apos" => '\'',
            _ => {
                let code = if let Some(digits) = entity
                    .strip_prefix("#x")
                    .or_else(|| entity.strip_prefix("#X"))
                {
                    if !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_hexdigit()) {
                        u32::from_str_radix(digits, 16).ok()
                    } else {
                        None
                    }
                } else {
                    entity
                        .strip_prefix('#')
                        .filter(|s| !s.is_empty() && s.bytes().all(|c| c.is_ascii_digit()))
                        .and_then(|s| s.parse::<u32>().ok())
                }
                .ok_or("Unsupported XML entity.")?;
                if !(code == 9
                    || code == 10
                    || code == 13
                    || code >= 32 && code <= 0x10ffff && !(0xd800..=0xdfff).contains(&code))
                {
                    return Err("Invalid XML character.".into());
                }
                char::from_u32(code).ok_or("Invalid XML character.")?
            }
        };
        out.push(c);
        end = matched.end();
    }
    let tail = &text[end..];
    if strict_amp && tail.contains('&') {
        return Err("Malformed XML entity.".into());
    }
    out.push_str(tail);
    Ok(out)
}
pub fn escape_xml(value: &str) -> Result<String> {
    let mut out = String::new();
    for c in value.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            '\r' => out.push_str("&#13;"),
            '\n' => out.push_str("&#10;"),
            '\t' => out.push_str("&#9;"),
            '\0'..='\u{8}' | '\u{b}' | '\u{c}' | '\u{e}'..='\u{1f}' | '\u{fffe}' | '\u{ffff}' => {
                return Err("Invalid XML character.".into())
            }
            _ => out.push(c),
        }
    }
    Ok(out)
}
pub fn parse_xml(xml: &str, root_tag: &str) -> Result<Node> {
    if xml.len() > MAX_XML_BYTES {
        return Err("Invalid configuration size.".into());
    }
    static TOKEN: OnceLock<Regex> = OnceLock::new();
    static ATTR: OnceLock<Regex> = OnceLock::new();
    let token=TOKEN.get_or_init(||Regex::new(r#"(?s)^(?:<!--.*?-->|<\?xml\s.*?\?>|<!\[CDATA\[.*?\]\]>|</[A-Za-z_][A-Za-z_0-9:.-]*\s*>|<[A-Za-z_][A-Za-z_0-9:.-]*(?:\s+[A-Za-z_][A-Za-z_0-9:.-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*\s*/?>|[^<]+)"#).unwrap());
    let attr_re = ATTR
        .get_or_init(|| Regex::new(r#"([A-Za-z_0-9:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')"#).unwrap());
    let mut stack = vec![Node::empty("#document")];
    let mut cursor = if xml.starts_with('\u{feff}') { 3 } else { 0 };
    let mut nodes = 0;
    while cursor < xml.len() {
        let m = token
            .find(&xml[cursor..])
            .ok_or("Malformed configuration XML.")?;
        let raw = m.as_str();
        cursor += m.end();
        if raw.starts_with("<!--") {
            continue;
        }
        if raw.starts_with("<?") {
            if stack.len() != 1 || !stack[0].children.is_empty() {
                return Err("Unexpected XML declaration.".into());
            }
            continue;
        }
        if raw.starts_with("<![CDATA[") {
            stack
                .last_mut()
                .unwrap()
                .text
                .push_str(&normalize_lines(&raw[9..raw.len() - 3]));
            continue;
        }
        if raw.starts_with("</") {
            if stack.len() == 1 || stack.last().unwrap().tag != raw[2..raw.len() - 1].trim() {
                return Err("Mismatched XML element.".into());
            }
            let node = stack.pop().unwrap();
            stack.last_mut().unwrap().children.push(node);
        } else if raw.starts_with('<') {
            nodes += 1;
            if nodes > 50000 || stack.len() > 128 {
                return Err("Configuration XML exceeds limits.".into());
            }
            let end = raw[1..]
                .find(|c: char| c.is_whitespace() || c == '/' || c == '>')
                .unwrap()
                + 1;
            let mut node = Node::empty(&raw[1..end]);
            for cap in attr_re.captures_iter(raw) {
                let key = cap[1].to_owned();
                if node.attrs.iter().any(|(k, _)| k == &key) {
                    return Err("Duplicate XML attribute.".into());
                }
                let value = normalize_lines(cap.get(2).or_else(|| cap.get(3)).unwrap().as_str())
                    .replace(['\t', '\n'], " ");
                node.attrs.push((key, decode_entities(&value, false)?));
            }
            if raw.ends_with("/>") {
                stack.last_mut().unwrap().children.push(node);
            } else {
                stack.push(node);
            }
        } else {
            stack
                .last_mut()
                .unwrap()
                .text
                .push_str(&decode_entities(&normalize_lines(raw), true)?);
        }
    }
    if stack.len() != 1
        || stack[0].children.len() != 1
        || !stack[0].text.trim().is_empty()
        || stack[0].children[0].tag != root_tag
    {
        return Err(format!("The printer did not return a {root_tag} document."));
    }
    Ok(stack.pop().unwrap().children.remove(0))
}
#[derive(Clone, Debug, Serialize)]
pub struct Parameter {
    #[serde(flatten)]
    pub node: Node,
    pub path: Vec<String>,
}
#[derive(Clone, Debug, Serialize)]
pub struct Configuration {
    pub root: Node,
    pub parameters: HashMap<String, Parameter>,
}
pub fn path_key(path: &[String]) -> String {
    serde_json::to_string(path).unwrap()
}
pub fn parse_parameters(xml: &str) -> Result<Configuration> {
    fn visit(node: &Node, path: &[String], params: &mut HashMap<String, Parameter>) -> Result<()> {
        if node.tag == "Params" {
            for child in &node.children {
                visit(child, &[], params)?;
            }
            return Ok(());
        }
        let Some(id) = node.attr("id") else {
            return Ok(());
        };
        let mut next = path.to_vec();
        if !(node.tag == "Col" && id.is_empty() && path.is_empty()) {
            next.push(id.into());
        }
        if node.tag == "Col" {
            for child in &node.children {
                visit(child, &next, params)?;
            }
        } else {
            let key = path_key(&next);
            if params
                .insert(
                    key,
                    Parameter {
                        node: node.clone(),
                        path: next,
                    },
                )
                .is_some()
            {
                return Err("Duplicate parameter path in configuration.".into());
            }
        }
        Ok(())
    }
    let root = parse_xml(xml, "Params")?;
    let mut parameters = HashMap::new();
    visit(&root, &[], &mut parameters)?;
    Ok(Configuration { root, parameters })
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub path: Vec<String>,
    #[serde(rename = "type")]
    pub kind: String,
    pub value: String,
    pub previous_value: String,
}
fn decimal(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|c| c.is_ascii_digit())
}
fn js_number(s: &str) -> Option<f64> {
    let s = s.trim();
    if s.is_empty() {
        Some(0.0)
    } else if let Some(h) = s.strip_prefix("0x").or_else(|| s.strip_prefix("0X")) {
        u64::from_str_radix(h, 16).ok().map(|v| v as f64)
    } else {
        s.parse().ok()
    }
}
pub fn validate_changes(changes: &[Change], configuration: &Configuration) -> Result<Vec<Change>> {
    if changes.is_empty() || changes.len() > 100 {
        return Err("Choose between 1 and 100 parameter changes.".into());
    }
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for change in changes {
        if change.path.is_empty()
            || change.path.len() > 64
            || change
                .path
                .iter()
                .any(|p| p.is_empty() || p.encode_utf16().count() > 1024)
            || change.value.encode_utf16().count() > 65536
        {
            return Err("Invalid parameter change.".into());
        }
        let key = path_key(&change.path);
        if !seen.insert(key.clone()) {
            return Err("Duplicate parameter change.".into());
        }
        let parameter = &configuration
            .parameters
            .get(&key)
            .ok_or("Unsupported or missing parameter.")?
            .node;
        if !["Num", "Str", "Sta"].contains(&parameter.tag.as_str()) || parameter.tag != change.kind
        {
            return Err("Unsupported or missing parameter.".into());
        }
        let flags = parameter
            .attr("flags")
            .filter(|v| decimal(v))
            .and_then(|v| v.parse::<u32>().ok());
        if flags.is_none() || flags.unwrap() & 0x120 != 0 {
            return Err(format!(
                "Parameter {} is read-only or unavailable.",
                change.path.join("/")
            ));
        }
        if flags.unwrap() & 2 == 0 {
            return Err("The parameter does not permit XML value updates.".into());
        }
        if !parameter.children.is_empty() {
            return Err("Compound parameters cannot be edited.".into());
        }
        if parameter.text != change.previous_value {
            return Err(format!(
                "Parameter changed on printer: {}. Reload its configuration.",
                change.path.join("/")
            ));
        }
        escape_xml(&change.value)?;
        let mut normalized = change.clone();
        if parameter.tag == "Num" || parameter.tag == "Sta" {
            let digits = change
                .value
                .strip_prefix('+')
                .or_else(|| change.value.strip_prefix('-'))
                .unwrap_or(&change.value);
            if !decimal(digits) {
                return Err("Invalid integer parameter value.".into());
            }
            let value = change
                .value
                .parse::<i32>()
                .map_err(|_| "Invalid integer parameter value.")?;
            for bound in ["min", "max"] {
                if let Some(limit) = parameter
                    .attr(bound)
                    .and_then(js_number)
                    .filter(|v| v.is_finite())
                {
                    if bound == "min" && (value as f64) < limit
                        || bound == "max" && (value as f64) > limit
                    {
                        return Err(format!(
                            "Parameter {} is outside its {bound} limit.",
                            change.path.join("/")
                        ));
                    }
                }
            }
            if let Some(interval) = parameter
                .attr("interval")
                .and_then(js_number)
                .filter(|v| v.is_finite() && v.fract() == 0.0 && *v > 0.0)
            {
                let min = parameter
                    .attr("min")
                    .filter(|v| !v.is_empty())
                    .map(|v| js_number(v).unwrap_or(f64::NAN))
                    .unwrap_or(0.0);
                if (value as f64 - min) % interval != 0.0 {
                    return Err("Parameter value does not match its interval.".into());
                }
            }
            normalized.value = value.to_string();
        } else {
            for bound in ["min", "max"] {
                if let Some(limit) = parameter
                    .attr(bound)
                    .filter(|v| decimal(v))
                    .and_then(js_number)
                {
                    let len = change.value.encode_utf16().count() as f64;
                    if bound == "min" && len < limit || bound == "max" && len > limit {
                        return Err(format!(
                            "Parameter {} is outside its {bound} length.",
                            change.path.join("/")
                        ));
                    }
                }
            }
        }
        out.push(normalized);
    }
    Ok(out)
}
pub fn build_update_xml(changes: &[Change], configuration: &Configuration) -> Result<String> {
    let selected: HashMap<String, &Change> =
        changes.iter().map(|c| (path_key(&c.path), c)).collect();
    fn render(node: &Node, path: &[String], selected: &HashMap<String, &Change>) -> Result<String> {
        let attrs = node
            .attrs
            .iter()
            .map(|(k, v)| Ok(format!(" {k}=\"{}\"", escape_xml(v)?)))
            .collect::<Result<Vec<_>>>()?
            .join("");
        if node.tag == "Params" {
            return Ok(format!(
                "<Params{attrs}>{}</Params>",
                node.children
                    .iter()
                    .map(|c| render(c, &[], selected))
                    .collect::<Result<Vec<_>>>()?
                    .join("")
            ));
        }
        let Some(id) = node.attr("id") else {
            return Ok(String::new());
        };
        let mut next = path.to_vec();
        if !(node.tag == "Col" && id.is_empty() && path.is_empty()) {
            next.push(id.into());
        }
        if node.tag == "Col" {
            let children = node
                .children
                .iter()
                .map(|c| render(c, &next, selected))
                .collect::<Result<Vec<_>>>()?
                .join("");
            return Ok(if children.is_empty() {
                String::new()
            } else {
                format!("<Col{attrs}>{children}</Col>")
            });
        }
        Ok(match selected.get(&path_key(&next)) {
            Some(change) => format!(
                "<{}{attrs}>{}</{}>",
                node.tag,
                escape_xml(&change.value)?,
                node.tag
            ),
            None => String::new(),
        })
    }
    Ok(format!(
        "<?xml version=\"1.0\" ?>{}",
        render(&configuration.root, &[], &selected)?
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reject_dtd_and_duplicate_paths() {
        for bad in [
            "<!DOCTYPE Params SYSTEM 'file:///x'><Params/>",
            "<Params><Str id='x'/><Str id='x'/></Params>",
            "<Params><Str>&unknown;</Str></Params>",
            "<Params><Str>&</Str></Params>",
        ] {
            assert!(parse_parameters(bad).is_err(), "{bad}");
        }
    }
    #[test]
    fn update_metadata_and_utf16_lengths() {
        let config=parse_parameters("<Params><Col id='' flags='7'><Str id='Name' flags='7' max='2'>A&amp;B</Str></Col></Params>").unwrap();
        let c = Change {
            path: vec!["Name".into()],
            kind: "Str".into(),
            value: "😀".into(),
            previous_value: "A&B".into(),
        };
        assert_eq!(
            validate_changes(&[c.clone()], &config).unwrap()[0].value,
            "😀"
        );
        let xml = build_update_xml(&[c], &config).unwrap();
        assert!(xml.contains("flags=\"7\" max=\"2\""));
        assert_eq!(
            parse_parameters(&xml).unwrap().parameters["[\"Name\"]"]
                .node
                .text,
            "😀"
        );
    }
}
