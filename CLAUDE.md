# Budgette : consignes de travail

- **Tout finit dans `main`.** Il n'y a pas d'environnement de preview : une fois le travail
  vérifié (`pnpm test`, `pnpm tsc -b`, `pnpm lint`, `pnpm build`), on le fusionne dans `main`
  sans attendre. Un push sur `main` déploie en production (Vercel + `convex deploy`).
- **Le travail part d'une issue GitHub.** Une issue par sujet ; une nouvelle fonctionnalité, un
  bug ou une idée commencent par une issue, découpée en sous-issues quand elle ne tient pas en une
  PR vérifiable d'un coup. Une branche et une PR par issue, avec `Closes #n` dans la description.
- **Fin de tâche.** Après la fusion : la branche est supprimée (réglage GitHub, sinon à la main),
  l'issue est fermée ou commentée avec ce qui reste, aucun fichier temporaire ne reste dans le
  dépôt. Une découverte hors sujet devient une nouvelle issue, pas un ajout à la PR en cours.
- La CI (`.github/workflows/ci.yml`) relance ces vérifications sur chaque PR et chaque push sur
  `main` ; elle ne bloque rien, donc une CI rouge sur `main` se répare en priorité.
- Jamais de `ignoreCommand` Vercel qui annulerait le déploiement de production.
- **Une version par fusion dans `main`.** Chaque PR incrémente `version` dans `package.json`.
  Correctif, retouche, ménage : patch (1.0.0 → 1.0.1). Fonctionnalité ou changement visible
  notable : mineure (1.0.4 → 1.1.0). Majeure seulement à la demande de l'utilisateur. Deux PR
  en parallèle : la seconde fusionnée reprend le numéro suivant. Pas de journal des versions.
- pnpm uniquement.
- Aucune donnée personnelle dans le dépôt : `exports/` et `private/` sont ignorés et ne sont
  jamais cités.
- **Phase de développement.** Tant que l'app n'est pas déclarée en production stable, les données
  et le schéma Convex peuvent repartir de zéro : pas de migration, pas de rétrocompatibilité, pas
  de non-régression sur les données existantes. On remplace au lieu d'empiler : ni ancien format
  gardé « au cas où », ni code mort, ni champ `v.optional` qui n'existe que pour d'anciennes
  données. Avant un changement qui efface des données en production : sauvegarde (Réglages →
  Données), et la PR dit ce qui est perdu et comment réimporter.
- Ne jamais créer de compte ni écrire de données de test dans les déploiements de l'utilisateur ;
  tester en démo (`/?demo`, serveur de dev uniquement).
- Un effet React ne renvoie jamais autre chose qu'une fonction de nettoyage : accolades autour
  des appels (`window.scrollTo` renvoie une promesse dans les navigateurs récents).
- Dans l'app, aucun bouton qui efface ou remet à zéro des données en masse (« tout effacer »,
  « rétablir par défaut ») : une suppression faite depuis l'interface porte sur un élément précis
  et se rattrape. Une remise à zéro décidée pour le développement passe par la PR, pas par l'app.
- Règles de calcul du budget : la section « Règles du budget » du README décrit celles en
  vigueur, `docs/plan-budget.md` les questions ouvertes et les décisions pas encore codées. Un
  changement de calcul met à jour le README et retire du plan ce qui est fait.
- Pas de textes d'aide ni d'infobulles qui expliquent l'app à un utilisateur : l'utilisateur est
  le développeur. On garde les libellés, les états, les erreurs et les alertes calculées.
