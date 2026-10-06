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

## Classement par Gemini : reste à faire

- Les règles proposées par Gemini portent sur le libellé (contient ou est exactement) et, au
  besoin, le montant ; pas encore sur le compte ni le code marchand.

## Revue du mois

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
  avec la revue du mois.
- **Chat mieux informé** : lui envoyer davantage de contexte, par exemple les règles et leur
  portée, les lignes du budget avec leur historique de cibles, les soldes et objectifs d'épargne,
  les lissées en cours avec leurs parts restantes, la tendance et la moyenne par catégorie sur
  12 mois, les mois précédents de la marge.
