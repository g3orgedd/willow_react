//! Preview geometry and printer workspace decisions. DOM, images, requests and
//! pending asynchronous operations remain owned by the browser host.
use serde_json::{json, Value};

fn n(value: &Value) -> f64 {
    if let Some(raw) = value["__glyphPresentationNumber"].as_str() {
        return raw.parse().unwrap_or(f64::NAN);
    }
    value.as_f64().unwrap_or(0.0)
}
fn number(value: f64) -> Value {
    if !value.is_finite() || value == 0.0 && value.is_sign_negative() {
        json!({"__glyphPresentationNumber": if value == 0.0 { "-0".into() } else { crate::ciff::counter::number_string(value) }})
    } else {
        json!(value)
    }
}
fn b(value: &Value) -> bool {
    crate::ciff::lossless::truthy(value)
}
fn s(value: &Value) -> &str {
    value.as_str().unwrap_or("")
}
fn list(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn digits(value: &str, allow_empty: bool) -> bool {
    (allow_empty || !value.is_empty()) && value.bytes().all(|byte| byte.is_ascii_digit())
}
// f64::min/max suppress NaN; JS propagates it and gives +/-0 a defined order.
fn min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == 0.0 && b == 0.0 {
        if a.is_sign_negative() || b.is_sign_negative() {
            -0.0
        } else {
            0.0
        }
    } else {
        a.min(b)
    }
}
fn max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == 0.0 && b == 0.0 {
        if a.is_sign_positive() || b.is_sign_positive() {
            0.0
        } else {
            -0.0
        }
    } else {
        a.max(b)
    }
}
fn dimensions(field: &Value) -> (f64, f64) {
    let orientation = n(&field["orientation"]);
    if orientation == 90.0 || orientation == 270.0 {
        (n(&field["height"]), n(&field["width"]))
    } else {
        (n(&field["width"]), n(&field["height"]))
    }
}
fn transform(args: &Value) -> Value {
    let f = &args["field"];
    let (width, height) = dimensions(f);
    let orientation = n(&f["orientation"]);
    json!({"x":number(n(&f["x"]) + if orientation == 90.0 || orientation == 180.0 {width}else{0.0}),
        "y":number(n(&f["y"]) + if orientation == 180.0 || orientation == 270.0 {height}else{0.0})})
}
fn matrix(args: &Value) -> Value {
    let f = &args["field"];
    let quiet = max(0.0, n(&f["quiet"]));
    let rows = list(&args["matrix"]);
    let cols = rows
        .first()
        .map(|row| list(row).len())
        .unwrap_or(rows.len());
    let unit = min(
        n(&f["width"]) / (cols as f64 + quiet * 2.0),
        n(&f["height"]) / (rows.len() as f64 + quiet * 2.0),
    );
    let mut cells = Vec::new();
    for (y, row) in rows.iter().enumerate() {
        for (x, cell) in list(row).iter().enumerate() {
            let black = if cell.get("__glyphPresentationNumber").is_some() {
                let v = n(cell);
                v != 0.0 && !v.is_nan()
            } else {
                b(cell)
            };
            if black {
                cells.push(json!([number(x as f64 + quiet), number(y as f64 + quiet)]));
            }
        }
    }
    json!({"unit":number(unit),"cells":cells})
}
fn fields(args: &Value) -> Value {
    let fonts = args["mode"] == "fonts";
    json!(list(&args["fields"])
        .iter()
        .enumerate()
        .filter(|(_, f)| b(&f["printed"])
            && if fonts {
                !b(&f["symbol"]) && f["type"] != "Barcode" && b(&f["value"])
            } else {
                f["subImage"].as_f64() == Some(0.0)
            })
        .take(if fonts { 150 } else { usize::MAX })
        .map(|(i, _)| i)
        .collect::<Vec<_>>())
}
fn dot(coordinate: f64, resolution: f64) -> f64 {
    let scaled = (((coordinate * 100.0) as f32 as f64) * ((resolution / 10000.0) as f32 as f64))
        as f32 as f64;
    ((scaled + if scaled < 0.0 { -0.5 } else { 0.5 }) as f32 as f64).trunc()
}
fn font_geometry(args: &Value) -> Value {
    let f = &args["field"];
    let font = &args["font"];
    let request = &args["request"];
    let orientation = n(&f["orientation"]);
    let quarter = orientation == 90.0 || orientation == 270.0;
    let xr = n(&request["xRes"]);
    let yr = n(&request["yRes"]);
    let width = n(&font["width"]) * 100.0 / if quarter { yr } else { xr };
    let height = n(&font["height"]) * 100.0 / if quarter { xr } else { yr };
    let dx = dot(n(&f["x"]), xr) * 100.0 / xr - n(&f["x"]);
    let dy = dot(n(&f["y"]), yr) * 100.0 / yr - n(&f["y"]);
    let (x, y) = if orientation == 90.0 {
        (dy, n(&f["height"]) - height - dx)
    } else if orientation == 180.0 {
        (n(&f["width"]) - width - dx, n(&f["height"]) - height - dy)
    } else if orientation == 270.0 {
        (n(&f["width"]) - width - dy, dx)
    } else {
        (dx, dy)
    };
    json!({"width":number(width),"height":number(height),"scaleX":number(width/n(&font["width"])),"scaleY":number(height/n(&font["height"])),"x":number(x),"y":number(y)})
}
fn printed_view_box(args: &Value) -> Value {
    let width = n(&args["width"]);
    let height = n(&args["height"]);
    let (mut left, mut top, mut right, mut bottom) = (width, height, 0.0, 0.0);
    for f in list(&args["fields"]) {
        let (w, h) = dimensions(f);
        let x1 = max(0.0, n(&f["x"]));
        let x2 = min(width, n(&f["x"]) + w);
        let y1 = max(0.0, n(&f["y"]));
        let y2 = min(height, n(&f["y"]) + h);
        if x1 >= x2 || y1 >= y2 {
            continue;
        }
        left = min(left, x1);
        top = min(top, y1);
        right = max(right, x2);
        bottom = max(bottom, y2);
    }
    if left >= right || top >= bottom {
        return Value::Null;
    }
    let padding = max(1.0, max(right - left, bottom - top) * 0.08);
    let x = max(0.0, left - padding);
    let y = max(0.0, top - padding);
    json!({"x":number(x),"y":number(y),"width":number(min(width,right+padding)-x),"height":number(min(height,bottom+padding)-y)})
}
fn configuration_operation(a: &Value) -> Value {
    let kind = s(&a["kind"]);
    let changes = b(&a["changes"]);
    let restore = kind == "restore" || kind == "restoreMany";
    let allowed = !b(&a["running"])
        && if kind == "import" {
            b(&a["hasFile"])
        } else {
            b(&a["bridge"])
                && b(&a["valid"])
                && (kind == "read"
                    || b(&a["backup"])
                        && (kind == "restoreMany" || b(&a["savedParam"]) && b(&a["selectedParam"])))
        };
    json!({"allowed":allowed,"replace":(kind=="read" || kind=="import" && !b(&a["descriptions"])) && changes && !b(&a["confirmed"]),
        "stale":restore && changes && !b(&a["liveCurrent"]),"read":!changes || !b(&a["current"])})
}
fn configuration_status(a: &Value) -> Value {
    let error = match s(&a["errorScope"]) {
        "jobs" => "jobsReadError",
        "apply" => "applyError",
        "read" => "readError",
        "restore" => "restoreError",
        _ => "xmlError",
    };
    let busy = match s(&a["busy"]) {
        "apply" => "applying",
        "restore" => "restoring",
        "import" => "importing",
        "read" => "reading",
        _ => "",
    };
    let notice =
        if !b(&a["busy"]) && !b(&a["error"]) && !["loaded", "xmlLoaded"].contains(&s(&a["notice"]))
        {
            s(&a["notice"])
        } else {
            ""
        };
    let reason = if b(&a["busy"]) {
        busy
    } else if b(&a["invalid"]) {
        "fixErrors"
    } else if b(&a["xmlPrimary"]) {
        ""
    } else if !b(&a["bridge"]) {
        "desktop"
    } else if !b(&a["liveCurrent"]) {
        if b(&a["live"]) {
            "stale"
        } else {
            "readFirst"
        }
    } else if !b(&a["changes"]) {
        "noChanges"
    } else {
        "notSent"
    };
    json!({"errorLabel":error,"busyStatus":busy,"noticeStatus":notice,"disabledReason":reason})
}
fn jobs(a: &Value) -> Value {
    let same = a.get("currentKey") == a.get("previewKey");
    let ready = same && b(&a["xml"]);
    let error = if same { s(&a["previewError"]) } else { "" };
    let notice = b(&a["error"]) || b(&a["refreshFailed"]);
    json!({"disabled": b(&a["busy"]) || !b(&a["valid"]) || b(&a["conflict"]) || n(&a["deleteCount"])>0.0 || b(&a["archive"]),
        "previewReady":ready,"batchPending":!a["batch"].is_null() && !b(&a["batch"]["stopped"]) && n(&a["batch"]["completed"])<n(&a["batch"]["total"]),
        "visiblePreviewError":error,"showPreviewNotice":notice,"centerPreviewNotice":notice && !ready && error.is_empty()})
}
fn profile_draft(a: &Value) -> Value {
    let draft = &a["draft"];
    let name = s(&draft["name"]).trim_matches(crate::js_whitespace);
    let host = s(&draft["host"]).trim_matches(crate::js_whitespace);
    let port_text = s(&draft["port"]);
    let port = port_text
        .trim_matches(crate::js_whitespace)
        .parse::<f64>()
        .unwrap_or(f64::NAN);
    let endpoint = json!({"host":host,"port":number(port)});
    if name.is_empty()
        || n(&a["nameLength"]) > 80.0
        || !digits(port_text, false)
        || !crate::preferences::valid_endpoint(&endpoint)
        || !b(&a["editing"]) && n(&a["count"]) >= 40.0
    {
        return Value::Null;
    }
    json!({"host":host,"port":number(port),"name":name,"webUrl":if host.contains(':'){format!("http://[{host}]/")}else{format!("http://{host}/")}})
}
fn profile_records(a: &Value) -> Value {
    let ids = list(&a["ids"]);
    let replace = b(&a["replace"]);
    let id = &a["id"];
    let mut result = Vec::new();
    for (index, value) in ids.iter().enumerate() {
        if replace {
            result.push(if b(id) && value == id {
                json!(-1)
            } else {
                json!(index)
            });
        } else if value != id {
            result.push(json!(index));
        }
    }
    if replace && !b(id) {
        result.push(json!(-1));
    }
    json!(result)
}
fn test_data_initial(a: &Value) -> Value {
    let draft = &a["draft"];
    let date = if b(&a["dateTime"]) {
        s(&draft["date"])
    } else {
        ""
    };
    let values = list(&draft["values"])
        .iter()
        .filter(|entry| list(&a["names"]).contains(&entry[0]))
        .cloned()
        .collect::<Vec<_>>();
    json!({"date":date,"values":values})
}
fn test_data_draft(a: &Value) -> Value {
    let previous = list(&a["previous"]);
    let name = &a["field"]["name"];
    let remove = a["value"] == a["field"]["value"];
    let mut values = Vec::new();
    let mut found = false;
    for entry in previous {
        if &entry[0] == name {
            found = true;
            if !remove {
                values.push(json!([name, a["value"]]));
            }
        } else {
            values.push(entry.clone());
        }
    }
    if !found && !remove {
        values.push(json!([name, a["value"]]));
    }
    json!(values)
}
fn initial_endpoint(a: &Value) -> Value {
    let port = n(&a["port"]);
    if a["host"].is_string() && b(&a["portIsNumber"]) && port.is_finite() && port.fract() == 0.0 {
        return json!({"host":a["host"],"port":crate::ciff::counter::number_string(port)});
    }
    json!({"host":"192.168.1.31","port":"3001"})
}
fn ip_plan(a: &Value) -> Value {
    let host = s(&a["host"]);
    let parts: Vec<_> = host.split('.').collect();
    if parts.len() == 4
        && parts
            .iter()
            .all(|part| !part.is_empty() && part.bytes().all(|c| c.is_ascii_digit()))
    {
        let valid = parts.iter().all(|part| {
            (*part == "0" || part.len() <= 3 && !part.starts_with('0'))
                && part.parse::<u32>().is_ok_and(|n| n <= 255)
        });
        return json!(if valid { "valid" } else { "invalid" });
    }
    json!(if host.contains(':') {
        "browser"
    } else {
        "invalid"
    })
}
fn valid_port(a: &Value) -> Value {
    let raw = s(&a["value"]);
    let value = raw
        .trim_matches(crate::js_whitespace)
        .parse::<f64>()
        .unwrap_or(f64::NAN);
    json!(digits(raw, false) && (1.0..=65535.0).contains(&value))
}
pub fn dispatch(method: &str, args: &Value) -> Result<Value, String> {
    Ok(match method {
        "transform" => transform(args),
        "matrix" => matrix(args),
        "fields" => fields(args),
        "fontGeometry" => font_geometry(args),
        "printedViewBox" => printed_view_box(args),
        "configurationOperation" => configuration_operation(args),
        "configurationStatus" => configuration_status(args),
        "jobs" => jobs(args),
        "profileDraft" => profile_draft(args),
        "profileRecords" => profile_records(args),
        "testDataInitial" => test_data_initial(args),
        "testDataAllowed" => json!(args["kind"] != "counter" || digits(s(&args["value"]), true)),
        "testDataDraft" => test_data_draft(args),
        "initialEndpoint" => initial_endpoint(args),
        "ipPlan" => ip_plan(args),
        "validPort" => valid_port(args),
        _ => return Err(format!("Unknown workspace presentation method: {method}")),
    })
}
