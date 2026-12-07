//! Template wizard decisions, independent of DOM, animations and translation.
use serde_json::{json, Map, Value};
const FIELDS: [&str; 7] = ["productDate", "expirationDate", "party", "team", "rNum", "packingDate", "time"];
const DATES: [&str; 3] = ["productDate", "expirationDate", "packingDate"];
fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false, Value::Bool(v) => *v,
        Value::Number(v) => v.as_f64().is_some_and(|v| v != 0.0),
        Value::String(v) => !v.is_empty(), _ => true,
    }
}
fn numeric(v: &Value) -> f64 {
    v.as_f64().unwrap_or_else(|| match v.as_str() {
        Some("Infinity") => f64::INFINITY, Some("-Infinity") => f64::NEG_INFINITY, _ => f64::NAN,
    })
}
pub fn dispatch(method: &str, args: &Value) -> Result<Value, String> {
    let draft = &args["draft"];
    match method {
        "controls" => {
            let party = draft["dataSourceMode"] == "party-code";
            let server = draft["dataSourceMode"] == "server-full" || party;
            let mut fields = Map::new();
            let mut total = 0;
            let mut selected = 0;
            for key in FIELDS {
                let available = crate::preset_recipe::dispatch("fieldAvailable", &json!({"key":key,"sourceMode":draft["dataSourceMode"]}))? == true;
                fields.insert(key.into(), json!({"available":available}));
                if available { total += 1; if truthy(&draft["fields"][key]["enabled"]) { selected += 1; } }
            }
            let mut dates = Map::new();
            for key in DATES {
                let value = args["generations"][key].as_str().unwrap_or("");
                let generation = if value == "printer-current" || value == "printer-offset" { value }
                    else if key == "expirationDate" { "printer-offset" } else { "printer-current" };
                let visible = truthy(&draft["fields"][key]["enabled"]) && !server;
                dates.insert(key.into(), json!({"generation":generation,"settingsVisible":visible,
                    "offsetVisible":visible && args["generations"].get(key).is_some() && generation == "printer-offset"}));
            }
            Ok(json!({"partyCode":party,"fields":fields,"dates":dates,"selected":selected,"total":total}))
        }
        "step" => {
            // The host performs summary rendering only when explicitly requested.
            let step = args["step"].as_f64();
            let valid = match step {
                Some(0.0) => truthy(&draft["creationKind"]),
                Some(1.0) => {
                    let width = numeric(&draft["base"]["widthMm"]);
                    let height = numeric(&draft["base"]["heightMm"]);
                    width > 0.0 && width <= numeric(&args["maxWidthMm"]) && height > 0.0 && height <= numeric(&args["maxHeightMm"])
                }
                Some(2.0) => truthy(&draft["dataSourceMode"]),
                Some(3.0) => args["knownSymbol"] == true && numeric(&draft["dataMatrix"]["moduleSize"]) > 0.0,
                Some(5.0) => return Ok(json!({"renderSummary":true})),
                _ => true,
            };
            Ok(json!({"valid":valid,"renderSummary":false}))
        }
        _ => Err(format!("Unknown wizard rule: {method}")),
    }
}
