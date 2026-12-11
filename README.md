# Broken Website Detector

Service NestJS de surveillance de sites clients. L'application ouvre les
pages dans Chromium avec Playwright, collecte les erreurs navigateur et les
métriques DOM, puis applique des règles déterministes pour produire un
résultat `HEALTHY`, `BROKEN`, `DOUBTFUL` ou `BLOCKED`.

Le projet sépare :

- **API** : processus HTTP qui expose actuellement `/health` ;
- **worker** : processus destiné aux traitements Playwright et BullMQ ;
- **PostgreSQL** : sites, contrôles, incidents et profils de bruit ;
- **Redis** : connexion BullMQ et événements temps réel ;
- **règles** : fichier versionné [rules/error-rules.json](./rules/error-rules.json).

## Fonctionnement

### 1. Configuration des sites

Le collecteur appelle `SITES_ENDPOINT_URL` et lit la liste JSON selon
`SITES_FIELD_MAP`. Chaque site est créé ou mis à jour avec son identifiant
externe. Un site absent du dernier retour est désactivé, mais jamais supprimé.

Un site peut avoir plusieurs pages : `url` est la page principale et le champ
facultatif `urls` liste les pages supplémentaires, sous forme de chaînes ou
d'objets `{ "url": "…", "label": "…" }`. Seules les pages du même hôte exact
que la page principale sont acceptées (`www.ex.com/contact` pour
`www.ex.com`, mais pas `ex.com` ni `shop.ex.com`). Le nombre de pages actives
par site est limité par le réglage `maxUrlsPerSite` de l'organisation
(10 par défaut) : les pages en trop sont ignorées et signalées dans les logs.
Une page de la source qui disparaît est désactivée ; les pages ajoutées à la
main ne sont jamais modifiées par la synchronisation.

Les statuts source sont traduits par `SOURCE_STATUS_MAP`. Un site en
maintenance ou suspendu devient `MAINTENANCE` et n'est pas contrôlé.

### 2. Inspection dans un vrai navigateur

Pour chaque URL, l'inspecteur :

1. lance ou réutilise un navigateur Chromium ;
2. crée un contexte isolé et écoute les événements **avant** la navigation ;
3. capture les erreurs console, exceptions JavaScript, échecs réseau et
   réponses HTTP à partir de 400 ;
4. mesure le DOM : feuilles CSS, règles CSS accessibles, scripts, texte
   visible, hauteur de page et éléments structurants ;
5. attend le chargement, avec une limite pour `networkidle`, puis une courte
   période pour les erreurs JavaScript tardives ;
6. ferme toujours la page et le contexte.

Les entrées sont normalisées, dédupliquées, tronquées et regroupées par
signature. Le jeton `X-Monitor-Token` est ajouté uniquement aux requêtes
first-party du site surveillé. Il n'est jamais envoyé globalement aux domaines
tiers. Aucune capture d'écran ni comparaison d'images n'est utilisée.

### 3. Analyse déterministe

L'analyse suit cet ordre :

1. navigation impossible ou document HTTP `>= 400` : `BROKEN` ;
2. blocage anti-bot ou challenge : `BLOCKED` ;
3. règles `IGNORE` ;
4. règles `BROKEN` ;
5. filtrage du bruit connu ;
6. règles `DOUBTFUL` et contrôles DOM ;
7. erreurs first-party inconnues : `DOUBTFUL`, avec escalade éventuelle vers
   le juge IA ;
8. aucune erreur retenue : `HEALTHY`.

Une protection anti-bot n'est pas contournée. Elle est classée `BLOCKED` et
doit être résolue par allowlist de l'IP du VPS et du jeton côté client.

### 4. Calibration du bruit

Un profil de bruit peut être construit avec `NOISE_VISITS` visites. Une
calibration est refusée si une visite est `BROKEN` ou `BLOCKED`. Une signature
présente dans au moins deux tiers des visites devient du bruit connu, sauf si
elle correspond à une règle `BROKEN`. Le bruit connu ne peut donc jamais
masquer une panne déterministe.

### 5. Résultat et états

Un contrôle produit notamment :

- le statut de navigation et l'URL finale ;
- les entrées de logs normalisées ;
- les métriques DOM ;
- les règles déclenchées ;
- le verdict et sa raison ;
- le type d'incident éventuel (`CSS_FAILED`, `JS_ERROR`, `BLANK_PAGE`, etc.).

La machine à états applique `FAILURE_THRESHOLD` échecs `BROKEN` consécutifs
avant de confirmer un site cassé. Le premier échec programme une vérification
rapide avec `RECHECK_DELAY_MINUTES`. Un retour `HEALTHY` remet le compteur à
zéro. `DOUBTFUL` reste visible mais ne doit pas ouvrir d'incident.

## Déclenchement automatique

Les paramètres prévus pour la planification sont :

