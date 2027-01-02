/* Verba: offline vocabulary trainer.
   Scheduling: FSRS-4.5 (open-source Free Spaced Repetition Scheduler) with default parameters.
   Each word has two memory cards: "m" (word -> meaning) and "p" (meaning/context -> type the word). */
'use strict';
const APP_VERSION = '2.7.0';
const KEY = 'verba.v1';
// Set when running inside the Android app (android/), which adds exact reminders, file saving, audio and copy.
const NATIVE = window.VerbaNative || null;
const APK_URL = 'https://github.com/stratfordvik-pixel/verba/releases/latest/download/verba.apk';
/* Shared words: a free Firestore database is the inbox (see REVIEW.md). These two values come from the
   Firebase console and are public identifiers, not secrets. Empty = sharing switched off. */
const SHARE = Object.assign({ project: 'verba-54aa8', key: 'AIzaSyBWYDkUflEulRtt6nZyesbGfI5bFQKsu_Y', base: 'https://firestore.googleapis.com/v1' }, window.VERBA_SHARE_TEST || {});

/* ---------- FSRS-4.5 ---------- */
const W = [0.4872,1.4003,3.7145,13.8206,5.1618,1.2298,0.8975,0.031,1.6474,0.1367,1.0461,2.1072,0.0793,0.3246,1.587,0.2272,2.8755];
const FACTOR = 19/81, DECAY = -0.5;
const retr = (t, s) => Math.pow(1 + FACTOR * t / s, DECAY);
const ivlFor = (s, r) => s / FACTOR * (Math.pow(r, 1/DECAY) - 1);
const d0 = g => clampD(W[4] - (g - 3) * W[5]);
function clampD(d){ return Math.min(10, Math.max(1, d)); }
function nextD(d, g){ const n = d - W[6]*(g-3); return clampD(W[7]*d0(4) + (1-W[7])*n); }
function sRecall(d, s, r, g){
  const hard = g === 2 ? W[15] : 1, easy = g === 4 ? W[16] : 1;
  return s * (Math.exp(W[8]) * (11 - d) * Math.pow(s, -W[9]) * (Math.exp(W[10]*(1-r)) - 1) * hard * easy + 1);
}
function sForget(d, s, r){ return W[11] * Math.pow(d, -W[12]) * (Math.pow(s+1, W[13]) - 1) * Math.exp(W[14]*(1-r)); }
/* Returns the card's next memory state for grade g (1 Again, 2 Hard, 3 Good, 4 Easy). */
function schedule(c, g, today, target, fuzz){
  // A grade between two buttons (e.g. 2.75 after a letter hint) blends their outcomes on a log scale.
  if (g % 1){
    const lo = schedule(c, Math.floor(g), today, target, false), hi = schedule(c, Math.ceil(g), today, target, false), f = g % 1;
    const s = Math.exp(Math.log(lo.s) * (1 - f) + Math.log(hi.s) * f), d = lo.d * (1 - f) + hi.d * f;
    let iv = Math.min(3650, Math.max(1, Math.round(ivlFor(s, target))));
    if (fuzz && iv > 3) iv = Math.max(2, Math.round(iv * (0.95 + Math.random()*0.1)));
    return { s, d, iv };
  }
  let s, d;
  if (c.s == null){ s = W[g-1]; d = d0(g); }
  else {
    const r = retr(Math.max(0, today - c.last), c.s);
    s = g === 1 ? Math.min(c.s, sForget(c.d, c.s, r)) : sRecall(c.d, c.s, r, g);
    d = nextD(c.d, g);
  }
  s = Math.max(0.1, s);
  let iv = g === 1 ? 1 : Math.max(1, Math.round(ivlFor(s, target)));
  if (g === 2) iv = Math.max(1, Math.min(iv, Math.round(ivlFor(s, target))));
  iv = Math.min(iv, 3650);
  if (fuzz && iv > 3) iv = Math.max(2, Math.round(iv * (0.95 + Math.random()*0.1)));
  return { s, d, iv };
}

