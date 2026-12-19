// Builds data/alertdb.json from plane-alert-db (military, government, police and historic aircraft).
// Run with: node tools/build-alertdb.mjs   (the "Refresh alert database" workflow runs it weekly)
// plane-alert-db is (C) SDR-Enthusiasts and contributors, under the Open Database License (ODbL 1.0).
import { writeFileSync } from 'node:fs';

const SRC = 'https://raw.githubusercontent.com/sdr-enthusiasts/plane-alert-db/main/plane-alert-db.csv';

function parseCsv(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const res = await fetch(SRC);
if (!res.ok) { console.error(`Download failed: ${res.status}`); process.exit(1); }
const [head, ...rows] = parseCsv(await res.text());
const col = name => head.indexOf(name);
const iHex = col('$ICAO'), iOp = col('$Operator'), iType = col('$Type'), iIcao = col('$ICAO Type'), iCmpg = col('#CMPG'), iCat = col('Category');

const out = {};
let n = 0;
for (const r of rows) {
  const hex = (r[iHex] || '').trim().toLowerCase();
  if (!/^[0-9a-f]{6}$/.test(hex)) continue;
  const cmpg = (r[iCmpg] || '').trim();
  const cat = (r[iCat] || '').trim();
  let c = { Mil: 'M', Gov: 'G', Pol: 'P' }[cmpg];
  if (!c && cat === 'Historic') c = 'H';
  if (!c) continue;
  out[hex] = [c, (r[iOp] || '').trim(), (r[iIcao] || '').trim().toUpperCase(), (r[iType] || '').trim()];
  n++;
}

writeFileSync('data/alertdb.json', JSON.stringify({
  built: new Date().toISOString().slice(0, 10),
  source: 'plane-alert-db by SDR-Enthusiasts and contributors, ODbL 1.0',
  a: out,
}));
console.log(`Wrote ${n} aircraft to data/alertdb.json`);
