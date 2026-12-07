use glyph_core::printer;
use serde_json::Value;
use std::{path::Path, process::Command};

#[test]
fn javascript_oracle_and_original_com_vectors() {
    let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/printer-oracle.cjs");
    let output = Command::new("node")
        .arg(script)
        .output()
        .expect("Node is required for the existing application compatibility oracle");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let cases: Vec<Value> = serde_json::from_slice(&output.stdout).unwrap();
    for (i, case) in cases.iter().enumerate() {
        let method = case["method"].as_str().unwrap();
        let actual = printer::dispatch(method, &case["args"]);
        if case["rejects"] == true {
            assert!(
                actual.is_err(),
                "Case {i} {method} unexpectedly accepted: {actual:?}"
            );
        } else {
            assert_eq!(
                actual.unwrap_or_else(|e| panic!("Case {i} {method}: {e}")),
                case["expected"],
                "Case {i} {method}"
            );
        }
    }
    eprintln!(
        "{} printer parity cases, including 8 original COM packet captures",
        cases.len()
    );
}
