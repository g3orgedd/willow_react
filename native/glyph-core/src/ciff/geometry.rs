use serde::{Deserialize, Serialize};

pub const PRINTER_MODELS: [&str; 10] = [
    "DataFlex 6530(53mm)",
    "DataFlex 6530(107mm)",
    "DataFlex 6420(53mm)",
    "DataFlex 6420(107mm)",
    "DataFlex 6330(32mm)",
    "DataFlex 6330(53mm)",
    "DataFlex 6320(32mm)",
    "DataFlex 6320(53mm)",
    "DataFlex 6230(32mm)",
    "DataFlex 6210(32mm)",
];

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PrinterCapabilities {
    pub max_image_width: u64,
    pub max_image_height: u64,
    pub x_res: f64,
    pub y_res: f64,
}

/// Exact known profiles only. Unknown models must retain their source resolution.
pub fn known_printer_capabilities(model: &str) -> Option<PrinterCapabilities> {
    let model = model.trim();
    if !PRINTER_MODELS.contains(&model) {
        return None;
    }
    let width = if model.ends_with("(32mm)") {
        3200
    } else if model.ends_with("(107mm)") {
        10667
    } else {
        5333
    };
    let resolution = if model == "DataFlex 6230(32mm)" {
        0.08
    } else {
        0.12
    };
    Some(PrinterCapabilities {
        max_image_width: width,
        max_image_height: 7500,
        x_res: resolution,
        y_res: resolution,
    })
}

/// JS Number.isSafeInteger limits are part of the old file import contract.
pub fn parse_dimension(value: &str) -> Option<u64> {
    let value = value.trim();
    if value.is_empty() || !value.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    value
        .parse::<u64>()
        .ok()
        .filter(|v| *v <= 9_007_199_254_740_991)
}

pub fn parse_measurement_units(value: &str) -> Option<u8> {
    match value.trim().to_ascii_lowercase().as_str() {
        "" | "hmm" | "0" => Some(0),
        "dots" | "1" => Some(1),
        _ => None,
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Dimensions {
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Default)]
pub struct Geometry {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

fn default_printed() -> bool {
    true
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BoundsField {
    #[serde(default = "default_printed")]
    pub printed: bool,
    pub geom: Geometry,
    #[serde(default)]
    pub orientation: i32,
    #[serde(default)]
    pub fld_type: String,
    #[serde(default)]
    pub barcode: Option<BoundsBarcode>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BoundsBarcode {
    pub native_type: Option<i32>,
}

/// ClariSoft aggregate uses displayed fields, positive right/bottom extents and
/// a native RSS height adjustment before applying a quarter turn.
pub fn calculate_image_bounds(fields: &[BoundsField]) -> Dimensions {
    let mut result = Dimensions::default();
    for field in fields.iter().filter(|f| f.printed) {
        let g = field.geom;
        if ![g.x, g.y, g.w, g.h].iter().all(|v| v.is_finite()) {
            continue;
        }
        let mut height = g.h;
        if field.fld_type == "Barcode"
            && field
                .barcode
                .as_ref()
                .and_then(|b| b.native_type)
                .is_some_and(|t| (10..=14).contains(&t))
        {
            height += 1000.0;
        }
        let (w, h) = if field.orientation == 90 || field.orientation == 270 {
            (height, g.w)
        } else {
            (g.w, height)
        };
        result.width = result.width.max(g.x + w);
        result.height = result.height.max(g.y + h);
    }
    result
}

/// MaxImage* is the saved document area. Literal zero is not missing.
pub fn workspace_dimensions(
    width: u64,
    height: u64,
    max_width: Option<u64>,
    max_height: Option<u64>,
) -> (u64, u64) {
    (max_width.unwrap_or(width), max_height.unwrap_or(height))
}

/// parseFloat semantics retained for module values used by older templates.
pub fn parse_module_size(value: &str) -> Option<f64> {
    let value = value.trim();
    let mut end = 0;
    for (offset, character) in value.char_indices() {
        if !matches!(character, '0'..='9' | '+' | '-' | '.' | 'e' | 'E') {
            break;
        }
        end = offset + character.len_utf8();
    }
    while end > 0 {
        if let Ok(number) = value[..end].parse::<f64>() {
            return (number.is_finite() && number > 0.0).then_some(if number > 5.0 {
                number / 100.0
            } else {
                number
            });
        }
        end -= 1;
    }
    None
}

pub fn symbol_dimensions(value: &str) -> Option<(u64, u64)> {
    let upper = value.trim().to_ascii_uppercase();
    let (rows, cols) = upper.split_once('X')?;
    if !rows.bytes().all(|b| b.is_ascii_digit()) || !cols.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let rows = parse_dimension(rows)?;
    let cols = parse_dimension(cols)?;
    (rows > 0 && cols > 0).then_some((rows, cols))
}

/// BcH uses symbol rows and the stored internal module size, never field H or
/// quiet zones. Auto symbols must be resolved by the encoder first.
pub fn calculate_datamatrix_bch(symbol: &str, module_size: &str) -> Option<f64> {
    let (rows, _) = symbol_dimensions(symbol)?;
    let size = parse_module_size(module_size)?;
    let result = (rows as f64 * size * 100.0 + 0.5).floor();
    result.is_finite().then_some(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn source_dimensions_and_unknown_printers_are_not_rewritten() {
        assert_eq!(workspace_dimensions(3100, 2200, Some(0), None), (0, 2200));
        assert_eq!(
            known_printer_capabilities("DataFlex 6230(32mm)")
                .unwrap()
                .x_res,
            0.08
        );
        assert!(known_printer_capabilities("Future printer(53mm)").is_none());
        assert!(parse_dimension("-1").is_none());
        assert!(parse_dimension("9007199254740992").is_none());
    }
    #[test]
    fn bch_uses_internal_module_not_quantized_geometry() {
        assert_eq!(calculate_datamatrix_bch("22X22", "33"), Some(726.0));
        assert_eq!(calculate_datamatrix_bch("22X22", "0.33"), Some(726.0));
        assert_eq!(calculate_datamatrix_bch("Auto", "0.33"), None);
    }
    #[test]
    fn rss_rotation_hidden_and_negative_extents() {
        let mut field = BoundsField {
            printed: true,
            geom: Geometry {
                x: 20.0,
                y: 30.0,
                w: 100.0,
                h: 200.0,
            },
            orientation: 90,
            fld_type: "Barcode".into(),
            barcode: Some(BoundsBarcode {
                native_type: Some(10),
            }),
        };
        assert_eq!(
            calculate_image_bounds(&[field.clone()]),
            Dimensions {
                width: 1220.0,
                height: 130.0
            }
        );
        field.printed = false;
        assert_eq!(calculate_image_bounds(&[field]), Dimensions::default());
    }
}
