# Карта Glyph Studio

Аудит рабочего дерева от 20.11.2026 на базе Git `65d715f011ec` с уже имевшимися локальными правками. [package.json](../../package.json) и [Cargo.toml](../../Cargo.toml) указывают версию 2.5.1. Проверяйте путь вызова в своём checkout перед правкой. Он зависит от режима запуска.

## Запуск и границы

- [index.html](../../index.html) подготавливает тему и язык, подключает `public/styles.css` и запускает [src/main.tsx](../../src/main.tsx). React 18 монтирует `App` в `#root`. TypeScript и Vite 5 подтверждаются [package.json](../../package.json), `tsconfig*.json` и [vite.config.ts](../../vite.config.ts).
- `dev`, `build`, `test` и `desktop:dev` включают Rust по умолчанию. [`initializeRustCore`](../../src/utils/rustCore.ts) загружает WASM до React. [Реестр классических модулей](../../src/domain/ciffEditorModules.ts) и [хук запуска](../../src/hooks/useCiffEditorRuntime.ts) задают порядок загрузки Konva, классического JS, адаптеров `rust-*.js` и `90-bootstrap.js`. Классический код обслуживает DOM, события и холст. При сборке [rust-production.cjs](../../scripts/rust-production.cjs) исключает заменённые legacy-реализации. Скрипты с `:legacy` запускают отдельный режим сравнения. Rust-режим сообщает об ошибке инициализации явно.
- Desktop запускается из [electron/main.cjs](../../electron/main.cjs). [preload.cjs](../../electron/preload.cjs) предоставляет JS-интерфейсы через IPC. [rust-runtime.cjs](../../electron/rust-runtime.cjs) связывает main с отдельным процессом `native/glyph-runtime` для шрифтов, принтерных операций, библиотеки и версий. `native/glyph-core` содержит правила редактора и CIFF, в том числе вызовы через WASM. Vite служит веб-входом и имеет локальные плагины для графики и шрифтов.

## Рабочие подсистемы

| Зона | Активные пути и контракты |
| --- | --- |
| UI | [AppLayout](../../src/components/AppLayout.tsx) монтирует панели, холст и модальные окна. [public/styles.css](../../public/styles.css) определяет `--md-sys-color-*`, `--app-*`, темы и брейкпоинты. Используйте `.btn`, `.input`, `.select`, [MaterialSelect](../../src/components/MaterialSelect.tsx), [ModalCloseButton](../../src/components/ModalCloseButton.tsx) и [SearchField](../../src/components/SearchField.tsx) по действующим примерам. `50-inputs.js` улучшает нативные select и number. |
| Состояние, история и вкладки | [00-core.js](../../public/modules/00-core.js) держит состояние редактора. [40-editor.js](../../public/modules/40-editor.js) обслуживает поля и инспектор. `pushHistory`, `undo` и `redo` находятся в [60-history-save.js](../../public/modules/60-history-save.js). `captureActiveTemplateTab` и `switchTemplateTab` в [70-template-tabs.js](../../public/modules/70-template-tabs.js) сохраняют и восстанавливают рабочее состояние. Rust-правила лежат в `template_session.rs` и `template_snapshot.rs`. |
| CIFF/XML | `readFileSmart` и `loadXml` в [20-xml-load.js](../../public/modules/20-xml-load.js) ведут от входных байтов к модели. `prepareCiffForSave` и `encodeUtf16leWithBom` в `60-history-save.js` ведут от модели к выходному файлу. Смотрите `rust-ciff-adapter.js`, `rust-load-save-adapter.js`, `rust-save-adapter.js`, `rust-validation-adapter.js` и [`native/glyph-core/src/ciff/`](../../native/glyph-core/src/ciff/). Экспорт CIFF использует UTF-16LE с BOM, строку XML-декларации с CRLF и завершающий CRLF. Осмысленные пробелы и переводы строки в теле сохраняются. Импорт принимает более широкий набор кодировок. |
| Холст | [CanvasWorkspace.tsx](../../src/components/CanvasWorkspace.tsx) даёт точки монтирования. [10-canvas-ui.js](../../public/modules/10-canvas-ui.js) владеет stage, слоями, Transformer, видом и пересчётом координат. [30-rendering.js](../../public/modules/30-rendering.js) строит объекты, их границы и линейки. `rust-canvas-adapter.js` и `rust-geometry-adapter.js` подключают `renderer_rules/canvas.rs` и `editor_geometry.rs`. Zoom меняет отображение. Размеры CIFF, рабочей области и предельные размеры принтера хранятся и проверяются отдельно. |
| DataMatrix | [DataMatrixModal.tsx](../../src/components/DataMatrixModal.tsx), `40-editor.js`, `30-rendering.js` и `rust-dm-editor-adapter.js` связывают инспектор, сегменты и preview. В Rust смотрите `dm_editor.rs`, `ciff/datamatrix.rs`, `ciff/dm_geometry.rs`. Сравнивайте ссылки и сериализованные значения независимо от визуального вида кода. |
| Текстовый preview | [04-native-text-preview.js](../../public/modules/04-native-text-preview.js) управляет запросами и кэшем для Konva. `rust-preview-adapter.js` использует `preview.rs`. Windows GDI/Uniscribe живут в [fonts.rs](../../native/glyph-runtime/src/fonts.rs). Экранную геометрию сверяйте отдельно от CIFF-полей `Pitch`, `XMag`, `Orientation`. |
| Язык и тема | [05-i18n.js](../../public/modules/05-i18n.js) задаёт словарь RU/EN, `t`, `UI_TRANSLATION_TARGETS` и `onUiLanguageChange`. [06-theme.js](../../public/modules/06-theme.js) применяет `system`/`light`/`dark`. Технические значения CIFF сохраняют исходную форму. |

