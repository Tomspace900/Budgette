# Modèle budgétaire : ce qui reste à faire

Décisions prises et pas encore codées. Le README décrit les règles en vigueur (« Règles du
budget ») ; chaque lot livré le met à jour et retire d'ici ce qui est fait. Ce document disparaît
avec le dernier lot.

## Ce que l'application doit dire

| # | Question | Réponse |
| --- | --- | --- |
| Q1 | Combien je peux encore dépenser aujourd'hui ? | Budget quotidien, rythme du mois |
| Q2 | Est-ce que je finis le mois dans les clous de mon budget ? | Marge prévisible |
| Q3 | Où part mon argent, qu'est-ce qui dérape par rapport à d'habitude ? | Dépenses par catégorie et moyenne |
| Q4 | Combien j'ai réellement mis de côté ce mois-ci, et cette année ? | Épargne réelle, taux, depuis janvier |
| Q5 | Mes dépenses annuelles sont-elles couvertes ? | **Lot 2** |
| Q6 | Combien m'ont coûté les exceptionnelles cette année ? | Dans l'épargne réelle du mois ; **total de l'année : lot 3** |
| Q7 | Où en est mon épargne (Livret A, PEA) ? | Écran Épargne |

Décisions déjà appliquées (voir le README) : salaire réel du mois dans la marge, autres revenus
et exceptionnelles hors budget mais dans l'épargne réelle, intérêts et Saveback en autres
revenus, catégories de nature revenu.

## Lot 2 : dépenses prévues annuelles (Q5)

- Une dépense prévue a une périodicité : **mensuelle** (comme aujourd'hui) ou **annuelle**, avec
  alors une cible exprimée par an (assurance, taxe foncière, Noël).
- Chaque mois, la marge lui réserve **1/12** de sa cible, que l'opération passe ou non ce mois-là.
  L'épargne réelle la compte au réel, le mois où elle passe.
- Une **réserve** par dépense annuelle : 1/12 cumulés depuis sa création, moins ce qui a été
  payé. Négative, elle affiche l'avance à rattraper (« 270 € d'avance, rattrapés d'ici
  décembre ») ; la marge ne la fait pas payer d'un coup.
- Le rattachement reste celui des dépenses prévues : règle ou choix manuel, sur n'importe quel
  compte. Une dépense annuelle n'est jamais « à venir » dans la marge prévisible : son 1/12 est
  déjà compté.
- Affichage : dans « Réel et prévu », la dépense annuelle avec sa réserve ; dans la marge, la
  part réservée aux dépenses annuelles.
- Données : `PlannedExpense.period?: 'monthly' | 'yearly'`, absente = mensuelle ; pour une
  dépense annuelle, `targets.planned[id]` est le montant par an. Le réglage du budget affiche
  1/12 dans la soustraction du mois.

## Lot 3 : exceptionnelles de l'année (Q6)

- Total des exceptionnelles depuis janvier, avec la liste, dans la carte « Épargne réelle ».
- Hors marge, comme aujourd'hui.

## Questions ouvertes

- Une enveloppe annuelle pour les exceptionnelles (« je m'autorise 3 000 € par an ») : à voir
  après le lot 3, une fois les montants visibles.
- « Hors courses » vise le plaisir (bars, restos, loisirs, culture) mais contient aussi des
  dépenses contraintes qui ne sont pas des dépenses prévues (santé, transports ponctuels). Si la
  part plaisir doit être mesurée seule, il faudra dire, catégorie par catégorie, ce qui est
  indispensable.
- Contrôle de cohérence : sur une période, l'épargne réelle doit égaler la variation de la somme
  des soldes des comptes, hors gains de marché du PEA. Un écart signalerait un relevé manquant
  ou une opération mal classée. Possible seulement avec un solde connu en début et en fin de
  période pour chaque compte.
