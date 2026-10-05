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
| Q5 | Mes dépenses annuelles sont-elles couvertes ? | Réserve de chaque dépense annuelle |
| Q6 | Combien m'ont coûté les exceptionnelles cette année ? | Total et liste depuis janvier ; les grosses dépenses se lissent sur N mois dans la marge |
| Q7 | Où en est mon épargne (Livret A, PEA) ? | Écran Épargne |

## Questions ouvertes

- « Hors courses » vise le plaisir (bars, restos, loisirs, culture) mais contient aussi des
  dépenses contraintes qui ne sont pas des dépenses prévues (santé, transports ponctuels). Si la
  part plaisir doit être mesurée seule, il faudra dire, catégorie par catégorie, ce qui est
  indispensable.
- Contrôle de cohérence : sur une période, l'épargne réelle doit égaler la variation de la somme
  des soldes des comptes, hors gains de marché du PEA. Un écart signalerait un relevé manquant
  ou une opération mal classée. Possible seulement avec un solde connu en début et en fin de
  période pour chaque compte.

## Décidé, pas encore codé : objectifs d'épargne

Les lignes « Épargne Livret A » et « Investissement (PEA) » deviennent des **objectifs
d'épargne**, réglés par l'utilisateur, au lieu d'être écrites pour un Livret A et un PEA.

- Un objectif regroupe un ou plusieurs comptes de type épargne ou placement (Livret A + LDDS =
  « Épargne de précaution »), avec une cible mensuelle datée, comme les dépenses prévues. Les
  cibles `dca` et `livretProvision` actuelles deviennent celles de deux objectifs créés d'après les
  comptes existants.
- Le réel d'un objectif est ce qui a été **mis de côté ou investi** : l'argent net entré sur ses
  comptes. Plus de repérage par libellé (`VIR PEA`, `Savings plan`). Un déplacement d'un objectif
  à l'autre (Livret A → Bourso → Trade Republic → PEA) se lit −X sur l'un, +X sur l'autre : le
  total mis de côté ne bouge pas, la marge non plus (l'épargne y compte à sa cible). À vérifier
  sur les vrais relevés : chaque achat du plan d'investissement est précédé d'un `TRANSFER_IN`
  vers le PEA.
- Pas de notion de virement planifié entre comptes : les tranches Livret A → PEA disparaissent
  (et avec elles leur repérage à 95 % et leurs versements dans la projection). Le matelas
  d'urgence reste, rapporté au solde des livrets de l'objectif.
- L'écran Épargne montre une carte par objectif ; la projection porte sur les objectifs de
  placement.
