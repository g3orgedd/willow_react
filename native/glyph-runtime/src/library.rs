//! Folder-scoped template library and reviewed batch copies. The Electron host
//! supplies only paths selected through its native folder dialog.
use glyph_core::{
    ciff::xml::XmlDocument,
    printer::{
        files::{decode_text, job_name, validate_ciff},
        xml::{escape_xml, parse_xml},
    },
};
use serde_json::{json, Value};
use std::{
    cmp::Ordering,
    collections::{HashMap, HashSet},
    fs::{self, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
};
type Result<T> = std::result::Result<T, String>;
const MAX_FILES: usize = 1000;
const MAX_FILE_BYTES: usize = 8 * 1024 * 1024;
const MAX_BATCH_BYTES: usize = 64 * 1024 * 1024;
const MAX_CHANGES: usize = 2000;
fn new_id() -> Result<String> {
    let mut bytes = [0u8; 16];
    getrandom::getrandom(&mut bytes).map_err(|e| e.to_string())?;
    Ok(uuid::Builder::from_random_bytes(bytes)
        .into_uuid()
        .to_string())
}
fn io_error(_: std::io::Error) -> String {
    "LIBRARY_READ".into()
}
fn children(doc: &XmlDocument, id: usize, tag: &str) -> Vec<usize> {
    doc.children(id)
        .filter(|&i| doc.elements[i].name == tag)
        .collect()
}
fn child(doc: &XmlDocument, id: usize, tag: &str) -> Option<usize> {
    let mut items = doc.children(id).filter(|&i| doc.elements[i].name == tag);
    let first = items.next()?;
    if items.next().is_some() {
        None
    } else {
        Some(first)
    }
}
fn child_text<'a>(doc: &'a XmlDocument, id: usize, tag: &str) -> Option<&'a str> {
    child(doc, id, tag).map(|i| doc.elements[i].text.as_str())
}
fn parse(xml: &str) -> Result<XmlDocument> {
    parse_xml(xml, "ImageDesign")?;
    XmlDocument::parse(xml)
}
fn valid_search(value: &str) -> bool {
    value.encode_utf16().count() <= 256
        && !value
            .chars()
            .any(|c| c < ' ' || c == '\u{fffe}' || c == '\u{ffff}')
}

