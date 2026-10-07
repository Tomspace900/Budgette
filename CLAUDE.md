# Budgette : consignes de travail

- **Tout finit dans `main`.** Il n'y a pas d'environnement de preview : une fois le travail
  vérifié (`pnpm test`, `pnpm tsc -b`, `pnpm lint`, `pnpm build`), on le fusionne dans `main`
  sans attendre. Un push sur `main` déploie en production (Vercel + `convex deploy`).
- La CI (`.github/workflows/ci.yml`) relance ces vérifications sur chaque PR et chaque push sur
  `main` ; elle ne bloque rien, donc une CI rouge sur `main` se répare en priorité.
- Jamais de `ignoreCommand` Vercel qui annulerait le déploiement de production.
- **Une version par fusion dans `main`.** Chaque PR incrémente `version` dans `package.json` et
  ajoute en tête de `CHANGELOG.md` une entrée `## x.y.z — AAAA-MM-JJ` suivie de lignes `- …`.
  Correctif, retouche, ménage : patch (1.0.0 → 1.0.1). Fonctionnalité ou changement visible
  notable : mineure (1.0.4 → 1.1.0). Majeure seulement à la demande de l'utilisateur. Les
  lignes s'affichent dans l'app (fenêtre de mise à jour, Réglages → Compte) : courtes, du point
  de vue de l'utilisateur, sans nom de fichier. Deux PR en parallèle : la seconde fusionnée
  reprend le numéro suivant. Un test vérifie que les deux fichiers concordent.
- pnpm uniquement.
- Aucune donnée personnelle dans le dépôt : `exports/` et `private/` sont ignorés et ne sont
  jamais cités.
- Schéma Convex : changements rétrocompatibles seulement (champs nouveaux en `v.optional`).
- Ne jamais créer de compte ni écrire de données de test dans les déploiements de l'utilisateur ;
  tester en démo (`/?demo`, serveur de dev uniquement).
- Un effet React ne renvoie jamais autre chose qu'une fonction de nettoyage : accolades autour
  des appels (`window.scrollTo` renvoie une promesse dans les navigateurs récents).
- App perso, un seul utilisateur : aucun bouton ni mécanisme qui efface ou remet à zéro des
  données en masse (« tout effacer », « rétablir par défaut », conversion qui réinitialise).
  Une suppression porte sur un élément précis et se rattrape.
- Règles de calcul du budget : la section « Règles du budget » du README décrit celles en
  vigueur, `docs/plan-budget.md` les questions ouvertes et les décisions pas encore codées. Un
  changement de calcul met à jour le README et retire du plan ce qui est fait.
- Pas de textes d'aide ni d'infobulles qui expliquent l'app à un utilisateur : l'utilisateur est
  le développeur. On garde les libellés, les états, les erreurs et les alertes calculées.