/* ---------- helpers ---------- */
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dayNum = (t = Date.now()) => Math.floor((t - new Date(t).getTimezoneOffset()*60000) / 864e5);
const shuffle = a => { for (let i = a.length - 1; i > 0; i--){ const j = Math.floor(Math.random()*(i+1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const fmtIv = n => n < 1 ? 'today' : n === 1 ? '1 day' : n < 31 ? n + ' days' : n < 365 ? Math.round(n/30.4) + ' mo' : (n/365).toFixed(n < 730 ? 1 : 0) + ' yr';
const plain = s => s.replace(/[{}]/g, '');
const hl = s => esc(s).replace(/\{([^}]*)\}/g, '<mark>$1</mark>');
const formIn = s => (s.match(/\{([^}]*)\}/) || [, ''])[1];
/* Lines up a misspelled answer with the right spelling: wrong or extra letters are marked in what
   was typed, and the letters to fix are marked in the correct spelling. */
function spellHTML(typed, target){
  const a = typed.trim(), b = target, A = a.toLowerCase(), B = b.toLowerCase(), m = a.length, n = b.length;
  const d = Array.from({ length: m + 1 }, (_, i) => Array.from({ length: n + 1 }, (_, j) => i === 0 ? j : j === 0 ? i : 0));
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++)
    d[i][j] = Math.min(d[i-1][j] + 1, d[i][j-1] + 1, d[i-1][j-1] + (A[i-1] === B[j-1] ? 0 : 1));
  const top = [], bot = []; let i = m, j = n;
  while (i > 0 || j > 0){
    if (i > 0 && j > 0 && d[i][j] === d[i-1][j-1] + (A[i-1] === B[j-1] ? 0 : 1)){
      const bad = A[i-1] !== B[j-1];
      top.unshift(bad ? `<span class="x">${esc(a[i-1])}</span>` : esc(a[i-1]));
      bot.unshift(bad ? `<span class="f">${esc(b[j-1])}</span>` : esc(b[j-1])); i--; j--;
    } else if (i > 0 && d[i][j] === d[i-1][j] + 1){ top.unshift(`<span class="x extra">${esc(a[i-1])}</span>`); i--; }
    else { top.unshift('<span class="x gap">‸</span>'); bot.unshift(`<span class="f">${esc(b[j-1])}</span>`); j--; }
  }
  return `<div class="spell"><div><span class="lbl">You wrote</span><span class="sp">${top.join('')}</span></div><div><span class="lbl">Spelling</span><span class="sp">${bot.join('')}</span></div></div>`;
}
function lev(a, b){ // edit distance where swapping two neighbouring letters counts as one typo
  const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  const d = Array.from({length: m+1}, (_, i) => [i].concat(Array(n).fill(0)));
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++){
    const c = a[i-1] === b[j-1] ? 0 : 1;
    d[i][j] = Math.min(d[i-1][j]+1, d[i][j-1]+1, d[i-1][j-1]+c);
    if (i > 1 && j > 1 && a[i-1] === b[j-2] && a[i-2] === b[j-1]) d[i][j] = Math.min(d[i][j], d[i-2][j-2]+1);
  }
  return d[m][n];
}
const norm = s => String(s).toLowerCase().normalize('NFKD').replace(/[’']/g, "'").replace(/[^a-z' -]/g, '').trim();
function checkAnswer(input, form, lemma){
  const a = norm(input), f = norm(form || lemma), l = norm(lemma);
  if (!a) return 'wrong';
  if (a === f) return 'exact';
  if (a === l) return 'form';
  const tol = f.length >= 8 ? 2 : f.length >= 5 ? 1 : 0;
  if (lev(a, f) <= tol || lev(a, l) <= tol) return 'typo';
  return 'wrong';
}

/* ---------- state ---------- */
const DEFAULT = () => ({ v: 1, settings: { newPerDay: 3, target: 0.9, audio: true, remind: false, remindHour: 19 }, cards: {}, custom: [], sentences: [], days: {} });
let S = load();
function load(){
  try { const raw = localStorage.getItem(KEY); if (raw){ const o = JSON.parse(raw); if (o && o.v === 1) return Object.assign(DEFAULT(), o, { settings: Object.assign(DEFAULT().settings, o.settings) }); } }
  catch (e) {}
  return DEFAULT();
}
let saveWarned = false;
function save(){
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch (e) { if (!saveWarned){ saveWarned = true; toast('Progress could not be saved on this device.'); } }
}
const today = () => dayNum();
function ownWords(){ const have = new Set((window.DECK || []).map(x => x.w)); return (S.custom || []).filter(c => !have.has(c.w)); }
function words(){ return (window.DECK || []).concat(ownWords()); }
function byId(id){ return words().find(x => x.w === id); }
function dayRec(d = today()){ return S.days[d] || (S.days[d] = { news: 0, reviews: 0, done: false }); }
function cardOf(id){ return S.cards[id]; }
function introduce(id){
  const t = today();
  const w = byId(id); S.cards[id] = { intro: t, qi: w && w.q && w.q.length ? 1 : 2, m: { s: null, d: null, due: t+1, last: t, reps: 0, lapses: 0 }, p: { s: null, d: null, due: t+1, last: t, reps: 0, lapses: 0 }, used: false };
  dayRec().news++;
  save();
}
function statusOf(id){
  const c = cardOf(id);
  if (!c) return 'new';
  if (c.susp) return 'paused';
  if (c.known) return 'known';
  const mOk = (c.m.s || 0) >= 21, pOk = (c.p.s || 0) >= 21;
  if (mOk && pOk) return 'can use';
  if (mOk) return 'know meaning';
  return 'learning';
}
/* Practice sentences: the q list (never shown in the word entry) first, then the entry examples.
   Each card walks through them in turn, so a sentence only repeats after all have been used. */
function quizPool(w){ return (w.q || []).concat(w.ex); }
function checkExample(w){ return w.q && w.q.length ? w.q[0] : (w.ex[1] || w.ex[0]); }
function nextExample(c, w){
  const pool = quizPool(w);
  if (!c) return pool[Math.floor(Math.random() * pool.length)];
  const i = (c.qi || 0) % pool.length; c.qi = i + 1; return pool[i];
}

/* ---------- session building ---------- */
function dueCards(t = today()){
  const out = [];
  for (const id in S.cards){
    const c = S.cards[id]; if (c.susp || !byId(id)) continue;
    // If both are due, ask only the typed card; gradeCard then settles the meaning card.
    if (c.p.due <= t) out.push({ t: 'p', id });
    else if (c.m.due <= t) out.push({ t: 'm', id });
  }
  return out;
}
function pickNew(n){
  const t = today(), picks = [];
  const recent = new Set(Object.keys(S.cards).filter(id => t - S.cards[id].intro < 3));
  const pool = ownWords().concat(window.DECK || []).filter(w => !S.cards[w.w]);
  // At most one object word (theme Things) a day, so they're spread out among the others.
  let things = Object.keys(S.cards).filter(id => S.cards[id].intro === t && (byId(id) || {}).theme === 'Things').length;
  for (const strict of [true, false]){
    for (const w of pool){
      if (picks.length >= n) break;
      if (picks.includes(w)) continue;
      const clash = (w.near || []).some(x => recent.has(x) || picks.some(p => p.w === x));
      if (clash || (strict && w.theme === 'Things' && things >= 1)) continue;
      picks.push(w); if (w.theme === 'Things') things++;
    }
  }
  return picks;
}
function newLeftToday(){ return Math.max(0, S.settings.newPerDay - dayRec().news); }
function buildQueue(extraNew = 0){
  const reviews = shuffle(dueCards()).map(x => {
    const c = cardOf(x.id), w = byId(x.id);
    if (x.t === 'p' && (c.p.s || 0) >= 7 && (w.near || []).some(n => S.cards[n]) && Math.random() < 0.5) x.t = 'nuance';
    return x;
  });
  for (let i = 1; i < reviews.length; i++) if (reviews[i].id === reviews[i-1].id){ const j = reviews.findIndex((r, k) => k > i && r.id !== reviews[i].id); if (j > 0) [reviews[i], reviews[j]] = [reviews[j], reviews[i]]; }
  const news = pickNew(extraNew || newLeftToday());
  const q = reviews.concat(news.map(w => ({ t: 'intro', id: w.w })), news.map(w => ({ t: 'check', id: w.w, tries: 0 })));
  const useCand = Object.keys(S.cards).find(id => { const c = S.cards[id]; return !c.used && !c.susp && !c.known && byId(id) && c.p.reps - c.p.lapses >= 3 && (c.p.s || 0) >= 7; });
  if (useCand) q.push({ t: 'use', id: useCand });
  const ups = pickUpgrades(new Set(q.map(x => x.id)));
  // Spread through the reviews; with no reviews, after the new words.
  ups.forEach((u, k) => { const at = reviews.length ? Math.round((k + 1) * reviews.length / (ups.length + 1)) + k : q.length; q.splice(at, 0, { t: 'upg', u }); });
  return q;
}

/* ---------- upgrade exercises ----------
   A plain sentence with a phrase to replace by a stronger word. Ungraded practice in producing words in
   new contexts; it prefers sentences whose answers are words you are learning, so it doubles as recall. */
const UPG = () => window.UPGRADES || [];
const UPG_STOP = new Set(['a','an','the','to','my','with','much','by','at','of','up','her','his','about','like','on','in','for','from','out','is','as','themselves']);
function upgParts(u){ const m = u.s.match(/^(.*)\[(.*)\](.*)$/); return m ? [m[1], m[2], m[3]] : [u.s, '', '']; }
// Words of the answer that already appear in the highlighted phrase ("delays" in "make the delays worse") are optional.
function upgKeys(ans, span){ const ctx = new Set(norm(span || '').split(/\s+/)), ks = norm(ans).split(/\s+/).filter(x => x && !UPG_STOP.has(x));
  const core = ks.filter(x => !ctx.has(x)); return core.length ? core : ks; }
const stem = x => x.replace(/(ing|ed|es|s|e|ly)$/, '');
function wordLike(t, k){
  if (t === k) return true;
  const tol = k.length >= 8 ? 2 : k.length >= 5 ? 1 : 0, st = stem(t), sk = stem(k);
  if (lev(t, k) <= tol || st === sk) return true;
  if (t.startsWith(k) && t.length - k.length <= 3) return true;
  return sk.length >= 4 && lev(st, sk) <= tol;
}
function upgMatch(u, input){
  const typed = norm(input).split(/\s+/).filter(Boolean);
  const span = upgParts(u)[1];
  return u.a.findIndex(ans => { const ks = upgKeys(ans, span); return ks.length && ks.every(k => typed.some(t => wordLike(t, k))); });
}
function upgDeck(ans){
  const n = norm(ans), parts = n.split(/\s+/);
  return (window.DECK || []).find(w => { const h = norm(w.w); return h.includes(' ') ? n.includes(h) : parts.some(x => x === h || stem(x) === stem(h)); });
}
function upgFill(pre, txt, post){ return pre ? pre + txt + post : txt.charAt(0).toUpperCase() + txt.slice(1) + post; }
function pickUpgrades(skip){
  skip = skip || new Set(dueCards().map(x => x.id).concat(pickNew(newLeftToday()).map(w => w.w)));
  const per = S.settings.upgPerDay == null ? 2 : S.settings.upgPerDay, t = today();
  const U = S.upg || (S.upg = { seen: {}, day: 0, n: 0 });
  const need = per - (U.day === t ? U.n : 0);
  if (need <= 0 || !UPG().length) return [];
  const rel = u => u.a.some(a => { const w = upgDeck(a), c = w && S.cards[w.w]; return c && !c.susp; });
  // Skip sentences whose answer is a word due or new in this session: they would give the answer away.
  const cands = UPG().map((u, i) => ({ i, u, seen: U.seen[u.s] != null ? U.seen[u.s] : -1e9, rel: rel(u), r: Math.random() }))
    .filter(c => !c.u.a.some(a => { const w = upgDeck(a); return w && skip.has(w.w); }));
  let pool = cands.filter(c => t - c.seen >= 21); if (!pool.length) pool = cands;
  pool.sort((x, y) => (y.rel - x.rel) || (x.seen - y.seen) || (x.r - y.r));
  return pool.slice(0, need).map(c => c.i);
}
function tUpgrade(task){
  const D = sess.data, u = UPG()[task.u];
  if (!u) return advance();
  const [pre, span, post] = upgParts(u), done = D.done;
  // Hints point at the best answer: your own word if one fits, else the first option.
  const ti = Math.max(0, u.a.findIndex(a => { const w = upgDeck(a); return w && S.cards[w.w]; }));
  const tgt = u.a[ti], key = upgKeys(tgt, span)[0] || norm(tgt), at = Math.max(0, norm(tgt).indexOf(key));
  const maxHint = Math.min(2, Math.max(1, key.length - 2)), hint = D.hint || 0;
  const shown = hint ? tgt.slice(0, at + hint) + '…' : '';
  const hit = done && D.ans ? upgMatch(u, D.ans) : -1;
  const ideas = u.a.map((a, i) => { const w = upgDeck(a), c = w && S.cards[w.w];
    return `<li${i === hit ? ' class="hit"' : ''}><b>${esc(a)}</b>${w ? ` <span class="muted small">· ${esc(w.def)}</span>${c ? ' <span class="tag ok">your word</span>' : ''}` : ''}</li>`; }).join('');
  $('#view').innerHTML = `<div class="kind">Upgrade it</div>
    <p class="small muted">Swap the highlighted words for one sharper, more precise word or phrase.</p>
    <div class="ctx">${esc(pre)}<mark class="up">${esc(span)}</mark>${esc(post)}</div>
    ${done ? `
      ${D.ans ? (hit >= 0 ? `<div class="fb ok">${hint ? 'Got it, with a hint.' : 'Nice, that works.'}</div>` : `<div class="fb">Not one of my suggestions. It may still work: compare below.</div>`)
        + `<div class="card small"><b>Yours:</b> ${esc(upgFill(pre, D.ans, post))}</div>` : ''}
      <div class="card"><b>Stronger options</b><ul class="ideas">${ideas}</ul>
        <p class="small" style="margin:8px 0 0"><b>For example:</b> ${esc(upgFill(pre, u.a[hit >= 0 ? hit : 0], post))}</p>
        ${u.m ? `<p class="small" style="margin:6px 0 0"><b>Going further:</b> ${esc(u.m)}</p>` : ''}</div>
      <div class="actions" style="display:flex;gap:10px;flex-wrap:wrap">${D.ans && hit < 0 ? '<button class="btn ghost" id="keep">Save for feedback</button>' : ''}<button class="btn" style="flex:1" id="next">Continue</button></div>`
    : `<input type="text" id="ans" placeholder="Your word or phrase" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(D.typed || '')}">
      ${shown ? `<p class="small muted" style="margin:-4px 0 10px">${(u.a.length > 1 ? 'One option' : 'The answer') + ' starts with "' + esc(shown) + '"'}</p>` : ''}
      <div class="actions" style="display:flex;gap:10px"><button class="btn ghost" id="ideas">${hint >= maxHint ? 'Show options' : hint ? 'First 2 letters' : 'First letter'}</button><button class="btn" style="flex:1" id="chk">Check</button></div>`}`;
  if (!done){
    const a = $('#ans'); a.oninput = () => { D.typed = a.value; };
    const check = () => { const v = a.value.trim(); if (!v){ a.focus(); return; } D.ans = v; D.done = true; renderSession(); };
    $('#chk').onclick = check; a.onkeydown = e => { if (e.key === 'Enter') check(); };
    $('#ideas').onclick = () => { if (hint >= maxHint) D.done = true; else D.hint = hint + 1; renderSession(); };
  } else {
    const finish = () => { snap(); const U = S.upg, t = today(); if (U.day !== t){ U.day = t; U.n = 0; } U.n++; U.seen[u.s] = t; save(); advance(); };
    $('#next').onclick = finish;
    const k = $('#keep'); if (k) k.onclick = () => { S.sentences.unshift({ w: 'upgrade', text: upgFill(pre, D.ans, post) + '  (was: ' + pre + span + post + ')', ok: false, day: today(), at: Date.now() }); save(); toast('Saved to My sentences'); finish(); };
  }
}

/* ---------- views ---------- */
let tab = 'home', sess = null, undoSnap = null;
const ICONS = {
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 11l8-7 8 7v9H4z"/></svg>',
  words: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 4h11a3 3 0 013 3v13H8a3 3 0 01-3-3z"/><path d="M5 17a3 3 0 013-3h11"/></svg>',
  sentences: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 5h16v11H9l-5 4z"/></svg>',
  settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/></svg>'
};
const TABS = [['home','Today'],['words','Words'],['sentences','My sentences'],['settings','Settings']];
function render(){
  if (sess) return renderSession();
  $('#top').innerHTML = `<h1>${tab === 'home' ? 'Verba' : TABS.find(t => t[0] === tab)[1]}</h1>`;
  $('#tabs').hidden = false;
  $('#tabs').innerHTML = TABS.map(([k, l]) => `<button data-tab="${k}" ${k === tab ? 'aria-current="page"' : ''}>${ICONS[k]}${l}</button>`).join('');
  ({ home: renderHome, words: renderWords, sentences: renderSentences, settings: renderSettings })[tab]();
  $('#view').scrollTop = 0;
}
function streak(){
  const t = today(); let n = 0, gap = 0;
  for (let d = t; d > t - 3650; d--){
    const done = S.days[d] && S.days[d].done;
    if (done){ n++; gap = 0; }
    else if (d !== t){ gap++; if (gap > 1) break; }
  }
  return n;
}
function renderHome(){
  const due = dueCards().length, nl = Math.min(newLeftToday(), pickNew(99).length), up = due + nl ? pickUpgrades().length : 0;
  const all = words(), st = all.map(w => statusOf(w.w));
  const learning = st.filter(s => s === 'learning').length, meaning = st.filter(s => s === 'know meaning').length, use = st.filter(s => s === 'can use' || s === 'known').length;
  const t = today(), fc = [...Array(7)].map((_, i) => { let n = 0; for (const id in S.cards){ const c = S.cards[id]; if (c.susp) continue; for (const k of ['m','p']) if ((i === 0 ? c[k].due <= t : c[k].due === t+i)) n++; } return n; });
  const max = Math.max(1, ...fc), labels = ['Today','Tmrw'].concat([...Array(5)].map((_, i) => new Date(Date.now() + (i+2)*864e5).toLocaleDateString(undefined, { weekday: 'short' })));
  const anything = due + nl > 0, rec = S.days[t];
  $('#view').innerHTML = `
  <div class="hero">
    ${anything ? `<div class="big">${Math.max(1, Math.round((due*12 + nl*90 + up*35)/60))} min</div><p>${due} review${due === 1 ? '' : 's'} and ${nl} new word${nl === 1 ? '' : 's'} waiting today${up ? `, plus ${up} upgrade${up === 1 ? '' : 's'}` : ''}</p>
      <p style="margin-top:14px"><button class="btn hi wide" id="start">Start session</button></p>`
    : `<div class="big">Done</div><p>${rec && rec.done ? 'Nothing left for today. Come back tomorrow: sleep helps new words settle.' : 'Nothing is due right now.'}</p>
      ${pickNew(1).length ? `<p style="margin-top:14px"><button class="btn ghost wide" id="extra" style="background:rgba(255,255,255,.15);color:#fff">Learn ${S.settings.newPerDay} extra words</button></p>` : ''}`}
  </div>
  ${newsHTML()}
  <div class="stats">
    <div class="stat"><b>${learning}</b><span>learning</span></div>
    <div class="stat"><b>${meaning}</b><span>know the meaning</span></div>
    <div class="stat"><b>${use}</b><span>can use</span></div>
  </div>
  <p class="small muted">${streak() ? `<b style="color:var(--ink)">${streak()}-day streak.</b> One missed day won't break it.` : 'Do a session each day to start a streak. One missed day never breaks it.'} ${all.length - Object.keys(S.cards).length} words not started yet.</p>
  <h2>Reviews coming up</h2>
  <div class="fc">${fc.map((n, i) => `<div><em>${n}</em><i style="height:${Math.round(n/max*70)}%"></i>${labels[i]}</div>`).join('')}</div>
  <h2>How it works</h2>
  <p class="small muted">Each word has two cards: recall its meaning, and produce the word yourself. Words come back just before you're likely to forget them, at growing gaps: next day, then about 4 days, 2–3 weeks, 2 months and so on. Missed words come back sooner.</p>`;
  const b = $('#start'); if (b) b.onclick = () => startSession();
  const e = $('#extra'); if (e) e.onclick = () => startSession(S.settings.newPerDay);
  const nk = $('#newsok'); if (nk) nk.onclick = () => { S.news = []; save(); renderHome(); };
}

/* ---------- session ---------- */
function startSession(extra = 0){
  const q = buildQueue(extra);
  if (!q.length){ toast('Nothing to study right now.'); return; }
  sess = { q, i: 0, total: q.length, stage: 0, data: {}, stats: { reviews: 0, right: 0, news: 0 } };
  undoSnap = null;
  render();
}
function endSession(){
  const rec = dayRec(); rec.done = dueCards().length === 0; save(); syncMeta();
  const st = sess.stats; sess = null;
  $('#tabs').hidden = false;
  $('#top').innerHTML = '<h1>Session complete</h1>';
  $('#view').innerHTML = `<div class="done"><div class="big">${st.reviews ? Math.round(st.right / st.reviews * 100) + '%' : 'Done'}</div>
    <p>${st.reviews} review${st.reviews === 1 ? '' : 's'}${st.news ? ` · ${st.news} new word${st.news === 1 ? '' : 's'}` : ''}${st.reviews ? ' · recalled on first try' : ''}</p>
    <p class="muted small">Words you just learned come back tomorrow.</p>
    <p><button class="btn" id="home">Back to today</button></p></div>`;
  $('#tabs').innerHTML = TABS.map(([k, l]) => `<button data-tab="${k}">${ICONS[k]}${l}</button>`).join('');
  $('#home').onclick = () => { tab = 'home'; render(); };
}
function snap(){ undoSnap = { S: JSON.stringify(S), sess: JSON.stringify(sess) }; }
function undo(){ if (!undoSnap) return; S = JSON.parse(undoSnap.S); sess = JSON.parse(undoSnap.sess); undoSnap = null; save(); render(); }
function advance(){ sess.i++; sess.stage = 0; sess.data = {}; if (sess.i >= sess.q.length) return endSession(); render(); }
function requeue(task, gap = 3){ const at = Math.min(sess.q.length, sess.i + 1 + gap); sess.q.splice(at, 0, Object.assign({}, task, { again: (task.again || 0) + 1 })); sess.total++; }
function gradeCard(id, k, g){
  const c = cardOf(id), t = today(), cc = c[k];
  if (cc.gradedOn === t) return;
  const n = schedule(cc, g, t, S.settings.target, true);
  Object.assign(cc, { s: n.s, d: n.d, last: t, due: t + n.iv, reps: cc.reps + 1, lapses: cc.lapses + (g === 1 ? 1 : 0), gradedOn: t });
  if (k === 'p') settleMeaning(c, g, t);
  dayRec().reviews++; sess.stats.reviews++; if (g > 1) sess.stats.right++;
  save();
}
/* Producing the word from a sentence, without seeing its meaning first, shows you know the meaning too
   (productive recall is the harder skill), so a due meaning card is counted as reviewed.
   Otherwise it waits until tomorrow, so the same word never comes up twice in one session. */
function settleMeaning(c, g, t){
  const m = c.m; if (m.due > t || m.gradedOn === t) return;
  const sawMeaning = sess && sess.data && sess.data.defShown;
  if (g >= 2.5 && !sawMeaning){ const n = schedule(m, g, t, S.settings.target, true); Object.assign(m, { s: n.s, d: n.d, last: t, due: t + n.iv, reps: m.reps + 1, gradedOn: t }); }
  else m.due = t + 1;
}
function previewIv(id, k, g){ const c = cardOf(id)[k]; if (c.gradedOn === today()) return null; return schedule(c, g, today(), S.settings.target, false).iv; }

function sayBtn(w){ return ((NATIVE || 'speechSynthesis' in window) && S.settings.audio) ? `<button type="button" data-say="${esc(w.w)}" aria-label="Hear ${esc(w.w)}">&#9654; Hear it</button>` : ''; }
function speak(text){
  if (NATIVE){ try { NATIVE.speak(text); } catch (e) {} return; }
  try { const u = new SpeechSynthesisUtterance(text); const v = speechSynthesis.getVoices().find(v => /^en(-|_)(US|GB)/i.test(v.lang)); if (v) u.voice = v; u.lang = v ? v.lang : 'en-US'; u.rate = 0.9; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch (e) {}
}
function entryHTML(w, opts = {}){
  const near = (w.near || []).filter(n => opts.all || S.cards[n] || opts.showVs);
  return `<div class="entry">
    ${opts.head ? `<div class="word">${esc(w.w)}</div>` : ''}
    <div class="say"><span>${esc(w.pos || '')}${w.say ? ' · ' + esc(w.say) : ''}</span>${sayBtn(w)}</div>
    <div class="def">${esc(w.def)}</div>
    ${w.syn && w.syn.length ? `<div class="syn"><b>Synonyms</b> ${w.syn.map(esc).join(' · ')}</div>` : ''}
    <ul>${w.ex.map(e => `<li>${hl(e)}</li>`).join('')}</ul>
    ${w.col && w.col.length ? `<div class="note"><b>Often used with</b></div><div class="chips">${w.col.map(c => `<span>${esc(c)}</span>`).join('')}</div>` : ''}
    ${w.tone ? `<div class="note"><b>Tone and usage</b>${esc(w.tone)}</div>` : ''}
    ${w.vs && near.length ? `<div class="note"><b>Compared with ${esc(near.join(', '))}</b>${esc(w.vs)}</div>` : ''}
    ${w.trap ? `<div class="note"><b>Watch out</b>${esc(w.trap)}</div>` : ''}
    ${w.origin ? `<div class="note"><b>Origin</b>${esc(w.origin)}</div>` : ''}
    ${w.by ? `<div class="note"><b>Shared by</b>${esc(w.by)}</div>` : ''}
  </div>`;
}
function distractors(w, n){
  const others = shuffle(words().filter(x => x.w !== w.w && x.def !== w.def));
  const thing = x => x.theme === 'Things', pos = x => (x.pos || '').split(' ')[0];
  // Objects are compared with objects, and abstract words with abstract words, so no option stands out.
  const rank = x => (thing(x) === thing(w) ? 0 : 2) + (pos(x) === pos(w) ? 0 : 1);
  return others.sort((a, b) => rank(a) - rank(b)).slice(0, n);
}

function renderSession(){
  const task = sess.q[sess.i], w = task.t === 'upg' ? null : byId(task.id);
  if (!w && task.t !== 'upg'){ return advance(); }
  $('#tabs').hidden = true;
  $('#top').innerHTML = `<button class="iconbtn" id="quit" aria-label="End session"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    <div class="bar" role="progressbar" aria-valuenow="${sess.i}" aria-valuemax="${sess.total}"><i style="width:${Math.round(sess.i / sess.total * 100)}%"></i></div>
    <button class="iconbtn" id="undo" aria-label="Undo last answer" ${undoSnap ? '' : 'disabled'}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M9 7L4 12l5 5"/><path d="M4 12h10a6 6 0 010 12"/></svg></button>`;
  $('#quit').onclick = () => { save(); sess = null; render(); };
  $('#undo').onclick = undo;
  ({ intro: tIntro, check: tCheck, m: tMeaning, p: tProduce, nuance: tNuance, use: tUse, upg: tUpgrade })[task.t](task, w);
  $('#view').scrollTop = 0;
}

/* New word: guess first, then the full entry. */
function tIntro(task, w){
  const D = sess.data;
  if (!D.opts){ D.opts = shuffle([w].concat(distractors(w, 3))); D.ex = w.ex[0]; }
  const picked = D.pick != null;
  $('#view').innerHTML = `<div class="kind">New word · guess first</div>
    <div class="word">${esc(w.w)}</div>
    <div class="say"><span>${esc(w.pos || '')}${w.say ? ' · ' + esc(w.say) : ''}</span>${sayBtn(w)}</div>
    <div class="ctx">${hl(D.ex)}</div>
    ${picked ? '' : '<p class="small muted">What do you think it means? A wrong guess still helps you remember.</p>'}
    <div class="opts">${D.opts.map((o, i) => `<button class="opt ${picked ? (o.w === w.w ? 'right' : i === D.pick ? 'wrong' : '') : ''}" data-i="${i}" ${picked ? 'disabled' : ''}>${esc(o.def)}</button>`).join('')}
      ${picked ? '' : `<button class="opt" data-i="-1">I have no idea</button>`}</div>
    ${picked ? `<div class="fb ${D.opts[D.pick] && D.opts[D.pick].w === w.w ? 'ok">Good guess!' : 'no">Now you know. Guessing first helps it stick.'}</div>
      ${entryHTML(w)}
      <p class="small muted">Say the word and one example out loud: it helps memory.</p>
      <div class="actions"><button class="btn wide" id="next">Got it</button></div>` : ''}`;
  document.querySelectorAll('.opt[data-i]').forEach(b => b.onclick = () => { D.pick = +b.dataset.i; renderSession(); });
  const n = $('#next'); if (n) n.onclick = () => { snap(); introduce(w.w); sess.stats.news++; advance(); };
}

/* Typed cloze shared by the same-session check and production reviews. */
function clozeView(task, w, label, onDone){
  const D = sess.data;
  if (!D.ex){ const c = cardOf(w.w); D.ex = task.t === 'check' ? checkExample(w) : nextExample(c, w); if (c) save(); }
  const form = formIn(D.ex) || w.w, shown = form.slice(0, D.hint || 0);
  const maxHint = Math.min(2, Math.max(1, form.length - 2)); // always leave at least 2 letters to recall
  const gapped = esc(D.ex).replace(/\{[^}]*\}/, `<span class="gap">${shown ? esc(shown) + '…' : '?'}</span>`);
  if (!D.t0) D.t0 = Date.now();
  if (D.defShown && !D.cue){ D.cue = cueDef(w, cardOf(w.w)); save(); }
  const showDef = D.defShown || D.res;
  $('#view').innerHTML = `<div class="kind">${label}</div>
    <div class="ctx">${gapped}</div>
    <p class="small muted" style="margin-top:-6px">${esc(w.pos || 'word')} · ${form.length} letters${shown ? ', starts with "' + esc(shown) + '"' : ''}</p>
    ${showDef && !D.res ? `<div class="card"><span class="small muted">Meaning</span><div class="def" style="margin:2px 0 0">${esc(D.cue || w.def)}</div></div>` : ''}
    <form id="f" autocomplete="off"><input type="text" id="ans" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="done" placeholder="Type the missing word" aria-label="Your answer" ${D.res ? 'disabled' : ''} value="${esc(D.val || '')}"></form>
    ${D.res ? '' : `<div class="actions" style="display:flex;gap:10px"><button class="btn ghost" id="hint" ${(D.hint || 0) >= maxHint ? 'disabled' : ''}>${!D.defShown ? 'Show meaning' : (D.hint || 0) === 0 ? 'First letter' : 'First 2 letters'}</button><button class="btn" style="flex:1" id="chk">Check</button></div>`}
    <div id="out"></div>`;
  const inp = $('#ans');
  if (!D.res){
    setTimeout(() => inp.focus(), 50);
    const go = e => { e && e.preventDefault(); D.val = inp.value; D.ms = Date.now() - D.t0; D.res = checkAnswer(inp.value, form, w.w); renderSession(); };
    $('#f').onsubmit = go; $('#chk').onclick = go;
    $('#hint').onclick = () => { if (D.defShown) D.hint = Math.min(maxHint, (D.hint || 0) + 1); else D.defShown = true; D.val = inp.value; renderSession(); };
    return;
  }
  const ok = D.res !== 'wrong';
  const msg = { exact: 'Correct!', form: `Right word. In this sentence the form is "${esc(form)}".`, typo: 'Almost! Counted as correct. Check the spelling:', wrong: `The answer is "${esc(form)}".` }[D.res];
  const spellTarget = lev(norm(D.val || ''), norm(form)) <= lev(norm(D.val || ''), norm(w.w)) ? form : w.w;
  $('#out').innerHTML = `<div class="fb ${ok ? 'ok' : 'no'}">${msg}</div>${D.res === 'typo' ? spellHTML(D.val || '', spellTarget) : ''}${onDone(ok)}`;
  $('#out').insertAdjacentHTML('beforeend', `<div class="ctx">${hl(D.ex)}</div>` + entryHTML(w, { head: false }));
  bindOut(task, w, ok);
}
let bindOut = () => {};

function tCheck(task, w){
  bindOut = (task, w, ok) => { $('#next').onclick = () => { if (!ok && (task.tries || 0) < 1){ requeue(Object.assign({}, task, { tries: (task.tries || 0) + 1 }), 2); } advance(); }; };
  clozeView(task, w, 'Quick check · new word', ok => `<div class="actions"><button class="btn wide" id="next">Continue</button></div>`);
}

function gradeButtons(id, k, set){
  const L = { 1: ['Again', 'again'], 2: ['Hard', ''], 3: ['Good', 'good'], 4: ['Easy', ''] };
  return `<div class="grades ${set.length === 3 ? 'three' : ''}">${set.map(g => { const iv = previewIv(id, k, g); return `<button class="${L[g][1]}" data-g="${g}">${L[g][0]}${iv != null ? `<small>${fmtIv(iv)}</small>` : ''}</button>`; }).join('')}</div>`;
}
function bindGrades(task, k){
  document.querySelectorAll('.grades button').forEach(b => b.onclick = () => {
    const g = +b.dataset.g; snap(); gradeCard(task.id, k, g);
    if (g === 1 && (task.again || 0) < 3) requeue(task);
    advance();
  });
}

/* Quizzes show a reworded definition (w.alt), rotating per word, so you recall the meaning rather than
   recognise familiar wording. The word card keeps the main definition. */
function cueDef(w, c){
  if (!w.alt || !w.alt.length) return w.def;
  if (!c) return w.alt[Math.floor(Math.random() * w.alt.length)];
  const i = (c.di || 0) % w.alt.length; c.di = i + 1; return w.alt[i];
}
function meaningOptions(w){
  const near = (w.near || []).filter(n => S.cards[n]).map(byId).filter(Boolean); // look-alikes make it a real test
  return shuffle([w].concat(near.slice(0, 2), distractors(w, 3).filter(x => !near.includes(x))).slice(0, 4));
}
function tMeaning(task, w){
  const D = sess.data, c = cardOf(w.w);
  if (!D.ex){ D.ex = nextExample(c, w); save(); }
  if (autoGrading()){
    if (!D.opts){ D.opts = shuffle(meaningOptions(w)); D.optText = D.opts.map(o => o.w === w.w ? cueDef(w, c) : cueDef(o)); save(); }
    const picked = D.pick != null, right = picked && D.opts[D.pick] && D.opts[D.pick].w === w.w, g = right ? 3 : 1;
    $('#view').innerHTML = `<div class="kind">${task.again ? 'Once more' : 'What does it mean?'}</div>
      <div class="word">${esc(w.w)}</div>
      <div class="ctx">${hl(D.ex)}</div>
      ${!D.shown ? `<p class="small muted">Say the meaning to yourself first, then pick it.</p><div class="actions"><button class="btn wide" id="show">Show options</button></div>`
      : `<div class="opts">${D.opts.map((o, i) => `<button class="opt ${picked ? (o.w === w.w ? 'right' : i === D.pick ? 'wrong' : '') : ''}" data-i="${i}" ${picked ? 'disabled' : ''}>${esc(D.optText[i])}</button>`).join('')}
        ${picked ? '' : '<button class="opt" data-i="-1">I don\'t know</button>'}</div>
        ${picked ? `<div class="fb ${right ? 'ok">Right.' : 'no">Not this time.'}</div>${autoNext(w.w, 'm', g)}<div class="actions"><button class="btn wide" id="next">Continue</button></div>${entryHTML(w)}` : ''}`}`;
    if (!D.shown) $('#show').onclick = () => { D.shown = true; renderSession(); };
    document.querySelectorAll('.opt[data-i]').forEach(b => b.onclick = () => { D.pick = +b.dataset.i; renderSession(); });
    const n = $('#next'); if (n) n.onclick = () => { snap(); gradeCard(w.w, 'm', g); if (g === 1 && (task.again || 0) < 3) requeue(task); advance(); };
    return;
  }
  $('#view').innerHTML = `<div class="kind">${task.again ? 'Once more' : 'What does it mean?'}</div>
    <div class="word">${esc(w.w)}</div>
    <div class="ctx">${hl(D.ex)}</div>
    ${D.shown ? entryHTML(w) + `<p class="small muted">How well did you recall the meaning?</p><div class="actions">${gradeButtons(w.w, 'm', [1,2,3,4])}</div>`
      : `<p class="small muted">Say the meaning to yourself, then check.</p><div class="actions"><button class="btn wide" id="show">Show meaning</button></div>`}`;
  if (!D.shown) $('#show').onclick = () => { D.shown = true; renderSession(); };
  else bindGrades(task, 'm');
}

/* Automatic grading (default). Instead of asking how an answer felt, the grade comes from what happened:
   wrong = Again; right with a hint or a spelling slip = Hard; right = Good; right, exact and quick on a word
   already reviewed before = Easy. FSRS then sets the next review from this and the word's whole history. */
const autoGrading = () => !S.settings.selfGrade;
function autoGradeTyped(w, D){
  if (D.res === 'wrong') return 1;
  if (D.res === 'typo') return 2;
  // Hints cost a little each, on a sliding scale between Good (3) and Hard (2): meaning, then 1 letter, then 2 letters.
  if (D.defShown || D.hint) return [2.75, 2.5, 2.25][Math.min(2, D.hint || 0)];
  const plain = (D.ex || '').replace(/[{}]/g, ''), form = formIn(D.ex) || w.w, c = cardOf(w.w);
  const quick = D.ms != null && D.ms <= 3000 + 60 * plain.length + 300 * form.length;
  return (D.res === 'exact' && quick && c && c.p.reps >= 2) ? 4 : 3;
}
function autoNext(id, k, g, why){
  const iv = previewIv(id, k, g); why = why || (g === 2.75 ? 'Recalled with the meaning as a hint' : g % 1 ? 'Recalled with letter hints' : { 1: 'Missed', 2: 'Recalled with some help', 3: 'Recalled', 4: 'Recalled quickly' }[g]);
  return `<p class="small muted">${why}. ${iv == null ? 'Already reviewed today.' : 'Next review ' + (iv <= 1 ? 'tomorrow' : 'in ' + fmtIv(iv)) + '.'}</p>` + masteryBar(id, k, g);
}
/* How well a word is learned: how long each card's memory lasts (its stability), on a log scale where
   about a year counts as fully learned. The word's score averages the meaning and typed cards. */
const STAGES = [[25, 'New'], [45, 'Learning'], [65, 'Familiar'], [85, 'Strong'], [101, 'Mastered']];
const pctOf = s => s ? Math.min(100, Math.round(Math.log(1 + s) / Math.log(366) * 100)) : 0;
function mastery(c){ return c ? Math.round((pctOf(c.m.s) + pctOf(c.p.s)) / 2) : 0; }
function masteryBar(id, k, g){
  const c = cardOf(id); if (!c) return '';
  const before = mastery(c), t = today(), cc = c[k], n = cc.gradedOn === t ? null : schedule(cc, g, t, S.settings.target, false);
  const after = { m: Object.assign({}, c.m), p: Object.assign({}, c.p) };
  if (n) after[k].s = n.s;
  if (n && k === 'p' && g >= 2.5 && !(sess && sess.data.defShown) && c.m.due <= t && c.m.gradedOn !== t) after.m.s = schedule(c.m, g, t, S.settings.target, false).s;
  const a = mastery(after), lo = Math.min(a, before), hi = Math.max(a, before), stage = STAGES.find(x => a < x[0])[1];
  return `<div class="mast" aria-label="How well you know this word: ${a}%"><div class="mtop"><span>How well you know it</span><b>${stage} · ${a}%${a !== before ? ` <em class="${a > before ? 'up' : 'down'}">${a > before ? '+' : '−'}${hi - lo}</em>` : ''}</b></div>
    <div class="mtrack"><i style="width:${lo}%"></i>${hi > lo ? `<i class="${a > before ? 'gain' : 'loss'}" style="width:${hi - lo}%"></i>` : ''}</div></div>`;
}
function tProduce(task, w){
  bindOut = (task, w, ok) => {
    if (ok && autoGrading()){ $('#next').onclick = () => { snap(); gradeCard(w.w, 'p', autoGradeTyped(w, sess.data)); advance(); }; return; }
    if (ok) return bindGrades(task, 'p');
    $('#again').onclick = () => { snap(); gradeCard(w.w, 'p', 1); if ((task.again || 0) < 3) requeue(task); advance(); };
    $('#mine').onclick = () => { snap(); gradeCard(w.w, 'p', 3); advance(); };
  };
  clozeView(task, w, task.again ? 'Once more · type the word' : 'Type the word', ok => {
    const D = sess.data;
    if (ok && autoGrading()) return autoNext(w.w, 'p', autoGradeTyped(w, D), D.res === 'typo' && !D.defShown && !D.hint ? 'Recalled, with a spelling slip' : null) + `<div class="actions"><button class="btn wide" id="next">Continue</button></div>`;
    if (ok) return `<p class="small muted">How did that feel?</p><div class="actions">${gradeButtons(w.w, 'p', (D.hint || D.defShown) ? [2,3] : [2,3,4])}</div>`;
    return (autoGrading() ? masteryBar(w.w, 'p', 1) : '') + `<div class="actions" style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn wide" id="again">Continue</button><button class="link" id="mine">I was right, count it</button></div>`;
  });
}

function tNuance(task, w){
  const D = sess.data, c = cardOf(w.w);
  if (!D.opts){
    D.ex = nextExample(c, w); save();
    let o = (w.near || []).filter(n => S.cards[n]).map(byId).filter(Boolean);
    if (o.length < 2) o = o.concat(distractors(w, 3).filter(x => !o.includes(x))).slice(0, 2);
    D.opts = shuffle([w].concat(o.slice(0, 3)));
  }
  const picked = D.pick != null, right = picked && D.opts[D.pick].w === w.w;
  const gapped = esc(D.ex).replace(/\{[^}]*\}/, '<span class="gap">?</span>');
  $('#view').innerHTML = `<div class="kind">Which word fits best?</div>
    <div class="ctx">${picked ? hl(D.ex) : gapped}</div>
    <div class="opts">${D.opts.map((o, i) => `<button class="opt ${picked ? (o.w === w.w ? 'right' : i === D.pick ? 'wrong' : '') : ''}" data-i="${i}" ${picked ? 'disabled' : ''}><b>${esc(o.w)}</b>${picked ? ` <span class="muted small">· ${esc(o.def)}</span>` : ''}</button>`).join('')}</div>
    ${picked ? `<div class="fb ${right ? 'ok">Right.' : 'no">Not quite.'}</div>${masteryBar(w.w, 'p', right ? 3 : 2)}${w.vs ? `<div class="card small"><b>The difference:</b> ${esc(w.vs)}</div>` : ''}
      <div class="actions"><button class="btn wide" id="next">Continue</button></div>` : ''}`;
  document.querySelectorAll('.opt').forEach(b => b.onclick = () => { D.pick = +b.dataset.i; renderSession(); });
  const n = $('#next'); if (n) n.onclick = () => { snap(); gradeCard(w.w, 'p', right ? 3 : 2); advance(); };
}

