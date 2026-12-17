# buspro-export

Read the chart of accounts, customers and suppliers out of a **BusPro 9.x** company folder and write
import files for **Banana Buchhaltung**, **CashCtrl** and **bexio**.

BusPro AG is ending the program (final version 9.1, e-mail support until 24.12.2026). BusPro has no export
that these programs can read. This script decodes BusPro's fixed-length `.DAT` files directly.

**No install? Use the browser version:** https://wechselkit.netlify.app/konverter.html (the same code ported to
JavaScript, in `browser/`; it runs entirely in your browser and nothing is uploaded).

## Deutsch, kurz

Kontenplan, Kunden und Lieferanten aus einem BusPro-Firmenordner lesen und als Importdateien für Banana,
CashCtrl oder bexio speichern. Ohne Python: der [Gratis-Konverter im Browser](https://wechselkit.netlify.app/konverter.html)
(kein Upload). Anleitungen: [BusPro zu Banana](https://wechselkit.netlify.app/buspro-zu-banana.html),
[zu CashCtrl](https://wechselkit.netlify.app/buspro-zu-cashctrl.html), [zu bexio](https://wechselkit.netlify.app/buspro-zu-bexio.html),
[BusPro-Daten exportieren](https://wechselkit.netlify.app/buspro-daten-exportieren.html).

## Usage

Python 3.8+, standard library only. Work on a **copy** of your data.

```sh
python3 buspro_export.py "C:\BUSPRO\<Firma>" out
```

The company folder holds files such as `-ACCT.DAT`, `-ACCTGRP.DAT`, `-ADRS.DAT`, `-CUST.DAT`, `-VEND.DAT`,
`-CURRNCY.DAT`, `-CONTROL.DAT` (unzip a BusPro ZIP backup first if that is what you have).

Output in `out/`:

| File | For |
|---|---|
| `banana-accounts.txt` | Banana: tab-separated accounts table (Group, Account, Description, BClass, Gr, Currency) |
| `cashctrl-contacts.csv` | CashCtrl contact import |
| `bexio-contacts.csv` | bexio contact import template columns |
| `accounts.csv`, `addresses.csv` | raw decoded tables, to check against your BusPro lists |

Excerpt from the BusPro sample company:

```
Group  Account  Description  BClass  Gr   Currency
       1000     Kasse        1       1A1
       1010     Postcheck    1       1A1
       1026     Bank Euro    1       1A1  EUR
```

## What it does not do

Opening balances, open items (Offene Posten) and the journal are **not** decoded. Tested on the BusPro 9.1
sample company only; your data may use fields it does not know yet. The file layout notes are in
[FORMAT.md](FORMAT.md). Issues that describe what went wrong are welcome (please don't attach your books).

If you want the switch done for you, including opening balances and open items reconciled against your
Saldenliste: [Wechselkit switch pack](https://wechselkit.netlify.app/#anfrage), CHF 149 per company.

## Legal

MIT licence. Not affiliated with BusPro AG, Banana.ch SA, CashCtrl AG or bexio AG; their names are used only
to describe compatibility. The format was worked out from BusPro's data files for interoperability; no BusPro
code is included. Maintained by Wechselkit, a Top Focus LLC project.
