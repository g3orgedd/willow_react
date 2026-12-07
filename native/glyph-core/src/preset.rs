//! Template layout arithmetic. Font bounds arrive from the rendering boundary.
use serde_json::{json, Map, Value};
type Result<T> = std::result::Result<T, String>;
fn n(value: &Value) -> f64 {
    value.as_f64().unwrap_or(0.0)
}
fn mm(value: &Value) -> f64 {
    (n(value) * 100.0 + 0.5).floor()
}
fn name(field: &Value) -> &str {
    field["name"].as_str().unwrap_or("")
}
fn rect(x: f64, y: f64, w: f64, h: f64) -> Value {
    json!({"x":x,"y":y,"w":w,"h":h})
}
fn moved(field: &Value, x: f64, y: f64) -> Value {
    let mut geom = field["geom"].clone();
    geom["x"] = json!(x);
    geom["y"] = json!(y);
    geom
}
fn printed(field: &Value) -> bool {
    field["printed"] == true
}
fn dm(field: &Value) -> bool {
    field["isDataMatrix"] == true
}
fn layout(
    geometry: Map<String, Value>,
    pitches: Map<String, Value>,
    scale: f64,
    adapted: bool,
    overflow: Vec<String>,
) -> Value {
    json!({"geometryByFieldName":geometry,"pitchByFieldName":pitches,"fieldScale":scale,"adapted":adapted,"overflowFieldNames":overflow})
}
pub fn overlaps(a: &Value, b: &Value) -> bool {
    n(&a["x"]) < n(&b["x"]) + n(&b["w"])
        && n(&a["x"]) + n(&a["w"]) > n(&b["x"])
        && n(&a["y"]) < n(&b["y"]) + n(&b["h"])
        && n(&a["y"]) + n(&a["h"]) > n(&b["y"])
}
pub fn overflow(args: &Value) -> Result<Value> {
    let entries = args["entries"]
        .as_array()
        .ok_or("Expected layout entries")?;
    let max_w = mm(&args["config"]["widthMm"]);
    let max_h = mm(&args["config"]["heightMm"]);
    let mut result = Vec::<String>::new();
    let mut add = |value: &str| {
        if !result.iter().any(|s| s == value) {
            result.push(value.to_string());
        }
    };
    let placed: Vec<_> = entries
        .iter()
        .filter(|f| printed(f) && f["bounds"].is_object())
        .collect();
    for field in &placed {
        let b = &field["bounds"];
        if n(&b["x"]) < 0.0
            || n(&b["y"]) < 0.0
            || n(&b["x"]) + n(&b["w"]) > max_w
            || n(&b["y"]) + n(&b["h"]) > max_h
        {
            add(name(field));
        }
    }
    for i in 0..placed.len() {
        for j in i + 1..placed.len() {
            if overlaps(&placed[i]["bounds"], &placed[j]["bounds"]) {
                add(name(placed[i]));
                add(name(placed[j]));
            }
        }
    }
    for field in entries
        .iter()
        .filter(|f| printed(f) && !f["bounds"].is_object())
    {
        add(name(field));
    }
    Ok(json!(result))
}
fn pack(items: &[Value], region: &Value, gap: f64) -> Option<Map<String, Value>> {
    if items.is_empty() {
        return Some(Map::new());
    }
    let (rx, ry, rw, rh) = (
        n(&region["x"]),
        n(&region["y"]),
        n(&region["w"]),
        n(&region["h"]),
    );
    if !region.is_object() || rw <= 0.0 || rh <= 0.0 {
        return None;
    }
    let mut geometry = Map::new();
    let (mut x, mut y, mut row_h) = (rx, ry, 0.0f64);
    for item in items {
        let (w, h) = (n(&item["w"]), n(&item["h"]));
        if w > rw || h > rh {
            return None;
        }
        if x > rx && x + w > rx + rw {
            x = rx;
            y += row_h + gap;
            row_h = 0.0;
        }
        if y + h > ry + rh {
            return None;
        }
        geometry.insert(name(item).into(), rect(x, y, w, h));
        x += w + gap;
        row_h = row_h.max(h);
    }
    Some(geometry)
}
fn normal(args: &Value) -> Result<Value> {
    let fields = args["fields"].as_array().ok_or("Expected fields")?;
    let width = mm(&args["config"]["widthMm"]);
    let matrix = fields.iter().find(|f| dm(f));
    let mut geometry = Map::new();
    let mut pitches = Map::new();
    let mut hidden_y = 100.0;
    for field in fields.iter().filter(|f| !printed(f)) {
        geometry.insert(name(field).into(), moved(field, width + 150.0, hidden_y));
        hidden_y += n(&field["geom"]["h"]) + 100.0;
    }
    if let Some(field) = matrix {
        geometry.insert(name(field).into(), moved(field, 200.0, 200.0));
    }
    let mut x = matrix.map_or(200.0, |f| 200.0 + n(&f["geom"]["w"]) + 100.0);
    let mut y = 200.0;
    let stack_width = (width - x - 200.0).max(1200.0);
    if x + stack_width > width {
        if let Some(field) = matrix {
            x = 200.0;
            y = 200.0 + n(&field["geom"]["h"]) + 100.0;
        }
    }
    for field in fields
        .iter()
        .filter(|f| printed(f) && matrix.is_none_or(|m| !std::ptr::eq(m, *f)))
    {
        pitches.insert(name(field).into(), field["pitch"].clone());
        let h = n(&field["height"]);
        let available = stack_width.min(width - x - 200.0).max(1.0);
        let source_width = n(&field["geom"]["w"]);
        let canonical = if source_width == 0.0 {
            available
        } else {
            source_width
        }
        .max(1.0);
        geometry.insert(name(field).into(), rect(x, y, canonical.min(available), h));
        y += h + 100.0;
    }
    Ok(layout(geometry, pitches, 1.0, false, vec![]))
}
fn adaptive(args: &Value) -> Result<Value> {
    let fields = args["fields"].as_array().ok_or("Expected fields")?;
    let items = args["items"].as_array().ok_or("Expected items")?;
    let scale = n(&args["scale"]);
    let (width, height) = (
        mm(&args["config"]["widthMm"]),
        mm(&args["config"]["heightMm"]),
    );
    let spacing = scale * scale;
    let margin = (200.0 * spacing + 0.5).floor().max(50.0);
    let dm_gap = (100.0 * spacing + 0.5).floor().max(25.0);
    let gap = (50.0 * scale + 0.5).floor().max(1.0);
    let matrix = fields.iter().find(|f| dm(f));
    let mut fixed = Map::new();
    let mut pitches = Map::new();
    let mut hidden_y = 100.0;
    for field in fields.iter().filter(|f| !printed(f)) {
        fixed.insert(name(field).into(), moved(field, width + 150.0, hidden_y));
        hidden_y += n(&field["geom"]["h"]) + dm_gap;
    }
    if let Some(field) = matrix {
        fixed.insert(name(field).into(), moved(field, margin, margin));
    }
    for item in items {
        pitches.insert(name(item).into(), item["pitch"].clone());
    }
    let inner_w = (width - margin * 2.0).max(0.0);
    let inner_h = (height - margin * 2.0).max(0.0);
    let regions = if let Some(field) = matrix {
        let (w, h) = (n(&field["geom"]["w"]), n(&field["geom"]["h"]));
        let right = margin + w + dm_gap;
        let bottom = margin + h + dm_gap;
        vec![
            (
                rect(right, margin, (width - margin - right).max(0.0), inner_h),
                rect(
                    margin,
                    bottom,
                    w.max(0.0),
                    (height - margin - bottom).max(0.0),
                ),
            ),
            (
                rect(margin, bottom, inner_w, (height - margin - bottom).max(0.0)),
                rect(right, margin, (width - margin - right).max(0.0), h.max(0.0)),
            ),
        ]
    } else {
        vec![(rect(margin, margin, inner_w, inner_h), Value::Null)]
    };
    let mut candidates = Vec::new();
    for (first, second) in regions {
        for split in (0..=items.len()).rev() {
            if let (Some(a), Some(b)) = (
                pack(&items[..split], &first, gap),
                pack(&items[split..], &second, gap),
            ) {
                let mut geometry = fixed.clone();
                geometry.extend(a);
                geometry.extend(b);
                candidates.push(layout(geometry, pitches.clone(), scale, true, vec![]));
            }
        }
    }
    let mut overflow: Vec<String> = fields
        .iter()
        .filter(|f| printed(f) && matrix.is_none_or(|m| !std::ptr::eq(m, *f)))
        .map(|f| name(f).to_string())
        .collect();
    if let Some(field) = matrix {
        if margin + n(&field["geom"]["w"]) > width || margin + n(&field["geom"]["h"]) > height {
            overflow.insert(0, name(field).to_string());
        }
    }
    let mut seen = std::collections::HashSet::new();
    overflow.retain(|s| seen.insert(s.clone()));
    Ok(json!({"candidates":candidates,"fallback":layout(fixed,pitches,scale,true,overflow)}))
}
pub fn dispatch(method: &str, args: &Value) -> Result<Value> {
    match method {
        "hiddenTargets" => {
            let fields = args["fields"].as_array().ok_or("Expected fields")?;
            let gap = args["columnGap"].as_f64().map(|v| v.max(1.0));
            let previous = args["previousWidth"].as_f64().zip(gap).map(|(p, g)| p + g);
            let tolerance = args["tolerance"].as_f64().map(|v| v.max(1.0));
            Ok(json!(fields
                .iter()
                .enumerate()
                .filter(|(_, f)| !printed(f) && f["geom"].is_object())
                .filter(|(_, f)| args["autoOnly"] != true
                    || previous
                        .zip(tolerance)
                        .is_some_and(|(p, t)| (n(&f["geom"]["x"]) - p).abs() <= t))
                .map(|(i, _)| i)
                .collect::<Vec<_>>()))
        }
        "hiddenColumn" => {
            let x = (n(&args["width"]).max(0.0) + n(&args["gap"]).max(1.0) + 0.5).floor();
            let tolerance = n(&args["tolerance"]).max(1.0);
            let fields = args["fields"].as_array().ok_or("Expected fields")?;
            Ok(
                json!({"x":x,"indices":fields.iter().enumerate().filter(|(_,f)|!printed(f)&&f["geom"].is_object()&&(n(&f["geom"]["x"])-x).abs()<=tolerance).map(|(i,_)|i).collect::<Vec<_>>()}),
            )
        }
        "hiddenPosition" => {
            let bounds = args["bounds"].as_array().ok_or("Expected bounds")?;
            let offset = n(&args["offsetY"]);
            let top = if bounds.is_empty() {
                offset.max(0.0)
            } else {
                bounds
                    .iter()
                    .map(|b| n(&b["y"]) + n(&b["h"]))
                    .fold(f64::NEG_INFINITY, f64::max)
                    + n(&args["rowGap"]).max(0.0)
            };
            let mut geometry = args["geom"].clone();
            geometry["x"] = args["x"].clone();
            geometry["y"] = json!((top - offset + 0.5).floor().max(0.0));
            Ok(geometry)
        }
        "overlap" => Ok(json!(overlaps(&args["a"], &args["b"]))),
        "overflow" => overflow(args),
        "normalLayout" => normal(args),
        "adaptiveLayouts" => adaptive(args),
        "pack" => Ok(json!(pack(
            args["items"].as_array().ok_or("Expected items")?,
            &args["region"],
            n(&args["gap"])
        ))),
        "itemNominal" => {
            let scale = n(&args["scale"]);
            let pitch = (n(&args["basePitch"]) * scale + 0.5).floor().max(1.0);
            Ok(
                json!({"pitch":pitch,"geom":rect(0.0,0.0,(8.0*scale*100.0+0.5).floor().max(1.0),crate::editor::text_height(&json!(pitch),&json!(10)))}),
            )
        }
        "itemMeasured" => {
            let nominal = &args["nominal"];
            let b = &args["bounds"];
            let w = (n(&nominal["w"]).max(n(&b["x"]) + n(&b["w"])) - n(&b["x"]).min(0.0))
                .ceil()
                .max(1.0);
            let h = (n(&nominal["h"]).max(n(&b["y"]) + n(&b["h"])) - n(&b["y"]).min(0.0))
                .ceil()
                .max(1.0);
            Ok(json!({"w":w,"h":h}))
        }
        _ => Err(format!("Unknown preset method: {method}")),
    }
}