Для CIFF/Videojet/ClStVersionInfo сначала прочитайте нужные разделы [GLYPH_CONTEXT.md](../../GLYPH_CONTEXT.md) по правилу AGENTS.md. В файле есть исторические этапы миграции и гипотезы. Назначение размеров проверяйте в активном парсере и тестах: `ImageWidth/Height` описывают использованные границы, текущий Glyph хранит габариты шаблона в `MaxImageWidth/Height`, доступные пределы оборудования определяются отдельно.

## Команды и границы проверок

| Команда | Что покрывает |
| --- | --- |
| `npm test` | Основной Rust-режим. Сначала пересобирает WASM и native runtime, затем запускает [test-rust.cjs](../../scripts/test-rust.cjs). |
| `npm run rust:test` | Cargo-тесты workspace по lockfile. |
| `npm run test:legacy` | Явный JS/host baseline `tests/*.test.cjs`. Некоторые тесты запускают Electron и пишут в `tests/output`. |
| `npm run typecheck` · `npm run build` | Проверка TS и обычная Rust + Vite сборка. `tsc -b` пишет кэш, сборка обновляет `target/`, `public/native/` и `dist/`. Скрипт `lint` в манифесте отсутствует. |
| `npm run test:rust:ui` | Сценарии Electron с собранным Rust renderer. Требования и создание артефактов задаёт [test-rust-ui.cjs](../../scripts/test-rust-ui.cjs). |
| `npm run ciff:compare -- <reference> <candidate>` | Структурное сравнение двух файлов. Проверенные образцы берите из [tests/fixtures/](../../tests/fixtures/) и определяйте назначение по использующим их тестам. |

Покрытие существующих smoke-сценариев конечное. Проверяйте изменения внешнего вида, фокуса и локализации в затронутых состояниях. XML/byte parity, браузерный preview, приём файла ClariSoft и печать на оборудовании требуют разных проверок. Симуляторы и сохранённые readback-данные покрывают только свои сценарии.

## Снимок проверок 20.11.2026

TypeScript прошёл для обоих конфигов, Cargo в offline-режиме — 49/49. Интеграции Rust/WASM и пять native service suites — 610/610 с проверенными готовыми EXE и WASM. CIFF corpus сообщил о 923 разобранных моделях, 922 сохранениях и одном отклонённом входе. Фокусные прогоны CIFF — 122/122, DataMatrix и геометрия — 68/68, текстовый preview — 28/28.

