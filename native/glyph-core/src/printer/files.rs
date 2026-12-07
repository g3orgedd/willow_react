use super::{
    protocol::{decode_message, encode_message},
    xml::{parse_xml, Node},
    Result,
};
use regex::Regex;
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashSet},
    sync::OnceLock,
};
pub const MAX_FILE_BYTES: usize = 8 * 1024 * 1024;
pub const FILE_REPLIES: [u16; 3] = [0x5004, 0x5033, 0x5005];
pub fn job_name(name: &str) -> Result<&str> {
    let lower = name.to_lowercase();
    let stem = lower.split('.').next().unwrap_or("");
    let reserved = ["con", "prn", "aux", "nul"].contains(&stem)
        || stem.len() == 4
            && (stem.starts_with("com") || stem.starts_with("lpt"))
            && matches!(stem.as_bytes()[3], b'1'..=b'9');
    if name.encode_utf16().count() > 240
        || name.trim().is_empty()
        || name != name.trim()
        || name
            .chars()
            .any(|c| c <= '\u{1f}' || c == '\u{7f}' || "\\/:*?\"<>|".contains(c))
        || !lower.ends_with(".ciff")
        || name.ends_with(['.', ' '])
        || reserved
    {
        return Err("Use a CIFF filename without folders or special characters.".into());
    }
    Ok(name)
}
pub fn wire_string(value: &str, unicode: bool) -> Result<Vec<u8>> {
    if value.contains('\0') {
        return Err("Invalid printer filename.".into());
    }
    let bytes = if unicode {
        value
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect::<Vec<_>>()
    } else {
        let (bytes, _, bad) = encoding_rs::WINDOWS_1251.encode(value);
        if bad {
            return Err(
                "This printer protocol cannot represent the filename. Use an ASCII name.".into(),
            );
        }
        bytes.into_owned()
    };
    let size = if bytes.is_empty() {
        0
    } else {
        bytes.len() + 2 - (bytes.len() & 1)
    };
    if !unicode && size > 65535 {
        return Err("Printer filename is too long.".into());
    }
    let width = if unicode { 4 } else { 2 };
    let mut result = vec![0; width + size];
    if unicode {
        result[..4].copy_from_slice(&(size as u32).to_le_bytes());
    } else {
        result[..2].copy_from_slice(&(size as u16).to_le_bytes());
    }
    result[width..width + bytes.len()].copy_from_slice(&bytes);
    Ok(result)
}
pub fn read_string(body: &[u8], offset: usize, unicode: bool) -> Result<(String, usize)> {
    let width = if unicode { 4 } else { 2 };
    if offset > body.len() || body.len() - offset < width {
        return Err("Truncated printer filename.".into());
    }
    let length = if unicode {
        u32::from_le_bytes(body[offset..offset + 4].try_into().unwrap()) as usize
    } else {
        u16::from_le_bytes(body[offset..offset + 2].try_into().unwrap()) as usize
    };
    let end = offset + width + length;
    if end > body.len()
        || length > 65536
        || unicode && length % 2 != 0
        || length > 0 && (body[end - 1] != 0 || unicode && (length < 2 || body[end - 2] != 0))
    {
        return Err("Invalid printer filename length or terminator.".into());
    }
    let bytes = &body[offset + width..end];
    let value = if unicode {
        String::from_utf16_lossy(
            &bytes
                .chunks_exact(2)
                .map(|c| u16::from_le_bytes([c[0], c[1]]))
                .collect::<Vec<_>>(),
        )
    } else {
        encoding_rs::WINDOWS_1251
            .decode_without_bom_handling(bytes)
            .0
            .into_owned()
    };
    let value = value.trim_end_matches('\0').to_string();
    if value.contains('\0') {
        return Err("Invalid printer filename.".into());
    }
    Ok((value, end))
}
pub fn encode_file_request(
    file_type: u16,
    name: &str,
    flags: u32,
    directory: Option<&str>,
    version: u16,
) -> Result<Vec<u8>> {
    let unicode = version >= 4;
    let mut body = file_type.to_le_bytes().to_vec();
    body.extend(wire_string(name, unicode)?);
    body.extend(flags.to_le_bytes());
    if let Some(d) = directory {
        body.extend(wire_string(d, unicode)?);
    }
    encode_message(if unicode { 0x5032 } else { 0x5003 }, &body)
}
pub fn encode_delete_job(name: &str, version: u16) -> Result<Vec<u8>> {
    let mut body = 1u16.to_le_bytes().to_vec();
    body.extend(wire_string(job_name(name)?, version >= 4)?);
    encode_message(if version >= 4 { 0x5031 } else { 0x500b }, &body)
}
pub fn encode_file_transfer(
    name: &str,
    data: &[u8],
    version: u16,
    file_type: u16,
) -> Result<Vec<u8>> {
    if data.is_empty() || data.len() > MAX_FILE_BYTES {
        return Err("CIFF files must be between 1 byte and 8 MiB.".into());
    }
    let mut body = file_type.to_le_bytes().to_vec();
    body.extend((data.len() as u32).to_le_bytes());
    body.extend(wire_string(name, version >= 4)?);
    body.extend(data);
    if version >= 4 && data.len() % 2 != 0 {
        body.push(0);
    }
    encode_message(if version >= 4 { 0x5033 } else { 0x5004 }, &body)
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileTransfer {
    pub file_type: u16,
    pub name: String,
    pub data: Vec<u8>,
}
pub fn decode_file_transfer(
    message: &[u8],
    file_type: Option<u16>,
    name: Option<&str>,
) -> Result<FileTransfer> {
    let (kind, body) = decode_message(message)?;
    if kind == 0x5005 {
        return Err(format!(
            "The printer could not provide or store this file{}.",
            if body.len() >= 2 {
                format!(" (code {})", u16::from_le_bytes([body[0], body[1]]))
            } else {
                String::new()
            }
        ));
    }
    if ![0x5004, 0x5033].contains(&kind) || body.len() < 8 {
        return Err("Expected a printer file response.".into());
    }
    let actual_type = u16::from_le_bytes([body[0], body[1]]);
    let size = u32::from_le_bytes(body[2..6].try_into().unwrap()) as usize;
    let (filename, end) = read_string(body, 6, kind == 0x5033)?;
    if size == 0 || size > MAX_FILE_BYTES || size > body.len() - end {
        return Err("Invalid printer file size.".into());
    }
    let padding = body.len() - end - size;
    if padding > 1 || padding == 1 && (kind != 0x5033 || size % 2 != 1 || body.last() != Some(&0)) {
        return Err("Invalid printer file size.".into());
    }
    if file_type.is_some_and(|t| t != actual_type) {
        return Err("The printer returned a different file type.".into());
    }
    if name.is_some_and(|n| n.to_lowercase() != filename.to_lowercase()) {
        return Err("The printer returned a different filename.".into());
    }
    Ok(FileTransfer {
        file_type: actual_type,
        name: filename,
        data: body[end..end + size].to_vec(),
    })
}
pub fn decode_text(data: &[u8]) -> Result<String> {
    let enc = if data.starts_with(&[0xff, 0xfe]) || data.starts_with(&[0x3c, 0]) {
        encoding_rs::UTF_16LE
    } else if data.starts_with(&[0xfe, 0xff]) || data.starts_with(&[0, 0x3c]) {
        encoding_rs::UTF_16BE
    } else {
        static DECL: OnceLock<Regex> = OnceLock::new();
        let re = DECL.get_or_init(|| Regex::new(r#"(?i)encoding\s*=\s*["']([^"']+)"#).unwrap());
        let declaration: String = data
            .iter()
            .take(200)
            .map(|b| char::from(b & 0x7f))
            .collect();
        let label = re
            .captures(&declaration)
            .map(|c| c[1].to_lowercase())
            .unwrap_or_else(|| "utf-8".into());
        if ![
            "utf-8",
            "utf8",
            "windows-1251",
            "cp1251",
            "windows-1252",
            "iso-8859-1",
        ]
        .contains(&label.as_str())
        {
            return Err("Unsupported CIFF text encoding.".into());
        }
        encoding_rs::Encoding::for_label(label.as_bytes())
            .ok_or("Unsupported CIFF text encoding.")?
    };
    // TextDecoder only consumes the BOM matching its selected encoding. A UTF-8
    // BOM must not override an explicit legacy code page in the declaration.
    let skip = encoding_rs::Encoding::for_bom(data)
        .filter(|(e, _)| std::ptr::eq(*e, enc))
        .map_or(0, |(_, s)| s);
    enc.decode_without_bom_handling_and_without_replacement(&data[skip..])
        .map(|s| s.into_owned())
        .ok_or_else(|| "Invalid CIFF text encoding.".into())
}
pub fn parse_ciff(data: &[u8]) -> Result<(String, Node)> {
    if data.is_empty() || data.len() > MAX_FILE_BYTES {
        return Err("CIFF files must be between 1 byte and 8 MiB.".into());
    }
    let text = decode_text(data)?;
    let root = parse_xml(&text, "ImageDesign")?;
    if !root.children.iter().any(|n| n.tag == "Header")
        || !root.children.iter().any(|n| n.tag == "SubImage")
    {
        return Err("The file does not contain a CIFF template.".into());
    }
    Ok((text, root))
}
pub fn validate_ciff(data: &[u8]) -> Result<String> {
    Ok(parse_ciff(data)?.0)
}
#[derive(Debug, Serialize)]
pub struct ReadbackComparison {
    pub matches: bool,
    pub normalized: bool,
}
pub fn compare_ciff_readback(expected: &[u8], actual: &[u8]) -> Result<ReadbackComparison> {
    let left = parse_ciff(expected)?.1;
    let right = parse_ciff(actual)?.1;
    if expected == actual {
        return Ok(ReadbackComparison {
            matches: true,
            normalized: false,
        });
    }
    fn canonical(root: &Node) -> Option<Value> {
        fn visit(
            node: &Node,
            parent_path: &str,
            parent: Option<&Node>,
            preserve: bool,
            single: bool,
            mixed: &mut bool,
        ) -> Option<Value> {
            let path = format!("{parent_path}/{}", node.tag);
            let mut attrs: BTreeMap<String, String> = node.attrs.iter().cloned().collect();
            let leaf = node.children.is_empty() && attrs.is_empty();
            let numeric = !node.text.is_empty()
                && node.text.split('.').count() <= 2
                && node
                    .text
                    .split('.')
                    .all(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()));
            if leaf
                && parent_path == "/ImageDesign/Header"
                && (node.tag == "ClStVersionInfo" || node.tag == "LastDownloaded" && numeric)
            {
                return None;
            }
            if leaf && path == "/ImageDesign/SubImage/Field/LoggedField" && node.text.is_empty() {
                return None;
            }
            if path == "/ImageDesign/SubImage"
                && single
                && attrs.get("ImageReference").is_some_and(|v| v == "1")
            {
                attrs.remove("ImageReference");
            }
            if path == "/ImageDesign/SubImage/SubHeader"
                && attrs.get("FormatName").is_some_and(|v| v == "Default")
                && attrs
                    .get("PrinterFormatName")
                    .is_some_and(|v| v == "Default")
            {
                attrs.remove("FormatName");
            }
            if leaf
                && path == "/ImageDesign/SubImage/SubHeader/XRes"
                && parent.and_then(|p| p.attr("PrinterFormatName")) == Some("Default")
                && node
                    .text
                    .strip_prefix("0.12")
                    .is_some_and(|s| s.bytes().all(|b| b == b'0'))
            {
                return None;
            }
            if path == "/ImageDesign/SubImage/Field/Data/Object"
                && attrs.get("Reference").is_some_and(|v| v.is_empty())
            {
                attrs.remove("Reference");
            }
            let preserve = attrs.get("xml:space").is_some_and(|v| v == "preserve")
                || !attrs.get("xml:space").is_some_and(|v| v == "default") && preserve;
            if !node.children.is_empty() && !node.text.trim().is_empty() {
                *mixed = true;
            }
            let text = if !preserve && !node.children.is_empty() && node.text.trim().is_empty() {
                ""
            } else {
                &node.text
            };
            let attributes: Vec<_> = attrs.into_iter().collect();
            let children: Vec<_> = node
                .children
                .iter()
                .filter_map(|c| visit(c, &path, Some(node), preserve, single, mixed))
                .collect();
            Some(json!([node.tag, attributes, text, children]))
        }
        let single = root.children.iter().filter(|c| c.tag == "SubImage").count() == 1;
        let mut mixed = false;
        let tree = visit(root, "", None, false, single, &mut mixed);
        if mixed {
            None
        } else {
            tree
        }
    }
    let a = canonical(&left);
    let b = canonical(&right);
    let matches = a.is_some() && b.is_some() && a == b;
    Ok(ReadbackComparison {
        matches,
        normalized: matches,
    })
}
#[derive(Debug, Serialize)]
pub struct Job {
    pub name: String,
    pub size: Option<u64>,
}
pub fn parse_job_listing(data: &[u8]) -> Result<Vec<Job>> {
    fn visit(
        node: &Node,
        depth: usize,
        jobs: &mut Vec<Job>,
        seen: &mut HashSet<String>,
    ) -> Result<()> {
        for child in &node.children {
            if child.tag == "Folder" {
                if depth == 0 && child.attr("Name") == Some("Jobs") {
                    visit(child, depth + 1, jobs, seen)?;
                }
            } else if child.tag == "File"
                && child
                    .attr("Name")
                    .unwrap_or("")
                    .to_lowercase()
                    .ends_with(".ciff")
            {
                let name = job_name(child.attr("Name").unwrap())?.to_owned();
                if !seen.insert(name.to_lowercase()) {
                    return Err("Duplicate filename in printer directory.".into());
                }
                let size = if let Some(s) = child
                    .attr("Size")
                    .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
                {
                    let n = s
                        .parse::<u64>()
                        .map_err(|_| "Invalid printer directory size.")?;
                    if n > 9007199254740991 {
                        return Err("Invalid printer directory size.".into());
                    }
                    Some(n)
                } else {
                    None
                };
                jobs.push(Job { name, size });
            }
        }
        Ok(())
    }
    let root = parse_xml(&decode_text(data)?, "Folder")?;
    let mut jobs = Vec::new();
    visit(&root, 0, &mut jobs, &mut HashSet::new())?;
    Ok(jobs)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn filenames_and_binary_content() {
        for version in [2, 4] {
            let data = [0xff, 0xfe, 0x41, 0, 0x42];
            let encoded = encode_file_transfer("Имя.ciff", &data, version, 1).unwrap();
            let result = decode_file_transfer(&encoded, Some(1), Some("Имя.ciff")).unwrap();
            assert_eq!(result.data, data);
        }
        assert!(wire_string("😀.ciff", false).is_err());
        for name in ["../x.ciff", "con.ciff", " x.ciff", "*.ciff"] {
            assert!(job_name(name).is_err());
        }
    }
    #[test]
    fn conservative_normalization() {
        let a=b"<ImageDesign><Header><ClStVersionInfo>a</ClStVersionInfo></Header><SubImage ImageReference='1'><SubHeader FormatName='Default' PrinterFormatName='Default'><XRes>0.120000</XRes></SubHeader><Field><LoggedField/><Data><Object Reference=''>x</Object></Data></Field></SubImage></ImageDesign>";
        let b=b"<ImageDesign><Header><ClStVersionInfo>b</ClStVersionInfo><LastDownloaded>5</LastDownloaded></Header><SubImage><SubHeader PrinterFormatName='Default'/><Field><Data><Object>x</Object></Data></Field></SubImage></ImageDesign>";
        assert!(compare_ciff_readback(a, b).unwrap().normalized);
        let changed = String::from_utf8(b.to_vec()).unwrap().replace(">x<", ">y<");
        assert!(
            !compare_ciff_readback(a, changed.as_bytes())
                .unwrap()
                .matches
        );
    }
}
