# Modèle budgétaire : décisions et plan

Décisions prises avant de modifier les calculs. Le README décrit les règles en vigueur ; ce
document décrit celles qui sont décidées et pas encore codées. Chaque lot livré met à jour le
README et retire de ce document ce qui est fait ; le document disparaît avec le dernier lot.

## Ce que l'application doit dire

| # | Question | Réponse aujourd'hui |
| --- | --- | --- |
| Q1 | Combien je peux encore dépenser aujourd'hui ? | Budget quotidien, rythme du mois |
| Q2 | Est-ce que je finis le mois dans les clous de mon budget ? | Marge prévisible |
| Q3 | Où part mon argent, qu'est-ce qui dérape par rapport à d'habitude ? | Dépenses par catégorie et moyenne |
| Q4 | Combien j'ai réellement mis de côté ce mois-ci, et cette année ? | **Rien** |
| Q5 | Mes dépenses annuelles sont-elles couvertes ? | **Rien** |
| Q6 | Combien m'ont coûté les exceptionnelles, et d'où vient l'argent ? | **Elles disparaissent** |
| Q7 | Où en est mon épargne (Livret A, PEA) ? | Écran Épargne |

## Nature de chaque opération

La nature d'une opération décide de sa place dans les deux résultats ci-dessous.

| Nature | Exemples | Marge (pilotage) | Épargne réelle |
| --- | --- | --- | --- |
| Salaire | paie | sa **cible** mensuelle | au réel |
| Autre revenu | cadeau reçu, vente, impôts rendus, intérêts, Saveback | non : un bonus | au réel |
| Dépense prévue mensuelle | loyer, abonnements | au réel | au réel |
| Dépense prévue annuelle | assurance, taxe foncière, Noël | **1/12** de sa cible chaque mois | au réel, le mois où elle passe |
| Dépense courante (budget quotidien) | courses, restos, cadeaux offerts | au réel | au réel |
| Exceptionnelle | emménagement, gros achat | non | au réel |
| Épargne, investissement | virement vers le Livret A, plan PEA | à sa cible | non : l'argent reste à moi |
| Interne | virement entre mes comptes | non | non |

- Les catégories créées par l'utilisateur ont une nature : **dépense** (par défaut) ou **revenu**.
  Une opération positive dans une catégorie de dépense est un remboursement et vient en
  déduction de cette dépense ; dans une catégorie de revenu, c'est un autre revenu.
- Les cadeaux font deux catégories : « Cadeaux reçus » (revenu), « Cadeaux offerts » (dépense).
- Intérêts et Saveback, aujourd'hui exclus de tout calcul, deviennent des autres revenus.

## Deux résultats

### Marge : est-ce que je tiens mon plan ? (Q2)

```
cible de salaire − dépenses prévues mensuelles − 1/12 de chaque dépense prévue annuelle
  − budget quotidien − cibles d'épargne (Livret A, PEA)
```

- Le salaire compte pour sa **cible mensuelle**, fixée au salaire annuel moyen divisé par 12
  (primes et 13e mois compris). Un mois de prime ne gonfle pas la marge, un mois sans paie ne la
  vide pas : l'écart va dans l'épargne réelle. Le « salaire attendu » de la marge prévisible
  disparaît.
- Les autres revenus et les exceptionnelles n'y entrent pas : le budget mesure le comportement du
  mois, pas les bonus ni les accidents.
- Prévisible tant que le mois n'est pas couvert : on retire encore les dépenses prévues
  mensuelles sans opération et le reste du budget quotidien.
- Cumulée : comme aujourd'hui, mois clos depuis le premier mois suivi plus le mois affiché.

### Épargne réelle : est-ce que je me suis enrichi ? (Q4, Q6)

```
tous les revenus (salaire réel, autres revenus) − toutes les dépenses au réel
  (prévues mensuelles et annuelles, budget quotidien, exceptionnelles)
```

- Affichée avec le **taux d'épargne** (épargne réelle / revenus) et le cumul de l'année.
- Les virements vers le Livret A et le PEA n'y figurent pas : ils déplacent de l'argent qui
  reste à moi.