function tUse(task, w){
  const D = sess.data;
  $('#view').innerHTML = `<div class="kind">Use it</div>
    <div class="word">${esc(w.w)}</div>
    ${D.checked ? '' : D.showDef ? `<div class="def">${esc(cueDef(w))}</div>` : '<p><button class="link small" id="sdef">Show meaning</button></p>'}
    <p class="small muted">Write a sentence of your own, ideally about your work or life. Try one of these pairings: ${(w.col || []).slice(0, 3).map(esc).join('; ')}.</p>
    <textarea id="txt" placeholder="Your sentence" ${D.checked ? 'disabled' : ''}>${esc(D.txt || '')}</textarea>
    ${D.checked ? `<div class="card small">Compare with the examples and usage notes below. Does yours sound natural?</div>${entryHTML(w)}
      <div class="actions" style="display:flex;gap:10px"><button class="btn ghost" style="flex:1" data-ok="0">Not sure</button><button class="btn" style="flex:1" data-ok="1">Looks right</button></div>`
      : `<div class="actions" style="display:flex;gap:10px"><button class="btn ghost" id="skip">Skip</button><button class="btn" style="flex:1" id="chk">Compare</button></div>`}`;
  if (!D.checked){
    $('#chk').onclick = () => { const v = $('#txt').value.trim(); if (!v){ $('#txt').focus(); return; } D.txt = v; D.checked = true; renderSession(); };
    const sd = $('#sdef'); if (sd) sd.onclick = () => { D.txt = $('#txt').value; D.showDef = true; renderSession(); };
    $('#skip').onclick = () => advance();
  } else document.querySelectorAll('[data-ok]').forEach(b => b.onclick = () => {
    snap(); S.sentences.unshift({ w: w.w, text: D.txt, ok: b.dataset.ok === '1', day: today(), at: Date.now() }); cardOf(w.w).used = true; save();
    toast('Saved to My sentences'); advance();
  });
}

