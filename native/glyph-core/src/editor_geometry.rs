//! Geometry decisions for editor movement and alignment; drawing stays in the host.
use serde_json::{json, Value};
fn n(v: &Value) -> f64 {
    match v.as_str() {
        Some("NaN") => f64::NAN,
        Some("Infinity") => f64::INFINITY,
        Some("-Infinity") => f64::NEG_INFINITY,
        _ => v.as_f64().unwrap_or(0.0),
    }
}
fn r(v: f64) -> f64 {
    (v + 0.5).floor()
}
fn orientation(v: &Value) -> f64 {
    let v = n(v);
    if [0.0, 90.0, 180.0, 270.0].contains(&v) {
        v
    } else {
        0.0
    }
}
fn rect(x: f64, y: f64, w: f64, h: f64) -> Value {
    json!({"x":x,"y":y,"w":w,"h":h})
}
fn axis(a: &Value) -> f64 {
    let min =
        (n(&a["areaStart"]) - n(&a["boundsStart"])).max(n(&a["areaStart"]) - n(&a["originStart"]));
    let max = n(&a["areaStart"]) + n(&a["areaSize"]) - (n(&a["boundsStart"]) + n(&a["boundsSize"]));
    r(if n(&a["boundsSize"]) > n(&a["areaSize"]) || min > max {
        min
    } else {
        a["requested"].as_f64().unwrap_or(min).min(max).max(min)
    })
}
fn union(items: &Value) -> Value {
    let Some(items) = items.as_array().filter(|v| !v.is_empty()) else {
        return Value::Null;
    };
    let x = items
        .iter()
        .map(|v| n(&v["x"]))
        .fold(f64::INFINITY, f64::min);
    let y = items
        .iter()
        .map(|v| n(&v["y"]))
        .fold(f64::INFINITY, f64::min);
    let right = items
        .iter()
        .map(|v| n(&v["x"]) + n(&v["w"]))
        .fold(f64::NEG_INFINITY, f64::max);
    let bottom = items
        .iter()
        .map(|v| n(&v["y"]) + n(&v["h"]))
        .fold(f64::NEG_INFINITY, f64::max);
    rect(x, y, right - x, bottom - y)
}
fn points(b: &Value, axis: &str) -> Value {
    let (start, size, names) = if axis == "x" {
        (n(&b["x"]), n(&b["width"]), ["left", "centerX", "right"])
    } else {
        (n(&b["y"]), n(&b["height"]), ["top", "centerY", "bottom"])
    };
    json!([{"type":names[0],"value":start},{"type":names[1],"value":start+size/2.0},{"type":names[2],"value":start+size}])
}
pub fn dispatch(method: &str, a: &Value) -> Result<Value, String> {
    Ok(match method {
        "nominal" => {
            let f = &a["field"];
            let b = &f["geom"];
            let sideways = [90.0, 270.0].contains(&orientation(&f["orientation"]));
            rect(
                n(&b["x"]),
                n(&b["y"]),
                n(&b[if sideways { "h" } else { "w" }]),
                n(&b[if sideways { "w" } else { "h" }]),
            )
        }
        "oriented" => {
            let b = &a["bounds"];
            let (x, y, w, h) = (
                n(&b["x"]),
                n(&b["y"]),
                n(&b["w"]).max(0.0),
                n(&b["h"]).max(0.0),
            );
            let (width, height) = (n(&a["width"]).max(0.0), n(&a["height"]).max(0.0));
            match orientation(&a["orientation"]) {
                90.0 => rect(height - y - h, x, h, w),
                180.0 => rect(width - x - w, height - y - h, w, h),
                270.0 => rect(y, width - x - w, h, w),
                _ => rect(x, y, w, h),
            }
        }
        "inside" => {
            let b = &a["bounds"];
            let area = &a["area"];
            json!(
                n(&b["x"]) >= n(&area["x"]) - 0.001
                    && n(&b["y"]) >= n(&area["y"]) - 0.001
                    && n(&b["x"]) + n(&b["w"]) <= n(&area["x"]) + n(&area["w"]) + 0.001
                    && n(&b["y"]) + n(&b["h"]) <= n(&area["y"]) + n(&area["h"]) + 0.001
            )
        }
        "clamp" => json!(a["value"]
            .as_f64()
            .map(|v| v.min(n(&a["max"])).max(n(&a["min"])))
            .unwrap_or(n(&a["min"]))),
        "axis" => json!(axis(a)),
        "union" => union(&a["bounds"]),
        "requested" => json!({"x":r(n(&a["x"])),"y":r(n(&a["y"]))}),
        "position" => {
            let b = &a["bounds"];
            let area = &a["area"];
            let requested = &a["requested"];
            let mut out = json!({});
            for (axis_name, size) in [("x", "w"), ("y", "h")] {
                let correction = axis(
                    &json!({"requested":0,"boundsStart":b[axis_name],"boundsSize":b[size],"originStart":requested[axis_name],"areaStart":area[axis_name],"areaSize":area[size]}),
                );
                out[axis_name] =
                    json!(r(n(&area[axis_name])).max(r(n(&requested[axis_name]) + correction)));
            }
            out
        }
        "movement" => {
            let b = union(&a["bounds"]);
            let area = &a["area"];
            let requested = json!({"x":r(n(&a["x"])),"y":r(n(&a["y"]))});
            if b.is_null() || n(&area["w"]) <= 0.0 || n(&area["h"]) <= 0.0 {
                requested
            } else {
                let mut out = json!({});
                for (axis_name, size) in [("x", "w"), ("y", "h")] {
                    let origin = a["origins"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .map(|v| n(&v[axis_name]))
                        .fold(f64::INFINITY, f64::min);
                    out[axis_name] = json!(axis(
                        &json!({"requested":requested[axis_name],"boundsStart":b[axis_name],"boundsSize":b[size],"originStart":origin,"areaStart":area[axis_name],"areaSize":area[size]})
                    ));
                }
                out
            }
        }
        "points" => points(&a["box"], a["axis"].as_str().unwrap_or("y")),
        "alignment" => {
            let moving = points(&a["moving"], a["axis"].as_str().unwrap_or("y"));
            let mut best = Value::Null;
            for target in a["targets"].as_array().into_iter().flatten() {
                let target = points(target, a["axis"].as_str().unwrap_or("y"));
                for m in moving.as_array().unwrap() {
                    for t in target.as_array().unwrap() {
                        let delta = n(&t["value"]) - n(&m["value"]);
                        let distance = delta.abs();
                        if distance > n(&a["threshold"])
                            || (!best.is_null() && distance >= n(&best["distance"]))
                        {
                            continue;
                        }
                        best = json!({"delta":delta,"distance":distance,"guide":t["value"],"movingType":m["type"],"targetType":t["type"]});
                    }
                }
            }
            best
        }
        "snap" => {
            let step = n(&a["step"]);
            json!({"x":r(n(&a["x"])/step)*step,"y":r(n(&a["y"])/step)*step})
        }
        "pxGeom" => {
            let scale = n(&a["scale"]);
            let step = n(&a["step"]);
            let mut out = json!({});
            for key in ["x", "y", "w", "h"] {
                let mut value = n(&a[key]) / scale;
                if a["snap"] == true {
                    value = r(value / step) * step;
                }
                out[key] = json!(r(value * 100.0));
            }
            out
        }
        _ => return Err(format!("Unknown editor geometry method: {method}")),
    })
}
