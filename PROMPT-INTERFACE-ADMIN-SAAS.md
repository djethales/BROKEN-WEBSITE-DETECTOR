# Prompt de réalisation — API SaaS et interface administrateur

## Rôle et objectif

Tu es un ingénieur logiciel senior. Fais évoluer ce dépôt pour en faire une
application SaaS de surveillance de sites web dont **l’API est le cœur du
système**. L’API fournit l’authentification, les règles métier, les droits
d’accès et les routes nécessaires au CRUD. Le frontend administrateur est un
client de cette API : il ne doit ni accéder directement à la base de données ni
réimplémenter la logique métier.

Livre les deux parties, API et frontend, et vérifie leur fonctionnement
ensemble. L’objectif est une solution utilisable de bout en bout, pas seulement
une maquette. L’API doit pouvoir être utilisée indépendamment du frontend par
d’autres clients autorisés. L’interface et les messages destinés aux
utilisateurs doivent être en français simple. Respecte les conventions déjà
présentes dans le dépôt.

## Règle d’exécution obligatoire

Exécute les étapes ci-dessous **dans l’ordre, une par une**. Ne commence jamais
une étape avant d’avoir terminé et vérifié la précédente. À la fin de chaque
étape :

1. vérifie les critères de sortie de l’étape ;
2. exécute les tests ou commandes de validation adaptés ;
3. corrige les problèmes introduits par cette étape ;
4. résume brièvement ce qui est terminé et les vérifications passées ;
5. passe ensuite à l’étape suivante.

Ne t’arrête pas après avoir fourni un plan ou créé une interface statique.
Continue jusqu’à la livraison fonctionnelle, sauf blocage réel nécessitant une
décision de l’utilisateur. N’efface ni ne remplace les changements préexistants
du dépôt. N’invente pas de données de production et ne présente pas une fonction
non implémentée comme si elle était opérationnelle.

## Contexte connu du dépôt

- Le backend est construit avec NestJS, TypeScript, Prisma, PostgreSQL, Redis et
  BullMQ.
- L’API expose actuellement `GET /health`. Le worker synchronise les sites,
  planifie les contrôles, inspecte avec Playwright, applique les règles et gère
  les états, incidents et notifications.
- Les données `Site`, `Check`, `Incident` et `KnownNoise` sont déjà décrites
  dans `prisma/schema.prisma`.
- Les règles sont actuellement chargées depuis `rules/error-rules.json`.
- Le dépôt ne contient pas encore d’interface web d’administration.
- L’API et le worker sont des processus distincts. Les commandes manuelles de
  contrôle doivent donc passer par une file de tâches partagée et être exécutées
  par le worker.
- L’API est la seule porte d’accès aux données et aux opérations métier. Le
  navigateur ne se connecte jamais directement à PostgreSQL ou Redis.

Commence par confirmer ces informations dans le code. Si l’état réel du dépôt
diffère, adapte les étapes sans supprimer de capacités existantes.

## Priorité d’architecture : API d’abord, frontend ensuite

Construis et valide d’abord une API autonome, documentée et sécurisée. Elle doit
permettre à tout client autorisé de gérer les ressources et d’effectuer les
opérations prévues sans dépendre de l’interface web. Une fois les contrats API
stabilisés et testés, construis le frontend qui consomme ces routes HTTP.

Pour chaque ressource, définis les opérations CRUD qui ont un sens :

- **Create** : créer la ressource ;
- **Read** : consulter une ressource ou une liste ;
- **Update** : modifier les champs autorisés ;
- **Delete** : supprimer ou désactiver selon les règles de conservation et
  d’audit.

Les contrôles et les résultats d’inspection sont des traces historiques : ne
permet pas de modifier leur contenu comme des données ordinaires. Fournis leur
consultation et applique une politique de rétention/suppression explicite. Les
incidents doivent pouvoir être consultés et leur cycle de vie géré par des
actions métier sûres (par exemple résolution), plutôt que par une modification
arbitraire du résultat d’un contrôle.

## Besoins fonctionnels

L’API et, ensuite, le frontend doivent permettre à un utilisateur autorisé de :

- gérer les organisations et les utilisateurs de son organisation selon son
  rôle ;
- créer, consulter, modifier et désactiver les sites suivis, et les supprimer
  lorsque cela ne compromet pas l’historique ou les contraintes de conservation ;
- consulter les contrôles et leurs détails, sans altérer leur historique ;
- consulter les incidents et gérer leur cycle de vie selon les règles métier ;
- gérer les règles d’erreur (créer, consulter, modifier, activer/désactiver et
  supprimer) ;
- lancer et suivre les contrôles manuels ;
- consulter un tableau de bord avec le nombre de sites suivis, les sites en
  panne, les incidents ouverts, les contrôles terminés et les contrôles en
  cours ;
- voir la date du dernier contrôle et l’état récent de chaque site ;
- voir l’activité des traitements en cours et les erreurs de traitement
  pertinentes ;
- utiliser une application conçue pour plusieurs organisations clientes, avec
  séparation stricte de leurs données et des droits d’accès.

