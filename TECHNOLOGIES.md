# Technologies principales du projet

Ce document présente les technologies principales de **Broken Website Detector**, leur rôle général et la façon dont elles sont utilisées dans ce dépôt.

## Architecture en bref

```text
Administrateur
  -> Frontend d'administration (connexion/récupération implémentées)
      -> React + TypeScript + Vite
      -> MUI + React Router
      -> Recharts recommandé pour les graphiques (non installé)
      -> HTTP(S) /api/v1 avec cookie de session HttpOnly
          -> API NestJS (Node.js 22 + TypeScript + Express)
              -> DTO HTTP validés par class-validator / class-transformer
              -> Configuration validée par Zod
              -> Swagger / OpenAPI sur /docs
              -> Prisma -> PostgreSQL (données métier et jetons de reset hachés)
              -> BullMQ -> Redis (files de jobs)
              -> Redis Pub/Sub (événements applicatifs)
                  <-> Worker NestJS séparé (Node.js + TypeScript)
                      -> BullMQ consomme les jobs depuis Redis
                      -> Playwright / Chromium inspecte les sites
                      -> Règles JSON classent les résultats
                      -> Prisma -> PostgreSQL (contrôles et incidents)
                      -> BullMQ -> Redis (notifications)

Déploiement : Docker Compose orchestre l'API, le worker, PostgreSQL et Redis.
Tests API : Jest + Supertest.
```

L'API et le worker sont deux processus distincts. L'API répond aux requêtes
HTTP et place les travaux en file ; le worker les exécute en arrière-plan.
PostgreSQL conserve les données durables, tandis que Redis sert aux files
BullMQ et aux événements Pub/Sub. Le déploiement du frontend reste à décider.

## Frontend d’administration

### Choix confirmés

- **React + TypeScript + Vite** pour une application monopage (SPA) privée.
- **MUI** (`@mui/material`) pour les composants d’interface, avec un thème
  adapté à l’identité visuelle de l’application.
- **React Router** pour les routes de connexion et de récupération du compte.
- Le frontend consomme exclusivement l’API NestJS sous `/api/v1`. L’API reste
  la source de vérité pour les données, les règles métier et les autorisations.
- Le navigateur ne se connecte jamais directement à PostgreSQL ou Redis.
- L’authentification réutilise le cookie de session `HttpOnly` existant. Les
  requêtes frontend devront envoyer les cookies (`credentials: 'include'`), sans
  stocker de jeton de session dans `localStorage`.
- L’interface et ses messages seront en français, responsive et accessibles.

### Choix encore à confirmer

Les éléments ci-dessous restent des propositions, pas des dépendances sélectionnées :

- données API, cache et suivi des contrôles asynchrones : TanStack Query ;
- graphiques du tableau de bord (courbes, anneaux et barres) : **Recharts
  recommandé** pour la maquette ; MUI X Charts reste une alternative ;
- formulaires : React Hook Form avec Zod pour la validation côté client, en
  complément de la validation autoritaire de l’API ;
- tests de parcours du frontend : Playwright, à définir. Les tests de composants
  utilisent Vitest et Testing Library (`npm --prefix frontend test`).

Les graphiques afficheront des indicateurs de surveillance (sites en panne,
incidents et contrôles récents), plutôt que des métriques de vente de la maquette
de référence. Recharts reste une recommandation et n’est pas encore installé.

Le parcours d’authentification utilise `POST /api/v1/auth/login`,
`POST /api/v1/auth/forgot-password` et `POST /api/v1/auth/reset-password`.
Les liens de réinitialisation expirent après une heure, leur jeton est conservé
haché en base et une réinitialisation réussie révoque les sessions existantes.
Les demandes répétées sont limitées à une par minute et par compte. Le service
d’email existant envoie le lien; le fournisseur `console` est réservé au
développement et un fournisseur avec clé API est requis en production.

Le déploiement du frontend et la configuration du proxy/CORS en production
restent à décider.

### État

Le frontend contient actuellement les pages de connexion, de demande de
réinitialisation et de changement de mot de passe. Le tableau de bord et les
pages métier restent à implémenter. Vite transmet `/api/v1` à l’API pendant le
développement; le proxy de production reste à décider.

## Technologies d'exécution et de structure

### Node.js

**Fonction :** environnement d'exécution JavaScript côté serveur.

**Dans le projet :** il exécute l'API NestJS et le worker NestJS, ainsi que les commandes de démarrage et les scripts. Le projet requiert Node.js 22 ou une version ultérieure (`engines` dans `package.json`). Les deux points d'entrée sont `src/main.api.ts` et `src/main.worker.ts`.

### TypeScript

**Fonction :** langage avec typage statique, compilé en JavaScript pour Node.js.

**Dans le projet :** le code de l'API, des services, des processeurs de jobs et des tests est écrit en TypeScript. `npm run build` le compile en fichiers JavaScript dans `dist/`.

### NestJS

**Fonction :** framework Node.js organisé en modules, contrôleurs et services, avec injection de dépendances.

**Dans le projet :**

- `AppModule` assemble les modules communs, l'authentification, l'API, Prisma, Redis et les files.
- `main.api.ts` démarre l'application HTTP, applique le préfixe `/api/v1`, valide les DTO et expose la documentation Swagger.
- `WorkerModule` assemble les services et processeurs nécessaires au processus worker.
- Les intégrations BullMQ et Prisma utilisent leurs modules NestJS respectifs.

### Express

**Fonction :** adaptateur HTTP pour les applications NestJS.

**Dans le projet :** `@nestjs/platform-express` fournit la plateforme utilisée pour servir les routes HTTP de l'API.

