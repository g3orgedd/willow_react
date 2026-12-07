//! Preview metric decisions. Browser/Konva performs the actual measurement and drawing.
use serde_json::{json, Value};

fn n(v: &Value) -> f64 {
    match v.as_str() {
        Some("NaN") => f64::NAN,
        Some("Infinity") => f64::INFINITY,
        Some("-Infinity") => f64::NEG_INFINITY,
        _ => v.as_f64().unwrap_or(0.0),
    }
}
fn positive(v: &Value, fallback: f64) -> f64 {
    let value = n(v);
    if value.is_finite() && value > 0.0 { value } else { fallback }
}
fn nonzero(v: &Value, fallback: f64) -> f64 {
    let value = n(v);
    if value.is_nan() || value == 0.0 { fallback } else { value }
}
fn round(v: f64) -> f64 { (v + 0.5).floor() }
fn face(a: &Value) -> String {
    let value = a["face"].as_str().unwrap_or("").trim_matches(crate::js_whitespace);
    if value.is_empty() { "Arial".into() } else { value.into() }
}
// Match ClariSoft's single-precision MULSS, +/-0.5 and CVTTSS2SI.
fn position_dot(coordinate: f64, resolution: f64) -> f64 {
    let coordinate = if coordinate.is_nan() { 0.0 } else { coordinate };
    let scaled = (coordinate as f32) * ((resolution / 10000.0) as f32);
    (scaled + if scaled < 0.0 { -0.5_f32 } else { 0.5_f32 }).trunc() as f64
}
pub fn dispatch(method: &str, a: &Value) -> Result<Value, String> {
    Ok(match method {
        "fontCatalog" => {
            let rows = a["rows"].as_array().ok_or("The Windows font catalog must be an array.")?;
            let mut seen = std::collections::HashSet::new();
            json!(rows.iter().filter_map(|row| {
                let value = row["value"].as_str()?.trim_matches(crate::js_whitespace);
                if value.is_empty() || value.starts_with('@') || value.chars().any(|c| c <= '\u{001f}') || !seen.insert(row["key"].as_str()?.to_string()) { return None; }
                Some(value.to_string())
            }).collect::<Vec<_>>())
        }
        "face" => json!(face(a)),
        "fontStyle" => json!(match (a["italic"] == true, a["bold"] == true) {
            (true, true) => "italic bold", (true, false) => "italic", (false, true) => "bold", _ => "normal",
        }),
        "verticalMagnification" => json!(positive(&a["value"], 100.0) / 100.0),
        "resolution" => {
            let caps = &a["capabilities"];
            let cx = positive(&caps["xRes"], 0.0);
            let cy = positive(if caps["yRes"].is_null() { &caps["xRes"] } else { &caps["yRes"] }, 0.0);
            if cx > 0.0 && cy > 0.0 { json!({"xRes":cx,"yRes":cy,"source":"printer-capabilities"}) }
            else {
                let x = positive(&a["sourceX"], 0.12);
                json!({"xRes":x,"yRes":positive(&a["sourceY"],x),"source":"file-resolution-fallback"})
            }
        }
        "nativeRequest" => {
            let x = n(&a["resolution"]["xRes"]);
            let y = n(&a["resolution"]["yRes"]);
            let x = if x > 0.0 { round(x * 10000.0) } else { 1200.0 };
            let mut request = json!({"text":a["value"],"face":a["face"],"pitch":a["pitch"],
                "pitchResolution":nonzero(&a["pitchResolution"],1.0),"bold":a["bold"],"italic":a["italic"],
                "xMag":nonzero(&a["xMag"],100.0),"yMag":nonzero(&a["yMag"],100.0),"charSpace":nonzero(&a["charSpace"],0.0),
                "xRes":x,"yRes":if y>0.0 {round(y*10000.0)} else {x}});
            if a["block"].is_object() { request["block"] = a["block"].clone(); }
            request
        }
        "syncGeometry" => {
            if a["dirty"] != true || !a["entry"].is_object() || a["hasGeometry"] != true { Value::Null }
            else {
                let entry = &a["entry"];
                let mut result = json!({"w":round(n(&entry["width"])*10000.0/n(&entry["request"]["xRes"])).max(1.0),
                    "h":round(n(&entry["height"])*10000.0/n(&entry["request"]["yRes"])).max(1.0)});
                if a["fontDirty"] == true {
                    let family = match entry["fontFamily"].as_u64() {
                        Some(0)=>Some("DontCare"),Some(16)=>Some("Roman"),Some(32)=>Some("Swiss"),
                        Some(48)=>Some("Modern"),Some(64)=>Some("Script"),Some(80)=>Some("Decorative"),_=>None,
                    };
                    if let Some(family) = family.filter(|f| *f != "Swiss" || a["hasFamily"] == true) { result["family"] = json!(family); }
                    if entry["trueType"] == true && a["hasTtSize"] == true { result["ttSize"] = json!(1); }
                }
                result
            }
        }
        "positionDot" => json!(position_dot(n(&a["coordinate"]),n(&a["resolution"]))),
        "offset" => {
            let x = nonzero(&a["geom"]["x"],0.0); let y = nonzero(&a["geom"]["y"],0.0);
            let xr=n(&a["request"]["xRes"]); let yr=n(&a["request"]["yRes"]); let scale=n(&a["scale"]);
            let dx=(position_dot(x,xr)*100.0/xr-x/100.0)*scale;
            let dy=(position_dot(y,yr)*100.0/yr-y/100.0)*scale;
            let nw=if a["fieldWidth"].is_null() {nonzero(&a["geom"]["w"],0.0)/100.0*scale} else {n(&a["fieldWidth"])};
            let nh=if a["fieldHeight"].is_null() {nonzero(&a["geom"]["h"],0.0)/100.0*scale} else {n(&a["fieldHeight"])};
            let w=n(&a["width"]); let h=n(&a["height"]);
            let (x,y)=match a["orientation"].as_u64() {Some(90)=>(dy,nh-h-dx),Some(180)=>(nw-w-dx,nh-h-dy),Some(270)=>(nw-w-dy,dx),_=>(dx,dy)};
            json!({"x":x,"y":y})
        }
        "ruler" => {
            let scale=n(&a["scale"]);
            json!({"minorStep":if scale>=8.0{1}else if scale>=4.0{2}else{5},"mediumStep":if scale>=8.0{5}else{10},"labelStep":10})
        }
        "fontSize" => json!((nonzero(&a["pitch"],10.0).max(1.0)*0.33*n(&a["scale"])).max(1.0)),
        "stylePlan" => {
            let w=n(&a["width"]); let h=n(&a["height"]);
            if a["dataMatrix"] == true { json!({"complete":true,"style":{"x":6,"y":4,"width":(w-12.0).max(0.0),"height":(h-8.0).max(0.0),"fontSize":(h*0.12).min(22.0).max(12.0),"lineHeight":1,"scaleX":1}}) }
            else {
                let x=n(&a["xMag"]); let x=if x.is_finite(){x.max(1.0)}else{100.0};
                let padding=(h*0.018).min(1.25).max(0.5);
                let sx=x/100.0*1.049;
                json!({"complete":false,"style":{"x":0,"y":0,"selfWidth":(w-padding*2.0).max(0.0)/sx.max(0.01),"selfHeight":h.max(0.0),
                    "fontSize":a["fontSize"],"lineHeight":1,"scaleX":sx,"scaleY":positive(&a["yMag"],100.0)/100.0,"padding":0,"verticalAlign":"top",
                    "fontFamily":a["fontFamily"],"fontStyle":a["fontStyle"],"letterSpacing":0,"paddingX":padding,
                    "contentOffsetX":0.42*n(&a["scale"]),"contentOffsetY":0.50*n(&a["scale"]),"rightClipGuardPx":3,"sourcePitch":a["pitch"]}})
            }
        }
        "styleMeasured" => {
            let mut s=a["style"].clone();
            let guard=3.0/n(&s["scaleX"]).max(0.01);
            s["width"]=json!((n(&s["selfWidth"])+guard).max(n(&a["measured"]["width"])+guard).ceil());
            s["height"]=json!(n(&s["selfHeight"]).max(n(&s["fontSize"])*n(&s["lineHeight"])+2.0));
            s["measuredTextBounds"]=a["measured"].clone();s
        }
        "selectionRect" => {
            let sx=n(&a["scaleX"]).max(0.01);let sy=n(&a["scaleY"]).max(0.01);
            json!({"x":n(&a["x"])+n(&a["measuredX"])*sx,"y":n(&a["y"])+n(&a["measuredY"])*sy,
                "width":(n(&a["measuredWidth"])*sx).max(1.0).max(4.0),"height":(n(&a["measuredHeight"])*sy).max(1.0).max(4.0)})
        }
        _ => return Err(format!("Unknown preview operation: {method}")),
    })
}