/* ---------- words tab ---------- */
let wFilter = 'all', wSearch = '';
function renderWords(){
  const F = [['all','All'],['learning','Learning'],['new','Not started'],['strong','Known']];
  $('#view').innerHTML = `<input type="text" id="q" placeholder="Search words" aria-label="Search words" value="${esc(wSearch)}">
    <div class="seg">${F.map(([k, l]) => `<button data-f="${k}" aria-pressed="${wFilter === k}">${l}</button>`).join('')}</div>
    <div id="list"></div>
    <p><button class="btn ghost wide" id="add">Add a word you came across</button></p>
    <p class="small muted">Word bank ${esc(window.DECK_VERSION || '')}</p>`;
  const list = () => {
    const t = today(), q = wSearch.toLowerCase();
    const rows = words().filter(w => !q || w.w.toLowerCase().includes(q) || w.def.toLowerCase().includes(q)).map(w => ({ w, st: statusOf(w.w), c: cardOf(w.w) }))
      .filter(r => wFilter === 'all' || (wFilter === 'new' && r.st === 'new') || (wFilter === 'learning' && (r.st === 'learning' || r.st === 'know meaning')) || (wFilter === 'strong' && (r.st === 'can use' || r.st === 'known')));
    $('#list').innerHTML = rows.length ? rows.map(r => {
      const nd = r.c && !r.c.susp ? Math.min(r.c.m.due, r.c.p.due) - t : null;
      const cls = { 'new': 'new', learning: 'lrn', 'know meaning': 'lrn', 'can use': 'ok', known: 'ok' }[r.st] || '';
      return `<button class="row" data-w="${esc(r.w.w)}"><span class="w">${esc(r.w.w)}</span>${nd != null ? `<span class="small muted">${nd <= 0 ? 'due' : 'in ' + fmtIv(nd)}</span>` : ''}<span class="tag ${cls}">${esc(r.st)}</span></button>`;
    }).join('') : '<p class="muted">No words match.</p>';
    document.querySelectorAll('.row[data-w]').forEach(b => b.onclick = () => wordSheet(b.dataset.w));
  };
  $('#q').oninput = e => { wSearch = e.target.value; list(); };
  document.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { wFilter = b.dataset.f; renderWords(); });
  $('#add').onclick = addWordSheet;
  list();
}
function wordSheet(id){
  const w = byId(id), c = cardOf(id), t = today();
  const info = c ? `<p class="small muted">Meaning: next ${c.m.due <= t ? 'today' : 'in ' + fmtIv(c.m.due - t)} · Typing it: next ${c.p.due <= t ? 'today' : 'in ' + fmtIv(c.p.due - t)} · ${c.m.reps + c.p.reps} reviews, ${c.m.lapses + c.p.lapses} missed</p>` : '<p class="small muted">Not started yet.</p>';
  sheet(`<div class="word">${esc(w.w)}</div>${info}${w.custom ? shareStatus(w) : ''}${entryHTML(w, { all: true })}
    <div class="btns">
      ${!c ? '<button class="btn" data-a="next">Learn it next</button>' : ''}
      ${!c || !c.known ? '<button class="btn ghost" data-a="known">I already know it</button>' : ''}
      ${c ? `<button class="btn ghost" data-a="susp">${c.susp ? 'Resume' : 'Pause'}</button><button class="btn ghost" data-a="reset">Reset progress</button>` : ''}
      ${w.custom && shareOn() && !w.share ? '<button class="btn ghost" data-a="share">Share with the group</button>' : ''}
      ${w.custom ? '<button class="btn ghost" data-a="del">Delete word</button>' : ''}
      <button class="btn ghost" data-a="close">Close</button></div>`, a => {
    if (a === 'next'){ const d = window.DECK, i = d.findIndex(x => x.w === id); if (i > 0){ d.unshift(d.splice(i, 1)[0]); } S.priority = id; save(); toast(`"${id}" will be your next new word`); }
    if (a === 'known'){ const far = t + 60; S.cards[id] = Object.assign(c || { intro: t, exi: 0 }, { known: true, m: { s: 60, d: 3, due: far, last: t, reps: 1, lapses: 0 }, p: { s: 45, d: 4, due: t + 45, last: t, reps: 1, lapses: 0 }, used: true }); save(); }
    if (a === 'susp'){ c.susp = !c.susp; save(); }
    if (a === 'share'){ w.share = true; delete w.shareErr; save(); sendShared(); toast('Shared. It will be reviewed within a day.'); }
    if (a === 'reset'){ return confirmSheet(`Reset progress for "${id}"? It will come back as a new word.`, 'Reset', () => { delete S.cards[id]; save(); renderWords(); }); }
    if (a === 'del'){ return confirmSheet(`Delete "${id}" and its progress?`, 'Delete', () => { S.custom = S.custom.filter(x => x.w !== id); delete S.cards[id]; save(); renderWords(); }); }
    closeSheet(); if (tab === 'words') renderWords();
  });
}
function addWordSheet(){
  sheet(`<h3>Add a word</h3>
    <p class="small muted">For words you meet in real life. Add the sentence where you found it; it makes the word yours.</p>
    <div class="field"><label for="nw">Word</label><input type="text" id="nw" autocapitalize="off"></div>
    <div class="field"><label for="np">Part of speech (optional)</label><input type="text" id="np" placeholder="noun, verb, adjective…"></div>
    <div class="field"><label for="nd">Meaning</label><input type="text" id="nd" placeholder="In your own words"></div>
    <div class="field"><label for="ne">Example sentences (one per line, must contain the word)</label><textarea id="ne"></textarea></div>
    <div class="field"><label for="nn">Note (optional)</label><input type="text" id="nn" placeholder="Where you saw it, tone, a memory hook…"></div>
    ${shareOn() ? `<div class="field"><label><input type="checkbox" id="nsh" checked style="width:22px;height:22px;vertical-align:middle;margin-right:8px">Share with the group</label>
      <p class="small muted">A daily review checks the spelling, meaning and level, then adds good words to everyone's word bank with full practice material. You can study it straight away either way.</p></div>
      ${S.settings.name ? '' : '<div class="field"><label for="nm">Your first name, shown with words you share (optional)</label><input type="text" id="nm" maxlength="30"></div>'}` : ''}
    <p id="nerr" class="fb no" hidden></p>
    <div class="btns"><button class="btn" data-a="save">Save word</button><button class="btn ghost" data-a="close">Cancel</button></div>`, a => {
    if (a !== 'save') return closeSheet();
    const word = $('#nw').value.trim(), def = $('#nd').value.trim();
    const lines = $('#ne').value.split('\n').map(s => s.trim()).filter(Boolean);
    const err = m => { const e = $('#nerr'); e.textContent = m; e.hidden = false; };
    if (!word || !def) return err('Please add the word and its meaning.');
    if (byId(word)) return err('That word is already in your list.');
    const stem = word.toLowerCase().slice(0, Math.max(3, Math.min(word.length, word.length - 2)));
    const ex = lines.map(l => /\{.+\}/.test(l) ? l : l.replace(new RegExp(`\\b(${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[a-z]*)`, 'i'), '{$1}')).filter(l => /\{.+\}/.test(l));
    if (!ex.length) return err('Add at least one example sentence that contains the word.');
    const share = shareOn() && $('#nsh') && $('#nsh').checked;
    if (share && $('#nm') && $('#nm').value.trim()) S.settings.name = $('#nm').value.trim().slice(0, 30);
    S.custom = S.custom || []; S.custom.push(Object.assign({ w: word, pos: $('#np').value.trim(), def, ex, col: [], tone: $('#nn').value.trim(), custom: true }, share ? { share: true } : {}));
    save(); closeSheet(); toast(`"${word}" added${share ? ' and shared' : ''}. It will come up as one of your next new words.`); renderWords();
    if (share) sendShared();
  });
}

