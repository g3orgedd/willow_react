---
name: willow-regression-tests
description: "Use when Willow changes CIFF import or save, editor state, undo/redo, template tabs, canvas interactions, or critical UI flows and needs targeted regression coverage."
---

# Регрессионные проверки Willow

## Выбор уровня проверки

1. Найди изменённый контракт и производственный путь по [карте проекта](../../../docs/ai/project-map.md). Проверь, задействованы ли Rust/WASM, классический JS, React или Electron IPC.
2. Подбери ближайшие реальные fixtures и тесты. Если исправляешь регрессию, сначала воспроизведи её на неизменённых исходниках. Запиши среду, вход, наблюдаемое поведение и ожидаемый результат.
3. Переиспользуй `node:test`, Rust-тесты и существующие сценарии Electron. Добавляй узкую проверку при пробеле в покрытии. Для автоматизации сценария сохраняй продуктовые API и существующие зависимости.
4. Для legacy-проверок сохрани исходный список падений. Сверяй имена и причины падений вместе с итоговым числом тестов.

## Где проверять

| Изменение | Начни с |
| --- | --- |
| Парсинг, round-trip, потеря XML | `tests/rust/ciff-runtime.test.cjs`, `tests/ciff-save-compatibility.test.cjs`, `tests/ciff-canonical-generation.test.cjs`, `tests/helpers/ciff-production-harness.cjs`, `tests/fixtures/` |
| Границы, drag, resize, поворот, snap | `tests/rust/geometry-runtime.test.cjs`, `tests/rust/canvas-rules-runtime.test.cjs`, `tests/field-geometry.test.cjs`, `tests/precision-move.test.cjs` |
| История, источник сохранения, вкладки | `tests/rust/template-session-runtime.test.cjs`, `tests/rust/template-snapshot-runtime.test.cjs`, `tests/editor-workspace.test.cjs` |
| DataMatrix, ссылки и зависимые поля | `tests/rust/dm-editor-runtime.test.cjs`, `tests/party-dm-profile.test.cjs`, `tests/ciff-canonical-generation.test.cjs` |
| Инспектор, хоткеи и адаптивность | `tests/rust/workspace-component-events.test.cjs`, `tests/inspector-navigation.test.cjs`, `tests/mobile-responsive-behavior.test.cjs`; при необходимости реальные действия в UI |
| Граница релизного Rust-бандла | `tests/rust/production-boundary.test.cjs`, `tests/rust/ui-preservation.test.cjs`, `scripts/rust-build-integrity.cjs` |

Контракты Rust ищи в `native/glyph-core/tests/` и в тестах рядом с реализацией.
Используй целевой тест из таблицы, затем расширяй набор по затронутым связям.

## Проверки на границах

- Для CIFF используй [$willow-ciff-roundtrip](../willow-ciff-roundtrip/SKILL.md). Сравни fixture без правок и после одной правки, затем повторно открой результат. Проверь изменённые и соседние поля, неизвестные узлы, порядок, ссылки и кодировку.
- Для истории выполни операцию, Undo, Redo и повторное открытие. Проверь значения модели, положение на холсте и dirty state. Для вкладок переключись между двумя документами с разной историей и видом холста, сохрани именно активный документ.
- Для геометрии выбери край печатной области, повороты 0/90/180/270°, один объект и группу, 100% и другой zoom. Проверь модель после завершения жеста и сохранённые координаты.
- Для зависимостей DataMatrix проверь существующий и отсутствующий источник, переименование или удаление. Проверь как preview, так и сегменты, `SrcFieldName` и `CalcData` в сохранённом XML, когда изменение относится к экспорту.
- Проверь негативный сценарий там, где операция может отказать. Например, отмена диалога или невалидное сохранение должны оставить исходный файл, историю и выбранную вкладку в согласованном состоянии.

## Запуск и побочные эффекты

- Целевая проверка с готовым WASM начинается с `node -e "require('./scripts/rust-build-integrity.cjs').verify()"`. Затем запусти, например, `node --test tests/rust/template-session-runtime.test.cjs`. Некоторые тесты запускают нативный runtime. Проверь, откуда конкретный тест берёт EXE, и передай `GLYPH_RUST_BINARY`, где он поддержан.
- `npm run rust:test` запускает Cargo-тесты workspace. `npm test` сначала собирает Rust-артефакты, а затем запускает Cargo-тесты и Node-интеграции. `npm run build` собирает защищённый renderer в режиме Rust. Используй изолированную копию, если выходы рабочего дерева должны остаться нетронутыми.
- `npm run typecheck` проверяет TS-проекты приложения и конфигурации Vite. Для запуска без записи в `node_modules/.tmp` передай отдельный временный `--tsBuildInfoFile` в `tsc -p` для каждого из двух конфигов. Сверяй скрипты с текущим `package.json`.
- `npm run test:legacy` запускает классические JS- и UI-тесты. Перед широким запуском проверь дочерние процессы и пути записи, в том числе Electron inspection и снимки в `tests/output/`. Учитывай исходные падения legacy.
- `npm run test:rust:ui` требует актуальные WASM, EXE, готовый защищённый renderer и Electron. Перед запуском UI smoke проверь профиль, каталоги вывода и сетевые адреса. В сценариях передачи заданий и конфигурации используй существующие локальные заглушки.
- Используй временные выходы для репро и сравнений. Сохраняй fixtures и замороженные эталоны, если изменённый контракт не требует их явного обновления.

## Отчёт

Укажи запуск, режим JS/Rust/WASM и количество прошедших, упавших и пропущенных тестов. Для известного падения приведи исходный результат. Для CIFF укажи fixture и ожидаемую разницу XML. Для UI укажи реально проверенные действия и среду. Проверку CLARiSOFT или физической печати подтверждай только наблюдаемым результатом этой среды.
