//! Template-builder recipes and generation decisions. Font measurements and
//! DOM commits are supplied by the host; recipe/model rules execute here.
use crate::{
    ciff::{datamatrix, dm_geometry, geometry},
    clst::calculated_data::{self, DateParts},
    editor,
};
use serde_json::{json, Map, Value};
type Result<T> = std::result::Result<T, String>;
const FIELD_ORDER: [(&str, &str); 7] = [
    ("productDate", "PRODUCT_DATE"),
    ("expirationDate", "EXPIRATION_DATE"),
    ("party", "PARTY"),
    ("team", "TEAM"),
    ("rNum", "R_NUM"),
    ("packingDate", "PACKING_DATE"),
    ("time", "TIME"),
];
const DATE_KEYS: [&str; 3] = ["productDate", "expirationDate", "packingDate"];

fn text(value: &Value) -> String {
    if let Some(value) = value.get("__glyphPresetNumber").and_then(Value::as_str) {
        return value.into();
    }
    match value {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        _ => String::from_utf16_lossy(&calculated_data::to_units(value)),
    }
}
fn number(value: &Value) -> f64 {
    match value {
        Value::Null => 0.0,
        Value::Bool(v) => {
            if *v {
                1.0
            } else {
                0.0
            }
        }
        Value::Number(v) => v.as_f64().unwrap_or(f64::NAN),
        _ => {
            let s = text(value);
            let s = s.trim();
            if s.is_empty() {
                0.0
            } else if s.starts_with("0x") || s.starts_with("0X") {
                u64::from_str_radix(&s[2..], 16)
                    .map(|v| v as f64)
                    .unwrap_or(f64::NAN)
            } else {
                s.parse().unwrap_or(f64::NAN)
            }
        }
    }
}
fn truthy(value: &Value) -> bool {
    if value.get("__glyphPresetNumber").is_some() {
        let value = number(value);
        return value != 0.0 && !value.is_nan();
    }
    match value {
        Value::Null => false,
        Value::Bool(v) => *v,
        Value::Number(v) => v.as_f64().is_some_and(|n| n != 0.0 && !n.is_nan()),
        Value::String(v) => !v.is_empty(),
        _ => true,
    }
}
fn merge(base: &Value, extra: &Value) -> Value {
    let mut result = base.as_object().cloned().unwrap_or_default();
    if let Some(extra) = extra.as_object() {
        result.extend(extra.clone());
    }
    Value::Object(result)
}
fn rounded(value: f64) -> f64 {
    (value + 0.5).floor()
}
fn printer(value: &Value) -> String {
    let value = text(value);
    let value = value.trim();
    if geometry::PRINTER_MODELS.contains(&value) {
        value.into()
    } else if ["6530", "6420", "6330", "6320"].contains(&value) {
        format!("DataFlex {value}(53mm)")
    } else {
        geometry::PRINTER_MODELS[0].into()
    }
}
fn symbol(value: &Value, fallback: &str) -> String {
    let value = text(value);
    let value = value.trim();
    if value.is_empty() {
        fallback.into()
    } else if value.eq_ignore_ascii_case("auto") {
        "Auto".into()
    } else {
        value.to_uppercase()
    }
}
fn dimensions(model: &str) -> (f64, f64) {
    let caps = geometry::known_printer_capabilities(model).unwrap();
    (
        caps.max_image_width as f64 / 100.0,
        caps.max_image_height as f64 / 100.0,
    )
}
fn finite_number(value: &Value) -> Value {
    number_value(number(value))
}
fn number_value(value: f64) -> Value {
    if value.is_finite() {
        json!(value)
    } else {
        json!({"__glyphPresetNumber":if value.is_nan() {"NaN"} else if value.is_sign_positive() {"Infinity"} else {"-Infinity"}})
    }
}
fn fixed_two_positive(value: f64) -> f64 {
    let bits = value.to_bits();
    let exponent = ((bits >> 52) & 0x7ff) as i32 - 1023 - 52;
    let mantissa = ((bits & ((1u64 << 52) - 1)) | (1u64 << 52)) as u128;
    let numerator = mantissa * 100;
    let rounded = if exponent >= 0 {
        numerator << exponent
    } else {
        let denominator = 1u128 << (-exponent);
        (numerator + denominator / 2) / denominator
    };
    rounded as f64 / 100.0
}
fn synchronize_printer(input: &Value, model: &Value) -> Value {
    let mut draft = normalize(input);
    let model = printer(model);
    let (width, max_height) = dimensions(&model);
    let height = number(&draft["base"]["heightMm"]);
    let height = if height.is_finite() && height > 0.0 {
        height
    } else {
        max_height
    };
    draft["base"]["printerModel"] = json!(model);
    draft["base"]["widthMm"] = json!(fixed_two_positive(width));
    draft["base"]["heightMm"] = json!(fixed_two_positive(height.clamp(0.01, max_height)));
    draft
}
fn default_date(generation: &str, days: i32) -> Value {
    json!({"enabled":false,"generation":generation,"format":"dd/MM/yy","separator":".","locale":"en","offset":{"years":0,"months":0,"days":days}})
}
fn default_text(value: &str) -> Value {
    json!({"enabled":false,"generation":"printer-input","defaultValue":value,"maxChars":null})
}