/* ---------- shared words ----------
   A word you share goes to the inbox (Firestore). Once a day a review (REVIEW.md) adds good words to
   words.js with full practice material and records every decision in community.js, which reaches all
   phones with the next update. Until then the word is yours only. When it is accepted, your progress
   moves to the word-bank copy and your own copy is removed. */
const shareOn = () => !!(SHARE.project && SHARE.key);
const fsVal = v => Array.isArray(v) ? { arrayValue: { values: v.map(fsVal) } } : { stringValue: String(v) };
let sending = false;
async function sendShared(){
  if (!shareOn() || sending) return;
  sending = true;
  try {
    for (const w of (S.custom || []).filter(x => x.share && !x.sub && !x.shareErr)){
      const f = { w: w.w.slice(0, 40), def: w.def.slice(0, 300), ex: w.ex.slice(0, 5).map(e => e.slice(0, 300)), v: APP_VERSION };
      if (w.pos) f.pos = w.pos.slice(0, 30);
      if (w.tone) f.note = w.tone.slice(0, 200);
      if (S.settings.name) f.by = S.settings.name.slice(0, 30);
      const fields = {}; for (const k in f) fields[k] = fsVal(f[k]);
      let r;
      try { r = await fetch(`${SHARE.base}/projects/${encodeURIComponent(SHARE.project)}/databases/(default)/documents/submissions?key=${encodeURIComponent(SHARE.key)}`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fields }) }); }
      catch (e) { break; }                                   // offline: try again later
      if (r.ok){ const d = await r.json(); w.sub = { id: d.name.split('/').pop(), day: today() }; save(); }
      else if (r.status >= 400 && r.status < 500 && r.status !== 429){ w.shareErr = r.status; save(); }   // refused: retrying won't help
      else break;
    }
  } finally { sending = false; }
}
function shareStatus(w){
  if (!w.share) return '';
  const R = window.COMMUNITY && window.COMMUNITY.reviews, r = w.sub && R && R[w.sub.id];
  const msg = w.shareErr ? 'Could not be shared (the group inbox refused it).'
    : !w.sub ? 'Shared with the group: it will be sent when you are online.'
    : r && r.s === 'rejected' ? `Not added for everyone: ${esc(r.note || 'it did not pass the review')}. It stays in your own words.`
    : 'Shared with the group. Waiting for review, usually within a day.';
  return `<p class="small muted">${msg}</p>`;
}
function applyReviews(){
  const R = (window.COMMUNITY && window.COMMUNITY.reviews) || {}, deck = new Set((window.DECK || []).map(x => x.w));
  let changed = false;
  for (const cw of (S.custom || []).slice()){
    const r = cw.sub && R[cw.sub.id];
    if (!r || cw.sub.done) continue;
    if (r.s === 'added' || r.s === 'exists'){
      if (!deck.has(r.w)) continue;                          // word bank not updated yet: wait
      if (S.cards[cw.w] && !S.cards[r.w]) S.cards[r.w] = S.cards[cw.w];
      if (cw.w !== r.w) delete S.cards[cw.w];
      S.custom = S.custom.filter(x => x !== cw);
    } else cw.sub.done = r.s;
    (S.news = S.news || []).push({ w: r.w || cw.w, from: cw.w, s: r.s, note: r.note || '' });
    changed = true;
  }
  if (changed) save();
}
function newsHTML(){
  const N = S.news || [];
  if (!N.length) return '';
  const spelt = n => n.from && n.from !== n.w ? ` (you wrote “${esc(n.from)}”)` : '';
  const line = n => n.s === 'added' ? `<b>${esc(n.w)}</b>${spelt(n)} is now in everyone's word bank, with full practice material.`
    : n.s === 'exists' ? `<b>${esc(n.w)}</b>${spelt(n)} was already in the word bank, so your progress moved to it.`
    : `<b>${esc(n.w)}</b> wasn't added for everyone: ${esc(n.note || 'it did not pass the review')}. It stays in your own words.`;
  return `<div class="card"><b>Your shared words</b>${N.map(n => `<p class="small" style="margin:6px 0 0">${line(n)}${n.s !== 'rejected' && n.note ? ` <span class="muted">${esc(n.note)}</span>` : ''}</p>`).join('')}
    <p style="margin:10px 0 0"><button class="btn ghost" id="newsok">OK</button></p></div>`;
}

