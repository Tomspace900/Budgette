# Modèle budgétaire : questions ouvertes

Le modèle décidé est en place et décrit dans le README (« Règles du budget »). Restent les points
à trancher avant d'y toucher ; une décision prise s'écrit ici, puis passe au README une fois
codée.

## Ce que l'application doit dire

| # | Question | Réponse |
| --- | --- | --- |
| Q1 | Combien je peux encore dépenser aujourd'hui ? | Budget quotidien, rythme du mois |
| Q2 | Est-ce que je finis le mois dans les clous de mon budget ? | Marge à ce jour face à la marge prévue |
| Q3 | Où part mon argent, qu'est-ce qui dérape par rapport à d'habitude ? | Dépenses par catégorie et moyenne |
| Q4 | Combien j'ai réellement mis de côté ce mois-ci, et cette année ? | Épargne réelle, taux, depuis janvier |
| Q5 | Mes dépenses annuelles tiennent-elles leur budget ? | Ligne de chaque annuelle : parts du mois de ses paiements face à 1/12 de sa cible |
| Q6 | Combien m'ont coûté les exceptionnelles cette année ? | Total et liste depuis janvier ; les grosses dépenses se lissent sur N mois, comme N petites dépenses |
| Q7 | Où en est mon épargne (livrets, placements) ? | Écran Épargne, objectifs d'épargne |

## Questions ouvertes

- Contrôle de cohérence : sur une période, l'épargne réelle doit égaler la variation de la somme
  des soldes des comptes, hors gains de marché du PEA. Un écart signalerait un relevé manquant
  ou une opération mal classée. Possible seulement avec un solde connu en début et en fin de
  période pour chaque compte.

## Classement par Gemini : décisions à coder

Constat : la main et Gemini ne classent pas de la même façon. À la main, on classe une opération,
et « Toujours » crée une règle « libellé contient ». Gemini ne voit que les opérations en repli,
juge un marchand par mois pour toutes ses opérations, et la validation écrit un choix manuel sur
chacune plus une règle « marchand exact ». Conséquences : ses classements validés restent figés
(modifier la règle ne touche plus le passé), il n'apprend que de ses propres règles marchand
(ni les règles « libellé contient » ni les choix manuels ne lui sont montrés), et un marchand
fourre-tout (Amazon, PayPal, SumUp, virement à un particulier) reçoit une seule catégorie.

Il n'existe pas de champ « marchand » : c'est le libellé affiché (`label`), le libellé nettoyé à
l'import ; `rawLabel` garde le libellé brut de la banque.

### Étape 1 : une seule condition « Libellé »

- Les règles « marchand exact » et « libellé contient » deviennent une seule condition
  **Libellé**, en deux modes : **contient** (libellé brut, libellé affiché et note, comme
  aujourd'hui) ou **est exactement** (libellé affiché, casse et espaces ignorés).
- Les règles marchand existantes s'affichent et se modifient en « Libellé est exactement » :
  le champ `merchant` reste lu, aucune règle n'est réécrite ni perdue.
- Le genre « Marchand mémorisé » disparaît du rangement des règles.

### Étape 2 : Gemini classe opération par opération et propose des règles

- **Un avis par opération** à classer : sa catégorie et, s'il y en a une de même nature, sa
  ligne du budget (dépense prévue, revenu prévu, objectif d'épargne).
- **Des règles proposées à côté**, au même format que celles créées à la main (libellé contient
  ou est exactement, au besoin compte ou code marchand), quand plusieurs opérations relèvent
  clairement de la même logique (« libellé contient SNCF → Transports »). Aucune pour un marchand
  fourre-tout : ses opérations gardent un avis chacune.
- **Vérification par le code** : une règle proposée est évaluée sur tout l'historique et montrée
  avec sa portée (« s'applique aussi à 14 autres opérations ») ; elle est écartée si elle
  changerait le classement d'opérations déjà rangées ailleurs par une règle ou à la main.
- **Revue** : toutes les opérations sont listées, sans « × 3 ». Celles d'une règle proposée sont
  regroupées sous elle, avec une case « créer la règle » cochée par défaut ; les autres suivent,
  une par ligne, chacune avec son sélecteur.
- **Validation** :
  - règle acceptée : la règle est créée, ses opérations la suivent sans choix manuel (la modifier
    plus tard les reclasse, passé compris) ;
  - opération changée à l'intérieur d'un groupe : choix manuel, une exception assumée ;
  - opération sans règle : choix manuel, comme un classement à la main.
- **Même geste à la main** : « Toujours » dans la fiche crée le même type de règle.
- **Gemini apprend de l'utilisateur** : toutes les règles et les derniers choix manuels lui sont
  donnés en exemples, plus seulement les règles marchand.
- Gemini ne voit toujours que les opérations « à classer » (en repli).

### Étape 3 : revue du mois

Ce qui ne dépend pas du libellé mais du montant, des habitudes et de l'état du budget, dans une
passe séparée, sur un mois déjà classé :

- **Candidats choisis par le code** : montant au-delà d'un seuil face à l'enveloppe ou à la
  médiane de la catégorie, dépense récurrente sans ligne prévue, catégorie très au-dessus de sa
  moyenne.
- **Gemini juge et explique** : lisser sur N mois (« ordinateur → 36 mois »), exceptionnelle
  (« caution d'appartement »), créer une ligne prévue (« Spotify revient chaque mois »), ou
  rien.
- Chaque proposition s'accepte ou se refuse ; un refus est mémorisé et ne revient pas.
- Contexte repris de celui du copilote (`src/domain/ai/context.ts`).
- À trancher : lancée d'elle-même après l'import et le classement, ou par un bouton.

## Suite : autres améliorations IA

- **Libellés des opérations** : libellé personnalisable par opération (et pour toutes celles
  d'une règle), et libellé lisible proposé par Gemini pour les libellés bancaires obscurs
  (« PAYPAL *STEAMGAMES » → « Steam »). Le libellé brut reste consultable et les règles
  continuent de le lire.
- **Analyse du mois en cours** : un bouton sur l'Aperçu qui ouvre le chat sur une analyse du
  mois (où en est la marge, ce qui dérape, ce qui reste à classer ou à lisser). Peut se confondre
  avec la revue du mois de l'étape 3.
- **Chat mieux informé** : lui envoyer davantage de contexte, par exemple les règles et leur
  portée, les lignes du budget avec leur historique de cibles, les soldes et objectifs d'épargne,
  les lissées en cours avec leurs parts restantes, la tendance et la moyenne par catégorie sur
  12 mois, les mois précédents de la marge.
