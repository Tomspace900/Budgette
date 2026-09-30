# Plan d'implémentation : retours d'usage

> **État : lots 1 à 5 réalisés sur la branche `retours`.** Décisions prises par l'utilisateur :
> le terme « enveloppe » disparaît au profit des budgets « Courses » et « Sorties », le calcul du
> coussin ne change pas ; une dépense exceptionnelle reste comptée dans sa catégorie, signalée
> à part ; « Dépenses prévues » remplace « Postes planifiés ». Pour vérifier l'interface sans
> compte : `pnpm dev` puis `http://localhost:5173/?demo` (relevés fictifs, développement seulement).

Ce document est écrit pour un agent qui reprend le projet sans le contexte de la conversation
d'origine. Il décrit huit retours de l'utilisateur, ce qu'il faut changer, où, et comment vérifier.

## 1. Contexte à connaître avant de toucher au code

**L'application.** Budgette est un suivi budgétaire personnel, mono-utilisateur, en français.
Trois comptes : BoursoBank (compte courant), Livret A, Trade Republic (carte + PEA). Lire le
`README.md` en premier.

**Architecture.**

- `src/domain` : logique pure et testée, partagée entre navigateur et Convex. Points d'entrée
  utiles : `settings.ts` (catégories, dépenses prévues, règles, `resolveCategory`), `budget.ts`
  (`computeMonth`), `ai/classify.ts`, `ai/context.ts`.
- `src/store` : stores Zustand, miroirs en mémoire des données Convex. `ConvexSync.tsx` les
  alimente ; leurs actions appellent les mutations. Ne pas réintroduire de stockage local.
- `convex` : schéma, fonctions, auth (mot de passe + clés d'accès), Gemini côté serveur.
- `src/features/*` : un dossier par écran.

**Règles non négociables.**

- `pnpm` uniquement. Tests : `pnpm test`. Types : `pnpm exec tsc -b`. Lint : `pnpm lint`.
- Aucune donnée personnelle dans le dépôt ni dans le bundle : pas de nom, numéro de compte,
  montant réel ou marchand tiré des relevés. Les tests publics utilisent des relevés fictifs
  (`src/domain/parsers.test.ts`). `exports/` et `private/` sont ignorés par git et ne doivent
  jamais être cités dans du code versionné.
- Un `git push` sur `main` déploie en production (front et fonctions Convex). Travailler sur une
  branche ; ne fusionner dans `main` qu'après validation de l'utilisateur.
- Tout changement du schéma Convex (`convex/schema.ts`) doit rester compatible avec les
  documents déjà en base : n'ajouter que des champs facultatifs, ou prévoir une migration.
- Interface en français, thème sombre existant (`src/index.css`), chiffres avec la classe `num`,
  montants via `<Amount>` (requis pour le mode discret).
- L'utilisateur valide chaque lot avant le suivant.

**Limite de vérification.** Le compte propriétaire appartient à l'utilisateur : un agent ne peut
pas se connecter dans le navigateur. Tout ce qui est logique doit donc être couvert par des
tests (Vitest, `convex-test` pour le serveur) ; la vérification visuelle connectée revient à
l'utilisateur, à qui il faut dire précisément quoi regarder. Ne jamais créer de compte ni écrire
de données de test dans ses déploiements.

**Vocabulaire actuel du code** (à connaître pour lire, certains termes changent au lot 3) :
« poste planifié » = `Line`, « cibles » = `Targets`, « enveloppe » = budget de la carte Trade
Republic, « coussin » = ce qui reste sur le compte courant une fois tout le planifié passé.

## 2. Décision en attente : l'« enveloppe Trade Republic »

L'utilisateur trouve la notion confuse : le virement de 520 € vers Trade Republic est un
mouvement interne, pas une dépense. **Ne rien changer au modèle de calcul sans son accord.**

Ce que fait le code aujourd'hui, à lui réexpliquer si besoin :

- le virement lui-même est neutre (flux interne), il n'apparaît dans aucune dépense ;
- les 520 € sont un plafond mensuel pour les achats par carte Trade Republic : ce sont les
  achats qui sont comptés, pas le virement ;
- le virement réduit en revanche le « coussin », parce que le coussin mesure ce qui reste sur le
  compte courant (`budget.ts`, variable `toTradeRepublic`).

Proposition à lui soumettre, purement de présentation, sans toucher au calcul : ne plus parler
d'« enveloppe Trade Republic » mais de deux budgets, **Courses** et **Sorties**, dépensés avec la
carte. Le lot 3 applique ce vocabulaire ; si l'utilisateur veut aussi changer le calcul du
coussin, c'est un chantier séparé à cadrer avec lui.

## 3. Lots

Ordre conseillé : du plus simple au plus structurant. Chaque lot est livrable seul.

### Lot 1 — Corrections rapides

**1a. Une dépense exceptionnelle garde sa catégorie.**

Constat : marquer une opération « exceptionnelle » lui fait perdre sa catégorie.
`TransactionRow.tsx` force `resolution = null`, `budget.ts` la range dans `exceptional` sans
appeler `resolveCategory`, `ai/context.ts` affiche « exceptionnel » à la place de la catégorie.

Attendu : l'opération reste classée (catégorie et, le cas échéant, dépense prévue) et son
sélecteur reste utilisable. Elle est seulement exclue du budget du mois : réalisé des dépenses
prévues, imprévus, coussin.

- `budget.ts` : résoudre la catégorie avant de tester l'exception. Dans « Dépenses par
  catégorie », compter les exceptionnelles à part : ajouter au résultat de chaque catégorie un
  montant `exceptional` distinct de `actual`, pour que l'écran puisse afficher « dont X €
  exceptionnels » sans fausser le budget. À confirmer avec l'utilisateur si un doute subsiste.
- `TransactionRow.tsx` : toujours afficher le sélecteur ; garder le libellé « Exceptionnelle ».
- `ai/context.ts` : catégorie suivie de « (exceptionnel, hors budget) ».
- `exportCsv.ts` le fait déjà correctement.
- Tests : étendre `src/domain/parsers.test.ts` (bloc budget) : une opération exceptionnelle
  garde `categoryId`/`lineId`, sort du coussin et du réalisé de sa dépense prévue.

**1b. Clarifier « Soldes vérifiés » dans l'écran Import.**

Explication : l'export BoursoBank contient une colonne de solde, ce qui permet de vérifier que
les montants lus sont cohérents jour après jour. L'export Trade Republic n'a pas de solde : il
n'y a rien à vérifier, ce n'est pas un échec. Aujourd'hui rien ne le dit (`ImportView.tsx`,
`ImportRow`).

