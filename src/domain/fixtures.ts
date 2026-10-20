import type { Account } from './accounts'
/**
 * Relevés entièrement fictifs, au format exact des exports réels. Ils servent aux tests
 * et au mode démonstration du serveur de développement.
 */
const HEADER =
  '"Date Opération";"Date Valeur";Libellé;"Libellé Suggéré";Catégorie;"Catégorie Parente";Solde;Commentaire;"Numéro Compte";"Libellé Compte";Solde;Pointage'
const row = (date: string, label: string, suggested: string, category: string, parent: string, amount: string, balance: string, account = '00012345678;Perso') =>
  `${date};${date};"${label}";"${suggested}";"${category}";"${parent}";"${amount}";;${account};${balance};Non`

export const BOURSO = `﻿${[
  HEADER,
  row('2026-03-05', 'CARTE 04/03/26 BOULANGERIE PAUL CB*1234', 'Paul', 'Alimentation', 'Vie quotidienne', '-3,20', '1490.40'),
  row('2026-03-05', 'CARTE 04/03/26 BOULANGERIE PAUL CB*1234', 'Paul', 'Alimentation', 'Vie quotidienne', '-3,20', '1490.40'),
  row('2026-03-04', 'PRLV SEPA ORANGE', 'Orange', 'Téléphonie', 'Abonnements & téléphonie', '-29,99', '1496.80'),
  row('2026-03-03', 'VIR SEPA DUPONT Camille', 'Vir Sepa Dupont Camille', 'Epargne', "Dépenses d'épargne", '-300,00', '1526.79'),
  row('2026-03-02', 'VIR Virement depuis Perso', 'Vir Virement Depuis Perso', 'Mouvements internes débiteurs', 'Mouvements internes débiteurs', '-250,00', '1826.79'),
  row('2026-03-02', 'VIR INST MARTIN IMMOBILIER', 'Vir Inst Martin Immobilier', 'Virements émis', 'Virements émis', '-800,00', '1826.79'),
  row('2026-03-02', 'CARTE 28/02/26 MONOPRIX CB*1234', 'Monoprix', 'Alimentation', 'Vie quotidienne', '-23,21', '1826.79'),
  row('2026-02-27', 'VIR INST ACME SAS', 'Vir Inst Acme Sas', 'Salaire fixe', 'Revenus du travail', '2 500,00', '2900.00'),
].join('\n')}\n`

export const LIVRET = [
  HEADER,
  row('2026-03-02', 'VIR Virement depuis Perso', 'Vir Virement Depuis Perso', 'Mouvements internes créditeurs', 'Mouvements internes créditeurs', '250,00', '5250', '00087654321;"LIVRET A"'),
].join('\n')

export const TR = [
  '"datetime","date","account_type","category","type","asset_class","name","symbol","shares","price","amount","fee","tax","currency","original_amount","original_currency","fx_rate","description","transaction_id","counterparty_name","counterparty_iban","payment_reference","mcc_code"',
  '"2026-03-01T04:00:00Z","2026-03-01","DEFAULT","CASH","INTEREST_PAYMENT","","","","","","0.500000","","-0.10","EUR","","","","Interest payment","i1","","","",""',
  '"2026-03-03T09:00:00Z","2026-03-03","DEFAULT","CASH","TRANSFER_INBOUND","","M DUPONT CAMILLE","","","","300.000000","","","EUR","","","","Incoming transfer","t1","M DUPONT CAMILLE","FR7612345000010001234567801","",""',
  '"2026-03-03T10:00:00Z","2026-03-03","DEFAULT","CASH","TRANSFER_OUT","","","","","","-280.500000","","","EUR","","","","Versement PEA","t2","","","",""',
  '"2026-03-03T10:00:00Z","2026-03-03","PEA","CASH","TRANSFER_IN","","","","","","280.500000","","","EUR","","","","Versement PEA","t3","","","",""',
  '"2026-03-03T10:00:01Z","2026-03-03","PEA","TRADING","BUY","FUND","MSCI World","IE000000000","10","28.05","-280.50","","","EUR","","","","Savings plan execution IE000000000","b1","","","",""',
  '"2026-03-06T12:00:00Z","2026-03-06","DEFAULT","CASH","CARD_TRANSACTION","","SARL EXEMPLE","","","","-42.300000","","","EUR","","","","SUPER MARCHE    1234567","c1","","","","5411"',
  '"2026-03-07T20:00:00Z","2026-03-07","DEFAULT","CASH","CARD_TRANSACTION","","LE BISTROT","","","","-18.000000","","","EUR","","","","LE BISTROT","c2","","","","5812"',
].join('\n')

/** Export Caisse d'Épargne : un seul compte, numéro dans le nom du fichier. */
export const CAISSE_EPARGNE_FILE_NAME = '00011122233_01032026_31032026.csv'

export const CAISSE_EPARGNE = [
  'Date de comptabilisation;Libelle simplifie;Libelle operation;Reference;Informations complementaires;Type operation;Categorie;Sous categorie;Debit;Credit;Date operation;Date de valeur;Pointage operation',
  '09/03/2026;LA PETITE TABLE;CB PETITE TABLE FACT 070326;00000000-0000-4000-8000-000000000001;;Carte bancaire;Alimentation;Restaurant;-24,50;;07/03/2026;09/03/2026;0',
  "06/03/2026;M MARTIN LEA;VIR INST MARTIN LEA;;Remb. cine-Remb. cine-;Virement recu;A categoriser - rentree d'argent;Virement recu - a categoriser;;+12,00;06/03/2026;06/03/2026;0",
  '05/03/2026;ASSURANCE EXEMPLE;PRLV SEPA ASSURANCE EXEMPLE;REF0000000001;REF0000000001-;Prelevement;Banque et assurances;Assurances;-15,30;;05/03/2026;05/03/2026;0',
  '02/03/2026;COTISATIONS BANCAIRES;COTIS FORMULE EXEMPLE;;;Frais bancaires;Banque et assurances;Frais bancaires;-8,00;;02/03/2026;02/03/2026;0',
  '02/03/2026;REMISE COTISATIONS;REMB COTIS FORMULE EXEMPLE;;;Frais bancaires;Banque et assurances;Frais bancaires;;+8,00;02/03/2026;02/03/2026;0',
].join('\n')

/**
 * Comptes déclarés des relevés ci-dessus. Leurs identifiants reprennent la clé que chaque relevé
 * donne à son compte : les opérations lues s'utilisent telles quelles.
 */
export const FIXTURE_ACCOUNTS: Account[] = [
  { id: 'boursobank:00012345678', bank: 'boursobank', type: 'current', name: 'Perso', number: '00012345678' },
  { id: 'boursobank:00087654321', bank: 'boursobank', type: 'savings', name: 'Livret A', number: '00087654321' },
  { id: 'tr', bank: 'traderepublic', type: 'current', name: 'Trade Republic' },
  { id: 'pea', bank: 'traderepublic', type: 'investment', name: 'PEA' },
  { id: 'caisseepargne:00011122233', bank: 'caisseepargne', type: 'current', name: "Caisse d'Épargne", number: '00011122233' },
]
