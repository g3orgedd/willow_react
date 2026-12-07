use super::{
    encryption::{decrypt_key, encrypt_key},
    tag_data::{selected_field_indices, validate_mask, Selection},
};
use serde::{Deserialize, Serialize};

const TAG_DATA_KEY: &str = "TagData";
const VERSION_INFO_KEY: &str = "TpyRcNeyeK";

pub fn structure_key(
    date_offset_count: usize,
    sub_image_count: usize,
    field_count: usize,
) -> String {
    format!(
        "{:02}{:02}{:02}",
        date_offset_count.min(99),
        sub_image_count.min(99),
        field_count.min(99)
    )
}

pub fn split_windows_path(value: &[u16]) -> Result<(Vec<u16>, Vec<u16>), String> {
    let mut source = value.split(|&c| c == 0).next().unwrap_or(&[]);
    if source.get(1) == Some(&(b':' as u16)) {
        source = &source[2..];
    }
    let leaf = source
        .rsplit(|&c| c == b'/' as u16 || c == b'\\' as u16)
        .next()
        .unwrap_or(&[]);
    let (name, extension) = match leaf.iter().rposition(|&c| c == b'.' as u16) {
        Some(dot) => (&leaf[..dot], &leaf[dot..]),
        None => (leaf, &[][..]),
    };
    if name.len() > 255 || extension.len() > 255 {
        return Err("ClSt filename or extension exceeds the native 255 UTF-16 unit buffer.".into());
    }
    Ok((name.to_vec(), extension.to_vec()))
}

pub fn normalize_file_metadata(source: &[u16]) -> Result<Vec<u16>, String> {
    let (mut name, mut extension) = split_windows_path(source)?;
    if extension == ".new".encode_utf16().collect::<Vec<_>>() {
        (name, extension) = split_windows_path(&name)?;
    }
    name.truncate(100);
    name.extend(extension);
    Ok(name)
}

fn ascii_lower(value: &[u16]) -> Vec<u16> {
    value
        .iter()
        .map(|&c| if (65..=90).contains(&c) { c + 32 } else { c })
        .collect()
}

pub fn file_metadata_matches_source(metadata: &[u16], source: Option<&[u16]>) -> bool {
    let Some(source) = source.filter(|value| !value.is_empty()) else {
        return false;
    };
    let (Ok((mut current_name, current_ext)), Ok((mut encoded_name, encoded_ext))) =
        (split_windows_path(source), split_windows_path(metadata))
    else {
        return false;
    };
    current_name.truncate(100);
    encoded_name.truncate(100);
    ascii_lower(&current_ext) == ".ciff".encode_utf16().collect::<Vec<_>>()
        && ascii_lower(&current_ext) == ascii_lower(&encoded_ext)
        && ascii_lower(&current_name) == ascii_lower(&encoded_name)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DecodedVersionInfo {
    pub mask: u32,
    pub mask_hex: String,
    pub selected_field_indices: Vec<usize>,
    pub tag_data_units: Vec<u16>,
    pub core: String,
    pub intermediate: String,
    pub include_file_metadata: bool,
    pub file_metadata_units: Option<Vec<u16>>,
    pub file_block_length: usize,
    pub file_name_matches_source: bool,
}

fn decode_core(
    core: &str,
    key: &str,
    field_count: Option<usize>,
) -> Result<DecodedVersionInfo, String> {
    if !(24..=84).contains(&core.len()) || !core.is_ascii() {
        return Err("ClSt core has an invalid length.".into());
    }
    let mask_hex = String::from_utf16(&decrypt_key(&core[..24], key)?)
        .map_err(|_| "Invalid ClSt mask UTF-16.")?;
    if mask_hex.len() != 8
        || !mask_hex
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'A'..=b'F').contains(&b))
    {
        return Err("ClSt mask is not eight uppercase hexadecimal digits.".into());
    }
    let mask = u32::from_str_radix(&mask_hex, 16).map_err(|error| error.to_string())?;
    let selected_field_indices = selected_field_indices(mask);
    if selected_field_indices.len() > 3 {
        return Err("ClSt mask contains more than three selected fields.".into());
    }
    if let Some(count) = field_count {
        validate_mask(mask, count)?;
    }
    let tag_data_units = decrypt_key(&core[24..], TAG_DATA_KEY)?;
    if tag_data_units.len() > 20 || (mask == 0 && !tag_data_units.is_empty()) {
        return Err("ClSt selected payload does not match its selection mask.".into());
    }
    Ok(DecodedVersionInfo {
        mask,
        mask_hex,
        selected_field_indices,
        tag_data_units,
        core: core.into(),
        intermediate: String::new(),
        include_file_metadata: false,
        file_metadata_units: None,
        file_block_length: 0,
        file_name_matches_source: false,
    })
}

