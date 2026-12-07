//! Windows printer-text rendering, ported from the verified GDI/Uniscribe
//! worker. Screen outlines and printer-raster metrics intentionally use the
//! same distinct paths as the original application.
use serde_json::{json, Value};

pub fn dispatch(action: &str, args: &Value) -> Result<Value, String> {
    #[cfg(windows)]
    match action {
        "list" => windows::list().map(|families| json!({"families": families})),
        "render" => windows::render(args),
        _ => Err(format!("Unknown font operation: {action}")),
    }
    #[cfg(not(windows))]
    {
        let _ = args;
        if action == "list" {
            Ok(json!({"families": []}))
        } else {
            Err("Native font rendering requires Windows.".into())
        }
    }
}

#[cfg(windows)]
mod windows {
    use super::*;
    use base64::Engine;
    use std::{collections::HashMap, ffi::c_void, ptr};

    type Handle = *mut c_void;
    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    struct LogFont {
        height: i32,
        width: i32,
        escapement: i32,
        orientation: i32,
        weight: i32,
        italic: u8,
        underline: u8,
        strike_out: u8,
        char_set: u8,
        out_precision: u8,
        clip_precision: u8,
        quality: u8,
        pitch_and_family: u8,
        face_name: [u16; 32],
    }
    #[repr(C)]
    #[derive(Default)]
    struct Size {
        x: i32,
        y: i32,
    }
    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    struct Point {
        x: i32,
        y: i32,
    }
    #[repr(C)]
    struct Xform {
        m11: f32,
        m12: f32,
        m21: f32,
        m22: f32,
        dx: f32,
        dy: f32,
    }
    #[repr(C)]
    #[derive(Default)]
    struct Rect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }
    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    struct Analysis {
        flags: u16,
        state: u16,
    }
    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    struct Item {
        position: i32,
        analysis: Analysis,
    }
    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    struct Offset {
        du: i32,
        dv: i32,
    }
    #[repr(C)]
    #[derive(Default)]
    struct Abc {
        a: i32,
        b: u32,
        c: i32,
    }
    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    struct Fixed {
        fraction: u16,
        value: i16,
    }
    #[repr(C)]
    #[derive(Default)]
    struct Mat2 {
        m11: Fixed,
        m12: Fixed,
        m21: Fixed,
        m22: Fixed,
    }
    #[repr(C)]
    #[derive(Default)]
    struct GlyphMetrics {
        black_box_x: u32,
        black_box_y: u32,
        origin_x: i32,
        origin_y: i32,
        cell_x: i16,
        cell_y: i16,
    }
    #[repr(C)]
    #[derive(Default)]
    struct TextMetric {
        height: i32,
        ascent: i32,
        descent: i32,
        internal_leading: i32,
        external_leading: i32,
        ave_char_width: i32,
        max_char_width: i32,
        weight: i32,
        overhang: i32,
        digitized_aspect_x: i32,
        digitized_aspect_y: i32,
        first_char: u16,
        last_char: u16,
        default_char: u16,
        break_char: u16,
        italic: u8,
        underlined: u8,
        struck_out: u8,
        pitch_and_family: u8,
        char_set: u8,
    }
    #[repr(C)]
    #[derive(Default)]
    struct BitmapInfo {
        size: u32,
        width: i32,
        height: i32,
        planes: u16,
        bit_count: u16,
        compression: u32,
        size_image: u32,
        x_pels_per_meter: i32,
        y_pels_per_meter: i32,
        clr_used: u32,
        clr_important: u32,
        black: u32,
        white: u32,
    }

    #[link(name = "gdi32")]
    extern "system" {
        fn CreateCompatibleDC(dc: Handle) -> Handle;
        fn DeleteDC(dc: Handle) -> i32;
        fn SelectObject(dc: Handle, value: Handle) -> Handle;
        fn DeleteObject(value: Handle) -> i32;
        fn CreateFontIndirectW(font: *const LogFont) -> Handle;
        fn ExtTextOutW(
            dc: Handle,
            x: i32,
            y: i32,
            flags: u32,
            rect: *const Rect,
            glyphs: *const u16,
            count: u32,
            advances: *const i32,
        ) -> i32;
        fn GetGlyphIndicesW(
            dc: Handle,
            text: *const u16,
            count: i32,
            glyphs: *mut u16,
            flags: u32,
        ) -> u32;
        fn GetGlyphOutlineW(
            dc: Handle,
            glyph: u32,
            format: u32,
            metric: *mut GlyphMetrics,
            size: u32,
            buffer: *mut c_void,
            matrix: *const Mat2,
        ) -> u32;
        fn GetCharWidthI(
            dc: Handle,
            first: u32,
            count: u32,
            glyphs: *const u16,
            widths: *mut i32,
        ) -> i32;
        fn GetTextExtentPointI(dc: Handle, glyphs: *const u16, count: i32, size: *mut Size) -> i32;
        fn GetTextMetricsW(dc: Handle, metric: *mut TextMetric) -> i32;
        fn SetTextColor(dc: Handle, color: u32) -> u32;
        fn SetBkColor(dc: Handle, color: u32) -> u32;
        fn SetBkMode(dc: Handle, mode: i32) -> i32;
        fn SetTextCharacterExtra(dc: Handle, extra: i32) -> i32;
        fn CreateDIBSection(
            dc: Handle,
            info: *const BitmapInfo,
            usage: u32,
            bits: *mut Handle,
            section: Handle,
            offset: u32,
        ) -> Handle;
        fn GdiFlush() -> i32;
        fn SaveDC(dc: Handle) -> i32;
        fn RestoreDC(dc: Handle, saved: i32) -> i32;
        fn SetGraphicsMode(dc: Handle, mode: i32) -> i32;
        fn SetWorldTransform(dc: Handle, transform: *const Xform) -> i32;
        fn BeginPath(dc: Handle) -> i32;
        fn EndPath(dc: Handle) -> i32;
        fn AbortPath(dc: Handle) -> i32;
        fn GetPath(dc: Handle, points: *mut Point, types: *mut u8, size: i32) -> i32;
        fn EnumFontFamiliesExW(
            dc: Handle,
            font: *const LogFont,
            callback: unsafe extern "system" fn(
                *const LogFont,
                *const TextMetric,
                u32,
                isize,
            ) -> i32,
            data: isize,
            flags: u32,
        ) -> i32;
    }
    #[link(name = "user32")]
    extern "system" {
        fn DrawTextW(dc: Handle, text: *const u16, count: i32, rect: *mut Rect, format: u32)
            -> i32;
        fn GetDC(window: Handle) -> Handle;
        fn ReleaseDC(window: Handle, dc: Handle) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn MulDiv(number: i32, numerator: i32, denominator: i32) -> i32;
        fn CompareStringOrdinal(
            a: *const u16,
            alen: i32,
            b: *const u16,
            blen: i32,
            ignore_case: i32,
        ) -> i32;
        fn LoadLibraryExW(name: *const u16, file: Handle, flags: u32) -> Handle;
        fn GetProcAddress(module: Handle, name: *const u8) -> *mut c_void;
    }
    // Rust's self-contained GNU toolchain has no usp10 import library. Resolve
    // these system exports directly; never search the application/current path.
    static UNISCRIBE: std::sync::OnceLock<usize> = std::sync::OnceLock::new();
    macro_rules! uniscribe {
        ($name:ident($($argument:ident:$kind:ty),* $(,)?)) => {
            #[allow(non_snake_case)]
            unsafe fn $name($($argument:$kind),*) -> i32 {
                static FUNCTION: std::sync::OnceLock<usize> = std::sync::OnceLock::new();
                let address=*FUNCTION.get_or_init(|| {
                    let module=*UNISCRIBE.get_or_init(|| {
                        let name:Vec<u16>="usp10.dll\0".encode_utf16().collect();
                        LoadLibraryExW(name.as_ptr(),ptr::null_mut(),0x800) as usize
                    });
                    if module==0 {0} else {GetProcAddress(module as Handle,concat!(stringify!($name),"\0").as_ptr()) as usize}
                });
                if address==0 {return 0x80004002u32 as i32;}
                let function:unsafe extern "system" fn($($kind),*)->i32=std::mem::transmute(address);
                function($($argument),*)
            }
        }
    }
    uniscribe!(
        ScriptItemize(
            text: *const u16,
            count: i32,
            max_items: i32,
            control: *const u32,
            state: *const u16,
            items: *mut Item,
            item_count: *mut i32,
        )
    );
    uniscribe!(ScriptGetProperties(properties: *mut *const *const u32, count: *mut i32));
    uniscribe!(
        ScriptLayout(
            count: i32,
            levels: *const u8,
            visual_to_logical: *mut i32,
            logical_to_visual: *mut i32,
        )
    );
    uniscribe!(
        ScriptShape(
            dc: Handle,
            cache: *mut Handle,
            text: *const u16,
            count: i32,
            max_glyphs: i32,
            analysis: *mut Analysis,
            glyphs: *mut u16,
            clusters: *mut u16,
            attributes: *mut u16,
            glyph_count: *mut i32,
        )
    );
    uniscribe!(
        ScriptPlace(
            dc: Handle,
            cache: *mut Handle,
            glyphs: *const u16,
            count: i32,
            attributes: *const u16,
            analysis: *mut Analysis,
            advances: *mut i32,
            offsets: *mut Offset,
            abc: *mut Abc,
        )
    );
    uniscribe!(
        ScriptTextOut(
            dc: Handle,
            cache: *mut Handle,
            x: i32,
            y: i32,
            flags: u32,
            rect: *const Rect,
            analysis: *mut Analysis,
            reserved: *const u16,
            reserved_count: i32,
            glyphs: *const u16,
            count: i32,
            advances: *const i32,
            justify: *const i32,
            offsets: *const Offset,
        )
    );
    uniscribe!(ScriptBreak(text: *const u16, count: i32, analysis: *const Analysis, attributes: *mut u8));
    uniscribe!(ScriptJustify(attributes: *const u16, advances: *const i32, count: i32, extra: i32, minimum_kashida: i32, justify: *mut i32));
    uniscribe!(ScriptFreeCache(cache: *mut Handle));

    fn check(condition: bool, message: &str) -> Result<(), String> {
        if condition {
            Ok(())
        } else {
            Err(message.into())
        }
    }
    fn hr(value: i32) -> Result<(), String> {
        check(
            value >= 0,
            &format!("Uniscribe failed (HRESULT 0x{:08X}).", value as u32),
        )
    }

    struct Context {
        dc: Handle,
        font: Handle,
        old_font: Handle,
        dib: Handle,
        old_bitmap: Handle,
    }
    impl Context {
        fn new() -> Result<Self, String> {
            let dc = unsafe { CreateCompatibleDC(ptr::null_mut()) };
            check(!dc.is_null(), "Cannot create the GDI text context.")?;
            Ok(Self {
                dc,
                font: ptr::null_mut(),
                old_font: ptr::null_mut(),
                dib: ptr::null_mut(),
                old_bitmap: ptr::null_mut(),
            })
        }
    }
    impl Drop for Context {
        fn drop(&mut self) {
            unsafe {
                if !self.old_bitmap.is_null() {
                    SelectObject(self.dc, self.old_bitmap);
                }
                if !self.dib.is_null() {
                    DeleteObject(self.dib);
                }
                if !self.old_font.is_null() {
                    SelectObject(self.dc, self.old_font);
                }
                if !self.font.is_null() {
                    DeleteObject(self.font);
                }
                DeleteDC(self.dc);
            }
        }
    }
    struct Run {
        analysis: Analysis,
        text_start: usize,
        text_len: usize,
        clusters: Vec<u16>,
        attributes: Vec<u16>,
        glyphs: Vec<u16>,
        advances: Vec<i32>,
        offsets: Vec<Offset>,
        count: i32,
        width: i32,
        cache: Handle,
    }
    impl Drop for Run {
        fn drop(&mut self) {
            unsafe {
                ScriptFreeCache(&mut self.cache);
            }
        }
    }

    unsafe fn properties(properties: *const *const u32, count: i32, analysis: Analysis) -> u32 {
        let index = (analysis.flags & 0x3ff) as i32;
        if index < count {
            **properties.add(index as usize)
        } else {
            0x20000
        }
    }

    unsafe fn shape(dc: Handle, text: &[u16], spacing: i32) -> Result<Vec<Run>, String> {
        if text.is_empty() {
            return Ok(Vec::new());
        }
        let mut items = vec![Item::default(); text.len() + 2];
        let mut item_count = 0;
        hr(ScriptItemize(
            text.as_ptr(),
            text.len() as i32,
            (items.len() - 1) as i32,
            &0x809,
            &0,
            items.as_mut_ptr(),
            &mut item_count,
        ))?;
        check(
            item_count >= 0 && (item_count as usize) < items.len(),
            "Invalid Uniscribe item count.",
        )?;
        let mut props: *const *const u32 = ptr::null();
        let mut prop_count = 0;
        hr(ScriptGetProperties(&mut props, &mut prop_count))?;
        check(!props.is_null(), "Uniscribe returned no script properties.")?;
        SetTextCharacterExtra(dc, spacing);
        let mut runs = Vec::new();
        let mut index = 0usize;
        while index < item_count as usize {
            let start = items[index].position as usize;
            let mut end = items[index + 1].position as usize;
            check(
                start <= end && end <= text.len(),
                "Invalid Uniscribe item bounds.",
            )?;
            let mut analysis = items[index].analysis;
            let previous_props = properties(props, prop_count, analysis);
            while index + 1 < item_count as usize {
                let next_analysis = items[index + 1].analysis;
                let next_props = properties(props, prop_count, next_analysis);
                if ((next_props & 0xffff) != (previous_props & 0xffff)
                    && (next_props & 0xffff) != 0)
                    || ((next_props | previous_props) & 0x20000) != 0
                    || ((analysis.flags ^ next_analysis.flags) & 0x400) != 0
                    || ((analysis.state ^ next_analysis.state) & 0x1f) != 0
                {
                    break;
                }
                index += 1;
                end = items[index + 1].position as usize;
                check(end <= text.len(), "Invalid Uniscribe item bounds.")?;
                analysis.flags &= 0xfc00;
            }
            let part = &text[start..end];
            let capacity = part.len() * 2 + 16;
            let mut run = Run {
                analysis,
                text_start: start,
                text_len: part.len(),
                clusters: Vec::new(),
                attributes: Vec::new(),
                glyphs: vec![0; capacity],
                advances: vec![0; capacity],
                offsets: vec![Offset::default(); capacity],
                count: 0,
                width: 0,
                cache: ptr::null_mut(),
            };
            let mut attributes = vec![0u16; capacity];
            let mut clusters = vec![0u16; part.len()];
            let mut result = ScriptShape(
                dc,
                &mut run.cache,
                part.as_ptr(),
                part.len() as i32,
                capacity as i32,
                &mut run.analysis,
                run.glyphs.as_mut_ptr(),
                clusters.as_mut_ptr(),
                attributes.as_mut_ptr(),
                &mut run.count,
            );
            if result as u32 == 0x80040200 && (run.analysis.flags & 0x3ff) != 0 {
                run.analysis.flags &= 0xfc00;
                result = ScriptShape(
                    dc,
                    &mut run.cache,
                    part.as_ptr(),
                    part.len() as i32,
                    capacity as i32,
                    &mut run.analysis,
                    run.glyphs.as_mut_ptr(),
                    clusters.as_mut_ptr(),
                    attributes.as_mut_ptr(),
                    &mut run.count,
                );
            }
            hr(result)?;
            check(
                run.count >= 0 && run.count as usize <= capacity,
                "Invalid Uniscribe glyph count.",
            )?;
            let mut abc = Abc::default();
            hr(ScriptPlace(
                dc,
                &mut run.cache,
                run.glyphs.as_ptr(),
                run.count,
                attributes.as_ptr(),
                &mut run.analysis,
                run.advances.as_mut_ptr(),
                run.offsets.as_mut_ptr(),
                &mut abc,
            ))?;
            run.width = abc.a.wrapping_add(abc.b as i32).wrapping_add(abc.c);
            run.clusters = clusters;
            run.attributes = attributes;
            runs.push(run);
            index += 1;
        }
        let levels: Vec<_> = runs
            .iter()
            .map(|run| (run.analysis.state & 0x1f) as u8)
            .collect();
        let mut order = vec![0i32; runs.len()];
        hr(ScriptLayout(
            runs.len() as i32,
            levels.as_ptr(),
            order.as_mut_ptr(),
            ptr::null_mut(),
        ))?;
        let mut slots: Vec<_> = runs.into_iter().map(Some).collect();
        order
            .into_iter()
            .map(|index| {
                slots
                    .get_mut(index as usize)
                    .and_then(Option::take)
                    .ok_or("Invalid Uniscribe visual order.".into())
            })
            .collect()
    }

    fn number(value: f64) -> String {
        let rounded = if value.abs() < 0.00005 {
            0
        } else {
            (value * 10000.0).round() as i64
        };
        if rounded == 0 {
            return "0".into();
        }
        let sign = if rounded < 0 { "-" } else { "" };
        let value = rounded.unsigned_abs();
        if value % 10000 == 0 {
            format!("{sign}{}", value / 10000)
        } else {
            format!("{sign}{}.{:04}", value / 10000, value % 10000)
                .trim_end_matches('0')
                .to_string()
        }
    }
    fn u16_at(data: &[u8], offset: usize) -> u16 {
        u16::from_le_bytes([data[offset], data[offset + 1]])
    }
    fn u32_at(data: &[u8], offset: usize) -> u32 {
        u32::from_le_bytes(data[offset..offset + 4].try_into().unwrap())
    }
    fn fixed(data: &[u8], offset: usize) -> f64 {
        u16_at(data, offset + 2) as i16 as f64 + u16_at(data, offset) as f64 / 65536.0
    }
    fn point(path: &mut String, data: &[u8], offset: usize, pen: f64, baseline: f64, sx: f64) {
        path.push_str(&number((pen + fixed(data, offset)) * sx));
        path.push(' ');
        path.push_str(&number(baseline - fixed(data, offset + 4)));
    }
    fn append_outline(
        path: &mut String,
        data: &[u8],
        pen: f64,
        baseline: f64,
        sx: f64,
    ) -> Result<(), String> {
        let mut polygon = 0;
        while polygon < data.len() {
            check(data.len() - polygon >= 16, "Incomplete TrueType contour.")?;
            let size = u32_at(data, polygon) as usize;
            check(
                size >= 16 && size <= data.len() - polygon && u32_at(data, polygon + 4) == 24,
                "Invalid TrueType contour.",
            )?;
            let end = polygon + size;
            path.push('M');
            point(path, data, polygon + 8, pen, baseline, sx);
            let mut curve = polygon + 16;
            while curve < end {
                check(end - curve >= 4, "Incomplete TrueType curve.")?;
                let kind = u16_at(data, curve);
                let count = u16_at(data, curve + 2) as usize;
                let points = curve + 4;
                check(
                    count >= 1 && count <= (end - points) / 8,
                    "Invalid TrueType curve points.",
                )?;
                match kind {
                    1 => {
                        for index in 0..count {
                            path.push('L');
                            point(path, data, points + index * 8, pen, baseline, sx);
                        }
                    }
                    2 => {
                        check(count >= 2, "Invalid quadratic TrueType curve.")?;
                        for index in 0..count - 1 {
                            path.push('Q');
                            point(path, data, points + index * 8, pen, baseline, sx);
                            path.push(' ');
                            if index == count - 2 {
                                point(path, data, points + (index + 1) * 8, pen, baseline, sx);
                            } else {
                                let x = (fixed(data, points + index * 8)
                                    + fixed(data, points + (index + 1) * 8))
                                    / 2.0;
                                let y = (fixed(data, points + index * 8 + 4)
                                    + fixed(data, points + (index + 1) * 8 + 4))
                                    / 2.0;
                                path.push_str(&number((pen + x) * sx));
                                path.push(' ');
                                path.push_str(&number(baseline - y));
                            }
                        }
                    }
                    3 => {
                        check(count % 3 == 0, "Invalid cubic TrueType curve.")?;
                        for index in (0..count).step_by(3) {
                            path.push('C');
                            for control in 0..3 {
                                if control > 0 {
                                    path.push(' ');
                                }
                                point(
                                    path,
                                    data,
                                    points + (index + control) * 8,
                                    pen,
                                    baseline,
                                    sx,
                                );
                            }
                        }
                    }
                    _ => return Err("Unsupported TrueType curve.".into()),
                }
                curve = points + count * 8;
            }
            path.push('Z');
            polygon = end;
            check(
                path.len() <= 8 * 1024 * 1024,
                "The text outline exceeds its limit.",
            )?;
        }
        Ok(())
    }

    unsafe fn glyph_outline(
        dc: Handle,
        glyph: u16,
        cache: &mut HashMap<u16, Vec<u8>>,
    ) -> Result<&[u8], String> {
        if let std::collections::hash_map::Entry::Vacant(entry) = cache.entry(glyph) {
            let matrix = Mat2 {
                m11: Fixed {
                    value: 1,
                    ..Default::default()
                },
                m22: Fixed {
                    value: 1,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut metric = GlyphMetrics::default();
            let size = GetGlyphOutlineW(
                dc,
                glyph as u32,
                0x182,
                &mut metric,
                0,
                ptr::null_mut(),
                &matrix,
            );
            check(
                size != u32::MAX && size <= 2 * 1024 * 1024,
                "The font does not provide a TrueType outline.",
            )?;
            let mut data = vec![0u8; size as usize];
            if size > 0 {
                check(
                    GetGlyphOutlineW(
                        dc,
                        glyph as u32,
                        0x182,
                        &mut metric,
                        size,
                        data.as_mut_ptr().cast(),
                        &matrix,
                    ) != u32::MAX,
                    "Cannot read the TrueType outline.",
                )?;
            }
            entry.insert(data);
        }
        Ok(&cache[&glyph])
    }

    unsafe fn draw_text_outline(
        dc: Handle,
        text: &[u16],
        width: i32,
        height: i32,
        sx: f64,
    ) -> Result<String, String> {
        let saved = SaveDC(dc);
        check(saved != 0, "Cannot save the GDI outline context.")?;
        struct PathGuard {
            dc: Handle,
            saved: i32,
        }
        impl Drop for PathGuard {
            fn drop(&mut self) {
                unsafe {
                    AbortPath(self.dc);
                    RestoreDC(self.dc, self.saved);
                }
            }
        }
        let _guard = PathGuard { dc, saved };
        check(
            BeginPath(dc) != 0,
            "Cannot capture the text layout outline.",
        )?;
        let mut rect = Rect {
            right: width,
            bottom: height,
            ..Default::default()
        };
        DrawTextW(dc, text.as_ptr(), text.len() as i32, &mut rect, 0x20);
        check(EndPath(dc) != 0, "Cannot finish the text layout outline.")?;
        // GetPath converts stored device points to integers in the current
        // logical coordinates. Change units after drawing to read sixteenths
        // of a dot without changing DrawText's font or glyph placement.
        const SUBPIXELS_PER_DOT: i32 = 16;
        const GM_ADVANCED: i32 = 2;
        let scale = 1.0 / SUBPIXELS_PER_DOT as f32;
        let transform = Xform {
            m11: scale,
            m12: 0.0,
            m21: 0.0,
            m22: scale,
            dx: 0.0,
            dy: 0.0,
        };
        let units_per_dot = if SetGraphicsMode(dc, GM_ADVANCED) != 0
            && SetWorldTransform(dc, &transform) != 0
        {
            SUBPIXELS_PER_DOT
        } else {
            1
        };
        let y_scale = 1.0 / f64::from(units_per_dot);
        let x_scale = sx * y_scale;
        let count = GetPath(dc, ptr::null_mut(), ptr::null_mut(), 0);
        check(
            (0..=1_000_000).contains(&count),
            "Invalid GDI text layout outline.",
        )?;
        let mut points = vec![Point::default(); count as usize];
        let mut types = vec![0u8; count as usize];
        if count > 0 {
            check(
                GetPath(dc, points.as_mut_ptr(), types.as_mut_ptr(), count) == count,
                "Cannot read the GDI text layout outline.",
            )?;
        }
        let mut path = String::new();
        let mut i = 0;
        while i < count as usize {
            let kind = types[i] & 6;
            if kind == 6 {
                let mut end = i + 1;
                while end < count as usize && (types[end] & 6) != 6 {
                    end += 1;
                }
                if (types[end - 1] & 1) == 0 {
                    let mut horizontal = true;
                    let mut left = points[i].x;
                    let mut right = left;
                    let y = points[i].y;
                    for index in i + 1..end {
                        if (types[index] & 6) != 2 || points[index].y != y {
                            horizontal = false;
                        }
                        left = left.min(points[index].x);
                        right = right.max(points[index].x);
                    }
                    if horizontal {
                        if right > left {
                            for (code, x, y) in [
                                ('M', left, y),
                                ('L', right, y),
                                ('L', right, y + units_per_dot),
                                ('L', left, y + units_per_dot),
                            ] {
                                path.push(code);
                                path.push_str(&number(x as f64 * x_scale));
                                path.push(' ');
                                path.push_str(&number(y as f64 * y_scale));
                            }
                            path.push('Z');
                        }
                        i = end;
                        continue;
                    }
                }
            }
            if kind == 6 || kind == 2 {
                path.push(if kind == 6 { 'M' } else { 'L' });
                path.push_str(&number(points[i].x as f64 * x_scale));
                path.push(' ');
                path.push_str(&number(points[i].y as f64 * y_scale));
            } else if kind == 4 {
                check(
                    i + 2 < count as usize && (types[i + 1] & 6) == 4 && (types[i + 2] & 6) == 4,
                    "Invalid GDI cubic curve.",
                )?;
                path.push('C');
                for control in 0..3 {
                    if control > 0 {
                        path.push(' ');
                    }
                    path.push_str(&number(points[i + control].x as f64 * x_scale));
                    path.push(' ');
                    path.push_str(&number(points[i + control].y as f64 * y_scale));
                }
                i += 2;
            } else {
                return Err("Unsupported GDI outline point.".into());
            }
            if (types[i] & 1) != 0 {
                path.push('Z');
            }
            check(
                path.len() <= 8 * 1024 * 1024,
                "The text layout outline exceeds its limit.",
            )?;
            i += 1;
        }
        Ok(path)
    }

    unsafe fn text_outline(
        dc: Handle,
        text: &[u16],
        raster_runs: Option<&[Run]>,
        raw_glyphs: Option<&[u16]>,
        baseline: i32,
        width: i32,
        height: i32,
        spacing: i32,
    ) -> Result<String, String> {
        if text.is_empty() {
            return Ok(String::new());
        }
        if raster_runs.is_none()
            && raw_glyphs.is_none()
            && text.iter().any(|&c| [38, 13, 10, 9].contains(&c))
        {
            return draw_text_outline(dc, text, width, height, 1.0);
        }
        let mut path = String::new();
        let mut cache = HashMap::new();
        if let Some(glyphs) = raw_glyphs {
            let mut widths = vec![0i32; glyphs.len()];
            check(
                GetCharWidthI(
                    dc,
                    0,
                    glyphs.len() as u32,
                    glyphs.as_ptr(),
                    widths.as_mut_ptr(),
                ) != 0,
                "Cannot position the unavailable glyph outlines.",
            )?;
            let mut pen = 0;
            for (i, &glyph) in glyphs.iter().enumerate() {
                append_outline(
                    &mut path,
                    glyph_outline(dc, glyph, &mut cache)?,
                    pen as f64,
                    baseline as f64,
                    1.0,
                )?;
                pen += widths[i];
            }
        } else {
            let shaped;
            let runs = match raster_runs {
                Some(runs) => runs,
                None => {
                    shaped = shape(dc, text, 0)?;
                    if shaped.iter().map(|run| run.width).sum::<i32>() != width {
                        return draw_text_outline(dc, text, width, height, 1.0);
                    }
                    &shaped
                }
            };
            let mut run_pen = 0;
            for run in runs {
                let mut pen = run_pen;
                for i in 0..run.count as usize {
                    append_outline(
                        &mut path,
                        glyph_outline(dc, run.glyphs[i], &mut cache)?,
                        (pen + run.offsets[i].du) as f64,
                        (baseline - run.offsets[i].dv) as f64,
                        1.0,
                    )?;
                    pen += run.advances[i] + spacing;
                }
                run_pen += run.width;
            }
        }
        Ok(path)
    }

    struct BlockRequest {
        width: i32,
        height: i32,
        min_font_size: i32,
        justification: i32,
        hyphenation: bool,
    }

    struct Request {
        text: Vec<u16>,
        face: Vec<u16>,
        pitch: i32,
        pitch_resolution: i32,
        bold: bool,
        x_mag: i32,
        char_space: i32,
        y_res: i32,
        x_res: i32,
        block: Option<BlockRequest>,
    }
    fn integer(input: &Value, key: &str, fallback: i32, min: i32, max: i32) -> Result<i32, String> {
        let value = match input.get(key).filter(|v| !v.is_null()) {
            None => fallback as f64,
            Some(Value::Number(v)) => v.as_f64().unwrap_or(f64::NAN),
            Some(Value::String(v)) => {
                if v.trim().is_empty() {
                    0.0
                } else {
                    v.trim().parse::<f64>().unwrap_or(f64::NAN)
                }
            }
            Some(Value::Bool(v)) => {
                if *v {
                    1.0
                } else {
                    0.0
                }
            }
            _ => f64::NAN,
        };
        if !value.is_finite() || value.fract() != 0.0 || value < min as f64 || value > max as f64 {
            Err(format!("Invalid {key}."))
        } else {
            Ok(value as i32)
        }
    }
    fn normalize(input: &Value) -> Result<Request, String> {
        check(input.is_object(), "A text rendering request is required.")?;
        let text = if let Some(words) = input.get("textUnits").and_then(Value::as_array) {
            words
                .iter()
                .map(|v| {
                    v.as_u64()
                        .and_then(|n| u16::try_from(n).ok())
                        .ok_or("Invalid UTF-16 text.".to_string())
                })
                .collect::<Result<Vec<_>, _>>()?
        } else {
            glyph_core::clst::calculated_data::nullable_units(input.get("text")).unwrap_or_default()
        };
        check(
            text.len() <= 4096 && !text.contains(&0),
            "Text must contain at most 4096 characters and no NUL characters.",
        )?;
        let face = glyph_core::clst::calculated_data::nullable_units(input.get("face"))
            .unwrap_or_else(|| "Arial".encode_utf16().collect());
        let face = String::from_utf16_lossy(&face)
            .trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
            .encode_utf16()
            .collect::<Vec<_>>();
        check(
            !face.is_empty() && face.len() <= 128 && !face.iter().any(|&c| c < 32),
            "Invalid font family.",
        )?;
        let x_res = integer(input, "xRes", 1200, 100, 10000)?;
        integer(input, "yMag", 100, 1, 1000)?;
        Ok(Request {
            text,
            face,
            pitch: integer(input, "pitch", 10, 1, 1000)?,
            pitch_resolution: integer(input, "pitchResolution", 1, 1, 1000)?,
            bold: input["bold"].as_bool() == Some(true),
            x_mag: integer(input, "xMag", 100, 1, 1000)?,
            char_space: integer(input, "charSpace", 0, -10000, 10000)?,
            y_res: integer(input, "yRes", x_res, 100, 10000)?,
            x_res,
            block: input.get("block").filter(|v| !v.is_null()).map(|block| {
                check(block.is_object(), "Invalid text block.")?;
                Ok::<_, String>(BlockRequest {
                    width: integer(block, "width", 2000, 1, 1000000)?,
                    height: integer(block, "height", 2000, 1, 1000000)?,
                    min_font_size: integer(block, "minFontSize", 4, 1, 1000)?,
                    justification: integer(block, "justification", 0, 0, 3)?,
                    hyphenation: block["hyphenation"].as_bool() == Some(true),
                })
            }).transpose()?,
        })
    }

    pub fn render(input: &Value) -> Result<Value, String> {
        let request = normalize(input)?;
        unsafe {
            if request.block.is_some() { render_block(request) } else { render_native(request) }
        }
    }

    struct BlockLine { text: Vec<u16>, width: i32, wrapped: bool, paragraph_wraps: usize }
    unsafe fn block_lines(dc: Handle, text: &[u16], width: i32) -> Result<(Vec<BlockLine>, usize), String> {
        let mut paragraphs: Vec<&[u16]> = Vec::new();
        let mut start = 0;
        let mut i = 0;
        while i < text.len() {
            if text[i] == 13 || text[i] == 10 {
                paragraphs.push(&text[start..i]);
                if text[i] == 13 && text.get(i + 1) == Some(&10) { i += 1; }
                start = i + 1;
            }
            i += 1;
        }
        paragraphs.push(&text[start..]);
        if paragraphs.len() > 1 && paragraphs.last().is_some_and(|v| v.is_empty()) { paragraphs.pop(); }
        let count = paragraphs.len();
        let mut lines = Vec::new();
        for paragraph in paragraphs {
            if paragraph.is_empty() { lines.push(BlockLine { text: Vec::new(), width: 0, wrapped: false, paragraph_wraps: 0 }); continue; }
            let first_line = lines.len();
            let runs = shape(dc, paragraph, 0)?;
            let mut widths = vec![0i32; paragraph.len()];
            let mut breaks = vec![0u8; paragraph.len()];
            for run in &runs {
                hr(ScriptBreak(paragraph[run.text_start..].as_ptr(), run.text_len as i32, &run.analysis,
                    breaks[run.text_start..].as_mut_ptr()))?;
                for c in 0..run.text_len {
                    let glyph = run.clusters[c] as usize;
                    if c > 0 && run.clusters[c - 1] == run.clusters[c] { continue; }
                    let next = run.clusters.iter().copied().filter(|&g| g as usize > glyph).min().map(|g| g as usize).unwrap_or(run.count as usize);
                    widths[run.text_start + c] = run.advances[glyph..next].iter().sum();
                }
            }
            let mut start = 0;
            while start < paragraph.len() {
                let mut end = start;
                let mut total = 0;
                let mut last_break = None;
                let mut has_word_break = false;
                while end < paragraph.len() {
                    let whitespace = breaks[end] & 2 != 0;
                    if total + widths[end] > width && !whitespace && end > start { break; }
                    total += widths[end];
                    end += 1;
                    if end < paragraph.len() {
                        let soft = breaks[end] & 1 != 0;
                        if soft { has_word_break = true; last_break = Some(end); }
                        else if !has_word_break && breaks[end] & 4 != 0 { last_break = Some(end); }
                    }
                }
                let wrapped = end < paragraph.len();
                if wrapped { end = last_break.filter(|&v| v > start).unwrap_or(end.max(start + 1)); }
                let mut ink_end = end;
                if wrapped { while ink_end > start && breaks[ink_end - 1] & 2 != 0 { ink_end -= 1; } }
                lines.push(BlockLine { text: paragraph[start..ink_end].to_vec(), width: widths[start..ink_end].iter().sum(), wrapped, paragraph_wraps: 0 });
                start = end;
                if wrapped { while start < paragraph.len() && breaks[start] & 2 != 0 { start += 1; } }
            }
            let wraps = lines.len() - first_line - 1;
            for line in &mut lines[first_line..] { line.paragraph_wraps = wraps; }
        }
        Ok((lines, count))
    }

    // CLCSBlockTextField: fixed printer-dot frame, Uniscribe paragraph layout and
    // iterative font fitting. Font fitting changes the selected LOGFONT only;
    // the stored CIFF Pitch and the frame dimensions remain unchanged.
    unsafe fn render_block(p: Request) -> Result<Value, String> {
        let block = p.block.as_ref().ok_or("Missing text block.")?;
        let width = ((block.width as f32 * (p.x_res as f32 / 10000.0)) + 0.5) as i32;
        let height = ((block.height as f32 * (p.y_res as f32 / 10000.0)) + 0.5) as i32;
        check(width > 0 && height > 0 && width <= 16384 && height <= 8192
            && width as i64 * height as i64 <= 16000000, "The text block exceeds the bitmap limit.")?;
        let mut ctx = Context::new()?;
        let maximum = MulDiv(p.pitch / p.pitch_resolution, p.y_res * 10, 2835).max(1);
        let minimum = MulDiv(block.min_font_size, p.y_res * 10, 2835).max(1).min(maximum);
        let mut font_size = maximum;
        let mut metric = TextMetric::default();
        let mut measured;
        let mut lines;
        let mut fit_trace = Vec::new();
        loop {
            if !ctx.font.is_null() {
                SelectObject(ctx.dc, ctx.old_font);
                DeleteObject(ctx.font);
                ctx.font = ptr::null_mut();
            }
            let mut lf = LogFont { height: -font_size, weight: if p.bold { 900 } else { 400 },
                char_set: 1, out_precision: 7, quality: 0, ..Default::default() };
            for (target, &word) in lf.face_name.iter_mut().take(31).zip(&p.face) { *target = word; }
            ctx.font = CreateFontIndirectW(&lf);
            check(!ctx.font.is_null(), "Cannot create the text block font.")?;
            let previous = SelectObject(ctx.dc, ctx.font);
            if ctx.old_font.is_null() { ctx.old_font = previous; }
            check(GetTextMetricsW(ctx.dc, &mut metric) != 0, "Cannot measure the text block font.")?;
            if p.x_mag != 100 {
                SelectObject(ctx.dc, ctx.old_font);
                DeleteObject(ctx.font);
                ctx.font = ptr::null_mut();
                lf.width = (p.x_mag * metric.ave_char_width + 50) / 100;
                ctx.font = CreateFontIndirectW(&lf);
                check(!ctx.font.is_null(), "Cannot create the magnified text block font.")?;
                SelectObject(ctx.dc, ctx.font);
                check(GetTextMetricsW(ctx.dc, &mut metric) != 0, "Cannot measure the magnified text block font.")?;
            }
            SetTextCharacterExtra(ctx.dc, 0);
            let (layout, paragraph_count) = block_lines(ctx.dc, &p.text, width)?;
            lines = layout;
            measured = Rect { right: lines.iter().map(|line|line.width).max().unwrap_or(0).min(width),
                bottom: lines.len() as i32 * metric.height, ..Default::default() };
            fit_trace.push(json!({"fontSize":font_size,"fontHeight":metric.height,"measuredWidth":measured.right,"measuredHeight":measured.bottom}));
            if measured.bottom <= height || font_size <= minimum || p.text.is_empty() { break; }
            let mut ratio = height as f64 / measured.bottom.max(1) as f64;
            if lines.len() != paragraph_count {
                ratio = ratio.sqrt();
                if lines.len() == 2 {
                    let total_width: i32 = lines.iter().map(|line|line.width).sum();
                    if total_width < width * 3 / 2 { ratio = width as f64 / total_width.max(1) as f64; }
                }
            }
            let mut next = (-(-(font_size as f64) * ratio).ceil()) as i32;
            if next >= font_size { next = font_size - 2; }
            font_size = next.clamp(minimum, maximum);
        }
        let stride = ((width + 31) / 32) * 4;
        let info = BitmapInfo { size: 40, width, height: -height, planes: 1, bit_count: 1,
            white: 0xffffff, ..Default::default() };
        let mut bits = ptr::null_mut();
        ctx.dib = CreateDIBSection(ctx.dc, &info, 0, &mut bits, ptr::null_mut(), 0);
        check(!ctx.dib.is_null() && !bits.is_null(), "Cannot allocate the text block bitmap.")?;
        ctx.old_bitmap = SelectObject(ctx.dc, ctx.dib);
        ptr::write_bytes(bits.cast::<u8>(), 255, (stride * height) as usize);
        SetTextColor(ctx.dc, 0); SetBkColor(ctx.dc, 0xffffff); SetBkMode(ctx.dc, 1);
        // Hyphenation is serialized by CIFF, but this renderer's native
        // paragraph path uses ScriptBreak and never inserts a hyphen glyph.
        let _ = block.hyphenation;
        let mut outline = String::new();
        let mut outline_valid = (metric.pitch_and_family & 4) != 0;
        let mut outline_cache = HashMap::new();
        for (line_index, line) in lines.iter().enumerate() {
            let mut runs = shape(ctx.dc, &line.text, 0)?;
            let line_width = runs.iter().map(|run|run.width).sum::<i32>();
            let mut pen = match block.justification { 1 => (width - line_width) / 2, 2 => width - line_width, _ => 0 };
            let y = line_index as i32 * metric.height;
            let mut justified = Vec::new();
            if block.justification == 3 && line.wrapped && line_index < line.paragraph_wraps && !runs.is_empty() {
                let attributes: Vec<_> = runs.iter().flat_map(|run| run.attributes[..run.count as usize].iter().copied()).collect();
                let advances: Vec<_> = runs.iter().flat_map(|run| run.advances[..run.count as usize].iter().copied()).collect();
                justified.resize(advances.len(), 0);
                hr(ScriptJustify(attributes.as_ptr(), advances.as_ptr(), advances.len() as i32,
                    (width - line_width).max(0), 10, justified.as_mut_ptr()))?;
            }
            let mut offset = 0;
            for run in &mut runs {
                let advances = if justified.is_empty() { &run.advances[..run.count as usize] }
                    else { &justified[offset..offset + run.count as usize] };
                hr(ScriptTextOut(ctx.dc, &mut run.cache, pen, y, 0, ptr::null(), &mut run.analysis,
                    ptr::null(), 0, run.glyphs.as_ptr(), run.count, run.advances.as_ptr(),
                    if justified.is_empty() { ptr::null() } else { advances.as_ptr() }, run.offsets.as_ptr()))?;
                let mut glyph_pen = pen;
                for g in 0..run.count as usize {
                    if let Ok(data) = glyph_outline(ctx.dc, run.glyphs[g], &mut outline_cache) {
                        if append_outline(&mut outline, data, (glyph_pen + run.offsets[g].du) as f64,
                            (y + metric.ascent - run.offsets[g].dv) as f64, 1.0).is_err() { outline_valid = false; }
                    } else { outline_valid = false; }
                    glyph_pen += advances[g];
                }
                pen += advances.iter().sum::<i32>();
                offset += run.count as usize;
            }
        }
        GdiFlush();
        let pixels = std::slice::from_raw_parts(bits.cast::<u8>(), (stride * height) as usize);
        let mut rgba = vec![0u8; (width * height * 4) as usize];
        for y in 0..height as usize { for x in 0..width as usize {
            let bit = (pixels[y * stride as usize + x / 8] >> (7 - x % 8)) & 1;
            rgba[(y * width as usize + x) * 4 + 3] = if bit == 0 {255} else {0};
        }}
        let mut bytes = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut bytes, width as u32, height as u32);
            encoder.set_color(png::ColorType::Rgba); encoder.set_depth(png::BitDepth::Eight);
            let mut writer = encoder.write_header().map_err(|error| error.to_string())?;
            writer.write_image_data(&rgba).map_err(|error| error.to_string())?;
        }
        Ok(json!({"dataUrl":format!("data:image/png;base64,{}",base64::engine::general_purpose::STANDARD.encode(bytes)),
            "outlinePath":if outline_valid { Some(outline) } else { None },"width":width,"height":height,"advanceWidth":width,
            "fontHeight":metric.height,"baseline":metric.ascent,"offsetX":0,"offsetY":0,
            "fontFamily":metric.pitch_and_family&0xf0,"trueType":(metric.pitch_and_family&4)!=0,
            "actualFontHeight":font_size,"layoutHeight":measured.bottom,"fitTrace":fit_trace,
            "overflow":measured.right>width || measured.bottom>height}))
    }

    unsafe fn render_native(p: Request) -> Result<Value, String> {
        let mut ctx = Context::new()?;
        // DrawTextW reads the terminator even for a zero character count. An
        // empty Rust Vec has a dangling non-null sentinel, unlike a BSTR.
        let mut text_buffer = p.text.clone();
        text_buffer.push(0);
        let text_ptr = text_buffer.as_ptr();
        let logical_height = (MulDiv(p.pitch, p.y_res, 283) / p.pitch_resolution).max(1);
        // The established native path deliberately ignores italic and YMag.
        let mut lf = LogFont {
            height: -logical_height,
            weight: if p.bold { 900 } else { 400 },
            char_set: 1,
            out_precision: 7,
            quality: 1,
            ..Default::default()
        };
        for (target, &word) in lf.face_name.iter_mut().take(31).zip(&p.face) {
            *target = word;
        }
        ctx.font = CreateFontIndirectW(&lf);
        check(!ctx.font.is_null(), "Cannot create the GDI font.")?;
        ctx.old_font = SelectObject(ctx.dc, ctx.font);
        let mut metric = TextMetric::default();
        check(
            GetTextMetricsW(ctx.dc, &mut metric) != 0,
            "Cannot measure the GDI font.",
        )?;
        if p.x_mag != 100 {
            SelectObject(ctx.dc, ctx.old_font);
            DeleteObject(ctx.font);
            ctx.font = ptr::null_mut();
            lf.width = (p.x_mag * metric.ave_char_width + 50) / 100;
            ctx.font = CreateFontIndirectW(&lf);
            check(!ctx.font.is_null(), "Cannot create the magnified GDI font.")?;
            SelectObject(ctx.dc, ctx.font);
            check(
                GetTextMetricsW(ctx.dc, &mut metric) != 0,
                "Cannot measure the magnified GDI font.",
            )?;
        }
        SetTextCharacterExtra(ctx.dc, 0);
        let mut text_rect = Rect::default();
        DrawTextW(ctx.dc, text_ptr, p.text.len() as i32, &mut text_rect, 0x420);
        let mut raw_glyphs = None;
        if !p.text.is_empty() && p.char_space == 0 {
            let mut indices = vec![0u16; p.text.len()];
            if GetGlyphIndicesW(
                ctx.dc,
                p.text.as_ptr(),
                p.text.len() as i32,
                indices.as_mut_ptr(),
                1,
            ) != u32::MAX
                && indices.contains(&u16::MAX)
            {
                GetGlyphIndicesW(
                    ctx.dc,
                    p.text.as_ptr(),
                    p.text.len() as i32,
                    indices.as_mut_ptr(),
                    0,
                );
                let mut size = Size::default();
                check(
                    GetTextExtentPointI(ctx.dc, indices.as_ptr(), indices.len() as i32, &mut size)
                        != 0,
                    "Cannot measure unavailable characters.",
                )?;
                text_rect.right = size.x;
                raw_glyphs = Some(indices);
            }
        }
        let mut runs = None;
        if p.char_space != 0 && !p.text.is_empty() {
            text_rect.right = text_rect
                .right
                .checked_add(2 * p.char_space * (p.text.len() as i32 - 1))
                .ok_or("The rendered text exceeds the bitmap limit.")?;
            runs = Some(shape(ctx.dc, &p.text, p.char_space)?);
        }
        let width = (text_rect.right - text_rect.left).max(1);
        let height = metric.height.max(text_rect.bottom - text_rect.top);
        check(
            width <= 16384
                && height > 0
                && height <= 8192
                && width as i64 * height as i64 <= 16000000,
            "The rendered text exceeds the bitmap limit.",
        )?;
        let stride = ((width + 31) / 32) * 4;
        let info = BitmapInfo {
            size: 40,
            width,
            height: -height,
            planes: 1,
            bit_count: 1,
            white: 0xffffff,
            ..Default::default()
        };
        let mut bits = ptr::null_mut();
        ctx.dib = CreateDIBSection(ctx.dc, &info, 0, &mut bits, ptr::null_mut(), 0);
        check(
            !ctx.dib.is_null() && !bits.is_null(),
            "Cannot allocate the GDI bitmap.",
        )?;
        ctx.old_bitmap = SelectObject(ctx.dc, ctx.dib);
        ptr::write_bytes(bits.cast::<u8>(), 255, (stride * height) as usize);
        SetTextColor(ctx.dc, 0);
        SetBkColor(ctx.dc, 0xffffff);
        SetBkMode(ctx.dc, 1);
        let mut draw_rect = Rect {
            right: width,
            bottom: height,
            ..Default::default()
        };
        if let Some(glyphs) = &raw_glyphs {
            check(
                ExtTextOutW(
                    ctx.dc,
                    0,
                    0,
                    0x10,
                    ptr::null(),
                    glyphs.as_ptr(),
                    glyphs.len() as u32,
                    ptr::null(),
                ) != 0,
                "Cannot draw unavailable characters.",
            )?;
        } else if let Some(runs) = runs.as_mut() {
            let mut pen = 0;
            for run in runs {
                hr(ScriptTextOut(
                    ctx.dc,
                    &mut run.cache,
                    pen,
                    0,
                    0,
                    ptr::null(),
                    &mut run.analysis,
                    ptr::null(),
                    0,
                    run.glyphs.as_ptr(),
                    run.count,
                    run.advances.as_ptr(),
                    ptr::null(),
                    run.offsets.as_ptr(),
                ))?;
                pen += run.width;
            }
        } else {
            DrawTextW(ctx.dc, text_ptr, p.text.len() as i32, &mut draw_rect, 0x20);
        }
        GdiFlush();
        let pixels = std::slice::from_raw_parts(bits.cast::<u8>(), (stride * height) as usize);
        let mut rgba = vec![0u8; (width * height * 4) as usize];
        for y in 0..height as usize {
            for x in 0..width as usize {
                let bit = (pixels[y * stride as usize + x / 8] >> (7 - x % 8)) & 1;
                rgba[(y * width as usize + x) * 4 + 3] = if bit == 0 { 255 } else { 0 };
            }
        }
        let mut bytes = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut bytes, width as u32, height as u32);
            encoder.set_color(png::ColorType::Rgba);
            encoder.set_depth(png::BitDepth::Eight);
            let mut writer = encoder.write_header().map_err(|error| error.to_string())?;
            writer
                .write_image_data(&rgba)
                .map_err(|error| error.to_string())?;
        }
        let true_type = (metric.pitch_and_family & 4) != 0;
        let outline = if true_type {
            text_outline(
                ctx.dc,
                &p.text,
                runs.as_deref(),
                raw_glyphs.as_deref(),
                metric.ascent,
                width,
                height,
                p.char_space,
            )
            .ok()
        } else {
            None
        };
        Ok(
            json!({"dataUrl":format!("data:image/png;base64,{}",base64::engine::general_purpose::STANDARD.encode(bytes)),
            "outlinePath":outline,"width":width,"height":height,"advanceWidth":width,"fontHeight":metric.height,"baseline":metric.ascent,
            "offsetX":0,"offsetY":0,"fontFamily":metric.pitch_and_family&0xf0,"trueType":true_type}),
        )
    }

    pub fn list() -> Result<Vec<String>, String> {
        unsafe {
            let dc = GetDC(ptr::null_mut());
            check(
                !dc.is_null(),
                "Cannot obtain the Windows font device context.",
            )?;
            struct DcGuard(Handle);
            impl Drop for DcGuard {
                fn drop(&mut self) {
                    unsafe {
                        ReleaseDC(ptr::null_mut(), self.0);
                    }
                }
            }
            let _guard = DcGuard(dc);
            let font = LogFont {
                char_set: 1,
                ..Default::default()
            };
            let mut names = Vec::<Vec<u16>>::new();
            unsafe extern "system" fn collect(
                font: *const LogFont,
                _metric: *const TextMetric,
                _kind: u32,
                data: isize,
            ) -> i32 {
                if font.is_null() {
                    return 1;
                }
                let words = &(*font).face_name;
                let name: Vec<_> = words.iter().copied().take_while(|&c| c != 0).collect();
                if !name.is_empty()
                    && name[0] != b'@' as u16
                    && !String::from_utf16_lossy(&name).trim().is_empty()
                {
                    (*(data as *mut Vec<Vec<u16>>)).push(name);
                }
                1
            }
            EnumFontFamiliesExW(dc, &font, collect, &mut names as *mut _ as isize, 0);
            names.sort_by(|a, b| {
                match CompareStringOrdinal(
                    a.as_ptr(),
                    a.len() as i32,
                    b.as_ptr(),
                    b.len() as i32,
                    1,
                ) {
                    1 => std::cmp::Ordering::Less,
                    3 => std::cmp::Ordering::Greater,
                    _ => std::cmp::Ordering::Equal,
                }
            });
            names.dedup_by(|a, b| {
                CompareStringOrdinal(a.as_ptr(), a.len() as i32, b.as_ptr(), b.len() as i32, 1) == 2
            });
            check(!names.is_empty(), "Windows returned an empty font catalog.")?;
            Ok(names.iter().map(|v| String::from_utf16_lossy(v)).collect())
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        #[test]
        fn original_native_contour_fixture() {
            let mut data = vec![0u8; 8];
            data[4..8].copy_from_slice(&24u32.to_le_bytes());
            fn point(data: &mut Vec<u8>, x: f64, y: f64) {
                for value in [x, y] {
                    let whole = value.floor();
                    data.extend_from_slice(
                        &(((value - whole) * 65536.0).round() as u16).to_le_bytes(),
                    );
                    data.extend_from_slice(&(whole as i16).to_le_bytes());
                }
            }
            point(&mut data, -1.5, 2.25);
            data.extend_from_slice(&[1, 0, 1, 0]);
            point(&mut data, 3.25, -4.5);
            data.extend_from_slice(&[2, 0, 3, 0]);
            for (x, y) in [(4.0, 5.0), (6.0, 7.0), (8.0, 9.0)] {
                point(&mut data, x, y);
            }
            data.extend_from_slice(&[3, 0, 3, 0]);
            for (x, y) in [(1.0, 2.0), (3.0, 4.0), (5.0, 6.0)] {
                point(&mut data, x, y);
            }
            let size = data.len() as u32;
            data[..4].copy_from_slice(&size.to_le_bytes());
            let mut path = String::new();
            append_outline(&mut path, &data, 10.0, 20.0, 2.0).unwrap();
            assert_eq!(
                path,
                "M17 17.75L26.5 24.5Q28 15 30 14Q32 13 36 11C22 18 26 16 30 14Z"
            );
            assert!(append_outline(&mut String::new(), &[0; 15], 0.0, 0.0, 1.0).is_err());
        }
    }
}