Une action manuelle doit donner un retour clair : acceptée, déjà en cours,
terminée ou échouée. Une demande acceptée n’est pas à présenter comme un
contrôle terminé.

## Étape 1 — Reconnaissance et conception ciblée

1. Examine la structure, les modules NestJS, le schéma Prisma, les files BullMQ,
   les règles, les tests, les scripts et la documentation.
2. Définis l’API comme source de vérité : ressources, relations, règles métier,
   routes CRUD, codes HTTP, pagination, filtres, erreurs et opérations d’action.
3. Définis les entités SaaS minimales (organisation/tenant, utilisateurs,
   appartenances et rôles) et explique comment chaque donnée métier sera liée
   au bon tenant. Un identifiant fourni par le client ne suffit jamais à
   autoriser l’accès.
4. Choisis une stratégie d’authentification pour les clients API et les
   utilisateurs du frontend. Vérifie les jetons existants, CORS et les
   contraintes de déploiement ; ne traite pas CORS comme un mécanisme
   d’autorisation.
5. Utilise le choix frontend déjà confirmé dans
   [TECHNOLOGIES.md](./TECHNOLOGIES.md) : React + TypeScript + Vite avec MUI.
   Garde le frontend comme client HTTP de l’API, dans une structure simple.
   Les bibliothèques complémentaires et l’organisation des dossiers restent à
   confirmer avant d’ajouter des dépendances.
6. Décris les contrats des tâches asynchrones et leur suivi par l’API.

**Critères de sortie :** la conception est fondée sur le dépôt réel, couvre
l’isolation entre tenants, les opérations CRUD et les scénarios fonctionnels.
Elle distingue clairement les ressources modifiables, les historiques en
lecture seule et les actions métier.

## Étape 2 — Fondations SaaS et isolation des données

1. Ajoute les modèles et migrations nécessaires aux organisations, utilisateurs
   et appartenances avec rôles. Réutilise les dépendances présentes lorsque
   possible.
2. Implémente une authentification adaptée à une application SaaS et une
   autorisation par rôle. Ne réutilise pas un jeton administrateur global comme
   mécanisme de connexion des utilisateurs.
3. Lie les sites, contrôles, incidents, règles et opérations manuelles à leur
   organisation, directement ou par une relation tenantée vérifiable.
4. Applique le filtrage tenant côté serveur sur chaque lecture et écriture.
   Empêche également qu’un site, incident, contrôle ou règle d’un tenant soit
   atteint en devinant son identifiant.
5. Valide les entrées, protège les secrets, configure les cookies ou jetons
   selon le mécanisme choisi et évite de journaliser des données sensibles.
6. Documente la création du premier compte administrateur et les migrations.

**Critères de sortie :** migrations applicables, authentification testée, accès
autorisé/refusé selon les rôles et tests démontrant qu’un tenant ne peut pas
accéder aux données d’un autre.

## Étape 3 — API CRUD autonome

Implémente l’API avant le frontend. Organise et versionne ses routes selon les
pratiques du dépôt. Fournis une spécification OpenAPI exploitable et à jour.
Prévois le CRUD et les contrôles d’accès pour :

1. organisations et membres : création et administration réservées aux rôles
   appropriés ;
2. sites : création, liste, détail, mise à jour et désactivation/suppression
   selon les règles de conservation ;
3. règles d’erreur : gestion complète, avec validation stricte du schéma ;
4. incidents : liste, détail et actions permises pour leur cycle de vie ;
5. contrôles : liste, détail, historique et filtres ; leur contenu historique
   n’est pas modifiable via le CRUD ordinaire ;
6. exécutions manuelles : déclenchement unitaire et groupé, puis consultation
   de leur état ;
7. tableau de bord : indicateurs et événements calculés à partir des données
   réelles.

Utilise des DTO et une validation côté serveur pour toutes les entrées. Utilise
la pagination, le tri et les filtres côté serveur. Protège les actions
répétables contre les doubles déclenchements. Réponds avec des erreurs HTTP
explicites et cohérentes. Ne retourne pas de données fictives. Le frontend ne
doit pas contourner ces routes ni importer les modèles Prisma.

**Critères de sortie :** les contrats API sont documentés et testés, les droits
et limites tenant sont vérifiés, les opérations CRUD pertinentes fonctionnent,
et les déclenchements manuels passent par BullMQ jusqu’au worker. Les routes
peuvent être utilisées sans lancer le frontend.

## Étape 4 — Règles d’erreur administrables

1. Remplace la dépendance exclusive au fichier versionné par un stockage en base
   des règles administrables, tout en définissant une migration sûre pour les
   règles existantes du fichier.
2. Préserve les règles par défaut et leur comportement actuel. Prévois une
   stratégie claire pour les nouvelles organisations.
3. Implémente les opérations de gestion de règles et leur validation sans
   accepter d’expressions ou de configurations invalides.
4. Assure-toi que le worker charge les règles du bon tenant au moment du
   contrôle et que les règles ne fuient pas entre organisations.
