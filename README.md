# Budgette

Budget personnel global, tous comptes confondus, à partir des relevés CSV (BoursoBank, Trade Republic,
Caisse d'Épargne) et de toute banque européenne reliée par Enable Banking (DSP2) : le compte qui paie
ne change rien au budget.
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

## Suivi du travail

Ce qui reste à faire vit dans les [issues GitHub](https://github.com/Tomspace900/Budgette/issues),
une par sujet, découpée en sous-issues quand elle est trop grosse pour une seule PR. Chaque issue
se traite sur sa branche, par une PR qui la ferme (`Closes #n`) et incrémente la version ; la
branche disparaît à la fusion. `docs/plan-budget.md` garde seulement les questions ouvertes
du modèle budgétaire.

## Organisation

- `src/domain` : logique pure et testée (lecture des CSV, rapprochement entre comptes, moteur
  budgétaire, règles de classement, projection). Partagée entre le navigateur et Convex.
- `src/data` : hooks de lecture ciblés sur Convex (vue mensuelle, pagination par mois, recherche,
  épargne, détail unitaire), avec bascule automatique sur le store mémoire en mode `/?demo`.
- `src/store` : réglages et métadonnées légères (`imports`, soldes, résumés mensuels, bornes par
  compte) ; `src/features/auth/ConvexSync.tsx` les synchronise au démarrage.
- `convex` : schéma, fonctions, résumés mensuels matérialisés, authentification (mot de passe +
  clés d'accès), appels Gemini.

Les fichiers CSV sont lus dans le navigateur ; seules les opérations normalisées sont envoyées.
Les flux entre comptes (`src/domain/reconcile.ts`), le mois budgétaire, le texte de recherche et
les résumés mensuels (`monthSummaries`) sont persistés à l'écriture (import, synchronisation,
annotation ou modification des réglages concernés) : les lectures restent ciblées et indexées,
tout en répercutant aussitôt un changement de noms ou de comptes sans réimport.

Les comptes se déclarent (`src/domain/accounts.ts`, Réglages → Données) : banque (adaptateur dédié
du registre `src/domain/banks/`, banque recherchée dans Enable Banking avec sélecteur de pays, ou
saisie libre), type (compte courant, épargne, placement) et nom. Pour les banques dotées d'un
parseur CSV (BoursoBank, Trade Republic, Caisse d'Épargne), un relevé s'importe depuis son compte,
un fichier à la fois, et l'import fait confiance à ce choix après trois vérifications
(`statementFor`) : le relevé vient de la banque du compte ; il porte le numéro du compte quand
celui-ci en a un, appris du premier relevé qui en donne (Trade Republic n'en donne jamais) ; un
export de plusieurs comptes se réduit à celui du compte, par son numéro ou par son type (Trade
Republic : compte espèces ou PEA), et sinon est refusé. Les comptes que le connecteur bancaire
couvre (compte courant BoursoBank et Caisse d'Épargne, et par défaut tout compte courant ou
d'épargne d'une banque DSP2 hors registre) s'alimentent directement par la banque à partir de leur
date de bascule.
Leurs formats, ce qui en est retenu et ce qui reste inexploité : [`docs/formats-exports.md`](docs/formats-exports.md).

La banque reliée par Enable Banking (DSP2, lecture seule, `convex/banks.ts`, conversion dans
`src/domain/enableBanking.ts`) : toute banque européenne proposée par Enable Banking peut être
reliée (pays `FR` par défaut, sélecteur de pays à la déclaration ; conversion générique par codes
ISO 20022 pour les banques sans adaptateur dédié). L'accès s'ouvre depuis le compte à connecter — en
un clic quand son `aspsp` a été choisi à la déclaration — et sa session est gardée avec les numéros
de ses comptes (`bankLinks`). L'accès demandé est le plus long que la banque
permet, 180 jours au plus (`consentUntil`) ; à moins de quatorze jours de sa fin, et une fois fini,
l'Aperçu et le compte le signalent avec « Renouveler » : un nouvel aller-retour chez la banque, qui
remplace la session et garde la date de bascule, les lectures et la dernière synchronisation de
chaque compte. Un aller-retour chez la banque qui revient annulé, refusé ou incomplet ne change
rien : l'autorisation commencée est oubliée et l'accès en cours reste. Le compte à connecter est
noté avec l'autorisation (`bankAuths`) et connecté par le serveur au retour, jamais plus tard ; si
ce compte n'a pas encore de numéro et que la session n'expose qu'un seul compte non-carte libre, son
numéro est rattaché automatiquement en un passage (s'il y en a plusieurs, le choix reste proposé sur
le compte). Un renouvellement dont la banque retire un compte connecté est refusé tant que l'accès
précédent vaut ; la session remplacée ou refusée est rendue à la banque.

« Supprimer le compte » le retire des réglages avec ses règles « compte », et « Annuler » le
rétablit. Trente secondes plus tard (`ledger.removeAccount`), sauf s'il a été rétabli, ses
opérations, leurs annotations, son solde et sa part des relevés importés sont effacés ; avec le
dernier compte connecté d'une banque, l'accès lui est rendu.

Un compte déclaré se rattache au compte de la banque de même numéro (la carte BoursoBank, dont
les paiements sont déjà dans le compte courant, n'est pas lue) ; si son numéro, appris d'un
relevé, n'est pas celui de la banque, celui de la banque peut le remplacer. « Connecter le compte » (qui relie aussi la banque si besoin)
fixe sa **date de bascule** au jour comptable de son dernier relevé (`switchDate`), qui vient alors
entier de la banque : un export fait en cours de journée n'en a qu'une partie. Sans relevé, tout
l'historique de la banque ; un dernier relevé plus ancien que cet historique (90 jours) est refusé
plutôt que de laisser un trou. La date partage les opérations du compte entre deux sources
(`oneSourcePerAccount`) : avant elle, les relevés ; à partir d'elle, la banque seule. Rien n'est
fusionné ni retiré, faute d'identifiant commun : un rapprochement par jour et montant serait
ambigu. L'autre source reste en base et ne compte plus. La synchronisation relit la banque chaque
matin (`convex/crons.ts`) et à la main, depuis la date de bascule, puis depuis dix jours avant la dernière opération reçue. Une lecture d'un
compte attend une heure après la précédente, et pas plus de quatre en 24 heures (limite DSP2 des
accès sans l'utilisateur) : le serveur refuse au-delà (`readLimit`), et la lecture du matin en fait
partie ; elle laisse un compte lu dans l'heure ou dont l'accès a fini. L'erreur de la dernière
lecture reste affichée sur le compte jusqu'à la suivante qui réussit.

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
**revenu par défaut** (le salaire, voir ci-dessous) reçue à partir du 25 finance le mois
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

Le budget (Réglages → Budget) est fait de **lignes** : chacune un nom, une périodicité pour une
dépense prévue, et une cible mensuelle. Les cibles forment des **budgets** qui se suivent sans
trou ni chevauchement, chacun de son premier mois jusqu'au mois d'avant le suivant (le dernier,
sans fin). L'onglet les montre en rangée, du plus ancien au plus récent, et ouvre le budget en
cours. Sous le budget affiché, son mois de départ se change (budget en cours compris ; ses voisins
s'ajustent) et il se supprime (ses mois reviennent au budget d'avant ; pas le budget en cours).
« + » en ajoute un à partir d'un mois, jusqu'au budget suivant : il reprend les montants et les
lignes d'un budget choisi (par défaut celui qu'il coupe, sinon le suivant), ou part vierge, sans
ligne ni montant. Une cible modifiée vaut pour tout le budget affiché. Avant le premier budget,
aucune cible : les cibles à zéro d'une base vierge ne sont pas un budget ; un budget vierge ajouté
après le premier en est un.

Chaque budget a ses propres **dépenses prévues, revenus prévus, enveloppes et objectifs
d'épargne** : une ligne en fait partie si le budget lui donne une cible, même nulle. Une ligne créée rejoint le
budget affiché, et lui seul ; un budget ajouté reprend les lignes de celui qu'il copie. Dans un
mois dont le budget n'a pas la ligne, ce qu'une règle ou un choix y rattache compte comme sans
ligne : une dépense va dans l'enveloppe de sa catégorie (une annuelle n'y est pas lissée), un
revenu parmi les autres revenus, l'épargne n'alimente aucun objectif. « Retirer de ce budget »
l'enlève du budget affiché seulement, et « Nouvelle … » propose de reprendre une ligne d'un autre
budget, au montant du budget le plus récent qui la porte. Quand plus aucun budget ne porte une
ligne ou une enveloppe (dernier retrait, ou budget supprimé qui était seul à l'avoir), elle est
supprimée sans message : les règles qui y rattachaient classent toujours dans leur catégorie,
sans rattachement, et les rattachements manuels sont effacés. Le nom et la périodicité d'une
ligne sont communs à tous ses budgets.

Chaque budget rattache aussi chaque **catégorie de dépense à une de ses enveloppes** ; il le
reprend avec ses lignes du budget qu'il copie. Chaque budget a une seule **enveloppe par
défaut** : une catégorie sans enveloppe dans le budget y va, et une enveloppe retirée du budget
lui confie ses catégories ; elle ne se retire pas, on en désigne une autre. L'onglet Catégories
montre et change le rattachement du budget en cours. Un budget vierge garde les enveloppes du
budget qu'il coupe, à zéro, avec leurs catégories et son enveloppe par défaut.
Une opération rejoint une ligne de deux façons seulement :

| Ligne | Combien | Une opération y va par |
| --- | --- | --- |
| Revenu prévu (Salaire…) | autant qu'on veut | une règle ou un choix manuel (« rattacher à ») ; sinon c'est un autre revenu |
| Dépense prévue (Loyer…) | autant qu'on veut, mensuelle ou annuelle | une règle ou un choix manuel |
| Objectif d'épargne | autant qu'on veut | une règle ou un choix manuel ; la règle créée pour un livret ou un placement y rattache d'office |
| Enveloppe (Essentiel, Plaisir…) | une au moins par budget | sa catégorie : chaque budget dit à quelle enveloppe participe chaque catégorie de dépense |

Une règle classe dans une catégorie et rattache, au besoin, à une ligne de même nature : une
dépense à une dépense prévue (sinon à l'enveloppe de sa catégorie), un revenu à un revenu prévu,
une opération d'épargne à un objectif. Un rattachement vers une ligne d'une autre nature ne
compte pas.

Un seul revenu prévu est le **revenu par défaut** : celui qui décide du mois d'une opération
(voir ci-dessus). Une base vierge a le revenu prévu Salaire, par défaut, et deux enveloppes :
**Essentiel** (logement, courses, transports, santé, enfants, impôts, banque et assurances) et
**Plaisir** (les autres, « Divers » compris), enveloppe par défaut. Une catégorie créée rejoint
l'enveloppe par défaut de chaque budget tant qu'on ne lui en choisit pas une autre.

Les réglages enregistrés avant les lignes sont repris sans perte : Essentiel et Plaisir
deviennent des enveloppes (cibles reprises des anciens montants), l'ancienne nature
« Salaire » devient un revenu, une catégorie ne rattache plus à aucune ligne prévue, et la règle
d'un livret ou d'un placement reçoit l'objectif de son compte.

Catégorie d'une opération, dans l'ordre :

1. le **choix manuel** ;
2. **Virement interne** pour un mouvement rapproché entre mes comptes (voir ci-dessous), hors
   côté livret ; le salaire reconnu par la banque, les intérêts,
   les ordres de bourse, les livrets et les placements passent par des règles ;
3. la **règle** qui correspond, la plus précise d'abord (voir ci-dessous) ;
4. l'**enseigne reconnue** dans le catalogue intégré (`src/domain/merchants/`) : une base d'enseignes
   françaises courantes qui classe dans les catégories standard présentes (sans forcer si la
   catégorie a été supprimée) ; les enseignes multi-catégories (Amazon, Fnac, Cdiscount, PayPal…)
   reçoivent seulement leur nom canonique et restent à classer ;
5. la catégorie de **repli** : « Divers » pour une dépense, « Autres revenus » pour une rentrée
   d'argent (la catégorie de revenu de ce nom, à défaut « Divers »).

Une opération a deux libellés : le **libellé brut** de la banque et le **libellé du relevé**,
nettoyé à l'import (« CB SNCF CONNECT 04/10 » devient « SNCF CONNECT »). Quand son enseigne est
reconnue par le catalogue intégré, son **nom canonique** s'affiche à la place du libellé du relevé
(« AMZN Mktp FR » → « Amazon », « CARREFOUR MARKET PARIS » → « Carrefour Market »). Elle peut
recevoir en plus un **libellé choisi** (prioritaire sur tout) et une **description** («
salle d'escalade »), à la main dans sa fiche, ou proposés par Gemini : au classement, ou en
arrière-plan pour les opérations classées autrement (par une règle, à la main). Le nommage de
fond part après chaque import et chaque classement par Gemini, ou à la demande depuis la palette
(⌘K ou la loupe : « Nommer les opérations ») ; il soumet les opérations classées qui ne sont pas
reconnues par le catalogue et n'ont ni libellé choisi ni description, hors virements internes, les
plus récentes d'abord, par lots de 40, avec leur catégorie et leur place dans le budget, et
enregistre directement ses propositions sans remplacer ce qui a été posé à la main entre-temps.
Chaque opération à laquelle Gemini répond est marquée regardée (`named` dans ses annotations),
qu'il change son libellé ou non, et ne lui est plus soumise ; une opération oubliée est redemandée
une fois, puis au passage suivant. Le classement redemande aussi une fois les opérations oubliées.
Le libellé choisi (sinon le nom canonique, sinon celui du relevé) s'affiche partout, suivi de la
description dans la liste des opérations ; la recherche lit le libellé du relevé, le libellé
choisi, le nom canonique, la description et le libellé brut. Les règles et l'historique du
classement lisent toujours le libellé du relevé (et l'historique ignore les opérations classées
uniquement par le catalogue).

**Règles.** Une règle (Réglages → Règles) combine des conditions, toutes à remplir : libellé
(qui **contient** un texte, cherché dans le libellé brut, le libellé affiché et la note, ou qui
**est exactement** un texte, comparé au libellé affiché ; casse et espaces ignorés), montant
exact (débit ou crédit), compte, code marchand. Il lui faut au moins un libellé, un code marchand
ou un compte : un montant seul ne désigne rien. Quand plusieurs règles correspondent,
la plus précise (le plus de conditions) l'emporte ; à égalité, la plus récente. Une règle classe
dans une catégorie et peut rattacher à une dépense prévue. Une base vierge n'en a aucune.
Chaque compte d'épargne ou de placement (déclaré, ou dont le type change) reçoit
une fois une règle « compte → Épargne » (livret) ou « compte → Investissement » (placement), en
tête des règles : une règle comme les autres, qui se modifie ou se supprime et ne revient pas. Les
règles s'affichent rangées par catégorie, puis par genre (« Libellé », « Libellé et montant »,
« Libellé exact », « Montant et compte »…). La fiche d'une opération liste les règles qui
lui correspondent, avec ce que fait chacune (classe, rattache, écartée car moins précise, sans
effet face à un choix manuel) ; on y ouvre une règle ou on en crée une, préremplie.

**Virement interne.** Un mouvement entre mes comptes est neutre. Il est reconnu :

- entre un livret et un compte courant de la même banque, au même montant le même jour ;
- quand l'IBAN de la contrepartie (Trade Republic le donne) est un de mes comptes connus ;
- quand son libellé porte un de **mes noms** (Réglages → Règles), miroir retrouvé ou non : tous
  mes comptes sont suivis, de l'argent à mon nom n'est ni une dépense ni un revenu, et le montant
  d'un virement peut différer de ce qu'il finance (un montant rond envoyé pour couvrir des
  prélèvements). Un nom correspond quand tous ses mots figurent dans le libellé, sans
  tenir compte de la casse, des accents, de l'ordre ni des civilités. Modifier mes noms
  requalifie aussitôt toutes les opérations ;
- entre deux comptes de banques différentes, quand un virement sans nom retrouve son miroir
  (même montant au centime, de signe opposé, sur un autre compte, 3 jours d'écart au plus) et que
  l'autre côté est prouvé à moi : par mon nom, l'IBAN, ou parce que c'est un livret (un livret
  n'échange qu'avec un compte de son titulaire). Le côté livret reste de l'épargne.

La catégorie « Mouvements internes » de Bourso ne compte pas : Bourso y range aussi les virements
vers un compte joint que Budgette ne suit pas (de l'argent qui sort, donc une dépense), et l'API
de la banque ne donne pas de catégorie. Ainsi la même règle vaut avant et après la bascule. Un
virement vers un livret dont le relevé n'est pas encore importé compte en dépense jusqu'à cet
import.

Ce qu'un virement interne finance (un prêt prélevé sur l'autre compte) compte au moment du
prélèvement, dans sa catégorie.

Une opération qui tombe dans le repli est « à classer ». Gemini classe ces opérations mois par
mois, une à une, parmi les dépenses, les revenus et l'épargne, avec au besoin leur ligne du
budget de même nature et, pour une dépense, sa place dans le budget : dans le mois (presque
toujours), lissée sur N mois (achat durable, paiement annuel non rattaché à une ligne annuelle)
ou exceptionnelle (vraiment rare, hors du train de vie). Il propose aussi pour chacune un
libellé : celui du relevé à peine retouché, nettoyé du bruit bancaire, mots collés séparés, mots
tronqués complétés, sans type ajouté (« CB CARREFOURMARKET 12/09 » → « Carrefour Market », «
SumUp *JOLO MM4UFTGX » → « SumUp Jolo »), et une description de deux à quatre mots, seulement
quand le nom ne suffit pas : vide pour une grande enseigne ou un nom qui dit déjà l'activité ;
toujours pour un commerce local, un sigle ou une raison sociale (« Bar à cocktails », « Tabac
presse ») et pour un organisme, une banque ou un service technique, dont elle dit l'objet («
Mensualité crédit », « Péage autoroute »), seulement si le lieu ou l'objet est formellement
identifié, jamais déduite du seul code marchand, et toujours écartée par l'application quand le
classement est incertain, enregistrés à la validation sans remplacer ceux posés à la main. Il ne
crée aucune règle : sa mémoire est l'historique, la façon dont les opérations au même libellé
ont déjà été classées (par une règle ou à la main), qu'il voit pour chaque opération, avec les
règles de l'utilisateur en exemple. La revue liste toutes les opérations, les plus récentes
d'abord, chacune avec la confiance de Gemini en trois barres (sur la seule catégorie ; sûr :
historique ou règles concordants, ou enseigne reconnue à l'activité unique ; probable : enseigne
connue mais multi-catégories, ou nom qui porte un indice confirmé par la banque ; incertain :
commerce inconnu classé sur la seule foi du code marchand ou de la banque ; aucune barre :
laissée en place) et, pour une opération incertaine, la raison du doute en quelques mots («
Classé via MCC seul »), avec pour catégories celles du sens de l'opération (un débit en dépense
ou épargne, un crédit en revenu ou épargne, en dépense seulement comme remboursement) ; changer
la catégorie garde le libellé et la description proposés, et une opération s'ouvre pour modifier
son libellé, sa description, sa ligne du budget et sa prise en compte (dans le mois, lissée sur
N mois, exceptionnelle), appliqués avec le reste ; à la validation, chacune reçoit un choix
manuel, même laissée dans sa catégorie de repli, et n'est plus « à classer ». Les règles restent
celles qu'on crée soi-même (« Toujours » dans la fiche, Réglages → Règles).

Le **copilote** (le chat) répond à partir des données des douze derniers mois et peut, à la
demande, proposer des modifications : sur des opérations (catégorie, ligne du budget, lissage,
exceptionnelle, libellé, description), créer des règles et des lignes prévues. Le serveur
vérifie chaque proposition (opération, catégorie et ligne connues, ligne de la nature de la
catégorie, lissage de 2 à 60 mois et seulement pour une dépense, lissée ou exceptionnelle mais
pas les deux) et renvoie les erreurs au modèle. Rien n'est appliqué sans la carte affichée sous
la réponse : « Appliquer », puis « Annuler » remet tout comme avant ; une carte déjà appliquée
l'indique. Une ligne prévue créée prend sa cible dans le budget du mois affiché pendant la demande. Le
copilote sait dire ce qu'il fait et ne fait pas : il renvoie vers « À classer » pour tout un
mois, et vers l'application pour les réglages, les suppressions et les imports.

Une opération positive dans une catégorie de dépense est un remboursement et vient en déduction
de cette dépense.

Une opération peut en plus être rattachée à une **dépense prévue** : choix manuel (« aucune »
compris), sinon règle.

### Lignes du mois

| Ligne | Réel | Cible |
| --- | --- | --- |
| Chaque revenu prévu | revenus qui y sont rattachés | montant mensuel |
| Dépenses prévues mensuelles | opérations rattachées | montant de chacune |
| Dépenses prévues annuelles | parts du mois de ses paiements, chacun lissé sur douze mois | 1/12 du montant annuel |
| Chaque enveloppe | les dépenses de ses catégories, ni prévues ni exceptionnelles, parts des lissées comprises | montant mensuel ; leur somme est le budget quotidien |
| Objectif d'épargne, livrets | opérations d'épargne rattachées : argent net entré (les intérêts, classés en revenu, n'y vont pas) | montant mensuel |
| Objectif d'épargne, placements | opérations d'épargne rattachées : achats nets, frais compris (le versement sur le placement est un virement interne) | montant mensuel |

Un **objectif d'épargne** (Réglages → Budget) a un nom, un type (livrets ou placements) et une
cible mensuelle datée. La règle créée pour un compte d'épargne ou de placement y rattache ses
opérations : l'objectif choisi pour le compte dans Réglages → Données → Comptes, sinon le premier
de son type. Une base vierge en a deux, « Investissement » et « Épargne », qui reprennent les
cibles d'avant les objectifs. Un déplacement d'un objectif à l'autre (Livret A → compte
courant → Trade Republic → PEA) se lit en moins sur l'un et en plus sur l'autre : le total mis de
côté ne bouge pas, la marge non plus.

Chaque poste montre ce qui est passé face à sa cible, rien d'anticipé : une dépense prévue pas
encore prélevée est à 0, une de 39,99 € pour 40 € prévus à 39,99 €. Une dépense prévue **annuelle** (assurance, abonnement annuel, taxe
foncière) a une cible par an, attendue à 1/12 chaque mois. Chaque paiement qui lui est rattaché se
lisse de lui-même sur les douze mois qui commencent au sien, comme une dépense lissée : payée en
deux fois (40 € en septembre, 80 € en mars, pour 120 € par an), elle montre 3,33 € sur 10 € de
septembre à février, puis 10 € sur 10 € à partir de mars. Un mois sans part de paiement ne compte
rien. Un lissage choisi sur l'opération passe avant.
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
- L'Aperçu montre la marge réelle **à ce jour**, sans rien anticiper, face à la marge cible
  (« Prévue au budget »).
- **Cumulée** : la marge des mois clos depuis le premier budget, plus celle du mois affiché, à
  ce jour. Les mois d'avant n'ont pas de budget et n'y entrent pas.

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

### Contrôle de cohérence

Vérifie automatiquement l'intégrité des relevés sur trois niveaux (`src/domain/coherence.ts`,
affiché dans Réglages → Données, avec une bannière dans l'Aperçu uniquement en cas d'écart réel) :

1. **Par compte** : pour chaque compte disposant d'au moins deux soldes clôturés (`balanceSnapshots`,
   extraits des exports CSV BoursoBank et des synchronisations Enable Banking), vérifie que la
   variation de solde entre deux bornes égale exactement la somme des opérations comptabilisées sur
   l'intervalle, et relève tout `balanceCheck.mismatches` signalé à l'import.
2. **Virements internes orphelins** : recense les mouvements internes sans miroir (hors paires
   internes Trade Republic), en distinguant ceux postérieurs au dernier mouvement connu d'un autre
   compte déclaré (relevé en retard) des anomalies réelles.
3. **Pont `Variation des soldes ↔ Épargne réelle`** : dès que tous les comptes courants et livrets
   actifs couvrent une période commune par des soldes clôturés, décompose exactement l'écart entre
   variation des soldes, achats nets sur placements, décalage de coupure (salaires ≥ 25, cartes
   `date ≠ bookedOn`), effet du lissage et écart résiduel.

### Ce que les comptes déterminent encore

Le classement et la marge ne dépendent que des catégories et des rattachements. Le type d'un
compte sert à créer la règle de chaque compte d'épargne ou de placement (livret → Épargne,
placement → Investissement, et l'objectif du compte) et à reconnaître les virements internes ; le
côté livret d'un virement reste de l'épargne, classé par sa règle. Un choix manuel passe avant.

## Recherche d'opérations

Un seul champ, dans Opérations et dans la palette (⌘K), sur tout l'historique ; casse et accents
ignorés, résultats du plus récent au plus ancien. Code : `src/domain/search.ts`. Chaque partie
de la requête doit correspondre :

- un **mot** se cherche dans le libellé du relevé, le libellé choisi, la description, le libellé
  brut, le compte, la catégorie et la ligne du budget ;
- un **montant**, toujours en valeur absolue : `46,89` exact, `46` en euros entiers, `>46`,
  `>=46`, `<46`, `<=46`, plage `46-100` ou `46..100` (bornes incluses) ; virgule ou point,
  espaces autour des opérateurs permis ; un montant trouvé tel quel dans le texte compte aussi ;
- `débit`, `dépense`, `crédit`, `entrée`, `revenu`, au singulier ou au pluriel : le sens de
  l'opération ; le mot trouvé dans le texte compte aussi (« crédit agricole ») ;
- une **période**, sur le mois budgétaire : `mars` (le dernier mars écoulé, par rapport au mois
  le plus récent des opérations), `mars 2026`, `2026-03`, `en 2025` ; plusieurs périodes
  s'additionnent (`mars avril`). Une année seule (`2026`) reste un montant ;
- `cat:` (ou `catégorie:`) et `compte:` suivis du début d'un mot du nom : `cat:resto` trouve la
  catégorie ou la ligne du budget, `compte:livret` le compte.

Ce qui ne se lit pas ainsi (`>abc`, `foo:bar`) est cherché comme un mot.

## Serveur MCP (`/api/mcp`)

Le déploiement Convex expose un serveur MCP (Streamable HTTP, JSON-RPC 2.0 `2025-03-26`) sur
`https://<deploiement>.convex.site/api/mcp`, authentifié par `Authorization: Bearer bdg_…`.

- Les jetons se créent et se révoquent dans **Réglages → Compte → Accès MCP** (hors mode `/?demo`),
  avec une portée `Lecture` ou `Lecture + écriture`. Seule leur empreinte SHA-256 est stockée.
- **Lecture** (`read` ou `write`) : `get_month_summary`, `list_month_summaries`, `search_transactions`,
  `get_transaction`, `get_settings`, `list_unclassified`, `get_savings_overview`.
- **Écriture** (`write` uniquement) : `annotate_transaction`, `create_rule`.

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

Chaque fusion porte un numéro de version (`package.json`). Le build publie `version.json`, hors
cache : une app ouverte qui reçoit la nouvelle version en arrière-plan y lit son numéro et
propose de redémarrer. Rien ne se recharge sans qu'on le demande.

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
| `GEMINI_API_KEY` | Clé Google AI Studio, gardée côté serveur (fournisseur `gemini` par défaut). |
| `GEMINI_CHAT_MODEL`, `GEMINI_CLASSIFY_MODEL`, `GEMINI_FALLBACK_MODEL` | Facultatives, pour changer de modèle Gemini (par défaut `gemini-4-hydrogen` pour la discussion, `gemini-3.8-flash` pour le classement et le nommage, `gemini-3.5-flash-lite` en secours quand la discussion est saturée). |
| `GEMINI_CHAT_THINKING` | Facultative : niveau de réflexion de l'assistante sur Gemini (`low`, `medium`, `high` par défaut). |
| `AI_PROVIDER` | Facultative : fournisseur IA (`gemini` par défaut, ou `openai` pour toute API compatible OpenAI : OpenAI, OpenRouter, Ollama, Mistral…). |
| `AI_API_KEY` | Clé du fournisseur IA (requise quand `AI_PROVIDER=openai`, acceptée en secours sur Gemini). |
| `AI_BASE_URL` | Facultative (`AI_PROVIDER=openai`) : URL de base de l'API compatible OpenAI (par défaut `https://api.openai.com/v1`, ex. `http://localhost:11434/v1` pour Ollama). |
| `AI_CHAT_MODEL`, `AI_CLASSIFY_MODEL`, `AI_FALLBACK_MODEL` | Facultatives : noms des modèles pour la discussion, le classement/nommage et le secours (prioritaires sur `GEMINI_*_MODEL`). |
| `ENABLE_BANKING_APP_ID` | Identifiant de l'application Enable Banking. |
| `ENABLE_BANKING_PRIVATE_KEY` | Clé privée de cette application (PEM ; les retours à la ligne peuvent s'écrire `\n`). L'application doit déclarer l'adresse de retour `SITE_URL` + `/reglages/donnees`. |

Changer de nom de domaine demande de mettre à jour `SITE_URL` et de recréer les clés d'accès
(connexion par mot de passe, puis Réglages → Compte).