pub fn decode(
    value: &str,
    date_offset_count: usize,
    sub_image_count: usize,
    field_count: Option<usize>,
    source_path: Option<&[u16]>,
    require_file_name_match: bool,
) -> Result<DecodedVersionInfo, String> {
    if value.len() < 72 || value.len() % 9 != 0 {
        return Err("ClStVersionInfo must contain complete nested encoded UTF-16 triples.".into());
    }
    let key = structure_key(date_offset_count, sub_image_count, field_count.unwrap_or(0));
    let intermediate = String::from_utf16(&decrypt_key(value, VERSION_INFO_KEY)?)
        .map_err(|_| "Invalid ClSt intermediate UTF-16.")?;
    if !intermediate.is_ascii() {
        return Err("Invalid ClSt intermediate encoding.".into());
    }
    if intermediate.len() >= 48 {
        // A normal mask can also resemble a filename-block length. Failure of
        // this candidate must fall through to the ordinary core decoder.
        let optional = (|| -> Result<DecodedVersionInfo, String> {
            let length_hex = String::from_utf16(&decrypt_key(&intermediate[..24], &key)?)
                .map_err(|_| "Invalid ClSt file length UTF-16.")?;
            if length_hex.len() != 8
                || !length_hex
                    .bytes()
                    .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
            {
                return Err("Invalid ClSt file length.".into());
            }
            let length =
                usize::from_str_radix(&length_hex, 16).map_err(|error| error.to_string())?;
            if length <= 5 || length.saturating_add(24) >= intermediate.len() {
                return Err("Invalid ClSt file block bounds.".into());
            }
            let metadata = decrypt_key(&intermediate[24..24 + length], TAG_DATA_KEY)?;
            let mut decoded = decode_core(&intermediate[24 + length..], &key, field_count)?;
            decoded.file_name_matches_source = file_metadata_matches_source(&metadata, source_path);
            decoded.include_file_metadata = true;
            decoded.file_block_length = length;
            decoded.file_metadata_units = Some(metadata);
            Ok(decoded)
        })();
        if let Ok(mut decoded) = optional {
            if require_file_name_match && !decoded.file_name_matches_source {
                return Err("ClSt filename metadata does not match this .ciff source.".into());
            }
            decoded.intermediate = intermediate;
            return Ok(decoded);
        }
    }
    let mut decoded = decode_core(&intermediate, &key, field_count)?;
    decoded.intermediate = intermediate;
    Ok(decoded)
}

pub fn recognize_file_metadata_mode(value: &str, source_path: Option<&[u16]>) -> bool {
    decode(value, 0, 0, None, source_path, true)
        .map(|decoded| decoded.include_file_metadata)
        .unwrap_or(false)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionInfo {
    pub date_offset_count: usize,
    pub sub_image_count: usize,
    pub field_count: usize,
    pub structure_key: String,
    pub selected_field_index: i32,
    pub selected_field_indices: Vec<usize>,
    pub attempts: Option<usize>,
    pub mask: u32,
    pub mask_hex: String,
    pub tag_data_units: Vec<u16>,
    pub fragment_a: String,
    pub fragment_b: String,
    pub intermediate: String,
    pub normal_intermediate: String,
    pub include_file_metadata: bool,
    pub file_metadata_units: Option<Vec<u16>>,
    pub metadata_fragment: String,
    pub metadata_length_fragment: String,
    pub unresolved_selected_field_indices: Vec<usize>,
    pub cl_st_version_info: Option<String>,
}

pub fn generate(
    values: &[Option<Vec<u16>>],
    date_offset_count: usize,
    sub_image_count: usize,
    selection: Selection,
    include_file_metadata: bool,
    source_path: Option<&[u16]>,
) -> Result<VersionInfo, String> {
    validate_mask(selection.mask, values.len())?;
    let key = structure_key(date_offset_count, sub_image_count, values.len());
    let mut result = VersionInfo {
        date_offset_count,
        sub_image_count,
        field_count: values.len(),
        structure_key: key.clone(),
        selected_field_index: selection.selected_field_index,
        selected_field_indices: selection.selected_field_indices,
        attempts: selection.attempts,
        mask: selection.mask,
        mask_hex: selection.mask_hex,
        tag_data_units: Vec::new(),
        fragment_a: String::new(),
        fragment_b: String::new(),
        intermediate: String::new(),
        normal_intermediate: String::new(),
        include_file_metadata,
        file_metadata_units: None,
        metadata_fragment: String::new(),
        metadata_length_fragment: String::new(),
        unresolved_selected_field_indices: Vec::new(),
        cl_st_version_info: None,
    };
    for &index in &result.selected_field_indices {
        match values.get(index).and_then(Option::as_ref) {
            Some(value) => result.tag_data_units.extend(value),
            None => result.unresolved_selected_field_indices.push(index),
        }
    }
    if !result.unresolved_selected_field_indices.is_empty() {
        result.tag_data_units.clear();
        return Ok(result);
    }
    result.tag_data_units.truncate(20);
    result.fragment_a = encrypt_key(&result.mask_hex.encode_utf16().collect::<Vec<_>>(), &key)?;
    if !result.tag_data_units.is_empty() {
        result.fragment_b = encrypt_key(&result.tag_data_units, TAG_DATA_KEY)?;
    }
    result.normal_intermediate = format!("{}{}", result.fragment_a, result.fragment_b);
    result.intermediate = result.normal_intermediate.clone();
    if include_file_metadata {
        let metadata = normalize_file_metadata(
            source_path.ok_or("ClSt filename metadata requires sourcePath or sourceName.")?,
        )?;
        result.metadata_fragment = encrypt_key(&metadata, TAG_DATA_KEY)?;
        let length = format!("{:08x}", result.metadata_fragment.len());
        result.metadata_length_fragment =
            encrypt_key(&length.encode_utf16().collect::<Vec<_>>(), &key)?;
        result.intermediate = format!(
            "{}{}{}",
            result.metadata_length_fragment, result.metadata_fragment, result.normal_intermediate
        );
        result.file_metadata_units = Some(metadata);
    }
    result.cl_st_version_info = Some(encrypt_key(
        &result.intermediate.encode_utf16().collect::<Vec<_>>(),
        VERSION_INFO_KEY,
    )?);
    Ok(result)
}
