use super::{files as f, protocol as p, xml as x, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
pub fn bytes(value: &Value) -> Result<Vec<u8>> {
    if let Some(text) = value.as_str() {
        return STANDARD
            .decode(text)
            .map_err(|_| "Invalid base64 byte buffer.".into());
    }
    if let Some(values) = value.as_array() {
        return values
            .iter()
            .map(|v| {
                v.as_u64()
                    .filter(|n| *n <= 255)
                    .map(|n| n as u8)
                    .ok_or_else(|| "Expected a byte buffer.".into())
            })
            .collect();
    }
    if value["type"] == "Buffer" {
        return bytes(&value["data"]);
    }
    Err("Expected a byte buffer.".into())
}
fn text<'a>(args: &'a Value, key: &str) -> Result<&'a str> {
    args[key]
        .as_str()
        .ok_or_else(|| format!("Expected string {key}."))
}
fn uint(args: &Value, key: &str, default: u64, max: u64) -> Result<u64> {
    match args.get(key) {
        None => Ok(default),
        Some(v) => v
            .as_u64()
            .filter(|n| *n <= max)
            .ok_or_else(|| format!("Invalid {key}")),
    }
}
fn u16arg(args: &Value, key: &str, default: u16) -> Result<u16> {
    Ok(uint(args, key, default as u64, u16::MAX as u64)? as u16)
}
fn serialize<T: serde::Serialize>(value: T) -> Result<Value> {
    serde_json::to_value(value).map_err(|e| e.to_string())
}
pub fn dispatch(method: &str, args: &Value) -> Result<Value> {
    let method = method.strip_prefix("printer.").unwrap_or(method);
    if let Some(action) = method.strip_prefix("config.") {
        return super::config::dispatch(action, args);
    }
    if let Some(action) = method.strip_prefix("monitor.") {
        return super::monitor::dispatch(action, args);
    }
    let version = u16arg(args, "protocolVersion", 2)?;
    match method {
        "crc16" => Ok(json!(p::crc16(&bytes(&args["data"])?))),
        "encodeFrame" => {
            let payload = args
                .get("payload")
                .map(bytes)
                .transpose()?
                .unwrap_or_default();
            let credits = args
                .get("credits")
                .map(|_| uint(args, "credits", 0, u32::MAX as u64).map(|v| v as u32))
                .transpose()?;
            serialize(p::encode_frame(
                &payload,
                u16arg(args, "sequence", 0)?,
                u16arg(args, "packet", 0)?,
                uint(args, "flags", 0x13, 127)? as u8,
                credits,
            )?)
        }
        "decodeFrames" => {
            let mut decoder =
                p::FrameDecoder::new(uint(args, "maxFrameBytes", 65535, 65535)? as usize)?;
            let frames = decoder.push(&bytes(&args["data"])?)?;
            decoder.finish()?;
            serialize(frames)
        }
        "encodeAck" => {
            let frame: p::Frame =
                serde_json::from_value(args["frame"].clone()).map_err(|e| e.to_string())?;
            serialize(p::encode_ack(&frame, version, args["negative"] == true)?)
        }
        "encodeMessage" => serialize(p::encode_message(
            u16arg(args, "type", 0)?,
            &args.get("body").map(bytes).transpose()?.unwrap_or_default(),
        )?),
        "decodeMessage" => {
            let data = bytes(&args["data"])?;
            let (kind, body) = p::decode_message(&data)?;
            Ok(json!({"type":kind,"body":body}))
        }
        "encodeInformationRequest" => {
            let tags = if let Some(v) = args.get("tags") {
                serde_json::from_value(v.clone()).map_err(|_| "Invalid information tags")?
            } else {
                vec![1u16, 7]
            };
            serialize(p::encode_information_request(&tags)?)
        }
        "decodeInformationResponse" => {
            serialize(p::decode_information_response(&bytes(&args["data"])?)?)
        }
        "encodeXmlMessage" => serialize(p::encode_xml_message(
            text(args, "xml")?,
            args["unicode"] == true,
            args["response"] == true,
        )?),
        "decodeXmlMessage" => Ok(json!(p::decode_xml_message(
            &bytes(&args["data"])?,
            args["legacyEncoding"].as_str().unwrap_or("windows-1251")
        )?)),
        "assembleMessages" => {
            let frames: Vec<p::Frame> =
                serde_json::from_value(args["frames"].clone()).map_err(|e| e.to_string())?;
            let mut assembler = p::MessageAssembler::new(
                uint(args, "maxMessageBytes", 16 * 1024 * 1024, usize::MAX as u64)? as usize,
                uint(args, "maxPendingMessages", 8, 65535)? as usize,
            );
            let mut messages = Vec::new();
            for frame in frames {
                if let Some(m) = assembler.push(&frame)? {
                    messages.push(m);
                }
            }
            assembler.finish()?;
            serialize(messages)
        }
        "jobName" => Ok(json!(f::job_name(text(args, "name")?)?)),
        "wireString" => serialize(f::wire_string(
            text(args, "value")?,
            args["unicode"] == true,
        )?),
        "readString" => {
            let data = bytes(&args["data"])?;
            let (value, end) = f::read_string(
                &data,
                uint(args, "offset", 0, usize::MAX as u64)? as usize,
                args["unicode"] == true,
            )?;
            Ok(json!({"value":value,"end":end}))
        }
        "encodeFileRequest" => serialize(f::encode_file_request(
            u16arg(args, "fileType", 1)?,
            args["name"].as_str().unwrap_or(""),
            uint(args, "flags", 0, u32::MAX as u64)? as u32,
            args["directory"].as_str(),
            version,
        )?),
        "encodeDeleteJob" => serialize(f::encode_delete_job(text(args, "name")?, version)?),
        "encodeFileTransfer" => serialize(f::encode_file_transfer(
            text(args, "name")?,
            &bytes(&args["data"])?,
            version,
            u16arg(args, "fileType", 1)?,
        )?),
        "decodeFileTransfer" => serialize(f::decode_file_transfer(
            &bytes(&args["data"])?,
            args.get("fileType")
                .map(|_| u16arg(args, "fileType", 1))
                .transpose()?,
            args["name"].as_str(),
        )?),
        "decodeText" => Ok(json!(f::decode_text(&bytes(&args["data"])?)?)),
        "validateCiff" => Ok(json!(f::validate_ciff(&bytes(&args["data"])?)?)),
        "compareCiffReadback" => serialize(f::compare_ciff_readback(
            &bytes(&args["expected"])?,
            &bytes(&args["actual"])?,
        )?),
        "parseJobListing" => serialize(f::parse_job_listing(&bytes(&args["data"])?)?),
        "parseXml" => serialize(x::parse_xml(text(args, "xml")?, text(args, "rootTag")?)?),
        "parseParameters" => serialize(x::parse_parameters(text(args, "xml")?)?),
        "escapeXml" => Ok(json!(x::escape_xml(text(args, "value")?)?)),
        "validateChanges" | "buildUpdateXml" => {
            let configuration = x::parse_parameters(text(args, "xml")?)?;
            let changes: Vec<x::Change> = serde_json::from_value(args["changes"].clone())
                .map_err(|_| "Invalid parameter change.")?;
            if method == "validateChanges" {
                serialize(x::validate_changes(&changes, &configuration)?)
            } else {
                Ok(json!(x::build_update_xml(&changes, &configuration)?))
            }
        }
        "listJobs" | "downloadJob" | "uploadJob" | "deleteJob" | "readConfiguration"
        | "applyChanges" | "checkWebMonitor" => super::client::dispatch(method, args),
        _ => Err(format!("Unknown printer method: {method}")),
    }
}
