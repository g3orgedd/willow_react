use super::geometry::{parse_dimension, parse_measurement_units};
use quick_xml::{events::Event, Reader};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

const MAX_BYTES: usize = 16 * 1024 * 1024;
const MAX_ELEMENTS: usize = 200_000;

#[derive(Debug, Clone)]
pub struct XmlElement {
    pub name: String,
    pub attributes: BTreeMap<String, String>,
    pub parent: Option<usize>,
    pub start: usize,
    pub open_end: usize,
    pub close_start: usize,
    pub end: usize,
    pub self_closing: bool,
    pub text: String,
}

/// A validated XML index over the untouched source, not a reserializing DOM.
#[derive(Debug, Clone)]
pub struct XmlDocument {
    pub source: String,
    pub elements: Vec<XmlElement>,
    pub root: usize,
}

fn normalise_newlines(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\r', "\n")
}

impl XmlDocument {
    pub fn parse(source: &str) -> Result<Self, String> {
        if source.len() > MAX_BYTES {
            return Err("XML exceeds the 16 MiB limit".into());
        }
        if source.chars().any(|c| {
            !(matches!(c, '\t' | '\n' | '\r') || c >= ' ' && c != '\u{fffe}' && c != '\u{ffff}')
        }) {
            return Err("XML contains a forbidden control character".into());
        }
        let mut reader = Reader::from_str(source);
        reader.config_mut().check_end_names = true;
        reader.config_mut().check_comments = true;
        let mut elements: Vec<XmlElement> = Vec::new();
        let mut stack = Vec::new();
        let mut roots = Vec::new();
        loop {
            let start = reader.buffer_position() as usize;
            let event = reader
                .read_event()
                .map_err(|e| format!("Invalid XML: {e}"))?;
            let end = reader.buffer_position() as usize;
            match event {
                Event::Start(ref tag) | Event::Empty(ref tag) => {
                    if elements.len() >= MAX_ELEMENTS || stack.len() >= 128 {
                        return Err("XML complexity limit exceeded".into());
                    }
                    let self_closing = matches!(event, Event::Empty(_));
                    let name = std::str::from_utf8(tag.name().as_ref())
                        .map_err(|e| e.to_string())?
                        .to_owned();
                    let mut attributes = BTreeMap::new();
                    for attr in tag.attributes() {
                        let attr = attr.map_err(|e| e.to_string())?;
                        let key = std::str::from_utf8(attr.key.as_ref())
                            .map_err(|e| e.to_string())?
                            .to_owned();
                        // XML normalizes literal attribute whitespace before
                        // expanding references: &#10; must remain a newline.
                        let value = reader
                            .decoder()
                            .decode(attr.value.as_ref())
                            .map_err(|e| e.to_string())?;
                        let normalized = normalise_newlines(&value).replace(['\n', '\t'], " ");
                        let value = quick_xml::escape::unescape(&normalized)
                            .map_err(|e| e.to_string())?
                            .into_owned();
                        attributes.insert(key, value);
                    }
                    let id = elements.len();
                    let parent = stack.last().copied();
                    if parent.is_none() {
                        roots.push(id);
                    }
                    elements.push(XmlElement {
                        name,
                        attributes,
                        parent,
                        start,
                        open_end: end,
                        close_start: end,
                        end,
                        self_closing,
                        text: String::new(),
                    });
                    if !self_closing {
                        stack.push(id);
                    }
                }
                Event::End(_) => {
                    let id = stack.pop().ok_or("Unexpected closing tag")?;
                    elements[id].close_start = start;
                    elements[id].end = end;
                }
                Event::Text(text) => {
                    let decoded = text.decode().map_err(|e| e.to_string())?;
                    let decoded =
                        quick_xml::escape::unescape(&decoded).map_err(|e| e.to_string())?;
                    if stack.is_empty() && !decoded.trim().is_empty() {
                        return Err("Text outside the XML root".into());
                    }
                    let decoded = normalise_newlines(&decoded);
                    for &id in &stack {
                        elements[id].text.push_str(&decoded);
                    }
                }
                Event::CData(text) => {
                    if stack.is_empty() {
                        return Err("CDATA outside the XML root".into());
                    }
                    let decoded = text.decode().map_err(|e| e.to_string())?;
                    let decoded = normalise_newlines(&decoded);
                    for &id in &stack {
                        elements[id].text.push_str(&decoded);
                    }
                }
                Event::GeneralRef(reference) => {
                    let name = reference.decode().map_err(|e| e.to_string())?;
                    let encoded = format!("&{name};");
                    let decoded =
                        quick_xml::escape::unescape(&encoded).map_err(|e| e.to_string())?;
                    if stack.is_empty() {
                        return Err("Entity outside the XML root".into());
                    }
                    for &id in &stack {
                        elements[id].text.push_str(&decoded);
                    }
                }
                Event::DocType(_) => return Err("CIFF DTD declarations are unsupported".into()),
                Event::Eof => break,
                _ => {}
            }
        }
        if !stack.is_empty() || roots.len() != 1 {
            return Err("XML must contain exactly one complete root element".into());
        }
        Ok(Self {
            source: source.into(),
            elements,
            root: roots[0],
        })
    }

