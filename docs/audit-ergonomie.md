# Audit d'ergonomie

> Fait le 1er octobre 2026 sur le commit `6224811`, à partir du code et de captures du mode
> démo (`/?demo`) en 390 × 844 (iPhone) et thème sombre. Les constats marqués **[vu]** sont
> visibles sur les captures ; les autres viennent de la lecture du code.

## 0. Synthèse

L'app a une bonne base : une idée forte en tête d'écran (« dépensable aujourd'hui »), une
typographie chiffrée soignée, le mode discret, la palette ⌘K, le geste retour Android, des
volets de détail. Les problèmes sont surtout d'**architecture de l'information** et de
**densité mobile** :

1. **Six onglets** pour quatre vrais usages. L'import et le copilote n'ont pas besoin d'onglet.
2. **Tout est un formulaire.** Chaque opération porte un `<select>` natif, chaque ligne de
   réglage est un champ éditable. On lit mal, on modifie par erreur, et les cibles tactiles
   font 24 à 32 px.
3. **L'Aperçu en dit trop et répète l'Épargne.** Six blocs, cinq notions maison (coussin,
   tranches, saveback, atterrissage, réserve cumulée), un tableau qui déborde.
4. **Rien ne montre l'évolution d'un mois à l'autre.** Pour une app de budget, c'est le graphique
   qui manque le plus.
5. **Pas de retour d'action** : pas de toast, pas d'annulation, `window.confirm` pour les
   suppressions, et une suppression de règle immédiate sans confirmation ni retour arrière.

Ordre conseillé en fin de document (§ 9). Les lots 1 et 2 règlent l'essentiel.

---

## 1. Navigation

### 1.1 Constat

`App.tsx`, `NAV` : Aperçu, Opérations, Épargne, Copilote, Réglages, Import.

- Six onglets en barre basse, c'est au-dessus des recommandations : 3 à 5 chez Apple et Material.
  Les libellés tombent à 10 px (`text-[10px]`) pour tenir **[vu]**.
- Deux onglets ne sont pas des destinations :
  - **Import** est une *action*, faite une fois par semaine ou par mois. Elle a déjà trois
    déclencheurs : la touche `I`, le glisser-déposer et la palette.
  - **Copilote** contient deux outils sans lien entre eux : le classement Gemini (qui agit sur les
    opérations) et le chat (une aide transverse). L'écran est vide aux trois quarts **[vu]**.
- Le sélecteur de mois s'affiche sur Épargne, Copilote et Réglages, où il n'a pas le même sens
  (voir § 1.4).

### 1.2 Ce que tu proposes, et où je ne suis pas d'accord

Mettre l'import dans les Réglages : **oui pour l'historique, la sauvegarde et la
restauration ; non pour l'action d'importer.** L'import est la seule source de données de l'app,
pas un réglage. S'il faut aller dans Réglages → Données → Importer, on importe moins souvent et le
budget décroche de la réalité. Il faut séparer :

| Élément | Destination |
| --- | --- |
| Importer des relevés (action) | Bouton dans l'en-tête, rappel contextuel sur l'Aperçu, `I`, glisser-déposer, ⌘K |
| Historique des imports, contrôle des soldes | Réglages → Données |
| Sauvegarde, restauration, export CSV, tout effacer | Réglages → Données |

Le rappel contextuel fait le travail d'un onglet sans en prendre la place : une bannière fine en
haut de l'Aperçu quand le dernier import date de plus de 7 jours (« Relevés à jour au 5 mars ·
Importer »). La date du dernier import existe déjà (`imports[].to`).

### 1.3 Navigation proposée : 4 onglets

| Onglet | Contenu |
| --- | --- |
| **Mois** (ex-Aperçu) | Dépensable, coussin, catégories, tendance, dépenses prévues restantes |
| **Opérations** | Liste, recherche, filtres, **file « À classer »** avec le classement Gemini |
| **Épargne** | PEA, Livret A, tranches, projection |
| **Réglages** | Budget, Catégories, Règles, Données (import, sauvegarde), Compte (connexion, Gemini, appareil) |

