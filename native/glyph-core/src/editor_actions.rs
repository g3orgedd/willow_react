//! Field edit decisions independent of view objects and history storage.
use serde_json::{json, Value};
fn n(v: &Value) -> f64 {
    v.as_f64().unwrap_or(0.0)
}
fn round(v: f64) -> f64 {
    (v + 0.5).floor()
}
fn size(f: &Value, o: f64) -> (f64, f64) {
    let g = &f["geom"];
    if o == 90.0 || o == 270.0 {
        (n(&g["h"]), n(&g["w"]))
    } else {
        (n(&g["w"]), n(&g["h"]))
    }
}
fn bounds(f: &Value, o: f64) -> Value {
    let (w, h) = size(f, o);
    let (x, y) = (n(&f["geom"]["x"]), n(&f["geom"]["y"]));
    json!({"x":x,"y":y,"w":w,"h":h,"cx":x+w/2.0,"cy":y+h/2.0})
}
fn group(fields: &Value) -> Value {
    let bounds: Vec<_> = fields
        .as_array()
        .into_iter()
        .flatten()
        .map(|f| bounds(f, n(&f["orientation"])))
        .collect();
    let x = bounds
        .iter()
        .map(|b| n(&b["x"]))
        .fold(f64::INFINITY, f64::min);
    let y = bounds
        .iter()
        .map(|b| n(&b["y"]))
        .fold(f64::INFINITY, f64::min);
    let right = bounds
        .iter()
        .map(|b| n(&b["x"]) + n(&b["w"]))
        .fold(f64::NEG_INFINITY, f64::max);
    let bottom = bounds
        .iter()
        .map(|b| n(&b["y"]) + n(&b["h"]))
        .fold(f64::NEG_INFINITY, f64::max);
    json!({"x":x,"y":y,"w":right-x,"h":bottom-y,"cx":(x+right)/2.0,"cy":(y+bottom)/2.0})
}
fn rotate(point: &Value, pivot: &Value, angle: f64) -> Value {
    let dx = n(&point["x"]) - n(&pivot["x"]);
    let dy = n(&point["y"]) - n(&pivot["y"]);
    let (px, py) = (n(&pivot["x"]), n(&pivot["y"]));
    let (x, y) = match angle {
        90.0 => (px - dy, py + dx),
        180.0 => (px - dx, py - dy),
        270.0 => (px + dy, py - dx),
        _ => (n(&point["x"]), n(&point["y"])),
    };
    json!({"x":x,"y":y})
}
fn delta(a: &Value) -> f64 {
    if a["mixed"] == true {
        n(&a["target"])
    } else {
        let d = ((n(&a["target"]) - n(&a["first"])) % 360.0 + 360.0) % 360.0;
        if [0.0, 90.0, 180.0, 270.0].contains(&d) {
            d
        } else {
            0.0
        }
    }
}
fn trim(v: &Value) -> String {
    v.as_str()
        .unwrap_or("")
        .trim_matches(crate::js_whitespace)
        .into()
}
fn int(v: &Value) -> f64 {
    let s = if let Some(s) = v.as_str() {
        s.into()
    } else {
        v.to_string()
    };
    let s = s.trim_start_matches(crate::js_whitespace);
    let chars: String = s
        .chars()
        .enumerate()
        .take_while(|(i, c)| c.is_ascii_digit() || (*i == 0 && (*c == '-' || *c == '+')))
        .map(|(_, c)| c)
        .collect();
    chars.parse::<f64>().unwrap_or(0.0)
}
fn next_offset(a: &Value) -> String {
    let names: Vec<_> = a["offsets"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|v| v["name"].as_str())
        .collect();
    let mut i = 0;
    loop {
        let name = format!("offset{i}");
        if !names.contains(&name.as_str()) {
            return name;
        }
        i += 1;
    }
}
pub fn dispatch(method: &str, a: &Value) -> Result<Value, String> {
    Ok(match method {
        "visualSize" => {
            let (w, h) = size(&a["field"], n(&a["orientation"]));
            json!({"w":w,"h":h})
        }
        "visualBounds" => bounds(&a["field"], n(&a["orientation"])),
        "groupBounds" => group(&a["fields"]),
        "rotatePoint" => rotate(&a["point"], &a["pivot"], n(&a["angle"])),
        "rotationDelta" => json!(delta(a)),
        "rotate" => {
            let fields = a["fields"].as_array().ok_or("Expected field array")?;
            let target = n(&a["target"]);
            let change = delta(a);
            if fields.is_empty()
                || (change == 0.0 && fields.iter().all(|f| n(&f["orientation"]) == target))
            {
                Value::Null
            } else {
                let group = group(&a["fields"]);
                let pivot = json!({"x":group["cx"],"y":group["cy"]});
                Value::Array(fields.iter().map(|f|{let b=bounds(f,n(&f["orientation"]));let p=rotate(&json!({"x":b["cx"],"y":b["cy"]}),&pivot,change);let(w,h)=size(f,target);
                json!({"x":round(n(&p["x"])-w/2.0),"y":round(n(&p["y"])-h/2.0),"orientation":target})}).collect())
            }
        }
        "fontSize" => a["value"]
            .as_f64()
            .map(|v| json!(round(v).max(1.0)))
            .unwrap_or(Value::Null),
        "resize" => {
            let x = n(&a["scaleX"]);
            let y = n(&a["scaleY"]);
            let x = if x == 0.0 { 1.0 } else { x }.abs().max(0.01);
            let y = if y == 0.0 { 1.0 } else { y }.abs().max(0.01);
            json!({"pitch":round(n(&a["basePitch"])*y).max(1.0),"xMag":round(n(&a["baseXMag"])*x/y).clamp(3.0,500.0)})
        }
        "textGeometry" => {
            let g = &a["geom"];
            let b = &a["bounds"];
            let height = n(&a["height"]);
            if b.is_object()
                && ["x", "y", "w", "h"]
                    .iter()
                    .all(|k| b[*k].as_f64().is_some())
            {
                json!({"w":(n(&b["x"])+n(&b["w"])-n(&g["x"])).ceil().max(1.0),"h":height.max((n(&b["y"])+n(&b["h"])-n(&g["y"])).ceil())})
            } else {
                json!({"w":g["w"],"h":height})
            }
        }
        "entryMode" => {
            let mut data = a["data"].clone();
            let user = a["mode"] == "user";
            let max = a["maxChars"].as_f64();
            data["textEntryMode"] = json!(if user { "user" } else { "fixed" });
            data["hasVarText"] = json!(user);
            data["fixedLen"] = json!(
                user && max
                    .is_some_and(|v| v >= 0.0 && v.fract() == 0.0 && v <= 9007199254740991.0)
            );
            data["defaultValue"] = a["value"].clone();
            data["staticAttr"] = if user { json!("0") } else { Value::Null };
            data["userEnterData"] = if user { a["value"].clone() } else { json!("") };
            if !user {
                data["mask"] = json!("");
            }
            json!({"data":data,"calcData":a["value"]})
        }
        "editText" => {
            let mut data = a["data"].clone();
            let value = &a["value"];
            if a["fldType"] != "FixedText" {
                data["userEnterData"] = value.clone();
                if data["defaultValue"].is_null()
                    || data["defaultValue"] == ""
                    || data["defaultValue"] == false
                    || data["defaultValue"] == 0
                {
                    data["defaultValue"] = value.clone();
                }
            } else {
                let user = a["user"] == true;
                data["defaultValue"] = value.clone();
                data["textEntryMode"] = json!(if user { "user" } else { "fixed" });
                data["hasVarText"] = json!(user);
                data["staticAttr"] = if user { json!("0") } else { Value::Null };
                data["userEnterData"] = if user { value.clone() } else { json!("") };
            }
            json!({"data":data,"calcData":value})
        }
        "renameField" => {
            let next = trim(&a["next"]);
            let fields = a["fields"].as_array().ok_or("Expected fields")?;
            let current = a["index"].as_u64().unwrap_or(u64::MAX) as usize;
            let status = if next.is_empty() {
                "empty"
            } else if a["previous"] == next {
                "same"
            } else if fields
                .iter()
                .enumerate()
                .any(|(i, f)| i != current && f["name"] == next)
            {
                "duplicate"
            } else {
                "ok"
            };
            let mut references = Vec::new();
            let mut code128_references = Vec::new();
            let mut sync = Vec::new();
            for (i, f) in fields.iter().enumerate() {
                if f["code128Source"].is_string() && f["code128Source"] == a["previous"] {
                    code128_references.push(i);
                }
                if let Some(segments) = f["segments"].as_array() {
                    sync.push(i);
                    for (j, s) in segments.iter().enumerate() {
                        if s["srcField"] == a["previous"] {
                            references.push(json!([i, j]));
                        }
                    }
                }
            }
            let selected = a["selected"].as_array().map(|names| {
                names
                    .iter()
                    .map(|v| {
                        if *v == a["previous"] {
                            json!(next)
                        } else {
                            v.clone()
                        }
                    })
                    .collect::<Vec<_>>()
            });
            let mut plan = json!({"status":status,"name":next,"references":references,"sync":sync,"selected":selected,"selectedName":if a["selectedName"]==a["previous"]{json!(next)}else{a["selectedName"].clone()}});
            if !code128_references.is_empty() { plan["code128References"] = json!(code128_references); }
            plan
        }
        "nextOffset" => json!(next_offset(a)),
        "createOffset" => {
            json!({"sourceName":null,"name":if a["name"].as_str().is_some_and(|v|!v.is_empty()){a["name"].clone()}else{json!(next_offset(a))},"default":{"y":int(&a["default"]["y"]),"m":int(&a["default"]["m"]),"d":int(&a["default"]["d"])},"current":a["current"]})
        }
        "renameOffset" => {
            let next = trim(&a["next"]);
            let offsets = a["offsets"].as_array().ok_or("Expected offsets")?;
            let index = a["index"].as_u64().unwrap_or(u64::MAX) as usize;
            let status = if next.is_empty() {
                "empty"
            } else if a["previous"] == next {
                "same"
            } else if offsets
                .iter()
                .enumerate()
                .any(|(i, o)| i != index && o["name"] == next)
            {
                "duplicate"
            } else {
                "ok"
            };
            let refs: Vec<_> = a["fields"]
                .as_array()
                .into_iter()
                .flatten()
                .enumerate()
                .filter(|(_, f)| {
                    f["fldType"] == "OffsetDateText" && f["offsetRef"] == a["previous"]
                })
                .map(|(i, _)| i)
                .collect();
            json!({"status":status,"name":next,"references":refs})
        }
        "ensureOffset" => {
            if a["createNew"] == true {
                json!("create")
            } else if let Some(index) = a["offsets"]
                .as_array()
                .into_iter()
                .flatten()
                .position(|o| o["name"] == a["reference"])
            {
                json!(index)
            } else if a["reference"].as_str().is_some_and(|s| !s.is_empty()) {
                Value::Null
            } else {
                json!("create")
            }
        }
        "delete" => {
            let names = a["names"].as_array().ok_or("Expected names")?;
            let fields = a["fields"].as_array().ok_or("Expected fields")?;
            let removed:Vec<_>=names.iter().filter_map(|name|fields.iter().find(|f|f["name"]==*name)).map(|f|json!({"name":f["name"],"type":f["fldType"],"printed":f["printed"],"geometry":f["geom"]})).collect();
            let mut kept = Vec::new();
            let mut references = Vec::new();
            let mut code128_references = Vec::new();
            let mut sync = Vec::new();
            for (i, f) in fields.iter().enumerate() {
                if names.contains(&f["name"]) {
                    continue;
                }
                kept.push(i);
                if f["code128Source"].is_string() && names.contains(&f["code128Source"]) {
                    code128_references.push(i);
                }
                if let Some(segments) = f["segments"].as_array() {
                    sync.push(i);
                    for (j, s) in segments.iter().enumerate() {
                        if names.contains(&s["srcField"]) {
                            references.push(json!([i, j]));
                        }
                    }
                }
            }
            let mut plan = json!({"kept":kept,"references":references,"sync":sync,"removed":removed});
            if !code128_references.is_empty() { plan["code128References"] = json!(code128_references); }
            plan
        }
        _ => return Err(format!("Unknown editor action: {method}")),
    })
}