pub fn metadata(xml: &str) -> Result<Value> {
    let doc = parse(xml)?;
    let header = child(&doc, doc.root, "Header").ok_or("LIBRARY_READ")?;
    let image = children(&doc, doc.root, "SubImage")
        .first()
        .copied()
        .ok_or("LIBRARY_READ")?;
    let dimensions = child(&doc, image, "SubHeader").ok_or("LIBRARY_READ")?;
    let size = |axis: &str| -> Option<f64> {
        let value = child_text(&doc, dimensions, &format!("MaxImage{axis}"))
            .or_else(|| child_text(&doc, dimensions, &format!("Image{axis}")))?
            .trim();
        if value.is_empty() || !value.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        let n = value.parse::<u64>().ok()?;
        if n > 9007199254740991 {
            None
        } else {
            Some(n as f64 / 100.0)
        }
    };
    let model = doc.elements[header]
        .attributes
        .get("DesignedFor")
        .cloned()
        .unwrap_or_default();
    let model = if let Some(end) = model.rfind('-').filter(|i| {
        ["continuous", "intermittent"]
            .contains(&model[i + 1..].trim().to_ascii_lowercase().as_str())
    }) {
        model[..end].trim_end().to_string()
    } else {
        model
    };
    let units: Vec<_> = model.encode_utf16().take(160).collect();
    let model = String::from_utf16_lossy(&units);
    Ok(json!({"model":model,"width":size("Width"),"height":size("Height")}))
}
struct Edit {
    start: usize,
    end: usize,
    text: String,
}
pub fn replace_fixed_text(xml: &str, find: &str, replacement: &str) -> Result<Value> {
    if find.is_empty() || !valid_search(find) || !valid_search(replacement) {
        return Err("LIBRARY_VALUE".into());
    }
    let doc = parse(xml)?;
    let mut edits = Vec::new();
    let mut changes = Vec::new();
    let text_edit = |id: usize, value: &str| -> Result<Option<Edit>> {
        let node = &doc.elements[id];
        if node.self_closing || doc.children(id).next().is_some() {
            return Ok(None);
        }
        let previous = &xml[node.open_end..node.close_start];
        let text = if previous.starts_with("<![CDATA[")
            && previous.find("]]>") == Some(previous.len() - 3)
        {
            format!("<![CDATA[{}]]>", value.replace("]]>", "]]]]><![CDATA[>"))
        } else if previous.contains('<') {
            return Ok(None);
        } else {
            escape_xml(value)?
        };
        Ok(Some(Edit {
            start: node.open_end,
            end: node.close_start,
            text,
        }))
    };
    for (index, image) in children(&doc, doc.root, "SubImage").into_iter().enumerate() {
        let mut referenced = HashSet::new();
        let mut pending = doc.children(image).collect::<Vec<_>>();
        while let Some(id) = pending.pop() {
            if let Some(name) = doc.elements[id]
                .attributes
                .get("SrcFieldName")
                .filter(|s| !s.is_empty())
            {
                referenced.insert(name.clone());
            }
            pending.extend(doc.children(id));
        }
        for field in children(&doc, image, "Field") {
            let Some(name) = doc.elements[field]
                .attributes
                .get("Name")
                .filter(|s| !s.is_empty())
            else {
                continue;
            };
            if referenced.contains(name)
                || child_text(&doc, field, "FldType").map(str::trim) != Some("FixedText")
            {
                continue;
            }
            let Some(data) = child(&doc, field, "Data") else {
                continue;
            };
            let Some(object) = child(&doc, data, "Object") else {
                continue;
            };
            let Some(source) = child(&doc, object, "Default") else {
                continue;
            };
            let source_text = &doc.elements[source].text;
            if child_text(&doc, object, "DataType").map(str::trim) != Some("0")
                || doc.elements[object]
                    .attributes
                    .get("Static")
                    .is_some_and(|v| v == "0")
                || doc.children(object).any(|id| {
                    ["VarText", "SrcField", "SrcData", "FixedLen", "Encryption"]
                        .contains(&doc.elements[id].name.as_str())
                })
                || !source_text.contains(find)
            {
                continue;
            }
            if source_text.encode_utf16().count() > 4096 {
                return Err("LIBRARY_LIMIT".into());
            }
            let after = source_text.replace(find, replacement);
            if after == *source_text {
                continue;
            }
            let max = child_text(&doc, object, "MaxNoOfChars")
                .unwrap_or("")
                .trim();
            let length = after.encode_utf16().count();
            if length > 4096
                || max
                    .as_bytes()
                    .first()
                    .is_some_and(|b| matches!(b, b'1'..=b'9'))
                    && max.bytes().all(|b| b.is_ascii_digit())
                    && max.parse::<f64>().is_ok_and(|m| (length as f64) > m)
            {
                return Err("LIBRARY_LENGTH".into());
            }
            let Some(defaults) = text_edit(source, &after)? else {
                continue;
            };
            let calculated_nodes = children(&doc, field, "CalcData");
            if calculated_nodes.len() != 1 {
                continue;
            }
            let calculated = calculated_nodes[0];
            if doc.elements[calculated].text != *source_text {
                continue;
            }
            let Some(computed) = text_edit(calculated, &after)? else {
                continue;
            };
            edits.push(defaults);
            edits.push(computed);
            changes.push(json!({"field":name,"image":index+1,"before":source_text,"after":after}));
            if changes.len() > MAX_CHANGES {
                return Err("LIBRARY_LIMIT".into());
            }
        }
    }
    edits.sort_by_key(|e| e.start);
    let mut output = String::new();
    let mut position = 0;
    for edit in edits {
        output.push_str(&xml[position..edit.start]);
        output.push_str(&edit.text);
        position = edit.end;
    }
    output.push_str(&xml[position..]);
    Ok(json!({"xml":output,"changes":changes}))
}
pub fn encode_ciff(xml: &str) -> Result<Vec<u8>> {
    let start = xml.find("<?xml").filter(|i| {
        xml[..*i]
            .chars()
            .all(|c| c.is_whitespace() || c == '\u{feff}')
    });
    let output = if let Some(start) = start {
        if let Some(end) = xml[start..].find("?>").map(|i| start + i + 2) {
            let declaration = &xml[..end];
            let lower = declaration.to_ascii_lowercase();
            if let Some(encoding) = lower.find("encoding") {
                let after = encoding + "encoding".len();
                let tail = &declaration[after..];
                let eq = tail.find('=').ok_or("LIBRARY_VALUE")?;
                let quote_pos =
                    after + eq + 1 + tail[eq + 1..].len() - tail[eq + 1..].trim_start().len();
                let quote = declaration
                    .as_bytes()
                    .get(quote_pos)
                    .copied()
                    .ok_or("LIBRARY_VALUE")?;
                if quote != b'\'' && quote != b'"' {
                    return Err("LIBRARY_VALUE".into());
                }
                let value_start = quote_pos + 1;
                let value_end = value_start
                    + declaration[value_start..]
                        .find(quote as char)
                        .ok_or("LIBRARY_VALUE")?;
                format!(
                    "{}UTF-16{}{}",
                    &declaration[..value_start],
                    &declaration[value_end..],
                    &xml[end..]
                )
            } else {
                xml.to_string()
            }
        } else {
            format!("<?xml version=\"1.0\" encoding=\"UTF-16\"?>\r\n{xml}")
        }
    } else {
        format!("<?xml version=\"1.0\" encoding=\"UTF-16\"?>\r\n{xml}")
    };
    let data: Vec<u8> = std::iter::once(0xfeffu16)
        .chain(output.trim_start_matches('\u{feff}').encode_utf16())
        .flat_map(u16::to_le_bytes)
        .collect();
    validate_ciff(&data)?;
    Ok(data)
}
pub fn patch_version_info(xml: &str, token: &str) -> Result<String> {
    if token.len() < 72
        || token.len() > 2000
        || token.len() % 9 != 0
        || !token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'!' || b == b'_')
    {
        return Err("LIBRARY_VALUE".into());
    }
    let doc = parse(xml)?;
    let header = child(&doc, doc.root, "Header").ok_or("LIBRARY_VALUE")?;
    let elements = children(&doc, header, "ClStVersionInfo");
    if elements.len() > 1
        || elements
            .first()
            .is_some_and(|id| doc.children(*id).next().is_some())
    {
        return Err("LIBRARY_VALUE".into());
    }
    let id = elements.first().copied().unwrap_or(header);
    let node = &doc.elements[id];
    if node.self_closing {
        return Err("LIBRARY_VALUE".into());
    }
    if elements.is_empty() {
        Ok(format!(
            "{}<ClStVersionInfo>{token}</ClStVersionInfo>{}",
            &xml[..node.open_end],
            &xml[node.open_end..]
        ))
    } else {
        Ok(format!(
            "{}{token}{}",
            &xml[..node.open_end],
            &xml[node.close_start..]
        ))
    }
}