Le **chat copilote** devient un volet ouvert depuis l'en-tête (icône ✦ à côté de la recherche),
disponible sur tous les écrans. Il garde le mois affiché comme contexte. Les « démarreurs »
peuvent dépendre de l'écran : sur Opérations, « Repère les doublons » ; sur Mois, « Pourquoi
mon coussin baisse ? ».

Le **classement Gemini** va dans Opérations : un filtre « À classer · 2 », puis un bouton
« Classer avec Gemini » en tête de cette vue filtrée. La revue reste la même. C'est là qu'on
cherche ses opérations en Divers, pas dans un onglet « Copilote ».

**Variante à 3 onglets** (Mois, Opérations, Épargne, avec Réglages derrière une icône d'en-tête) :
plus épurée, mais on va souvent dans Réglages → Budget en début de mois. Je recommande 4.

### 1.4 Le sélecteur de mois

C'est un état global, affiché dans l'en-tête de tous les écrans sauf Import. Trois problèmes :

- **Réglages → Budget** : modifier le budget en regardant mars 2026 l'applique « à partir de
  mars 2026 ». Ce lien caché entre un sélecteur d'en-tête et la portée d'une écriture est risqué :
  on revient sur un mois passé pour vérifier un chiffre, on corrige le loyer, et on réécrit
  l'historique depuis ce mois. Le texte d'aide le dit, mais en petit. **Proposition** : retirer le
  sélecteur des Réglages et mettre dans l'onglet Budget un champ explicite « S'applique à partir
  de [mois courant ▾] ».
- **Épargne** : la projection part d'aujourd'hui (`todayIso()`) ; seul le versement mensuel suit
  le mois affiché. Le sélecteur y est trompeur. Le retirer et utiliser le budget du mois courant.
- **Copilote** : utile comme contexte du chat, mais il peut aller dans le volet du chat
  (« Contexte : mars 2026 ▾ »).

Le sélecteur ne reste donc que sur Mois et Opérations, là où il a un sens.

### 1.5 En-tête

- Le titre répète le libellé de l'onglet actif **[vu]**. Sur mobile, mieux vaut que le **mois**
  soit le titre (« Mars 2026 ⌄ », un appui ouvre une liste de mois) et que les flèches
  disparaissent au profit d'un **balayage horizontal** sur le contenu.
- Icônes à garder : recherche (⌘K) et mode discret. À ajouter : copilote et import.
  Quatre icônes, c'est le maximum ; si c'est trop serré, l'import peut passer dans un menu « + ».

---

## 2. Écran Mois (ex-Aperçu)

### 2.1 Constat

Six blocs dans cet ordre **[vu]** : Dépensable + graphique + Courses/Sorties ; Coussin ;
Bourse et épargne ; Dépenses par catégorie ; Réel et prévu. Environ 4 300 px de haut sur iPhone.

- **Bloc « Dépensable »** : bon point d'entrée. Mais trois chiffres secondaires (Dépensé,
  Reste par semaine, Atterrissage), plus une légende, plus le graphique, plus deux barres : on lit
  beaucoup avant d'arriver au reste. « Atterrissage » est du jargon.
- **Coussin** : « 1 113,61 € » au-dessus d'une barre à « 0 % » avec « prévu 660,00 € » **[vu]**.
  Il faut trois lectures pour comprendre : le coussin restant est supérieur au prévu parce que
  le salaire est tombé et que les prélèvements ne sont pas encore passés. La barre mesure une
  consommation alors que le chiffre montre un reste.
- **« Bourse et épargne »** reprend l'onglet Épargne (tranches, Livret A, PEA). Doublon.
- **« Réel et prévu »** : tableau à 4 colonnes qui **déborde horizontalement** sur mobile, les
  colonnes Prévu et Écart sont coupées **[vu]**. Il liste aussi les lignes à 0 / 0 (Crédit,
  Abonnement transport, Assurance…) : du bruit.
