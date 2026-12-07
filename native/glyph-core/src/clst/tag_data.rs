use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Selection {
    pub selectable_count: usize,
    pub selected_field_index: i32,
    pub selected_field_indices: Vec<usize>,
    pub attempts: Option<usize>,
    pub mask: u32,
    pub mask_hex: String,
}

pub fn random_index_from_tick(tick: u32, bound: usize) -> Result<usize, String> {
    if bound == 0 {
        return Err("ClSt random bound must be positive.".into());
    }
    let seeded = tick.wrapping_mul(0x343fd).wrapping_add(0x269ec3);
    Ok((((seeded >> 16) & 0x7fff) as usize) % bound)
}

pub fn selected_field_indices(mask: u32) -> Vec<usize> {
    (0..32)
        .filter(|&index| mask & (1u32 << index) != 0)
        .collect()
}

pub fn validate_mask(mask: u32, field_count: usize) -> Result<u32, String> {
    if field_count < 32 && u64::from(mask) >= (1u64 << field_count) {
        return Err("ClSt mask selects fields outside the first 32 entries.".into());
    }
    if field_count > 0 && (mask == 0 || mask.count_ones() > 3) {
        return Err("Native ClSt selection requires one to three set bits.".into());
    }
    Ok(mask)
}

pub fn parse_mask(value: &serde_json::Value) -> Result<u32, String> {
    match value {
        serde_json::Value::String(value) => {
            if value.is_empty() || value.len() > 8 || !value.bytes().all(|c| c.is_ascii_hexdigit())
            {
                return Err("ClSt mask must contain one to eight hexadecimal digits.".into());
            }
            u32::from_str_radix(value, 16).map_err(|error| error.to_string())
        }
        _ => value
            .as_u64()
            .filter(|&number| number <= u32::MAX as u64)
            .map(|number| number as u32)
            .ok_or_else(|| "ClSt mask must be an unsigned 32-bit integer.".into()),
    }
}

pub fn create_selection(
    field_count: usize,
    explicit_mask: Option<u32>,
    mut next_mod: impl FnMut(usize) -> Result<usize, String>,
) -> Result<Selection, String> {
    let selectable_count = field_count.min(32);
    let mut mask = 0;
    let attempts;
    if let Some(explicit) = explicit_mask {
        mask = validate_mask(explicit, field_count)?;
        attempts = None;
    } else if field_count != 0 {
        let mut draw = |bound| {
            let value = next_mod(bound)?;
            if value >= bound {
                Err("ClSt nextMod returned an invalid index.".to_string())
            } else {
                Ok(value)
            }
        };
        let count = 1 + draw(field_count.min(3))?;
        for _ in 0..count {
            mask |= 1u32 << draw(selectable_count)?;
        }
        attempts = Some(count);
    } else {
        attempts = Some(0);
    }
    let selected_field_indices = selected_field_indices(mask);
    Ok(Selection {
        selectable_count,
        selected_field_index: selected_field_indices
            .first()
            .map(|&i| i as i32)
            .unwrap_or(-1),
        selected_field_indices,
        attempts,
        mask,
        mask_hex: format!("{mask:08X}"),
    })
}

/// Calls the provider on every draw, including repeated field selections.
pub fn select_with_ticks(
    field_count: usize,
    mask: Option<u32>,
    ticks: &[u32],
) -> Result<Selection, String> {
    let mut index = 0;
    create_selection(field_count, mask, |bound| {
        let tick = ticks
            .get(index)
            .ok_or("Not enough ClSt tickCounts for native RNG calls.")?;
        index += 1;
        random_index_from_tick(*tick, bound)
    })
}

pub fn build_tag_data(values: &[Option<Vec<u16>>], mask: u32) -> Option<Vec<u16>> {
    let mut result = Vec::new();
    for (index, value) in values.iter().take(32).enumerate() {
        if mask & (1u32 << index) != 0 {
            result.extend(value.as_ref()?);
        }
    }
    result.truncate(20);
    Some(result)
}
