# Contributing

## Local Setup

```bash
cp .env.example .env
pnpm install
pnpm dev
```

## Quality Gates

Every pull request must pass all four checks before merging to `main`:

```bash
pnpm typecheck
pnpm test
pnpm build
pnpm smoke
```

## Guidelines

1. Keep deterministic engines pure and side-effect free (unit-testable with `:memory:` stores).
2. Add/update Vitest tests for every bug fix, endpoint change, or security rule.
3. Update `GET /api/openapi.json` definitions whenever adding or modifying HTTP routes.
4. Never introduce `dangerouslySetInnerHTML`, `innerHTML`, `eval`, `new Function`, or wildcard CORS (`*`).
5. Use Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`).