| Variable | Rôle | Valeur par défaut |
|---|---|---:|
| `SYNC_INTERVAL_CRON` | fréquence de synchronisation des sites | `0 * * * *` |
| `BATCH_INTERVAL_CRON` | fréquence de sélection des sites à contrôler | `* * * * *` |
| `BATCH_SIZE` | nombre de sites sélectionnés par tour | `10` |
| `CHECK_INTERVAL_MINUTES` | délai normal entre deux contrôles | `60` |
| `RECHECK_DELAY_MINUTES` | délai après un premier échec | `2` |
| `FAILURE_THRESHOLD` | échecs consécutifs avant confirmation | `2` |

Le worker enregistre deux tâches répétées dans BullMQ et les lance également
au démarrage :

1. synchronisation de `SITES_ENDPOINT_URL` selon `SYNC_INTERVAL_CRON` ;
2. sélection, selon `BATCH_INTERVAL_CRON`, des sites actifs dus au contrôle et
   ajout d'un job d'inspection par site, dans la limite de `BATCH_SIZE`.

Le worker visite chaque site dans les viewports configurés, évalue les entrées
avec `rules/error-rules.json`, enregistre un `Check`, puis met à jour l'état et
les incidents. Les notifications d'incident sont traitées par la file BullMQ ;
avec `MAIL_PROVIDER=console`, elles apparaissent dans les journaux du worker.
Les jobs échoués sont retentés trois fois avec un délai exponentiel.

## Configuration

Copier le modèle :

```powershell
Copy-Item .env.example .env
```

Variables indispensables :

```env
DATABASE_URL=postgresql://monitor:monitor@postgres:5432/monitor?schema=public
REDIS_URL=redis://redis:6379
SITES_ENDPOINT_URL=https://votre-endpoint/sites.json
MONITOR_TOKEN=remplacer-par-un-token-long
ADMIN_ALERT_EMAIL=admin@example.com
```

Les variables complètes sont documentées dans [.env.example](./.env.example).
La configuration est validée au démarrage avec Zod ; une configuration
invalide empêche l'application de démarrer.

## Lancement avec Docker

Prérequis : Docker Desktop, Docker Compose et les ports `3000`, `5432` et
`6379` disponibles.

```powershell
Copy-Item .env.example .env
# Modifier .env avec les valeurs réelles
npm install --legacy-peer-deps
npm run build
docker compose up --build
```

Les migrations Prisma sont appliquées au démarrage des conteneurs. Vérifier
l'API avec :

```text
http://localhost:3000/health
```

Arrêter les services :

```powershell
docker compose down
```

Supprimer également les données PostgreSQL :

```powershell
docker compose down -v
```

## Lancement sans Docker

PostgreSQL et Redis doivent déjà fonctionner localement. Adapter leurs URL
dans `.env`, puis exécuter :

```powershell
npm install --legacy-peer-deps
npm run prisma:generate
npm run prisma:migrate
npm run build
npm run start:api
```

Dans un second terminal :

```powershell
npm run start:worker
```

## Création du premier administrateur

La migration crée une organisation `legacy-default` et rattache à celle-ci les
sites déjà enregistrés. Après avoir appliqué les migrations, généré le client
Prisma et compilé le projet, créez son premier propriétaire depuis un terminal
PowerShell. Pour que la commande s’exécute depuis l’hôte, `DATABASE_URL` doit
pointer vers une base accessible depuis cet hôte :

```powershell
$env:BOOTSTRAP_ADMIN_EMAIL = Read-Host "Courriel administrateur"
$securePassword = Read-Host "Mot de passe (12 caractères minimum)" -AsSecureString
$passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
try {
  $env:BOOTSTRAP_ADMIN_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
  npm run admin:create
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
  Remove-Item Env:BOOTSTRAP_ADMIN_EMAIL -ErrorAction SilentlyContinue
  Remove-Item Env:BOOTSTRAP_ADMIN_PASSWORD -ErrorAction SilentlyContinue
}
```

Cette commande échoue si un propriétaire existe déjà ou si l’adresse est déjà
utilisée. Le mot de passe n’est pas écrit dans le dépôt ni dans `.env`.

Les routes d’authentification disponibles sont `POST /api/v1/auth/login`,
`GET /api/v1/auth/me` et `POST /api/v1/auth/logout`. La session est placée dans
un cookie `HttpOnly`. Configurez `CORS_ORIGINS` avec les origines exactes du
frontend ; la valeur `*` désactive le CORS et ne convient pas à une interface
hébergée sur une autre origine.

Commandes utiles :

```powershell
npm run prisma:generate
npm run prisma:migrate
npm run build
npm test
```

## API v1

Les endpoints actuellement disponibles sont :

