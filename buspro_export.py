#!/usr/bin/env python3
"""Decode a BusPro 9.x company folder (fixed-length .DAT files) into import files.

Usage: python3 buspro_export.py <company_dir> <out_dir>

Reads  -ACCT.DAT (accounts), -ACCTGRP.DAT (account groups), -ADRS.DAT (addresses),
       -CUST.DAT / -VEND.DAT (customer / vendor records linked to addresses),
       -CURRNCY.DAT (currencies), -CONTROL.DAT (company name).
Writes banana-accounts.txt   (tab-separated, UTF-8, Banana "Import accounts")
       cashctrl-contacts.csv (UTF-8, for CashCtrl contact import)
       bexio-contacts.csv    (UTF-8, bexio contact import template columns)
       accounts.csv, addresses.csv (raw decoded tables, for the Saldenliste check)
Field map: see FORMAT.md. Opening balances are NOT decoded yet (the sample firm
has no bookings); the Opening column is left empty.
"""
import csv
import struct
import sys
from pathlib import Path

HEADER = 16  # 8 zero bytes, uint16 record length at offset 8, then checksum/unknown


def records(path: Path):
    d = path.read_bytes()
    if len(d) < HEADER:
        return []
    reclen = struct.unpack_from("<H", d, 8)[0]
    n = (len(d) - HEADER) // reclen
    return [d[HEADER + i * reclen: HEADER + (i + 1) * reclen] for i in range(n)]


def s(r: bytes, off: int, length: int) -> str:
    return r[off:off + length].split(b"\0")[0].decode("latin-1").strip()


def is_live(r: bytes) -> bool:
    # byte 0 = 0 for live records; deleted/empty slots have no key
    return r[0] == 0 and any(r[5:13])


def parse_groups(p: Path):
    groups, seen = [], set()
    for r in records(p / "-ACCTGRP.DAT"):
        if not is_live(r):
            continue
        code, name = s(r, 5, 4), s(r, 9, 60)
        kind = "total" if code in seen else "group"  # a repeated code is a result line (Bruttoergebnis …)
        seen.add(code)
        groups.append({"code": code, "name": name, "kind": kind})
    return groups


def parse_accounts(p: Path):
    out = []
    for r in records(p / "-ACCT.DAT"):
        if not is_live(r):
            continue
        out.append({
            "account": s(r, 5, 10),
            "name": s(r, 15, 60),
            "group": s(r, 75, 8),
            "currency_idx": r[83],
            "tax_idx": r[130],
            "tax_pct": r[131],
        })
    return out


def parse_currencies(p: Path):
    cur = []
    f = p / "-CURRNCY.DAT"
    if not f.exists():
        return ["CHF"]
    for r in records(f):
        cur.append(s(r, 29, 4) or s(r, 5, 4))
    return cur


def parse_addresses(p: Path):
    out = []
    for i, r in enumerate(records(p / "-ADRS.DAT"), start=1):
        if not is_live(r):
            continue
        out.append({
            "recno": i,
            "number": s(r, 5, 8),
            "salutation": s(r, 13, 40),
            "name": s(r, 53, 40),
            "contact": s(r, 93, 40),
            "street": s(r, 133, 40),
            "pobox": s(r, 173, 40),
            "zipcity": s(r, 213, 40),
            "phone": s(r, 253, 25),
            "mobile": s(r, 278, 25),
            "fax": s(r, 303, 25),
            "email": s(r, 328, 40),
            "web": s(r, 368, 40),
            "letter_salutation": ("Sehr geehrt" + s(r, 408, 80)) if s(r, 408, 80) else "",
            "language": s(r, 488, 2),
            "code1": s(r, 504, 2), "code2": s(r, 506, 2), "code3": s(r, 508, 2), "code4": s(r, 510, 2),
            "role": "",
            "category": "",
        })
    return out


def link_roles(p: Path, addrs):
    by_rec = {a["recno"]: a for a in addrs}
    for fname, role in (("-CUST.DAT", "Kunde"), ("-VEND.DAT", "Lieferant")):
        f = p / fname
        if not f.exists():
            continue
        for r in records(f):
            if r[0] != 0:
                continue
            rec = struct.unpack_from("<I", r, 5)[0]
            a = by_rec.get(rec)
            if a:
                a["role"] = (a["role"] + "+" + role) if a["role"] else role
                a["category"] = s(r, 9, 4)


def bclass(account: str, name: str) -> str:
    d = account[:1]
    if d == "1":
        return "1"
    if d == "2":
        return "2"
    if d == "3":
        return "4"
    if d in "456":
        return "4" if "ertrag" in name.lower() else "3"
    low = name.lower()
    return "4" if any(k in low for k in ("ertrag", "erträge", "gewinn", "auflösung")) else "3"


def split_zip(zipcity: str):
    parts = zipcity.split(" ", 1)
    if len(parts) == 2 and parts[0].isdigit():
        return parts[0], parts[1]
    return "", zipcity


def split_person(name: str):
    parts = name.split()
    return (parts[0], " ".join(parts[1:])) if len(parts) >= 2 else ("", name)


def parent(code: str, codes: set):
    for k in range(len(code) - 1, 0, -1):
        if code[:k] in codes:
            return code[:k]
    return ""


