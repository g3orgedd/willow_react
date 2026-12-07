---
name: willow-konva-canvas
description: "Use when Willow changes Konva drag, resize, rotation, multi-selection, snapping, alignment, hit bounds, placement, pan, zoom, rulers, or canvas preview interactions."
---

# Холст Willow

## Точки входа

- Начни с `src/components/CanvasWorkspace.tsx` для разметки холста. Порядок загрузки Konva, классических модулей и адаптеров определяется в `src/hooks/useCiffEditorRuntime.ts` и `src/domain/ciffEditorModules.ts`.
- В `public/modules/10-canvas-ui.js` найди `initCanvas`, слои `gridLayer`, `objLayer`, `uiLayer`, `Transformer`, его события, pan и `setZoom`.
- В `public/modules/30-rendering.js` ищи `renderRulers`, `getFieldRenderedBoundsInternal`, `refreshFieldCanvasPreview`, `resolveMultiDragDelta`, `finishMultiFieldDrag`, `setSelectedNames`. Для шага сетки и guide snap открой `public/modules/50-inputs.js` и найди `snapPoint`, `findClosestAlignmentSnap`.
- Для размещения сначала определи этап. Модель и узлы предпросмотра находятся в `public/modules/11-placement-preview-fields.js` и `public/modules/12-placement-pointer-preview.js`; изменение уже размещённого объекта проходит через canvas/editor handlers.
- Для режима Rust проследи замены в `public/modules/rust-canvas-adapter.js`, `public/modules/rust-geometry-adapter.js`, `public/modules/rust-renderer-adapter.js`. Правила выполняются в `native/glyph-core/src/renderer_rules/canvas.rs`, `native/glyph-core/src/editor_geometry.rs` и соседних модулях. События Konva и DOM остаются в хосте.

## Координаты и границы

1. Перед изменением отметь единицы для каждого входа и выхода. `INTERNAL_PER_MM = 100` даёт 0,01 мм на единицу. `getPixelsPerMm()` даёт `MM_TO_PX_BASE * zoomPct / 100` с базой 12. Используй `internalToMm`, `mmToInternal`, `mmToPx`, `pxToMm`. Квантуй к целым внутренним единицам на границе записи в модель.
2. Уточни систему координат события и измерения. Для указателя stage учитывай pan и смещения по шаблону `pxToMmWorld(px, py)`. Для узлов сравнивай прямоугольники в общей системе layer/world; `getTransform()` и `getClientRect()` работают в разных контекстах в зависимости от target и параметров.
3. Проверь `transformLocalBoundsForOrientationInternal` для 0/90/180/270° и прямоугольного объекта. Проследи положение после поворота, обмен осей и какой угол является origin. Для групп проверь сохранение взаимных расстояний и остановку движения по крайнему объекту.
4. Сверяй номинальную `geom`, визуальный hit/selection bounds и использованные размеры для CIFF отдельно. `getPrintableAreaBoundsInternal` и `getHardwareAreaBoundsInternal` отвечают за разные пределы. Для импортированного overflow и скрытых полей соблюдай текущие правила ограничений, включая отдельный учёт вспомогательных полей.
5. Для текста учитывай свежесть `.SelectionBounds` после resize. Для DataMatrix проверь `getDataMatrixResizeMetrics` и `applyDataMatrixResizeMetricsAfterGeometryChange`. Используй [$willow-datamatrix](../willow-datamatrix/SKILL.md), если меняется размер модуля или сохранённый BcH.

## Жест, модель и история

- Проследи обработчики начала, промежуточного движения и конца жеста. Сопоставь начальный снимок, временное преобразование Konva, изменение модели и окончательную перерисовку.
- Во время активного transform сохраняй узлы, которыми владеет Transformer. При завершении соблюдай существующую фиксацию модели и нормализацию масштаба узла, чтобы resize повторно работал с handles после repaint.
- Переиспользуй существующие публичные операции Konva, если они покрывают задачу. При работе с текущим proxy Transformer учитывай предусмотренную обработку его отсутствия. Вендорный `public/libs/konva.min.js` оставляй без правок.
- Для drag проверь порядок snap и clamp, zero-delta и отмену. Для multi-select сохрани primary selection, выключенное перетаскивание при pan и согласованность инспектора.
- История проходит через `pushHistory`, `undo`, `redo` в `public/modules/60-history-save.js` и Rust-адаптеры снимков. Для вида вкладки проверь `captureCurrentTemplateView` и `restoreTemplateTabState` в `public/modules/70-template-tabs.js`. Zoom и pan меняют вид; они должны сохранять геометрию модели.

## Проверка

- Для Rust/WASM выполни `node --test tests/rust/canvas-rules-runtime.test.cjs tests/rust/geometry-runtime.test.cjs` после проверки актуальности артефактов. При изменении истории добавь `tests/rust/template-session-runtime.test.cjs`. Для размещения есть `tests/rust/placement-preview-runtime.test.cjs`.
- Для хоста JS выполни `node --test tests/field-geometry.test.cjs tests/precision-move.test.cjs tests/canvas-text-editing.test.cjs` для связанных контрактов.
- В UI проверь мышь и доступный touch/узкий режим, один объект и группу, тот же жест при 100% и другом zoom, включённый snap, подход к границе, повторный resize после Undo/Redo. При изменении view проверь ruler после pan и переключение вкладок с разным zoom.
- Сверь положение рамки, значения в инспекторе, модель и сериализованные координаты после повторного открытия, если операция меняет CIFF.

## Отчёт

Назови затронутый хост/адаптер, единицы и системы координат, проверенные жесты и ограничения. Укажи результаты в JS и Rust/WASM по фактически запущенным проверкам. Если не было интерактивного прогона, зафиксируй, какой визуальный или pointer-сценарий остался.
