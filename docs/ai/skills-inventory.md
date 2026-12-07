# Инвентарь Skills Willow

Внешние источники проверены 20.11.2026. Установленные навыки лежат в `.agents/skills/` этого checkout. Проектные инструкции применяются и при вызове стороннего Skill. [Обнаружение локальных Skills в Codex](https://learn.chatgpt.com/docs/build-skills#where-codex-loads-local-skills).

## Проектные Skills

| Имя | Источник | Установлен | Версия | Триггер | Назначение | Особенности | Обновление |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `willow-ciff-roundtrip` | Willow | Да | Текущий checkout | Открытие, изменение и запись CIFF/XML | Проверяет структуру, связи и байты round-trip | Эталонные файлы открывать на чтение | Вместе с контрактом CIFF |
| `willow-regression-tests` | Willow | Да | Текущий checkout | Изменение поведения редактора | Выбирает тесты активного runtime и проверяет сценарий пользователя | Использовать подходящие фикстуры и временный вывод | Вместе с тестовыми командами |
| `willow-ui-system` | Willow | Да | Текущий checkout | Диалоги, формы, темы, адаптивность | Направляет к действующим контролам и CSS | Проверять фокус, клавиатуру и обе темы | Вместе с компонентами |
| `willow-konva-canvas` | Willow | Да | Текущий checkout | Drag, resize, zoom, snap, поворот | Связывает координаты холста с геометрией и историей | Проверять активный путь модели | Вместе с адаптерами холста |
| `willow-datamatrix` | Willow | Да | Текущий checkout | Профили, сегменты, модули DataMatrix | Покрывает размеры, сериализацию и ссылки полей | Проверять запись и preview | Вместе с профилями и фикстурами |
| `willow-debugging` | Willow | Да | Текущий checkout | Сбои сохранения, состояния и предпросмотра | Указывает точки трассировки Willow для `systematic-debugging` | Использовать локальные данные без секретов | Вместе с границами runtime |
| `willow-print-preview` | Willow | Да | Текущий checkout | Метрики шрифтов, Pitch, XMag, обрезка, масштаб | Привязывает измерения текста к данным и пути рендера | Указывать среду визуальной проверки | Вместе с метриками и рендером |
| `willow-i18n` | Willow | Да | Текущий checkout | UI-текст, подсказки и доступные имена | Использует действующий словарь и механизм смены языка | Сохранять значения CIFF | Вместе со словарём |

## Сторонние Skills

| Имя | Источник | Установлен | Ревизия | Триггер | Причина решения | Лицензия, зависимости и безопасность | Обновление |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `systematic-debugging` | [obra/superpowers](https://github.com/obra/superpowers/tree/22f0b463e7a5e579904dd6211a520321035526f7/skills/systematic-debugging) | Да, адаптация Willow | `22f0b463e7a5e579904dd6211a520321035526f7` | Межслойный или трудно воспроизводимый сбой | Общий метод поиска первопричины дополняет карту Willow | MIT. Локальные инструкции и справки. Bash-помощник, Bash-примеры диагностики секретов и TypeScript-пример с импортами Lace исключены из проектной установки | Процедура ниже |
| `verification-before-completion` | [obra/superpowers](https://github.com/obra/superpowers/tree/22f0b463e7a5e579904dd6211a520321035526f7/skills/verification-before-completion) | Да, адаптация Willow | `22f0b463e7a5e579904dd6211a520321035526f7` | Проверка результата сложной правки | Связывает заявления о результате с фактическими проверками | MIT. Только Markdown и лицензия. Регрессию подтверждать на исходном воспроизведении или в изолированной копии | Процедура ниже |
| `test-driven-development` | [obra/superpowers](https://github.com/obra/superpowers/tree/22f0b463e7a5e579904dd6211a520321035526f7/skills/test-driven-development) | Нет | `22f0b463e7a5e579904dd6211a520321035526f7` | Общий процесс TDD | `willow-regression-tests` учитывает уже существующее тестовое покрытие и режимы Willow | MIT. Markdown и справка. Upstream предписывает удаление реализации, если её написали до теста | Повторный аудит при необходимости |
| `web-design-guidelines` | [vercel-labs/agent-skills](https://github.com/vercel-labs/agent-skills/tree/1a2c79d4e6c4a2283dc2c614b6538cbe1ed5ca62/skills/web-design-guidelines) | Нет | `1a2c79d4e6c4a2283dc2c614b6538cbe1ed5ca62` | Запрошенное ревью доступности и UX | Проверки Willow уже описаны в `willow-ui-system` | Лицензия в проверенном Skill и дереве репозитория не указана. При вызове подтягивает инструкции из меняющегося `main` другого репозитория | Повторный аудит лицензии и зафиксированных рекомендаций |
| `vercel-react-best-practices` | [vercel-labs/agent-skills, папка react-best-practices](https://github.com/vercel-labs/agent-skills/tree/1a2c79d4e6c4a2283dc2c614b6538cbe1ed5ca62/skills/react-best-practices) | Нет | `1a2c79d4e6c4a2283dc2c614b6538cbe1ed5ca62` | Производительность React | Часть правил применима. Руководство включает Next.js, SSR и более новые API React, в Willow используется React 18 с Vite | MIT заявлена в frontmatter. Справочный Markdown с примерами. Для чтения скрипты не требуются | Повторный аудит при задаче оптимизации React |
| `playwright` | [openai/skills](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/playwright) | Нет | `49f948faa9258a0c61caceaf225e179651397431` | Браузерная автоматизация из терминала | В checkout есть smoke-сценарии Electron. `playwright-cli` в PATH не найден | Apache-2.0 и NOTICE. Upstream предполагает Bash, путь в профиле и непинованный пакет `@playwright/cli` через `npx` | Рассмотреть при отдельной браузерной задаче |

## Воспроизводимая установка и обновление

Проверенные upstream-папки загружены во временный каталог встроенным `skill-installer`. Для восстановления этой версии запустите команду ниже из PowerShell без переданных GitHub-токенов. `--dest` должен указывать на новый временный каталог.

```powershell
python -B <путь-к-install-skill-from-github.py> --repo obra/superpowers --ref 22f0b463e7a5e579904dd6211a520321035526f7 --method download --dest <временный-каталог> --path skills/systematic-debugging skills/verification-before-completion
```

Сравните скачанные файлы с локальными и сохраните `LICENSE` из [той же ревизии](https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/LICENSE) в каждой папке. При обновлении перенесите правила локального запуска, ссылки Codex и проверки в изолированной копии. Оба upstream `SKILL.md` адаптированы. Справки `root-cause-tracing.md` и `condition-based-waiting.md` сокращены в местах, где вызывались исключённые примеры. `defense-in-depth.md` и лицензия сохранены побайтно. Проверка ссылки на `willow-regression-tests` входит в локальную валидацию.

Для новой ревизии просмотрите полный diff инструкций, справок, скриптов и лицензии до копирования. Обновите фиксированный SHA и этот инвентарь, затем выполните проверки из [руководства](how-to-use-skills.md). Сторонние скрипты и команды из примеров при установке не запускались.
