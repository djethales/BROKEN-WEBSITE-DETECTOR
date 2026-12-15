# Broken Website Detector

Service NestJS de surveillance de sites clients. L'application ouvre les
pages dans Chromium avec Playwright, collecte les erreurs navigateur et les
métriques DOM, puis applique des règles déterministes pour produire un
résultat `HEALTHY`, `BROKEN`, `DOUBTFUL` ou `BLOCKED`.

Le projet sépare :

- **API** : processus HTTP versionné sous `/api/v1`, avec un endpoint de santé
  `/health` ;
- **worker** : processus destiné aux traitements Playwright et BullMQ ;
- **PostgreSQL** : sites, contrôles, incidents et profils de bruit ;
- **Redis** : connexion BullMQ et événements temps réel ;
- **règles** : fichier versionné [rules/error-rules.json](./rules/error-rules.json).

Le frontend d’authentification (connexion et réinitialisation du mot de passe)
est implémenté dans `frontend/`. Les autres écrans d’administration restent à
réaliser. La stack est React + TypeScript + Vite avec MUI; le navigateur
consomme uniquement l’API. Les décisions frontend sont détaillées dans
[TECHNOLOGIES.md](./TECHNOLOGIES.md).

## Démarrer le frontend d’authentification

Après avoir démarré PostgreSQL, Redis et l’API configurée, appliquez les
migrations puis lancez le frontend dans un autre terminal :

```sh
npm run prisma:migrate
npm run start:api:dev
```

```sh
npm --prefix frontend install
npm --prefix frontend run dev
```

Ces commandes fonctionnent sous Windows et Linux. Vite transmet les appels
`/api/v1` à `http://localhost:3000`; définissez
`VITE_API_PROXY_TARGET` dans `frontend/.env.local` si l’API écoute ailleurs.
La demande de réinitialisation envoie un courriel via `MAIL_PROVIDER`; en
développement, le fournisseur `console` affiche le lien dans les logs de l’API.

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

La machine à états applique le seuil d'échecs configuré pour l'organisation
avant de confirmer un site cassé. Le premier échec programme une vérification
rapide selon son délai de reprise. Un retour `HEALTHY` remet le compteur à zéro.
`DOUBTFUL` reste visible mais ne doit pas ouvrir d'incident.

## Déclenchement automatique

Les intervalles de synchronisation restent globaux :

| Variable | Rôle | Valeur par défaut |
|---|---|---:|
| `SYNC_INTERVAL_CRON` | fréquence de synchronisation des sites | `0 * * * *` |
| `BATCH_INTERVAL_CRON` | fréquence de sélection des sites dus | `* * * * *` |

Le worker enregistre deux tâches répétées dans BullMQ et les lance également
au démarrage :

1. synchronisation de `SITES_ENDPOINT_URL` selon `SYNC_INTERVAL_CRON` ;
2. sélection, selon `BATCH_INTERVAL_CRON`, des sites actifs dus au contrôle.
   Chaque organisation peut sélectionner jusqu'à `maxSitesPerCycle` sites par
   passage (10 par défaut); toutes les URLs actives et dues de ces sites sont
   ajoutées à la file.
   Avec les valeurs par défaut de 10 sites et 10 pages par site, jusqu'à 100
   contrôles peuvent donc être ajoutés par organisation et par passage.

Le worker visite chaque site dans les viewports configurés, évalue les entrées
avec `rules/error-rules.json`, enregistre un `Check`, puis met à jour l'état et
les incidents. Les notifications d'incident sont traitées par la file BullMQ ;
avec `MAIL_PROVIDER=console`, elles apparaissent dans les journaux du worker.
Les jobs échoués sont retentés trois fois avec un délai exponentiel.

Les paramètres suivants se règlent pour chaque organisation avec
`PATCH /api/v1/organization` (rôle OWNER ou ADMIN). Les champs omis ne changent
pas; les valeurs initiales reprennent les défauts de l'application :

