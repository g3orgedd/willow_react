//! Save-time CalculatedData. This deliberately preserves stored values for
//! native calendars, external sources and field types not resolved by Glyph.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

pub fn to_units(value: &Value) -> Vec<u16> {
    if let Some(array) = value.get("units").and_then(Value::as_array) {
        return array
            .iter()
            .filter_map(Value::as_u64)
            .map(|v| v as u16)
            .collect();
    }
    match value {
        Value::String(value) => value.encode_utf16().collect(),
        Value::Null => "null".encode_utf16().collect(),
        Value::Bool(value) => value.to_string().encode_utf16().collect(),
        Value::Number(value) => value.to_string().encode_utf16().collect(),
        Value::Array(values) => {
            let mut result = Vec::new();
            for (index, item) in values.iter().enumerate() {
                if index != 0 {
                    result.push(b',' as u16);
                }
                if !item.is_null() {
                    result.extend(to_units(item));
                }
            }
            result
        }
        Value::Object(_) => "[object Object]".encode_utf16().collect(),
    }
}

pub fn nullable_units(value: Option<&Value>) -> Option<Vec<u16>> {
    value.filter(|value| !value.is_null()).map(to_units)
}

fn string(value: Option<&Value>) -> String {
    value
        .filter(|value| !value.is_null())
        .map(|v| String::from_utf16_lossy(&to_units(v)))
        .unwrap_or_default()
}

fn units(value: Option<&Value>) -> Vec<u16> {
    nullable_units(value).unwrap_or_default()
}
fn nul_terminated(value: Vec<u16>) -> Vec<u16> {
    value.into_iter().take_while(|&v| v != 0).collect()
}
fn attr<'a>(object: &'a Value, key: &str, alternate: &str) -> Option<&'a Value> {
    object
        .get(key)
        .filter(|v| !v.is_null())
        .or_else(|| object.get(alternate).filter(|v| !v.is_null()))
}

fn number(value: Option<&Value>) -> f64 {
    match value {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(value)) => {
            if *value {
                1.0
            } else {
                0.0
            }
        }
        Some(Value::Number(value)) => value.as_f64().unwrap_or(f64::NAN),
        Some(value) => {
            let source = string(Some(value));
            let source = source.trim();
            if source.is_empty() {
                0.0
            } else if source.starts_with("0x") || source.starts_with("0X") {
                u64::from_str_radix(&source[2..], 16)
                    .map(|v| v as f64)
                    .unwrap_or(f64::NAN)
            } else {
                source.parse::<f64>().unwrap_or(f64::NAN)
            }
        }
    }
}

fn nonnegative_integer(value: Option<&Value>) -> usize {
    let value = number(value);
    if value.is_nan() || value <= 0.0 {
        0
    } else {
        value.trunc() as usize
    }
}

fn truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) | Some(Value::Bool(false)) => false,
        Some(Value::Number(v)) => v.as_f64().is_some_and(|v| v != 0.0 && !v.is_nan()),
        Some(Value::String(v)) => !v.is_empty(),
        _ => true,
    }
}

fn is_right(value: Option<&Value>) -> bool {
    string(value) == "Right" || (number(value).is_finite() && number(value) != 0.0)
}

pub fn select_source(value: &[u16], source: &Value) -> Vec<u16> {
    let start = nonnegative_integer(attr(source, "startChar", "startCharacter"));
    if start >= value.len() {
        return Vec::new();
    }
    let requested = nonnegative_integer(attr(source, "noOfChars", "numberOfCharacters"));
    let count = (if requested == 0 {
        value.len()
    } else {
        requested
    })
    .min(value.len() - start);
    let offset = if is_right(attr(source, "selectMode", "selectionMode")) {
        value.len() - start - count
    } else {
        start
    };
    value[offset..offset + count].to_vec()
}