fn read_source(root: &Path, name: &str) -> Result<String> {
    job_name(name).map_err(|_| "LIBRARY_READ")?;
    let source = root.join(name);
    let expected = fs::symlink_metadata(&source).map_err(io_error)?;
    if !expected.is_file()
        || expected.len() == 0
        || expected.len() > MAX_FILE_BYTES as u64
        || fs::canonicalize(&source).map_err(io_error)? != source
    {
        return Err("LIBRARY_READ".into());
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
        if expected.file_attributes() & 0x400 != 0 {
            return Err("LIBRARY_READ".into());
        }
        options.share_mode(1).custom_flags(0x00200000);
    }
    let mut file = options.open(&source).map_err(io_error)?;
    let stat = file.metadata().map_err(io_error)?;
    if !stat.is_file()
        || stat.len() != expected.len()
        || stat.modified().ok() != expected.modified().ok()
        || stat.created().ok() != expected.created().ok()
    {
        return Err("LIBRARY_READ".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if stat.dev() != expected.dev() || stat.ino() != expected.ino() {
            return Err("LIBRARY_READ".into());
        }
    }
    let mut bytes = vec![0; stat.len() as usize];
    file.read_exact(&mut bytes).map_err(io_error)?;
    let after = file.metadata().map_err(io_error)?;
    if after.len() != stat.len() || after.modified().ok() != stat.modified().ok() {
        return Err("LIBRARY_READ".into());
    }
    decode_text(&bytes)
}
fn display_path(path: &Path) -> String {
    let text = path.to_string_lossy();
    if let Some(value) = text.strip_prefix("\\\\?\\UNC\\") {
        format!("\\\\{value}")
    } else {
        text.strip_prefix("\\\\?\\").unwrap_or(&text).to_string()
    }
}

#[cfg(windows)]
fn natural_cmp(a: &str, b: &str) -> Ordering {
    #[link(name = "kernel32")]
    extern "system" {
        fn CompareStringEx(
            locale: *const u16,
            flags: u32,
            a: *const u16,
            a_len: i32,
            b: *const u16,
            b_len: i32,
            version: *mut std::ffi::c_void,
            reserved: *mut std::ffi::c_void,
            parameter: isize,
        ) -> i32;
    }
    let a: Vec<_> = a.encode_utf16().collect();
    let b: Vec<_> = b.encode_utf16().collect();
    let result = unsafe {
        CompareStringEx(
            std::ptr::null(),
            0x8,
            a.as_ptr(),
            a.len() as i32,
            b.as_ptr(),
            b.len() as i32,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            0,
        )
    };
    match result {
        1 => Ordering::Less,
        3 => Ordering::Greater,
        2 => Ordering::Equal,
        _ => a.cmp(&b),
    }
}
#[cfg(not(windows))]
fn natural_cmp(a: &str, b: &str) -> Ordering {
    a.to_lowercase().cmp(&b.to_lowercase())
}

struct Directory {
    id: String,
    root: PathBuf,
    names: HashSet<String>,
}
struct Plan {
    id: String,
    outputs: Vec<(String, Vec<u8>)>,
    finalized: bool,
}
pub struct Library {
    directory: Option<Directory>,
    plan: Option<Plan>,
}
impl Library {
    pub fn new() -> Self {
        Self {
            directory: None,
            plan: None,
        }
    }
    fn directory(&self, id: &Value) -> Result<&Directory> {
        self.directory
            .as_ref()
            .filter(|d| id.as_str() == Some(&d.id))
            .ok_or_else(|| "LIBRARY_FOLDER".into())
    }
    pub fn dispatch(&mut self, method: &str, args: &Value) -> Result<Value> {
        match method {
            "choose" => self.choose(args["path"].as_str()),
            "read" => {
                let folder = self.directory(&args["id"])?;
                let name = args["name"]
                    .as_str()
                    .filter(|n| folder.names.contains(*n))
                    .ok_or("LIBRARY_READ")?;
                if let Some(preview_id) = args["previewId"].as_str().filter(|s| !s.is_empty()) {
                    let plan = self
                        .plan
                        .as_ref()
                        .filter(|p| p.id == preview_id)
                        .ok_or("LIBRARY_PREVIEW")?;
                    if let Some((_, bytes)) = plan.outputs.iter().find(|(n, _)| n == name) {
                        return Ok(json!(decode_text(bytes)?));
                    }
                }
                let xml = read_source(&folder.root, name)?;
                metadata(&xml)?;
                Ok(json!(xml))
            }
            "preview" => self.preview(args),
            "finalize" => self.finalize(args),
            "save" => self.save(args),
            "validateSave" => {
                self.plan
                    .as_ref()
                    .filter(|p| {
                        args["id"].as_str() == Some(&p.id) && p.finalized && !p.outputs.is_empty()
                    })
                    .ok_or("LIBRARY_PREVIEW")?;
                Ok(json!(true))
            }
            "replaceFixedText" => replace_fixed_text(
                args["xml"].as_str().ok_or("LIBRARY_VALUE")?,
                args["find"].as_str().ok_or("LIBRARY_VALUE")?,
                args["replacement"].as_str().ok_or("LIBRARY_VALUE")?,
            ),
            "metadata" => metadata(args["xml"].as_str().ok_or("LIBRARY_VALUE")?),
            "encodeCiff" => Ok(json!(encode_ciff(
                args["xml"].as_str().ok_or("LIBRARY_VALUE")?
            )?)),
            "patchVersionInfo" => Ok(json!(patch_version_info(
                args["xml"].as_str().ok_or("LIBRARY_VALUE")?,
                args["token"].as_str().ok_or("LIBRARY_VALUE")?
            )?)),
            _ => Err(format!("Unknown library method: {method}")),
        }
    }
    fn choose(&mut self, path: Option<&str>) -> Result<Value> {
        let Some(path) = path else {
            return Ok(Value::Null);
        };
        let root = fs::canonicalize(path).map_err(io_error)?;
        let mut entries = Vec::new();
        for entry in fs::read_dir(&root).map_err(io_error)? {
            let entry = entry.map_err(io_error)?;
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            if !entry.file_type().map_err(io_error)?.is_file() || job_name(&name).is_err() {
                continue;
            }
            entries.push(name);
            if entries.len() > MAX_FILES {
                return Err("LIBRARY_LIMIT".into());
            }
        }
        entries.sort_by(|a, b| natural_cmp(a, b));
        let id = new_id()?;
        let files: Vec<_> = entries
            .iter()
            .map(
                |name| match read_source(&root, name).and_then(|xml| metadata(&xml)) {
                    Ok(mut meta) => {
                        meta["name"] = json!(name);
                        meta
                    }
                    Err(_) => {
                        json!({"name":name,"model":"","width":null,"height":null,"unreadable":true})
                    }
                },
            )
            .collect();
        let path = display_path(&root);
        self.directory = Some(Directory {
            id: id.clone(),
            root,
            names: entries.into_iter().collect(),
        });
        self.plan = None;
        Ok(json!({"id":id,"path":path,"files":files}))
    }
    fn preview(&mut self, args: &Value) -> Result<Value> {
        let folder = self.directory(&args["id"])?;
        let names = args["names"].as_array().ok_or("LIBRARY_VALUE")?;
        let find = args["find"]
            .as_str()
            .filter(|s| !s.is_empty() && valid_search(s))
            .ok_or("LIBRARY_VALUE")?;
        let replacement = args["replacement"]
            .as_str()
            .filter(|s| valid_search(s))
            .ok_or("LIBRARY_VALUE")?;
        let mut seen = HashSet::new();
        if names.is_empty()
            || names.len() > MAX_FILES
            || names.iter().any(|n| {
                n.as_str()
                    .is_none_or(|n| !folder.names.contains(n) || !seen.insert(n))
            })
        {
            return Err("LIBRARY_VALUE".into());
        }
        let root = folder.root.clone();
        self.plan = None;
        let mut outputs = Vec::new();
        let mut changes = Vec::new();
        let mut skipped = Vec::new();
        let mut bytes = 0;
        let mut count = 0;
        for name in names {
            let name = name.as_str().unwrap();
            let result: Result<Option<(Vec<Value>, Vec<u8>)>> = (|| {
                let xml = read_source(&root, name)?;
                let result = replace_fixed_text(&xml, find, replacement)?;
                let changes = result["changes"].as_array().unwrap().clone();
                if changes.is_empty() {
                    return Ok(None);
                }
                let data = encode_ciff(result["xml"].as_str().unwrap())?;
                Ok(Some((changes, data)))
            })();
            let (fields, data) = match result {
                Ok(Some(value)) => value,
                Ok(None) => continue,
                Err(e) => {
                    skipped.push(json!({"name":name,"reason":if e=="LIBRARY_LENGTH"{"length"}else{"invalid"}}));
                    continue;
                }
            };
            bytes += data.len();
            count += fields.len();
            if bytes > MAX_BATCH_BYTES || count > MAX_CHANGES {
                return Err("LIBRARY_LIMIT".into());
            }
            outputs.push((name.to_string(), data));
            changes.push(json!({"name":name,"fields":fields}));
        }
        let id = new_id()?;
        self.plan = Some(Plan {
            id: id.clone(),
            outputs,
            finalized: false,
        });
        Ok(json!({"id":id,"changes":changes,"skipped":skipped}))
    }
    fn finalize(&mut self, args: &Value) -> Result<Value> {
        let plan = self
            .plan
            .as_ref()
            .filter(|p| args["id"].as_str() == Some(&p.id) && !p.finalized)
            .ok_or("LIBRARY_PREVIEW")?;
        let versions = args["versions"]
            .as_array()
            .filter(|v| v.len() <= plan.outputs.len())
            .ok_or("LIBRARY_PREVIEW")?;
        let lookup: HashMap<_, _> = plan.outputs.iter().map(|(n, b)| (n.as_str(), b)).collect();
        let mut seen = HashSet::new();
        let mut outputs = Vec::new();
        let mut skipped = Vec::new();
        for version in versions {
            let name = version["name"]
                .as_str()
                .filter(|n| lookup.contains_key(*n) && seen.insert(*n))
                .ok_or("LIBRARY_PREVIEW")?;
            let result = decode_text(lookup[name])
                .and_then(|xml| {
                    patch_version_info(&xml, version["token"].as_str().ok_or("LIBRARY_VALUE")?)
                })
                .and_then(|xml| encode_ciff(&xml));
            match result {
                Ok(bytes) => outputs.push((name.into(), bytes)),
                Err(_) => skipped.push(name.to_string()),
            }
        }
        let id = plan.id.clone();
        self.plan = Some(Plan {
            id,
            outputs,
            finalized: true,
        });
        Ok(json!(skipped))
    }
    fn save(&self, args: &Value) -> Result<Value> {
        let plan = self
            .plan
            .as_ref()
            .filter(|p| args["id"].as_str() == Some(&p.id) && p.finalized && !p.outputs.is_empty())
            .ok_or("LIBRARY_PREVIEW")?;
        let Some(path) = args["path"].as_str() else {
            return Ok(Value::Null);
        };
        let root = fs::canonicalize(path).map_err(io_error)?;
        let destination = loop {
            let candidate = root.join(format!("Glyph Studio-{}", &new_id()?[..12]));
            match fs::create_dir(&candidate) {
                Ok(()) => break candidate,
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(e.to_string()),
            }
        };
        let mut created = Vec::new();
        let result = (|| {
            for (name, data) in &plan.outputs {
                let path = destination.join(name);
                let mut file = OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&path)
                    .map_err(|e| e.to_string())?;
                created.push(path);
                file.write_all(data)
                    .and_then(|_| file.sync_all())
                    .map_err(|e| e.to_string())?;
            }
            Ok(())
        })();
        if let Err(error) = result {
            for path in created {
                let _ = fs::remove_file(path);
            }
            let _ = fs::remove_dir(&destination);
            return Err(error);
        }
        Ok(json!({"path":display_path(&destination),"count":plan.outputs.len()}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn original_literal_ranges() {
        let original = include_bytes!("../../../tests/fixtures/conservative/constant-text.ciff");
        let before = decode_text(original).unwrap();
        let result = replace_fixed_text(&before, "Use By", "А & Б").unwrap();
        assert_eq!(
            result["xml"],
            before.replace("<![CDATA[Use By]]>", "<![CDATA[А & Б]]>")
        );
        assert_eq!(result["changes"][0]["after"], "А & Б");
        assert!(replace_fixed_text(&before, "Use By", "Production date")
            .unwrap_err()
            .contains("LIBRARY_LENGTH"));
    }
    #[test]
    fn references_and_compound_nodes_stay_exact() {
        let original = include_bytes!("../../../tests/fixtures/conservative/constant-text.ciff");
        let before = decode_text(original).unwrap().replace(
            "</SubImage>",
            "<Vendor><SrcField SrcFieldName=\"Field00\"/></Vendor></SubImage>",
        );
        assert_eq!(
            replace_fixed_text(&before, "Use", "Put").unwrap()["xml"],
            before
        );
    }
}