    pub fn children(&self, parent: usize) -> impl Iterator<Item = usize> + '_ {
        self.elements
            .iter()
            .enumerate()
            .filter_map(move |(i, n)| (n.parent == Some(parent)).then_some(i))
    }
    pub fn child(&self, parent: usize, name: &str) -> Option<usize> {
        self.children(parent)
            .find(|&id| self.elements[id].name == name)
    }
    pub fn child_text(&self, parent: usize, name: &str) -> Option<&str> {
        self.child(parent, name)
            .map(|id| self.elements[id].text.as_str())
    }
    pub fn select(&self, path: &[ElementSelector]) -> Result<usize, String> {
        if path.is_empty() {
            return Ok(self.root);
        }
        let mut current = None;
        for (depth, selector) in path.iter().enumerate() {
            let mut found = self.elements.iter().enumerate().filter(|(_, n)| {
                n.parent == current
                    && n.name == selector.tag
                    && selector
                        .attribute
                        .as_ref()
                        .is_none_or(|(key, value)| n.attributes.get(key) == Some(value))
            });
            let id = found.nth(selector.index).map(|(id, _)| id).ok_or_else(|| {
                format!("XML path segment {depth} ({}) does not exist", selector.tag)
            })?;
            current = Some(id);
        }
        current.ok_or("Empty XML selection".into())
    }

    fn replace(&self, start: usize, end: usize, replacement: &str) -> Result<Self, String> {
        let mut text = self.source.clone();
        text.replace_range(start..end, replacement);
        Self::parse(&text)
    }

    /// Patches are transactional: no source mutation is committed if any fails.
    pub fn patch(&self, patches: &[Patch]) -> Result<Self, String> {
        let mut result = self.clone();
        for patch in patches {
            result = result.patch_one(patch)?;
        }
        Ok(result)
    }

    fn patch_one(&self, patch: &Patch) -> Result<Self, String> {
        match patch {
            Patch::SetScalar {
                path,
                tag,
                value,
                cdata,
                insert,
                order,
            } => {
                validate_name(tag)?;
                let parent = self.select(path)?;
                let encoded = if *cdata {
                    wrap_cdata(value)
                } else {
                    escape_text(value)
                };
                if let Some(id) = self.child(parent, tag) {
                    let node = &self.elements[id];
                    if node.text == normalise_newlines(value) {
                        return Ok(self.clone());
                    }
                    if self.children(id).next().is_some() {
                        return Err(format!(
                            "Refusing to overwrite structured element {tag} as a scalar"
                        ));
                    }
                    if node.self_closing {
                        let open = &self.source[node.start..node.end];
                        let slash = open.rfind('/').ok_or("Malformed empty element")?;
                        return self.replace(
                            node.start,
                            node.end,
                            &format!("{}>{encoded}</{tag}>", &open[..slash]),
                        );
                    }
                    return self.replace(node.open_end, node.close_start, &encoded);
                }
                if !insert {
                    return Ok(self.clone());
                }
                let parent_node = &self.elements[parent];
                let xml = format!("<{tag}>{encoded}</{tag}>");
                if parent_node.self_closing {
                    let open = &self.source[parent_node.start..parent_node.end];
                    let slash = open.rfind('/').ok_or("Malformed empty parent")?;
                    return self.replace(
                        parent_node.start,
                        parent_node.end,
                        &format!("{}>{xml}</{}>", &open[..slash], parent_node.name),
                    );
                }
                let desired = order.iter().position(|name| name == tag);
                let before = desired.and_then(|desired| {
                    self.children(parent).find(|&id| {
                        order
                            .iter()
                            .position(|tag| tag == &self.elements[id].name)
                            .is_some_and(|p| p > desired)
                    })
                });
                let position = before
                    .map(|id| self.elements[id].start)
                    .unwrap_or(parent_node.close_start);
                self.replace(position, position, &xml)
            }
            Patch::SetAttribute { path, name, value } => {
                validate_name(name)?;
                let id = self.select(path)?;
                let node = &self.elements[id];
                if node.attributes.get(name) == Some(value) {
                    return Ok(self.clone());
                }
                let open = &self.source[node.start..node.open_end];
                if let Some((start, end, quote)) = attribute_value_range(open, name) {
                    let escaped = escape_attribute(value, quote);
                    return self.replace(node.start + start, node.start + end, &escaped);
                }
                let mut position = open.len() - 1;
                if node.self_closing {
                    position = open[..position]
                        .rfind('/')
                        .ok_or("Malformed empty element")?;
                }
                self.replace(
                    node.start + position,
                    node.start + position,
                    &format!(" {name}=\"{}\"", escape_attribute(value, '"')),
                )
            }
            Patch::Remove { path } => {
                let id = self.select(path)?;
                if id == self.root {
                    return Err("Cannot remove the XML root".into());
                }
                self.replace(self.elements[id].start, self.elements[id].end, "")
            }
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ElementSelector {
    pub tag: String,
    #[serde(default)]
    pub index: usize,
    #[serde(default)]
    pub attribute: Option<(String, String)>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Patch {
    SetScalar {
        path: Vec<ElementSelector>,
        tag: String,
        value: String,
        #[serde(default)]
        cdata: bool,
        #[serde(default)]
        insert: bool,
        #[serde(default)]
        order: Vec<String>,
    },
    SetAttribute {
        path: Vec<ElementSelector>,
        name: String,
        value: String,
    },
    Remove {
        path: Vec<ElementSelector>,
    },
}

fn validate_name(name: &str) -> Result<(), String> {
    let mut bytes = name.bytes();
    if !bytes
        .next()
        .is_some_and(|b| b.is_ascii_alphabetic() || b == b'_' || b == b':')
        || !bytes.all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b':' | b'-' | b'.'))
    {
        return Err("Invalid XML element or attribute name".into());
    }
    Ok(())
}

fn attribute_value_range(open: &str, name: &str) -> Option<(usize, usize, char)> {
    let b = open.as_bytes();
    let mut i = 1;
    while i < b.len() && !b[i].is_ascii_whitespace() && b[i] != b'>' && b[i] != b'/' {
        i += 1;
    }
    while i < b.len() {
        while i < b.len() && b[i].is_ascii_whitespace() {
            i += 1;
        }
        let start = i;
        while i < b.len()
            && !b[i].is_ascii_whitespace()
            && b[i] != b'='
            && b[i] != b'>'
            && b[i] != b'/'
        {
            i += 1;
        }
        if start == i {
            return None;
        }
        let key = &open[start..i];
        while i < b.len() && b[i].is_ascii_whitespace() {
            i += 1;
        }
        if b.get(i) != Some(&b'=') {
            return None;
        }
        i += 1;
        while i < b.len() && b[i].is_ascii_whitespace() {
            i += 1;
        }
        let quote = *b.get(i)?;
        if quote != b'\'' && quote != b'"' {
            return None;
        }
        i += 1;
        let value_start = i;
        while i < b.len() && b[i] != quote {
            i += 1;
        }
        if key == name {
            return Some((value_start, i, quote as char));
        }
        i += 1;
    }
    None
}

pub fn escape_text(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}
fn escape_attribute(text: &str, quote: char) -> String {
    let escaped = text
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;");
    if quote == '\'' {
        escaped.replace('\'', "&apos;")
    } else {
        escaped
    }
}
pub fn wrap_cdata(text: &str) -> String {
    let filtered: String = text
        .chars()
        .filter(|&c| matches!(c, '\t' | '\n' | '\r') || c >= ' ')
        .collect();
    format!("<![CDATA[{}]]>", filtered.replace("]]>", "]]]]><![CDATA[>"))
}

#[derive(Debug, Clone)]
pub struct CiffDocument {
    pub xml: XmlDocument,
    original_bytes: Option<Vec<u8>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CiffMetadata {
    pub version: Option<String>,
    pub designed_for: String,
    pub sub_images: Vec<SubImageMetadata>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SubImageMetadata {
    pub image_reference: Option<String>,
    pub width: u64,
    pub height: u64,
    pub max_width: u64,
    pub max_height: u64,
    pub x_res: Option<String>,
    pub y_res: Option<String>,
    pub field_names: Vec<String>,
}

impl CiffDocument {
    pub fn parse(text: &str) -> Result<Self, String> {
        let xml = XmlDocument::parse(text)?;
        if xml.elements[xml.root].name != "ImageDesign" {
            return Err("CIFF ImageDesign root is missing".into());
        }
        let document = Self {
            xml,
            original_bytes: None,
        };
        document.metadata()?;
        Ok(document)
    }
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, String> {
        if bytes.len() > MAX_BYTES {
            return Err("CIFF exceeds the 16 MiB limit".into());
        }
        let text = decode_ciff_bytes(bytes);
        let mut document = Self::parse(&text)?;
        document.original_bytes = Some(bytes.to_vec());
        Ok(document)
    }
    pub fn metadata(&self) -> Result<CiffMetadata, String> {
        let xml = &self.xml;
        let root = &xml.elements[xml.root];
        let header = xml.child(xml.root, "Header");
        let units = header
            .and_then(|id| xml.child_text(id, "Units"))
            .unwrap_or("");
        if parse_measurement_units(units) != Some(0) {
            return Err("Only CIFF hundredths-of-millimetre coordinates are supported".into());
        }
        let mut sub_images = Vec::new();
        for sub in xml
            .children(xml.root)
            .filter(|&id| xml.elements[id].name == "SubImage")
        {
            let sh = xml.child(sub, "SubHeader").ok_or("SubHeader is missing")?;
            let dimension = |tag: &str| {
                xml.child_text(sh, tag)
                    .and_then(parse_dimension)
                    .ok_or_else(|| format!("Missing or invalid {tag}"))
            };
            let width = dimension("ImageWidth")?;
            let height = dimension("ImageHeight")?;
            let max_width = if xml.child(sh, "MaxImageWidth").is_some() {
                dimension("MaxImageWidth")?
            } else {
                width
            };
            let max_height = if xml.child(sh, "MaxImageHeight").is_some() {
                dimension("MaxImageHeight")?
            } else {
                height
            };
            sub_images.push(SubImageMetadata {
                image_reference: xml.elements[sub].attributes.get("ImageReference").cloned(),
                width,
                height,
                max_width,
                max_height,
                x_res: xml.child_text(sh, "XRes").map(str::to_owned),
                y_res: xml.child_text(sh, "YRes").map(str::to_owned),
                field_names: xml
                    .children(sub)
                    .filter(|&id| xml.elements[id].name == "Field")
                    .map(|id| {
                        xml.elements[id]
                            .attributes
                            .get("Name")
                            .cloned()
                            .unwrap_or_default()
                    })
                    .collect(),
            });
        }
        if sub_images.is_empty() {
            return Err("SubImage is missing".into());
        }
        Ok(CiffMetadata {
            version: root.attributes.get("Version").cloned(),
            designed_for: header
                .and_then(|id| xml.elements[id].attributes.get("DesignedFor"))
                .cloned()
                .unwrap_or_default(),
            sub_images,
        })
    }
    pub fn patch(&self, patches: &[Patch]) -> Result<Self, String> {
        let next = self.xml.patch(patches)?;
        let result = Self {
            original_bytes: if next.source == self.xml.source {
                self.original_bytes.clone()
            } else {
                None
            },
            xml: next,
        };
        result.metadata()?;
        Ok(result)
    }
    /// Raw round-trip intentionally does not regenerate ClSt or rewrite fields.
    pub fn preserved_bytes(&self) -> Vec<u8> {
        self.original_bytes
            .clone()
            .unwrap_or_else(|| self.xml.source.as_bytes().to_vec())
    }
    /// Standard save envelope only; the full save pipeline must regenerate ClSt
    /// and validate field/source consistency before writing these bytes.
    pub fn utf16_save_envelope(&self) -> Result<Vec<u8>, String> {
        let source = self.xml.source.trim_start_matches('\u{feff}').trim();
        if !source.starts_with("<?xml") {
            return Err("XML declaration is missing".into());
        }
        let end = source.find("?>").ok_or("Invalid XML declaration")? + 2;
        let declaration = &source[..end];
        if declaration.contains(['\r', '\n']) {
            return Err("XML declaration must occupy one line".into());
        }
        let declaration = if let Some((start, end, _)) =
            attribute_value_range(&declaration.replacen("<?xml", "<xml", 1), "encoding")
        {
            let mut declaration = declaration.to_string();
            declaration.replace_range(start + 1..end + 1, "UTF-16");
            declaration
        } else {
            format!(
                "{} encoding=\"UTF-16\"?>",
                &declaration[..declaration.len() - 2]
            )
        };
        let output = format!("{declaration}\r\n{}\r\n", source[end..].trim());
        Ok(encode_utf16le_bom(&output))
    }
}

pub fn encode_utf16le_bom(text: &str) -> Vec<u8> {
    let mut bytes = vec![0xff, 0xfe];
    bytes.extend(text.encode_utf16().flat_map(u16::to_le_bytes));
    bytes
}

/// Mirrors readFileSmart, including its historical no-BOM LE heuristic.
pub fn decode_ciff_bytes(bytes: &[u8]) -> String {
    let le = bytes.starts_with(&[0xff, 0xfe]);
    let be = bytes.starts_with(&[0xfe, 0xff]);
    let detected = bytes
        .iter()
        .take(2000)
        .skip(1)
        .step_by(2)
        .filter(|&&b| b == 0)
        .count()
        > 50;
    if le || be || detected {
        let payload = if le || be { &bytes[2..] } else { bytes };
        let mut words: Vec<u16> = payload
            .chunks_exact(2)
            .map(|p| {
                if be {
                    u16::from_be_bytes([p[0], p[1]])
                } else {
                    u16::from_le_bytes([p[0], p[1]])
                }
            })
            .collect();
        if payload.len() % 2 != 0 {
            words.push(0xfffd);
        }
        String::from_utf16_lossy(&words)
    } else {
        String::from_utf8_lossy(bytes)
            .trim_start_matches('\u{feff}')
            .to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn selector(tag: &str) -> ElementSelector {
        ElementSelector {
            tag: tag.into(),
            index: 0,
            attribute: None,
        }
    }
    #[test]
    fn lossless_unknown_nodes_cdata_quotes_and_noop() {
        let source =
            "<Root future='a > b'><X><![CDATA[a<b]]></X><!-- keep --><Other ext='1'/></Root>";
        let xml = XmlDocument::parse(source).unwrap();
        let unchanged = xml
            .patch(&[Patch::SetScalar {
                path: vec![],
                tag: "X".into(),
                value: "a<b".into(),
                cdata: true,
                insert: false,
                order: vec![],
            }])
            .unwrap();
        assert_eq!(unchanged.source, source);
        let changed = xml
            .patch(&[Patch::SetAttribute {
                path: vec![],
                name: "future".into(),
                value: "it's > b".into(),
            }])
            .unwrap();
        assert_eq!(changed.source,"<Root future='it&apos;s &gt; b'><X><![CDATA[a<b]]></X><!-- keep --><Other ext='1'/></Root>");
    }
    #[test]
    fn ordered_insert_and_transaction_failure() {
        let xml = XmlDocument::parse("<Root><B/><Unknown/></Root>").unwrap();
        let patch = Patch::SetScalar {
            path: vec![],
            tag: "A".into(),
            value: "hi]]>there".into(),
            cdata: true,
            insert: true,
            order: vec!["A".into(), "B".into()],
        };
        let changed = xml.patch(&[patch.clone()]).unwrap();
        assert_eq!(changed.child_text(changed.root, "A"), Some("hi]]>there"));
        assert!(changed.source.starts_with("<Root><A>"));
        assert!(xml
            .patch(&[
                patch,
                Patch::Remove {
                    path: vec![selector("Root"), selector("Absent")]
                }
            ])
            .is_err());
        assert_eq!(xml.source, "<Root><B/><Unknown/></Root>");
    }
    #[test]
    fn rejects_entities_and_broken_roots() {
        for text in [
            "<!DOCTYPE a [<!ENTITY x SYSTEM 'file:///secret'>]><a>&x;</a>",
            "<a></b>",
            "<a/><b/>",
            "<a>&unbound;</a>",
        ] {
            assert!(XmlDocument::parse(text).is_err(), "{text}");
        }
    }
    #[test]
    fn source_byte_preservation_and_save_encoding() {
        let text="<?xml version='1.0' encoding='UTF-8'?>\n<ImageDesign Version='23'><Header/><SubImage><SubHeader><ImageWidth>1</ImageWidth><ImageHeight>2</ImageHeight><MaxImageWidth>0</MaxImageWidth></SubHeader></SubImage></ImageDesign>";
        let doc = CiffDocument::from_bytes(text.as_bytes()).unwrap();
        assert_eq!(doc.preserved_bytes(), text.as_bytes());
        assert_eq!(doc.metadata().unwrap().sub_images[0].max_width, 0);
        let encoded = doc.utf16_save_envelope().unwrap();
        assert!(encoded.starts_with(&[255, 254]));
        assert!(
            decode_ciff_bytes(&encoded).starts_with("<?xml version='1.0' encoding='UTF-16'?>\r\n")
        );
        assert_eq!(
            CiffDocument::from_bytes(&encoded)
                .unwrap()
                .preserved_bytes(),
            encoded
        );
    }
}
