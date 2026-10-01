# Budgette

Budget personnel global, tous comptes confondus, à partir des relevés BoursoBank, Livret A et
Trade Republic : le compte qui paie ne change rien au budget.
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

## Règles du budget

Un seul budget, tous comptes confondus : le compte qui paie ne change aucun calcul. Le code de
référence est `src/domain/budget.ts` (calculs) et `src/domain/settings.ts` (classement).

Cette section décrit les règles en vigueur. Les questions encore ouvertes sont dans
[`docs/plan-budget.md`](docs/plan-budget.md).

Deux résultats, qui répondent à deux questions :

- la **marge** : est-ce que je tiens mon plan ce mois-ci ?
- l'**épargne réelle** : est-ce que je me suis enrichi ce mois-ci ?

### Mois d'une opération

Le mois de la date réelle (date d'achat pour une carte). Seule exception : un salaire reçu à
partir du 25 finance le mois suivant.

### Catégorie d'une opération

1. **Catégories système**, imposées par l'opération et hors dépenses : Virement interne
   (mouvement rapproché entre mes comptes), Salaire (reconnu par la catégorie BoursoBank
   « Salaire fixe » ou « Revenus du travail », ou, quand la banque l'oublie, par un virement du
   même payeur qu'un salaire reconnu d'au moins la moitié du plus petit de ses salaires), Intérêts, Investissement (PEA, ordres, Saveback),
   Épargne (Livret A).
2. Sinon, dans l'ordre : le choix manuel, puis la première règle qui correspond (marchand
   mémorisé, ou libellé qui contient un texte), puis la catégorie de repli : « Divers » pour une
   dépense, « Autres revenus » pour une rentrée d'argent (la catégorie de revenu de ce nom, à
   défaut « Divers »).
3. Une opération qu'aucun choix ni règle ne classe est « à classer » : Gemini la classe mois par
   mois, marchand par marchand, et la validation mémorise le marchand en règle.

Une catégorie créée par l'utilisateur a une **nature** : dépense (par défaut) ou revenu
(« Cadeaux reçus », « Autres revenus »…). Une opération positive dans une catégorie de dépense
est un remboursement (achat retourné, part d'un repas, sécurité sociale) et vient en déduction de
cette dépense ; dans une catégorie de revenu, c'est un **autre revenu**. Les intérêts et le
Saveback sont aussi des autres revenus.

Une opération peut en plus être rattachée à une **dépense prévue** (choix manuel, sinon règle).

### Lignes du mois

| Ligne | Réel | Cible |
| --- | --- | --- |
| Salaire | salaires reçus | salaire net |
| Dépenses prévues mensuelles | opérations rattachées | montant de chacune |
| Dépenses prévues annuelles | opérations rattachées ; réserve | 1/12 du montant annuel |
| Budget quotidien | toutes les autres dépenses, ni prévues ni exceptionnelles ; part « Courses » = catégorie Courses (l'alimentation indispensable), « Hors courses » = le reste, avant tout le plaisir (restos, bars, loisirs, culture) | courses + hors courses |
| Investissement (PEA) | achats du plan d'épargne | versement mensuel |
| Épargne Livret A | mouvement net du livret, hors tranches vers le PEA et intérêts | provision mensuelle |

Une dépense prévue mensuelle est « passée » dès qu'une opération lui est rattachée dans le mois,
quel que soit son montant. Une dépense prévue **annuelle** (assurance, taxe foncière, Noël) a une
cible par an, lissée : la marge lui réserve 1/12 chaque mois, y compris le mois où elle passe. Sa
**réserve** cumule ces parts depuis le premier mois où elle a une cible (pas avant le premier
mois suivi ni avant les relevés), moins ce qui lui a été payé ; négative, c'est une avance que
les mois suivants rattrapent. Passer une dépense de mensuelle à annuelle multiplie ses cibles
par 12 (et l'inverse les divise) : sa part mensuelle ne change pas.

Une dépense **exceptionnelle** est **lissée sur 12 mois** : elle garde sa catégorie (comptée et
signalée dans « Dépenses par catégorie »), sort du budget quotidien et des dépenses prévues, et
pèse sur la marge pour 1/12 de son montant pendant douze mois, du mois où elle passe aux onze
suivants (parts arrondies au centime, leur somme fait le montant). Elle compte au réel dans
l'épargne réelle du mois où elle passe. Les autres revenus n'entrent ni dans le budget ni dans la marge : ce sont des bonus,
comptés dans l'épargne réelle.

Les cibles sont datées : une modification vaut à partir d'un mois et ne réécrit pas les
précédents. Dans Réglages → Budget, une modification s'enregistre aussitôt, à partir du mois
choisi ; l'effet sur la marge et le PEA s'affiche sous la soustraction.

### Marge

- **Cible** : salaire − dépenses prévues mensuelles − 1/12 des annuelles − budget quotidien −
  Livret A − PEA, toutes cibles.
- **Réelle** : salaire reçu − dépenses prévues mensuelles réelles − 1/12 des annuelles − budget
  quotidien réel − 1/12 des exceptionnelles des douze derniers mois − cibles Livret A et PEA. Le salaire est le salaire réel du mois : une prime s'y ajoute, un mois plus court se
  ressent. L'épargne est comptée à sa cible : puiser dans le livret pour dépenser ne regonfle pas
  la marge, la dépense se voit dans le budget quotidien.
- **Prévisible**, tant que les relevés ne couvrent pas tout le mois : la marge réelle, plus le
  salaire attendu, moins les dépenses prévues mensuelles sans opération et le reste du budget
  quotidien. Une dépense annuelle n'est jamais « à venir » : sa part est déjà comptée.
- **Cumulée** : la marge des mois clos depuis le premier mois suivi (`startMonth`), plus celle
  du mois affiché. Avant ce mois, les mois sont du rodage.

### Épargne réelle

```
salaire reçu + autres revenus − (dépenses prévues, annuelles comprises + budget quotidien + exceptionnelles), au réel
```

- Affichée avec le **taux d'épargne** (épargne réelle / revenus), pour le mois et depuis janvier
  de la même année, avec le total et la liste des exceptionnelles depuis janvier.
- Les virements vers le Livret A et le PEA n'y figurent pas : ils déplacent de l'argent qui reste
  à moi.

### Épargne

- Livret A : solde reconstitué à rebours depuis le dernier solde connu ; un matelas d'urgence
  sanctuarisé ; des tranches vers le PEA, faites quand le PEA reçoit dans le mois un achat hors
  plan d'au moins 95 % du montant.
- PEA : compté à ses versements nets (les relevés ne donnent pas sa valeur), projeté avec le
  versement mensuel, les tranches restantes et un rendement supposé.

### Ce que les comptes déterminent encore

Où va l'argent (Livret A = épargne, PEA = investissement), quels virements sont internes, et la
lecture du salaire, que seule BoursoBank catégorise.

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