pub fn default_draft() -> Value {
    let model = geometry::PRINTER_MODELS[0];
    let (width, height) = dimensions(model);
    json!({"version":1,"creationKind":null,"base":{"printerModel":model,"printMode":"Continuous","widthMm":width,"heightMm":height},"dataSourceMode":null,
        "partyCode":{"withBoxCounter":false,"gtinFieldName":"GTIN","withWeight":false},"dataMatrix":{"symbolSize":"22X22","snValue":"000000","moduleSize":0.5},
        "fields":{"party":default_text("00000000"),"team":default_text("00"),"rNum":default_text("000"),"productDate":default_date("printer-current",0),
            "expirationDate":default_date("printer-offset",30),"packingDate":default_date("printer-current",0),"time":{"enabled":false,"format":"HH:mm","separator":":"}}})
}

pub fn normalize(raw: &Value) -> Value {
    let defaults = default_draft();
    let mut draft = merge(&defaults, raw);
    draft["base"] = merge(&defaults["base"], &raw["base"]);
    draft["dataMatrix"] = merge(&defaults["dataMatrix"], &raw["dataMatrix"]);
    draft["partyCode"] = json!({"withBoxCounter":raw["partyCode"]["withBoxCounter"]==true,"withWeight":raw["partyCode"]["withWeight"]==true,"gtinFieldName":if raw["partyCode"]["gtinFieldName"]=="GTIN2"{"GTIN2"}else{"GTIN"}});
    let mut fields = Map::new();
    for (key, default) in defaults["fields"].as_object().unwrap() {
        let mut field = merge(default, &raw["fields"][key]);
        if default["offset"].is_object() {
            field["offset"] = merge(&default["offset"], &raw["fields"][key]["offset"]);
        }
        fields.insert(key.clone(), field);
    }
    draft["fields"] = Value::Object(fields);
    draft["base"]["printerModel"] = json!(printer(&draft["base"]["printerModel"]));
    let mode = text(&draft["base"]["printMode"]);
    draft["base"]["printMode"] =
        json!(if ["Intermittent", "Continuous"].contains(&mode.as_str()) {
            mode.as_str()
        } else {
            "Continuous"
        });
    for key in ["widthMm", "heightMm"] {
        draft["base"][key] = finite_number(&draft["base"][key]);
    }
    draft["dataMatrix"]["symbolSize"] = json!(symbol(&draft["dataMatrix"]["symbolSize"], ""));
    draft["dataMatrix"]["snValue"] = json!(if draft["dataSourceMode"] != "party-code"
        && draft["dataMatrix"]["snValue"] == "0000000000000"
    {
        "0000000000000"
    } else {
        "000000"
    });
    draft["dataMatrix"]["moduleSize"] = finite_number(&draft["dataMatrix"]["moduleSize"]);
    if draft["dataSourceMode"] == "server-full" {
        for key in [
            "productDate",
            "expirationDate",
            "packingDate",
            "party",
            "team",
            "rNum",
        ] {
            draft["fields"][key]["generation"] = json!("server");
        }
        draft["fields"]["time"]["enabled"] = json!(false);
    } else if draft["dataSourceMode"] == "server-dm-printer-rest" {
        for key in ["party", "team", "rNum", "packingDate"] {
            draft["fields"][key]["enabled"] = json!(false);
        }
    }
    draft
}

