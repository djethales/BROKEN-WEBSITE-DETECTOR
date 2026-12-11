# Décision : plusieurs URL par site

Statut : validé le 2026-12-11 — implémentation non commencée.

## Décisions
- L'endpoint source peut fournir plusieurs URL par site : nouveau champ `urls`
  (`["https://…"]` ou `[{ url, label }]`) ; `url` reste l'URL principale.
- Même hôte exact que l'URL principale : `www.ex.com/contact` accepté,
  `ex.com` et `shop.ex.com` refusés. L'hôte de l'URL principale définit le site.
- Réglages hérités du site : alertes, fréquence, criticité, bruit connu.
- Un seul incident par site, qui liste les pages touchées.
- Notification à l'ouverture et à la résolution seulement, jamais à l'aggravation.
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
1. [ ] Modèle et worker : migration 0004, inspection par page, état agrégé,
   `IncidentPage`, compteurs de runs manuels, tests.
2. [ ] Collector : champ `urls`, même hôte, limite, origine `SYNC/MANUAL`, tests.
3. [ ] API, mails et Swagger : routes `/sites/:id/urls`, `maxUrlsPerSite`, mails
   listant les pages, tests de cloisonnement.
