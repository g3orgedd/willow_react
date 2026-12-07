use glyph_core::ciff::{self, CiffDocument};
use serde_json::{json, Value};
use std::{fs, path::Path};

#[test]
fn datamatrix_and_bounds_match_the_existing_javascript_engine() {
    let fixture: Value = serde_json::from_str(include_str!("fixtures/ciff-oracles.json")).unwrap();
    for case in fixture["preview"].as_array().unwrap() {
        let tokens = ciff::dispatch("dataMatrixTokens", case).unwrap();
        assert_eq!(tokens, case["tokens"], "token case {case}");
        assert_eq!(
            ciff::dispatch("dataMatrixAscii", case).unwrap(),
            case["ascii"]
        );
        assert_eq!(
            ciff::dispatch("dataMatrixPreview", case).unwrap(),
            case["result"],
            "preview {} / {}",
            case["value"],
            case["symbol"]
        );
    }
    for case in fixture["bounds"].as_array().unwrap() {
        let actual = ciff::dispatch("imageBounds", case).unwrap();
        for axis in ["width", "height"] {
            assert_eq!(
                actual[axis].as_f64(),
                case["result"][axis].as_f64(),
                "bounds {case}"
            );
        }
    }
    for case in fixture["bch"].as_array().unwrap() {
        assert_eq!(
            ciff::dispatch("dataMatrixBcH", case).unwrap().as_f64(),
            case["result"].as_f64(),
            "BcH {case}"
        );
    }
    for case in fixture["writer"].as_array().unwrap() {
        assert_eq!(
            ciff::dispatch(
                &format!("writer.{}", case["operation"].as_str().unwrap()),
                case
            )
            .unwrap(),
            case["result"],
            "writer {case}"
        );
    }
}

fn visit(path: &Path, output: &mut Vec<std::path::PathBuf>) {
    for entry in fs::read_dir(path).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            visit(&path, output);
        } else if path
            .extension()
            .is_some_and(|s| s.eq_ignore_ascii_case("ciff"))
        {
            output.push(path);
        }
    }
}

#[test]
fn existing_clarisoft_and_legacy_templates_round_trip_without_byte_changes() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures");
    let mut paths = Vec::new();
    for directory in ["ciff", "clarisoft", "conservative", "party"] {
        visit(&root.join(directory), &mut paths);
    }
    assert!(paths.len() >= 10, "Legacy fixture corpus must be available");
    for path in &paths {
        let bytes = fs::read(path).unwrap();
        let document =
            CiffDocument::from_bytes(&bytes).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
        assert_eq!(document.preserved_bytes(), bytes, "{}", path.display());
        assert_eq!(document.patch(&[]).unwrap().preserved_bytes(), bytes);
        let metadata = document.metadata().unwrap();
        let output = document.utf16_save_envelope().unwrap();
        let reloaded = CiffDocument::from_bytes(&output).unwrap();
        assert_eq!(metadata, reloaded.metadata().unwrap());
        // An unknown extension remains untouched; no serializer schema can drop it.
        assert_eq!(
            ciff::dispatch("inspect", &json!({"xml":document.xml.source})).unwrap(),
            serde_json::to_value(metadata).unwrap()
        );
    }
    eprintln!(
        "{} existing CIFF files preserved byte-for-byte",
        paths.len()
    );
}