fn issue(code: &str, field: &str, severity: &str, details: Value) -> Value {
    json!({"code":code,"field":field,"severity":severity,"messageKey":format!("builder.validation.{code}"),"details":details})
}
pub fn validate(input: &Value, layout: &Value) -> Vec<Value> {
    let draft = normalize(input);
    let mut issues = Vec::new();
    let mut add = |code, field| issues.push(issue(code, field, "error", Value::Null));
    if !["preset-builder", "empty"].contains(&draft["creationKind"].as_str().unwrap_or("")) {
        add("creationKindRequired", "creationKind");
    }
    if !geometry::PRINTER_MODELS.contains(&draft["base"]["printerModel"].as_str().unwrap_or("")) {
        add("printerRequired", "base.printerModel");
    }
    if !["Intermittent", "Continuous"].contains(&draft["base"]["printMode"].as_str().unwrap_or(""))
    {
        add("printModeRequired", "base.printMode");
    }
    let (max_w, max_h) = dimensions(draft["base"]["printerModel"].as_str().unwrap());
    let (w, h) = (
        number(&draft["base"]["widthMm"]),
        number(&draft["base"]["heightMm"]),
    );
    if !(w > 0.0 && w <= max_w) {
        add("invalidWidth", "base.widthMm");
    }
    if !(h > 0.0 && h <= max_h) {
        add("invalidHeight", "base.heightMm");
    }
    if draft["creationKind"] == "empty" {
        return issues;
    }
    if !["server-full", "server-dm-printer-rest", "party-code"]
        .contains(&draft["dataSourceMode"].as_str().unwrap_or(""))
    {
        add("sourceRequired", "dataSourceMode");
    }
    if !datamatrix::symbols()
        .iter()
        .any(|s| draft["dataMatrix"]["symbolSize"] == s.name)
    {
        add("symbolRequired", "dataMatrix.symbolSize");
    }
    if draft["dataSourceMode"] != "party-code"
        && !["000000", "0000000000000"]
            .contains(&draft["dataMatrix"]["snValue"].as_str().unwrap_or(""))
    {
        add("snRequired", "dataMatrix.snValue");
    }
    if !(number(&draft["dataMatrix"]["moduleSize"]) > 0.0) {
        add("invalidModuleSize", "dataMatrix.moduleSize");
    }
    for key in DATE_KEYS {
        let field = &draft["fields"][key];
        if truthy(&field["enabled"])
            && field["generation"] == "printer-offset"
            && ["years", "months", "days"]
                .iter()
                .any(|key| !number(&field["offset"][key]).is_finite())
        {
            issues.push(issue(
                "offsetRequired",
                &format!("fields.{key}.offset"),
                "error",
                Value::Null,
            ));
        }
    }
    if layout["overflowFieldNames"]
        .as_array()
        .is_some_and(|v| !v.is_empty())
    {
        issues.push(issue(
            "layoutOverflow",
            "layout",
            "error",
            layout["overflowFieldNames"].clone(),
        ));
    }
    issues
}

