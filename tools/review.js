#!/usr/bin/env node
// Tools for reviewing shared words (see REVIEW.md).
//   node tools/review.js inbox             shared words not reviewed yet, as JSON
//   node tools/review.js apply batch.json  add reviewed words and decisions, bump versions, validate
//   node tools/review.js check             validate words.js, upgrades.js and community.js
// For testing against the Firestore emulator: VERBA_FIRESTORE_BASE, VERBA_PROJECT, VERBA_KEY.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const file = f => path.join(ROOT, f);
const read = f => fs.readFileSync(file(f), 'utf8');

function load(){
  const ctx = { window: {} };
  for (const f of ['words.js', 'upgrades.js', 'community.js']) vm.runInNewContext(read(f), ctx, { filename: f });
  return { deck: ctx.window.DECK, deckVersion: ctx.window.DECK_VERSION, ups: ctx.window.UPGRADES, com: ctx.window.COMMUNITY || { reviews: {} } };
}

/* ---------- serializers (keep the files' existing layout) ---------- */
const K1 = ['w', 'pos', 'say', 'theme'];
const K2 = ['def', 'syn', 'alt', 'ex', 'q', 'col', 'tone', 'origin', 'trap', 'near', 'vs', 'opp', 'by'];
const J = JSON.stringify;
function writeWords(deck, version){
  const raw = read('words.js'), header = raw.slice(0, raw.indexOf('window.DECK = ['));
  const entry = w => '{' + K1.filter(k => k in w).map(k => k + ':' + J(w[k])).join(',') + ',\n' + K2.filter(k => k in w).map(k => k + ':' + J(w[k])).join(',\n') + '}';
  fs.writeFileSync(file('words.js'), header.replace(/DECK_VERSION = "[^"]*"/, `DECK_VERSION = "${version}"`) + 'window.DECK = [\n' + deck.map(entry).join(',\n\n') + '\n];\n');
}
function writeUpgrades(ups){
  const raw = read('upgrades.js'), header = raw.slice(0, raw.indexOf('window.UPGRADES = ['));
  const item = u => `{s:${J(u.s)},a:${J(u.a)}${u.m ? ',m:' + J(u.m) : ''}}`;
  fs.writeFileSync(file('upgrades.js'), header + 'window.UPGRADES = [\n' + ups.map(item).join(',\n') + '\n];\n');
}
function writeCommunity(com){
  const raw = read('community.js'), header = raw.slice(0, raw.indexOf('window.COMMUNITY = {'));
  const ids = Object.keys(com.reviews);
  fs.writeFileSync(file('community.js'), header + 'window.COMMUNITY = {\nreviews: {\n' + ids.map(id => J(id) + ': ' + J(com.reviews[id])).join(',\n') + (ids.length ? '\n' : '') + '}\n};\n');
}
function nextVersion(old, prefix = ''){
  const d = new Date().toISOString().slice(0, 10), m = String(old || '').match(/(\d{4}-\d{2}-\d{2})\.(\d+)/);
  return prefix + d + '.' + (m && m[1] === d ? +m[2] + 1 : 1);
}

/* ---------- check ---------- */
const lev = (a, b) => { const d = [...Array(a.length + 1)].map((_, i) => [i]); for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i-1][j] + 1, d[i][j-1] + 1, d[i-1][j-1] + (a[i-1] === b[j-1] ? 0 : 1)); return d[a.length][b.length]; };
function check(){
  const { deck, ups, com } = load(), errs = [];
  const jac = (a, b) => { a = new Set(a.toLowerCase().match(/[a-z']+/g)); b = new Set(b.toLowerCase().match(/[a-z']+/g)); let i = 0; a.forEach(x => b.has(x) && i++); return i / (a.size + b.size - i); };
  const isStrArr = (v, min) => Array.isArray(v) && v.length >= min && v.every(x => typeof x === 'string' && x.trim());
  const seen = new Set();
  for (const w of deck){
    const id = w && w.w;
    if (typeof id !== 'string' || !id.trim()){ errs.push('entry without a headword'); continue; }
    if (seen.has(id)) errs.push(`${id}: duplicate headword`); seen.add(id);
    for (const k of Object.keys(w)) if (!K1.includes(k) && !K2.includes(k)) errs.push(`${id}: unknown field ${k}`);
    for (const k of ['pos', 'say', 'theme', 'def', 'tone', 'origin']) if (typeof w[k] !== 'string' || !w[k].trim()) errs.push(`${id}: missing ${k}`);
    if (!isStrArr(w.syn, 2)) errs.push(`${id}: syn needs 2+ synonyms`);
    if (!isStrArr(w.alt, 3) || w.alt.length !== 3) errs.push(`${id}: alt needs exactly 3 reworded definitions`);
    if (!isStrArr(w.ex, 2)) errs.push(`${id}: ex needs 2+ examples`);
    if (!isStrArr(w.q, 10) || w.q.length !== 10) errs.push(`${id}: q needs exactly 10 practice sentences`);
    if (!Array.isArray(w.col)) errs.push(`${id}: col must be a list`);
    const S = (w.ex || []).concat(w.q || []);
    for (const s of S){
      const m = String(s).match(/\{([^}]*)\}/g);
      if (!m || m.length !== 1) errs.push(`${id}: needs exactly one {form}: ${s}`);
      else if (!m[0].slice(1).toLowerCase().startsWith(id.toLowerCase().slice(0, 3))) errs.push(`${id}: {form} doesn't start like the headword: ${s}`);
    }
    for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) if (jac(S[i], S[j]) >= 0.75) errs.push(`${id}: near-duplicate sentences: "${S[i]}" / "${S[j]}"`);
    for (const a of w.alt || []) if (new RegExp('\\b' + id.toLowerCase().slice(0, 5).replace(/[^a-z ]/g, '')).test(a.toLowerCase())) errs.push(`${id}: reworded definition gives the word away: ${a}`);
    for (const n of w.near || []){ const o = deck.find(x => x.w === n); if (!o) errs.push(`${id}: near word ${n} is not in the bank`); else if (!(o.near || []).includes(id)) errs.push(`${id}: ${n} must list ${id} in its near too`); }
    if (w.near && w.near.length && !w.vs) errs.push(`${id}: has near words but no vs`);
  }
  const us = new Set();
  for (const u of ups){
    if (!u || typeof u.s !== 'string' || (u.s.match(/\[/g) || []).length !== 1 || !/^[^\[\]]*\[[^\[\]]+\][^\[\]]*$/.test(u.s)) errs.push(`upgrade needs exactly one [phrase]: ${u && u.s}`);
    if (!isStrArr(u && u.a, 1)) errs.push(`upgrade needs answers: ${u && u.s}`);
    if (us.has(u.s)) errs.push(`duplicate upgrade: ${u.s}`); us.add(u.s);
  }
  for (const [id, r] of Object.entries(com.reviews || {})){
    if (!['added', 'exists', 'rejected'].includes(r.s)) errs.push(`review ${id}: s must be added, exists or rejected`);
    if ((r.s === 'added' || r.s === 'exists') && !seen.has(r.w)) errs.push(`review ${id}: ${r.w} is not in words.js`);
    if (r.s === 'rejected' && !(r.note || '').trim()) errs.push(`review ${id}: a rejection needs a note for the person`);
  }
  return { errs, counts: { words: deck.length, upgrades: ups.length, reviews: Object.keys(com.reviews || {}).length } };
}

