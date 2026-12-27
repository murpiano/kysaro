# Kysaro

Русский&emsp;[English](README.en.md)

<p>
  <img src="docs/screenshot-ru.png" width="100%" alt="Отчёт Kysaro: ошибки заголовка и исправленный пример сообщения коммита">
</p>

Перевод примера отчёта. Вывод CLI остаётся на английском.

---

Соблюдайте единые правила именования веток, коммитов и pull request во всех проектах. Kysaro проверяет соглашения Git локально и в CI, объясняет ошибки и готовит проверяемые черновики сообщений для ручной работы и автоматизации.

[![npm](https://img.shields.io/npm/v/kysaro)](https://www.npmjs.com/package/kysaro)
[![CI](https://github.com/murpiano/kysaro/actions/workflows/ci.yml/badge.svg)](https://github.com/murpiano/kysaro/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/murpiano/kysaro?color=informational)](https://github.com/murpiano/kysaro/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-informational)](LICENSE)

[Скачать](https://www.npmjs.com/package/kysaro)

[Установка](#установка)&emsp;[CLI](#cli)&emsp;[Настройка](#настройка)&emsp;[Проверка](#проверка)

## Возможности

Проверяйте названия веток, отдельные сообщения, диапазоны коммитов, заголовки и описания PR. Создавайте редактируемые черновики коммитов, PR и слияний по настройкам проекта. Проверяйте точный текст будущего squash- или merge-коммита перед слиянием. Читайте ошибки в терминале, Markdown-отчёте или JSON со стабильными кодами ошибок.

## Как это работает

Локальные хуки `commit-msg` проверяют сообщения до записи коммита. GitHub Actions проверяет отправленные коммиты и содержимое PR. Автоматические проверки веток и будущего сообщения слияния включаются отдельно: обновление не добавляет ограничений существующим проектам.

| Контекст | Правила |
| --- | --- |
| Коммит или squash-коммит | `commits/commit.json` |
| Merge-коммит с несколькими родителями | `commits/merge.json` |
| Заголовок и описание PR | `commits/request.json` |
| Название ветки, шаблоны, проверка будущего слияния в CI | `workflow/workflow.json` |

Шаблон – отправная точка для редактирования. Проверка подтверждает формат, а не достоверность или качество описания. Kysaro не меняет сообщения, не переименовывает ветки и не выполняет слияния.

## Установка

[Скачать](https://www.npmjs.com/package/kysaro)

### Для пользователей

Установите пакет в репозитории, который хотите проверять:

```sh
npm install --save-dev kysaro
npx kysaro init
npx kysaro -m "feat: add export"
```

Инициализация устанавливает хук `commit-msg`, копирует настройки, добавляет `.github/workflows/kysaro.yml` и исключает сгенерированные отчёты из Git. Существующие файлы сохраняются. После обновления повторите инициализацию, чтобы добавить недостающие настройки. Используйте `--force` только для намеренной замены конфигурации.

Если установлен Husky, хук помещается в `.husky`, иначе – в каталог хуков Git. Добавьте настройки и workflow в коммит. Локальные хуки Git не копируются при клонировании: подключайте их для участников через принятый в проекте механизм общих хуков.

### Для разработчиков

Нужны Node.js 20 или новее, npm и Git.

```sh
git clone https://github.com/murpiano/kysaro.git
cd kysaro
npm ci
node bin/cli.js --help
```

CLI работает прямо из исходников, сборка не нужна. `npm ci` устанавливает хуки Husky этого репозитория.

## Требования

Node.js 20 или новее. Git нужен для инициализации, проверки веток и диапазонов коммитов. Интеграции CI нужны GitHub Actions и полная история репозитория (`fetch-depth: 0`).

## CLI

```text
kysaro <file>                         Проверить файл сообщения
kysaro -m <message>                   Проверить сообщение
kysaro < message.txt                  Прочитать сообщение из stdin
kysaro --range <base>..<head>          Проверить диапазон коммитов
kysaro branch [name]                  Проверить указанную или текущую ветку
kysaro template <kind>                Черновик: branch, commit, request, merge
kysaro merge <file> --method squash   Проверить точный текст squash-коммита
kysaro merge <file> --method merge    Проверить точный текст merge-коммита
kysaro ci                            Проверить событие GitHub Actions
kysaro init                          Настроить хуки, правила и CI

--json             Проверки/шаблоны: один JSON-объект в stdout
--type <kind>      Тип сообщения: commit, request или merge
--force            init: заменить существующие файлы
--help             Показать справку
--version          Показать версию
```

Коды завершения: `0` – проверка пройдена или сообщение пропущено, `1` – нарушение правил, `2` – ошибка вызова или настроек. Успешная обычная проверка не выводит текст. Текстовые проверки записывают `.kysaro/report.md`, если каталог `.kysaro` существует, и сводку задания GitHub, если она доступна. Режим JSON не записывает отчёты.

### Автоматизация

```sh
npx kysaro branch feat/add-export --json
npx kysaro template request --json
npx kysaro -m "feat: add export" --json
```

JSON содержит `schemaVersion: 1`, `exitCode` и `results`. Каждый элемент включает метку и результат с `status`, `issues` и доступными предложениями исправлений. Ошибки содержат `code`, `path`, `message` и зависящие от правила `meta`. Ошибки вызова возвращаются в объекте `error`. Вывод шаблона также содержит `template`, разрешённые `rules` и допустимые `sources`. Всегда проверяйте код завершения: пользовательский шаблон может нарушать более строгие правила проекта.

### Перед слиянием

Запишите точные заголовок и тело сообщения в файл и проверьте его:

```sh
npx kysaro merge /tmp/merge-message.txt --method squash
```

Передайте инструменту слияния тот же текст. Squash использует правила обычного коммита, включая ограничения длины строк: корректное описание PR может их нарушать. При `merge.enabled` CI дополнительно проверяет сообщение, составленное из текущих заголовка и описания PR. Сделайте статус `kysaro` обязательным и настройте GitHub на использование этих полей. Ручное изменение итогового сообщения в GitHub всё ещё позволяет обойти проверку кандидата.

### API Node.js

```js
const {lint, createLinter, lintBranch, createTemplate, COMMIT_TYPE} = require('kysaro');

const result = lint('feat: add export', {type: COMMIT_TYPE.COMMIT});
console.log(result.status, result.issues);

const check = createLinter();
check('fix: handle empty input', COMMIT_TYPE.COMMIT);

lintBranch('feat/add-export');
createTemplate('request'); // {message, rules, sources, result}
```

Все четыре точки входа принимают `cwd` с корнем проекта. `parseMessage(message)` возвращает AST сообщения. Декларации TypeScript включены в пакет.

## Настройка

Настройки находятся в `.kysaro/settings`. При отсутствии файлов правил сообщений используются настройки пакета. Некорректные настройки отражаются в диагностике; ошибки загрузки могут блокировать проверку. Настройки рабочего процесса отклоняют ошибочный JSON, неизвестные свойства и некорректные шаблоны вместо молчаливого отключения проверок.

| Файл | Назначение |
| --- | --- |
| `main/main.json` | Нормализация, уровни ошибок и пропускаемые виды сообщений |
| `commits/commit.json` | Правила обычных и squash-коммитов |
| `commits/request.json` | Правила заголовка и описания PR |
| `commits/merge.json` | Правила merge-коммитов |
| `resources/types.json`, `scopes.json`, `tokens.json` | Допустимые значения |
| `workflow/workflow.json` | Правила веток, проверки будущего слияния и шаблоны |

Файлы содержат ссылки на JSON Schema для подсказок редактора. Пути `fromFiles` считаются относительно файла настроек, в котором они указаны.

Формат заголовка по умолчанию: `type(scope): subject`. Область scope необязательна, тип пишется строчными буквами, описание содержит минимум пять символов и не заканчивается точкой. Заголовок ограничен 72 символами, для merge – 80. Тело PR и merge-сообщения должно содержать минимум 50 символов. Строки тела и footer обычного коммита ограничены 72 символами.

### Ветки и будущие сообщения слияния

Новые автоматические проверки включаются явно:

```json
{
  "$schema": "../../../node_modules/kysaro/src/settings/schemas/workflow.schema.json",
  "branch": {
    "enabled": true,
    "pattern": "(?:feat|fix|docs|ci|refactor|chore|test|build|perf|style)/[a-z0-9]+(?:-[a-z0-9]+)*",
    "ignore": ["main", "master", "develop", "dependabot/*", "renovate/*"],
    "maxLength": 100,
    "example": "feat/add-export"
  },
  "merge": {"enabled": true, "method": "squash"}
}
```

Свойства workflow объединяются со значениями по умолчанию; массивы заменяются целиком. `pattern` – регулярное выражение JavaScript без разделителей, проверяющее всё название. `ignore` поддерживает точные имена и маски `*`; недопустимые в Git имена всегда отклоняются. Явная команда `branch` проверяет ветку даже при отключённой автоматической проверке в CI. Для PR проверяется исходная ветка, а не detached HEAD рабочей копии.

### Шаблоны

`kysaro template branch` выводит `branch.example` и проверяет его по правилам веток.

Стандартный шаблон каждого типа сообщения – `{{header}}{{body}}`. Заголовок учитывает допустимые типы, области и регистр; тело добавляется, если требуется. Отдельные шаблоны можно изменить в `workflow/workflow.json`:

```json
{
  "templates": {
    "request": "{{header}}\n\n## Changes\nDescribe the behavior and why it changes.\n\n## Verification\nDescribe the checks performed and their results."
  }
}
```

Подставляются только `{{header}}` и `{{body}}`. Итоговый черновик проверяется по правилам сообщений проекта и возвращается с диагностикой. Учитывайте особые ограничения длины, footer и требования к несовместимым изменениям.

Подробные правила сообщений и коды ошибок – в [справочнике конфигурации](docs/SPEC.md). Команды рабочего процесса описаны выше.

## Проверка

```sh
npm test
npm run test:coverage
npm pack --dry-run
```

Тесты проверяют разбор сообщений, настройки, валидацию, хуки, вывод CLI, правила веток, черновики, диапазоны коммитов и кандидатов слияния в CI. CI работает на Node.js 20, 22 и 24 и проверяет состав пакета. Выпуски следуют за успешным CI в `main`; при публикации npm версия пакета берётся из проверенного тега релиза.

## Структура проекта

```text
src/cli/        Команды, хуки, интеграция GitHub Actions и отчёты
src/workflow/   Правила веток и проверяемые шаблоны сообщений
src/lib/        Разбор сообщений, загрузка настроек и валидация
src/settings/   Настройки по умолчанию и JSON Schema
```

## Ограничения

- GitHub создаёт серверные коммиты без локальных хуков. Проверка кандидата не предотвращает последующее ручное изменение сообщения.
- Сообщения `fixup!`, `squash!` и `amend!` разрешены локально, но перед успешным CI такие коммиты нужно объединить. Revert-коммиты по умолчанию пропускаются.
- Старые поля `generator`, `analyzer` и `fixer` сохранены для совместимости; соответствующие этапы неактивны. Команда `template` от них не зависит.

---

<a href="https://github.com/murpiano"><img src="resources/murpiano-signature.gif" alt="Authored by murpiano" height="95"></a>
