//! Native ClariSoft-compatible token and calculated-data algorithms.
pub mod calculated_data;
pub mod encryption;
pub mod tag_data;
pub mod version_info;

use calculated_data::{nullable_units, DateParts, ResolveOptions, Resolver};
use serde_json::{json, Value};

fn count(args: &Value, key: &str) -> Result<usize, String> {
    match args.get(key).filter(|v| !v.is_null()) {
        None => Ok(0),
        Some(value) => value
            .as_u64()
            .and_then(|v| usize::try_from(v).ok())
            .ok_or_else(|| format!("ClSt {key} must be a nonnegative integer.")),
    }
}

fn units_arg(args: &Value, key: &str) -> Result<Vec<u16>, String> {
    if let Some(value) = args.get(format!("{key}Units")) {
        let array = value
            .as_array()
            .ok_or_else(|| format!("{key}Units must be an array."))?;
        return array
            .iter()
            .map(|value| {
                value
                    .as_u64()
                    .and_then(|v| u16::try_from(v).ok())
                    .ok_or_else(|| format!("{key}Units must contain unsigned UTF-16 units."))
            })
            .collect();
    }
    Ok(nullable_units(args.get(key)).unwrap_or_default())
}

fn source_path(args: &Value, prefix: &str) -> Result<Option<Vec<u16>>, String> {
    let path = if prefix.is_empty() {
        "sourcePath".to_string()
    } else {
        format!("{prefix}SourcePath")
    };
    let name = if prefix.is_empty() {
        "sourceName".to_string()
    } else {
        format!("{prefix}SourceName")
    };
    if args.get(&path).is_some_and(|v| !v.is_null()) || args.get(format!("{path}Units")).is_some() {
        return Ok(Some(units_arg(args, &path)?));
    }
    if args.get(&name).is_some_and(|v| !v.is_null()) || args.get(format!("{name}Units")).is_some() {
        return Ok(Some(units_arg(args, &name)?));
    }
    Ok(None)
}

fn unit_value(units: &[u16]) -> Value {
    json!({"text": String::from_utf16(units).ok(), "units": units})
}

fn add_text_fields(mut value: Value) -> Value {
    for (units_key, text_key) in [
        ("tagDataUnits", "tagData"),
        ("fileMetadataUnits", "fileMetadata"),
    ] {
        let text = value
            .get(units_key)
            .and_then(Value::as_array)
            .and_then(|array| {
                let units: Vec<_> = array
                    .iter()
                    .filter_map(Value::as_u64)
                    .map(|v| v as u16)
                    .collect();
                String::from_utf16(&units).ok()
            });
        value[text_key] = json!(text);
    }
    value
}

fn selection(args: &Value, field_count: usize) -> Result<tag_data::Selection, String> {
    if let Some(value) = args.get("selection") {
        let selection: tag_data::Selection =
            serde_json::from_value(value.clone()).map_err(|e| e.to_string())?;
        tag_data::validate_mask(selection.mask, field_count)?;
        if selection.selected_field_indices != tag_data::selected_field_indices(selection.mask)
            || selection.mask_hex != format!("{:08X}", selection.mask)
            || selection.selected_field_index
                != selection
                    .selected_field_indices
                    .first()
                    .map(|&v| v as i32)
                    .unwrap_or(-1)
            || selection.selectable_count != field_count.min(32)
        {
            return Err("Inconsistent ClSt selection snapshot.".into());
        }
        return Ok(selection);
    }
    let mask = args
        .get("mask")
        .filter(|v| !v.is_null())
        .map(tag_data::parse_mask)
        .transpose()?;
    if let Some(draws) = args.get("draws").and_then(Value::as_array) {
        let mut cursor = 0;
        return tag_data::create_selection(field_count, mask, |_| {
            let value = draws
                .get(cursor)
                .and_then(Value::as_u64)
                .and_then(|v| usize::try_from(v).ok())
                .ok_or("ClSt nextMod returned an invalid index.")?;
            cursor += 1;
            Ok(value)
        });
    }
    let ticks: Vec<u32> = args
        .get("tickCounts")
        .and_then(Value::as_array)
        .map(|array| {
            array
                .iter()
                .map(|tick| {
                    tick.as_u64()
                        .and_then(|v| u32::try_from(v).ok())
                        .ok_or_else(|| {
                            "ClSt tick count must be an unsigned 32-bit integer.".to_string()
                        })
                })
                .collect()
        })
        .transpose()?
        .unwrap_or_default();
    tag_data::select_with_ticks(field_count, mask, &ticks)
}

