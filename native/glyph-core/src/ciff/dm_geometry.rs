//! DataMatrix module/symbol geometry shared by save and canvas callers.
use super::{
    datamatrix::{self, Token},
    geometry,
    lossless::{js_number, js_string, nonnull},
};
use serde_json::{json, Value};
type Result<T> = std::result::Result<T, String>;
const NEED_TOKENS: &str = "__GLYPH_NEEDS_DM_TOKENS__";
fn parse(value: Option<&Value>) -> Option<f64> {
    value
        .filter(|v| !v.is_null())
        .and_then(|v| geometry::parse_module_size(&js_string(v)))
}
pub fn normalize(value: Option<&Value>) -> f64 {
    let size = parse(value).unwrap_or(0.5).clamp(0.08, 5.0);
    let mut nearest = 0.08;
    let mut best = (nearest - size).abs();
    for index in 1..=60 {
        let option = (index as f64 / 12.0 * 100.0).round() / 100.0;
        let delta = (option - size).abs();
        if delta < best {
            nearest = option;
            best = delta;
        }
    }
    nearest
}
fn dots(value: Option<&Value>) -> Option<usize> {
    let value = parse(value)?;
    (1..=60)
        .find(|&index| (((index as f64 / 12.0 * 100.0).round() / 100.0) - value).abs() < 0.000001)
}
fn quiet(field: &Value) -> f64 {
    let q = nonnull(&field["barcode"], "quietMargin")
        .map(js_number)
        .unwrap_or(0.0);
    if !q.is_finite() || q <= 0.0 {
        0.0
    } else {
        (q + 0.5).floor()
    }
}
fn dimensions(value: Option<&Value>) -> Option<Value> {
    let name = value
        .filter(|v| !v.is_null())
        .map(js_string)
        .unwrap_or_default();
    geometry::symbol_dimensions(&name).map(
        |(rows, cols)| json!({"name":format!("{rows}X{cols}"),"symbolRows":rows,"symbolCols":cols}),
    )
}
struct Context<'a> {
    field: &'a Value,
    module: Option<&'a Value>,
    tokens: Option<Vec<Token>>,
}
impl Context<'_> {
    fn symbol(&self) -> Result<Option<Value>> {
        if self.field["barcode"]["dataMatrix"].is_null() {
            return Ok(None);
        }
        let tokens = self.tokens.as_ref().ok_or(NEED_TOKENS)?;
        let words = datamatrix::encode_ascii(tokens);
        let name = nonnull(&self.field["barcode"]["dataMatrix"], "symbolSize")
            .map(js_string)
            .unwrap_or_default();
        Ok(datamatrix::resolve_symbol(&name, words.len())
            .map(|s| json!(s))
            .or_else(|| dimensions(Some(&json!(name)))))
    }
    fn total(&self) -> Result<Option<Value>> {
        Ok(self.symbol()?.map(|symbol|json!({"cols":symbol["symbolCols"].as_f64().unwrap()+quiet(self.field)*2.0,"rows":symbol["symbolRows"].as_f64().unwrap()+quiet(self.field)*2.0,"symbolInfo":symbol})))
    }
    fn inferred(&self) -> Result<Option<f64>> {
        let Some(total) = self.total()? else {
            return Ok(None);
        };
        let mut values = Vec::new();
        for (axis, key) in [("w", "cols"), ("h", "rows")] {
            let total = total[key].as_f64().unwrap();
            let size = nonnull(&self.field["geom"], axis)
                .map(js_number)
                .unwrap_or(0.0)
                / 100.0
                / total;
            if size.is_finite() && size > 0.0 {
                values.push(size);
            }
        }
        Ok((!values.is_empty()).then(|| {
            normalize(Some(&json!(
                values.iter().sum::<f64>() / values.len() as f64
            )))
        }))
    }
    fn effective(&self) -> Result<Option<f64>> {
        if let Some(module) = self.module.filter(|v| !v.is_null() && *v != "") {
            return Ok(parse(Some(module)));
        }
        if let Some(module) =
            nonnull(&self.field["barcode"]["dataMatrix"], "moduleSize").filter(|v| *v != "")
        {
            return Ok(parse(Some(module)));
        }
        Ok(Some(self.inferred()?.unwrap_or(0.5)))
    }
    fn bch(&self) -> Result<Option<f64>> {
        if self.field["fldType"] != "Barcode" || self.field["barcode"]["dataMatrix"].is_null() {
            return Ok(None);
        }
        let explicit = dimensions(self.field["barcode"]["dataMatrix"].get("symbolSize"));
        let rows = if let Some(explicit) = explicit {
            explicit["symbolRows"].as_f64()
        } else {
            self.symbol()?.and_then(|s| s["symbolRows"].as_f64())
        };
        let module = self.effective()?;
        Ok(rows
            .zip(module)
            .filter(|(r, m)| r.is_finite() && *r > 0.0 && m.is_finite() && *m > 0.0)
            .map(|(r, m)| (r * m * 100.0 + 0.5).floor()))
    }
    fn size(&self) -> Result<Option<Value>> {
        let Some(total) = self.total()? else {
            return Ok(None);
        };
        let Some(module) = self.effective()? else {
            return Ok(None);
        };
        let count = dots(Some(&json!(module)));
        let geometry = count.map(|dots| dots as f64 / 12.0).unwrap_or(module);
        if !geometry.is_finite() || geometry <= 0.0 {
            return Ok(None);
        }
        Ok(Some(
            json!({"w":total["cols"].as_f64().unwrap()*geometry,"h":total["rows"].as_f64().unwrap()*geometry,"moduleSize":module,"geometryModuleSize":geometry,"moduleDots":count,"symbolInfo":total["symbolInfo"]}),
        ))
    }
}
pub fn dispatch(method: &str, args: &Value) -> Result<Value> {
    let context = Context {
        field: &args["field"],
        module: args.get("moduleSize"),
        tokens: args
            .get("tokens")
            .map(|v| serde_json::from_value(v.clone()).map_err(|e| e.to_string()))
            .transpose()?,
    };
    let run = || -> Result<Value> {
        Ok(match method {
            "parse" => parse(args.get("value"))
                .map(|v| json!(v))
                .unwrap_or_else(|| args.get("fallback").cloned().unwrap_or(Value::Null)),
            "normalize" => json!(normalize(args.get("value"))),
            "format" => json!(format!("{:.2}", normalize(args.get("value")))),
            "dots" => json!(dots(args.get("value"))),
            "geometryModule" => json!(parse(args.get("value")).map(|value| dots(Some(&json!(
                value
            )))
            .map(|d| d as f64 / 12.0)
            .unwrap_or(value))),
            "serialize" => json!(super::counter::number_string(
                (parse(args.get("value")).unwrap_or(0.5) * 100.0 + 0.5).floor()
            )),
            "dimensions" => json!(dimensions(args.get("value"))),
            "quiet" => json!(quiet(context.field)),
            "symbol" => json!(context.symbol()?),
            "total" => json!(context.total()?),
            "inferred" => json!(context.inferred()?),
            "effective" => json!(context.effective()?),
            "size" => json!(context.size()?),
            "bch" => json!(context.bch()?),
            "resolveBcH" => {
                if let Some(raw) = nonnull(&context.field["barcode"], "bcH") {
                    let value = js_number(raw);
                    if js_string(raw).trim().is_empty() || !value.is_finite() {
                        return Err(format!(
                            "DataMatrix \"{}\" has an invalid BcH value.",
                            context.field["name"].as_str().unwrap_or("")
                        ));
                    }
                    json!((value + 0.5).floor())
                } else {
                    json!(context.bch()?.ok_or_else(|| format!(
                        "DataMatrix \"{}\" requires a calculable BcH value.",
                        context.field["name"].as_str().unwrap_or("")
                    ))?)
                }
            }
            _ => return Err(format!("Unknown DataMatrix geometry operation: {method}")),
        })
    };
    match run() {
        Err(error) if error == NEED_TOKENS => Ok(json!({"needsTokens":true})),
        result => result,
    }
}