- **Dépenses par catégorie** : barres horizontales, bon choix (meilleur qu'un camembert).
  Manque une comparaison : est-ce plus ou moins que d'habitude ?

### 2.2 Proposition

Ordre et contenu :

1. **Bannière d'état** (facultative) : « Relevés à jour au 5 mars · Importer », ou « 2
   opérations à classer ».
2. **Dépensable aujourd'hui** : le grand chiffre, une seule ligne secondaire (« 339,70 € restants
   sur 400 € · 24 jours »), le graphique de rythme, et Courses / Sorties en deux barres. Reste par
   semaine et la projection fin de mois vont dans l'infobulle ou le volet de détail.
   Renommer « Atterrissage » en « Projection fin de mois ».
3. **Compte courant** (ex-Coussin) : afficher une **cascade** plutôt qu'une barre :
   `Solde du mois 1 113 € → − 660 € encore prévus (loyer le 5, énergie…) → ≈ 453 € de marge`.
   C'est la question qu'on se pose vraiment (« combien je peux dépenser hors carte ? »). La liste
   **« Dépenses prévues restantes »** (lignes dont le réalisé est encore à 0) n'existe nulle part
   aujourd'hui et apporte beaucoup.
4. **Catégories** : garder les barres et ajouter à droite un **écart avec la moyenne des 3 mois
   précédents** (« +18 % », coloré seulement au-delà d'un seuil). Afficher les 5 premières,
   « Voir les 12 catégories » en dessous.
5. **Tendance** (nouveau, voir § 6.1).
6. **Réel et prévu** : remplacer le tableau par une liste à deux lignes par poste (nom, puis
   « réel / prévu » et l'écart en couleur), sans lignes 0 / 0 (repliées dans « 4 postes sans
   mouvement »). Plus de défilement horizontal.

À **retirer** de l'écran Mois : la carte « Bourse et épargne » (vers Épargne), « Exceptionnel,
hors budget » et « Réserve cumulée » (vers le volet de détail du compte courant).

### 2.3 Jargon

Coussin, tranches, saveback, DCA, réserve cumulée, atterrissage, flux interne : c'est ton
vocabulaire, donc ça passe pour toi, mais il faut au minimum une **infobulle (ⓘ)** sur chaque
notion, et un vocabulaire stable : l'écran dit « Coussin BoursoBank », Réglages dit « Reste sur
le compte courant », le simulateur dit « Coussin mensuel ». Choisir un terme.

---

## 3. Opérations

### 3.1 Constat

- **Un `<select>` natif sur chaque opération** **[vu]**. Effets : la liste ressemble à un
  formulaire, chaque ligne fait deux hauteurs, le sélecteur fait 24 px de haut (`h-6`, cible
  tactile trop petite), et sur iOS un `<select>` ouvre une roue qui cache la liste.
- **Le drapeau « exceptionnelle »** est à 40 % d'opacité et sans libellé : on ne le découvre
  pas. Rien n'explique ce qu'il fait avant d'appuyer dessus.
- **« Toujours pour « LE BISTROT » »** apparaît sous la ligne après un reclassement manuel :
  bonne idée, mais la ligne grandit encore et le bouton reste là tant qu'on ne clique pas.
- **Filtres sur trois lignes** sur mobile (Tous, 4 comptes, catégorie, flux internes) **[vu]** :
  environ 150 px avant la première opération.
- **Flux internes affichés par défaut** : sur la démo, 7 opérations sur 15 sont des virements
  internes **[vu]**. La moitié de la liste est du bruit pour un suivi de dépenses.
- Les en-têtes de jour sont collants, bien. Il leur manque le **total du jour**.

### 3.2 Proposition

- **Ligne d'opération en lecture seule** : icône de catégorie (pastille colorée) à gauche,
  libellé, puis « Nom de catégorie · Carte » en sous-ligne, montant à droite. Une ligne, environ
  56 px, cible tactile complète.
- **Appui sur une ligne → volet de détail** (feuille basse sur mobile) : libellé brut, date,
  compte, type, catégorie (sélecteur visuel avec icônes, champ de recherche, catégories récentes
  en tête), interrupteur « Exceptionnelle, hors budget » avec une phrase d'explication, lien
  « Voir toutes les opérations de ce marchand ».
- **Après un reclassement**, un **toast** : « Classée en Restos et sorties · [Toujours pour LE
  BISTROT] · [Annuler] ». La proposition de règle est vue une fois au bon moment, puis disparaît.
- **Balayage** (optionnel, plus tard) : vers la gauche pour marquer « exceptionnelle ».
- **Filtres** : une seule rangée qui défile horizontalement : `[Tous les comptes ▾] [Catégorie
  ▾] [À classer · 2] [Exceptionnelles]`. Flux internes **masqués par défaut**, avec un
  interrupteur dans le menu des comptes.
- **En-tête de jour** : « Mardi 3 mars · −580,50 € ».
- **Hors recherche**, afficher le total du mois en tête : « 15 opérations · −1 180 € sortis ·
  +2 500 € entrés ».

---

## 4. Épargne

### 4.1 Constat

- **Axe du graphique** : « Aujourd'hui » et « 2 ans » se chevauchent **[vu]**
  (`ProjectionChart.tsx`, premier repère). Corriger en remplaçant le premier libellé par
  « Auj. » ou en sautant le repère à 2 ans quand la place manque.
- **Tableau Échéance / Versé / Gains / Valeur** : déborde sur 390 px, les montants se touchent
  **[vu]**.
- **Le simulateur « Et si… »** modifie Courses/Sorties, PEA, Livret et une charge fixe, puis
  affiche l'effet sur le coussin. C'est une simulation de **budget**, rangée dans Épargne. En
  plus, « Appliquer » est grisé dès qu'une charge fixe est saisie, avec un texte qui renvoie
  vers Réglages : on construit un scénario qu'on ne peut pas appliquer.
- **Deux réglages persistants dans un outil d'exploration** : le curseur de rendement et
  l'horizon écrivent dans les réglages synchronisés (`setProjection`). C'est défendable (on
  retrouve son hypothèse), mais un essai à 10 % sur le téléphone change l'affichage sur
  l'ordinateur.
- **La carte Livret A et tranches** est bonne. Elle ne doit plus être en double sur l'Aperçu.

### 4.2 Proposition

- Un **chiffre de patrimoine** en tête : « Épargne totale 5 530 € (Livret 5 250 · PEA 280) »,
  avec une courbe de son **historique réel** à partir des relevés (§ 6.3). La projection vient
  en second : aujourd'hui, l'écran ouvre sur une valeur fictive à 10 ans plutôt que sur ce que
  tu as.
- Tableau des échéances réduit à 2 colonnes sur mobile (Échéance, Valeur, avec « dont +3 333 €
  de gains » en sous-ligne).
- **Déplacer « Et si… »** dans Réglages → Budget, sous forme de **mode simulation** de la cascade
  existante : les mêmes lignes, modifiables sans enregistrer, avec un bandeau « Simulation · coussin
  660 → 540 € · [Appliquer] [Annuler] ». Une seule présentation du budget au lieu de deux, et la
  charge fixe devient simplement une dépense prévue ajoutée dans le scénario, donc applicable.
- Les tranches peuvent devenir une frise horizontale (T1 → T2 → T3 avec l'état de chacune), plus
  lisible que la liste.

---

## 5. Réglages

### 5.1 Constat

- **Budget** : la cascade Salaire − … = Reste est très bien pensée. Mais chaque dépense prévue
  prend **deux lignes de champs** sur mobile (nom en pleine largeur, puis catégorie + montant +
  corbeille) **[vu]** : avec 8 dépenses, c'est un mur de 16 champs. On ne lit plus la soustraction.
- **Catégories et Règles** : même logique, tout est un champ éditable. Le libellé d'une règle se
  modifie au simple focus, puis au blur.
- **Suppressions incohérentes** : une dépense prévue demande `window.confirm`, une **règle est
  supprimée immédiatement, sans confirmation ni annulation** (`RuleRow`, `remove(rule.id)`).
  `window.confirm` apparaît 7 fois ; dans une PWA installée, cette boîte native affiche le nom de
  domaine et casse l'aspect d'app.
- **Compte** mélange connexion (clés d'accès), préférences de l'appareil, version et effacement
  des données.
- La **connexion Gemini** (état, modèles, test) est dans l'onglet Copilote. C'est un réglage.

### 5.2 Proposition

- **Le schéma liste → détail partout** : chaque dépense prévue, catégorie ou règle est une ligne
  lisible (« Loyer · Logement · 800 € »). Un appui ouvre une feuille d'édition avec les champs,
  « Enregistrer » et « Supprimer ». La cascade du budget redevient lisible d'un coup d'œil.
  Exception raisonnable : le montant reste éditable en place dans la cascade (c'est l'action la
  plus fréquente).
- **Onglets internes** : Budget · Catégories · Règles · Données · Compte.
  - *Données* : importer, historique des imports, sauvegarde, restauration, export CSV, effacer
    les classements, tout rétablir.
  - *Compte* : clés d'accès, Gemini, cet appareil (haptique, mode discret), version, déconnexion
    (aujourd'hui accessible seulement depuis ⌘K, introuvable sur téléphone).
- **Destructions** : une `AlertDialog` maison (Base UI fournit `AlertDialog`) pour l'irréversible
  (tout effacer, tout rétablir) ; **suppression immédiate avec toast « Annuler »** pour le
  réversible (une règle, une catégorie, une dépense prévue). Plus aucun `window.confirm`.
- Sur la segmentation à 5 onglets : sur 390 px ça tient si les libellés sont courts ; sinon, liste
  de sections (« Budget › », « Catégories › »…) façon Réglages iOS, qui supporte mieux l'ajout de
  sections.

---

## 6. Graphiques à ajouter

Par ordre de valeur. Charger la skill `dataviz` avant d'en coder un (palette, contrastes,
infobulles), comme l'a fait le lot 4 pour les catégories.

1. **Tendance mensuelle** (écran Mois) : barres des 6 à 12 derniers mois, dépenses hors flux
   internes et hors exceptionnelles, avec une ligne de budget. Un appui sur une barre ouvre ce
   mois. C'est le graphique qui manque le plus : aujourd'hui, comparer deux mois oblige à
   naviguer et à retenir des chiffres. `computeMonth` sait déjà tout calculer mois par mois.
2. **Écart par catégorie avec la moyenne** : pas un graphique, un indicateur « +18 % » dans la
   liste existante ; ou une mini-courbe (sparkline) de 6 mois par catégorie dans le volet de
   détail.
3. **Patrimoine réel** (Épargne) : aires empilées Livret A + PEA (montants versés) mois par mois,
   d'après les relevés.
4. **Solde du compte courant dans le mois** (dans le volet du compte courant) : courbe
   jour par jour, avec en pointillé la projection jusqu'à la fin du mois en tenant compte des
   dépenses prévues pas encore passées. Elle rend le « coussin » concret.

À **éviter** : camembert ou donut pour les catégories (les barres actuelles sont plus lisibles),
jauges circulaires, graphiques 3D.

Le graphique de rythme existant est bon. Deux détails : la ligne « Budget 400,00 € » chevauche
la courbe quand on est proche du budget ; et quand le mois est clos, montrer la courbe finale
sans le point « aujourd'hui ».

---

## 7. Modale, volet ou page : la règle à appliquer

| Situation | Composant | Exemples dans Budgette |
| --- | --- | --- |
| Consulter le détail d'un élément d'une liste, sans perdre la liste | **Feuille basse** sur mobile, volet latéral sur ordinateur | Détail d'une opération, détail d'une catégorie (`DrillSheet`), édition d'une règle |
| Saisie courte et ciblée | **Feuille basse** | Choisir une catégorie, modifier une dépense prévue |
| Confirmation d'une action irréversible | **Boîte de dialogue** (AlertDialog) | Tout effacer, tout rétablir, restaurer une sauvegarde |
| Action réversible | **Pas de modale**, toast avec « Annuler » | Supprimer une règle, reclasser, marquer exceptionnelle |
| Résultat d'une action | **Toast** | « 16 opérations importées, 3 doublons », « Sauvegarde enregistrée » |
| Outil transverse long | **Volet plein écran** | Copilote |
| Contenu qu'on veut partager par lien ou retrouver par « retour » | **Page / onglet** | Les 4 onglets, les sous-onglets Réglages |

Changements concrets :

- `DrillSheet` et les autres `Sheet` s'ouvrent **par la droite sur mobile** (`side="right"`, pleine
  largeur). Sur téléphone, une **feuille basse** avec une poignée et le geste « tirer vers le bas
  pour fermer » est le comportement attendu, et elle laisse voir le contexte au-dessus.
  Garder la droite à partir de `md`.
- **Ajouter un système de toasts** (par exemple `sonner`, compatible shadcn), relié à `haptic()`.
  Aujourd'hui, un import réussi te renvoie sur l'Aperçu sans rien dire.
- Le geste retour ferme déjà volets et palette (`useBackToClose`), à conserver pour toutes les
  nouvelles feuilles.

---

## 8. Détails transverses

- **Zoom iOS sur les champs** : Safari iOS zoome sur tout champ dont la police fait moins de
  16 px. `inputClass` et la recherche utilisent `text-sm` (14 px) ; `touch-action: manipulation`
  n'empêche pas ce zoom. Sur iPhone, chaque saisie de montant zoome la page. Correctif :
  `text-base md:text-sm` sur les champs.
- **Cibles tactiles** : boutons `h-7`/`h-8` (28–32 px), sélecteurs `h-6` (24 px), cases à cocher
  16 px. Viser 44 px sur mobile, au moins via la zone cliquable (padding ou pseudo-élément).
- **Barre de navigation** : avec 4 onglets, libellés à 11–12 px, et un indicateur d'onglet actif
  plus visible qu'un simple passage du gris au blanc (pastille derrière l'icône, par exemple).
- **Import Livret A : « Montants cohérents… sur 0 jours »** en vert **[vu]**. Un contrôle sur zéro
  jour n'a rien vérifié ; afficher la mention neutre comme pour Trade Republic quand
  `checkedDays === 0`.
- **Barres de progression à 0 %** quand le reste dépasse le prévu **[vu]** : afficher « en avance »
  plutôt qu'une barre vide.
- **États vides** : avec zéro opération, toute la navigation est grisée et seul Import est
  actif. C'est cohérent, mais un premier lancement mérite un écran d'accueil en trois étapes
  (exporter depuis Bourso, depuis Trade Republic, déposer ici) plutôt que l'écran Import nu.
- **Chargement** : prévoir des squelettes plutôt que des blocs qui apparaissent d'un coup quand
  Convex répond.
- **Couleurs** : `--loss` (rose) sert aussi à `--destructive`. Un montant dépassé et un bouton
  « Supprimer » ont donc la même couleur. Acceptable, mais à surveiller.
- **Ordinateur** : `max-w-4xl` laisse beaucoup de vide sur grand écran. L'écran Mois peut passer
  en deux colonnes (Dépensable + Tendance à gauche, Compte courant + Catégories à droite) à
  partir de `xl`.
- **Raccourcis clavier** : `I` et les flèches sont pratiques, mais invisibles. Les afficher dans
  la palette (déjà fait pour `I`) et dans une aide `?`.

---

## 9. Plan par lots

Chaque lot se livre seul, sur le modèle de `docs/plan-retours.md`.

| Lot | Contenu | Effort | Effet |
| --- | --- | --- | --- |
| **1. Corrections rapides** | Zoom iOS (16 px), débordement des tableaux, axe de la projection, « 0 jours », toasts + annulation, plus de `window.confirm`, confirmation ou annulation sur la suppression de règle | S | Élevé |
| **2. Navigation à 4 onglets** | Retirer Import et Copilote de la barre ; bouton Import dans l'en-tête + bannière « relevés à jour au… » ; Réglages → Données ; chat en volet global ; classement Gemini dans Opérations (« À classer ») ; sélecteur de mois retiré d'Épargne et Réglages, champ « à partir de » dans Budget | M | Élevé |
| **3. Opérations lisibles** | Ligne en lecture seule, feuille de détail, sélecteur visuel de catégorie, toast « Toujours pour… », filtres sur une rangée, flux internes masqués, total par jour | M | Élevé |
| **4. Écran Mois resserré** | Une seule ligne secondaire sous le chiffre, compte courant en cascade + dépenses prévues restantes, carte Épargne retirée, liste réel/prévu sans 0 / 0, top 5 catégories, infobulles de vocabulaire | M | Moyen-élevé |
| **5. Tendances** | Graphique mensuel, écart à la moyenne par catégorie, patrimoine réel | M | Élevé |
| **6. Réglages liste → détail** | Feuilles d'édition pour dépenses prévues, catégories, règles ; simulateur intégré à la cascade du budget | M-L | Moyen |
| **7. Finitions** | Feuilles basses sur mobile, cibles 44 px, barre d'onglets, squelettes, accueil au premier lancement, mise en page ordinateur | S-M | Moyen |

Si tu ne fais que deux lots, fais **1 et 2** : ce sont eux qui changent le plus la sensation
d'usage pour le moins de code.

## 10. Décisions (1er octobre 2026)

Ces décisions priment sur les propositions des sections précédentes quand elles les contredisent.

### 10.1 Deux usages, deux navigations

L'import se fait toujours depuis un ordinateur. On en tire un principe général : **l'ordinateur
sert à administrer, le téléphone à consulter et à classer.**

| | Ordinateur (barre latérale, `md` et plus) | Téléphone (barre basse) |
| --- | --- | --- |
| Mois | onglet | onglet |
| Opérations | onglet | onglet |
| Épargne | onglet | onglet |
| Import | **onglet** | Réglages → Données (historique, sauvegarde) |
| Réglages | onglet | onglet |

Une barre latérale supporte cinq entrées sans problème : la limite de 4 ou 5 vaut pour la barre
basse. Le même principe s'applique ailleurs :

- **Téléphone seulement allégé** : édition des règles (liste en lecture, édition en feuille),
  sauvegarde, restauration et export (dans Réglages → Données, pas en évidence).
- **Ordinateur seulement** : glisser-déposer et raccourcis clavier (déjà le cas).
- **Premier lancement sur téléphone**, sans aucune opération : l'écran Import actuel n'y sert à
  rien. Il faut un écran qui dit « Importez vos relevés depuis un ordinateur sur <adresse> », au
  lieu d'une zone de dépôt.
- Risque à surveiller : deux navigations différentes demandent de tester les deux tailles à
  chaque lot. Un seul tableau de définition (`NAV` avec un champ `mobile: boolean`) suffit à
  l'éviter.

### 10.2 Une seule barre : rechercher ou demander

Le chat fusionne avec la palette ⌘K. Règle retenue, volontairement simple : **si le texte saisi
ne donne aucun résultat (commande ou opération), la barre propose de le demander au copilote**,
et `Entrée` envoie la question. Une phrase ne correspond presque jamais à une opération : le cas
courant est couvert. Pour le cas où une question trouve quand même des résultats, garder une
entrée « Demander au copilote » en fin de liste ne coûte rien.

- L'envoi à Google ne part que sur `Entrée` ou un appui, jamais pendant la frappe.
- Une fois la question envoyée, la fenêtre s'agrandit en conversation (plein écran sur
  téléphone) ; `Échap` ou retour revient à la recherche.