В legacy Node-наборе 730 из 764 тестов прошли. Среди 34 исходных падений есть проверки разметки и поведения workspace, toolbars, панелей и адаптивности, а также startup/dynamic preview и preload. Electron inspection выполнялся отдельно в обоих режимах с временными профилями и выходами. Скрипты завершились успешно после 25 legacy-проверок и 1946 проверок Rust-режима по своим счётчикам.

Vite собрал Rust renderer во временной копии с текущей конфигурацией. Верифицировано 147 хешей output, Vite сообщил о чанке JS больше 500 кБ. Полный `npm test`, desktop UI gate, упаковка, внешний ClariSoft и физическая печать в этом аудите не запускались.

<details>
<summary>Команды прогонов</summary>

Из корня проекта в PowerShell, с установленными зависимостями:

```powershell
foreach ($config in 'app', 'node') {
  $cache = Join-Path ([IO.Path]::GetTempPath()) ("glyph-$([guid]::NewGuid()).tsbuildinfo")
  node node_modules/typescript/bin/tsc -p "tsconfig.$config.json" --pretty false --incremental --tsBuildInfoFile $cache
}
node -e "require('./scripts/rust-build-integrity.cjs').verify()"
node --test tests/ciff-canonical-generation.test.cjs tests/ciff-save-compatibility.test.cjs tests/ciff-template-dimensions.test.cjs
node --test tests/ciff-conservative-roundtrip.test.cjs tests/ciff-clarisoft-roundtrip.test.cjs
node --test tests/datamatrix-editor-ui.test.cjs tests/party-dm-profile.test.cjs tests/field-geometry.test.cjs
node --test tests/native-text-preview.test.cjs tests/native-text-vector-preview.test.cjs tests/preview-performance.test.cjs
```

Широкие Node-наборы, разделённые по runtime. Проверки `template-inspection` запускают Electron и поэтому выполнялись отдельно:

```powershell
$suite = (Get-ChildItem -LiteralPath tests -Filter '*.test.cjs' | Where-Object Name -ne 'template-inspection.test.cjs').FullName
node --test @suite

$env:GLYPH_RUST_BINARY = (Resolve-Path -LiteralPath 'target/release/glyph-runtime.exe').Path
$suite = (Get-ChildItem -LiteralPath tests/rust -Filter '*.test.cjs' | Where-Object Name -ne 'template-inspection.test.cjs').FullName
$services = @('native/tests/printer-service.cjs', 'native/tests/template-library.cjs', 'native/tests/printer-config.cjs', 'native/tests/ciff-validation.cjs', 'native/tests/ciff-save-metadata.cjs')
node --test @suite @services
```

- Cargo: `cargo test --workspace --locked --offline --target-dir <temp>/target`. Использовались установленный GNU toolchain из `.tools/rustup/toolchains/stable-x86_64-pc-windows-gnu` и временный `CARGO_HOME` с копиями `registry/cache` и `registry/index` из `.tools/cargo`. В `PATH` добавлены `bin` и `lib/rustlib/x86_64-pc-windows-gnu/bin/self-contained` toolchain, `RUSTC`/`RUSTDOC` указывают на его двоичные файлы.
- Renderer: во временной копии со скопированными исходниками и доступом к установленным зависимостям выставлены `VITE_GLYPH_RUST=1` и `GLYPH_RUST_CORE=1`. Выполнены `node --input-type=module -e "import {build} from 'vite'; await build({cacheDir: '.vite-cache'});"` и `node -e "require('./scripts/source-protection.cjs').verifyRenderer()"`.
- Electron: копии [`tests/template-inspection-browser.cjs`](../../tests/template-inspection-browser.cjs) и [`tests/rust/template-inspection-browser.cjs`](../../tests/rust/template-inspection-browser.cjs) запущены установленным `electron.exe` через временную обёртку. Она выставляла `app.setPath('userData', ...)` и `app.setPath('sessionData', ...)` до `require()` соответствующего сценария. Fixtures и необходимые research CIFF скопированы с сохранением путей, отчёты и скриншоты записаны во временную копию.

</details>
