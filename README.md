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
- **règles** : règles par défaut du fichier versionné
  [rules/error-rules.json](./rules/error-rules.json), complétées par celles de
  chaque organisation.

Le frontend d’administration est implémenté dans `frontend/` : connexion,
tableau de bord, sites, incidents, exécutions, règles et organisation. La stack est React + TypeScript + Vite avec MUI; le navigateur
consomme uniquement l’API. Les décisions frontend sont détaillées dans
[TECHNOLOGIES.md](./TECHNOLOGIES.md).

## Démarrer le frontend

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
Un site supprimé par un administrateur n'est pas recréé par la synchronisation.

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

Les notifications passent par courriel ou par webhook (voir
[Notifications](#notifications)) ; le worker n’écrit plus de fichier dans
`exports/`.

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

## Mise en production

Ce guide décrit, dans l’ordre, les actions à effectuer pour déployer
l’application correctement et de façon sécurisée sur un serveur Linux. Remplacez
partout `monitor.exemple.fr` par votre domaine.

Le fichier `docker-compose.yml` seul est prévu pour le **développement**. Ne le
mettez pas en ligne tel quel :

| Point | Développement | Production |
|---|---|---|
| Frontend | serveur Vite, port `5173` | fichiers compilés, servis par Nginx |
| API | ouverte sur le port `3000` | accessible seulement via Nginx |
| Échanges | HTTP, lisibles sur le réseau | HTTPS |
| Mot de passe PostgreSQL | `monitor`, connu | fort, uniquement dans `.env` |
| Courriels | affichés dans les logs | envoyés par Resend ou Brevo |

Les fichiers `docker-compose.prod.yml` et `nginx.prod.conf` ci-dessous sont des
exemples **à créer sur le serveur** : ils ne sont pas fournis dans le dépôt.
Essayez d’abord le déploiement sur un serveur de test.

### 1. Préparer le serveur

- Prévoir un serveur Linux à jour, avec une IP fixe et au moins 4 Go de RAM
  (le worker peut en utiliser 1,5 Go à lui seul).
- Installer Docker Engine, Docker Compose 2.24.4 ou plus récent, Git et
  Node.js 22 ou plus récent.
- Faire pointer le domaine vers l’IP du serveur (enregistrement DNS `A`).
- Se connecter en SSH avec une clé, puis désactiver la connexion SSH par mot de
  passe et celle de `root`.
- Activer les mises à jour de sécurité automatiques du système.
- N’ouvrir que les ports nécessaires dans le pare-feu : SSH, `80` et `443`.

Attention : un port publié par Docker peut contourner les règles `ufw`. La vraie
protection est de ne pas publier les ports internes, comme à l’étape 3.
Utilisez aussi le pare-feu de l’hébergeur s’il en propose un.

### 2. Créer `.env` et protéger les secrets

Générer une valeur différente pour chaque secret :

```bash
openssl rand -hex 32
```

Copier `.env.example` vers `.env`, puis renseigner au minimum :

```env
NODE_ENV=production
POSTGRES_PASSWORD=<secret-1>
DATABASE_URL=postgresql://monitor:<secret-1>@postgres:5432/monitor?schema=public
MONITOR_TOKEN=<secret-2>
SITES_ENDPOINT_URL=https://votre-endpoint/sites.json
SITES_ENDPOINT_TOKEN=<jeton-de-votre-endpoint-si-necessaire>
SETTINGS_SECRET=<secret-3>
MAIL_PROVIDER=disabled
ADMIN_ALERT_EMAIL=admin@exemple.fr
```

Limiter ensuite la lecture du fichier à son propriétaire :

```bash
chmod 600 .env
```

- `POSTGRES_PASSWORD` et le mot de passe de `DATABASE_URL` doivent être
  identiques. `POSTGRES_PASSWORD` ne s’applique qu’à la création de la base : sur
  une base existante, changer d’abord le mot de passe avec `ALTER USER`.
- `SETTINGS_SECRET` chiffre les mots de passe et jetons enregistrés dans
  l’interface. Le conserver avec les sauvegardes : s’il change, ces secrets
  doivent être saisis de nouveau.
- `MAIL_PROVIDER=disabled` permet de démarrer, puis de régler l’envoi dans
  « Paramètres généraux ». On peut aussi le régler ici avec `smtp`, `resend` ou
  `brevo` (voir `.env.example`). Avec `console`, l’application refuse
  de démarrer en production. Configurer SPF et DKIM pour le domaine d’envoi,
  sinon les courriels risquent d’arriver en indésirables.
- `NODE_ENV=production` réserve le cookie de session au HTTPS : sans HTTPS, la
  connexion ne fonctionne pas.
- Ne jamais commiter `.env`, ni réutiliser les secrets de développement. Un
  secret qui a été partagé ou écrit en clair ailleurs doit être remplacé.

### 3. Créer `docker-compose.prod.yml`

Ce fichier complète `docker-compose.yml` et remplace seulement les réglages de
développement :

```yaml
x-production: &production
  restart: unless-stopped
  security_opt:
    - no-new-privileges:true
  logging:
    driver: json-file
    options:
      max-size: 10m
      max-file: "5"

services:
  api:
    <<: *production
    ports: !reset []
    environment:
      NODE_ENV: production
      CORS_ORIGINS: https://monitor.exemple.fr
      DASHBOARD_BASE_URL: https://monitor.exemple.fr
  worker:
    <<: *production
    environment:
      NODE_ENV: production
      DASHBOARD_BASE_URL: https://monitor.exemple.fr
  frontend:
    <<: *production
    build: !reset null
    image: nginx:1.28-alpine
    ports: !override
      - "80:80"
      - "443:443"
    volumes:
      - ./frontend/dist:/usr/share/nginx/html:ro
      - ./nginx.prod.conf:/etc/nginx/conf.d/default.conf:ro
      - /etc/letsencrypt:/etc/letsencrypt:ro
  postgres:
    <<: *production
    environment:
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?POSTGRES_PASSWORD manquant}
  redis:
    <<: *production
```

- `ports: !reset []` ferme le port `3000`. Ne jamais publier les ports de
  PostgreSQL (`5432`) et de Redis (`6379`) : Redis n’a pas de mot de passe.
- `CORS_ORIGINS` et `DASHBOARD_BASE_URL` sont l’adresse publique exacte du
  frontend, sans `/` final. Sinon, la connexion est refusée et les liens de
  réinitialisation sont faux. `CORS_ORIGINS` se règle ici et non dans `.env`,
  car `docker-compose.yml` lui donne déjà une valeur.
- `DASHBOARD_BASE_URL` est aussi nécessaire au worker : il prépare les courriels
  d’incident, qui contiennent un lien vers l’application.
- `logging` évite que les journaux remplissent le disque.

### 4. Créer `nginx.prod.conf`

```nginx
server_tokens off;

server {
  listen 80;
  server_name monitor.exemple.fr;
  return 301 https://monitor.exemple.fr$request_uri;
}

server {
  listen 443 ssl;
  server_name monitor.exemple.fr;

  ssl_certificate /etc/letsencrypt/live/monitor.exemple.fr/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/monitor.exemple.fr/privkey.pem;
  ssl_protocols TLSv1.2 TLSv1.3;

  add_header Strict-Transport-Security "max-age=31536000" always;
  add_header X-Content-Type-Options "nosniff" always;
  add_header X-Frame-Options "DENY" always;
  add_header Referrer-Policy "no-referrer" always;

  # Les fichiers importés font 5 Mo au maximum.
  client_max_body_size 6m;
  root /usr/share/nginx/html;

  location /api/v1/ {
    proxy_pass http://api:3000;
    proxy_set_header Host $host;
    # Remplace la valeur envoyée par le client : ne pas la recopier.
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
  }

  location / {
    # Le lien de réinitialisation contient un jeton : ne pas le journaliser.
    access_log off;
    try_files $uri /index.html;
  }
}
```

Seul `/api/v1/` est transmis à l’API : `/health` et Swagger (`/docs`) restent
internes. `Strict-Transport-Security` oblige les navigateurs à utiliser HTTPS
pendant un an ; ne l’activez qu’une fois le HTTPS fonctionnel.

### 5. Obtenir le certificat HTTPS

Installer Certbot sur le serveur. Le port `80` doit être libre et le domaine
doit déjà pointer vers le serveur :

```bash
sudo certbot certonly --standalone -d monitor.exemple.fr
```

Le renouvellement a besoin du port `80`, occupé ensuite par Nginx. Créer deux
scripts exécutables (`chmod +x`), en adaptant le chemin du projet :

```bash
#!/bin/sh
# /etc/letsencrypt/renewal-hooks/pre/monitor.sh
cd /opt/broken-website-detector
docker compose -f docker-compose.yml -f docker-compose.prod.yml stop frontend
```

```bash
#!/bin/sh
# /etc/letsencrypt/renewal-hooks/post/monitor.sh
cd /opt/broken-website-detector
docker compose -f docker-compose.yml -f docker-compose.prod.yml start frontend
```

Le site est coupé quelques secondes pendant le renouvellement. Une fois
l’application démarrée (étape 7), tester avec
`sudo certbot renew --dry-run`, puis vérifier que le site
répond de nouveau et que la tâche de renouvellement automatique est active.

### 6. Vérifier l’IP des clients (limitation de débit)

La [limitation de débit](#limitation-de-débit) dépend de la vraie IP des
visiteurs :

- **Configuration ci-dessus :** rien à changer. Nginx reprend l’adresse fixe
  `172.30.250.10`, déjà déclarée dans `TRUSTED_PROXIES`.
- **Autre proxy devant l’API :** mettre dans `TRUSTED_PROXIES` (section `api` de
  `docker-compose.prod.yml`) l’adresse exacte du proxy, telle que l’API la voit.
- **CDN ou répartiteur de charge devant Nginx :** configurer aussi
  `set_real_ip_from` et `real_ip_header` dans Nginx avec les plages du
  fournisseur.
- Ne jamais utiliser une plage large comme `0.0.0.0/0` : un client pourrait
  falsifier son IP et contourner les limites. À l’inverse, si le proxy n’est pas
  déclaré, tous les visiteurs partagent la même limite de connexion.
- Si le réseau `172.30.250.0/28` est déjà utilisé sur le serveur, le changer dans
  `docker-compose.yml`, avec l’adresse du frontend et `TRUSTED_PROXIES`.

### 7. Démarrer et créer le premier propriétaire

```bash
npm --prefix frontend ci
npm --prefix frontend run build
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.yml -f docker-compose.prod.yml ps
```

Toujours indiquer les deux fichiers : sans `docker-compose.prod.yml`, Compose
relance la configuration de développement. Pour éviter l’oubli dans un terminal :

```bash
export COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml
```

Les commandes `docker compose` qui suivent supposent que cette variable est
définie. Les migrations sont appliquées au démarrage. Créer ensuite le premier
propriétaire, une seule fois, avec un mot de passe unique :

```bash
read -r -p "Courriel administrateur : " BOOTSTRAP_ADMIN_EMAIL
read -r -s -p "Mot de passe (12 caractères minimum) : " BOOTSTRAP_ADMIN_PASSWORD
export BOOTSTRAP_ADMIN_EMAIL BOOTSTRAP_ADMIN_PASSWORD
docker compose exec -e BOOTSTRAP_ADMIN_EMAIL -e BOOTSTRAP_ADMIN_PASSWORD \
  api node dist/cli/create-admin.js
unset BOOTSTRAP_ADMIN_EMAIL BOOTSTRAP_ADMIN_PASSWORD
```

Donner ensuite à chaque membre le rôle le plus limité qui lui suffit : `VIEWER`
pour consulter, `OPERATOR` pour gérer les sites et lancer des contrôles, `ADMIN`
et `OWNER` seulement pour administrer.

### 8. Contrôler avant d’ouvrir l’accès

- [ ] `https://monitor.exemple.fr` s’affiche et HTTP redirige vers HTTPS.
- [ ] Depuis une autre machine, seuls SSH, `80` et `443` répondent. Les ports
      `3000`, `5173`, `5432` et `6379` sont fermés.
- [ ] La connexion fonctionne et le cookie `monitor_session` est marqué
      `Secure` et `HttpOnly` dans le navigateur.
- [ ] Dans « Paramètres généraux », l’envoi des courriels est réglé et « Envoyer un
      essai » réussit.
- [ ] Le courriel de réinitialisation arrive et son lien ouvre le bon domaine.
- [ ] Les destinataires de « Organisation → Notifications » sont corrects, dans
      chaque organisation.
- [ ] Un site de test en panne déclenche un seul courriel groupé ; il arrive aux
      destinataires actifs et son lien ouvre le bon domaine.
- [ ] Six connexions ratées avec la même adresse courriel donnent un `429`,
      et un autre réseau peut toujours se connecter.
- [ ] Un compte `VIEWER` ne peut rien modifier.
- [ ] Un contrôle manuel se termine et apparaît dans le tableau de bord.
- [ ] L’API est saine, la commande suivante affiche `200` :
      `docker compose exec api node -e "fetch('http://localhost:3000/health').then(r=>console.log(r.status))"`
- [ ] `npm audit --omit=dev` ne signale pas de faille importante.
- [ ] L’IP fixe du serveur est autorisée chez les clients protégés par un
      anti-bot.

### 9. Sauvegarder et restaurer

Créer une sauvegarde :

```bash
umask 077
docker compose exec -T postgres pg_dump -U monitor -Fc monitor > "monitor-$(date +%F).dump"
```

- Automatiser cette commande chaque jour, par exemple avec `cron`, en indiquant
  les deux fichiers Compose.
- Copier les sauvegardes chiffrées hors du serveur et supprimer les plus
  anciennes. Conserver aussi une copie de `.env` dans un coffre de secrets.
- Tester régulièrement une restauration dans une base séparée :

```bash
docker compose exec -T postgres createdb -U monitor monitor_test
docker compose exec -T postgres pg_restore -U monitor --no-owner -d monitor_test < monitor-AAAA-MM-JJ.dump
docker compose exec -T postgres dropdb -U monitor monitor_test
```

Ne jamais exécuter `docker compose down -v` : cette commande supprime la base.
Redis n’est pas sauvegardé : s’il est recréé, les contrôles en attente et les
compteurs de limitation sont perdus, mais pas l’historique.

### 10. Mettre à jour

1. Faire une sauvegarde.
2. Récupérer la nouvelle version avec `git pull`.
3. Relancer les commandes de démarrage de l’étape 7, sans recréer le
   propriétaire.
4. Après un changement de `frontend/dist` ou de `nginx.prod.conf`, exécuter
   `docker compose restart frontend`. Après un changement de `.env`, exécuter
   `docker compose up -d` (un simple `restart` ne relit pas ce fichier).
5. Refaire les contrôles essentiels de l’étape 8.

En cas de problème, revenir au code précédent ne suffit pas toujours : les
migrations ne s’annulent pas automatiquement. Il peut falloir restaurer la
sauvegarde. Mettre aussi à jour régulièrement le système et les images Docker.

#### Passage au courriel groupé (migration `0009_notification_emails`)

À faire une seule fois, sur une installation antérieure à cette migration :

1. **Avant la mise à jour**, sauvegarder la base (étape 9) et ajouter
   `DASHBOARD_BASE_URL` au service `worker` de `docker-compose.prod.yml`
   (étape 3). Sinon, le lien des courriels pointe vers `http://localhost:5173`.
2. **Mettre à jour l’API, le worker et le frontend ensemble.** La migration
   s’applique au démarrage et ne modifie aucune donnée existante. Sans Docker,
   lancer `npm run prisma:migrate` avant de redémarrer l’API et le worker.
3. **Vérifier les destinataires de chaque organisation** dans « Organisation →
   Notifications ». Par défaut, les alertes vont maintenant au propriétaire et
   non plus à `ADMIN_ALERT_EMAIL`, qui ne sert que sans propriétaire actif. Si
   cette adresse doit continuer à les recevoir, l’ajouter à la liste.
4. **Prévenir les destinataires** : un seul courriel par organisation remplace
   les courriels par site. Les adresses propres à un site reçoivent toujours un
   courriel, limité à leurs sites.
5. **Provoquer une panne sur un site de test** et vérifier que le courriel arrive
   réellement.

#### Paramètres généraux (migration `0010_app_settings`)

Ajouter `SETTINGS_SECRET` à `.env` (`openssl rand -hex 32`) **avant** la mise à
jour, puis recréer l’API et le worker avec `docker compose up -d`. Sans lui,
l’application démarre, mais les mots de passe et jetons ne peuvent pas être
enregistrés dans l’interface. Les valeurs actuelles de `.env` restent utilisées
tant qu’elles ne sont pas modifiées dans l’interface.

Si `MONITOR_TOKEN` a été partagé ou affiché, le remplacer dans « Paramètres
généraux », ou dans `.env` s’il n’a pas été modifié dans l’interface, puis
recréer l’API et le worker avec `docker compose up -d`. Ce jeton est envoyé aux
sites surveillés dans l’en-tête `x-monitor-token` : mettre à jour en même temps
ceux qui l’utilisent pour autoriser le robot.

#### Suppressions définitives (migration `0011_data_deletion`)

Aucun réglage à ajouter. Sauvegarder la base (étape 9) avant la mise à jour, et
mettre à jour l’API et le worker ensemble : un ancien worker recréerait les sites
supprimés. Sans sauvegarde récente, une suppression est irréversible.

### 11. Surveiller

- Surveiller depuis un autre serveur que `https://monitor.exemple.fr` répond et
  que le certificat n’expire pas bientôt.
- Consulter les journaux avec `docker compose logs -f api worker`.
- Suivre l’espace disque et la mémoire, surtout ceux du worker.
- En cas de compromission supposée, changer tous les secrets de `.env` et les
  mots de passe concernés, puis examiner les journaux.

### 12. Limites de sécurité à connaître

Ces points ne sont pas gérés par l’application aujourd’hui :

- **Adresses internes :** l’application n’interdit pas de surveiller une IP
  privée. Un membre `OPERATOR` ou supérieur pourrait donc faire visiter au worker
  une adresse interne du serveur ou de l’hébergeur. Ne donner ce rôle qu’à des
  personnes de confiance et, chez un hébergeur cloud, bloquer l’accès des
  conteneurs au service de métadonnées :
  `sudo iptables -I DOCKER-USER -d 169.254.169.254 -j DROP` (règle à rendre
  persistante au redémarrage).
- **Historique :** `CHECK_RETENTION_DAYS` existe mais aucune purge n’est
  effectuée automatiquement. La base grossit avec le temps : surveiller l’espace
  disque et vider l’historique si besoin.
- **Conteneurs :** l’API et le worker s’exécutent en `root` dans leur conteneur.
  Ne pas leur donner accès au socket Docker ni à des dossiers sensibles.
- **Connexion :** il n’y a pas de double authentification. Imposer des mots de
  passe longs et uniques, surtout aux comptes `OWNER` et `ADMIN`.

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
`GET /api/v1/auth/me`, `GET /api/v1/auth/organizations`,
`POST /api/v1/auth/switch-organization` et `POST /api/v1/auth/logout`. La session
est placée dans un cookie `HttpOnly`. Configurez `CORS_ORIGINS` avec les origines exactes du
frontend ; la valeur `*` désactive le CORS et ne convient pas à une interface
hébergée sur une autre origine.

Une personne membre de plusieurs organisations passe de l’une à l’autre sans se
reconnecter, depuis le menu latéral. La session est alors rattachée à
l’organisation choisie, avec le rôle que la personne y possède. Le propriétaire
qui crée une organisation en devient propriétaire : il peut donc l’ouvrir, la
régler et y ajouter des membres. Une organisation dont on n’est pas membre reste
inaccessible.

Le frontend (React + TypeScript + Vite avec MUI) réutilise ce cookie de session.
Ses tests se lancent avec `npm --prefix frontend test`. Voir
[TECHNOLOGIES.md](./TECHNOLOGIES.md).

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
GET /api/v1/auth/organizations
POST /api/v1/auth/switch-organization
POST /api/v1/auth/logout
GET /api/v1/dashboard
GET|POST /api/v1/sites
POST /api/v1/sites/import/file/preview
POST /api/v1/sites/import/file
POST /api/v1/sites/import/api/preview
POST /api/v1/sites/import/api
GET|PATCH|DELETE /api/v1/sites/:siteId
GET|POST /api/v1/sites/:siteId/urls
PATCH|DELETE /api/v1/sites/:siteId/urls/:siteUrlId
GET /api/v1/sites/:siteId/checks
DELETE /api/v1/sites/:siteId/permanent
DELETE /api/v1/sites/:siteId/history
GET /api/v1/checks
GET /api/v1/checks/:checkId
GET /api/v1/incidents
GET /api/v1/incidents/:incidentId
POST /api/v1/incidents/:incidentId/resolve
GET|POST /api/v1/rules
GET|PATCH|DELETE /api/v1/rules/:ruleId
GET /api/v1/default-rules
GET /api/v1/rules/import/template
POST /api/v1/rules/import
GET|PATCH /api/v1/organization
POST /api/v1/organization/clear-sites
POST /api/v1/organization/clear-history
POST /api/v1/organization/reset
POST /api/v1/organization/delete
GET|POST /api/v1/organization/notification-emails
PATCH|DELETE /api/v1/organization/notification-emails/:emailId
GET|POST /api/v1/organization/webhook-tokens
DELETE /api/v1/organization/webhook-tokens/:tokenId
POST /api/v1/webhooks/notifications
POST /api/v1/organizations
GET|PATCH /api/v1/settings
POST /api/v1/settings/test-mail
GET|POST /api/v1/members
PATCH|DELETE /api/v1/members/:membershipId
POST /api/v1/runs/site
POST /api/v1/runs/batch
GET /api/v1/runs
GET /api/v1/runs/:runId
```

`/health` vérifie la connexion à PostgreSQL et Redis. Les autres routes
requièrent une session, sauf `/webhooks/notifications`, qui demande un jeton. Swagger UI est exposé sur `/docs` et le document
OpenAPI JSON sur `/docs-json`.

Les listes acceptent `page` (1 par défaut), `pageSize` (25 par défaut, maximum
100) et renvoient `data` et `pagination`. Les sites, règles, membres, contrôles,
incidents et exécutions sont limités à l’organisation de la session. Le rôle
`VIEWER` est en lecture seule ; `OPERATOR` peut modifier les sites, résoudre
les incidents et lancer des contrôles ; la modification des règles et des
membres est réservée à `ADMIN`/`OWNER`. La création d’organisation est réservée au `OWNER`.

`DELETE /sites/:siteId` désactive le suivi sans effacer l’historique. Pour
effacer des données, voir [Suppressions définitives](#suppressions-définitives).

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

### Suppressions définitives

Réservées à `ADMIN` et `OWNER`, elles se font depuis les sites, les incidents,
les exécutions et « Organisation → Zone sensible ». Seule une sauvegarde de la
base permet de revenir en arrière.

| Action | Supprimé | Conservé |
|---|---|---|
| Supprimer un site, vider la liste | sites, pages, contrôles, incidents | règles, réglages, exécutions |
| Effacer l’historique d’un site | ses contrôles et incidents | le site et ses pages |
| Vider l’historique | contrôles, incidents, exécutions terminées | sites, règles, réglages |
| Réinitialiser (mot de passe demandé) | toutes les données ; réglages remis à leur valeur de départ | membres, nom et nom court |
| Supprimer l’organisation (mot de passe demandé) | l’organisation, ses données et ses utilisateurs | comptes membres d’une autre organisation |

- Seul le propriétaire de l’organisation par défaut supprime une organisation.
  L’organisation par défaut ne peut pas être supprimée.
- Un site de la source déjà supprimé ne revient pas à la synchronisation. Une
  réinitialisation lève cette exclusion.
- Après un effacement d’historique, les sites sont contrôlés de nouveau et une
  panne toujours présente est de nouveau signalée.
- Les routes `organization/*` demandent `organizationId`, l’organisation affichée
  à l’écran : la demande est refusée (`409`) si la session en a changé.
- Les mots de passe refusés sont limités par `RATE_LIMIT_LOGIN_FAILURES`.

### Ajouter des sites

Trois sources sont possibles depuis la page « Sites » (rôles `OWNER`, `ADMIN` et
`OPERATOR`) :

1. **Création manuelle** : bouton « Ajouter un site » (`POST /sites`).
   Plusieurs pages du même domaine peuvent être saisies dès la création, puis
   ajoutées depuis « Modifier » ou la fiche du site.
2. **Fichier CSV, XLS ou XLSX** : 5 Mo et 5 000 lignes maximum. Le type est
   détecté d’après le contenu, pas l’extension. Pour un CSV, le séparateur
   (virgule, point-virgule, tabulation, barre verticale) et l’encodage sont aussi
   détectés. L’utilisateur choisit la feuille, la colonne des adresses et, s’il le
   souhaite, celles du nom et du client.
3. **API externe** : requête `GET` qui répond en JSON, avec un jeton ou une clé si
   besoin. L’utilisateur choisit le chemin de la liste (`data.sites`, ou `$` si
   la réponse est la liste) puis la propriété de l’adresse (`url`, `web.url`, ou
   `$` si chaque élément est une adresse).

Les routes `preview` décrivent la source. Les routes d’import acceptent
`dryRun=true` pour vérifier sans rien créer. Chaque adresse doit être une URL
`http://` ou `https://` valide ; les adresses invalides, en double ou déjà
suivies par l’organisation sont ignorées et signalées avec leur ligne. Chaque
ligne acceptée crée un site ; sans nom, le nom de domaine est utilisé.

L’import depuis une API est ponctuel : le jeton n’est pas enregistré et la source
n’est pas relue ensuite. Les adresses privées ou locales sont refusées, ainsi que
les redirections. `IMPORT_ALLOW_PRIVATE_HOSTS=true` les autorise en développement
seulement. La synchronisation automatique de `SITES_ENDPOINT_URL` reste
indépendante et ne désactive pas les sites créés ou importés ici.

### Ajouter des règles

Les rôles `OWNER` et `ADMIN` ajoutent des règles depuis la page « Règles » :

1. **Saisie manuelle** : bouton « Nouvelle règle » (`POST /rules`).
2. **Fichier CSV, XLS ou XLSX** : bouton « Importer des règles »
   (`POST /rules/import`), 5 Mo et 500 règles maximum.

La première ligne du fichier contient les titres du modèle
(`GET /rules/import/template`). Sont obligatoires : « Identifiant »,
« Description », « Erreurs concernées » et « Résultat », ainsi que « Type
d’incident » pour un site en panne. Les valeurs sont celles de l’interface
(« Site en panne ») ou de l’API (`BROKEN`). Une colonne inconnue fait refuser le
fichier, pour ne pas perdre une condition sans le dire.

`dryRun=true` vérifie sans rien enregistrer. Les lignes invalides ou en double
sont ignorées et signalées. Une règle dont l’identifiant existe déjà est ignorée,
sauf avec `updateExisting=true` : ses conditions sont alors remplacées par celles
du fichier ; si la cellule « Active » est vide, son état ne change pas.

### Notifications

Un `OWNER` ou un `ADMIN` choisit les canaux dans la page « Organisation » : l’un,
l’autre, les deux ou aucun.

- **Courriel** (`emailNotificationsEnabled`, actif par défaut) : un seul message
  groupé par organisation.
- **Webhook** (`webhookNotificationsEnabled`, inactif par défaut) : un programme
  externe vient lire le résultat des cycles terminés. L’application n’appelle
  aucune adresse externe.

Les courriels partent aux destinataires actifs de l’organisation :

- l’adresse du propriétaire, première de la liste : elle peut être désactivée,
  mais pas supprimée. `ADMIN_ALERT_EMAIL` ne la remplace que si l’organisation
  n’a pas de propriétaire actif ;
- jusqu’à 20 autres adresses, à désactiver ou à supprimer librement.

Le courriel liste **tous** les sites en panne, avec sous chaque site ses liens qui
ne fonctionnent pas, puis les sites rétablis. Il part quand une panne apparaît ou
se termine, pas à chaque contrôle ; un lien de plus en panne sur un site déjà
annoncé figure dans le courriel suivant. L’envoi se fait au passage du
planificateur (`BATCH_INTERVAL_CRON`), une fois finis les contrôles de la même
vague et les confirmations, avec une attente maximale de `CYCLE_STALE_MINUTES`.

Les adresses d’alerte propres à un site (`alertEmails`) reçoivent à part un
courriel limité à leurs sites, sauf si elles sont déjà dans la liste de
l’organisation, même désactivées. Sans aucun destinataire, aucun courriel n’est
envoyé. Un incident clos à la main n’est pas annoncé comme rétabli.

Créez un jeton par programme (10 au maximum). Il n’est affiché qu’une fois : seule
son empreinte est enregistrée. Le supprimer bloque aussitôt le programme.

```sh
curl -X POST https://monitor.exemple.fr/api/v1/webhooks/notifications \
  -H "Authorization: Bearer bwd_..." \
  -H "Content-Type: application/json" \
  -d '{"limit": 1}'
```

```json
{
  "organization": { "id": "...", "name": "Exemple" },
  "cycles": [
    {
      "id": "...",
      "startedAt": "2026-12-15T10:00:00.000Z",
      "finishedAt": "2026-12-15T10:02:10.000Z",
      "sites": [
        {
          "siteId": "...",
          "name": "Site A",
          "url": "https://a.fr/",
          "clientName": null,
          "state": "BROKEN",
          "reason": "HTTP 500",
          "notifications": [
            { "incidentId": "...", "event": "OPENED", "incidentType": "HTTP_ERROR", "at": "..." }
          ],
          "pages": [
            { "pageId": "...", "url": "https://a.fr/", "label": null, "state": "BROKEN", "check": { "verdict": "BROKEN" } }
          ]
        }
      ]
    }
  ]
}
```

Un cycle est un passage de planification de l’organisation : il se termine quand
toutes ses pages ont été contrôlées. Les contrôles lancés à la main n’en font pas
partie. `check` vaut `null` si la page n’a pas pu être contrôlée. Les cycles sont
enregistrés seulement si le webhook est actif, et les 50 derniers sont gardés.

Plusieurs cycles peuvent se terminer entre deux appels : demandez-en plusieurs
avec `limit` (1 par défaut, 50 au maximum) et ignorez les `id` déjà traités.
Réponses d’erreur : `401` jeton invalide, `403` webhook désactivé, `429` trop
d’appels.

### Paramètres généraux

Le propriétaire de l’organisation par défaut dispose d’une page « Paramètres
généraux », quelle que soit l’organisation ouverte. Elle règle, pour toute
l’application : l’envoi des courriels (SMTP, Resend ou Brevo), l’adresse de
l’application, la durée des sessions, la source des sites, la surveillance et les
limites de débit.

- Une valeur enregistrée ici remplace celle de `.env`. « Rétablir les valeurs
  d’origine » revient à `.env`.
- L’API applique le changement aussitôt, le worker en 15 secondes environ, sans
  redémarrage.
- Les mots de passe et jetons sont chiffrés en base avec `SETTINGS_SECRET` et ne
  sont jamais renvoyés. Changer de serveur demande de les saisir de nouveau.
- Restent dans `.env` : base de données, Redis, `CORS_ORIGINS`,
  `TRUSTED_PROXIES`, `SETTINGS_SECRET` et les correspondances de champs.

L’adresse du propriétaire est masquée aux autres membres (membres, destinataires
et courriels groupés), sauf dans l’organisation par défaut.

### Limitation de débit

Au-delà de ces limites, l’API répond `429` avec un message en français et
l’en-tête `Retry-After` (en secondes). Les compteurs sont dans Redis et sont
donc partagés entre plusieurs instances de l’API.

| Routes | Limite par défaut | Comptée par | Variable |
|---|---:|---|---|
| `auth/login`, échecs consécutifs | 5 / 15 min | IP + courriel | `RATE_LIMIT_LOGIN_FAILURES` |
| `auth/login`, tous les essais | 30 / 15 min | IP | `RATE_LIMIT_LOGIN_PER_IP` |
| `auth/forgot-password` et `auth/reset-password`, chacune | 5 / 15 min | IP | `RATE_LIMIT_PASSWORD_RESET_PER_IP` |
| `runs/site` et `runs/batch`, ensemble | 10 / min | organisation | `RATE_LIMIT_RUNS_PER_MINUTE` |
| `sites/import/*` et `rules/import`, ensemble | 20 / min | organisation | `RATE_LIMIT_IMPORTS_PER_MINUTE` |
| `webhooks/notifications` | 60 / min | IP | `RATE_LIMIT_WEBHOOK_PER_MINUTE` |
| Toutes les routes avec session | 300 / min | utilisateur | `RATE_LIMIT_USER_PER_MINUTE` |

`RATE_LIMIT_AUTH_WINDOW_MINUTES` règle la fenêtre de 15 minutes. `/health`,
`auth/logout`, Swagger et les requêtes refusées faute de session ou de rôle ne
sont pas limités. Si Redis est
indisponible, la connexion et la réinitialisation répondent `503` ; les routes
avec session restent accessibles sans limitation.

`X-Forwarded-For` n’est pris en compte que si la requête vient d’une adresse de
`TRUSTED_PROXIES` (IP ou plages CIDR séparées par des virgules). Sans proxy,
laissez cette variable vide ; derrière un proxy, indiquez son adresse exacte,
sinon tous les clients partagent la même limite. Docker Compose la fixe pour le
frontend, sur le réseau `edge`. Pour la production, voir
[Mise en production](#mise-en-production).

## Résultats et limites actuelles

L’API fournit maintenant les premiers contrats CRUD et de consultation. Les
règles sont stockées par organisation et appliquées par le worker au contrôle
suivant :

- les règles actives de l’organisation passent avant les règles par défaut ; la
  première qui correspond l’emporte ;
- une règle qui reprend l’identifiant d’une règle par défaut la remplace, ou la
  désactive si elle est inactive ;
- une expression régulière trop lente est refusée à l’enregistrement ; si elle
  bloque tout de même un contrôle, elle est ignorée pendant 10 minutes.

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
