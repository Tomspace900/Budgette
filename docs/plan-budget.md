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

## IA : le chat plutôt que des boutons

Décision : plus de nouveaux boutons ni d'écrans IA. Le classement des opérations à classer reste
un bouton, « À classer » (aussi lancé après import), et le nommage des opérations classées se
fait en arrière-plan, après chaque import et chaque classement : une réponse au format strict,
par lots, est plus fiable, moins chère et plus lisible en liste qu'une conversation. Tout le
reste passe par le chat.

## Suite : autres améliorations IA

- **Analyse du mois en cours** : une question au chat (où en est la marge, ce qui dérape, ce qui
  reste à classer ou à lisser), au plus un raccourci qui ouvre le chat sur elle.
- **Reclasser un libellé d'un coup** : depuis la fiche, reclasser toutes les opérations au même
  libellé, puisque Gemini ne crée pas de règle. Seulement si le besoin apparaît.
- **Chat mieux informé** : lui envoyer davantage de contexte, par exemple les règles et leur
  portée, les lignes du budget avec leur historique de cibles, les soldes et objectifs d'épargne,
  les lissées en cours avec leurs parts restantes, la tendance et la moyenne par catégorie sur
  12 mois, les mois précédents de la marge.