pub fn pad_fixed(value: &[u16], data: &Value) -> Result<Vec<u16>, String> {
    if data.get("fixedLen").and_then(Value::as_bool) != Some(true)
        || data
            .get("staticAttr")
            .map(|v| string(Some(v)))
            .unwrap_or("1".into())
            != "0"
    {
        return Ok(value.to_vec());
    }
    let length = nonnegative_integer(data.get("maxChars"));
    if length <= value.len() {
        return Ok(value.to_vec());
    }
    // Avoid an unbounded allocation on invalid imported data (the JS runtime
    // also refuses strings exceeding its implementation string limit).
    if length > 16 * 1024 * 1024 {
        return Err("CIFF fixed-length padding exceeds 16 Mi UTF-16 units.".into());
    }
    let pad = match attr(data, "padChar", "fixedLenPadChar") {
        None => b' ' as u16,
        Some(Value::Number(v)) => (v.as_f64().unwrap_or(0.0) as i64 & 0xffff) as u16,
        Some(v) => to_units(v).first().copied().unwrap_or(0),
    };
    let copied = nul_terminated(value.to_vec());
    let mut result = Vec::with_capacity(length);
    let pad_count = length - value.len();
    if is_right(attr(data, "padMode", "fixedLenPadMode")) {
        result.resize(pad_count, pad);
        result.extend(copied);
    } else {
        result.extend(copied);
        result.resize(result.len() + pad_count, pad);
    }
    Ok(nul_terminated(result))
}

pub fn resolve_fixed(data: &Value, fallback: Option<&[u16]>) -> Result<Vec<u16>, String> {
    let variable = data.get("hasVarText").and_then(Value::as_bool) == Some(true)
        || string(data.get("textEntryMode")) == "user";
    let nonstatic = data
        .get("staticAttr")
        .map(|v| string(Some(v)))
        .unwrap_or("1".into())
        == "0";
    let value = if variable && nonstatic && data.get("userEnterData").is_some_and(|v| !v.is_null())
    {
        units(data.get("userEnterData"))
    } else {
        nullable_units(data.get("defaultValue"))
            .unwrap_or_else(|| fallback.unwrap_or_default().to_vec())
    };
    pad_fixed(&nul_terminated(value), data)
}

pub fn stored_calculated_data(field: &Value) -> Option<Vec<u16>> {
    nullable_units(field.get("calcData"))
        .or_else(|| nullable_units(field.pointer("/data/defaultValue")))
        .map(nul_terminated)
}

pub(crate) fn stored_text(field: &Value) -> Vec<u16> {
    let data = &field["data"];
    let user = string(field.get("fldType")) == "FixedText"
        && match data.get("textEntryMode").and_then(Value::as_str) {
            Some("user") => true,
            Some("fixed") => false,
            _ => match data.get("hasVarText").and_then(Value::as_bool) {
                Some(value) => value,
                _ => {
                    data.get("staticAttr").and_then(Value::as_str) == Some("0")
                        && (!units(data.get("userEnterData")).is_empty()
                            || !units(data.get("mask")).is_empty())
                }
            },
        };
    let alternatives = if user {
        [
            data.get("userEnterData"),
            data.get("defaultValue"),
            field.get("calcData"),
        ]
    } else {
        [
            field.get("calcData"),
            data.get("defaultValue"),
            data.get("userEnterData"),
        ]
    };
    alternatives
        .into_iter()
        .find(|v| truthy(*v))
        .map(units)
        .unwrap_or_default()
}

fn dynamic_type(field: &Value) -> Option<u8> {
    match string(field.get("fldType")).as_str() {
        "TimeText" => Some(1),
        "DateText" => Some(2),
        "OffsetDateText" => Some(3),
        _ => None,
    }
}

fn format_tokens(kind: u8) -> &'static [&'static str] {
    if kind == 1 {
        &["HH", "hh", "h", "mm", "m", "ss", "s"]
    } else {
        &["yyyy", "yy", "MMM", "MM", "dd"]
    }
}

