use glyph_core::clst::{self, encryption, tag_data, version_info};
use serde_json::{json, Value};

fn vectors() -> Value {
    serde_json::from_str(include_str!("fixtures/clst-vectors.json")).unwrap()
}
fn words(value: &Value) -> Vec<u16> {
    value
        .as_array()
        .unwrap()
        .iter()
        .map(|value| value.as_u64().unwrap() as u16)
        .collect()
}

#[test]
fn all_204_independently_executed_dll_encryption_vectors() {
    let fixtures = vectors();
    let cases = fixtures["encryption"].as_array().unwrap();
    assert_eq!(cases.len(), 204);
    for (i, case) in cases.iter().enumerate() {
        let input = words(&case["input"]);
        let key = words(&case["key"]);
        let encoded = encryption::encrypt(&input, &key).unwrap();
        assert_eq!(
            encoded,
            case["expected"].as_str().unwrap(),
            "DLL vector {i}"
        );
        assert_eq!(
            encryption::decrypt(&encoded, &key).unwrap(),
            input,
            "DLL reverse {i}"
        );
    }
}

#[test]
fn native_compositions_optional_filename_and_splitpath() {
    let fixtures = vectors();
    for category in ["compositions", "optional"] {
        for (i, case) in fixtures[category].as_array().unwrap().iter().enumerate() {
            let generated = clst::dispatch("generate", &case["args"]).unwrap();
            assert_eq!(
                generated["clStVersionInfo"], case["expected"],
                "{category} {i}"
            );
            let decoded =
                clst::dispatch("decode", &json!({"value": generated["clStVersionInfo"]})).unwrap();
            assert_eq!(decoded["mask"], generated["mask"]);
            assert_eq!(decoded["tagDataUnits"], generated["tagDataUnits"]);
            if category == "optional" {
                assert_eq!(decoded["fileMetadataUnits"], case["fileMetadataUnits"]);
            }
        }
    }
    for case in fixtures["paths"].as_array().unwrap() {
        assert_eq!(
            version_info::normalize_file_metadata(&words(&case["input"])).unwrap(),
            words(&case["expected"])
        );
    }
}

#[test]
fn selection_reseeding_and_unsigned_mask_match_javascript() {
    let fixtures = vectors();
    for case in fixtures["selections"].as_array().unwrap() {
        assert_eq!(
            clst::dispatch("selection", &case["args"]).unwrap(),
            case["expected"]
        );
    }
    let mut draws = [2, 31, 0, 31].into_iter();
    let mut bounds = Vec::new();
    let result = tag_data::create_selection(33, None, |bound| {
        bounds.push(bound);
        Ok(draws.next().unwrap())
    })
    .unwrap();
    assert_eq!(bounds, [3, 32, 32, 32]);
    assert_eq!(result.mask, 0x8000_0001);
    assert_eq!(result.selected_field_indices, [0, 31]);
}

#[test]
fn calculated_data_matches_native_references_and_js_differential_snapshots() {
    let fixtures = vectors();
    for case in fixtures["calculatedData"].as_array().unwrap() {
        let result = clst::dispatch("prepareCalculatedData", &case["args"]).unwrap();
        let values: Vec<_> = result["values"]
            .as_array()
            .unwrap()
            .iter()
            .map(|value| value.get("units").cloned().unwrap_or(Value::Null))
            .collect();
        assert_eq!(json!(values), case["values"], "{}", case["name"]);
        let segments: Vec<_> = result["segmentValues"]
            .as_array()
            .unwrap()
            .iter()
            .map(|entry| {
                json!([
                    entry[0],
                    entry[1].as_array().map(|values| values
                        .iter()
                        .map(|value| value["units"].clone())
                        .collect::<Vec<_>>())
                ])
            })
            .collect();
        assert_eq!(
            json!(segments),
            case["segmentValues"],
            "{} segment snapshot",
            case["name"]
        );
    }
}

#[test]
fn source_selection_and_padding_preserve_utf16_semantics() {
    let fixtures = vectors();
    for (i, case) in fixtures["primitives"]
        .as_array()
        .unwrap()
        .iter()
        .enumerate()
    {
        let result = clst::dispatch(case["method"].as_str().unwrap(), &case["args"]).unwrap();
        assert_eq!(
            result["units"], case["expected"],
            "primitive {i}: {}",
            case["args"]
        );
    }
}

#[test]
fn dynamic_formatter_matches_current_editor_with_local_components_and_date_offsets() {
    let fixtures = vectors();
    for case in fixtures["dynamic"].as_array().unwrap() {
        assert_eq!(
            clst::dispatch("canResolveDynamic", &case["args"]).unwrap(),
            case["eligible"]
        );
        assert_eq!(
            clst::dispatch("resolveDynamic", &case["args"]).unwrap()["units"],
            case["expected"],
            "{}",
            case["args"]
        );
    }
}

#[test]
fn rejected_tokens_and_mask_bounds_do_not_silently_fall_back() {
    for token in ["", "LOADED_VALUE", &"0".repeat(72), &"_".repeat(72)] {
        assert!(clst::dispatch("decode", &json!({"value":token})).is_err());
    }
    for (count, mask) in [(0, 1), (2, 0), (2, 4), (8, 15)] {
        assert!(tag_data::validate_mask(mask, count).is_err());
    }
    assert!(encryption::Encryption::new(&[0, 65], encryption::CLST_SEED).is_err());
    assert!(encryption::decrypt("00_", &[65]).is_err());
    assert!(tag_data::select_with_ticks(3, None, &[0]).is_err());
    assert!(clst::dispatch(
        "generate",
        &json!({"fieldValues":["a"], "mask":1,"includeFileMetadata":true})
    )
    .is_err());
}

#[test]
fn selected_payload_keeps_controls_and_lone_surrogates_before_xml_filtering() {
    let prefix = vec![49u16; 19];
    let emoji = vec![0xd83d, 0xde00, 90];
    let values = [Some(prefix), Some(emoji)];
    let selection = tag_data::select_with_ticks(2, Some(3), &[]).unwrap();
    let generated = version_info::generate(&values, 0, 1, selection, false, None).unwrap();
    assert_eq!(generated.tag_data_units.len(), 20);
    assert_eq!(generated.tag_data_units[19], 0xd83d);
    let decoded = version_info::decode(
        generated.cl_st_version_info.as_ref().unwrap(),
        0,
        1,
        Some(2),
        None,
        false,
    )
    .unwrap();
    assert_eq!(decoded.tag_data_units, generated.tag_data_units);
    assert_eq!(
        clst::calculated_data::filter_for_xml(&[0, 1, 9, 10, 11, 13, 29, 127]),
        [9, 10, 13, 127]
    );
}
