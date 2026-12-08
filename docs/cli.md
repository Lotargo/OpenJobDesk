# Справочник CLI и MCP

Все команды выполняются в контейнере `app` поверх общей базы PostgreSQL 18. В примерах используются вымышленные данные. Для передачи реальных личных данных применяйте MCP или флаг `--stdin`, чтобы текст не оставался в истории команд. Полные схемы ввода находятся в [src/input.ts](../src/input.ts).

Список доступных групп и действий возвращает `docker compose exec -T app jobs --help`. Команды ниже рассчитаны на Bash или PowerShell 7.3 и новее.

## Профили и контекст

```sh
docker compose exec -T app jobs user create --user u1 --data '{"name":"Алексей"}'
docker compose exec -T app jobs profile create --user u1 --profile p1 --data '{"name":"IT","work_formats":["удалённо"]}'
docker compose exec -T app jobs resume create --user u1 --profile p1 --resume r1 --data '{"name":"ML-инженер","site_id":"cv1"}'
docker compose exec -T app jobs platforms update --user u1 --profile p1 --platform hh --enabled --account-id demo1
docker compose exec -T app jobs keywords update --user u1 --profile p1 --items '[{"phrase":"SQL","weight":4},{"phrase":"стажёр","exclude":true}]'
docker compose exec -T app jobs rules update --user u1 --profile p1 --items '[{"text":"Отвечай кратко."}]'
docker compose exec -T app jobs profile context --user u1 --profile p1 --resume r1
```

Операция `update` для `rules` и `keywords` заменяет список целиком. У `user`, `profile` и `resume` обновляются только переданные поля. При использовании `--stdin` он указывается единственным параметром после действия, а на вход подаётся JSON с полями вызова без `action`.

## Навыки и стиль письма

```sh
docker compose exec -T app jobs profile update --user u1 --profile p1 --data '{"github_profiles":["https://github.com/example-analyst"]}'
docker compose exec -T app jobs profile skill_save --user u1 --profile p1 --github-profile https://github.com/example-analyst --skill SQL --detail "Строил отчёты по когортам." --visibility public
docker compose exec -T app jobs profile skill_list --user u1 --profile p1 --skill SQL
docker compose exec -T app jobs rules sample_add --user u1 --source chat --purpose chat --title Встреча --body "Да, в среду удобно."
docker compose exec -T app jobs rules sample_list --user u1 --limit 10
docker compose exec -T app jobs rules style_rule_add --user u1 --text "Пиши коротко."
docker compose exec -T app jobs rules style_get --user u1
```

Действие `skill_save` сохраняет одну заметку по названию навыка и источнику. Профили одного человека с общей ссылкой GitHub используют одни и те же заметки. Для закрытых проектов используйте `--visibility private` и не включайте в описание имена заказчиков, ссылки или код.

Образцы и стиль принадлежат человеку. [Навык письма](../.agents/skills/write-like-me/SKILL.md) описывает, как собрать стиль из примеров. Агент сохраняет его через `rules style_update`, передавая краткое описание в `summary` и идентификаторы образцов в `sample_ids`. Операция `profile context` возвращает выводы и активные правила. Оригиналы текстов доступны по запросу.

## Площадки

На одного пользователя можно завести несколько профилей. Один профиль связан с одним аккаунтом на одной площадке. Метка аккаунта уникальна в пределах пользователя. Для второго сайта используйте новую метку. В примере пользователь `u1` уже создан.

```sh
docker compose exec -T app jobs profile create --user u1 --profile p2 --data '{"name":"IT на Хабре"}'
docker compose exec -T app jobs platforms update --user u1 --profile p2 --platform habr --account-id demo2 --enabled
docker compose exec -T app jobs platforms list --user u1 --profile p2
docker compose exec -T app jobs resume create --user u1 --profile p2 --resume r1 --data '{"name":"ML-инженер","site_id":"example-user"}'
docker compose exec -T app jobs recommendations refresh --user u1 --profile p2 --resume r1 --platform habr
docker compose exec -T app jobs recommendations list --user u1 --profile p2 --resume r1 --platform habr --status open --limit 10
```

В `platforms list` поле `browser_import` означает поддержку передачи через браузер. Поле `promotion` указывает на доступность таймера поднятия, сейчас он есть только для hh. Фильтр `--status` принимает `open`, `applied` или `archived`. Без фильтра в список попадут и карточки без статуса. Статус относится к моменту сбора. Отметки о прежних откликах не увеличивают счётчик.