/* ---------- inbox ---------- */
function config(){
  const m = read('app.js').match(/const SHARE = Object\.assign\(\{([^}]*)\}/), get = k => ((m && m[1].match(new RegExp(k + ":\\s*'([^']*)'"))) || [])[1] || '';
  return { project: process.env.VERBA_PROJECT || get('project'), key: process.env.VERBA_KEY || get('key'), base: process.env.VERBA_FIRESTORE_BASE || get('base') };
}
const fromFs = v => v == null ? undefined : 'stringValue' in v ? v.stringValue : 'arrayValue' in v ? (v.arrayValue.values || []).map(fromFs) : 'integerValue' in v ? +v.integerValue : JSON.stringify(v);
function inbox(){
  const c = config();
  if (!c.project || !c.key){ console.error('Sharing is not set up: SHARE.project and SHARE.key are empty in app.js.'); console.log('[]'); return; }
  const { deck, com } = load(), heads = deck.map(w => w.w.toLowerCase());
  const docs = []; let token = '';
  do {
    const url = `${c.base}/projects/${encodeURIComponent(c.project)}/databases/(default)/documents/submissions?pageSize=300&key=${encodeURIComponent(c.key)}${token ? '&pageToken=' + encodeURIComponent(token) : ''}`;
    const res = JSON.parse(execFileSync('curl', ['-sS', '--fail-with-body', '--max-time', '60', url], { encoding: 'utf8' }) || '{}');
    docs.push(...(res.documents || [])); token = res.nextPageToken || '';
  } while (token);
  const out = docs.map(d => { const f = {}; for (const [k, v] of Object.entries(d.fields || {})) f[k] = fromFs(v); return Object.assign({ id: d.name.split('/').pop(), created: d.createTime }, f); })
    .filter(d => !(com.reviews || {})[d.id])
    .sort((a, b) => String(a.created).localeCompare(String(b.created)));
  for (const d of out){
    const w = String(d.w || '').trim().toLowerCase(), close = heads.filter(h => h === w || (w.length >= 5 && lev(h, w) <= 2));
    if (close.length) d.inBank = close;
    const twins = out.filter(o => o !== d && String(o.w || '').trim().toLowerCase() === w).map(o => o.id);
    if (twins.length) d.sameWordAs = twins;
  }
  console.log(JSON.stringify(out, null, 2));
}

