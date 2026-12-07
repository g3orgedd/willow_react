//! WebMonitor policy. Electron remains the HTTP transport so Chromium's proxy,
//! authentication, cancellation and redirect behavior stays unchanged.
use super::Result;
use serde_json::{json, Value};
use std::net::IpAddr;

fn literal_ip(host: &str) -> bool {
    // Node net.isIP also accepts an IPv6 zone made of ASCII letters, digits,
    // dots and hyphens. Preserve its original URL spelling, including the zone.
    if let Some((address, zone)) = host.split_once('%') {
        !zone.is_empty()
            && zone.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
            && address.parse::<std::net::Ipv6Addr>().is_ok()
    } else {
        host.parse::<IpAddr>().is_ok()
    }
}

pub fn dispatch(action: &str, args: &Value) -> Result<Value> {
    match action {
        "prepare" => {
            let host = args["host"].as_str().filter(|s| literal_ip(s))
                .ok_or("Enter a valid printer IP address and port (1–65535).")?;
            let authority = if host.contains(':') { format!("[{host}]") } else { host.to_string() };
            Ok(json!({ "url": format!("http://{authority}/"), "method": "GET", "redirect": "error", "cache": "no-store", "timeoutMs": 5000 }))
        }
        "response" => {
            // Response.ok is provided by Chromium, including its opaque/network
            // response semantics; do not reinterpret it using the HTTP code.
            if args["ok"] != true {
                return Err(format!("HTTP {}", args["status"]));
            }
            let options = args["frameOptions"].as_str().unwrap_or("").trim_matches(crate::js_whitespace);
            if options.eq_ignore_ascii_case("DENY") || options.eq_ignore_ascii_case("SAMEORIGIN") {
                return Err("The printer does not allow embedding. Open its web interface in a browser.".into());
            }
            Ok(json!(true))
        }
        _ => Err(format!("Unknown web monitor method: {action}")),
    }
}