Для сайта без адаптера укажите в `--platform` его точный домен в нижнем регистре, например `jobs.example.uz`. Подключите его через `platforms update` в отдельном профиле тем же способом. Для `recommendations refresh` передайте `packet` через MCP или `--stdin`, либо используйте `--file feed.json` из папки обмена. Файл содержит [пакет выдачи](../BROWSER.md) без поля `page`, с `complete=true`. Прямые HTTPS-ссылки должны вести на этот домен, например `https://jobs.example.uz/post/101`. Для `resume refresh` используйте `packet`. Схему PostgreSQL менять не нужно.

## Резюме и рекомендации

Для первых двух команд включите [локальную форму](guide.md#ручной-запуск-без-плагина) и привяжите реальное резюме. Ответ `awaiting_browser` означает, что форма ждёт данных от агента. Остальные команды читают уже сохранённые вакансии. Вместо `101` подставьте ID из полученного списка.

```sh
docker compose exec -T app jobs resume refresh --user u1 --profile p1 --resume r1 --platform hh
docker compose exec -T app jobs recommendations refresh --user u1 --profile p1 --resume r1 --platform hh
docker compose exec -T app jobs recommendations list --user u1 --profile p1 --resume r1 --platform hh --limit 25 --titles-only
docker compose exec -T app jobs recommendations list --user u1 --profile p1 --resume r1 --platform hh --query PostgreSQL --search-in description --offset 0 --limit 10 --sort relevance
docker compose exec -T app jobs recommendations get --user u1 --profile p1 --resume r1 --platform hh --id 101
```

Обычный список возвращает ID и название. Для получения описаний добавьте `--include-description`. Поле `feed_count` показывает размер всей выдачи, `missing_descriptions` считает вакансии без полного описания, а `total` отражает число совпадений до разбивки на страницы. Одинаковые тексты с разными ID сохраняются раздельно. При смене выдачи старые карточки удаляются, при этом отправленные письма остаются в журнале `applications`.

По умолчанию поиск ищет подстроку. Для коротких терминов используйте `--query RAG --whole-words`, чтобы пропускать слово `storage`. В MCP передаётся `whole_words: true`. Такой же флаг поддерживает каждая фраза в `keywords update`, включая исключения.

## История открытого поиска

Каждый снимок относится к `user_id` и `profile_id`. История сохраняет условия, статус и ссылки на момент проверки. Список возвращает запрос, дату, город, период и число карточек. Поиск по городу выполняется без учёта регистра. Подробности и источники возвращает `discovery_get`. При открытии сохранённой карточки сверяйте её текущий статус с первоисточником.

```sh
docker compose exec -T app jobs recommendations discovery_list --user u1 --profile p1 --location 'Город' --limit 5
docker compose exec -T app jobs recommendations discovery_get --user u1 --profile p1 --search-id 47249df6-630f-4dc9-b5f1-d7f5a126c656
```

В MCP вызовите `recommendations` с `action="discovery_save"` и полями ниже. Для CLI передайте тот же JSON через `jobs recommendations discovery_save --stdin`.

```json
{
  "user_id": "u1",
  "profile_id": "p1",
  "search_id": "47249df6-630f-4dc9-b5f1-d7f5a126c656",
  "checked_at": "2026-12-08T09:00:00Z",
  "data": {
    "query": "Местные вакансии по поддержке",
    "location": "Город",
    "sources": [{"name": "Публичная группа", "status": "checked"}],
    "items": [{
      "title": "Специалист поддержки",
      "url": "https://t.me/example/15",
      "status": "unconfirmed"
    }]
  }
}
```

При повторной передаче того же снимка ответ содержит `reused: true`. Для новой проверки используйте новый `search_id`. История принимает до 250 карточек в снимке и сохраняет пустые результаты вместе с охватом. Дополнительные поля описаны в [схеме данных](../src/input.ts). Рекомендации платформ и журнал откликов ведутся своими командами.

## Цели и журнал

```sh
docker compose exec -T app jobs applications goal_create --user u1 --profile p1 --resume r1 --platform hh --target 12
docker compose exec -T app jobs applications goal_list --user u1 --profile p1 --resume r1 --platform hh
docker compose exec -T app jobs applications goal_status --user u1 --profile p1 --resume r1 --platform hh --goal-id ID
docker compose exec -T app jobs applications list --user u1 --profile p1 --resume r1 --platform hh --goal-id ID --limit 25
```

Подставьте полученный `goal_id` вместо `ID`. Поле `confirmed` показывает число отправленных откликов, `pending` показывает незавершённые попытки, а `available` показывает остаток с учётом резервов. Перед отправкой вызывайте `prepare`, а после подтверждения отправки площадкой вызывайте `record`. Подробности есть в [инструкции для агента](../BROWSER.md#отклики-по-цели).

## Перенос данных

Экспорт версии 4 включает историю открытого поиска вместе с аккаунтами, образцами с оригиналами, стилем и правилами, целями, незавершёнными попытками и журналом. Импорт читает версии с 1 по 4. Размер JSON ограничен 256 МиБ. Перед переносом остановите работу с прежней базой и проверьте незавершённые попытки в `goal_pending`. Импорт не запускает отправку.

```sh
docker compose exec -T app jobs transfer export --user u1 --file alex.json
docker compose exec -T app jobs transfer export --all --file everyone.json
```

Скопируйте выбранный файл из папки `exchange` в такую же папку на другом устройстве и выполните импорт.

```sh
docker compose exec -T app jobs transfer import --file alex.json
```

Импорт выполняется целиком в одной транзакции. Если ID человека уже занят, операция отменяется без перезаписи данных. Привязки к браузерам и таймеры нужно настроить заново. Файл экспорта хранится как обычный JSON с личными данными, поэтому публиковать его нельзя. Вход в браузере остаётся на исходном устройстве.

## Подключение агента через MCP

Сервер MCP работает по stdio и предоставляет 10 групп инструментов.

```sh
docker compose exec -T app jobs mcp
```

[Локальный плагин](guide.md#локальный-плагин) запускает MCP из любой папки. Выбор поиска общий для двух клиентов, хранится локально и не переносится с экспортом. Все остальные команды по-прежнему требуют явных идентификаторов.

| Вызов MCP | Результат |
| --- | --- |
| `profile select` с `user_id`, `profile_id`, `resume_id` и при наличии `account_id` | Запоминает проверенный выбор |
| `profile current` без параметров | Возвращает `selected` с идентификаторами и активной целью либо `null`. Если целей несколько, возвращает `multiple_goals: true`, выберите цель через `applications goal_list` |
| `profile context` с выбранными идентификаторами пользователя, профиля, аккаунта и резюме | Загружает краткие факты, стиль и правила |
| `profile clear` без параметров | Сбрасывает только выбор |

Хук плагина ничего не читает из базы. Когда вы просите работать с профилем, полученные данные становятся доступны модели клиента. Для ручного запуска из корня репозитория используйте команды ниже.

```sh
docker compose exec -T app jobs profile select --user u1 --profile p1 --resume r1 --account-id demo1
docker compose exec -T app jobs profile current
docker compose exec -T app jobs profile clear
```

### Прежний режим проекта с контекстом при старте

Только для работы без плагина можно скопировать нужные настройки из `examples/workspace` в корень проекта. Если конфигурация уже существует, объедините её вручную. Этот режим загружает контекст в начале каждого чата проекта. Перед запуском клиента выберите рабочий контекст через переменные окружения.

```sh
export JOBS_USER=u1
export JOBS_PROFILE=p1
export JOBS_ACCOUNT=demo1
export JOBS_RESUME=r1
```

В PowerShell задайте те же переменные в терминале, из которого запустите клиент.

```powershell
$env:JOBS_USER = 'u1'
$env:JOBS_PROFILE = 'p1'
$env:JOBS_ACCOUNT = 'demo1'
$env:JOBS_RESUME = 'r1'
```

Откройте клиент в корне проекта. Проверьте конфигурацию MCP и команду `SessionStart` перед подтверждением доверия к проекту. В Codex проверьте проектный хук в `/hooks`. Для диагностики выполните команду вручную, заменив `codex` на `agy`, если используете Antigravity.

```sh
docker compose exec -T -e JOBS_USER -e JOBS_PROFILE -e JOBS_ACCOUNT -e JOBS_RESUME app jobs hook codex
```

Хук передаёт выбранный контекст клиенту. Учитывайте это при работе с внешними моделями. При смене аккаунта проверьте переменные заново и сверьте вход в браузере. Общий обзор смотрите в [README.md](../README.md).