- **Point d'entrée : bouton flottant en bas à droite**, sur toute l'app. Deux précautions :
  sur téléphone, il doit se placer **au-dessus de la barre de navigation**, et il recouvrira la
  colonne de droite des listes, celle des montants. Il faut donc une marge basse supplémentaire
  sur les listes pour que la dernière ligne reste visible, et éviter qu'il cache le montant de la
  ligne qu'on regarde (le réduire ou le masquer pendant le défilement vers le bas, comme le font
  les applications Google). Sur ordinateur, `⌘K` reste le raccourci et le bouton peut être plus
  discret.
- L'onglet Copilote disparaît ; le classement Gemini va dans Opérations (filtre « À classer »),
  la connexion Gemini dans Réglages → Compte.

### 10.3 Autres décisions

- **« Et si… »** quitte Épargne et devient le mode simulation de Réglages → Budget (§ 4.2).
- **Virements internes masqués par défaut** dans Opérations, affichables par un interrupteur.
- **« Coussin » devient « Marge »** (« Marge cumulée » à la place de « Réserve cumulée »). Fait au
  lot 1 ; les identifiants du code (`cushion`) ne changent pas.
- **Contrôle de cohérence des imports** : seul l'avertissement en cas d'écart reste affiché ; le
  calcul est conservé. Fait au lot 1.

