//! Private newline-delimited JSON transport. No network listener is exposed.
use serde_json::{json, Value};
use std::io::{self, BufRead, Read, Write};

const MAX_REQUEST: usize = 64 * 1024 * 1024;
#[cfg(windows)]
mod fonts;
mod library;
mod versions;

fn main() {
    let mut libraries = std::collections::HashMap::<String, library::Library>::new();
    let argv: Vec<String> = std::env::args().collect();
    let versions = argv
        .iter()
        .position(|arg| arg == "--versions-directory")
        .and_then(|index| argv.get(index + 1))
        .map(|directory| versions::Store::new(directory.into()));
    let stdin = io::stdin();
    let mut input = stdin.lock();
    let mut output = io::BufWriter::new(io::stdout().lock());
    loop {
        let mut bytes = Vec::new();
        // Bounded read prevents an unbounded allocation before validation.
        let read = input
            .by_ref()
            .take((MAX_REQUEST + 1) as u64)
            .read_until(b'\n', &mut bytes);
        match read {
            Ok(0) => break,
            Ok(_) if bytes.len() > MAX_REQUEST => {
                eprintln!("Glyph Rust request exceeds size limit");
                std::process::exit(2);
            }
            Err(_) => break,
            _ => {}
        }
        let request = serde_json::from_slice::<Value>(&bytes);
        let response = match request {
            Ok(request) => {
                let id = request.get("id").cloned().unwrap_or(Value::Null);
                let result = request
                    .get("method")
                    .and_then(Value::as_str)
                    .ok_or_else(|| "Missing method".to_string())
                    .and_then(|method| {
                        let args = request.get("args").unwrap_or(&Value::Null);
                        #[cfg(windows)]
                        if let Some(action) = method.strip_prefix("fonts.") {
                            return fonts::dispatch(action, args);
                        }
                        if let Some(action) = method.strip_prefix("library.") {
                            let session = args["session"]
                                .as_str()
                                .filter(|s| !s.is_empty() && s.len() <= 100)
                                .ok_or("Invalid library session")?;
                            if action == "release" {
                                libraries.remove(session);
                                return Ok(Value::Null);
                            }
                            if !libraries.contains_key(session) && libraries.len() >= 64 {
                                return Err("Too many library sessions".into());
                            }
                            libraries
                                .entry(session.to_string())
                                .or_insert_with(library::Library::new)
                                .dispatch(action, args.get("request").unwrap_or(&Value::Null))
                        } else if let Some(action) = method.strip_prefix("versions.") {
                            versions
                                .as_ref()
                                .ok_or_else(|| "Version store is not configured".to_string())?
                                .dispatch(action, args)
                        } else {
                            glyph_core::dispatch(method, args)
                        }
                    });
                match result {
                    Ok(value) => json!({ "id": id, "ok": true, "result": value }),
                    Err(error) => json!({ "id": id, "ok": false, "error": error }),
                }
            }
            Err(error) => {
                json!({ "id": null, "ok": false, "error": format!("Invalid JSON: {error}") })
            }
        };
        if serde_json::to_writer(&mut output, &response).is_err()
            || output.write_all(b"\n").is_err()
            || output.flush().is_err()
        {
            break;
        }
    }
}
