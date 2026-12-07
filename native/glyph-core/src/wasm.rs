//! Small synchronous ABI: JSON only, no JS interpreter or generated glue.
use serde_json::{json, Value};
const MAX_BYTES: usize = 256 * 1024 * 1024;

#[no_mangle]
pub extern "C" fn glyph_alloc(len: usize) -> *mut u8 {
    if len == 0 || len > MAX_BYTES {
        return std::ptr::null_mut();
    }
    Box::into_raw(vec![0u8; len].into_boxed_slice()) as *mut u8
}

#[no_mangle]
pub unsafe extern "C" fn glyph_dealloc(ptr: *mut u8, len: usize) {
    if !ptr.is_null() && len != 0 {
        drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)));
    }
}

#[no_mangle]
pub unsafe extern "C" fn glyph_call(ptr: *const u8, len: usize) -> u64 {
    let result = if ptr.is_null() || len == 0 || len > MAX_BYTES {
        Err("Invalid request allocation".to_string())
    } else {
        serde_json::from_slice::<Value>(std::slice::from_raw_parts(ptr, len))
            .map_err(|e| format!("Invalid JSON: {e}"))
            .and_then(|request| {
                let method = request
                    .get("method")
                    .and_then(Value::as_str)
                    .ok_or("Missing method")?;
                crate::dispatch(method, request.get("args").unwrap_or(&Value::Null))
            })
    };
    let response = match result {
        Ok(value) => json!({ "ok": true, "result": value }),
        Err(error) => json!({ "ok": false, "error": error }),
    };
    let bytes = serde_json::to_vec(&response)
        .expect("JSON Value serializes")
        .into_boxed_slice();
    let length = bytes.len() as u64;
    let address = Box::into_raw(bytes) as *mut u8 as u64;
    (length << 32) | address
}
