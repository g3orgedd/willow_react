//! Format and protocol algorithms shared by native Glyph and WebAssembly.
pub(crate) fn js_whitespace(c: char) -> bool {
    matches!(c, '\u{0009}'..='\u{000d}' | '\u{0020}' | '\u{00a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}
pub mod archive;
pub mod ciff;
pub mod clst;
pub mod code128;
pub mod dm_editor;
pub mod editor;
pub mod editor_creation;
pub mod editor_actions;
pub mod editor_dynamic;
pub mod editor_geometry;
pub mod editor_support;
pub mod library_preparation;
pub mod load_save_rules;
pub mod preferences;
pub mod preview;
pub mod preset;
pub mod preset_recipe;
pub mod printer;
pub mod qr;
pub mod save_metadata;
pub mod template_inspection;
pub mod template_snapshot;
pub mod template_session;
pub mod validation;
pub mod wizard_rules;
pub mod placement_preview;
pub mod renderer_rules;
pub mod workspace_rules;
pub mod editor_ui_rules;
pub mod workflow_rules;
pub mod workspace_presentation;

pub fn dispatch(method: &str, args: &serde_json::Value) -> Result<serde_json::Value, String> {
    let (namespace, action) = method.split_once('.').ok_or("Expected namespace.method")?;
    match namespace {
        "editorUi" => editor_ui_rules::dispatch(action, args),
        "workflowRules" => workflow_rules::dispatch(action, args),
        "workspacePresentation" => workspace_presentation::dispatch(action, args),
        "wizardRules" => wizard_rules::dispatch(action, args),
        "placementPreview" => placement_preview::dispatch(action, args),
        "rendererRules" => renderer_rules::dispatch(action, args),
        "workspaceRules" => workspace_rules::dispatch(action, args),
        "clst" => clst::dispatch(action, args),
        "ciff" => ciff::dispatch(action, args),
        "code128" => code128::dispatch(action, args),
        "printer" => printer::dispatch(action, args),
        "qr" => qr::dispatch(action, args),
        "archive" => archive::dispatch(action, args),
        "editor" => editor::dispatch(action, args),
        "editorCreation" => editor_creation::dispatch(action, args),
        "editorGeometry" => editor_geometry::dispatch(action, args),
        "editorActions" => editor_actions::dispatch(action, args),
        "preferences" => preferences::dispatch(action, args),
        "preview" => preview::dispatch(action, args),
        "inspection" => template_inspection::dispatch(action, args),
        "snapshot" => template_snapshot::dispatch(action, args),
        "templateSession" => template_session::dispatch(action, args),
        "dmEditor" => dm_editor::dispatch(action, args),
        "objectSets" | "testData" => editor_support::dispatch(namespace, action, args),
        "editorDynamic" => editor_dynamic::dispatch(action, args),
        "preset" => preset::dispatch(action, args),
        "validation" => validation::dispatch(action, args),
        "saveMetadata" => save_metadata::dispatch(action, args),
        "loadSaveRules" => load_save_rules::dispatch(action, args),
        "libraryPreparation" => library_preparation::dispatch(action, args),
        "presetRecipe" => preset_recipe::dispatch(action, args),
        _ => Err(format!("Unknown Rust method: {method}")),
    }
}

#[cfg(target_arch = "wasm32")]
mod wasm;
