# Project guide for AI agents

## Purpose
NestJS API and BullMQ worker for multi-tenant website monitoring. The API is
the only client-facing data boundary; PostgreSQL is accessed through Prisma.

## Structure
- `src/auth/`: cookie sessions, membership roles and request user.
- `src/agents/`: site sync and Playwright inspection.
- `src/workers/`, `src/queues/`: BullMQ scheduling and processing.
- `src/orchestrator/`: site/incident state transitions.
- `src/rules/`: default rules (file), organization rules (database), merge and evaluation.
- `src/settings/`: general settings stored in the database; they update the
  injected `ENV` object in place in the API and the worker.
- `src/webhooks/`: webhook tokens and finished notification cycles (read by external programs).
- `src/deletion/`: permanent deletions (sites, histories, organization).
- `prisma/`: schema and ordered PostgreSQL migrations.
- `test/`: Jest tests.

## Commands
- `npm test` — all Jest suites.
- `npm --prefix frontend test` — frontend tests (Vitest, Testing Library).
- `TEST_DATABASE_URL=… node --test test/integration/deletion-database.integration.cjs`
  — deletions on an empty, migrated PostgreSQL database; skipped without it.
- `npm run build` — TypeScript build.
- `npm run prisma:generate` — generate Prisma Client.
- `npm run prisma:migrate` — apply committed migrations.
- `npm run admin:create` — bootstrap the first owner after building.

## Invariants
- Scope every authenticated data query by `user.organizationId`; never trust
  tenant IDs from request bodies or query parameters.
- Sites are deactivated by default and checks are immutable; incidents change only
  through explicit lifecycle actions. Permanent deletion exists only in
  `src/deletion/` (ADMIN/OWNER, in one transaction locking the organization).
  Deleted source sites are kept in `DeletedSite` so that the sync skips them.
- The default organization can never be deleted.
- Manual inspections must be queued in BullMQ; do not run Playwright in the API.
- General settings are restricted to the owner of the default organization.
  Never return a secret; outside that organization, hide the owner email from
  other members.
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

## Reprise frontend — 2026-12-15

### État livré
- L’étape 6, points 2 à 4 de `PROMPT-INTERFACE-ADMIN-SAAS.md`, est implémentée :
  navigation après authentification, tableau de bord API et liste des sites.
- `frontend/src/AdminShell.tsx` fournit la navigation, la recherche globale,
  l’affichage de l’organisation et la déconnexion.
- `frontend/src/pages/DashboardPage.tsx` consomme les indicateurs, contrôles,
  incidents ouverts et exécutions manuelles de l’API. Les métriques et le graphe
  utilisent les réponses réelles; aucun chiffre de démonstration n’est codé.
- `frontend/src/pages/SitesPage.tsx` consomme la liste paginée de l’API et
  implémente recherche, filtres, création, modification et désactivation
  (désactivation conservant l’historique). Les actions d’écriture sont masquées
  au rôle `VIEWER`; les rôles `OWNER`, `ADMIN` et `OPERATOR` peuvent agir.
- `frontend/src/api.ts`, `frontend/src/presentation.ts`,
  `frontend/src/StatusPill.tsx`, `frontend/src/App.tsx` et
  `frontend/src/styles.css` portent les contrats HTTP, formats, routes, titres
  de pages et styles responsive. Le frontend reste un client HTTP; aucun accès
  navigateur à PostgreSQL ou Redis.
- Le style s’inspire de l’image de référence : fond dégradé, barre latérale,
  cartes d’indicateurs, activité et panneaux d’incidents/tâches.

### Validation effectuée
- `npm --prefix frontend run build` passe (TypeScript et Vite).
- `docker compose build --pull=false frontend` passe; le conteneur frontend a
  été redémarré. L’application est servie sur `http://localhost:5173`.
- Au dernier contrôle, les cinq services Compose étaient démarrés; `/health`
  répondait `ok`, le frontend `200` et le précontrôle CORS depuis
  `http://localhost:5173` `204`.
- Le rendu a été inspecté à 1024 px et 390 px. Les vérifications visuelles des
  écrans protégés utilisaient des réponses API temporaires dans le navigateur
  uniquement; aucune donnée n’a été écrite en base. Le parcours authentifié
  complet avec un compte réel reste à vérifier.
- Vite signale un bundle principal d’environ 550 Ko avant gzip (environ 172 Ko
  compressé); la compilation réussit malgré cet avertissement.

### Suite à reprendre
1. Les points 5 à 9 de l’étape 6 sont codés (fiche de site, incidents, règles,
   organisation/membres, contrôle groupé, page des exécutions) et couverts par
   `frontend/src/pages.test.tsx` avec une API simulée. Les parcours principaux
   ont aussi été vérifiés dans un navigateur avec l’API réelle le 2026-12-15
   (ordinateur et 390 px), avec une organisation temporaire supprimée ensuite.
   Code commun : `frontend/src/ui.tsx` et `frontend/src/runs.tsx`.
2. Terminer l’étape 7 : tests et vérification de bout en bout avec une session
   de test autorisée, sans présenter les données de démonstration utilisées
   pour l’aperçu visuel comme des données réelles.
3. Terminer l’étape 8 : documentation et limites restantes, selon le prompt.
4. Avant toute modification, vérifier `git status --short` et préserver les
   changements présents. Ne pas supposer que l’API ou les étapes antérieures du
   prompt ont été entièrement vérifiées dans cette reprise.
5. À la rédaction de cette note, les changements frontend étaient déjà indexés
   (staged), tandis que la présente mise à jour de `AGENTS.md` ne l’était pas.
   Vérifier à nouveau l’index avant toute opération Git; ne pas désindexer ni
   réinitialiser ces changements.

### Note de sécurité
- `todo.txt` semble contenir un secret en clair. Ne pas le recopier, l’utiliser
  ni l’ajouter à un rapport ou à un commit. Faire confirmer sa rotation et son
  retrait sécurisé par le propriétaire du projet.