- Contrôle : sur une période, l'épargne réelle égale la variation de la somme des soldes des
  comptes, hors gains de marché du PEA. Un écart signale un relevé manquant ou une opération
  mal classée.

### Exemple

Mars : paie de 2 600 € pour une cible de 2 500 €, cadeau reçu de 200 €, loyer de 800 €,
assurance annuelle de 360 € payée ce mois-ci, budget quotidien de 650 € sur 700 €, épargne
prévue de 550 €, canapé de 1 200 € marqué exceptionnel.

- Marge = 2 500 − 800 − 30 − 650 − 550 = **+470 €** pour une cible de +420 € : le plan est tenu.
- Épargne réelle = 2 800 − 800 − 360 − 650 − 1 200 = **−210 €**, soit −7,5 % : le patrimoine
  baisse ce mois-ci, à cause du canapé.

## Dépenses prévues annuelles (Q5)

- Une dépense prévue a une périodicité : **mensuelle** (comme aujourd'hui) ou **annuelle**, avec
  alors une cible exprimée par an.
- Chaque mois, la marge lui réserve 1/12 de sa cible, que l'opération passe ou non ce mois-là.
- Une **réserve** par dépense annuelle : 1/12 cumulés depuis sa création, moins ce qui a été
  payé. Négative, elle affiche l'avance à rattraper (« 270 € d'avance, rattrapés d'ici
  décembre ») ; la marge ne la fait pas payer d'un coup.
- Le rattachement reste celui des dépenses prévues : règle ou choix manuel, sur n'importe quel
  compte.

## Exceptionnelles (Q6)

- Hors marge, comme aujourd'hui : elles ne faussent pas le budget prévu.
- Dans l'épargne réelle du mois où elles passent.
- Total de l'année affiché à côté de la marge cumulée, avec la liste.

## Budget quotidien

Les deux parts séparent l'indispensable du plaisir :

- **Courses** : la catégorie Courses, l'alimentation indispensable.
- **Hors courses** : tout le reste, en particulier ce qui est pris par plaisir (restos, bars,
  glaces, sorties).

## Affichage dans l'Aperçu

1. Budget quotidien : inchangé (Q1).
2. Marge : prévisible, cumulée, et la part réservée aux dépenses annuelles (Q2).
3. Nouvelle carte « Épargne réelle » : le mois, le taux, le cumul de l'année, avec le détail des
   autres revenus et des exceptionnelles (Q4, Q6).
4. Dépenses par catégorie : inchangé ; les catégories de revenu n'y figurent pas (Q3).
5. Réel et prévu : les dépenses annuelles avec leur réserve (Q5).

## Données

Changements rétrocompatibles, champs nouveaux en `v.optional` :

- `Category.nature?: 'expense' | 'income'`, absente = dépense.
- `PlannedExpense.period?: 'monthly' | 'yearly'`, absente = mensuelle ; pour une dépense
  annuelle, `targets.planned[id]` est le montant par an.
- La cible `targets.salary` garde son sens de salaire mensuel ; seul son usage dans la marge
  change.

## Lots

1. **Revenus et épargne réelle** : nature des catégories, intérêts et Saveback en autres
   revenus, salaire à sa cible dans la marge, carte « Épargne réelle ». Copilote et classement
   Gemini mis au courant des catégories de revenu.
2. **Dépenses annuelles** : périodicité, 1/12 dans la marge, réserve affichée.
3. **Exceptionnelles visibles** : total et liste de l'année.

Chaque lot : tests du moteur, README à jour, vérification en démo, fusion dans `main`.

## Questions ouvertes

- Une enveloppe annuelle pour les exceptionnelles (« je m'autorise 3 000 € par an ») : à voir
  après le lot 3, une fois les montants visibles.
- « Hors courses » mêle le plaisir (restos, bars) et des dépenses contraintes qui ne sont pas
  des dépenses prévues (santé, transports ponctuels). Si la part plaisir doit être mesurée
  seule, il faudra dire, catégorie par catégorie, ce qui est indispensable.