5. Ajoute des tests pour HTTP, CSS, JS, DOM et une catégorie supplémentaire,
   ainsi que des cas invalides et d’isolation tenant.

**Critères de sortie :** une règle créée ou modifiée dans l’administration est
prise en compte par les contrôles correspondants, et les règles existantes
continuent de fonctionner.

## Étape 5 — Validation de l’API avant le frontend

Avant de commencer l’interface :

1. exécute les tests d’intégration de toutes les routes et du CRUD ;
2. vérifie les permissions par rôle et l’isolation entre tenants pour chaque
   ressource ;
3. vérifie la documentation OpenAPI, les codes HTTP, les validations et les
   erreurs ;
4. vérifie le déclenchement puis le suivi d’un contrôle via l’API et le worker ;
5. corrige les défauts de l’API avant de la considérer comme contrat du
   frontend.

**Critères de sortie :** l’API est utilisable et testée sans interface web, les
contrats sont suffisamment stables pour être consommés par le frontend et les
tests de sécurité multi-tenant passent.

## Étape 6 — Frontend client de l’API

Construis ensuite une interface responsive, accessible et en français avec la
stack retenue React + TypeScript + Vite et MUI (voir
[TECHNOLOGIES.md](./TECHNOLOGIES.md)). Elle consomme uniquement l’API par HTTP
et comprend au minimum :

1. une page de connexion, avec demande et mise à jour sécurisées du mot de passe
   oublié ;
2. une navigation claire ;
3. un tableau de bord avec les indicateurs, incidents récents, état des tâches
   et date du dernier contrôle ;
4. une page de liste des sites avec recherche, filtres, pagination et actions
   CRUD autorisées ;
5. une fiche détaillée de site avec état courant, informations principales,
   historique de contrôles, incidents et action de contrôle ;
6. une page de liste/détail des incidents et les actions de cycle de vie
   autorisées ;
7. une page complète de gestion des règles ;
8. une page de gestion des membres et de l’organisation selon le rôle ;
9. une action de contrôle groupé avec confirmation et retour d’avancement.

Connecte chaque écran aux routes documentées. Gère les états de chargement,
d’erreur, absence de données, absence de droits et confirmation des actions.
Les compteurs et graphiques doivent provenir des réponses de l’API et des
données persistées. Affiche clairement les états « en attente », « en cours »,
« terminé » et « échoué ». Ne bloque pas l’interface pendant une inspection.
N’accède jamais à la base de données depuis le navigateur et ne duplique pas la
logique métier dans le frontend.

**Critères de sortie :** les parcours CRUD et les parcours de surveillance
principaux peuvent être réalisés depuis l’interface avec les données réelles de
l’API, sur ordinateur et mobile. Les erreurs API sont compréhensibles pour
l’utilisateur.

## Étape 7 — Vérification fonctionnelle et sécurité

1. Ajoute ou complète les tests unitaires et d’intégration essentiels pour
   l’authentification, les rôles, l’isolation tenant, toutes les opérations CRUD,
   les règles, les indicateurs et les contrôles manuels.
2. Lance les commandes disponibles de formatage, lint, vérification TypeScript,
   tests et builds de l’API, du worker et du frontend. Utilise les scripts
   existants et ajoute seulement ceux qui sont nécessaires.
3. Vérifie les migrations depuis une base de données vierge et le parcours de
   démarrage des services.
4. Vérifie les scénarios réels depuis un client API puis depuis le frontend :
   connecter un administrateur, effectuer les opérations CRUD autorisées,
   afficher un site, lancer un contrôle, voir sa progression puis son résultat,
   créer une règle et confirmer qu’elle affecte l’analyse.
5. Vérifie les principaux risques : accès inter-tenant, injection, validation
   des expressions de règles, exposition de secrets, appels répétés, actions
   non autorisées et protection des endpoints.
6. Corrige tout échec introduit par le travail. Signale séparément tout échec
   préexistant ou toute validation impossible.

**Critères de sortie :** les validations pertinentes passent et les parcours
fonctionnels demandés sont démontrés sans données simulées présentées comme
réelles.

## Étape 8 — Documentation et livraison

Mets à jour la documentation du dépôt avec :

- l’architecture API-first, frontend client, worker et le modèle SaaS ;
- les décisions frontend confirmées et les choix restant à valider dans
  [TECHNOLOGIES.md](./TECHNOLOGIES.md) ;
- la documentation OpenAPI et des exemples d’appels API ;
- les ressources CRUD, les droits par rôle et les règles de conservation ;
- les variables d’environnement et la procédure de configuration ;
- les migrations et la création du premier administrateur ;
- le démarrage local et Docker ;
- les principaux parcours administrateur ;
- les comportements actuels, limites et décisions restant à prendre.

À la fin, fournis un résumé concis des fonctions livrées, des migrations
importantes, des commandes de validation exécutées et des éventuels points
restants. Ne prétends pas qu’un service externe ou une configuration de
production a été vérifié si ce n’est pas le cas.