fn entries(
    args: &Value,
    key: &str,
) -> Result<std::collections::HashMap<usize, Option<Vec<u16>>>, String> {
    let mut result = std::collections::HashMap::new();
    if let Some(entries) = args.get(key).and_then(Value::as_array) {
        for entry in entries {
            let index = entry
                .get(0)
                .and_then(Value::as_u64)
                .ok_or("CalculatedData entry needs a field index.")?
                as usize;
            result.insert(index, nullable_units(entry.get(1)));
        }
    }
    Ok(result)
}

fn resolve_options(args: &Value) -> Result<ResolveOptions, String> {
    let now = args
        .get("now")
        .filter(|v| !v.is_null())
        .map(|value| serde_json::from_value::<DateParts>(value.clone()))
        .transpose()
        .map_err(|e| e.to_string())?;
    if now.is_some_and(|date| {
        !(1..=12).contains(&date.month)
            || !(1..=31).contains(&date.day)
            || date.hour > 23
            || date.minute > 59
            || date.second > 59
    }) {
        return Err("ClSt calculated data requires valid local date components.".into());
    }
    let mut options = ResolveOptions {
        now,
        date_offsets: args
            .get("dateOffsets")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default(),
        strict_source: args.get("strictSource").and_then(Value::as_bool) == Some(true),
        request_dynamic: args.get("requestDynamic").and_then(Value::as_bool) == Some(true),
        prepared: entries(args, "preparedEntries")?,
        dynamic: entries(args, "dynamicEntries")?,
        stored_text: entries(args, "storedEntries")?
            .into_iter()
            .map(|(i, value)| (i, value.unwrap_or_default()))
            .collect(),
        ..Default::default()
    };
    if let Some(entries) = args.get("lookupEntries").and_then(Value::as_array) {
        let mut lookup = std::collections::HashMap::new();
        for entry in entries {
            let name = entry
                .get(0)
                .and_then(Value::as_str)
                .ok_or("Lookup entry name must be a string.")?;
            let index = entry
                .get(1)
                .and_then(Value::as_u64)
                .ok_or("Lookup entry index must be an integer.")? as usize;
            lookup.insert(name.to_string(), index);
        }
        options.lookup = Some(lookup);
    }
    if let Some(entries) = args.get("dynamicSegmentEntries").and_then(Value::as_array) {
        for entry in entries {
            let index = entry
                .get(0)
                .and_then(Value::as_u64)
                .ok_or("Dynamic segment entry needs a field index.")?
                as usize;
            let segment = entry
                .get(1)
                .and_then(Value::as_u64)
                .ok_or("Dynamic segment entry needs a segment index.")?
                as usize;
            options
                .dynamic_segments
                .insert((index, segment), nullable_units(entry.get(2)));
        }
    }
    if let Some(entries) = args.get("preparedSegmentEntries").and_then(Value::as_array) {
        for entry in entries {
            let index = entry
                .get(0)
                .and_then(Value::as_u64)
                .ok_or("Prepared segment entry needs a field index.")?
                as usize;
            let values = entry.get(1).and_then(Value::as_array).map(|values| {
                values
                    .iter()
                    .map(|v| calculated_data::to_units(v))
                    .collect()
            });
            options.prepared_segments.insert(index, values);
        }
    }
    Ok(options)
}