def write_banana(path: Path, groups, accounts, currencies):
    real = [g for g in groups if g["kind"] == "group"]
    codes = {g["code"] for g in real}
    rows = []
    # accounts first, then the group rows, ordered the way Banana expects (details above their total row)
    sections = {"1": "1", "2": "2", "3": "3", "4": "3", "5": "3", "6": "3", "7": "3", "8": "3"}
    for sec, title in (("1", "AKTIVEN"), ("2", "PASSIVEN"), ("3", "ERFOLGSRECHNUNG")):
        rows.append({"Section": sec, "Description": title})
        sec_groups = [g for g in real if sections.get(g["code"][:1]) == sec]
        # deepest groups first so each total row follows its members
        emitted = set()

        def emit(gcode):
            for g in sec_groups:
                if parent(g["code"], codes) == gcode and g["code"] != gcode:
                    emit(g["code"])
            for a in accounts:
                if a["group"] == gcode:
                    cur = currencies[a["currency_idx"]] if a["currency_idx"] < len(currencies) else ""
                    rows.append({"Account": a["account"], "Description": a["name"],
                                 "BClass": bclass(a["account"], a["name"]), "Gr": gcode,
                                 "Currency": "" if cur in ("CHF", "") else cur, "Opening": ""})
            g = next(x for x in sec_groups if x["code"] == gcode)
            rows.append({"Group": gcode, "Description": g["name"], "Gr": parent(gcode, codes)})
            emitted.add(gcode)

        for g in sec_groups:
            if not parent(g["code"], codes) and g["code"] not in emitted:
                emit(g["code"])
    cols = ["Section", "Group", "Account", "Description", "BClass", "Gr", "Currency", "Opening"]
    with path.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, cols, delimiter="\t", lineterminator="\r\n", extrasaction="ignore")
        w.writeheader()
        for r in rows:
            w.writerow({c: r.get(c, "") for c in cols})
    return rows


def write_contacts(path_cc: Path, path_bx: Path, addrs):
    cc_cols = ["Nr.", "Firma", "Vorname", "Nachname", "Strasse", "Postfach", "PLZ", "Ort", "Land",
               "Telefon", "Mobile", "Fax", "E-Mail", "Website", "Sprache", "Kategorie", "Notizen"]
    bx_cols = ["Kontaktart", "Firmenname / Nachname", "Vorname", "Adresse", "PLZ", "Ort", "Land",
               "Telefon", "Mobile", "Fax", "E-Mail", "Webseite", "Kontaktgruppe"]
    with path_cc.open("w", encoding="utf-8", newline="") as fc, path_bx.open("w", encoding="utf-8", newline="") as fb:
        wc, wb = csv.writer(fc, delimiter=";"), csv.writer(fb, delimiter=";")
        wc.writerow(cc_cols)
        wb.writerow(bx_cols)
        for a in addrs:
            plz, ort = split_zip(a["zipcity"])
            company = a["salutation"].lower() == "firma" or a["name"].endswith((" AG", " GmbH")) or a["contact"]
            # BusPro keeps persons in one name field with mixed order ("Hauser Fritz" / "Raimund Enggist"),
            # so don't guess: full name goes to Nachname, checked by hand at delivery.
            first, last = ("", "") if company else ("", a["name"])
            notes = "; ".join(x for x in (a["role"] and f"BusPro {a['role']} Kat. {a['category']}",
                                          a["contact"] and f"Kontakt: {a['contact']}",
                                          any((a['code1'], a['code2'])) and f"Codes: {a['code1']} {a['code2']}".strip()) if x)
            lang = {"D": "de", "F": "fr", "I": "it", "E": "en"}.get(a["language"], "de")
            wc.writerow([a["number"], a["name"] if company else "", first, last, a["street"], a["pobox"], plz, ort, "CH",
                         a["phone"], a["mobile"], a["fax"], a["email"], a["web"], lang, a["role"], notes])
            wb.writerow(["Firma" if company else "Privatperson", a["name"] if company else last, "" if company else first,
                         a["street"], plz, ort, "Schweiz", a["phone"], a["mobile"], a["fax"], a["email"], a["web"], a["role"]])


def write_raw(path: Path, rows):
    if not rows:
        return
    with path.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)


def company_name(p: Path) -> str:
    f = p / "-CONTROL.DAT"
    return s(f.read_bytes(), 26, 40) if f.exists() else ""


def main():
    src, out = Path(sys.argv[1]), Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    groups, accounts = parse_groups(src), parse_accounts(src)
    currencies = parse_currencies(src)
    addrs = parse_addresses(src)
    link_roles(src, addrs)
    rows = write_banana(out / "banana-accounts.txt", groups, accounts, currencies)
    write_contacts(out / "cashctrl-contacts.csv", out / "bexio-contacts.csv", addrs)
    write_raw(out / "accounts.csv", accounts)
    write_raw(out / "addresses.csv", addrs)
    n_acc_out = sum(1 for r in rows if r.get("Account"))
    print(f"company={company_name(src)!r} groups={len(groups)} accounts={len(accounts)} "
          f"accounts_in_banana={n_acc_out} addresses={len(addrs)} currencies={currencies}")
    missing = [a["account"] for a in accounts if a["group"] not in {g["code"] for g in groups}]
    if missing or n_acc_out != len(accounts):
        print("WARN accounts without a known group:", missing)


if __name__ == "__main__":
    main()