```text
GET /health
POST /api/v1/auth/login
GET /api/v1/auth/me
POST /api/v1/auth/logout
GET /api/v1/dashboard
GET|POST /api/v1/sites
GET|PATCH|DELETE /api/v1/sites/:siteId
GET|POST /api/v1/sites/:siteId/urls
PATCH|DELETE /api/v1/sites/:siteId/urls/:siteUrlId
GET /api/v1/sites/:siteId/checks
GET /api/v1/checks
GET /api/v1/checks/:checkId
GET /api/v1/incidents
GET /api/v1/incidents/:incidentId
POST /api/v1/incidents/:incidentId/resolve
GET|POST /api/v1/rules
GET|PATCH|DELETE /api/v1/rules/:ruleId
GET|PATCH /api/v1/organization
POST /api/v1/organizations
GET|POST /api/v1/members
PATCH|DELETE /api/v1/members/:membershipId
POST /api/v1/runs/site
POST /api/v1/runs/batch
GET /api/v1/runs
GET /api/v1/runs/:runId
```

`/health` vérifie la connexion à PostgreSQL et Redis. Les autres routes
requièrent une session. Swagger UI est exposé sur `/api/v1/docs` et le document
OpenAPI JSON sur `/api/v1/docs-json`.

Les listes acceptent `page` (1 par défaut), `pageSize` (25 par défaut, maximum
100) et renvoient `data` et `pagination`. Les sites, règles, membres, contrôles,
incidents et exécutions sont limités à l’organisation de la session. Le rôle
`VIEWER` est en lecture seule ; `OPERATOR` peut modifier les sites, résoudre
les incidents et lancer des contrôles ; les règles et membres sont réservés à
`ADMIN`/`OWNER`. La création d’organisation est réservée au `OWNER`.

`DELETE /sites/:siteId` désactive le suivi sans effacer l’historique.

Un site a une ou plusieurs pages (`/sites/:siteId/urls`), toutes sur le même
hôte exact que son URL principale et dans la limite `maxUrlsPerSite` de
l’organisation (`PATCH /organization`, 10 par défaut). `POST /sites` accepte
un champ `urls` pour créer les pages supplémentaires en même temps. La page
principale se change par `PATCH /sites/:siteId` (`url`) et ne peut pas être
désactivée seule. `DELETE /sites/:siteId/urls/:siteUrlId` désactive une page
sans la supprimer ; une page modifiée à la main passe en origine `MANUAL` et
n’est plus modifiée par la synchronisation. Chaque page est inspectée
séparément ; l’état du site est le pire état de ses pages déjà contrôlées et
un seul incident par site liste les pages touchées (`pages`). Une exécution
manuelle inspecte toutes les pages actives des sites choisis et suit son
avancement par page (`totalPages`, `completedPages`, `failedPages`).
Les contrôles sont en lecture seule. La résolution d’incident est une action
explicite. Les lancements manuels requièrent un en-tête `Idempotency-Key`
unique par organisation (8 à 128 caractères autorisés) ; une répétition
renvoie la même exécution. La migration `0003_manual_run_idempotency` ajoute
cette contrainte. Un lancement renvoie une exécution `QUEUED` et ajoute les
jobs à BullMQ ; son avancement dépend du worker et n’est pas à présenter comme
terminé tant que le worker ne l’a pas confirmé.

## Résultats et limites actuelles

L’API fournit maintenant les premiers contrats CRUD et de consultation. Les
règles sont stockées par organisation, mais le worker applique encore les
règles du fichier `rules/error-rules.json` jusqu’à l’étape 4. Le suivi fin de
l’avancement des exécutions manuelles et leur intégration complète au worker
restent à terminer et valider.

Les résultats sont enregistrés dans PostgreSQL (`Site`, `Check`, `Incident`).
Le juge IA et la calibration automatique du bruit ne sont pas encore branchés
au cycle du worker.

## Fondations SaaS terminées

- Les organisations, utilisateurs, appartenances, sessions et rôles sont
  enregistrés dans Prisma et protégés par la migration `0002_saas_auth`.
- Les sessions sont liées à une seule organisation au moment de la connexion.
  Les identifiants d’organisation fournis par le client ne remplacent jamais
  l’organisation validée dans la session.
- Les ressources sont reliées aux organisations : les sites par relation
  directe, les contrôles et incidents par leur site, les règles par leur
  organisation et les exécutions manuelles par leur organisation.
- Les tâches d’inspection BullMQ transportent l’organisation du site et
  vérifient cette organisation avant tout contrôle.
- Les helpers tenant centralisent les clauses de requête pour les sites,
  contrôles, incidents et règles.

## Sécurité et limites

- Ne jamais commiter `.env` ni de secrets.
- Remplacer les identifiants PostgreSQL de développement avant la production.
- Utiliser HTTPS et allowlister l'IP fixe du VPS chez chaque client.
- Le worker Playwright peut nécessiter 1,5 à 2 Go de RAM ou davantage.
- Vérifier les dépendances avec `npm audit`.
- Les contrôles partent d'Europe ; une lenteur propre à l'Afrique de l'Ouest
  ne sera pas mesurée.
- Les protections anti-bot ne sont pas contournées.