fn helper_spec(name: &str, party: bool) -> Value {
    let (mode, value, max) = if party {
        match name {
            "C1" => ("fixed", "~101".into(), json!(4)),
            "GTIN" | "GTIN2" => ("user", "0".repeat(14), json!(14)),
            "C2" => ("fixed", "11".into(), json!(2)),
            "PRODUCT_DATE" => ("user", "000000".into(), json!(6)),
            "C3" => ("fixed", "10".into(), json!(2)),
            "SN" => ("user", "000000".into(), Value::Null),
            "C4" => ("fixed", "21".into(), json!(2)),
            "BOX_COUNTER" => ("user", "00000".into(), json!(5)),
            "C5" => ("fixed", "3101".into(), json!(4)),
            "WEIGHT" => ("user", "000000".into(), json!(6)),
            _ => ("fixed", String::new(), Value::Null),
        }
    } else {
        match name {
            "C1" => ("fixed", "~101".into(), json!(4)),
            "GTIN" => ("user", "0".repeat(14), json!(14)),
            "C2" => ("fixed", "21".into(), json!(2)),
            "SN" => ("user", "000000".into(), json!(6)),
            "C3" => ("fixed", "~d02993".into(), json!(7)),
            "KRIPTO" => ("user", "0000".into(), json!(4)),
            "C4" => ("fixed", "~d02992".into(), json!(7)),
            "KRIPTO2" => ("user", "0".repeat(44), json!(44)),
            _ => ("fixed", String::new(), Value::Null),
        }
    };
    json!({"mode":mode,"defaultValue":value,"maxChars":max,"pitch":10})
}
pub fn party_composition(with_box: bool, gtin: &str, weight: bool) -> Value {
    let mut required = vec![
        "C1",
        if gtin == "GTIN" { "GTIN" } else { "GTIN2" },
        "C2",
        "PRODUCT_DATE",
    ];
    if weight {
        required.extend(["C5", "WEIGHT"]);
    }
    required.extend(["C3", "SN"]);
    if with_box {
        required.extend(["C4", "BOX_COUNTER"]);
    }
    let mut fixed = json!({"C1":"~101","C2":"11","C3":"10"});
    if with_box {
        fixed["C4"] = json!("21");
    }
    if weight {
        fixed["C5"] = json!("3101");
    }
    let specs: Map<_, _> = [
        "C1",
        "GTIN",
        "GTIN2",
        "C2",
        "PRODUCT_DATE",
        "C3",
        "SN",
        "C4",
        "BOX_COUNTER",
        "C5",
        "WEIGHT",
    ]
    .into_iter()
    .map(|name| (name.into(), helper_spec(name, true)))
    .collect();
    json!({"requiredSegments":required,"fixedFields":fixed,"helperSpecs":specs})
}
fn normal_composition(symbol_size: &Value) -> Value {
    let size = symbol(symbol_size, "Auto");
    let long = geometry::symbol_dimensions(&size).is_some_and(|(r, c)| r.max(c) >= 32);
    let mut required = vec!["C1", "GTIN", "C2", "SN", "C3", "KRIPTO"];
    if long {
        required.extend(["C4", "KRIPTO2"]);
    }
    let mut result = json!({"requiredSegments":required,"fixedFields":{"C1":"~101","C2":"21","C3":if long{"~d02991"}else{"~d02993"}}});
    if long {
        result["fixedFields"]["C4"] = json!("~d02992");
    } else {
        result["disallowedFields"] = json!(["C4", "KRIPTO2"]);
    }
    result
}
fn helper(name: &str, value: &Value, party: bool, native: bool) -> Value {
    let spec = helper_spec(name, party);
    let mut max = spec["maxChars"].clone();
    if !party && name == "SN" {
        let len = text(value).encode_utf16().count();
        if len == 6 || len == 13 {
            max = json!(len);
        }
    }
    let user = spec["mode"] == "user";
    let mut config = json!({"name":name,"fldType":"FixedText","value":value,"printed":false,"ln":if party&&name=="BOX_COUNTER"{Value::Null}else{json!(1)},
        "pitch":10,"maxChars":max,"xMag":if party{json!(100)}else{Value::Null},"userEntered":user,
        "geom":{"x":0,"y":0,"w":editor::text_width(value,&json!(10),&json!(100)),"h":editor::text_height(&json!(10),&json!(10))}});
    if user {
        config["staticAttr"] = json!("0");
    }
    let mut field = editor::base_field(&config, native);
    if party && name == "SN" {
        field["data"]["mask"] = json!("0-9,A-Z,a-z");
    }
    field
}
fn helpers(config: &Value, party: Option<&Value>, native: bool) -> Vec<Value> {
    let composition = party
        .cloned()
        .unwrap_or_else(|| normal_composition(&config["symbolSize"]));
    composition["requiredSegments"]
        .as_array()
        .unwrap()
        .iter()
        .map(|name| {
            let name = name.as_str().unwrap();
            let value = if party.is_some() {
                helper_spec(name, true)["defaultValue"].clone()
            } else if name == "SN" {
                config["snValue"].clone()
            } else {
                composition["fixedFields"]
                    .get(name)
                    .cloned()
                    .unwrap_or_else(|| helper_spec(name, false)["defaultValue"].clone())
            };
            helper(name, &value, party.is_some(), native)
        })
        .collect()
}
fn matrix(
    config: &Value,
    fields: &[Value],
    composition: Option<&Value>,
    native: bool,
) -> Result<Value> {
    let composition = composition
        .cloned()
        .unwrap_or_else(|| normal_composition(&config["symbolSize"]));
    let mut payload = String::new();
    let segments: Vec<_> = composition["requiredSegments"]
        .as_array()
        .unwrap()
        .iter()
        .enumerate()
        .map(|(index, name)| {
            let value = fields
                .iter()
                .rev()
                .find(|field| &field["name"] == name)
                .map(calculated_data::stored_text)
                .unwrap_or_default();
            let value = String::from_utf16_lossy(&value);
            payload.push_str(&value);
            json!({"index":index,"srcField":name,"defaultValue":value,"dataType":5})
        })
        .collect();
    let mut index = 0;
    while fields
        .iter()
        .any(|field| field["name"] == format!("Field{index:02}"))
    {
        index += 1;
    }
    let mut result = editor::base_field(
        &json!({"name":format!("Field{index:02}"),"fldType":"Barcode","ln":1,"printed":true,"geom":{"x":0,"y":0,"w":1200,"h":1200},
        "barcode":{"clsid":"{7A4AA4CF-F5CD-11D4-8DAE-0050DAFE8A9F}","quietMargin":0,"bcH":null,
            "dataMatrix":{"moduleSize":config["moduleSize"],"symbolSize":config["symbolSize"],"segments":segments,"structureDirty":true}}}),
        native,
    );
    result["calcData"] = json!(payload);
    let tokens = datamatrix::tokenize(&payload);
    let size = dm_geometry::dispatch("size", &json!({"field":result,"tokens":tokens}))?;
    if !size.is_null() {
        result["barcode"]["dataMatrix"]["moduleSize"] = size["moduleSize"].clone();
        result["geom"]["w"] = json!(rounded(number(&size["w"]) * 100.0));
        result["geom"]["h"] = json!(rounded(number(&size["h"]) * 100.0));
    }
    result["barcode"]["bcH"] =
        dm_geometry::dispatch("bch", &json!({"field":result,"tokens":tokens}))?;
    Ok(result)
}
fn now(args: &Value) -> Result<DateParts> {
    serde_json::from_value(args["now"].clone())
        .map_err(|e| format!("Preset generation requires local date components: {e}"))
}
fn date_offset(name: &str, offset: &Value, _now: DateParts) -> Value {
    let mut normalized = Map::new();
    for (key, source) in [("y", "years"), ("m", "months"), ("d", "days")] {
        let value = number(&offset[source]);
        normalized.insert(
            key.into(),
            number_value(if value.is_nan() || value == 0.0 {
                0.0
            } else {
                value
            }),
        );
    }
    let normalized = Value::Object(normalized);
    // The host supplies local Date setters through editorDynamic, preserving
    // skipped civil days, DST and JavaScript TimeClip behavior.
    json!({"sourceName":null,"name":format!("{name}_OFFSET"),"default":normalized,"current":null})
}
fn template_format(config: &Value, time: bool) -> String {
    let default = if time { "HH:mm" } else { "dd/MM/yy" };
    let format = if truthy(&config["format"]) {
        text(&config["format"])
    } else {
        default.into()
    }
    .replace('\'', "");
    let pattern = if time {
        "HH|hh|h|mm|m|ss|s"
    } else {
        "yyyy|yy|MMM|MM|dd"
    };
    let regex = regex::Regex::new(pattern).unwrap();
    let tokens: Vec<_> = regex.find_iter(&format).map(|m| m.as_str()).collect();
    let separator = config
        .get("separator")
        .filter(|v| !v.is_null())
        .map(text)
        .unwrap_or_else(|| if time { ":".into() } else { ".".into() });
    tokens.join(&if separator.is_empty() {
        String::new()
    } else {
        format!("'{separator}'")
    })
}
fn catalog_value(name: &str) -> Option<&'static str> {
    match name {
        "PRODUCT_DATE" | "PACKING_DATE" | "EXPIRATION_DATE" => Some("0000000000"),
        "PARTY" => Some("00000000"),
        "TEAM" => Some("00"),
        "R_NUM" => Some("000"),
        _ => None,
    }
}
fn additional(
    key: &str,
    name: &str,
    config: &Value,
    mode: &str,
    now: DateParts,
    native: bool,
) -> (Value, Option<Value>) {
    let mut definition = json!({"name":name,"printed":true,"ln":1});
    let mut offset = None;
    if key == "time" {
        definition["fldType"] = json!("TimeText");
        definition["value"] = json!(template_format(config, true));
    } else if DATE_KEYS.contains(&key)
        && mode == "server-dm-printer-rest"
        && ["printer-offset", "printer-current"]
            .contains(&config["generation"].as_str().unwrap_or(""))
    {
        definition["fldType"] = json!(if config["generation"] == "printer-offset" {
            "OffsetDateText"
        } else {
            "DateText"
        });
        definition["value"] = json!(template_format(config, false));
        definition["dateLocale"] = if truthy(&config["locale"]) {
            config["locale"].clone()
        } else {
            json!("en")
        };
        if config["generation"] == "printer-offset" {
            let value = date_offset(name, &config["offset"], now);
            definition["offsetRef"] = value["name"].clone();
            offset = Some(value);
        }
    } else {
        definition["fldType"] = json!("FixedText");
        definition["userEntered"] = json!(true);
        definition["staticAttr"] = json!("0");
        definition["value"] = catalog_value(name).map(|v| json!(v)).unwrap_or_else(|| {
            if truthy(&config["defaultValue"]) {
                config["defaultValue"].clone()
            } else {
                json!("")
            }
        });
        definition["maxChars"] = config["maxChars"].clone();
    }
    (editor::base_field(&definition, native), offset)
}
fn available(key: &str, mode: &str) -> bool {
    if mode == "server-dm-printer-rest" {
        ["productDate", "expirationDate", "time"].contains(&key)
    } else {
        key != "time"
    }
}
fn field_name<'a>(key: &str, mode: &str, fallback: &'a str) -> &'a str {
    if mode == "server-dm-printer-rest" {
        match key {
            "productDate" => "PROD_DATE",
            "expirationDate" => "EXP_DATE",
            _ => fallback,
        }
    } else {
        fallback
    }
}
fn generated_model(args: &Value) -> Result<Value> {
    let draft = normalize(&args["input"]);
    let issues = validate(&draft, &Value::Null);
    if !issues.is_empty() {
        return Ok(
            json!({"ok":false,"draft":draft,"issues":issues,"warnings":[],"fields":[],"dateOffsets":[],"layout":null,"xml":""}),
        );
    }
    let native = args["nativeFonts"] == true;
    let mode = draft["dataSourceMode"].as_str().unwrap_or("");
    let party = mode == "party-code";
    let composition = party.then(|| {
        party_composition(
            draft["partyCode"]["withBoxCounter"] == true,
            draft["partyCode"]["gtinFieldName"]
                .as_str()
                .unwrap_or("GTIN"),
            draft["partyCode"]["withWeight"] == true,
        )
    });
    let mut helper_fields = helpers(&draft["dataMatrix"], composition.as_ref(), native);
    let dm = matrix(
        &draft["dataMatrix"],
        &helper_fields,
        composition.as_ref(),
        native,
    )?;
    if party && truthy(&draft["fields"]["productDate"]["enabled"]) {
        if let Some(field) = helper_fields
            .iter_mut()
            .find(|f| f["name"] == "PRODUCT_DATE")
        {
            field["printed"] = json!(true);
        }
    }
    let mut fields = vec![dm];
    let mut offsets = Vec::new();
    for (key, name) in FIELD_ORDER {
        if available(key, mode)
            && truthy(&draft["fields"][key]["enabled"])
            && !(party && key == "productDate")
        {
            let (field, offset) = additional(
                key,
                field_name(key, mode, name),
                &draft["fields"][key],
                mode,
                now(args)?,
                native,
            );
            fields.push(field);
            if let Some(offset) = offset {
                offsets.push(offset);
            }
        }
    }
    fields.extend(helper_fields);
    Ok(json!({"draft":draft,"issues":[],"warnings":[],"fields":fields,"dateOffsets":offsets}))
}

