# Décision : plusieurs URL par site

Statut : validé le 2026-12-11 — étapes 1, 2 et 3 faites (commit 7972cf5).

## Décisions
- L'endpoint source peut fournir plusieurs URL par site : nouveau champ `urls`
  (`["https://…"]` ou `[{ url, label }]`) ; `url` reste l'URL principale.
- Même hôte exact que l'URL principale : `www.ex.com/contact` accepté,
  `ex.com` et `shop.ex.com` refusés. L'hôte de l'URL principale définit le site.
- Réglages hérités du site : alertes, fréquence, criticité, bruit connu.
- Un seul incident par site, qui liste les pages touchées.
- Notification à l'ouverture et à la résolution seulement, jamais à l'aggravation.
  Depuis le 2026-12-16 : un seul courriel groupé par organisation, voir
  « Notifications » dans le README.
- Limite `Organization.maxUrlsPerSite`, 10 par défaut.

## Modèle
- `SiteUrl` : page avec état, `consecutiveFailures`, `nextCheckAt`, origine
  `SYNC | MANUAL`, `isPrimary` (une seule par site, index partiel). Lien
  composite `(siteId, organizationId)` vers `Site`.
- `Site.url` reste une copie de l'URL principale (compatibilité).
- État du site = pire état des pages actives
  (`BROKEN > BLOCKED > DOUBTFUL > UNKNOWN > HEALTHY`) ; `MAINTENANCE` reste au site.
- `Check.siteUrlId` nullable ; l'historique n'est pas rempli.
- `IncidentPage(incidentId, siteUrlId, type, firstCheckId, lastCheckId, resolvedAt)`.
  Ouverture à la 1re page cassée, ajout des suivantes, résolution quand toutes
  sont rétablies. Verrou `SELECT … FOR UPDATE` sur le site pendant l'application.
- `ManualRun` : `totalPages`, `completedPages`, `failedPages` (incréments
  atomiques SQL) ; `completedSites` et `failedSites` abandonnés.

## Règles de gestion
- Un job `inspect-url` et un contrôle par page ; `transition()` inchangé.
- Les jobs `inspect-site` encore en file sont redirigés vers l'URL principale.
- Migration : les incidents ouverts reçoivent l'URL principale comme page touchée.
- Changement de l'URL principale : l'ancienne et les pages d'un autre hôte sont
  désactivées (jamais supprimées).
- La synchronisation ne désactive que les pages `SYNC` absentes de la source.
- Source au-delà de la limite : on garde l'URL principale puis les suivantes jusqu'à la limite, avec un
  avertissement dans les logs.
- Limite abaissée : rien n'est désactivé, les nouveaux ajouts sont bloqués.

## Étapes
1. [x] Modèle et worker : migration 0004, inspection par page, état agrégé,
   `IncidentPage`, compteurs de runs manuels, tests.
   - Code : `src/orchestrator/aggregate.ts` (état agrégé, plan d'incident),
     `src/sites/site-urls.ts` (même hôte, page principale, désactivation),
     `src/workers/manual-run-progress.ts`, `state-machine.service.ts`.
   - Précisions : sortie de maintenance → pages en UNKNOWN ; un incident sans
     page touchée est clos par la prochaine page saine ; runs créés avant la
     migration : total = GREATEST(totalPages, totalSites) ; page ignorée
     (désactivée/maintenance) comptée « terminée ».
   - Collector et API maintiennent déjà la page principale (création, changement
     d'URL) ; runs manuels = un job par page active.
2. [x] Collector : champ `urls`, même hôte, limite, origine `SYNC/MANUAL`, tests.
   - Code : `mapSourceUrls` (`field-map.ts`), `planSecondaryPages` /
     `syncSecondaryUrls` (`site-urls.ts`), `collector.service.ts`.
   - La limite compte la page principale et les pages MANUAL actives. Une page
     SYNC réactivée repart en UNKNOWN. Le libellé suit la source.
   - Comparaison d'URL normalisée (`urlKey`) : pas de doublon si seule la casse
     de l'hôte change.
3. [x] API, mails et Swagger : routes `/sites/:id/urls`, `maxUrlsPerSite`, mails
   listant les pages, tests de cloisonnement.
   - Routes : `GET|POST /sites/:siteId/urls`, `PATCH|DELETE /sites/:siteId/urls/:siteUrlId`
     (désactivation), `POST /sites` avec `urls`, `PATCH /organization` avec
     `maxUrlsPerSite` (1 à 50). Incidents et contrôles exposent leurs pages.
   - Une page secondaire modifiée à la main passe en MANUAL. La page principale
     ne se désactive pas seule. Ajout/réactivation : site verrouillé, même hôte,
     limite. Désactivation : retrait de l'incident + état du site recalculé.
   - Résolution manuelle d'un incident : ses pages encore ouvertes sont closes.
   - État agrégé : une page UNKNOWN (pas encore contrôlée) ne dégrade pas un
     site déjà connu.
