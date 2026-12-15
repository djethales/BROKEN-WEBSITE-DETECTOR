# Project guide for AI agents

## Purpose
NestJS API and BullMQ worker for multi-tenant website monitoring. The API is
the only client-facing data boundary; PostgreSQL is accessed through Prisma.

## Structure
- `src/auth/`: cookie sessions, membership roles and request user.
- `src/agents/`: site sync and Playwright inspection.
- `src/workers/`, `src/queues/`: BullMQ scheduling and processing.
- `src/orchestrator/`: site/incident state transitions.
- `src/rules/`: file-backed detection rules and evaluation.
- `prisma/`: schema and ordered PostgreSQL migrations.
- `test/`: Jest tests.

## Commands
- `npm test` — all Jest suites.
- `npm run build` — TypeScript build.
- `npm run prisma:generate` — generate Prisma Client.
- `npm run prisma:migrate` — apply committed migrations.
- `npm run admin:create` — bootstrap the first owner after building.

## Invariants
- Scope every authenticated data query by `user.organizationId`; never trust
  tenant IDs from request bodies or query parameters.
- Sites are deactivated, not hard-deleted. Checks are immutable history;
  incidents change only through explicit lifecycle actions.
- Manual inspections must be queued in BullMQ; do not run Playwright in the API.
- Validate all request input with DTOs and the global `ValidationPipe`.
- Keep API and worker as separate processes. Do not have a browser access
  PostgreSQL or Redis directly.
- Do not overwrite or revert pre-existing working-tree changes.

## API conventions
- Routes are under `/api/v1`; tenant identity comes from the authenticated
  session. Document new routes in Swagger and add focused tests.
- User-facing messages are in simple French.
- Review `PROMPT-INTERFACE-ADMIN-SAAS.md` for the staged delivery criteria.

## Efficacité
- Travailler de manière optimale et éviter le gaspillage de tokens : rester
  concis, limiter les lectures et appels d’outils au nécessaire, et ne pas
  répéter le contexte ou les résultats. Ne jamais sacrifier l’exactitude ni les
  validations nécessaires.