pub fn can_resolve_dynamic(field: &Value) -> bool {
    let Some(kind) = dynamic_type(field) else {
        return false;
    };
    let data = &field["data"];
    if number(data.get("dataType")) != kind as f64 || !string(data.get("calendar")).is_empty() {
        return false;
    }
    let locale = string(data.get("locale")).to_lowercase();
    if !["", "en", "ru", "en-us", "ru-ru"].contains(&locale.as_str()) {
        return false;
    }
    let format = string(data.get("defaultValue")).replace('\'', "");
    let mut offset = 0;
    let mut found = false;
    while offset < format.len() {
        if let Some(token) = format_tokens(kind)
            .iter()
            .find(|&&token| format[offset..].starts_with(token))
        {
            found = true;
            offset += token.len();
        } else {
            let character = format[offset..].chars().next().unwrap();
            if character.is_ascii_alphabetic() || character as u32 >= 128 {
                return false;
            }
            offset += character.len_utf8();
        }
    }
    found
}

/// Local calendar components sampled by the host once, before preparing a save.
/// Supplying components avoids silently changing the user's timezone in WASM.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct DateParts {
    pub year: i32,
    pub month: u32,
    pub day: u32,
    #[serde(default)]
    pub hour: u32,
    #[serde(default)]
    pub minute: u32,
    #[serde(default)]
    pub second: u32,
}

fn days_from_civil(year: i32, month: u32, day: u32) -> i64 {
    let year = year as i64 - i64::from(month <= 2);
    let era = year.div_euclid(400);
    let yoe = year - era * 400;
    let month = month as i64;
    let doy = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5 + day as i64 - 1;
    era * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719468
}

fn civil_from_days(days: i64) -> (i32, u32, u32) {
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = mp + if mp < 10 { 3 } else { -9 };
    (
        (year + i64::from(month <= 2)) as i32,
        month as u32,
        day as u32,
    )
}

pub(crate) fn apply_offset(mut date: DateParts, delta: &Value) -> DateParts {
    // JS Date applies years, then months, then days, normalizing each step.
    for key in ["y", "m", "d"] {
        let change = number(delta.get(key));
        let change = if change.is_finite() {
            change.trunc() as i64
        } else {
            0
        };
        if change == 0 {
            continue;
        }
        let days = match key {
            "y" => {
                days_from_civil((date.year as i64 + change) as i32, date.month, 1) + date.day as i64
                    - 1
            }
            "m" => {
                let month = date.year as i64 * 12 + date.month as i64 - 1 + change;
                days_from_civil(
                    month.div_euclid(12) as i32,
                    (month.rem_euclid(12) + 1) as u32,
                    1,
                ) + date.day as i64
                    - 1
            }
            _ => days_from_civil(date.year, date.month, date.day) + change,
        };
        (date.year, date.month, date.day) = civil_from_days(days);
    }
    date
}

