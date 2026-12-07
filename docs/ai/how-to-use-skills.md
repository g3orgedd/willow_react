# Skills Willow в Codex

Откройте репозиторий в Codex и укажите `$skill-name` в запросе для явного вызова. Для автоматического выбора Codex видит `description` и загружает инструкции по ситуации. [Официальное руководство OpenAI](https://learn.chatgpt.com/docs/build-skills#where-codex-loads-local-skills)

В [AGENTS.md](../../AGENTS.md) есть маршрутизация всех проектных Skills. `willow-ciff-roundtrip`, `willow-datamatrix`, `willow-konva-canvas` и `willow-print-preview` покрывают доменные задачи. `willow-ui-system` и `willow-i18n` покрывают интерфейс. `willow-debugging` ведёт через границы текущего runtime, `willow-regression-tests` подбирает проверки. [Инвентарь](skills-inventory.md) перечисляет источники и ревизии внешних Skills.

## Примеры запросов и ожидаемые маршруты

| Запрос Codex | Skills |
| --- | --- |
| «$willow-ui-system Подгони поле инспектора к действующему числовому контролу». | `willow-ui-system` |
| «$willow-ciff-roundtrip $willow-regression-tests Исправь сохранение MaxNoOfChars в существующем CIFF». | `willow-ciff-roundtrip`, `willow-regression-tests` |
| «$willow-datamatrix $willow-konva-canvas Проверь ModuleSize после resize». | `willow-datamatrix`, `willow-konva-canvas` |
| «$willow-print-preview $willow-debugging Воспроизведи обрезку крайнего символа при 110%». | `willow-print-preview`, `willow-debugging` → `systematic-debugging` |
| «$willow-i18n Добавь перевод подсказки для RU и EN». | `willow-i18n` |

## Проверка и обновление

- Из корня запустите `node docs/ai/validate-skills.cjs` с Node.js и `codex` в `PATH`. Валидатор использует временный профиль и локальный `skills/list` с `forceReload`, проверяет frontmatter через парсер Codex, имена папок и локальные ссылки. Обнаружение проверяется без вызова модели. Примеры выше задают ожидаемые маршруты для проверки в обычной сессии.
- Для установки или обновления возьмите каталог по зафиксированной ревизии из инвентаря. Проверьте инструкции, скрипты, сетевые вызовы и лицензию. Скопируйте проверенные файлы в `.agents/skills/<name>/`, обновите инвентарь и запустите валидатор.
- Для временного отключения переместите папку за пределы путей `.agents/skills` и пользовательских каталогов Skills. При постоянном отключении обновите маршруты в `AGENTS.md` и связанные инструкции.
- Codex обычно видит изменения автоматически. Если `$skill-name` отсутствует в текущем чате, начните новый чат из корня репозитория. Если список в новом чате устарел, перезапустите Codex. [Документация OpenAI](https://learn.chatgpt.com/docs/build-skills#where-codex-loads-local-skills)
