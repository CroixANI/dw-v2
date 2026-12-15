# dw-v2

## Проверки перед pull request
- Node 24 (`.nvmrc`), `npm ci`.
- `npx openspec validate --all`.

## Правила для агентов
- Изменения только через отдельную ветку и pull request.
- Не сливать pull request, не включать auto-merge, не использовать --admin.
- Не коммитить секреты, токены и .env.