/* ---------- sentences tab ---------- */
function renderSentences(){
  const L = S.sentences;
  $('#view').innerHTML = L.length ? `<p class="small muted">Sentences you wrote in "Use it" exercises. Copy them and paste them to Claude for feedback.</p>
    <p><button class="btn wide" id="copy">Copy all for Claude</button></p>
    ${L.map((s, i) => `<div class="sent"><p><b>${esc(s.w)}</b> <span class="tag ${s.ok ? 'ok' : ''}">${s.ok ? 'looked right' : 'not sure'}</span></p><p>${esc(s.text)}</p><button class="link small" data-del="${i}">Delete</button></div>`).join('')}`
    : `<div class="card"><b>Nothing here yet.</b><p class="small muted">Once you've recalled a word a few times, a session will ask you to write your own sentence with it. Your sentences are collected here so you can get feedback.</p></div>`;
  const c = $('#copy');
  if (c) c.onclick = async () => {
    const text = 'Please check whether I used these words correctly and naturally, and suggest better phrasing where needed:\n\n' + L.map(s => `- ${s.w}: ${s.text}`).join('\n');
    try { if (NATIVE) NATIVE.copy(text); else await navigator.clipboard.writeText(text); toast('Copied. Paste it into your chat with Claude.'); }
    catch (e) { sheet(`<h3>Copy this text</h3><textarea readonly style="min-height:220px">${esc(text)}</textarea><div class="btns"><button class="btn" data-a="close">Done</button></div>`, () => closeSheet()); }
  };
  document.querySelectorAll('[data-del]').forEach(b => b.onclick = () => confirmSheet('Delete this sentence?', 'Delete', () => { L.splice(+b.dataset.del, 1); save(); renderSentences(); }));
}

