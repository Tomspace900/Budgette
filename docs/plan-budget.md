# Modèle budgétaire : questions ouvertes

Le modèle décidé est en place et décrit dans le README (« Règles du budget »). Restent les points
à trancher avant d'y toucher ; une décision prise s'écrit ici, puis passe au README une fois
codée.

## Ce que l'application doit dire

| # | Question | Réponse |
| --- | --- | --- |
| Q1 | Combien je peux encore dépenser aujourd'hui ? | Budget quotidien, rythme du mois |
| Q2 | Est-ce que je finis le mois dans les clous de mon budget ? | Marge prévisible |
| Q3 | Où part mon argent, qu'est-ce qui dérape par rapport à d'habitude ? | Dépenses par catégorie et moyenne |
| Q4 | Combien j'ai réellement mis de côté ce mois-ci, et cette année ? | Épargne réelle, taux, depuis janvier |
| Q5 | Mes dépenses annuelles tiennent-elles leur budget ? | Ligne de chaque annuelle : parts du mois de ses paiements face à 1/12 de sa cible |
| Q6 | Combien m'ont coûté les exceptionnelles cette année ? | Total et liste depuis janvier ; les grosses dépenses se lissent sur N mois, comme N petites dépenses |
| Q7 | Où en est mon épargne (livrets, placements) ? | Écran Épargne, objectifs d'épargne |

## Questions ouvertes

- Revenus et dépenses prévus : un seul revenu prévu (le salaire, `EXPECTED_INCOME`) pour
  l'instant, nourri par les catégories de revenu qui y sont rattachées. À refondre avec les
  dépenses prévues en une seule liste de postes prévus (plusieurs revenus prévus : allocations,
  loyer perçu…, chacun avec sa cible et ses règles).

- Contrôle de cohérence : sur une période, l'épargne réelle doit égaler la variation de la somme
  des soldes des comptes, hors gains de marché du PEA. Un écart signalerait un relevé manquant
  ou une opération mal classée. Possible seulement avec un solde connu en début et en fin de
  période pour chaque compte.