## Traitement asynchrone

### Worker

**Fonction :** processus en arrière-plan qui exécute des tâches sans immobiliser le processus HTTP.

**Dans le projet :** `src/main.worker.ts` démarre un contexte NestJS sans serveur HTTP. Les processeurs de `src/workers/processors.ts` traitent les jobs de synchronisation, de planification, d'inspection Playwright et de notification. La concurrence des inspections est configurable.

Le worker et l'API peuvent être déployés et redémarrés séparément. Le worker nécessite notamment Chromium pour effectuer les inspections.

### BullMQ

**Fonction :** bibliothèque de files de jobs pour Node.js, basée sur Redis.

**Dans le projet :**

- Les noms de files et les options de reprise sont définis dans `src/queues/queues.ts`.
- `src/workers/monitoring.scheduler.ts` configure des tâches répétées pour synchroniser les sites et sélectionner ceux dont le contrôle est dû.
- L'API peut ajouter des contrôles manuels à la file `inspect`.
- Le worker récupère les jobs et les exécute avec les processeurs NestJS de `src/workers/processors.ts`.
- Les notifications d'incident sont également mises en file.

Les jobs ont trois tentatives au maximum et un délai exponentiel entre les tentatives. Certains jobs reçoivent un identifiant déterministe pour éviter de les ajouter plusieurs fois.

### Redis

**Fonction :** magasin en mémoire rapide, utilisé ici par BullMQ pour conserver et coordonner les jobs.

**Dans le projet :**

- BullMQ utilise Redis comme backend de ses files ; la connexion est configurée dans `src/queues/queue.module.ts`.
- `src/redis/redis.module.ts` fournit aussi une connexion Redis dédiée aux événements applicatifs.
- La machine à états publie des événements de contrôle et d'incident via Redis Pub/Sub afin que les composants abonnés puissent les recevoir.

Redis ne remplace pas PostgreSQL : les données métier durables sont enregistrées dans la base relationnelle.

## Stockage et accès aux données

### PostgreSQL

**Fonction :** base de données relationnelle persistante.

**Dans le projet :** elle stocke les organisations, utilisateurs, adhésions, sessions, sites, contrôles (`Check`), incidents, règles et exécutions manuelles. Les tables et relations sont décrites dans `prisma/schema.prisma`. La connexion est configurée par `DATABASE_URL`.

### Prisma

**Fonction :** ORM et générateur de client TypeScript pour accéder à la base de données.

**Dans le projet :**

- `PrismaService` connecte et déconnecte le client au cycle de vie de NestJS (`src/prisma/prisma.module.ts`).
- Le schéma Prisma définit les modèles, relations, index et énumérations.
- Les migrations SQL versionnées dans `prisma/migrations/` font évoluer la base.
- `npm run prisma:generate` génère le client ; `npm run prisma:migrate` applique les migrations.

Les requêtes API authentifiées doivent rester limitées à l'organisation de l'utilisateur, conformément aux invariants du projet.

## Inspection et analyse des sites

### Playwright et Chromium

**Fonction :** automatisation d'un vrai navigateur pour charger et observer des pages web.

**Dans le projet :** `InspectorService` utilise Chromium pour naviguer sur les URL surveillées et capturer les erreurs console, exceptions JavaScript, échecs réseau, réponses HTTP et métriques DOM. Ces données sont ensuite évaluées par les règles du projet. Les dépendances navigateur sont fournies par l'image Playwright utilisée pour le conteneur worker.

L'inspection est exécutée par le worker, et non directement dans une requête HTTP de l'API.

### Règles JSON

**Fonction :** configuration versionnée des critères d'évaluation.

**Dans le projet :** `rules/error-rules.json` contient les règles utilisées pour classer les résultats d'inspection, par exemple `HEALTHY`, `BROKEN`, `DOUBTFUL` ou `BLOCKED`. Les services de `src/rules/` chargent et appliquent ces règles.

## Déploiement

### Docker et Docker Compose

**Fonction :** construire des images et exécuter les services dans des conteneurs reproductibles.

**Dans le projet :**

- `Dockerfile.api` construit l'image de l'API.
- `Dockerfile.worker` construit l'image du worker avec l'environnement Playwright/Chromium.
- `docker-compose.yml` orchestre l'API, le worker, PostgreSQL et Redis, avec leurs dépendances de démarrage.

Cette séparation permet au worker de disposer des outils navigateur sans les ajouter au processus HTTP de l'API.

## Outils complémentaires

### Swagger / OpenAPI

**Fonction :** décrire et consulter les endpoints d'une API HTTP.

**Dans le projet :** `main.api.ts` génère la spécification OpenAPI et expose l'interface Swagger sur `/docs`.

### Zod, class-validator et class-transformer

**Fonction :** valider et transformer des données à partir de schémas ou de DTO.

**Dans le projet :** Zod valide la configuration d'environnement au démarrage. NestJS utilise `class-validator` et `class-transformer` dans son `ValidationPipe` global pour valider les entrées HTTP.

### Jest et Supertest

**Fonction :** exécuter des tests automatisés, dont des tests HTTP.

**Dans le projet :** Jest lance les tests présents dans `test/` ; Supertest est disponible pour tester les endpoints. La commande principale est `npm test`.

## Configuration des services

Les principales connexions sont fournies par les variables d'environnement :

- `DATABASE_URL` : connexion PostgreSQL ;
- `REDIS_URL` : connexion Redis utilisée par BullMQ et les événements ;
- `PORT` : port HTTP de l'API.

Les paramètres détaillés, notamment les intervalles de planification et la concurrence des inspections, sont définis dans la configuration du projet et son fichier d'environnement.
