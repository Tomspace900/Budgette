# Budgette

Budget personnel global, tous comptes confondus, à partir des relevés BoursoBank, Trade Republic
et Caisse d'Épargne : le compte qui paie ne change rien au budget.
Front React + Vite, données et authentification sur Convex, hébergement sur Vercel.

## Développement

```bash
pnpm install
pnpm exec convex dev   # pousse les fonctions sur le déploiement de dev, à laisser tourner
pnpm dev               # http://localhost:5173
pnpm test
```

Le projet utilise `pnpm` ; `npm install` ne fonctionne pas sur ce dépôt.

Pour parcourir l'interface sans se connecter, ouvrir `http://localhost:5173/?demo` : l'app
tourne alors sur des relevés fictifs gardés en mémoire, sans rien écrire sur Convex. Ce mode
n'existe que sur le serveur de développement.

## Organisation

- `src/domain` : logique pure et testée (lecture des CSV, rapprochement entre comptes, moteur
  budgétaire, règles de classement, projection). Partagée entre le navigateur et Convex.
- `src/store` : miroir en mémoire des données Convex ; `src/features/auth/ConvexSync.tsx` l'alimente.
- `convex` : schéma, fonctions, authentification (mot de passe + clés d'accès), appels Gemini.

Les fichiers CSV sont lus dans le navigateur ; seules les opérations normalisées sont envoyées.
Les flux entre comptes (`src/domain/reconcile.ts`) se recalculent à chaque lecture : une règle de
rapprochement modifiée s'applique à tout l'historique sans réimport.

Les comptes sont des réglages (`src/domain/accounts.ts`, Réglages → Données) : un relevé décrit
les siens (banque, numéro, type deviné). L'import retrouve les comptes connus par leur numéro ;
pour un compte qu'il ne retrouve pas à coup sûr, il demande s'il s'agit d'un compte existant ou
d'un compte nouveau, avec son nom et son type (compte courant, épargne, placement), qui se
modifient ensuite dans les réglages.
Les comptes des premiers imports gardent leurs identifiants (`bourso`, `livretA`, `tr`, `pea`,
`ce`).
Leurs formats, ce qui en est retenu et ce qui reste inexploité : [`docs/formats-exports.md`](docs/formats-exports.md).

## Règles du budget

Un seul budget, tous comptes confondus : le compte qui paie ne change aucun calcul. Le code de
référence est `src/domain/budget.ts` (calculs) et `src/domain/settings.ts` (classement).

Cette section décrit les règles en vigueur. Les questions encore ouvertes sont dans
[`docs/plan-budget.md`](docs/plan-budget.md).

Deux résultats, qui répondent à deux questions :

- la **marge** : est-ce que je tiens mon plan ce mois-ci ?
- l'**épargne réelle** : est-ce que je me suis enrichi ce mois-ci ?

### Mois d'une opération

Le mois de la date réelle (date d'achat pour une carte). Seule exception : une opération du
**revenu de référence** (le salaire, voir ci-dessous) reçue à partir du 25 finance le mois
suivant, qu'elle y soit classée par une règle ou à la main : un classement modifié déplace
aussitôt l'opération de mois. Tout autre revenu, prévu ou non, reste au mois de sa date.

### Catégorie d'une opération

Toutes les catégories sont dans Réglages → Catégories et se choisissent partout. Chacune a une
**nature**, qui seule décide de sa place dans le budget :

| Nature | Catégories standard | Dans le budget |
| --- | --- | --- |
| Dépense | Courses, Restos et sorties… Divers | budget quotidien ou dépense prévue (lissée ou non), ou exceptionnelle |
| Revenu | Salaire, Aides et allocations, Cadeaux reçus, Intérêts, Autres revenus | alimente la marge ; le salaire est en plus le revenu prévu |
| Épargne | Épargne, Investissement | ni dépense ni revenu |
| Virement interne | Virement interne | neutre |

Une base vierge (`DEFAULT_SETTINGS` dans `src/domain/settings.ts`) ne reçoit que des catégories
standard, à renommer ou supprimer : quatorze de dépense (logement, courses, restos, transports,
santé, abonnements et télécoms, shopping, loisirs, voyages, enfants, impôts, banque et
assurances, cadeaux, divers), cinq de revenu (salaire, aides et allocations, cadeaux reçus,
intérêts, autres revenus), deux d'épargne (épargne, investissement) et Virement interne, plus deux
objectifs d'épargne vides. Aucun compte, aucun montant, aucune dépense prévue, aucune règle : tout
cela se crée dans l'application.

Une catégorie créée est une dépense, un revenu ou de l'épargne. Seules les catégories que le code
désigne, les replis « Divers » et « Autres revenus » et « Virement interne », ne se suppriment pas
et gardent leur nature ; toutes les autres, Salaire compris, se suppriment et changent de nature
comme celles qu'on crée.

Le budget (Réglages → Budget) est fait de **postes**, chacun avec une cible mensuelle datée, et
chacun alimenté d'une seule façon :

| Poste | Combien | Alimenté par |
| --- | --- | --- |
| Revenu prévu (Salaire…) | autant qu'on veut | les catégories de revenu qui y sont rattachées (facultatif : sinon un autre revenu) |
| Dépense prévue (Loyer…) | autant qu'on veut, mensuelle ou annuelle | les règles et les choix manuels seulement, jamais une catégorie |
| Enveloppe (Essentiel, Plaisir…) | une au moins | ses catégories : chaque catégorie de dépense est dans exactement une enveloppe |
| Objectif d'épargne | autant qu'on veut | ses comptes (Réglages → Données → Comptes) |

Un seul revenu prévu est le **revenu de référence** : celui qui décide du mois d'une opération
(voir ci-dessus). Une base vierge a le revenu prévu Salaire, de référence, nourri par la catégorie
Salaire, et deux enveloppes : **Essentiel** (logement, courses, transports, santé, enfants,
impôts, banque et assurances) et **Plaisir** (les autres, « Divers » compris). Une catégorie créée
rejoint l'enveloppe de « Divers » tant qu'on ne lui en choisit pas une autre. Supprimer une
enveloppe confie ses catégories à la première restante ; supprimer un revenu prévu laisse ses
catégories en autres revenus.

Les réglages enregistrés avant les postes sont repris sans perte : Essentiel et Plaisir deviennent
des enveloppes (cibles reprises des anciens montants), chaque catégorie de dépense reçoit son
enveloppe explicitement (celle choisie, sinon celle d'avant), l'ancienne nature « Salaire »
devient un revenu rattaché au salaire, et une catégorie ne rattache plus à une dépense prévue.

Catégorie d'une opération, dans l'ordre :

1. le **choix manuel** ;
2. **Virement interne** pour un mouvement rapproché entre mes comptes (voir ci-dessous), seule
   catégorie que l'application donne d'elle-même ; le salaire reconnu par la banque, les intérêts,
   les ordres de bourse, les livrets et les placements passent par des règles ;
3. la **règle** qui correspond, la plus précise d'abord (voir ci-dessous) ;
4. la catégorie de **repli** : « Divers » pour une dépense, « Autres revenus » pour une rentrée
   d'argent (la catégorie de revenu de ce nom, à défaut « Divers »).

**Règles.** Une règle (Réglages → Règles) combine des conditions, toutes à remplir : libellé qui
contient un texte, marchand exact (mémorisé à la validation d'un classement), montant exact
(débit ou crédit), compte, code marchand. Il lui faut au moins un libellé, un marchand, un code
marchand ou un compte : un montant seul ne désigne rien. Quand plusieurs règles correspondent,
la plus précise (le plus de conditions) l'emporte ; à égalité, la plus récente. Une règle classe
dans une catégorie et peut rattacher à une dépense prévue. Une base vierge n'en a aucune.
Chaque compte d'épargne ou de placement (découvert à l'import, ou dont le type change) reçoit
une fois une règle « compte → Épargne » (livret) ou « compte → Investissement » (placement), en
tête des règles : une règle comme les autres, qui se modifie ou se supprime et ne revient pas. Les
règles s'affichent rangées par catégorie, puis par genre (« Libellé », « Libellé et montant »,
« Montant et compte », « Marchand mémorisé »…). La fiche d'une opération liste les règles qui
lui correspondent, avec ce que fait chacune (classe, rattache, écartée car moins précise, sans
effet face à un choix manuel) ; on y ouvre une règle ou on en crée une, préremplie.

**Virement interne.** Un mouvement entre mes comptes est neutre. Il est reconnu :

- entre un livret et un compte courant de la même banque, au même montant le même jour (ou par
  la catégorie « Mouvements internes » de Bourso) ;
- quand l'IBAN de la contrepartie (Trade Republic le donne) est un de mes comptes connus ;
- quand son libellé porte un de **mes noms** (Réglages → Règles), miroir retrouvé ou non : tous
  mes comptes sont suivis, de l'argent à mon nom n'est ni une dépense ni un revenu, et le montant
  d'un virement peut différer de ce qu'il finance (un montant rond envoyé pour couvrir des
  prélèvements). Un nom correspond quand tous ses mots figurent dans le libellé, sans
  tenir compte de la casse, des accents, de l'ordre ni des civilités. Modifier mes noms
  requalifie aussitôt toutes les opérations ;
- entre deux comptes de banques différentes, quand un virement sans nom retrouve son miroir
  (même montant au centime, de signe opposé, sur un autre compte, 3 jours d'écart au plus) et que
  l'autre côté est prouvé à moi : par mon nom, l'IBAN, la catégorie « Mouvements internes » de
  Bourso, ou parce que c'est un livret (un livret n'échange qu'avec un compte de son titulaire).
  Le côté livret reste de l'épargne.

Ce qu'un virement interne finance (un prêt prélevé sur l'autre compte) compte au moment du
prélèvement, dans sa catégorie.

Une opération qui tombe dans le repli est « à classer » : Gemini la classe mois par mois,
marchand par marchand, parmi les dépenses, les revenus et l'épargne, et la validation mémorise le marchand
en règle. Une opération positive dans une catégorie de dépense est un remboursement et vient en
déduction de cette dépense.

Une opération peut en plus être rattachée à une **dépense prévue** : choix manuel (« aucune »
compris), sinon règle.

### Lignes du mois

| Ligne | Réel | Cible |
| --- | --- | --- |
| Chaque revenu prévu | opérations de ses catégories | montant mensuel |
| Dépenses prévues mensuelles | opérations rattachées | montant de chacune |
| Dépenses prévues annuelles | parts du mois de ses paiements, chacun lissé sur douze mois | 1/12 du montant annuel |
| Chaque enveloppe | les dépenses de ses catégories, ni prévues ni exceptionnelles, parts des lissées comprises | montant mensuel ; leur somme est le budget quotidien |
| Objectif d'épargne, livrets | argent net entré sur ses livrets, hors revenus (intérêts classés en revenu) | montant mensuel |
| Objectif d'épargne, placements | achats nets sur ses placements, frais compris | montant mensuel |

Un **objectif d'épargne** (Réglages → Budget) a un nom, un type (livrets ou placements) et une
cible mensuelle datée. Chaque compte d'épargne ou de placement en rejoint un : celui choisi dans
Réglages → Données → Comptes, sinon le premier de son type ; sans objectif de son type, il ne
compte dans aucun. Une base vierge en a deux, « Investissement » et « Épargne », qui reprennent
les cibles d'avant les objectifs. Un déplacement d'un objectif à l'autre (Livret A → compte
courant → Trade Republic → PEA) se lit en moins sur l'un et en plus sur l'autre : le total mis de
côté ne bouge pas, la marge non plus.

Une dépense prévue mensuelle est « passée » dès qu'une opération lui est rattachée dans le mois,
quel que soit son montant. Une dépense prévue **annuelle** (assurance, abonnement annuel, taxe
foncière) a une cible par an, attendue à 1/12 chaque mois. Chaque paiement qui lui est rattaché se
lisse de lui-même sur les douze mois qui commencent au sien, comme une dépense lissée : payée en
deux fois (40 € en septembre, 80 € en mars, pour 120 € par an), elle montre 3,33 € sur 10 € de
septembre à février, puis 10 € sur 10 € à partir de mars. Un mois sans part de paiement ne compte
rien, et une annuelle n'est jamais « à venir ». Un lissage choisi sur l'opération passe avant.
Passer une dépense de mensuelle à annuelle multiplie ses cibles par 12 (et l'inverse les divise) :
sa part mensuelle ne change pas.

Dans la fiche d'une dépense, « Place dans le budget » la range (le filtre « Hors budget » des
opérations montre les lissées et les exceptionnelles) :

- **Dans le budget du mois** (par défaut) : budget quotidien ou dépense prévue.
- **Lissée sur N mois** (2 à 60, 12 proposé) : elle compte comme N petites dépenses de 1/N de
  son montant, une par mois du mois où elle passe aux N − 1 suivants (la première à sa date, les
  suivantes le 1er ; parts arrondies au centime, leur somme fait le montant). Chaque part est une
  dépense comme une autre : dans sa catégorie, son poste (budget quotidien ou dépense prévue,
  dont elle « passe » la ligne), la marge, la tendance et l'épargne réelle. Dans les listes du budget, elle s'affiche à sa part, marquée « 3/12 ».
- **Exceptionnelle**, pour le vraiment rare (acompte de logement…) : hors budget et hors marge.
  Elle garde sa catégorie (comptée dans « Dépenses par catégorie », signalée « hors mois ») et
  compte au réel dans l'épargne réelle du mois où elle passe.

Les cibles sont datées : une modification vaut à partir d'un mois et ne réécrit pas les
précédents. Dans Réglages → Budget, une modification s'enregistre aussitôt, à partir du mois
choisi ; l'effet sur la marge et les placements s'affiche sous la soustraction.

### Marge

- **Cible** : revenus prévus − dépenses prévues mensuelles − 1/12 des annuelles − enveloppes −
  objectifs d'épargne, toutes cibles.
- **Réelle** : tous les revenus reçus (salaire et autres revenus) − dépenses prévues réelles
  (annuelles : parts du mois de leurs paiements) − budget quotidien réel (parts des lissées
  comprises) − cibles des objectifs d'épargne. Le salaire est le salaire réel du mois : une prime
  s'y ajoute, un mois plus court se ressent ; un cadeau reçu, une vente ou des intérêts gonflent
  la marge du mois. L'épargne est comptée à sa cible : puiser dans un livret pour dépenser ne
  regonfle pas la marge, la dépense se voit dans le budget quotidien.
- **Prévisible**, tant que les relevés ne couvrent pas tout le mois : la marge réelle, plus
  chaque revenu prévu attendu (rien reçu ce mois-ci : sa cible), moins le **reste attendu** de
  chaque dépense prévue mensuelle et de chaque enveloppe (sa cible moins ce qui est déjà passé,
  s'il est positif ; une enveloppe dépassée ne mange pas le reste des autres). Une dépense
  annuelle n'est jamais « à venir ».
- **Cumulée** : la marge des mois clos depuis le premier mois suivi (`startMonth`), plus celle
  du mois affiché. Avant ce mois, les mois sont du rodage.

### Aperçu

- **Dépensable aujourd'hui** : le reste du budget quotidien, réparti sur les jours dont la
  dépense n'est pas encore connue, aujourd'hui compris. Ils commencent au lendemain du dernier
  relevé quand celui-ci date d'avant aujourd'hui ; le rythme projeté en fin de mois s'arrête
  aussi à ce relevé.
- **Dépenses mois par mois** : comptées comme dans la marge (budget quotidien et dépenses
  prévues au réel, lissées et paiements des annuelles pour leur part, hors exceptionnelles),
  face au budget de dépenses : un mois au-dessus de la ligne a entamé la marge.

### Épargne réelle

```
revenus prévus reçus + autres revenus − (dépenses prévues + enveloppes + exceptionnelles), au réel
```

Une lissée, comme le paiement d'une annuelle, y compte pour sa part du mois, comme partout : sur sa période, l'épargne réelle ne
suit donc plus exactement la variation des soldes.

- Affichée avec le **taux d'épargne** (épargne réelle / revenus), pour le mois et depuis janvier
  de la même année, avec le total et la liste des exceptionnelles depuis janvier.
- Les virements vers les livrets et les placements n'y figurent pas : ils déplacent de l'argent
  qui reste à moi.

### Épargne

- Livrets : solde de chacun reconstitué à rebours depuis son dernier solde connu, total et par
  objectif ; un matelas d'urgence sanctuarisé, signalé quand le solde passe dessous.
- Placements : comptés à leurs achats nets (les relevés ne donnent pas leur valeur), plus ce qui
  était investi avant le premier relevé, projetés avec les cibles des objectifs de placement et
  un rendement supposé.

### Ce que les comptes déterminent encore

Le classement et la marge ne dépendent que de la nature de la catégorie ; seules les lignes des
objectifs d'épargne suivent leurs comptes. Ailleurs, le type sert à créer la règle de chaque
compte d'épargne ou de placement (livret → Épargne, placement → Investissement) et à reconnaître
les virements internes ; un choix manuel passe avant.

## Données personnelles

Rien de personnel n'est versionné. Sont ignorés par git :

- `exports/` : les relevés bancaires ;
- `private/` : les tests qui tournent sur mes vrais relevés ;
- `.env*`, `.vercel` : adresses et jetons des déploiements.

Le code ne contient que des réglages génériques, sans montant. Les miens vivent dans Convex
et se modifient dans l'application.

## Mise en production

Un `git push` sur `main` suffit : Vercel lance `convex deploy --cmd 'pnpm build'`, qui pousse
d'abord les fonctions Convex en production, puis construit le front relié à ce déploiement.

Réglage unique côté Vercel, dans Settings → Environment Variables, pour l'environnement
**Production** uniquement :

| Variable | Valeur |
| --- | --- |
| `CONVEX_DEPLOY_KEY` | Clé « Production » créée dans le tableau de bord Convex (Settings → Deploy keys). |

Sans cette clé en Preview, les déploiements de prévisualisation échouent : c'est voulu, ils
ne doivent pas écrire en production. Pour vérifier une branche, `pnpm dev` puis
`http://localhost:5173/?demo`.

### Variables du déploiement Convex

À définir avec `pnpm exec convex env set NOM valeur` (ajouter `--prod` pour la production) :

| Variable | Rôle |
| --- | --- |
| `SITE_URL` | Adresse du front. Les clés d'accès et la route de l'assistante y sont liées. |
| `JWT_PRIVATE_KEY`, `JWKS` | Clés de session de Convex Auth. |
| `GEMINI_API_KEY` | Clé Google AI Studio, gardée côté serveur. |
| `GEMINI_CHAT_MODEL`, `GEMINI_CLASSIFY_MODEL`, `GEMINI_FALLBACK_MODEL` | Facultatives, pour changer de modèle (le classement prend par défaut celui de la discussion ; le modèle de secours sert quand la discussion est saturée). |
| `GEMINI_CHAT_THINKING` | Facultative : niveau de réflexion de l'assistante (`minimal`, `low`, `medium`, `high` par défaut). |

Changer de nom de domaine demande de mettre à jour `SITE_URL` et de recréer les clés d'accès
(connexion par mot de passe, puis Réglages → Compte).
