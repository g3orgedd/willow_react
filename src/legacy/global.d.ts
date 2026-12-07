declare global {
  interface GlyphLogPayload {
    category?: 'application' | 'actions' | 'files' | 'state' | 'errors';
    level?: 'TRACE' | 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | 'FATAL';
    event?: string;
    message?: string;
    source?: string;
    timestamp?: string;
    details?: unknown;
  }

  interface GlyphLoggerBridge {
    log(payload: GlyphLogPayload): void;
    getInfo(): Promise<{
      baseDir: string;
      sessionId: string;
      appVersion: string;
      files: Record<string, string>;
      lastWriteError: { name: string; message: string } | null;
    }>;
    flush(): Promise<unknown>;
  }

  interface Window {
    glyphRust?: { call(method: string, args?: unknown): unknown };
    createGlyphRust?: (bytes: Response | ArrayBuffer) => Promise<{ call(method: string, args?: unknown): unknown }>;
    glyphVersions?: {
      list(): Promise<import('../utils/templateVersions').TemplateVersion[]>;
      get(id: string): Promise<import('../utils/templateVersions').TemplateVersion & { xml: string }>;
      save(request: import('../utils/templateVersions').VersionRequest): Promise<import('../utils/templateVersions').TemplateVersion>;
      rename(request: { id: string; label: string }): Promise<import('../utils/templateVersions').TemplateVersion>;
      remove(id: string): Promise<void>;
    };
    captureTemplateTabForHistory?: (tabId: string) => { name: string; xml: string };
    focusTemplateInspectionIssue?: (issue: import('../utils/templateInspection').InspectionIssue) => boolean;
    glyphPrinter?: {
      checkWebMonitor(request: { host: string }): Promise<{ url: string }>;
      listJobs(request: { host: string; port: number }): Promise<{ jobs: { name: string; size: number | null }[] }>;
      downloadJob(request: { host: string; port: number; name: string }): Promise<{ name: string; data: Uint8Array; text: string }>;
      deleteJob(request: { host: string; port: number; name: string; confirmed: true }): Promise<{ name: string; deleted: true; jobs: { name: string; size: number | null }[] }>;
      uploadJob(request: { host: string; port: number; name: string; data: Uint8Array; expectedSha256?: string }): Promise<
          { conflict: true; name: string; sha256: string } | { conflict?: false; name: string; size: number; verified: true; normalized?: boolean }>;
      readConfiguration(request: { host: string; port: number }): Promise<{ xml: string }>;
      applyChanges(request: {
        host: string; port: number;
        changes: { path: string[]; type: string; value: string; previousValue: string }[];
      }): Promise<{ xml?: string; applied: number }>;
    };
    prepareTemplateForPrinter?: (filename: string) => { name: string; data: Uint8Array };
    getPrinterTemplateTabs?: () => { id: string; name: string; active: boolean; dirty: boolean; hasDocument: boolean }[];
    prepareTemplateTabForPrinter?: (tabId: string) => { name: string; data: Uint8Array };
    openXmlInNewTemplateTab?: (text: string, filename: string, options?: { notifyOnError?: boolean }) => unknown;
    glyphStartup?: {
      ready(state: { status: 'ready' | 'error'; language?: string; theme?: string }): void;
    };
    glyphWindowChrome?: {
      minimize(): void;
      toggleMaximized(): void;
      close(): void;
      onMaximizedChange(callback: (maximized: boolean) => void): () => void;
    };
    __GLYPH_UI_BOOT__?: { language: 'en' | 'ru'; leftPanelCollapsed: boolean; inspectorCollapsed: boolean };
    __GLYPH_CIFF_BOOTSTRAP_PROMISE__?: Promise<void>;
    applyUiTranslations?: (root?: Document, language?: string) => void;
    translateUi?: (key: string, params?: Record<string, unknown>, language?: string) => string;
    matchesPrimaryShortcut?: (event: KeyboardEvent, code: string, key: string) => boolean;
    glyphSystemTickCount?: () => number;
    CIFF_EDITOR_MODULE_FLAGS?: Record<string, boolean>;
    CIFF_EDITOR_MODULE_LIST?: readonly unknown[];
    __GLYPH_CIFF_RUNTIME_PROMISE__?: Promise<void>;
    __GLYPH_CIFF_RUNTIME_READY__?: boolean;
    Konva?: unknown;
    glyphLogger?: GlyphLoggerBridge;
    glyphFonts?: {
      list(): Promise<{ families: string[] }>;
      render(request: {
        text: string; face: string; pitch: number; pitchResolution?: number;
        bold?: boolean; italic?: boolean; xMag?: number; yMag?: number;
        charSpace?: number; xRes?: number; yRes?: number;
      }): Promise<{
        dataUrl: string; outlinePath?: string | null; width: number; height: number; advanceWidth: number;
        fontHeight: number; baseline: number; offsetX: number; offsetY: number;
        fontFamily: number; trueType: boolean;
      }>;
    };
  }
}

export {};
