# BusPro 9.x data format: field map (gate, 2026-12-02)

Decoded from the sample firm "Muster GmbH" shipped in BusPro's free installer (unpacked as data, never executed).
Parser: `gate/buspro_parse.py` (stdlib only, `python3 -I gate/buspro_parse.py <company_dir> <out_dir>`). Outputs in `samples/`.

## Common file layout (`*.DAT`)
- 16-byte header: 8 zero bytes, **uint16 LE record length at offset 8**, 4 bytes unknown (checksum?), 2 zero bytes.
- Then fixed-length records. Text is Latin-1, zero-padded. Integers little-endian. Floats are IEEE float64 (seen in `-CURRNCY.DAT`).
- Record byte 0 = 0 for live records. Bytes 1–4 = two uint16 day counts (created / changed date; 0x96d5 ≈ 2005). Key field starts at byte 5.

## `-ACCT.DAT` (accounts, 156 B, 128 records)
| Offset | Len | Field |
|---|---|---|
| 5 | 10 | account number |
| 15 | 60 | description |
| 75 | 8 | group code (→ `-ACCTGRP.DAT`) |
| 83 | 1 | currency index into `-CURRNCY.DAT` (0 = CHF, 1 = EUR, 2 = USD, 3 = GBP) |
| 126 | 1 | unknown flag (4 on account 1020 only) |
| 130 | 1 | VAT code index (→ `-TAXTABL.DAT`) |
| 131 | 1 | VAT share % (100 / 50) |
- **Balances: not found yet.** The sample firm has no bookings (`-ACCTDET.DAT` is 16 bytes). Until balance fields are decoded from a real
  file, the route for opening balances and open items is BusPro's own list printing: any list can be printed to a "TXT-Datei"
  (balance list, Debitoren/Kreditoren lists), and the totals can be checked against it.

## `-ACCTGRP.DAT` (account groups, 69 B, 73 records)
- 5: code (4), 9: name (60). Hierarchy is by prefix (`1` → `1A` → `1A1`). A code that appears a second time is a **result line**
  (Bruttoergebnis 1–3, Betriebserfolg 1–4, Technisches Total); the parser drops these, since Banana/CashCtrl compute their own results.

## `-ADRS.DAT` (addresses, 536 B, 15 records)
| Offset | Len | Field (matches the built-in `EXP-ADRS.LST` export order) |
|---|---|---|
| 5 | 8 | number (e.g. BUER0001) |
| 13 | 40 | salutation (Firma / Herr / Frau) |
| 53 | 40 | name (persons: mixed "Last First" / "First Last", not split) |
| 93 | 40 | contact person (Zuständig) |
| 133 | 40 | street |
| 173 | 40 | PO box |
| 213 | 40 | zip + city |
| 253 / 278 / 303 | 25 each | phone / mobile / fax |
| 328 | 40 | email |
| 368 | 40 | website |
| 408 | 80 | letter salutation, stored without the "Sehr geehrt" prefix ("e Frau X", "er Herr Y") |
| 488 | 2 | language (D/F/I/E) |
| 504–511 | 2 each | Code1–Code4 |

## `-CUST.DAT` (126 B) / `-VEND.DAT` (229 B)
- 5: uint32 LE = **1-based record number in `-ADRS.DAT`**; 9: category code (4). Verified: vendor categories match `-VEND.INI` tips
  (Büromöbel AG = 2 "Büromöbel", Hausverwaltung AG = 4 "Immobilienverwaltung", Die Post = 5 "Diverse").
- Customer record also holds payment terms (uint16 10/20/30 days) and credit limit (uint32, e.g. 1000/1500); vendor record holds bank name (≈ +106),
  BIC, IBAN. Not mapped yet.
- Sample quirk: one vendor record points at address 4 (also a customer) with no category, so that address comes out as "Kunde+Lieferant".

## `-CURRNCY.DAT` (38 B): 5: short name ("SFr", "Euro"), float64 rate (1.0, 1.25 …), 29: ISO code (CHF, EUR, USD, GBP).
## `-CONTROL.DAT`: no standard header; company name at byte 26 (40), street, PO box, zip/city, phone, VAT no. "CHE-111.111.111" follow.

## Target formats
- **Banana**: tab-separated "TXT with headers", UTF-8, case-sensitive English column names (NameXml); Action → Import to accounting → Accounts
  ([node/2177](https://www.banana.ch/doc/en/node/2177), [node/9965](https://www.banana.ch/doc/en/node/9965)). Our file uses Section/Group/Account/
  Description/BClass/Gr/Currency/Opening; the column names Section/Group/Gr/Currency/Opening are **not confirmed from the docs read** (node 9965 names
  Account, Description, BClass, Gr1). Fallback that always works: paste the rows into Banana's Accounts table. Not yet verified in a real Banana file; please open an issue if the import fails.
  BClass: 1 assets, 2 liabilities, 3 expenses, 4 revenue (inferred; accounts in classes 7/8 are classified by name).
- **CashCtrl**: contact import accepts vCard, Excel, CSV (max 5 MB) with a column mapping step (API: person/import). No chart-of-accounts import found in
  the API; accounts are created via API (`account/create`) or by hand. Our CSV is `;`-separated UTF-8.
- **bexio**: CSV in the column order of bexio's contact template (names not verified against the current template).