Attendu : libellé explicite (« Montants cohérents avec le solde du relevé, sur N jours »), une
mention neutre pour Trade Republic (« Pas de solde dans cet export, contrôle impossible »), et
l'avertissement existant en cas d'écart. Pas de changement de logique.

### Lot 2 — Revue des suggestions Gemini

Constat : sur 14 opérations envoyées, l'écran ne montre que celles que Gemini reclasse, avec un
oui/non par ligne. Les justifications sont jugées trop vagues.

Attendu : après « Classer avec Gemini », afficher **toutes** les opérations analysées. Chaque
ligne montre le libellé, le montant, la justification, et un sélecteur de catégorie pré-rempli
avec la proposition de Gemini (« Divers » quand il n'a rien trouvé). L'utilisateur relit, corrige
un sélecteur si besoin, puis valide l'ensemble d'un seul bouton.

- Serveur, `convex/ai.ts` (`classify`) et `src/domain/ai/classify.ts` : renvoyer un résultat par
  opération analysée, y compris celles laissées en Divers, avec leur justification.
  `parseClassification` écarte aujourd'hui ces cas : ajouter une fonction ou un mode qui les
  conserve, sans casser les validations existantes (référence connue, catégorie existante).
- Justification : demander dans `classifySystem` une phrase qui nomme le marchand et ce qu'il
  vend, et, pour « Divers », ce qui a empêché de trancher.
- Interface, `CopilotView.tsx` (`Classifier`) : liste complète, sélecteur par ligne (catégories
  uniquement, pas les dépenses prévues), bouton « Valider » qui applique `assign(..., { fromAi:
  true })` pour chaque ligne dont la catégorie choisie diffère de l'actuelle, et ferme la revue.
  Garder un moyen d'écarter une ligne, et « Tout ignorer ».
- Les propositions de nouvelle catégorie (option déjà existante) apparaissent comme une entrée
  du sélecteur, créée à la validation.
- La revue vit dans `useAi.suggestions` (session) ; les opérations sont déjà marquées comme
  analysées côté serveur, ne pas changer ce comportement.
- Tests : `src/domain/ai/ai.test.ts` et `convex/ai.test.ts` (Gemini simulé) : toutes les
  opérations analysées reviennent, celles sans proposition portent « Divers » et une raison.

### Lot 3 — Réglages : vocabulaire, budget lisible, écran des règles

**3a. Vocabulaire.** Remplacer partout dans l'interface :

- « Postes planifiés » → « Dépenses prévues » (l'utilisateur hésite avec « Budget planifié » ;
  lui proposer « Dépenses prévues ») ;
- « Cibles mensuelles » → « Budget du mois » ;
- « Enveloppe carte Trade Republic » et « dont courses » → deux lignes « Courses » et
  « Sorties » (voir section 2) ;
- « DCA PEA » → « Investissement (PEA) », « Provision Livret A » → « Épargne Livret A ».

Penser aux autres écrans qui reprennent ces mots : tableau « Réel et cible » et cartes du
dashboard (`OverviewView.tsx`), `SavingsView.tsx`, sélecteur de `TransactionRow.tsx`, consigne
du copilote (`ai/context.ts`), `exportCsv.ts`. Les identifiants dans le code peuvent rester.

**3b. « Budget du mois » en cascade.** Présenter le calcul comme une soustraction lisible :

```
Salaire                     + 0 000,00 €
− Dépenses prévues            (total, détail dessous)
− Courses
− Sorties
− Investissement (PEA)
− Épargne Livret A
= Reste sur le compte courant (coussin)
```

Chaque ligne reste modifiable. « Courses » et « Sorties » se saisissent séparément ; le stockage
ne change pas (`envelope` = somme des deux, `envelopeGroceries` = courses). Les cibles restent
datées : conserver la mention « s'applique à partir de tel mois ».

**3c. Réglages en sous-écrans.** La liste des règles rend la page interminable. Découper
`SettingsView.tsx` en onglets internes : Budget, Catégories, Règles, Compte (connexion et
données). L'écran Règles gagne un champ de filtre (texte du libellé ou nom de catégorie) et
sépare visuellement les règles créées par l'utilisateur des règles fournies par défaut.

Tests : logique pure uniquement (par exemple le filtre des règles si extrait en fonction).

### Lot 4 — Identité visuelle des catégories

Attendu : chaque catégorie a une icône Lucide et une couleur, montrées par une petite pastille
discrète partout où la catégorie apparaît (liste des opérations, « Dépenses par catégorie »,
volets de détail, revue Gemini, réglages).

- Recommandation de design : icône teintée de la couleur, à côté du nom. Le nom reste toujours
  visible : la couleur seule ne doit jamais porter l'information. Avec douze catégories, douze
  teintes ne sont pas toutes distinguables ; c'est l'icône qui identifie, la couleur qui regroupe.
  Charger la skill `dataviz` avant de choisir la palette et valider son contraste sur le fond
  sombre (`#0a0a0b`).
- Modèle : ajouter à `Category` (`src/domain/settings.ts`) deux champs facultatifs, `icon` (nom
  d'icône Lucide) et `color` (clé d'une palette définie dans le code, pas une valeur libre).
  Valeurs par défaut pour les catégories fournies ; repli générique si absent.
- Schéma : ajouter les deux champs en `v.optional` dans `settingsFields` (`convex/schema.ts`).
  Les réglages déjà enregistrés n'ont pas ces champs : le repli doit s'appliquer à la lecture.
- Réglages → Catégories : choix de l'icône dans une liste restreinte et de la couleur.
- Composant unique, par exemple `CategoryBadge`, pour éviter de dupliquer le rendu.
- Tests : `convex/settings.test.ts` (des réglages sans ces champs restent valides et se
  relisent), repli par défaut.

### Lot 5 — Recherche d'opérations

Attendu : retrouver une dépense par son libellé, son montant ou sa catégorie.

- Écran Opérations (`TransactionsView.tsx`) : champ de recherche et filtre par catégorie, en plus
  des filtres par compte existants. La recherche porte sur tous les mois quand elle est active,
  et le dit clairement.
- Palette `⌘K` (`CommandPalette.tsx`, commandes construites dans `App.tsx`) : quand le texte
  saisi ne correspond à aucune commande, proposer « Rechercher … dans les opérations » et les
  premiers résultats ; choisir un résultat ouvre l'écran Opérations sur le bon mois, filtré.
- Extraire la recherche en fonction pure dans `src/domain` : insensible à la casse et aux
  accents, reconnaît un montant saisi à la française (« 46,89 », « 46.89 », « 46 »), cherche
  dans `label`, `rawLabel` et le nom de la catégorie résolue.
- Tests : cette fonction.

## 4. Définition de « terminé » pour chaque lot

- `pnpm test`, `pnpm exec tsc -b` et `pnpm lint` passent.
- Recherche de données personnelles sur les fichiers versionnés avant tout commit.
- Un compte rendu à l'utilisateur : ce qui a changé, ce qui est testé, ce qu'il doit vérifier
  lui-même une fois connecté, et ce qui n'a pas pu l'être.
- Branche poussée sans fusion dans `main` tant qu'il n'a pas validé.