/* ---------- settings tab ---------- */
function renderSettings(){
  const st = S.settings;
  $('#view').innerHTML = `
  <div class="field"><label>New words per day</label>
    <div class="stepper"><button id="minus" aria-label="Fewer">−</button><output id="npd">${st.newPerDay}</output><button id="plus" aria-label="More">+</button></div>
    <p class="small muted">Each new word adds about 4–5 reviews over its first year. At 3 a day, expect roughly 25–35 quick reviews a day after a couple of months.</p></div>
  <div class="field"><label for="tg">How much to remember</label>
    <select id="tg"><option value="0.85">85%: fewer reviews</option><option value="0.9">90%: recommended</option><option value="0.95">95%: many more reviews</option></select>
    <p class="small muted">The scheduler times each review so you'd still recall the word with this probability.</p></div>
  <div class="field"><label for="gr">Grading</label>
    <select id="gr"><option value="auto">Automatic: from your answers</option><option value="self">I'll rate each answer myself</option></select>
    <p class="small muted">Automatic: a wrong answer brings the word back soon; needing a hint or a spelling slip, a bit sooner; a quick exact answer, later.</p></div>
  <div class="field"><label for="up">Upgrade exercises per day</label>
    <select id="up"><option value="0">None</option><option value="1">1</option><option value="2">2</option><option value="3">3</option><option value="5">5</option></select>
    <p class="small muted">Rewrite a plain phrase with a sharper word. Part of your daily session; it favours words you're learning.</p></div>
  ${shareOn() ? `<div class="field"><label for="nm">Your name on shared words</label><input type="text" id="nm" maxlength="30" placeholder="First name" value="${esc(st.name || '')}">
    <p class="small muted">Words you share show "Shared by" this name.</p></div>` : ''}
  <div class="field"><label for="th">Appearance</label>
    <select id="th"><option value="auto">Match phone</option><option value="dark">Dark</option><option value="light">Light</option></select></div>
  <div class="field"><label><input type="checkbox" id="au" ${st.audio ? 'checked' : ''} style="width:22px;height:22px;vertical-align:middle;margin-right:8px">Pronunciation audio</label>
    <p class="small muted">Uses your phone's built-in voice, which works offline.</p></div>
  <h2>Daily reminder</h2>
  <div class="field"><label><input type="checkbox" id="rm" ${st.remind ? 'checked' : ''} style="width:22px;height:22px;vertical-align:middle;margin-right:8px">Remind me if I haven't practised</label>
    <label for="rh" class="small muted" style="font-weight:400;margin-top:8px">${NATIVE ? 'At' : 'Not before'}</label>
    <select id="rh">${[7,8,9,10,12,14,16,17,18,19,20,21].map(h => `<option value="${h}">${String(h).padStart(2,'0')}:00</option>`).join('')}</select>
    <p class="small" id="rmstat"></p><p class="small muted" id="rmnote">${NATIVE ? "Arrives at this time every day, unless you've already practised that day." : `Android decides the exact moment (it batches background tasks to save battery), so the reminder arrives some time after this hour, not on the dot. Needs the app installed from Chrome. No reminder if you've already done today's session. For reminders at an exact time, use the <a href="${APK_URL}">Android app</a>.`}</p></div>
  <h2>Backup</h2>
  <p class="small muted">Your progress stays on this phone and is kept when the app updates. A backup protects it if you uninstall the app, ${NATIVE ? '' : "clear Chrome's data "}or change phones, and moves it between the Chrome version and the Android app. Last backup: <b>${S.lastBackup ? (today() - dayNum(S.lastBackup) === 0 ? 'today' : (today() - dayNum(S.lastBackup)) + ' days ago') : 'never'}</b>.</p>
  <p style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn" id="bk">Save backup</button><label class="btn ghost" for="rs">Restore backup</label><input type="file" id="rs" accept="application/json,.json" hidden></p>
  <h2>About</h2>
  <p class="small muted">Verba ${APP_VERSION} · word bank ${esc(window.DECK_VERSION || '')} · ${words().length} words. Scheduling uses FSRS-4.5. Built on research on retrieval practice, spacing and productive recall.</p>
  ${NATIVE ? '<p class="small muted">Android app. Words and features update automatically from the website.</p>' : `<p class="small muted">On Android? The <a href="${APK_URL}">Android app</a> adds reminders at an exact time.</p>`}
  <p><button class="link" id="upd">Check for updates</button></p>
  <p><button class="btn ghost" id="wipe">Erase all progress</button></p>`;
  const setN = d => { st.newPerDay = Math.max(1, Math.min(15, st.newPerDay + d)); $('#npd').textContent = st.newPerDay; save(); };
  $('#minus').onclick = () => setN(-1); $('#plus').onclick = () => setN(1);
  $('#tg').value = String(st.target); $('#tg').onchange = e => { st.target = +e.target.value; save(); };
  $('#au').onchange = e => { st.audio = e.target.checked; save(); };
  const nmf = $('#nm'); if (nmf) nmf.onchange = e => { st.name = e.target.value.trim().slice(0, 30); save(); };
  $('#up').value = String(st.upgPerDay == null ? 2 : st.upgPerDay); $('#up').onchange = e => { st.upgPerDay = +e.target.value; save(); };
  $('#gr').value = st.selfGrade ? 'self' : 'auto'; $('#gr').onchange = e => { st.selfGrade = e.target.value === 'self'; save(); };
  $('#th').value = st.theme || 'auto'; $('#th').onchange = e => { st.theme = e.target.value; save(); applyTheme(); };
  reminderStatus().then(t => { const el = $('#rmstat'); if (el) el.innerHTML = t; });
  $('#rh').value = String(st.remindHour); $('#rh').onchange = e => { st.remindHour = +e.target.value; save(); syncMeta().then(() => reminderStatus()).then(t => { const el = $('#rmstat'); if (el) el.innerHTML = t; }); };
  $('#rm').onchange = async e => { const r = await setReminder(e.target.checked); if (!r.ok){ e.target.checked = false; st.remind = false; save(); sheet(`<h3>Reminder not available</h3><p>${esc(r.why)}</p><div class="btns"><button class="btn" data-a="close">OK</button></div>`, () => closeSheet()); } };
  $('#bk').onclick = () => {
    const d0 = new Date(), name = `verba-backup-${d0.getFullYear()}-${String(d0.getMonth()+1).padStart(2,'0')}-${String(d0.getDate()).padStart(2,'0')}.json`;
    if (NATIVE){
      window.onNativeBackup = ok => { if (!ok) return toast('Backup not saved.'); S.lastBackup = Date.now(); save(); toast('Backup saved'); renderSettings(); };
      return NATIVE.saveBackup(name, JSON.stringify(S, null, 1));
    }
    const blob = new Blob([JSON.stringify(S, null, 1)], { type: 'application/json' }), a = document.createElement('a');
    const d = new Date(); a.href = URL.createObjectURL(blob); a.download = `verba-backup-${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}.json`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    S.lastBackup = Date.now(); save(); setTimeout(renderSettings, 300);
  };
  $('#rs').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { const o = JSON.parse(await f.text()); if (!o || o.v !== 1 || typeof o.cards !== 'object') throw 0;
      confirmSheet(`Replace your current progress with this backup (${Object.keys(o.cards).length} words started)?`, 'Restore', () => { S = Object.assign(DEFAULT(), o); save(); toast('Backup restored'); renderSettings(); });
    } catch (x) { toast('That file is not a Verba backup.'); }
    e.target.value = '';
  };
  $('#upd').onclick = async () => {
    if (!navigator.serviceWorker || !navigator.serviceWorker.controller) return toast('Updates install automatically when you open the app online.');
    try { const r = await navigator.serviceWorker.getRegistration(); await r.update(); toast(r.installing || r.waiting ? 'Update found, installing…' : 'You have the latest version.'); } catch (x) { toast('Could not check (offline?).'); }
  };
  $('#wipe').onclick = () => confirmSheet('Erase all progress, your added words and your sentences? This cannot be undone. Save a backup first if unsure.', 'Erase everything', () => { S = DEFAULT(); save(); renderSettings(); toast('Progress erased'); });
}