| Paramètre | Défaut | Limites | Effet |
|---|---:|---:|---|
| `maxUrlsPerSite` | 10 | 1–50 | Nombre maximal de pages actives sur un site |
| `maxSitesPerCycle` | 10 | 1–100 | Sites distincts sélectionnés par passage de planification |
| `checkIntervalMinutes` | 60 | 1–10080 | Délai normal entre contrôles d'une page |
| `recheckDelayMinutes` | 2 | 1–1440 | Délai avant la nouvelle vérification après un échec |
| `failureThreshold` | 2 | 1–10 | Échecs consécutifs requis pour déclarer une panne |

Le quota s'applique au prochain passage de planification. Les nouveaux délais
et seuils s'appliquent au résultat du prochain contrôle; les échéances déjà
enregistrées pour les pages ne sont pas recalculées lors du `PATCH`.

Exemple de mise à jour :

```json
{
  "maxSitesPerCycle": 20,
  "checkIntervalMinutes": 30,
  "recheckDelayMinutes": 2,
  "failureThreshold": 3
}
```

La concurrence Playwright et les délais techniques d'inspection restent des
paramètres globaux du worker afin de protéger ses ressources partagées.
Les variables historiques `BATCH_SIZE`, `CHECK_INTERVAL_MINUTES`,
`RECHECK_DELAY_MINUTES` et `FAILURE_THRESHOLD` ne sont plus utilisées. La
migration initialise les nouvelles valeurs d'organisation avec les défauts du
tableau; leurs anciennes personnalisations ne sont pas reprises
automatiquement.

## Configuration

Copier le modèle.

Sous PowerShell :

```powershell
Copy-Item .env.example .env
```

Sous Linux (Bash) :

```bash
cp .env.example .env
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

Prérequis : Docker Desktop et Docker Compose sous Windows, ou Docker Engine et
Docker Compose sous Linux ; les ports `3000`, `5173`, `5432` et `6379` doivent
être disponibles.

Sous PowerShell :

```powershell
Copy-Item .env.example .env
# Modifier .env avec les valeurs réelles
npm install --legacy-peer-deps
npm run build
docker compose up --build
```

Sous Linux (Bash) :

```bash
cp .env.example .env
# Modifier .env avec les valeurs réelles
npm install --legacy-peer-deps
npm run build
docker compose up --build
```

Les migrations Prisma sont appliquées au démarrage des conteneurs. Ouvrir le
frontend sur `http://localhost:5173` et vérifier l'API avec :

```text
http://localhost:3000/health
```

Le worker conserve l’historique des cycles terminés dans un fichier distinct
par organisation, sous la forme
`exports/notifications-<organizationId>.csv`. Le CSV contient une ligne par URL,
avec le statut de la page et du site, le résultat et la date du contrôle. Un
cycle est exporté lorsque chaque URL active du site a reçu un nouveau contrôle
depuis le cycle précédent. Les fichiers sont conservés sur l’hôte grâce au
volume Docker; l’ancien fichier global partagé est retiré au démarrage du worker.

Un OWNER ou ADMIN peut télécharger l’historique de son organisation avec
`GET /api/v1/organization/notifications.csv`. L’organisation est déterminée par
la session authentifiée; la route ne permet pas de choisir l’identifiant d’un
autre tenant. Le CSV est généré depuis les snapshots persistés en base.

Lancer manuellement un ou plusieurs sites déjà enregistrés. Chaque URL fournie
peut être l’URL principale ou une page secondaire ; le site complet sera
contrôlé. Sous PowerShell, utiliser `npm.cmd` pour transmettre correctement les
options à la commande :

```powershell
npm.cmd run check:sites -- --url https://exemple.fr --url https://autre.fr
```

Sous Linux (Bash) :

```bash
npm run check:sites -- --url https://exemple.fr --url https://autre.fr
```

La commande demande le courriel et le mot de passe administrateur dans le
terminal, puis attend la fin du run. Si plusieurs URLs fournies appartiennent
au même site, celui-ci n’est lancé qu’une fois. L’API et le worker doivent être
démarrés.