### 10.4 Plan révisé

| Lot | Contenu |
| --- | --- |
| **1. Corrections rapides** | **Fait** : zoom iOS, tableaux sur téléphone, axe de la projection, toasts avec « Annuler », boîte de confirmation à la place de `window.confirm`, contrôle de cohérence réduit à l'avertissement, « coussin » → « marge » |
| **2. Navigation** | **Fait** : 4 onglets sur téléphone, 5 sur ordinateur (Import gardé) ; Réglages → Données (imports, sauvegarde, remise à zéro) et Compte (Gemini, déconnexion) ; sélecteur de mois retiré d'Épargne et Réglages, choix « à partir de » dans Budget ; accueil sur téléphone sans relevé |
| **2 bis. Barre unique** | **Fait** : loupe de l'en-tête et ⌘K ouvrent une seule barre ; sans résultat, `Entrée` envoie la question au copilote, qui s'ouvre dans la même fenêtre ; classement Gemini dans Opérations (filtre « À classer ») ; onglet Copilote supprimé. Pas de bouton flottant : la loupe suffit et ne cache rien |
| **Menus maison** | **Fait** : tous les `<select>` natifs remplacés par un menu avec icônes de catégorie (opérations, filtres, revue Gemini, réglages) |
| **3. Opérations lisibles** | **Fait** : ligne en lecture seule, volet de détail (feuille basse sur téléphone) pour reclasser, marquer exceptionnelle, créer une règle ou voir toutes les opérations du marchand ; toast « Toujours » après un reclassement ; filtres sur une rangée (compte, catégorie, à classer, exceptionnelles, virements internes) ; totaux par jour et du mois |
| **5. Tendances** | **Fait** : dépenses mois par mois face au budget (appui = afficher le mois), repère de moyenne des 3 mois précédents et écart net par catégorie, épargne réelle Livret A + PEA mois par mois |
| **4. Écran Aperçu resserré** | **Fait** : bandeaux « relevés à jour au… » et « N à classer » ; une seule ligne sous le chiffre du dépensable (projection affichée seulement quand elle dépasse le budget) ; marge prévisible en fin de mois avec la cascade de ce qui doit encore passer ; carte Bourse et épargne retirée (elle est dans Épargne) ; top 5 catégories ; réel et prévu en liste, postes vides repliés ; infobulles sur la marge et la marge cumulée ; deux colonnes sur ordinateur |
| **6. Réglages liste → détail** | **Fait** : dépenses prévues, catégories et règles en lignes lisibles, édition dans un volet (Enregistrer / Supprimer avec « Annuler ») ; montants toujours modifiables en place dans le budget ; « Et si… » devenu le mode Simulation du budget, nouvelle charge fixe comprise (elle devient une dépense prévue si l'on applique) ; projection PEA partagée avec l'écran Épargne |
| **7. Finitions** | **Fait** : volet unique (feuille basse qu'on tire vers le bas pour fermer sur téléphone, volet latéral sur ordinateur) ; zone tactile de 44 px sur écran tactile ; pastille derrière l'onglet actif ; silhouette de chargement ; « à venir » au lieu d'un écart dans Réel et prévu ; projection PEA sur le budget en vigueur |

## 11. Reste ouvert après les sept lots

- **Aide des raccourcis** (`?`) : non faite ; les raccourcis restent listés dans ⌘K.
- **Mini-courbe par catégorie** dans le volet de détail : non faite ; le repère de moyenne couvre
  l'essentiel.
- **Accueil du premier lancement sur ordinateur** : l'écran Import sert d'accueil ; un parcours
  en trois étapes (exporter depuis Bourso, depuis Trade Republic, déposer) reste à écrire.
- **Vérifications qui demandent le compte réel** : chat du copilote et réponse qui continue
  fenêtre fermée, classement Gemini, zoom iOS, solde du Livret A reconstitué, cascade de la marge
  en milieu de mois, geste de fermeture des volets sur un vrai téléphone.
