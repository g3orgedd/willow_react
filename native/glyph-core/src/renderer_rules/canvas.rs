//! Canvas/layout policies. Browser measurements and Konva objects remain opaque.
use super::*;

fn nz(v: &Value) -> f64 {
    let v = n(v);
    if v.is_nan() || v == 0.0 {
        0.0
    } else {
        v
    }
}
fn rect(x: f64, y: f64, w: f64, h: f64) -> Value {
    json!({"x":numeric(x),"y":numeric(y),"w":numeric(w),"h":numeric(h)})
}
fn rotation(v: &Value) -> f64 {
    let v = n(v);
    if !v.is_finite() {
        return 0.0;
    }
    let normalized = ((v % 360.0) + 360.0) % 360.0;
    (round(normalized / 90.0) % 4.0) * 90.0
}
fn overlap(a: &Value, b: &Value, gap: f64) -> bool {
    n(&a["x"]) < n(&b["x"]) + n(&b["w"]) + gap
        && n(&a["x"]) + n(&a["w"]) + gap > n(&b["x"])
        && n(&a["y"]) < n(&b["y"]) + n(&b["h"]) + gap
        && n(&a["y"]) + n(&a["h"]) + gap > n(&b["y"])
}
fn candidates(a: &Value) -> Value {
    let region = &a["region"];
    let m = &a["metrics"];
    if n(&m["w"]) > n(&region["w"]) || n(&m["h"]) > n(&region["h"]) {
        return json!({"xs":[],"ys":[]});
    }
    let gap = n(&a["gap"]);
    let axis = |key: &str, size: &str, offset: &str| {
        let mut values = vec![n(&region[key]) + maximum(0.0, n(&m[offset]))];
        for bounds in list(&a["occupied"]) {
            values.push(round(n(&bounds[key]) + n(&bounds[size]) + gap));
            values.push(round(n(&bounds[key]) - n(&m[size]) - gap));
        }
        values.retain(|v| {
            *v >= n(&region[key]) && *v + n(&m[size]) <= n(&region[key]) + n(&region[size])
        });
        // JavaScript Set canonicalizes either signed zero to positive zero.
        for value in &mut values {
            if *value == 0.0 {
                *value = 0.0;
            }
        }
        values.sort_by(f64::total_cmp);
        values.dedup_by(|a, b| *a == *b);
        values
    };
    let xs = axis("x", "w", "offsetX");
    let ys = axis("y", "h", "offsetY");
    // Keep the search lazy across the host's fresh-font measurement callback.
    // Materializing the Cartesian product would allocate O(field_count²) memory.
    json!({"xs":xs,"ys":ys})
}
fn regions(a: &Value) -> Value {
    let hardware = &a["hardware"];
    let right = minimum(
        n(&hardware["w"]),
        maximum(0.0, nz(&a["width"])) + maximum(0.0, nz(&a["gap"])),
    );
    let below = minimum(
        n(&hardware["h"]),
        maximum(0.0, nz(&a["height"])) + maximum(0.0, nz(&a["gap"])),
    );
    let mut choices = Vec::new();
    if right < n(&hardware["w"]) {
        let mut r = rect(right, 0.0, n(&hardware["w"]) - right, n(&hardware["h"]));
        r["id"] = json!("right");
        choices.push(r);
    }
    if below < n(&hardware["h"]) {
        let mut r = rect(0.0, below, n(&hardware["w"]), n(&hardware["h"]) - below);
        r["id"] = json!("below");
        choices.push(r);
    }
    let mut r = hardware.clone();
    r["id"] = json!("hardware");
    choices.push(r);
    let mut out = Vec::<Value>::new();
    for region in choices {
        if n(&region["w"]) > 0.0
            && n(&region["h"]) > 0.0
            && !out.iter().any(|r| {
                ["x", "y", "w", "h"]
                    .iter()
                    .all(|k| n(&r[k]) == n(&region[k]))
            })
        {
            out.push(region);
        }
    }
    json!(out)
}
fn union(a: &Value) -> Value {
    let boxes: Vec<_> = list(&a["boxes"])
        .iter()
        .filter(|b| {
            ["x", "y"]
                .iter()
                .all(|k| is_number(&b[k]) && n(&b[k]).is_finite())
                && n(&b["width"]) >= 0.0
                && n(&b["height"]) >= 0.0
        })
        .collect();
    if boxes.is_empty() {
        return Value::Null;
    }
    let x = boxes
        .iter()
        .fold(f64::INFINITY, |a, b| minimum(a, n(&b["x"])));
    let y = boxes
        .iter()
        .fold(f64::INFINITY, |a, b| minimum(a, n(&b["y"])));
    let right = boxes.iter().fold(f64::NEG_INFINITY, |a, b| {
        maximum(a, n(&add(&b["x"], &b["width"])))
    });
    let bottom = boxes.iter().fold(f64::NEG_INFINITY, |a, b| {
        maximum(a, n(&add(&b["y"], &b["height"])))
    });
    json!({"x":numeric(x),"y":numeric(y),"width":numeric(right-x),"height":numeric(bottom-y)})
}
fn add(a: &Value, b: &Value) -> Value {
    if a.is_string() || b.is_string() || a.is_array() || b.is_array() {
        json!(format!("{}{}", string(a), string(b)))
    } else {
        numeric(n(a) + n(b))
    }
}
fn less(a: &Value, b: &Value) -> bool {
    let a = if a.is_array() {
        json!(string(a))
    } else {
        a.clone()
    };
    let b = if b.is_array() {
        json!(string(b))
    } else {
        b.clone()
    };
    if let (Some(a), Some(b)) = (a.as_str(), b.as_str()) {
        a.encode_utf16().cmp(b.encode_utf16()).is_lt()
    } else {
        n(&a) < n(&b)
    }
}
fn printer_label(v: &Value) -> String {
    let text = trimmed(v);
    // ECMAScript whitespace rather than Rust's larger Unicode whitespace set.
    let regex=regex::Regex::new(&r"(?i)\s*\(\s*([0-9]+(?:[.,][0-9]+)?)\s*mm\s*\)".replace(r"\s",r"[\x09-\x0d\x20\x{a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}\x{feff}]" )).unwrap();
    regex.replace_all(&text, " ($1 mm)").into_owned()
}
pub fn dispatch(method: &str, a: &Value) -> Result<Value> {
    Ok(match method {
        "rotation" => numeric(rotation(&a["value"])),
        "rotationMetrics" => {
            let current = n(&a["orientation"]);
            let delta = rotation(&a["rotation"]);
            let sideways = current == 90.0 || current == 270.0;
            json!({"orientation":numeric(rotation(&numeric(current+delta))),"deltaRotation":numeric(delta),
                "width":numeric(n(&a["geom"][if sideways {"h"} else {"w"}])/100.0*n(&a["scale"])),
                "height":numeric(n(&a["geom"][if sideways {"w"} else {"h"}])/100.0*n(&a["scale"]))})
        }
        "rotatedPosition" => {
            let x = list(&a["corners"])
                .iter()
                .fold(f64::INFINITY, |nxt, b| minimum(nxt, n(&b["x"])));
            let y = list(&a["corners"])
                .iter()
                .fold(f64::INFINITY, |nxt, b| minimum(nxt, n(&b["y"])));
            json!({"orientation":a["orientation"],"x":numeric(round(x/n(&a["scale"])*100.0)),"y":numeric(round(y/n(&a["scale"])*100.0)),"deltaRotation":a["deltaRotation"]})
        }
        "pan" => {
            let limit = |v: &Value, extent: &Value, max_mm: f64| {
                let v = n(v);
                let position = if v.is_finite() {
                    minimum(20.0, v)
                } else {
                    20.0
                };
                let lower = n(extent) - max_mm * n(&a["scale"]);
                if lower.is_finite() {
                    maximum(minimum(20.0, lower), position)
                } else {
                    position
                }
            };
            json!({"x":numeric(limit(&a["x"], &a["width"], 200.0)),"y":numeric(limit(&a["y"], &a["height"], 150.0))})
        }
        "dimension" => {
            let v = list(&a["values"])
                .iter()
                .find(|v| !v.is_null() && **v != json!("") && n(v).is_finite() && n(v) >= 0.0);
            numeric(v.map(n).unwrap_or(0.0))
        }
        "usedDimension" => {
            let v = n(&a["value"]);
            numeric(if v.is_finite() && v > 0.0 { v } else { 0.0 })
        }
        "emptyDimension" => {
            let mut v = n(&a["value"]);
            if !v.is_finite() || v <= 0.0 {
                v = n(&a["fallback"]) / 100.0;
            }
            numeric(round_two(maximum(0.01, minimum(n(&a["max"]) / 100.0, v))))
        }
        "moveStep" => {
            let v = n(&a["value"]);
            numeric(if list(&a["options"]).iter().any(|x| n(x) == v) {
                v
            } else {
                n(&a["fallback"])
            })
        }
        "moveDelta" => {
            let step = n(&a["step"]);
            let (x, y) = match a["direction"].as_str().unwrap_or("") {
                "left" => (-step, 0.0),
                "right" => (step, 0.0),
                "up" => (0.0, -step),
                "down" => (0.0, step),
                _ => (0.0, 0.0),
            };
            json!({"dxMm":numeric(x),"dyMm":numeric(y)})
        }
        "intersect" => {
            let b = &a["a"];
            let c = &a["b"];
            json!(
                !(less(&add(&b["x"], &b["width"]), &c["x"])
                    || less(&add(&c["x"], &c["width"]), &b["x"])
                    || less(&add(&b["y"], &b["height"]), &c["y"])
                    || less(&add(&c["y"], &c["height"]), &b["y"]))
            )
        }
        "union" => union(a),
        "hiddenMetrics" => {
            let b = &a["bounds"];
            json!({"offsetX":numeric(nz(&b["x"])),"offsetY":numeric(nz(&b["y"])),"w":numeric(maximum(1.0,nz(&b["w"]).ceil())),"h":numeric(maximum(1.0,nz(&b["h"]).ceil()))})
        }
        "regions" => regions(a),
        "candidates" => candidates(a),
        "candidatePosition" => {
            let x = round(n(&a["x"]) - n(&a["metrics"]["offsetX"]));
            let y = round(n(&a["y"]) - n(&a["metrics"]["offsetY"]));
            if x < 0.0 || y < 0.0 {
                Value::Null
            } else {
                json!({"x":numeric(x),"y":numeric(y)})
            }
        }
        "overlap" => json!(overlap(&a["a"], &a["b"], n(&a["gap"]))),
        "occupied" => json!(list(&a["bounds"])
            .iter()
            .filter(|b| ["x", "y", "w", "h"]
                .iter()
                .all(|k| is_number(&b[k]) && n(&b[k]).is_finite()))
            .cloned()
            .collect::<Vec<_>>()),
        "placementFree" => json!(!list(&a["occupied"]).iter().any(|other| overlap(
            &a["bounds"],
            other,
            n(&a["gap"])
        ))),
        "nonnegative" => numeric(maximum(0.0, nz(&a["value"]))),
        "printMode" => {
            let raw = trimmed(&a["value"]).to_lowercase();
            list(&a["modes"])
                .iter()
                .find(|v| string(v).to_lowercase() == raw)
                .cloned()
                .unwrap_or_else(|| a["modes"][0].clone())
        }
        "printerModel" => {
            let raw = trimmed(&a["value"]);
            if raw.is_empty() {
                a["fallback"].clone()
            } else {
                json!(raw)
            }
        }
        "targetPrinter" => {
            let raw = trimmed(&a["value"]);
            if list(&a["models"]).contains(&json!(raw)) {
                json!(raw)
            } else if list(&a["legacy"]).contains(&json!(raw)) {
                json!(format!("DataFlex {raw}(53mm)"))
            } else {
                a["fallback"].clone()
            }
        }
        "printerLabel" => json!(printer_label(&a["value"])),
        "printerOptions" => {
            let current = trimmed(&a["current"]);
            let mut models = Vec::new();
            if !current.is_empty() && !list(&a["models"]).contains(&json!(current)) {
                models.push(json!(current));
            }
            for width in list(&a["widths"]) {
                let suffix = format!("({}mm)", string(width));
                for model in list(&a["models"]) {
                    if string(model).to_ascii_lowercase().ends_with(&suffix) {
                        models.push(model.clone());
                    }
                }
            }
            json!(models
                .iter()
                .map(|model| {
                    let text = string(model);
                    let mut result = json!({"value":model,"label":printer_label(model)});
                    if list(&a["models"]).contains(model) {
                        for width in ["32", "53", "107"] {
                            if text.to_ascii_lowercase().ends_with(&format!("({width}mm)")) {
                                result["groupLabel"] = json!(format!("{width} mm"));
                                let re = regex::Regex::new(r"\s*\([^)]*\)\s*$").unwrap();
                                result["menuLabel"] =
                                    json!(re.replace(&text, "").trim_matches(crate::js_whitespace));
                            }
                        }
                    }
                    result
                })
                .collect::<Vec<_>>())
        }
        "fileEncoding" => {
            let bytes = list(&a["bytes"]);
            let le = bytes.first() == Some(&json!(255)) && bytes.get(1) == Some(&json!(254));
            let be = bytes.first() == Some(&json!(254)) && bytes.get(1) == Some(&json!(255));
            let detected = bytes
                .iter()
                .take(2000)
                .enumerate()
                .filter(|(i, v)| i % 2 == 1 && **v == json!(0))
                .count()
                > 50;
            let (encoding, decoder) = if le {
                ("utf-16le-bom", "utf-16le")
            } else if be {
                ("utf-16be-bom", "utf-16be")
            } else if detected {
                ("utf-16le-detected", "utf-16le")
            } else {
                ("utf-8", "utf-8")
            };
            json!({"encoding":encoding,"decoder":decoder,"hasUtf16leBom":le,"hasUtf16beBom":be})
        }
        _ => return Err(format!("Unknown canvas rule: {method}")),
    })
}