pub fn resolve_dynamic(field: &Value, now: DateParts, offsets: &[Value]) -> Option<Vec<u16>> {
    let kind = dynamic_type(field)?;
    let data = &field["data"];
    let mut date = now;
    if kind == 3 {
        if let Some(offset) = offsets
            .iter()
            .find(|offset| offset.get("name") == data.get("offsetRef"))
        {
            date = apply_offset(date, &offset["default"]);
        }
    }
    let default_format = if kind == 1 { "HH:mm" } else { "dd.MM.yy" };
    let format = string(data.get("defaultValue")).replace('\'', "");
    let format = if format.is_empty() {
        default_format
    } else {
        &format
    };
    let months_en = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ];
    let months_ru = [
        "янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек",
    ];
    let months = if string(data.get("dateLocale")) == "ru" {
        &months_ru
    } else {
        &months_en
    };
    let mut result = String::new();
    let mut index = 0;
    while index < format.len() {
        if let Some(&token) = format_tokens(kind)
            .iter()
            .find(|&&token| format[index..].starts_with(token))
        {
            let value = match token {
                "HH" => format!("{:02}", date.hour),
                "hh" => format!(
                    "{:02}",
                    if date.hour % 12 == 0 {
                        12
                    } else {
                        date.hour % 12
                    }
                ),
                "h" => format!(
                    "{}",
                    if date.hour % 12 == 0 {
                        12
                    } else {
                        date.hour % 12
                    }
                ),
                "mm" => format!("{:02}", date.minute),
                "m" => date.minute.to_string(),
                "ss" => format!("{:02}", date.second),
                "s" => date.second.to_string(),
                "yyyy" => date.year.to_string(),
                "yy" => {
                    let year = date.year.to_string();
                    year[year.len().saturating_sub(2)..].into()
                }
                "MMM" => months
                    .get(date.month.wrapping_sub(1) as usize)
                    .unwrap_or(&"")
                    .to_string(),
                "MM" => format!("{:02}", date.month),
                "dd" => format!("{:02}", date.day),
                _ => token.into(),
            };
            result.push_str(&value);
            index += token.len();
        } else {
            let character = format[index..].chars().next().unwrap();
            result.push(character);
            index += character.len_utf8();
        }
    }
    Some(result.encode_utf16().collect())
}

#[derive(Default, Clone)]
pub struct ResolveOptions {
    pub now: Option<DateParts>,
    pub date_offsets: Vec<Value>,
    pub strict_source: bool,
    /// Explicit prepared values take precedence, including an explicit null.
    pub prepared: HashMap<usize, Option<Vec<u16>>>,
    /// A host custom dynamic resolver can supply its one-time results here.
    pub dynamic: HashMap<usize, Option<Vec<u16>>>,
    pub dynamic_segments: HashMap<(usize, usize), Option<Vec<u16>>>,
    pub request_dynamic: bool,
    pub prepared_segments: HashMap<usize, Option<Vec<Vec<u16>>>>,
    /// Legacy helpers may be injected by the host. Ordinary production uses
    /// the Rust implementation of getStoredTextFieldValue.
    pub stored_text: HashMap<usize, Vec<u16>>,
    /// Last duplicate name wins for editor Map lookup; explicit host lookup
    /// can instead provide indices into the entire fields array.
    pub lookup: Option<HashMap<String, usize>>,
}

pub struct Resolver<'a> {
    fields: &'a [Value],
    options: ResolveOptions,
    lookup: HashMap<String, usize>,
    visiting: HashSet<usize>,
    pub values: HashMap<usize, Option<Vec<u16>>>,
    pub cache_order: Vec<usize>,
    pub segment_values: HashMap<usize, Option<Vec<Vec<u16>>>>,
}

impl<'a> Resolver<'a> {
    pub fn options_has_prepared(&self, index: usize) -> bool {
        self.options.prepared.contains_key(&index)
    }

    pub fn new(fields: &'a [Value], options: ResolveOptions) -> Self {
        let lookup = options.lookup.clone().unwrap_or_else(|| {
            fields
                .iter()
                .enumerate()
                .map(|(i, field)| (string(field.get("name")), i))
                .collect()
        });
        let segment_values = options.prepared_segments.clone();
        Self {
            fields,
            options,
            lookup,
            visiting: HashSet::new(),
            values: HashMap::new(),
            cache_order: Vec::new(),
            segment_values,
        }
    }

