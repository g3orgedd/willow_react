/* bootstrap.js - initialize CIFF editor after all modules are loaded */
(() => {
  globalThis.__GLYPH_CIFF_BOOTSTRAP_PROMISE__ = (async () => {
    const required = ["initAppLogging", "initTextFontCatalog", "initCanvas", "initUI", "initTemplateTabs", "initTemplatePresetBuilder", "startDynamicFieldValueTicker", "renderAll"];
    const missing = required.filter((name) => typeof globalThis[name] !== "function");
    if (missing.length) throw new Error(`Missing required CIFF modules: ${missing.join(", ")}`);

    // Diagnostic IPC and font inventory must not postpone the empty editor. The
    // bridge is already installed by preload; existing text is handled below.
    Promise.resolve(initAppLogging()).catch((error) => console.error("Failed to initialize application logging:", error));
    const fontCatalog = initTextFontCatalog().catch((error) => console.warn("Could not initialize font catalog:", error));
    initCanvas();
    initUI();
    initImageEditor();
    initTextBlockEditor();
    initTemplateTabs();
    initTemplatePresetBuilder();
    startDynamicFieldValueTicker();
    renderAll();
    if (state.xmlDoc && state.fields.some((field) => field.fldType !== "Barcode" && (field.printed !== false || state.showHiddenOnCanvas))) {
      // A restored label must be shown with its native preview, not a frame of
      // browser fallback text while the local font service connects/compiles.
      if (!globalThis.glyphFonts?.render) await fontCatalog;
      renderAll();
      for (let pass = 0; typeof nativeTextPreviewPending !== "undefined" && nativeTextPreviewPending.size && pass < 3; pass++) {
        await Promise.all(Array.from(nativeTextPreviewPending.values()));
        renderAll();
      }
    }
    appLogger.state("APPLICATION_READY", "Приложение полностью инициализировано и готово к работе.");
  })();
  // The runtime loader awaits the original promise and presents failures. Attach
  // a handler now as its script load event occurs after this microtask boundary.
  globalThis.__GLYPH_CIFF_BOOTSTRAP_PROMISE__.catch(() => {});
})();
