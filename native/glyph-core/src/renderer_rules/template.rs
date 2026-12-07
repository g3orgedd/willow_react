use super::*;

fn or(value: &Value, fallback: &Value) -> Value {
    if truthy(value) {
        value.clone()
    } else {
        fallback.clone()
    }
}
fn nullish(value: &Value, fallback: &Value) -> Value {
    if value.is_null() {
        fallback.clone()
    } else {
        value.clone()
    }
}
fn current(args: &Value) -> (Value, Value) {
    (
        or(&args["subImage"]["workspaceWidth"], &args["canvasWidth"]),
        or(&args["subImage"]["workspaceHeight"], &args["canvasHeight"]),
    )
}
fn nonnegative(value: &Value) -> f64 {
    let value = n(value);
    maximum(
        0.0,
        if value.is_nan() || value == 0.0 {
            0.0
        } else {
            value
        },
    )
}
fn status(width: &Value, height: &Value, max_width: &Value, max_height: &Value) -> Value {
    let width = nonnegative(width);
    let height = nonnegative(height);
    let max_width = nonnegative(max_width);
    let max_height = nonnegative(max_height);
    let width_exceeded = width > 0.0 && max_width > 0.0 && width > max_width;
    let height_exceeded = height > 0.0 && max_height > 0.0 && height > max_height;
    json!({"width":numeric(width),"height":numeric(height),"maxWidth":numeric(max_width),"maxHeight":numeric(max_height),"widthExceeded":width_exceeded,"heightExceeded":height_exceeded,"exceeded":width_exceeded||height_exceeded})
}
fn dimension(value: &Value, limit: f64, fallback: &Value) -> f64 {
    let fallback = n(fallback) / 100.0;
    let mut value = n(value);
    if !value.is_finite() || value <= 0.0 {
        value = fallback;
    }
    round_two(maximum(0.01, minimum(limit / 100.0, value)))
}
fn resize(args: &Value) -> Value {
    if args["hasDocument"] != true {
        return Value::Null;
    }
    let caps = &args["capabilities"];
    let width_limit = if truthy(&caps["maxImageWidth"]) {
        n(&caps["maxImageWidth"])
    } else {
        f64::INFINITY
    };
    let height_limit = if truthy(&caps["maxImageHeight"]) {
        n(&caps["maxImageHeight"])
    } else {
        f64::INFINITY
    };
    let (width, height) = current(args);
    let changed = if args["changedDimension"].is_null() {
        "both".into()
    } else {
        string(&args["changedDimension"])
    };
    let next_width = if changed != "height" {
        numeric(minimum(
            width_limit,
            round(dimension(&args["width"], width_limit, &width) * 100.0),
        ))
    } else {
        width.clone()
    };
    let next_height = if changed != "width" {
        numeric(minimum(
            height_limit,
            round(dimension(&args["height"], height_limit, &height) * 100.0),
        ))
    } else {
        height.clone()
    };
    if strict_equal(&next_width, &width) && strict_equal(&next_height, &height) {
        return Value::Null;
    }
    json!({"previousWidth":width,"widthChanged":!strict_equal(&next_width,&width),"updates":{"workspaceWidth":next_width,"workspaceHeight":next_height,"maxWidth":next_width,"maxHeight":next_height}})
}
fn size_model(args: &Value) -> Value {
    let (width, height) = current(args);
    let max_width = or(&args["capabilities"]["maxImageWidth"], &json!(0));
    let max_height = or(&args["capabilities"]["maxImageHeight"], &json!(0));
    json!({"currentWidthMm":numeric(round_two(n(&width)/100.0)),"currentHeightMm":numeric(round_two(n(&height)/100.0)),
        "maxWidthMm":if n(&max_width)>0.0{numeric(round_two(n(&max_width)/100.0))}else{Value::Null},"maxHeightMm":if n(&max_height)>0.0{numeric(round_two(n(&max_height)/100.0))}else{Value::Null},
        "limitStatus":status(&width,&height,&max_width,&max_height)})
}
fn print_mode(value: &Value, modes: &Value) -> Value {
    let raw = trimmed(value).to_lowercase();
    list(modes)
        .iter()
        .find(|mode| nullable_string(mode).to_lowercase() == raw)
        .or_else(|| list(modes).first())
        .cloned()
        .unwrap_or(json!("Continuous"))
}
fn target_identity(args: &Value) -> Value {
    let current = trimmed(&args["docMeta"]["printerModel"]);
    let requested = trimmed(&args["printerModel"]);
    let printer = if requested.is_empty() {
        current.clone()
    } else {
        requested
    };
    let mode = print_mode(&args["printMode"], &args["modes"]);
    let designed = if !printer.is_empty() {
        format!("{printer} - {}", nullable_string(&mode))
    } else {
        trimmed(&args["docMeta"]["designedFor"])
    };
    json!({"currentModel":current,"printerModel":printer,"printMode":mode,"designedFor":designed,"currentMode":print_mode(&args["docMeta"]["printMode"],&args["modes"])})
}
fn target(args: &Value) -> Value {
    if args["hasDocument"] != true {
        return Value::Null;
    }
    let sub = &args["subImage"];
    let caps = &args["capabilities"];
    let identity = &args["identity"];
    let changed = identity["printerModel"] != identity["currentModel"];
    let valid_w = is_number(&sub["maxWidth"])
        && n(&sub["maxWidth"]).is_finite()
        && n(&sub["maxWidth"]) >= 0.0;
    let valid_h = is_number(&sub["maxHeight"])
        && n(&sub["maxHeight"]).is_finite()
        && n(&sub["maxHeight"]) >= 0.0;
    let valid_x = n(&sub["xRes"]).is_finite() && n(&sub["xRes"]) > 0.0;
    let hardware = truthy(caps) && (changed || !valid_w || !valid_h || !valid_x);
    if !changed
        && identity["printMode"] == identity["currentMode"]
        && identity["designedFor"] == trimmed(&args["docMeta"]["designedFor"])
        && !hardware
    {
        return Value::Null;
    }
    let current_w = nullish(&sub["workspaceWidth"], &args["canvasWidth"]);
    let current_h = nullish(&sub["workspaceHeight"], &args["canvasHeight"]);
    let mut updates = json!({"usedSizeDirty":truthy(&sub["usedSizeDirty"])});
    if !(n(&sub["workspaceWidth"]) > 0.0) && n(&current_w) > 0.0 {
        updates["workspaceWidth"] = current_w.clone();
    }
    if !(n(&sub["workspaceHeight"]) > 0.0) && n(&current_h) > 0.0 {
        updates["workspaceHeight"] = current_h.clone();
    }
    if truthy(caps) {
        if !valid_w {
            updates["maxWidth"] = nullish(&current_w, &caps["maxImageWidth"]);
        }
        if !valid_h {
            updates["maxHeight"] = nullish(&current_h, &caps["maxImageHeight"]);
        }
        if changed || !valid_x {
            updates["xRes"] = caps["xRes"].clone();
        }
        if changed {
            updates["yRes"] = nullish(&caps["yRes"], &caps["xRes"]);
            updates["printerType"] = identity["printerModel"].clone();
        }
    }
    json!({"subImage":updates,"docMeta":{"printerModel":identity["printerModel"],"printMode":identity["printMode"],"designedFor":identity["designedFor"]}})
}
pub(super) fn dispatch(method: &str, args: &Value) -> Result<Value> {
    Ok(match method {
        "resize" => resize(args),
        "sizeModel" => size_model(args),
        "targetIdentity" => target_identity(args),
        "target" => target(args),
        "hardwareArea" => {
            json!({"x":0,"y":0,"w":numeric(nonnegative(&nullish(&args["maxWidth"],&args["capabilities"]["maxImageWidth"]))),"h":numeric(nonnegative(&nullish(&args["maxHeight"],&args["capabilities"]["maxImageHeight"])))})
        }
        _ => return Err(format!("Unknown renderer template rule: {method}")),
    })
}