    pub fn resolve(&mut self, index: usize) -> Result<Option<Vec<u16>>, String> {
        let field = self
            .fields
            .get(index)
            .ok_or("CalculatedData field index is out of bounds.")?;
        if let Some(value) = self.options.prepared.get(&index) {
            return Ok(value.clone());
        }
        for key in ["calculatedData", "CalculatedData"] {
            if let Some(value) = field.get(key) {
                return Ok(nullable_units(Some(value)));
            }
        }
        let kind = string(field.get("fldType"));
        if ![
            "FixedText",
            "TimeText",
            "DateText",
            "OffsetDateText",
            "CounterText",
            "Barcode",
        ]
        .contains(&kind.as_str())
        {
            return Ok(nullable_units(field.get("calcData")).map(nul_terminated));
        }
        if let Some(value) = self.values.get(&index) {
            return Ok(value.clone());
        }
        if !self.visiting.insert(index) {
            return Ok(stored_calculated_data(field));
        }
        let value = self.resolve_inner(index);
        self.visiting.remove(&index);
        let value = value?.map(nul_terminated);
        self.remember(index, value.clone());
        Ok(value)
    }

    fn dynamic_value(&self, field: &Value) -> Option<Vec<u16>> {
        self.options
            .now
            .and_then(|now| resolve_dynamic(field, now, &self.options.date_offsets))
    }

    fn resolve_inner(&mut self, index: usize) -> Result<Option<Vec<u16>>, String> {
        let field = &self.fields[index];
        let data = &field["data"];
        let kind = string(field.get("fldType"));
        let data_type = data
            .get("dataType")
            .filter(|v| !v.is_null())
            .map(|v| number(Some(v)));
        if kind == "Barcode"
            && (truthy(field.pointer("/barcode/dataMatrix")) || data["code128Segments"].is_array())
        {
            return Ok(self
                .resolve_segments(index)?
                .map(|values| values.concat())
                .or_else(|| stored_calculated_data(field)));
        }
        if data_type.is_some_and(|kind| ![0.0, 1.0, 2.0, 3.0, 4.0, 5.0].contains(&kind))
            || truthy(data.get("srcData"))
            || truthy(data.get("encryption"))
            || truthy(data.get("hasMultipleDataObjects"))
        {
            return Ok(stored_calculated_data(field));
        }
        if data_type == Some(5.0) && truthy(data.get("srcField")) {
            let source = &data["srcField"];
            let name = if source.is_object() {
                string(attr(source, "name", "srcFieldName"))
            } else {
                string(Some(source))
            };
            let source_value = match self.lookup.get(&name).copied() {
                Some(source_index) => self.resolve(source_index)?,
                None => None,
            };
            return Ok(match source_value {
                Some(value) => Some(select_source(
                    &value,
                    if source.is_object() { source } else { data },
                )),
                None => stored_calculated_data(field),
            });
        }
        if ["TimeText", "DateText", "OffsetDateText"].contains(&kind.as_str()) {
            if can_resolve_dynamic(field) {
                if let Some(value) = self.options.dynamic.get(&index) {
                    return Ok(value.clone());
                }
                if self.options.request_dynamic {
                    return Err(format!("__GLYPH_DYNAMIC_FIELD:{index}"));
                }
                if self.options.now.is_some() {
                    return Ok(self.dynamic_value(field));
                }
            }
            return Ok(stored_calculated_data(field));
        }
        if kind == "FixedText" && (data_type.is_none() || data_type == Some(0.0)) {
            let fallback = self
                .options
                .stored_text
                .get(&index)
                .cloned()
                .unwrap_or_else(|| stored_text(field));
            return Ok(Some(
                if data
                    .get("staticAttr")
                    .map(|v| string(Some(v)))
                    .unwrap_or("1".into())
                    == "0"
                {
                    resolve_fixed(data, Some(&fallback))?
                } else {
                    fallback
                },
            ));
        }
        Ok(stored_calculated_data(field))
    }

