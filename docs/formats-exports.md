# Formats des exports bancaires

Référence des trois exports CSV lus par Budgette (`src/domain/parsers/`) : ce que chaque fichier
contient, ce que l'application en retient, et ce qu'elle laisse de côté pour l'instant. À relire
avant d'exploiter une nouvelle colonne ou d'ajouter une banque.

> **Méthode et limites.** Formats déduits de vrais exports (en-tête et premières lignes). Les
> listes de valeurs (types d'opération, catégories…) sont celles observées, **non exhaustives**.
> Tous les exemples sont fictifs. Pour une liste fiable, extraire les valeurs distinctes d'un
> fichier complet dans `exports/` (jamais versionné).

Champs du modèle commun (`Transaction`, `src/domain/types.ts`) : `bookedOn` date comptable,
`date` date réelle (d'achat pour une carte), `amount` en centimes signés, `kind`, `label` (nom
lisible), `rawLabel` (libellé brut), `note`, `bankCategory` / `bankParentCategory` / `bankType`
(indices pour le classement Gemini), `accountNumber`, `counterpartyIban` / `counterpartyName`,
`mcc`, `fee`, `tax`.

---

## 1. BoursoBank — `bourso.ts`

Un export couvre tous les comptes du client. Chacun est décrit par son numéro (`Numéro Compte`) :
identifiant provisoire `boursobank:<numéro>`, nom proposé tiré de `Libellé Compte`, type proposé
« épargne » quand ce libellé contient « livret », « LDD » ou « LEP », sinon « compte courant ».
L'import le retrouve parmi les comptes connus par son numéro, sinon demande à quel compte il
correspond ou son nom et son type (voir `src/domain/accounts.ts`) : les opérations des premiers
imports restent dans `bourso` et `livretA`.

### Fichier

| Propriété | Valeur |
| --- | --- |
| Nom | `export_operations_JJ_MM_AAAA_HH_MM_SS-<horodatage>.csv` (date de l'export) |
| Séparateur | `;` |
| Encodage | UTF-8 avec BOM |
| Quoting | Sélectif : guillemets dès qu'un champ contient espace, apostrophe, accent ou séparateur de milliers |
| Ordre | Antéchronologique selon `Date Opération` |
| Granularité | Une ligne par opération, **plusieurs comptes** dans un même fichier (le compte est sur chaque ligne) |

Reconnu à l'en-tête `Date Opération;` ; les 12 colonnes sont vérifiées une à une et lues par
**position**, car deux colonnes s'appellent `Solde`.

### Colonnes

| # | Colonne | Contenu | Budgette |
| --- | --- | --- | --- |
| 0 | `Date Opération` | `AAAA-MM-JJ`, date comptable | `bookedOn` |
| 1 | `Date Valeur` | `AAAA-MM-JJ`, peut précéder la date d'opération | sert à choisir les lignes dont le solde est fiable |
| 2 | `Libellé` | libellé brut | `rawLabel`, `kind`, date d'achat, nom |
| 3 | `Libellé Suggéré` | libellé nettoyé par Bourso (« Title Case ») | `label`, sauf s'il recopie le brut ou masque le marchand (`Pluxee*…`) |
| 4 | `Catégorie` | catégorie fine | `bankCategory` ; salaire si `Salaire fixe` |
| 5 | `Catégorie Parente` | catégorie de niveau supérieur | `bankParentCategory` ; salaire si `Revenus du travail` ; interne si `Mouvements internes créditeurs/débiteurs` |
| 6 | `Solde` (1ʳᵉ) | **montant de l'opération**, signé, format français (`"2 500,00"`, `-29,99`) | `amount` |
| 7 | `Commentaire` | saisi par l'utilisateur, vide en pratique | non lu |
| 8 | `Numéro Compte` | 11 chiffres avec zéros initiaux, à lire en texte | `accountNumber`, identifiant |
| 9 | `Libellé Compte` | nom donné au compte (`Perso`, `LIVRET A`) | nom et type deviné du compte |
| 10 | `Solde` (2ᵉ) | **solde du compte en fin de journée**, point décimal, sans milliers (`1490.40`) | dernier solde connu ; contrôle de lecture |
| 11 | `Pointage` | `Non` | non lu |

Les deux `Solde` n'ont **pas la même convention décimale** : `parseFrenchAmount` pour la
colonne 6, `parseDecimalAmount` pour la colonne 10. Le séparateur de milliers peut être une
espace insécable : `parseFrenchAmount` retire tous les blancs.

### Solde et contrôle

La colonne 10 vaut la même chose pour toutes les lignes d'un jour : c'est le solde du soir, pas
un solde progressif. Il n'est fiable que sur les lignes où date de valeur = date d'opération.
Budgette s'en sert pour :

- le **dernier solde connu** de chaque compte (première ligne fiable du fichier) ;
- le **contrôle de lecture** (`balanceCheck`) : d'un jour au suivant, le solde doit avancer de la
  somme des montants ; un écart est signalé dans l'historique des imports.

### Libellés (colonne 2)

| Motif | `kind` | Remarque |
| --- | --- | --- |
| `CARTE JJ/MM/AA <MARCHAND> CB*<4 chiffres>` | `card` | la date du libellé est la date d'achat → `date` et mois budgétaire |
| `AVOIR JJ/MM/AA <MARCHAND> CB*…` | `card` | remboursement carte |
| `RETRAIT DAB JJ/MM/AA <lieu> CB*…` | `withdrawal` | |
| `TDF EMIS VIA CB JJ/MM/AA <nom> CB*…` | `transfer` | paiement entre particuliers par la carte (Lydia…) |
| `PRLV SEPA <émetteur>` | `directDebit` | libellé souvent tronqué par la banque |
| `VIR SEPA <nom>`, `VIR INST <nom>`, `VIR <texte libre>` | `transfer` | |

### Catégories observées (`Catégorie` → `Catégorie Parente`)

- `Salaire fixe` → `Revenus du travail`
- `Epargne financière (retraite, prévoyance, PEA, assurance-vie…)` → `Dépenses d'épargne`
- `Virements émis` → `Virements émis`
- `Mouvements internes créditeurs` / `…débiteurs` → idem
- `Alimentation`, `Mobilier, électroménager, décoration…` → `Vie quotidienne`
- `Téléphonie (fixe et mobile)` → `Abonnements & téléphonie`
- `Transports longue distance (avions, trains…)` → `Voyages & Transports`
- `Retraits cash` → `Retraits cash`
- `Non catégorisé` → `Non catégorisé`

Libellés d'affichage, pas des identifiants : Bourso peut les renommer, et sa catégorisation se
trompe parfois. Seuls `Salaire fixe`, `Revenus du travail` et les deux `Mouvements internes`
pilotent un calcul.

### Identifiant

Pas de clé unique dans l'export. `b:<compte>:<date comptable>:<montant>:<libellé brut>:<rang>`,
le rang distinguant deux opérations identiques du même jour (deux cafés au même prix). Un
réimport retrouve les mêmes identifiants.

### Exemple (fictif)

```csv
"Date Opération";"Date Valeur";Libellé;"Libellé Suggéré";Catégorie;"Catégorie Parente";Solde;Commentaire;"Numéro Compte";"Libellé Compte";Solde;Pointage
2026-03-03;2026-03-03;"VIR SEPA DUPONT Camille";"Vir Sepa Dupont Camille";"Epargne financière (retraite, prévoyance, PEA, assurance-vie…)";"Dépenses d'épargne";-300,00;;00012345678;Perso;1526.79;Non
2026-02-27;2026-02-27;"VIR INST ACME SAS";"Vir Inst Acme Sas";"Salaire fixe";"Revenus du travail";"2 500,00";;00012345678;Perso;2900.00;Non
```

### Non exploité

`Commentaire` et `Pointage`. Le solde du soir permettrait un solde jour par jour (aujourd'hui seul
le dernier sert, et le Livret A est reconstitué à rebours).

---

## 2. Caisse d'Épargne — `caisseEpargne.ts`

Un export ne couvre **qu'un compte**, décrit par le numéro du nom de fichier
(`caisseepargne:<numéro>`, ou `ce` sans numéro), de type proposé « compte courant », confirmé
à l'import.

### Fichier

| Propriété | Valeur |
| --- | --- |
| Nom | `<numéro de compte>_<JJMMAAAA début>_<JJMMAAAA fin>.csv` : compte et période **ne sont que dans le nom** |
| Séparateur | `;` |
| Décimales | `,`, sans séparateur de milliers (`-1005,13`) |
| Encodage | non vérifié ; en-têtes en ASCII, sans accents. `decodeCsv` retombe sur Windows-1252 si besoin |
| Quoting | aucun guillemet observé |
| Ordre | antéchronologique selon `Date de comptabilisation`, ordre intra-journée non garanti |

Reconnu à l'en-tête `Date de comptabilisation;`. Colonnes lues **par nom** : une colonne
déplacée ou ajoutée ne casse rien, une colonne requise absente est signalée.

### Colonnes

| # | Colonne | Contenu | Budgette |
| --- | --- | --- | --- |
| 1 | `Date de comptabilisation` | `JJ/MM/AAAA`, inscription en compte | `bookedOn` |
| 2 | `Libelle simplifie` | nom du tiers ou de l'organisme ; parfois le libellé complet (`CB EASYJET … FACT …`) | `label`, nettoyé (`CB `, `VIR SEPA `, ` FACT JJMMAA` retirés) |
| 3 | `Libelle operation` | libellé technique | `rawLabel` ; `kind` si le type manque ; `label` si le simplifié est vide |
| 4 | `Reference` | référence de prélèvement ou de virement, UUID pour une carte ; souvent vide, ni unique ni stable de format | sert seulement à écarter la note qui la recopie |
| 5 | `Informations complementaires` | motif libre, **tiret final systématique** ; segments séparés par `-`, parfois dupliqués (`Remb. pret-Remb. pret-`) | `note`, sans le tiret final ni la répétition ; écartée si égale à la référence |
| 6 | `Type operation` | nature de l'opération | `bankType` ; `kind` |
| 7 | `Categorie` | catégorie | `bankParentCategory` (vide si « A categoriser… ») |
| 8 | `Sous categorie` | sous-catégorie | `bankCategory` (vide si « … a categoriser ») |
| 9 | `Debit` | montant **négatif**, vide si crédit | `amount` |
| 10 | `Credit` | montant avec **`+` explicite**, vide si débit | `amount` |
| 11 | `Date operation` | `JJ/MM/AAAA`, date réelle (d'achat pour une carte) | `date`, mois budgétaire |
| 12 | `Date de valeur` | `JJ/MM/AAAA` | non lu |
| 13 | `Pointage operation` | `0` | non lu |

Exactement une des colonnes Débit / Crédit doit être remplie ; sinon la ligne est refusée.

### Dates

Pour une carte, `Date operation` (achat) précède la comptabilisation : débit différé, comme chez
Bourso. Pour virements et prélèvements, les trois dates sont souvent identiques.

### Type d'opération → `kind`

| `Type operation` | `kind` |
| --- | --- |
| `Carte bancaire` | `card` (`withdrawal` si le libellé commence par `RETRAIT`) |
| contient « retrait » | `withdrawal` |
| `Prelevement` | `directDebit` |
| `Virement recu`, `Virement emis`… (contient « virement ») | `transfer` |
| contient « interet » | `interest` |
| `Frais bancaires`, autre | `other` |
| vide ou inconnu | préfixe du libellé : `CB ` carte, `PRLV ` prélèvement, `VIR ` virement |

Seuls `Frais bancaires`, `Prelevement`, `Virement recu` et `Carte bancaire` ont été observés ; les
autres règles sont des replis.

### Catégories observées (`Type` → `Categorie` / `Sous categorie`)

| Type | Catégorie / sous-catégorie | Exemple |
| --- | --- | --- |
| `Frais bancaires` | `Banque et assurances` / `Frais bancaires` | cotisation de carte et sa remise |
| `Prelevement` | `Banque et assurances` / `Banque et assurance - autre` | |
| `Virement recu` | `A categoriser - rentree d'argent` / `Virement recu - a categoriser` | virement reçu non catégorisé |
| `Carte bancaire` | `Alimentation` / `Restaurant` | |

Aucun accent dans ces libellés. Aucune catégorie de salaire n'a été observée : `isSalary` reste
faux, un salaire versé ici serait reconnu par son payeur s'il l'est déjà ailleurs
(`withSalaries`).

### Numéro de compte et rapprochement

Le numéro est tiré du nom du fichier (`accountNumber`) ; un fichier renommé, sans numéro, propose
le compte Caisse d'Épargne connu s'il n'y en a qu'un de ce type, à confirmer à l'import. Le numéro sert aussi au rapprochement : un virement reçu chez Trade Republic dont l'IBAN contient ce
numéro est interne. Les virements entre BoursoBank et la Caisse d'Épargne n'ont pas d'IBAN de
contrepartie : un virement dont le libellé porte un de **mes noms** (Réglages → Règles) est
interne, et il est apparié à son miroir (même montant au centime, signe opposé, 3 jours près)
quand il le trouve ; l'appariement fait aussi passer en interne l'autre côté s'il ne porte pas
mon nom.
Bourso range parfois l'envoi en « Mouvements internes débiteurs » plutôt qu'à mon nom : il est
alors apparié lui aussi. La forme exacte du nom dans un virement reçu de
Bourso n'a pas encore été observée.

### Identifiant

Pas de clé unique. `ce:<date comptable>:<montant>:<libellé opération>:<rang>`, sans le numéro de
compte pour ne pas dépendre du nom du fichier.

### Exemple (fictif)

```csv
Date de comptabilisation;Libelle simplifie;Libelle operation;Reference;Informations complementaires;Type operation;Categorie;Sous categorie;Debit;Credit;Date operation;Date de valeur;Pointage operation
02/03/2026;COTISATIONS BANCAIRES;COTIS FORMULE EXEMPLE;;;Frais bancaires;Banque et assurances;Frais bancaires;-8,00;;02/03/2026;02/03/2026;0
02/03/2026;REMISE COTISATIONS;REMB COTIS FORMULE EXEMPLE;;;Frais bancaires;Banque et assurances;Frais bancaires;;+8,00;02/03/2026;02/03/2026;0
09/03/2026;LA PETITE TABLE;CB PETITE TABLE FACT 070326;00000000-0000-4000-8000-000000000001;;Carte bancaire;Alimentation;Restaurant;-24,50;;07/03/2026;09/03/2026;0
06/03/2026;M MARTIN LEA;VIR INST MARTIN LEA;;Remb. cine-Remb. cine-;Virement recu;A categoriser - rentree d'argent;Virement recu - a categoriser;;+12,00;06/03/2026;06/03/2026;0
```

### Non exploité

- **Aucun solde** dans l'export : pas de dernier solde connu ni de contrôle de lecture pour ce
  compte. Le solde se lit ailleurs (relevé PDF, application).
- La **période** du nom de fichier : l'historique des imports affiche les dates de la première et
  de la dernière opération, pas la période demandée.
- `Reference` : pourrait rattacher les prélèvements d'un même mandat ; non stockée (champ à ajouter
  en `v.optional` dans le schéma).
- `Date de valeur`, `Pointage operation`.

---

## 3. Trade Republic — `tradeRepublic.ts`

Comptes produits, aux identifiants fixes (un client n'a qu'un compte espèces et au plus un PEA,
l'export ne donne aucun numéro) : `pea` (`account_type` = `PEA`, placement) et `tr` (le reste,
compte espèces).

### Fichier

| Propriété | Valeur |
| --- | --- |
| Nom | `Transaction export.csv` |
| Séparateur | `,`, point décimal, pas de séparateur de milliers |
| Quoting | **tous** les champs entre guillemets, vides compris (`""`) |
| En-tête | 23 colonnes en `snake_case` |
| Ordre | chronologique croissant ; intra-journée non trié par `datetime` |
| Granularité | une ligne par mouvement ; espèces, ordres de bourse et intérêts mêlés, pour plusieurs enveloppes |

Reconnu à l'en-tête `datetime,date,account_type,` ; colonnes lues par nom.

### Colonnes

| # | Colonne | Contenu | Budgette |
| --- | --- | --- | --- |
| 1 | `datetime` | ISO 8601 UTC, 3 ou 6 décimales | non lu |
| 2 | `date` | `AAAA-MM-JJ` | `bookedOn` et `date` |
| 3 | `account_type` | `PEA`, `DEFAULT` | compte `pea` / `tr` |
| 4 | `category` | `CASH`, `TRADING` | `bankCategory` ; `TRADING` → `trade` |
| 5 | `type` | type précis (ci-dessous) | `bankType`, `kind`, flux |
| 6 | `asset_class` | `STOCK`, `FUND`, vide pour les espèces | non lu |
| 7 | `name` | instrument (ordre), descripteur du terminal (carte), émetteur (virement) | `label` ou `rawLabel` |
| 8 | `symbol` | ISIN | non lu |
| 9 | `shares` | quantité, jusqu'à 10 décimales | non lu |
| 10 | `price` | prix unitaire | non lu |
| 11 | `amount` | montant signé ; 6 décimales (espèces) ou 2 (ordres) | `amount` |
| 12 | `fee` | frais | `fee` |
| 13 | `tax` | taxe, négative (`-0.01` sur intérêts et certains achats) | `tax` |
| 14 | `currency` | `EUR` | non lu (tout est supposé en euros) |
| 15–17 | `original_amount`, `original_currency`, `fx_rate` | opérations en devise ; vides observés | non lus |
| 18 | `description` | texte généré (ci-dessous) | `note` ; enseigne d'une carte |
| 19 | `transaction_id` | UUID | identifiant `tr:<uuid>` : un réimport retrouve l'opération |
| 20 | `counterparty_name` | contrepartie d'un virement | `counterpartyName` (comparé à mes noms) |
| 21 | `counterparty_iban` | IBAN de la contrepartie | `counterpartyIban` (virement interne si c'est un de mes comptes) |
| 22 | `payment_reference` | référence de paiement | non lu |
| 23 | `mcc_code` | code marchand, cartes seulement (`5411` alimentation, `5812` restauration) | `mcc`, utilisable dans les règles |

`amount` est-il brut ou net de `tax` ? Non vérifié ; Budgette ne compte que `amount`.

### Types observés

| `category` | `type` | `kind` / effet |
| --- | --- | --- |
| `CASH` | `CARD_TRANSACTION` | `card` |
| `CASH` | `TRANSFER_INBOUND`, `TRANSFER_INSTANT_INBOUND`… | `transfer` ; interne si l'IBAN est un de mes comptes |
| `CASH` | `TRANSFER_IN`, `TRANSFER_OUT` | `transfer`, **toujours interne** (espèces ↔ PEA) |
| `CASH` | `INTEREST_PAYMENT` | `interest` |
| `CASH` | `BENEFITS_SAVEBACK` | `other`, classé Intérêts (prime Saveback) ; l'achat correspondant suit le même jour |
| `CASH` | `PEA_MARKETING` | `other` (1 € à l'ouverture du PEA) |
| `TRADING` | `BUY` | `trade` |

### `description`

| Contexte | Motif |
| --- | --- |
| Plan d'épargne | `Savings plan execution <ISIN> <nom complet>, quantity: <n>` — repéré par `startsWith('Savings plan')` pour la ligne PEA du budget |
| Virement entrant | `Incoming transfer from <nom>` |
| Carte | l'enseigne avec un suffixe numérique (`U EXPRESS 9235287`), ou seulement `TR Card Transaction` selon les exports |
| Intérêts | `Interest payment Booking` |
| Saveback | `Your Saveback payment` |
| Activation PEA | `PEA activation` |

Libellé d'une carte : la description sans son suffixe de 6 chiffres ou plus ; quand elle ne vaut
que `TR Card Transaction`, le `name` (descripteur du terminal, avec espaces de remplissage et
suffixe numérique) nettoyé de la même façon. Le `name` seul ne suffit pas toujours : il porte
parfois la raison sociale plutôt que l'enseigne.

### Exemple (fictif)

```csv
"datetime","date","account_type","category","type","asset_class","name","symbol","shares","price","amount","fee","tax","currency","original_amount","original_currency","fx_rate","description","transaction_id","counterparty_name","counterparty_iban","payment_reference","mcc_code"
"2026-03-06T12:00:00Z","2026-03-06","DEFAULT","CASH","CARD_TRANSACTION","","SARL EXEMPLE","","","","-42.300000","","","EUR","","","","SUPER MARCHE    1234567","c1","","","","5411"
"2026-03-03T10:00:01Z","2026-03-03","PEA","TRADING","BUY","FUND","MSCI World","IE000000000","10","28.05","-280.50","","","EUR","","","","Savings plan execution IE000000000","b1","","","",""
```

### Non exploité

- `symbol`, `shares`, `price` : de quoi tenir les lignes du PEA (quantités par ISIN). Avec un cours,
  ils donneraient la valeur du PEA, aujourd'hui comptée à ses versements nets.
- Opérations en devise (`original_*`, `fx_rate`), `payment_reference`, `datetime` (heure exacte).

---

## Ajouter une banque

1. `src/domain/parsers/<banque>.ts` : `is<Banque>Csv` (reconnaissance à l'en-tête) et le parseur ;
   le brancher dans `parsers/index.ts`.
2. Un identifiant d'opération stable au réimport : la clé de la banque si elle en a une, sinon
   date + montant + libellé brut + rang.
3. `AccountId` et `ParsedFile['bank']` (`types.ts`), les mêmes valeurs dans `convex/schema.ts`
   (`account`, `bank`) : ajout de littéraux seulement, rétrocompatible.
4. `ACCOUNTS` (`accounts.ts`) avec une couleur `--<banque>` dans `index.css` ; `BANK_NAME` dans
   `ImportView.tsx`.
5. Le rapprochement (`reconcile.ts`) si la banque échange des virements avec les autres comptes.
6. Un relevé fictif dans `fixtures.ts`, les tests dans `parsers.test.ts`, le mode démo
   (`src/demo.ts`).
7. Une section dans ce document.