fn generate(args: &Value) -> Result<Value> {
    let mut model = generated_model(args)?;
    if model.get("ok") == Some(&Value::Bool(false)) {
        return Ok(model);
    }
    if !model["dateOffsets"].as_array().unwrap().is_empty() {
        let Some(currents) = args["dateCurrents"].as_array() else {
            return Ok(json!({"request":{"kind":"dateCurrents","offsets":model["dateOffsets"]}}));
        };
        for (index, offset) in model["dateOffsets"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .enumerate()
        {
            offset["current"] = currents
                .get(index)
                .cloned()
                .ok_or("Missing local DateOffset current")?;
        }
    }
    let fields = model["fields"].as_array().unwrap();
    let layouts = args["layouts"].as_array().cloned().unwrap_or_default();
    let request_layout = |options: Value| json!({"request":{"kind":"layout","config":model["draft"]["base"],"fields":fields,"options":options}});
    if layouts.is_empty() {
        return Ok(request_layout(json!({})));
    }
    let printed_text: Vec<_> = fields
        .iter()
        .filter(|field| truthy(&field["printed"]) && !truthy(&field["barcode"]["dataMatrix"]))
        .collect();
    let mut chosen = layouts[0].clone();
    if chosen["overflowFieldNames"]
        .as_array()
        .is_some_and(|values| !values.is_empty())
        && !printed_text.is_empty()
    {
        let base_pitches: Map<_, _> = printed_text
            .iter()
            .map(|field| {
                (
                    text(&field["name"]),
                    editor::effective_pitch(field, &json!(10)),
                )
            })
            .collect();
        let max_pitch = base_pitches
            .values()
            .map(number)
            .fold(f64::NEG_INFINITY, f64::max);
        let mut index = 1;
        let mut pitch = max_pitch - 1.0;
        while pitch >= 1.0 {
            if index >= layouts.len() {
                return Ok(request_layout(
                    json!({"adaptive":true,"scale":pitch/max_pitch,"basePitches":base_pitches}),
                ));
            }
            chosen = layouts[index].clone();
            if chosen["overflowFieldNames"]
                .as_array()
                .is_some_and(Vec::is_empty)
            {
                break;
            }
            index += 1;
            pitch -= 1.0;
        }
    }
    for field in model["fields"].as_array_mut().unwrap() {
        let name = text(&field["name"]);
        if let Some(geom) = chosen["geometryByFieldName"].get(&name) {
            field["geom"] = geom.clone();
        }
        if let Some(pitch) = chosen["pitchByFieldName"]
            .get(&name)
            .filter(|v| !v.is_null())
        {
            if truthy(&field["text"]) {
                field["text"]["pitch"] = pitch.clone();
            }
        }
    }
    if args["hasHiddenPacking"] == true {
        if !args["hiddenPacking"].is_object() {
            return Ok(
                json!({"request":{"kind":"hiddenPacking","fields":model["fields"],"canvasWidthInternal":rounded(number(&model["draft"]["base"]["widthMm"])*100.0)}}),
            );
        }
        model["fields"] = args["hiddenPacking"]["fields"].clone();
        chosen["hiddenPacking"] =
            json!({"placedCount":args["hiddenPacking"]["placedCount"],"failedFieldNames":[]});
    }
    if !args["xml"].is_string() {
        return Ok(json!({"request":{"kind":"emptyXml","base":model["draft"]["base"]}}));
    }
    let issues = validate(&model["draft"], &chosen);
    let warnings: Vec<_> = issues
        .iter()
        .filter(|issue| issue["severity"] == "warning")
        .cloned()
        .collect();
    model["ok"] = json!(!issues.iter().any(|issue| issue["severity"] == "error"));
    model["issues"] = json!(issues);
    model["warnings"] = json!(warnings);
    model["layout"] = chosen;
    model["xml"] = args["xml"].clone();
    Ok(model)
}

pub fn dispatch(method: &str, args: &Value) -> Result<Value> {
    match method {
        "default" => Ok(default_draft()),
        "normalize" => Ok(normalize(&args["input"])),
        "validate" => Ok(json!(validate(&args["input"], &args["layout"]))),
        "synchronizePrinter" => Ok(synchronize_printer(&args["input"], &args["printerModel"])),
        "fieldAvailable" => Ok(json!(available(
            &text(&args["key"]),
            &text(&args["sourceMode"])
        ))),
        "fieldName" => Ok(json!(field_name(
            &text(&args["key"]),
            &text(&args["sourceMode"]),
            &text(&args["fallbackName"])
        ))),
        "issue" => Ok(issue(
            &text(&args["code"]),
            &text(&args["field"]),
            args["severity"].as_str().unwrap_or("error"),
            args["details"].clone(),
        )),
        "partyComposition" => Ok(party_composition(
            truthy(&args["withBoxCounter"]),
            args["gtinFieldName"].as_str().unwrap_or("GTIN2"),
            truthy(&args["withWeight"]),
        )),
        "helper" => Ok(helper(
            &text(&args["name"]),
            &args["value"],
            false,
            args["nativeFonts"] == true,
        )),
        "helpers" => Ok(json!(helpers(
            &args["config"],
            None,
            args["nativeFonts"] == true
        ))),
        "partyHelpers" => {
            let composition = party_composition(
                truthy(&args["withBoxCounter"]),
                args["gtinFieldName"].as_str().unwrap_or("GTIN2"),
                truthy(&args["withWeight"]),
            );
            Ok(json!(helpers(
                &Value::Null,
                Some(&composition),
                args["nativeFonts"] == true
            )))
        }
        "matrix" => matrix(
            &args["config"],
            args["fields"].as_array().ok_or("Expected helper fields.")?,
            args.get("composition").filter(|v| !v.is_null()),
            args["nativeFonts"] == true,
        ),
        "dateOffset" => Ok(date_offset(
            &text(&args["fieldName"]),
            &args["offset"],
            now(args)?,
        )),
        "additional" => {
            let (field, offset) = additional(
                &text(&args["key"]),
                &text(&args["name"]),
                &args["config"],
                &text(&args["sourceMode"]),
                now(args)?,
                args["nativeFonts"] == true,
            );
            Ok(json!({"field":field,"offset":offset}))
        }
        "generateModel" => generated_model(args),
        "generate" => generate(args),
        _ => Err(format!("Unknown preset recipe operation: {method}")),
    }
}