/* ---------- sheets & toasts ---------- */
function sheet(html, onAction){
  $('#modal').innerHTML = `<div class="scrim" id="scrim"><div class="sheet" role="dialog" aria-modal="true">${html}</div></div>`;
  $('#scrim').onclick = e => { if (e.target.id === 'scrim') closeSheet(); };
  $('#modal').querySelectorAll('[data-a]').forEach(b => b.onclick = () => onAction(b.dataset.a));
  $('#modal').querySelectorAll('[data-say]').forEach(b => b.onclick = () => speak(b.dataset.say));
}
function closeSheet(){ $('#modal').innerHTML = ''; }
function confirmSheet(text, label, yes){ sheet(`<p style="font-size:18px">${esc(text)}</p><div class="btns"><button class="btn" data-a="yes">${esc(label)}</button><button class="btn ghost" data-a="no">Cancel</button></div>`, a => { closeSheet(); if (a === 'yes') yes(); }); }
let toastT;
function toast(msg, btn, fn){
  const old = document.querySelector('.toast'); if (old) old.remove();
  const el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status');
  el.innerHTML = `<span>${esc(msg)}</span>${btn ? `<button>${esc(btn)}</button>` : ''}`;
  document.body.appendChild(el);
  if (btn) el.querySelector('button').onclick = fn; else { clearTimeout(toastT); toastT = setTimeout(() => el.remove(), 3200); }
}

/* ---------- reminders ---------- */
// The page shares a small summary with the service worker, which shows the reminder when Android runs a periodic background sync.
async function syncMeta(){
  try {
    const t = today(), fc = {};
    for (let i = 0; i < 14; i++) fc[t+i] = 0;
    for (const id in S.cards){ const c = S.cards[id]; if (c.susp) continue; for (const k of ['m','p']){ const d = Math.max(t, c[k].due); if (d in fc) fc[d]++; } }
    const nNew = (window.DECK || []).length + (S.custom || []).length > Object.keys(S.cards).length ? S.settings.newPerDay : 0;
    let doneDay = -1; for (const d in S.days) if (S.days[d].done || S.days[d].reviews || S.days[d].news) doneDay = Math.max(doneDay, +d);
    if (NATIVE){ try { NATIVE.sync(JSON.stringify({ remind: S.settings.remind, hour: S.settings.remindHour, doneDay, due: fc, nNew, syncDay: t })); } catch (e) {} }
    if (!('caches' in window)) return;
    const c = await caches.open('verba-meta'), old = await c.match('meta').then(r => r ? r.json() : {}).catch(() => ({}));
    await c.put('meta', new Response(JSON.stringify({ remind: S.settings.remind, hour: S.settings.remindHour, doneDay, due: fc, nNew, notifiedDay: old.notifiedDay || -1, lastSync: old.lastSync || 0 }), { headers: { 'content-type': 'application/json' } }));
  } catch (e) {}
}
async function reminderStatus(){
  if (!S.settings.remind) return '';
  if (NATIVE){
    try {
      const s = JSON.parse(NATIVE.status()), when = s.next ? new Date(s.next) : null;
      if (!s.notifications) return 'Notifications are <b>blocked</b> for Verba. <button class="link" onclick="VerbaNative.openNotificationSettings()">Allow them</button>';
      return 'Next reminder: <b>' + (when ? when.toLocaleDateString(undefined, { weekday: 'short' }) + ' ' + String(when.getHours()).padStart(2, '0') + ':00' : 'not set') + '</b>' + (s.lastShown ? ' · last shown ' + esc(new Date(s.lastShown).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })) : '');
    } catch (e) { return ''; }
  }
  const bits = [];
  try {
    bits.push('Notifications: <b>' + (('Notification' in window) ? esc(Notification.permission) : 'unsupported') + '</b>');
    const reg = await navigator.serviceWorker.getRegistration();
    const tags = reg && reg.periodicSync ? await reg.periodicSync.getTags() : [];
    bits.push('background check: <b>' + (tags.includes('verba-reminder') ? 'scheduled' : 'not scheduled') + '</b>');
    const c = await caches.open('verba-meta'), r = await c.match('meta'), m = r ? await r.json() : {};
    const ago = m.lastSync ? Math.round((Date.now() - m.lastSync) / 36e5) : null;
    bits.push('last ran: <b>' + (ago == null ? 'never yet' : ago < 1 ? 'within the hour' : ago + ' h ago') + '</b>');
  } catch (e) {}
  return bits.join(' · ');
}
async function setReminder(on){
  const st = S.settings;
  if (NATIVE){
    st.remind = on; save(); await syncMeta();
    if (on){ window.onNativePermission = () => { if (tab === 'settings' && !sess) renderSettings(); }; NATIVE.requestNotifications(); toast('Reminder on'); }
    return { ok: true };
  }
  if (!on){ st.remind = false; save(); syncMeta(); try { const r = await navigator.serviceWorker.getRegistration(); if (r && r.periodicSync) await r.periodicSync.unregister('verba-reminder'); } catch (e) {} return { ok: true }; }
  if (!('serviceWorker' in navigator) || !('Notification' in window)) return { ok: false, why: 'This browser does not support notifications. Install the app from Chrome on Android.' };
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg || !reg.periodicSync) return { ok: false, why: 'Background reminders need Chrome on Android with the app installed (⋮ → Install app). If you are using the app installed, your phone may not support them: a repeating reminder in your calendar or clock app is a reliable alternative.' };
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return { ok: false, why: 'Notifications are blocked. Allow them for Verba in Android Settings → Apps → Verba → Notifications, then try again.' };
  try {
    const ps = await navigator.permissions.query({ name: 'periodic-background-sync' });
    if (ps.state !== 'granted') return { ok: false, why: 'Android only allows background reminders for installed apps. Open this page in Chrome, tap ⋮ → Install app, then turn the reminder on from the installed app.' };
    await reg.periodicSync.register('verba-reminder', { minInterval: 4 * 3600 * 1000 });
  } catch (e) { return { ok: false, why: 'Your phone refused the background reminder (' + (e.message || e) + '). A repeating reminder in your calendar or clock app is a reliable alternative.' }; }
  st.remind = true; save(); await syncMeta(); toast('Reminder on');
  return { ok: true };
}

/* ---------- appearance ---------- */
// The colours follow the phone's light/dark setting unless the user picks one. Inside the Android app,
// the phone's status and navigation bars are coloured to match.
const darkQuery = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;
function applyTheme(){
  const t = S.settings.theme || 'auto', root = document.documentElement;
  if (t === 'auto') delete root.dataset.theme; else root.dataset.theme = t;
  const dark = t === 'dark' || (t === 'auto' && !!(darkQuery && darkQuery.matches));
  const meta = document.querySelector('meta[name=theme-color]'); if (meta) meta.content = dark ? '#11131a' : '#1f3fd1';
  try { if (NATIVE && typeof NATIVE.setBars === 'function') NATIVE.setBars(dark); } catch (e) {}
}
if (darkQuery && darkQuery.addEventListener) darkQuery.addEventListener('change', applyTheme);
applyTheme();

/* ---------- boot ---------- */
// Android back button (called by the app shell): close a sheet, leave a session, or go back to Today.
window.verbaBack = () => {
  if ($('#modal').innerHTML){ closeSheet(); return true; }
  if (sess){ confirmSheet('Leave this session? Your answers so far are saved.', 'Leave', () => { save(); sess = null; render(); }); return true; }
  if (tab !== 'home'){ tab = 'home'; render(); return true; }
  return false;
};
try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
document.addEventListener('click', e => {
  const t = e.target.closest('[data-tab]'); if (t){ tab = t.dataset.tab; sess = null; render(); return; }
  const s = e.target.closest('[data-say]'); if (s && !s.closest('#modal')) speak(s.dataset.say);
});
if (S.priority && window.DECK){ const i = window.DECK.findIndex(x => x.w === S.priority); if (i > 0) window.DECK.unshift(window.DECK.splice(i, 1)[0]); }
document.addEventListener('visibilitychange', () => { if (!document.hidden && !sess && tab === 'home') render(); });
if ('serviceWorker' in navigator && window.isSecureContext && location.protocol !== 'file:'){
  navigator.serviceWorker.register('sw.js').then(r => r.update()).catch(() => {});
  let hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController){ hadController = true; return; }
    toast('A new version with updates is ready.', 'Reload', () => location.reload());
  });
}
applyReviews();
render();
syncMeta();
sendShared();
window.addEventListener('online', sendShared);