/* ---------- apply ---------- */
function apply(batchFile){
  const B = JSON.parse(fs.readFileSync(batchFile, 'utf8'));
  const { deck, deckVersion, ups, com } = load(), backup = {};
  for (const f of ['words.js', 'upgrades.js', 'community.js', 'sw.js']) backup[f] = read(f);
  const reviews = B.reviews || {}, add = B.add || [], update = B.update || {};
  if (!Object.keys(reviews).length) throw new Error('batch has no reviews');
  for (const [id, r] of Object.entries(reviews)) if (com.reviews[id]) throw new Error(`${id} was already reviewed`);
  for (const e of add){
    if (deck.some(w => w.w === e.w)) throw new Error(`${e.w} is already in words.js: review it as "exists"`);
    const r = Object.values(reviews).find(x => x.s === 'added' && x.w === e.w);
    if (r && r.by && !e.by) e.by = r.by;
  }
  for (const [id, r] of Object.entries(reviews)) if (r.s === 'added' && !add.some(e => e.w === r.w)) throw new Error(`review ${id} says added, but there is no entry for ${r.w}`);
  for (const [h, fields] of Object.entries(update)){
    const w = deck.find(x => x.w === h) || add.find(x => x.w === h);
    if (!w) throw new Error(`update: ${h} is not in words.js`);
    Object.assign(w, fields);
  }
  const at = Math.min(B.at == null ? 20 : B.at, deck.length);
  deck.splice(at, 0, ...add);
  ups.push(...(B.upgrades || []));
  const day = new Date().toISOString().slice(0, 10);
  for (const [id, r] of Object.entries(reviews)) com.reviews[id] = Object.assign({ day }, r);
  try {
    writeWords(deck, add.length || Object.keys(update).length ? nextVersion(deckVersion) : deckVersion);
    writeUpgrades(ups);
    writeCommunity(com);
    const sw = read('sw.js'), old = (sw.match(/const VERSION = '([^']*)'/) || [])[1];
    fs.writeFileSync(file('sw.js'), sw.replace(/const VERSION = '[^']*'/, `const VERSION = '${nextVersion(old, 'verba-')}'`));
    const { errs, counts } = check();
    if (errs.length) throw new Error('check failed:\n' + errs.join('\n'));
    console.log(`Applied: ${add.length} word(s) added, ${Object.keys(reviews).length} decision(s). Now ${counts.words} words, ${counts.upgrades} upgrades.`);
  } catch (e) {
    for (const f in backup) fs.writeFileSync(file(f), backup[f]);
    console.error('Nothing was changed. ' + e.message); process.exit(1);
  }
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === 'inbox') inbox();
else if (cmd === 'apply' && arg) apply(arg);
else if (cmd === 'check'){ const { errs, counts } = check(); if (errs.length){ console.error(errs.join('\n')); process.exit(1); } console.log(`OK: ${counts.words} words, ${counts.upgrades} upgrades, ${counts.reviews} reviews.`); }
else { console.error('Usage: node tools/review.js inbox | apply batch.json | check'); process.exit(2); }