Lancer les vérifications depuis un CSV local avec une colonne d’en-tête `sites`.
Le séparateur virgule ou point-virgule est détecté automatiquement; les lignes
vides sont ignorées et les URLs dupliquées ne lancent pas plusieurs contrôles.
Le CSV doit être accessible sur la machine où la commande est exécutée. Les
URLs doivent déjà être enregistrées et actives dans l’application.

Sous PowerShell (exemple d’un fichier local Windows) :

```powershell
npm.cmd run check:sites:csv -- --file "C:\data\sites.csv" --column sites
```

Sous Linux (Bash, fichier local au serveur) :

```bash
npm run check:sites:csv -- --file ./sites.csv --column sites
```

Si la commande est lancée depuis un ordinateur Windows mais que l’API tourne
sur un serveur distant, configure l’URL de l’API avant le lancement.

PowerShell :

```powershell
$env:CHECK_API_BASE_URL = "https://api.exemple.fr/api/v1"
npm.cmd run check:sites:csv -- --file "C:\data\sites.csv" --column sites
Remove-Item Env:CHECK_API_BASE_URL
```

Bash/Linux :

```bash
export CHECK_API_BASE_URL="https://api.exemple.fr/api/v1"
npm run check:sites:csv -- --file ./sites.csv --column sites
unset CHECK_API_BASE_URL
```

Les commandes Docker Compose suivantes sont identiques sous PowerShell et
Linux/Bash. Arrêter les services :

```sh
docker compose down
```

Supprimer également les données PostgreSQL :

```sh
docker compose down -v
```

## Lancement sans Docker

PostgreSQL et Redis doivent déjà fonctionner localement. Adapter leurs URL
dans `.env`, puis exécuter les commandes identiques sous PowerShell et
Linux/Bash :

```sh
npm install --legacy-peer-deps
npm run prisma:generate
npm run prisma:migrate
npm run build
npm run start:api
```

Dans un second terminal (commande identique sous PowerShell et Linux/Bash) :

```sh
npm run start:worker
```

## Création du premier administrateur

La migration crée une organisation `legacy-default` et rattache à celle-ci les
sites déjà enregistrés. Après avoir appliqué les migrations, généré le client
Prisma et compilé le projet, créez son premier propriétaire depuis un terminal
PowerShell ou un shell Linux. Pour que la commande s’exécute depuis l’hôte,
`DATABASE_URL` doit pointer vers une base accessible depuis cet hôte.

Sous PowerShell :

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

Sous Linux (Bash) :

```bash
read -r -p "Courriel administrateur : " BOOTSTRAP_ADMIN_EMAIL
export BOOTSTRAP_ADMIN_EMAIL
read -r -s -p "Mot de passe (12 caractères minimum) : " BOOTSTRAP_ADMIN_PASSWORD
printf '\n'
export BOOTSTRAP_ADMIN_PASSWORD
trap 'unset BOOTSTRAP_ADMIN_EMAIL BOOTSTRAP_ADMIN_PASSWORD' EXIT
npm run admin:create
```

Cette commande échoue si un propriétaire existe déjà ou si l’adresse est déjà
utilisée. Le mot de passe n’est pas écrit dans le dépôt ni dans `.env`.

Les routes d’authentification disponibles sont `POST /api/v1/auth/login`,
`GET /api/v1/auth/me` et `POST /api/v1/auth/logout`. La session est placée dans
un cookie `HttpOnly`. Configurez `CORS_ORIGINS` avec les origines exactes du
frontend ; la valeur `*` désactive le CORS et ne convient pas à une interface
hébergée sur une autre origine.

Le frontend retenu est React + TypeScript + Vite avec MUI. Il devra réutiliser
le cookie de session `HttpOnly` en envoyant les cookies avec les requêtes. Voir
[TECHNOLOGIES.md](./TECHNOLOGIES.md); aucun code frontend n’est encore créé.

Commandes utiles (identiques sous PowerShell et Linux/Bash) :

```sh
npm run prisma:generate
npm run prisma:migrate
npm run build
npm test
npm run test:integration
```

`npm run test:integration` construit l’API puis teste une route HTTP avec Nest
réel, ses gardes et son service. Prisma est simulé : ce test ne remplace pas
encore une validation avec PostgreSQL, Redis et le worker réels.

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