    pub fn resolve_segments(&mut self, index: usize) -> Result<Option<Vec<Vec<u16>>>, String> {
        if let Some(values) = self.segment_values.get(&index) {
            return Ok(values.clone());
        }
        let Some(segments) = self
            .fields
            .get(index)
            .and_then(|field| {
                field.pointer("/barcode/dataMatrix/segments")
                    .or_else(|| field.pointer("/data/code128Segments"))
            })
            .and_then(Value::as_array)
        else {
            return Ok(None);
        };
        let mut ordered: Vec<_> = segments.iter().enumerate().collect();
        ordered.sort_by(|(a_order, a), (b_order, b)| {
            let a_index = number(a.get("index"));
            let b_index = number(b.get("index"));
            let a_index = if a_index.is_finite() {
                a_index
            } else {
                *a_order as f64
            };
            let b_index = if b_index.is_finite() {
                b_index
            } else {
                *b_order as f64
            };
            a_index.total_cmp(&b_index).then(a_order.cmp(b_order))
        });
        let mut values = Vec::new();
        for (source_order, segment) in ordered {
            let source = &segment["srcField"];
            let name = if source.is_object() {
                string(attr(source, "name", "srcFieldName"))
            } else {
                string(Some(source))
            };
            if !name.is_empty() {
                let value = match self.lookup.get(&name).copied() {
                    Some(i) => self.resolve(i)?,
                    None => None,
                };
                match value {
                    Some(value) => values.push(select_source(
                        &value,
                        if source.is_object() { source } else { segment },
                    )),
                    None if self.options.strict_source => return Ok(None),
                    None => values.push(nul_terminated(units(segment.get("defaultValue")))),
                }
                continue;
            }
            let data_type = segment
                .get("dataType")
                .filter(|v| !v.is_null())
                .map(|v| number(Some(v)))
                .unwrap_or(0.0);
            if [1.0, 2.0, 3.0].contains(&data_type) {
                let dynamic_field = serde_json::json!({ "fldType": match data_type as u8 { 1 => "TimeText", 2 => "DateText", _ => "OffsetDateText" }, "data": segment });
                let value = if can_resolve_dynamic(&dynamic_field) {
                    match self.options.dynamic_segments.get(&(index, source_order)) {
                        Some(value) => value.clone(),
                        None if self.options.request_dynamic => {
                            return Err(format!("__GLYPH_DYNAMIC_SEGMENT:{index}:{source_order}"))
                        }
                        None if self.options.now.is_some() => self.dynamic_value(&dynamic_field),
                        None => nullable_units(segment.get("currentDataValue")),
                    }
                } else {
                    nullable_units(segment.get("currentDataValue"))
                };
                let Some(value) = value else {
                    self.segment_values.insert(index, None);
                    return Ok(None);
                };
                values.push(nul_terminated(value));
            } else if data_type == 0.0 {
                values.push(resolve_fixed(segment, None)?);
            } else {
                values.push(nul_terminated(
                    nullable_units(segment.get("currentDataValue"))
                        .unwrap_or_else(|| units(segment.get("defaultValue"))),
                ));
            }
        }
        self.segment_values.insert(index, Some(values.clone()));
        Ok(Some(values))
    }

    pub fn prepare(&mut self) -> Result<Vec<Option<Vec<u16>>>, String> {
        self.prepare_count(self.fields.len())
    }

    pub fn prepare_count(&mut self, count: usize) -> Result<Vec<Option<Vec<u16>>>, String> {
        if count > self.fields.len() {
            return Err("CalculatedData prepareCount exceeds the supplied fields.".into());
        }
        let mut result = Vec::with_capacity(count);
        for index in 0..count {
            let value = self.resolve(index)?;
            self.remember(index, value.clone());
            result.push(value);
        }
        Ok(result)
    }

    fn remember(&mut self, index: usize, value: Option<Vec<u16>>) {
        if !self.values.contains_key(&index) {
            self.cache_order.push(index);
        }
        self.values.insert(index, value);
    }
}

pub fn filter_for_xml(value: &[u16]) -> Vec<u16> {
    value
        .iter()
        .copied()
        .filter(|&c| !matches!(c, 0..=8 | 11..=12 | 14..=31))
        .collect()
}
