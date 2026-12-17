'use strict';

// Values are Uint8Array, ArrayBuffer or Node buffers, keyed by file name.
function convert(filesByName) {
  const files = {};
  Object.keys(filesByName).forEach(k => { files[k.split(/[\\/]/).pop().toUpperCase()] = new Uint8Array(filesByName[k]); });
  const required = ['-ACCT.DAT', '-ACCTGRP.DAT', '-ADRS.DAT'];
  const missing = required.filter(n => !files[n]);
  if (missing.length) throw new Error('Folgende benötigte Dateien fehlen: ' + missing.join(', ') + '. Bitte wählen Sie den Firmenordner oder alle benötigten Dateien.');
  function records(name) {
    const d = files[name];
    if (!d || d.length < 16) return [];
    const len = d[8] + d[9] * 256;
    if (!len) throw new Error('Ungültige Satzlänge in ' + name + '.');
    const result = [];
    for (let pos = 16; pos + len <= d.length; pos += len) result.push(d.subarray(pos, pos + len));
    return result;
  }
  function s(r, off, length) {
    let value = '';
    for (let i = off; i < Math.min(off + length, r.length) && r[i] !== 0; i++) value += String.fromCharCode(r[i]);
    // Python's str.strip includes these Latin-1 whitespace characters.
    return value.replace(/^[\s\x1c-\x1f\x85]+|[\s\x1c-\x1f\x85]+$/g, '');
  }
  const live = r => r[0] === 0 && r.subarray(5, 13).some(x => x !== 0);
  const seen = new Set();
  const groups = records('-ACCTGRP.DAT').filter(live).map(r => {
    const code = s(r, 5, 4), kind = seen.has(code) ? 'total' : 'group';
    seen.add(code); return {code, name: s(r, 9, 60), kind};
  });
  const accounts = records('-ACCT.DAT').filter(live).map(r => ({account:s(r,5,10), name:s(r,15,60), group:s(r,75,8), currency_idx:r[83], tax_idx:r[130], tax_pct:r[131]}));
  const currencies = files['-CURRNCY.DAT'] ? records('-CURRNCY.DAT').map(r => s(r,29,4) || s(r,5,4)) : ['CHF'];
  const addrs = [];
  records('-ADRS.DAT').forEach((r, i) => {
    if (!live(r)) return;
    addrs.push({recno:i+1, number:s(r,5,8), salutation:s(r,13,40), name:s(r,53,40), contact:s(r,93,40), street:s(r,133,40), pobox:s(r,173,40), zipcity:s(r,213,40), phone:s(r,253,25), mobile:s(r,278,25), fax:s(r,303,25), email:s(r,328,40), web:s(r,368,40), language:s(r,488,2), code1:s(r,504,2), code2:s(r,506,2), role:'', category:''});
  });
  const byRec = new Map(addrs.map(a => [a.recno, a]));
  [['-CUST.DAT','Kunde'], ['-VEND.DAT','Lieferant']].forEach(([file, role]) => records(file).forEach(r => {
    if (r[0] !== 0) return;
    if (r.length < 9) throw new Error('Ungültiger Datensatz in ' + file + '.');
    const rec = new DataView(r.buffer, r.byteOffset, r.byteLength).getUint32(5, true), a = byRec.get(rec);
    if (a) { a.role = a.role ? a.role + '+' + role : role; a.category = s(r,9,4); }
  }));
  function bclass(account, name) {
    const d = account.slice(0,1), low = name.toLowerCase();
    if (d === '1' || d === '2') return d;
    if (d === '3') return '4';
    if (d && '456'.includes(d)) return low.includes('ertrag') ? '4' : '3';
    return ['ertrag','erträge','gewinn','auflösung'].some(k => low.includes(k)) ? '4' : '3';
  }
  const real = groups.filter(g => g.kind === 'group'), codes = new Set(real.map(g => g.code));
  function parent(code) { for (let k = code.length - 1; k > 0; k--) if (codes.has(code.slice(0,k))) return code.slice(0,k); return ''; }
  const rows = [];
  [['1','AKTIVEN'],['2','PASSIVEN'],['3','ERFOLGSRECHNUNG']].forEach(([sec,title]) => {
    rows.push({Section:sec, Description:title});
    const secGroups = real.filter(g => (g.code[0] === '1' ? '1' : g.code[0] === '2' ? '2' : '345678'.includes(g.code[0] || '\0') ? '3' : '') === sec);
    const emitted = new Set();
    function emit(code) {
      secGroups.forEach(g => { if (parent(g.code) === code && g.code !== code) emit(g.code); });
      accounts.filter(a => a.group === code).forEach(a => {
        const cur = currencies[a.currency_idx] || '';
        rows.push({Account:a.account, Description:a.name, BClass:bclass(a.account,a.name), Gr:code, Currency:cur === 'CHF' ? '' : cur, Opening:''});
      });
      const g = secGroups.find(x => x.code === code);
      rows.push({Group:code, Description:g.name, Gr:parent(code)}); emitted.add(code);
    }
    secGroups.forEach(g => { if (!parent(g.code) && !emitted.has(g.code)) emit(g.code); });
  });
  function csvLine(values, delimiter) { return values.map(v => { v = String(v == null ? '' : v); return /["\r\n]/.test(v) || v.includes(delimiter) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(delimiter) + '\r\n'; }
  const cols = ['Section','Group','Account','Description','BClass','Gr','Currency','Opening'];
  const banana = csvLine(cols,'\t') + rows.map(r => csvLine(cols.map(c => r[c] || ''),'\t')).join('');
  let cc = csvLine(['Nr.','Firma','Vorname','Nachname','Strasse','Postfach','PLZ','Ort','Land','Telefon','Mobile','Fax','E-Mail','Website','Sprache','Kategorie','Notizen'],';');
  let bx = csvLine(['Kontaktart','Firmenname / Nachname','Vorname','Adresse','PLZ','Ort','Land','Telefon','Mobile','Fax','E-Mail','Webseite','Kontaktgruppe'],';');
  addrs.forEach(a => {
    const pos = a.zipcity.indexOf(' '), firstPart = pos < 0 ? '' : a.zipcity.slice(0,pos);
    const numeric = firstPart !== '' && [...firstPart].every(c => /[0-9\u00b2\u00b3\u00b9]/.test(c));
    const plz = numeric ? firstPart : '', ort = numeric ? a.zipcity.slice(pos+1) : a.zipcity;
    const company = a.salutation.toLowerCase() === 'firma' || a.name.endsWith(' AG') || a.name.endsWith(' GmbH') || a.contact;
    const last = company ? '' : a.name;
    const notes = [a.role && 'BusPro ' + a.role + ' Kat. ' + a.category, a.contact && 'Kontakt: ' + a.contact, (a.code1 || a.code2) && ('Codes: ' + a.code1 + ' ' + a.code2).trim()].filter(Boolean).join('; ');
    const lang = {D:'de', F:'fr', I:'it', E:'en'}[a.language] || 'de';
    cc += csvLine([a.number,company ? a.name : '','',last,a.street,a.pobox,plz,ort,'CH',a.phone,a.mobile,a.fax,a.email,a.web,lang,a.role,notes],';');
    bx += csvLine([company ? 'Firma' : 'Privatperson',company ? a.name : last,'',a.street,plz,ort,'Schweiz',a.phone,a.mobile,a.fax,a.email,a.web,a.role],';');
  });
  return {company:files['-CONTROL.DAT'] ? s(files['-CONTROL.DAT'],26,40) : '', counts:{accounts:accounts.length, groups:groups.length, addresses:addrs.length, accountsInBanana:rows.filter(r => r.Account).length}, outputs:{'banana-accounts.txt':banana,'cashctrl-contacts.csv':cc,'bexio-contacts.csv':bx}, rows};
}
if (typeof module !== 'undefined' && module.exports) module.exports = {convert};

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', function () {
    const status = document.getElementById('status'), result = document.getElementById('result');
    if (!status || !result) return;
    const preview = document.getElementById('preview'), downloads = document.getElementById('downloads'), drop = document.getElementById('drop');
    let urls = [], generation = 0;
    async function load(list) {
      const current = ++generation;
      urls.forEach(URL.revokeObjectURL); urls = [];
      result.hidden = true; downloads.replaceChildren(); preview.replaceChildren();
      status.textContent = 'Dateien werden gelesen …';
      try {
        const files = {};
        for (const file of list) {
          const name = file.name.toUpperCase();
          if (files[name]) throw new Error('Datei mehrfach vorhanden: ' + file.name + '. Bitte wählen Sie nur einen Firmenordner.');
          files[name] = await file.arrayBuffer();
        }
        if (current !== generation) return;
        const data = convert(files);
        document.getElementById('counts').textContent = 'Firma: ' + (data.company || 'nicht angegeben') + ' · Konten: ' + data.counts.accounts + ' · Gruppen: ' + data.counts.groups + ' · Adressen: ' + data.counts.addresses;
        const cols = ['Section','Group','Account','Description','BClass','Gr','Currency','Opening'];
        data.rows.slice(0,15).forEach(row => {
          const tr = document.createElement('tr');
          cols.forEach(col => { const td = document.createElement('td'); td.textContent = row[col] || ''; tr.appendChild(td); });
          preview.appendChild(tr);
        });
        Object.keys(data.outputs).forEach(name => {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([data.outputs[name]], {type:'text/plain;charset=utf-8'})); urls.push(a.href);
          a.download = name; a.setAttribute('data-pv','download'); a.className = 'cta'; a.textContent = name + ' herunterladen'; downloads.appendChild(a);
        });
        result.hidden = false;
        if (window.wkCount) window.wkCount('convert-ok');
        status.textContent = data.counts.accountsInBanana === data.counts.accounts ? 'Umwandlung abgeschlossen.' : 'Umwandlung abgeschlossen. Achtung: ' + (data.counts.accounts - data.counts.accountsInBanana) + ' Konten konnten keiner ausgegebenen Gruppe zugeordnet werden. Bitte prüfen Sie den Kontenplan.';
      } catch (error) { if (window.wkCount) window.wkCount('convert-fail'); if (current === generation) status.textContent = 'Umwandlung nicht möglich: ' + error.message; }
    }
    ['files','folder'].forEach(id => document.getElementById(id).addEventListener('change', event => load(event.target.files)));
    ['dragenter','dragover'].forEach(type => drop.addEventListener(type, event => { event.preventDefault(); drop.classList.add('active'); }));
    ['dragleave','drop'].forEach(type => drop.addEventListener(type, event => { event.preventDefault(); drop.classList.remove('active'); }));
    drop.addEventListener('drop', event => load(event.dataTransfer.files));
  });
}