/// JSON boundary shared by the synchronous WASM host and the native process.
/// Text results always include UTF-16 units; `text` is null for a lone surrogate.
pub fn dispatch(method: &str, args: &Value) -> Result<Value, String> {
    match method {
        "cipher" => {
            let seed = args
                .get("seed")
                .and_then(Value::as_u64)
                .unwrap_or(encryption::CLST_SEED as u64) as u32;
            let mut cipher = encryption::Encryption::new(&units_arg(args, "key")?, seed)?;
            cipher.encrypt(&units_arg(args, "history")?);
            let value = match args
                .get("action")
                .and_then(Value::as_str)
                .unwrap_or("encrypt")
            {
                "decrypt" => unit_value(
                    &cipher.decrypt(
                        args.get("text")
                            .and_then(Value::as_str)
                            .ok_or("Encoded ClSt input must be a string.")?,
                    )?,
                ),
                "encrypt" => json!(cipher.encrypt(&units_arg(args, "text")?)),
                "word" => json!(cipher.encrypt_word(count(args, "word")? as u16)),
                _ => return Err("Unknown ClSt cipher action.".into()),
            };
            Ok(json!({"value":value,"currentState":cipher.state()}))
        }
        "encodeWord" => Ok(json!(encryption::Encryption::encode_word(
            count(args, "word")? as u16
        ))),
        "encrypt" => {
            if args.get("useKeyInputs").and_then(Value::as_bool) == Some(true) {
                return Err("The confirmed ClSt CEncryption path uses useKeyInputs=false.".into());
            }
            let seed = args
                .get("seed")
                .and_then(Value::as_u64)
                .unwrap_or(encryption::CLST_SEED as u64) as u32;
            let mut cipher = encryption::Encryption::new(&units_arg(args, "key")?, seed)?;
            Ok(json!(cipher.encrypt(&units_arg(args, "text")?)))
        }
        "decrypt" => {
            let text = args
                .get("text")
                .and_then(Value::as_str)
                .ok_or("ClSt encoded text must be a string.")?;
            let seed = args
                .get("seed")
                .and_then(Value::as_u64)
                .unwrap_or(encryption::CLST_SEED as u64) as u32;
            Ok(unit_value(
                &encryption::Encryption::new(&units_arg(args, "key")?, seed)?.decrypt(text)?,
            ))
        }
        "isEncodedText" => Ok(json!(args
            .get("text")
            .and_then(Value::as_str)
            .is_some_and(encryption::is_encoded_text))),
        "structureKey" => Ok(json!(version_info::structure_key(
            count(args, "dateOffsetCount")?,
            count(args, "subImageCount")?,
            count(args, "fieldCount")?
        ))),
        "randomIndex" => Ok(json!(tag_data::random_index_from_tick(
            count(args, "tick")? as u32,
            count(args, "bound")?
        )?)),
        "selection" => Ok(
            serde_json::to_value(selection(args, count(args, "fieldCount")?)?)
                .map_err(|e| e.to_string())?,
        ),
        "selectionRequest" => {
            let field_count = count(args, "fieldCount")?;
            let mask = args
                .get("mask")
                .filter(|v| !v.is_null())
                .map(tag_data::parse_mask)
                .transpose()?;
            let draws = args
                .get("draws")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let mut index = 0;
            let mut requested = None;
            let result = tag_data::create_selection(field_count, mask, |bound| {
                if index == draws.len() {
                    requested = Some(bound);
                    return Err("Missing draw".into());
                }
                let value = draws[index]
                    .as_u64()
                    .and_then(|v| usize::try_from(v).ok())
                    .ok_or("ClSt nextMod returned an invalid index.")?;
                index += 1;
                Ok(value)
            });
            if let Some(bound) = requested {
                Ok(json!({"bound":bound}))
            } else {
                Ok(json!({"selection":result?}))
            }
        }
        "buildTagData" => {
            let values: Vec<_> = args
                .get("fieldValues")
                .and_then(Value::as_array)
                .ok_or("Expected fieldValues.")?
                .iter()
                .map(|value| nullable_units(Some(value)))
                .collect();
            Ok(
                tag_data::build_tag_data(&values, tag_data::parse_mask(&args["mask"])?)
                    .map(|value| unit_value(&value))
                    .unwrap_or(Value::Null),
            )
        }
        "validateMask" => Ok(json!(tag_data::validate_mask(
            tag_data::parse_mask(&args["mask"])?,
            count(args, "fieldCount")?
        )?)),
        "selectedIndices" => Ok(json!(tag_data::selected_field_indices(
            tag_data::parse_mask(&args["mask"])?
        ))),
        "generate" => {
            let raw = args
                .get("fieldValues")
                .and_then(Value::as_array)
                .ok_or("ClSt generation requires fieldValues in CIFF collection order.")?;
            let values: Vec<_> = raw
                .iter()
                .map(|value| nullable_units(Some(value)))
                .collect();
            let source = source_path(args, "")?;
            let original_source = source_path(args, "original")?.or_else(|| source.clone());
            let include = args
                .get("includeFileMetadata")
                .and_then(Value::as_bool)
                .unwrap_or_else(|| {
                    version_info::recognize_file_metadata_mode(
                        args.get("originalClStVersionInfo")
                            .and_then(Value::as_str)
                            .unwrap_or(""),
                        original_source.as_deref(),
                    )
                });
            let info = version_info::generate(
                &values,
                count(args, "dateOffsetCount")?,
                count(args, "subImageCount")?,
                selection(args, values.len())?,
                include,
                source.as_deref(),
            )?;
            Ok(add_text_fields(
                serde_json::to_value(info).map_err(|e| e.to_string())?,
            ))
        }
        "decode" => {
            let source = source_path(args, "")?;
            let info = version_info::decode(
                args.get("value")
                    .and_then(Value::as_str)
                    .ok_or("ClStVersionInfo must be a string.")?,
                count(args, "dateOffsetCount")?,
                count(args, "subImageCount")?,
                args.get("fieldCount")
                    .filter(|v| !v.is_null())
                    .map(|_| count(args, "fieldCount"))
                    .transpose()?,
                source.as_deref(),
                args.get("requireFileNameMatch").and_then(Value::as_bool) == Some(true),
            )?;
            Ok(add_text_fields(
                serde_json::to_value(info).map_err(|e| e.to_string())?,
            ))
        }
        "normalizeFileMetadata" => Ok(unit_value(&version_info::normalize_file_metadata(
            &units_arg(args, "sourcePath")?,
        )?)),
        "fileMetadataMatchesSource" => Ok(json!(version_info::file_metadata_matches_source(
            &units_arg(args, "fileMetadata")?,
            source_path(args, "")?.as_deref()
        ))),
        "splitPath" => {
            let (name, extension) =
                version_info::split_windows_path(&units_arg(args, "sourcePath")?)?;
            Ok(json!({"name": unit_value(&name), "extension": unit_value(&extension)}))
        }
        "selectSource" => Ok(unit_value(&calculated_data::select_source(
            &units_arg(args, "value")?,
            &args["source"],
        ))),
        "padFixed" => Ok(unit_value(&calculated_data::pad_fixed(
            &units_arg(args, "value")?,
            &args["data"],
        )?)),
        "resolveFixed" => Ok(unit_value(&calculated_data::resolve_fixed(
            &args["data"],
            nullable_units(args.get("fallback")).as_deref(),
        )?)),
        "filterXml" => Ok(unit_value(&calculated_data::filter_for_xml(&units_arg(
            args, "value",
        )?))),
        "canResolveDynamic" => Ok(json!(calculated_data::can_resolve_dynamic(&args["field"]))),
        "resolveDynamic" => {
            let options = resolve_options(args)?;
            let now = options
                .now
                .ok_or("Dynamic calculated data requires local date components.")?;
            Ok(
                calculated_data::resolve_dynamic(&args["field"], now, &options.date_offsets)
                    .map(|v| unit_value(&v))
                    .unwrap_or(Value::Null),
            )
        }
        "prepareCalculatedData"
        | "resolveCalculatedData"
        | "resolveSegments"
        | "resolveTagData" => {
            let fields = args
                .get("fields")
                .and_then(Value::as_array)
                .ok_or("CalculatedData requires an array of fields.")?;
            let mut resolver = Resolver::new(fields, resolve_options(args)?);
            let result = (|| -> Result<Value, String> {
                if method == "resolveCalculatedData" || method == "resolveTagData" {
                    let index = count(args, "index")?;
                    if method == "resolveTagData" {
                        let field = fields.get(index).ok_or("Field index is out of bounds.")?;
                        if ![
                            "FixedText",
                            "TimeText",
                            "DateText",
                            "OffsetDateText",
                            "CounterText",
                            "Barcode",
                        ]
                        .contains(&field["fldType"].as_str().unwrap_or(""))
                            && !resolver.options_has_prepared(index)
                            && field.get("calculatedData").is_none()
                            && field.get("CalculatedData").is_none()
                        {
                            return Ok(nullable_units(field.get("calcData"))
                                .map(|v| unit_value(&v))
                                .unwrap_or(Value::Null));
                        }
                    }
                    return Ok(resolver
                        .resolve(index)?
                        .map(|value| unit_value(&value))
                        .unwrap_or(Value::Null));
                }
                if method == "resolveSegments" {
                    return Ok(resolver
                        .resolve_segments(count(args, "index")?)?
                        .map(|values| Value::Array(values.iter().map(|v| unit_value(v)).collect()))
                        .unwrap_or(Value::Null));
                }
                let prepare_count = if args.get("prepareCount").is_some() {
                    count(args, "prepareCount")?
                } else {
                    fields.len()
                };
                let values = resolver.prepare_count(prepare_count)?;
                let cache_values: Vec<_> = resolver
                    .cache_order
                    .iter()
                    .map(|index| {
                        json!([
                            index,
                            resolver.values[index].as_ref().map(|v| unit_value(v))
                        ])
                    })
                    .collect();
                let mut segments: Vec<_> = resolver.segment_values.into_iter().collect();
                segments.sort_by_key(|(index, _)| *index);
                Ok(
                    json!({"values": values.iter().map(|value| value.as_ref().map(|v| unit_value(v))).collect::<Vec<_>>(),
                    "cacheValues": cache_values,
                    "segmentValues": segments.into_iter().map(|(index, values)| json!([index, values.map(|values| values.iter().map(|v| unit_value(v)).collect::<Vec<_>>())])).collect::<Vec<_>>() }),
                )
            })();
            match result {
                Err(error) if error.starts_with("__GLYPH_DYNAMIC_FIELD:") => Ok(
                    json!({"request":{"kind":"field","index":error.split(':').nth(1).unwrap().parse::<usize>().unwrap()}}),
                ),
                Err(error) if error.starts_with("__GLYPH_DYNAMIC_SEGMENT:") => {
                    let parts: Vec<_> = error.split(':').collect();
                    Ok(
                        json!({"request":{"kind":"segment","index":parts[1].parse::<usize>().unwrap(),"segment":parts[2].parse::<usize>().unwrap()}}),
                    )
                }
                other => other,
            }
        }
        _ => Err(format!("Unknown ClSt operation: {method}")),
    }
}
