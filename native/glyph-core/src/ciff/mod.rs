//! CIFF primitives ported from the existing Glyph engine.
//!
//! XML is edited through source ranges: unmodelled ClariSoft extensions, attribute
//! spelling, CDATA and additional SubImages are retained. This module deliberately
//! does not claim to implement the complete editor save pipeline: callers must
//! resolve calculated data and regenerate ClSt after changing the document.
pub mod counter;
pub mod datamatrix;
pub mod dm_geometry;
pub mod field_patch;
pub mod geometry;
pub mod lossless;
pub mod parser;
pub mod writer;
pub mod xml;

pub use geometry::*;
pub use xml::{CiffDocument, CiffMetadata, ElementSelector, Patch, XmlDocument};

pub fn dispatch(method: &str, args: &serde_json::Value) -> Result<serde_json::Value, String> {
    use serde_json::{json, Value};
    let string = |key: &str| {
        args.get(key)
            .and_then(Value::as_str)
            .ok_or_else(|| format!("Missing string argument: {key}"))
    };
    let serialize = |value: Result<Value, serde_json::Error>| value.map_err(|e| e.to_string());
    if let Some(writer_method) = method.trim_start_matches("ciff.").strip_prefix("writer.") {
        return writer::dispatch(writer_method, args);
    }
    if let Some(parser_method) = method.trim_start_matches("ciff.").strip_prefix("parser.") {
        return parser::dispatch(parser_method, args);
    }
    if let Some(counter_method) = method.trim_start_matches("ciff.").strip_prefix("counter.") {
        return counter::dispatch(counter_method, args);
    }
    if let Some(patch_method) = method
        .trim_start_matches("ciff.")
        .strip_prefix("fieldPatch.")
    {
        return field_patch::dispatch(patch_method, args);
    }
    if let Some(dm_method) = method
        .trim_start_matches("ciff.")
        .strip_prefix("dmGeometry.")
    {
        return dm_geometry::dispatch(dm_method, args);
    }
    match method.trim_start_matches("ciff.") {
        "capabilities" => serialize(serde_json::to_value(known_printer_capabilities(string(
            "model",
        )?))),
        "imageBounds" => {
            let fields: Vec<BoundsField> =
                serde_json::from_value(args.get("fields").cloned().ok_or("Missing fields")?)
                    .map_err(|e| e.to_string())?;
            serialize(serde_json::to_value(calculate_image_bounds(&fields)))
        }
        "dataMatrixBcH" => Ok(json!(calculate_datamatrix_bch(
            string("symbol")?,
            string("moduleSize")?
        ))),
        "dataMatrixTokens" => {
            let tokens = if let Some(units) = args.get("units") {
                let units: Vec<u16> =
                    serde_json::from_value(units.clone()).map_err(|e| e.to_string())?;
                datamatrix::tokenize_utf16(&units)
            } else {
                datamatrix::tokenize(string("value")?)
            };
            serialize(serde_json::to_value(tokens))
        }
        "dataMatrixAscii" | "dataMatrixPreview" => {
            let tokens: Vec<datamatrix::Token> = if let Some(tokens) = args.get("tokens") {
                serde_json::from_value(tokens.clone()).map_err(|e| e.to_string())?
            } else {
                datamatrix::tokenize(string("value")?)
            };
            if method.ends_with("Ascii") {
                serialize(serde_json::to_value(datamatrix::encode_ascii(&tokens)))
            } else {
                serialize(serde_json::to_value(datamatrix::preview(
                    args.get("symbol").and_then(Value::as_str).unwrap_or("Auto"),
                    &tokens,
                )))
            }
        }
        "inspect" => serialize(serde_json::to_value(
            CiffDocument::parse(string("xml")?)?.metadata()?,
        )),
        "patch" => {
            let document = CiffDocument::parse(string("xml")?)?;
            let patches: Vec<Patch> =
                serde_json::from_value(args.get("patches").cloned().ok_or("Missing patches")?)
                    .map_err(|e| e.to_string())?;
            let next = document.patch(&patches)?;
            Ok(json!({"xml":next.xml.source,"metadata":next.metadata()?}))
        }
        "decode" => {
            let bytes: Vec<u8> =
                serde_json::from_value(args.get("bytes").cloned().ok_or("Missing bytes")?)
                    .map_err(|e| e.to_string())?;
            Ok(json!(xml::decode_ciff_bytes(&bytes)))
        }
        "encodeUtf16" => Ok(json!(xml::encode_utf16le_bom(string("text")?))),
        _ => Err(format!("Unsupported CIFF operation: {method}")),
    }
}
