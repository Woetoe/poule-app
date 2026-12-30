/* Poule — gedeelde data voor de poule-app (Android-app en webversie).

   Hoe het werkt
   - Een poule heeft een code van 8 tekens. Uit de code komen via HKDF-SHA256 een ruimte-id (pad in de database)
     en een AES-GCM-sleutel. Alles in de database is versleuteld; de code zelf gaat nooit mee.
   - Database: dezelfde Firebase als W2 Apps, onder /r/<ruimte>/<soort>/<id> = {v, t}. v is versleuteld,
     t is de servertijd van het schrijven (die kan een telefoon niet vervalsen).
   - Elk toestel heeft een eigen sleutelpaar (ECDSA P-256). Alles wat je schrijft is ondertekend.
     De beheerder (wie de poule maakt) laat spelers toe; alleen hun sleutels tellen. Wat niet klopt wordt genegeerd.
   - Soorten:  cfg/main          instellingen + leden (beheerder)
               rnd/<n>           ronde n met partijen en uitslagen (beheerder)
               vrg/main          bonusvragen met uitkomsten (beheerder)
               spe/<pid>         aanmelding: naam + publieke sleutel (speler zelf)
               vsp/<pid>-<mid>   voorspelling van één partij (speler)
               jok/<pid>-<n>     joker voor ronde n (speler)
               bon/<pid>-<qid>   antwoord op een bonusvraag (speler)
   - Een voorspelling telt alleen als de servertijd van het schrijven vóór de start van de partij ligt;
     een joker vóór de eerste partij van de ronde; een bonusantwoord vóór de sluittijd van de vraag.

   Automatische uitslagen: een GitHub Action (tools/uitslagen.js) zet elk kwartier het speelschema, de loting en de
   uitslagen op de branch 'uitslagen'. load() voegt dat samen met wat de beheerder heeft opgeslagen: wat de beheerder
   zelf heeft ingevuld gaat altijd voor; wat automatisch is ingevuld heeft auto/autoT en mag door de bron worden verbeterd.
   De app van de beheerder slaat het samengevoegde resultaat op (zie darts.html), zodat het ook zonder bron blijft staan.

   In Node (tests) werkt alles ook: geef fetch/storage/feed mee via Poule.setEnv(). */
(function (root) {
  'use strict';

  const DEFAULT_DB = 'https://w2-samen-default-rtdb.europe-west1.firebasedatabase.app';
  const FEED_BASE = 'https://raw.githubusercontent.com/Woetoe/poule-app/uitslagen/';
  const DEFAULT_FEED = 'wk-darts-2027';
  // Per toernooi: de Wikipedia-pagina die de app ook zelf leest (en het jaar waarin het toernooi begint).
  const WIKI = { 'wk-darts-2027': { title: '2027 PDC World Darts Championship', jaar: 2026 } };
  const WL = root.WikiLees || (typeof require === 'function' ? (() => { try { return require('./wikilees.js'); } catch (e) { return null; } })() : null);
  const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // geen I, O, 0, 1
  const LOWER = 'abcdefghijklmnopqrstuvwxyz234567';
  const CODE_LEN = 8;

  const env = {
    fetch: (u, o) => root.fetch(u, o),
    feed: u => root.fetch(u, { cache: 'no-store' }), // automatische uitslagen (null = uit)
    wiki: u => root.fetch(u),                        // Wikipedia rechtstreeks (null = uit)
    crypto: root.crypto,
    storage: (() => { try { const s = root.localStorage; s.getItem('x'); return s; } catch (e) { return null; } })(),
    now: () => Date.now()
  };
  const te = new TextEncoder(), td = new TextDecoder();
  const subtle = () => env.crypto.subtle;

  // ---------------------------------------------------------------- hulpjes
  const b64 = buf => { let s = ''; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const hex = buf => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
  function rnd(n, alphabet) {
    const a = new Uint8Array(n);
    env.crypto.getRandomValues(a);
    return Array.from(a, b => alphabet[b % alphabet.length]).join('');
  }
  const sget = k => { try { return env.storage ? JSON.parse(env.storage.getItem(k) || 'null') : null; } catch (e) { return null; } };
  const sset = (k, v) => { try { if (env.storage) { if (v == null) env.storage.removeItem(k); else env.storage.setItem(k, JSON.stringify(v)); } } catch (e) {} };
  const dbUrl = () => String(sget('poule-db') || DEFAULT_DB).replace(/\/+$/, '');

  function cleanCode(text) {
    const t = String(text || '').toUpperCase();
    const m = /(?:CODE|JOIN|P)\s*[:=]?\s*([A-Z0-9][A-Z0-9 -]{6,12})/.exec(t);
    for (const cand of [m && m[1], t]) {
      if (!cand) continue;
      const x = cand.replace(/[^A-Z0-9]/g, '');
      if (x.length === CODE_LEN && [...x].every(ch => ALPHA.includes(ch))) return x;
    }
    return '';
  }

  // ---------------------------------------------------------------- sleutels
  async function derive(code) {
    const base = await subtle().importKey('raw', te.encode('poule:' + code), 'HKDF', false, ['deriveBits', 'deriveKey']);
    const salt = te.encode('poule-v1');
    const bits = await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: te.encode('ruimte') }, base, 128);
    const key = await subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: te.encode('sleutel') }, base,
      { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    return { code, room: hex(bits), key };
  }
  async function seal(key, obj) {
    const iv = env.crypto.getRandomValues(new Uint8Array(12));
    const ct = await subtle().encrypt({ name: 'AES-GCM', iv }, key, te.encode(JSON.stringify(obj)));
    const o = new Uint8Array(12 + ct.byteLength);
    o.set(iv); o.set(new Uint8Array(ct), 12);
    return b64(o);
  }
  async function unseal(key, v) {
    const raw = unb64(v);
    const pt = await subtle().decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, key, raw.slice(12));
    return JSON.parse(td.decode(pt));
  }

  const pubOf = jwk => ({ kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y });
  const samePub = (a, b) => !!a && !!b && a.x === b.x && a.y === b.y;

  /** Mijn identiteit op dit toestel (maakt hem aan als hij er nog niet is). */
  async function me() {
    let id = sget('poule-ik');
    if (id && id.pid && id.priv && id.priv.d) return id;
    const kp = await subtle().generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const priv = await subtle().exportKey('jwk', kp.privateKey);
    id = { pid: rnd(10, LOWER), priv: { kty: 'EC', crv: 'P-256', x: priv.x, y: priv.y, d: priv.d }, pub: pubOf(priv) };
    sset('poule-ik', id);
    return id;
  }
  /** Inlogcode om hetzelfde account op een ander toestel te gebruiken. */
  async function loginCode() {
    const id = await me();
    const poules = myPoules().map(p => ({ c: p.code, a: p.admin }));
    return 'POULE1.' + btoa(JSON.stringify({ p: id.pid, x: id.priv.x, y: id.priv.y, d: id.priv.d, l: poules }));
  }
  async function useLoginCode(text) {
    const m = /POULE1\.([A-Za-z0-9+/=]+)/.exec(String(text || '').replace(/\s/g, ''));
    if (!m) throw new Error('Dit is geen inlogcode.');
    const o = JSON.parse(atob(m[1]));
    const priv = { kty: 'EC', crv: 'P-256', x: o.x, y: o.y, d: o.d };
    // controleren dat de sleutel werkt
    const k = await subtle().importKey('jwk', priv, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    await subtle().sign({ name: 'ECDSA', hash: 'SHA-256' }, k, te.encode('test'));
    sset('poule-ik', { pid: o.p, priv, pub: pubOf(priv) });
    const list = myPoules();
    for (const p of o.l || []) if (!list.some(q => q.code === p.c)) list.push({ code: p.c, admin: p.a || null, name: '' });
    sset('poule-lijst', list);
    return o.p;
  }
  async function sign(priv, msg) {
    const k = await subtle().importKey('jwk', priv, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    return b64(await subtle().sign({ name: 'ECDSA', hash: 'SHA-256' }, k, te.encode(msg)));
  }
  const verified = new Map(); // (sleutel, handtekening, bericht) → klopt; scheelt veel rekenwerk bij elke verversing
  async function verify(pub, msg, sig) {
    const ck = pub && pub.x + '|' + pub.y + '|' + sig + '|' + msg;
    if (ck && verified.has(ck)) return verified.get(ck);
    const ok = await verifyNow(pub, msg, sig);
    if (verified.size > 20000) verified.clear();
    if (ck) verified.set(ck, ok);
    return ok;
  }
  async function verifyNow(pub, msg, sig) {
    try {
      const k = await subtle().importKey('jwk', pubOf(pub), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      return await subtle().verify({ name: 'ECDSA', hash: 'SHA-256' }, k, unb64(sig), te.encode(msg));
    } catch (e) {
      return false;
    }
  }

  // ---------------------------------------------------------------- mijn poules (op dit toestel)
  const myPoules = () => sget('poule-lijst') || [];
  function remember(p) {
    const list = myPoules().filter(q => q.code !== p.code);
    list.unshift(p);
    sset('poule-lijst', list);
  }
  function forget(code) { sset('poule-lijst', myPoules().filter(q => q.code !== code)); }
  const known = code => myPoules().find(q => q.code === code) || null;

  // ---------------------------------------------------------------- database
  async function put(P, path, data) {
    const id = await me();
    const j = JSON.stringify(data);
    const s = await sign(id.priv, path + '\n' + j);
    const v = await seal(P.key, { j, by: id.pid, s });
    const r = await env.fetch(dbUrl() + '/r/' + P.room + '/' + path + '.json', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ v, t: { '.sv': 'timestamp' } })
    });
    if (!r.ok) throw new Error('Opslaan lukte niet (' + r.status + ').');
    const out = await r.json();
    return out && out.t;
  }
  async function del(P, path) {
    const r = await env.fetch(dbUrl() + '/r/' + P.room + '/' + path + '.json', { method: 'DELETE' });
    if (!r.ok) throw new Error('Verwijderen lukte niet (' + r.status + ').');
  }
  const unsealed = new Map(); // versleutelde tekst → inhoud (dezelfde tekst ontsleutelt altijd hetzelfde)
  /** Alles van de poule ophalen en ontsleutelen (nog niet gecontroleerd). */
  async function fetchAll(P) {
    const r = await env.fetch(dbUrl() + '/r/' + P.room + '.json?t=' + env.now(), { cache: 'no-store' });
    if (!r.ok) throw new Error('Ophalen lukte niet (' + r.status + ').');
    const tree = (await r.json()) || {};
    const out = [];
    for (const soort of Object.keys(tree)) {
      const group = tree[soort] || {};
      for (const id of Object.keys(group)) {
        const node = group[id];
        if (!node || typeof node.v !== 'string') continue;
        try {
          const ck = P.room + '|' + node.v;
          let o = unsealed.get(ck);
          if (!o) {
            o = await unseal(P.key, node.v);
            if (unsealed.size > 20000) unsealed.clear();
            unsealed.set(ck, o);
          }
          out.push({ path: soort + '/' + id, soort, id, j: o.j, by: o.by, s: o.s, t: node.t });
        } catch (e) { /* niet te ontsleutelen: overslaan */ }
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- model bouwen (met controle)
  /** Bouwt uit de records het beeld van de poule. Alleen ondertekend en toegestaan telt. */
  async function build(P, recs) {
    const M = { cfg: null, rounds: {}, questions: [], preds: {}, jokers: {}, bonus: {}, favs: {}, requests: [], rejected: 0, adminChanged: false };
    const cfgRec = recs.find(r => r.path === 'cfg/main');
    if (!cfgRec) return M;
    let cfg;
    try { cfg = JSON.parse(cfgRec.j); } catch (e) { M.rejected++; return M; }
    const adminPub = (P.admin && P.admin.pub) || (cfg.admin && cfg.admin.pub);
    const adminPid = (P.admin && P.admin.pid) || (cfg.admin && cfg.admin.pid);
    if (!cfg.admin || cfg.admin.pid !== adminPid || !samePub(cfg.admin.pub, adminPub) || cfgRec.by !== adminPid ||
        !(await verify(adminPub, cfgRec.path + '\n' + cfgRec.j, cfgRec.s))) {
      M.rejected++;
      M.adminChanged = !!P.admin;
      return M;
    }
    M.cfg = cfg;
    const members = cfg.members || {};
    for (const r of recs) {
      if (r.path === 'cfg/main') continue;
      let d;
      try { d = JSON.parse(r.j); } catch (e) { M.rejected++; continue; }
      const msg = r.path + '\n' + r.j;
      if (r.soort === 'rnd' || r.soort === 'vrg') {
        if (r.by !== adminPid || !(await verify(adminPub, msg, r.s))) { M.rejected++; continue; }
        if (r.soort === 'rnd') M.rounds[r.id] = d;
        else M.questions = d.list || [];
        continue;
      }
      if (r.soort === 'spe') {
        if (r.id !== r.by || !d.pub || !(await verify(d.pub, msg, r.s))) { M.rejected++; continue; }
        if (!members[r.by]) M.requests.push({ pid: r.by, name: String(d.name || '').slice(0, 30), pub: pubOf(d.pub), t: r.t });
        continue;
      }
      const mem = members[r.by];
      if (!mem || !r.id.startsWith(r.by + '-') || !(await verify(mem.pub, msg, r.s))) { M.rejected++; continue; }
      const key = r.id.slice(r.by.length + 1);
      if (r.soort === 'vsp') (M.preds[r.by] = M.preds[r.by] || {})[key] = { s: d.s, t: r.t };
      else if (r.soort === 'jok') (M.jokers[r.by] = M.jokers[r.by] || {})[key] = { m: d.m, t: r.t };
      else if (r.soort === 'bon') (M.bonus[r.by] = M.bonus[r.by] || {})[key] = { a: d.a, t: r.t };
      else if (r.soort === 'fav') M.favs[r.by] = { d: String(d.d || '').slice(0, 40), k: Math.max(0, Math.min(SHIRTS.length - 1, d.k | 0)) };
      else M.rejected++;
    }
    M.requests.sort((a, b) => (a.t || 0) - (b.t || 0));
    return M;
  }

  /** Openen: code → ruimte, ophalen, controleren. Bij de eerste keer wordt de beheerder onthouden. */
  async function load(code) {
    const P = await derive(code);
    const k = known(code);
    P.admin = k && k.admin || null;
    const recs = await fetchAll(P);
    const M = await build(P, recs);
    await applyFeed(M);
    if (M.cfg && !P.admin) {
      P.admin = M.cfg.admin;
      remember({ code, admin: M.cfg.admin, name: M.cfg.name, kind: M.cfg.kind });
    } else if (M.cfg && k && k.name !== M.cfg.name) {
      remember(Object.assign({}, k, { name: M.cfg.name, kind: M.cfg.kind }));
    }
    return { P, M };
  }

  // ---------------------------------------------------------------- acties
  const ROUNDS = [
    { n: 1, name: 'Ronde 1', bo: 5 }, { n: 2, name: 'Ronde 2', bo: 5 }, { n: 3, name: 'Ronde 3', bo: 7 },
    { n: 4, name: 'Achtste finale', bo: 7 }, { n: 5, name: 'Kwartfinale', bo: 9 }, { n: 6, name: 'Halve finale', bo: 11 },
    { n: 7, name: 'Finale', bo: 13 }
  ];

  function defaultCfg() {
    return {
      kind: 'darts', name: 'WK Darts 2026/27', inleg: 10, prizes: [60, 30, 10],
      pts: { win: 2, exact: 3 }, factors: [1, 1, 1.5, 1.5, 2, 2, 3], joker: true,
      showOthers: 'start', tiebreak: 'exact', auto: true, feed: DEFAULT_FEED
    };
  }
  function defaultQuestions(closeAt) {
    return [
      { id: 'kampioen', q: 'Wie wordt wereldkampioen?', type: 'Tekst', opts: [], max: 15, rule: 'Vast', close: closeAt, out: '', note: 'Achternaam is genoeg' },
      { id: 'meeste180', q: "Wie gooit de meeste 180's van het toernooi?", type: 'Tekst', opts: [], max: 10, rule: 'Vast', close: closeAt, out: '', note: 'Achternaam is genoeg' }
    ];
  }

  async function create(settings, myName) {
    const id = await me();
    const code = rnd(CODE_LEN, ALPHA);
    const P = await derive(code);
    const cfg = Object.assign(defaultCfg(), settings || {});
    cfg.admin = { pid: id.pid, pub: id.pub };
    cfg.members = { [id.pid]: { name: String(myName || 'Beheerder').slice(0, 30), pub: id.pub } };
    cfg.created = env.now();
    P.admin = cfg.admin;
    await put(P, 'cfg/main', cfg);
    // Bonusvragen sluiten standaard bij de start van het toernooi (vr 11 dec 2026, 20:00 NL-tijd).
    await put(P, 'vrg/main', { list: defaultQuestions(cfg.bonusClose || amsToEpoch(2026, 12, 11, 20, 0)) });
    remember({ code, admin: cfg.admin, name: cfg.name, kind: cfg.kind });
    return code;
  }
  async function join(code, name) {
    const id = await me();
    const { P, M } = await load(code);
    if (!M.cfg) throw new Error('Geen poule gevonden met deze code.');
    if (!(M.cfg.members || {})[id.pid]) await put(P, 'spe/' + id.pid, { name: String(name || '').slice(0, 30), pub: id.pub });
    return { P, M };
  }

  // ---------------------------------------------------------------- tijd (NL-tijd, ook als de telefoon in een andere tijdzone staat)
  function amsOffset(t) {
    try {
      const f = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Amsterdam', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const p = Object.fromEntries(f.formatToParts(new Date(t)).map(x => [x.type, x.value]));
      return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - Math.floor(t / 1000) * 1000;
    } catch (e) {
      return 3600000;
    }
  }
  function amsToEpoch(y, mo, d, h, mi) {
    const guess = Date.UTC(y, mo - 1, d, h || 0, mi || 0);
    let t = guess - amsOffset(guess);
    t = guess - amsOffset(t);
    return t;
  }
  function fmtTime(t, opts) {
    if (!t) return '';
    try {
      return new Date(t).toLocaleString('nl-NL', Object.assign({ timeZone: 'Europe/Amsterdam', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }, opts || {}));
    } catch (e) {
      return new Date(t).toLocaleString('nl-NL');
    }
  }

  // ---------------------------------------------------------------- punten
  const sgn = x => Math.sign(x[0] - x[1]);
  const factorOf = (cfg, n) => Number((cfg.factors || [])[n - 1] || 1);
  const roundStart = rd => Math.min(Infinity, ...(rd.matches || []).map(m => m.start || Infinity));

  /** Punten voor één voorspelling. Telt alleen als hij vóór de start is opgeslagen. */
  function matchPoints(cfg, rd, m, pred, joker) {
    if (!m.res || !pred || !pred.s || !(pred.t < m.start)) return { pts: 0, win: false, exact: false };
    const win = sgn(pred.s) === sgn(m.res);
    if (!win) return { pts: 0, win: false, exact: false };
    const exact = pred.s[0] === m.res[0] && pred.s[1] === m.res[1];
    let pts = cfg.pts.win + (exact ? cfg.pts.exact : 0);
    pts *= factorOf(cfg, rd.n);
    if (joker && cfg.joker) pts *= 2;
    return { pts: Math.round(pts * 100) / 100, win, exact };
  }
  /** De geldige joker van een speler in een ronde (vóór de eerste partij van die ronde gezet). */
  function jokerOf(M, pid, rd) {
    const j = (M.jokers[pid] || {})[String(rd.n)];
    if (!j || !M.cfg.joker || !(j.t < roundStart(rd))) return null;
    return (rd.matches || []).some(m => m.id === j.m) ? j.m : null;
  }
  const norm = s => String(s == null ? '' : s).trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’‘`´]/g, "'"); // O’Connor = O'Connor
  const numv = x => parseFloat(String(x == null ? '' : x).replace(',', '.'));
  /** Aantal tikfouten tussen twee woorden (Levenshtein). */
  function typos(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  }
  /**
   * Klopt een tekstantwoord? Achternaam is genoeg ("littler" voor "Luke Littler", ook andersom),
   * en kleine spelfouten tellen niet ("Litler", "Humpfries"): 1 fout bij korte namen, 2 bij namen vanaf 7 letters.
   */
  function textMatch(a, out) {
    const A = norm(a).replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
    const O = norm(out).replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
    if (!A || !O) return false;
    if (A === O) return true;
    const tails = s => { const w = s.split(' '); return w.map((_, i) => w.slice(i).join(' ')); }; // "luke littler" → ["luke littler", "littler"]
    const close = (x, y) => {
      if (x === y) return true;
      const n = Math.min(x.length, y.length);
      if (n < 4) return false;
      return typos(x, y) <= (n >= 7 ? 2 : 1);
    };
    return tails(O).some(t => close(A, t)) || tails(A).some(t => close(t, O));
  }
  function bonusPoints(M, q, pid) {
    if (q.out === '' || q.out == null) return null;
    const ans = (M.bonus[pid] || {})[q.id];
    if (!ans || ans.a === '' || ans.a == null || !(ans.t < q.close)) return 0;
    if (q.rule === 'Dichtstbij') {
      const o = numv(q.out);
      const dist = p => { const a = (M.bonus[p] || {})[q.id]; return a && a.t < q.close ? Math.abs(numv(a.a) - o) : NaN; };
      const ds = Object.keys(M.cfg.members || {}).map(dist).filter(Number.isFinite);
      const mine = dist(pid);
      return Number.isFinite(mine) && Math.abs(mine - Math.min(...ds)) < 1e-9 ? q.max : 0;
    }
    if (q.type === 'Tekst') return textMatch(ans.a, q.out) ? q.max : 0;
    return norm(ans.a) === norm(q.out) ? q.max : 0;
  }
  /** Shirtkleuren voor het poppetje (favoriete darter) in de stand en de grafiek. */
  const SHIRTS = ['#d01f2e', '#1f5fd0', '#138a4b', '#e0a106', '#7b3fd0', '#e0620f', '#0f9aa8', '#d03f97', '#3b3b3b', '#8a5a2b'];

  /**
   * Verloop van de stand: na elke sessie (zelfde starttijd) de totale punten per deelnemer.
   * Punten van de beheerder ("gekregen") tellen vanaf het begin mee; bonusvragen op het einde, zodra ze een uitkomst hebben.
   * Geeft { pts: [{t, label}], series: {pid: [totaal per punt]} }.
   */
  function trend(M, uptoRound) {
    const cfg = M.cfg, pids = Object.keys(cfg.members || {});
    const played = [];
    for (const rd of Object.values(M.rounds)) { if (uptoRound && rd.n > uptoRound) continue; for (const m of rd.matches || []) if (m.res && m.start) played.push({ rd, m }); }
    played.sort((x, y) => x.m.start - y.m.start);
    const sessies = [];
    for (const p of played) {
      const last = sessies[sessies.length - 1];
      if (last && last.t === p.m.start) last.list.push(p); else sessies.push({ t: p.m.start, list: [p] });
    }
    const tot = {}, series = {};
    pids.forEach(pid => { tot[pid] = Number(cfg.members[pid].extra) || 0; series[pid] = [tot[pid]]; });
    const pts = [{ t: null, label: 'start' }];
    for (const se of sessies) {
      for (const pid of pids) {
        for (const { rd, m } of se.list) tot[pid] += matchPoints(cfg, rd, m, (M.preds[pid] || {})[m.id], jokerOf(M, pid, rd) === m.id).pts;
        series[pid].push(Math.round(tot[pid] * 100) / 100);
      }
      pts.push({ t: se.t, label: fmtTime(se.t) });
    }
    const klaar = uptoRound ? [] : M.questions.filter(q => q.out !== '' && q.out != null);
    if (klaar.length) {
      for (const pid of pids) { for (const q of klaar) tot[pid] += bonusPoints(M, q, pid) || 0; series[pid].push(Math.round(tot[pid] * 100) / 100); }
      pts.push({ t: null, label: 'bonus' });
    }
    return { pts, series };
  }

  /**
   * Overzicht van één ronde (voor het deelplaatje): stand na die ronde, punten/goed/exact in de ronde,
   * beste sessie, meeste exact en grootste stijger (plaats vóór vs na de ronde).
   */
  function recap(M, n) {
    const cfg = M.cfg, pids = Object.keys(cfg.members || {});
    const rd = M.rounds[n];
    if (!rd) return null;
    const ms = (rd.matches || []).filter(m => m.res && m.start);
    if (!ms.length) return null;
    const upto = (pid, maxN, before) => {
      let t = Number(cfg.members[pid].extra) || 0;
      for (const r of Object.values(M.rounds)) {
        if (r.n > maxN) continue;
        for (const m of r.matches || []) {
          if (!m.res || !m.start || (before && r.n === maxN)) continue;
          t += matchPoints(cfg, r, m, (M.preds[pid] || {})[m.id], jokerOf(M, pid, r) === m.id).pts;
        }
      }
      return Math.round(t * 100) / 100;
    };
    const rank = vals => { const s = pids.slice().sort((a, b) => vals[b] - vals[a]); const out = {}; s.forEach((p, i) => { out[p] = i > 0 && vals[p] === vals[s[i - 1]] ? out[s[i - 1]] : i + 1; }); return out; };
    const voor = {}, na = {};
    pids.forEach(pid => { voor[pid] = upto(pid, n, true); na[pid] = upto(pid, n, false); });
    const rv = rank(voor), rn = rank(na);
    const sessies = {};
    ms.forEach(m => { (sessies[m.start] = sessies[m.start] || []).push(m); });
    const rows = pids.map(pid => {
      let pts = 0, wins = 0, exact = 0, best = { pts: -1, t: null };
      for (const [t, list] of Object.entries(sessies)) {
        let sp = 0;
        for (const m of list) {
          const r = matchPoints(cfg, rd, m, (M.preds[pid] || {})[m.id], jokerOf(M, pid, rd) === m.id);
          sp += r.pts; if (r.win) wins++; if (r.exact) exact++;
        }
        pts += sp;
        if (sp > best.pts) best = { pts: Math.round(sp * 100) / 100, t: +t };
      }
      return { pid, name: cfg.members[pid].name, fav: M.favs[pid] || null, tot: na[pid], ronde: Math.round(pts * 100) / 100,
        wins, exact, pos: rn[pid], posVoor: rv[pid], best };
    }).sort((a, b) => a.pos - b.pos || b.exact - a.exact);
    const maxBy = f => rows.slice().sort((a, b) => f(b) - f(a))[0];
    const top = maxBy(r => r.best.pts), ex = maxBy(r => r.exact), rs = maxBy(r => r.ronde);
    const stijger = n > 1 ? maxBy(r => r.posVoor - r.pos) : null;
    const tr = trend(M, n);
    const starts = ms.map(m => m.start);
    return { n, name: rd.name, played: ms.length, total: (rd.matches || []).length, van: Math.min(...starts), tot: Math.max(...starts), rows,
      bestSessie: top && top.best.t ? { name: top.name, pid: top.pid, pts: top.best.pts, t: top.best.t } : null,
      meesteExact: ex ? { name: ex.name, pid: ex.pid, n: ex.exact } : null,
      rondeScore: rs ? { name: rs.name, pid: rs.pid, pts: rs.ronde } : null,
      stijger: stijger && stijger.posVoor - stijger.pos > 0 ? { name: stijger.name, pid: stijger.pid, van: stijger.posVoor, naar: stijger.pos } : null,
      trend: tr };
  }

  /**
   * Potentie: hoeveel punten iemand nog maximaal kan halen, en of hij de poule nog kan winnen.
   * - Partijen zonder uitslag: volle punten (winnaar + exact, × factor) als de voorspelling er al staat of nog kan;
   *   dicht zonder voorspelling = 0. Partijen die nog niet bestaan (latere rondes) tellen voor iedereen mee.
   * - Joker: ×2 op de jokerpartij, of één keer extra per ronde waarvan de joker nog gekozen kan worden.
   * - Bonusvragen zonder uitkomst: kampioen telt alleen als die speler nog in het toernooi zit; meeste 180's alleen
   *   als die speler nog meedoet of nu (gedeeld) bovenaan staat; andere vragen tellen volledig.
   * Geeft { rows: {pid: {max, nog, bonus: [{id, q, a, max, kans}], race}}, leider }.
   */
  function potential(M, now) {
    const cfg = M.cfg, pids = Object.keys(cfg.members || {}), T = now || Date.now();
    const st = standings(M), cur = {};
    st.rows.forEach(r => { cur[r.pid] = r.t; });
    const leider = Math.max(0, ...st.rows.map(r => r.t));
    const pts = cfg.pts || {}, full = n => ((Number(pts.win) || 0) + (Number(pts.exact) || 0)) * factorOf(cfg, n);
    const EXPECT = [64, 32, 16, 8, 4, 2, 1];
    // wie is er uit? (verloren in een gespeelde partij)
    const spelers = new Set(), uit = new Set();
    for (const rd of Object.values(M.rounds)) for (const m of rd.matches || []) {
      spelers.add(m.a); spelers.add(m.b);
      if (m.res) uit.add(norm(m.res[0] > m.res[1] ? m.b : m.a));
    }
    const vind = a => [...spelers].filter(p => textMatch(a, p));
    const nogErin = a => vind(a).some(p => !uit.has(norm(p)));
    const rows = {};
    for (const pid of pids) {
      let nog = 0;
      for (let n = 1; n <= 7; n++) {
        const rd = M.rounds[n] || { n, matches: [] };
        const ms = rd.matches || [];
        const open = ms.filter(m => !m.res);
        const kan = m => { const p = (M.preds[pid] || {})[m.id]; return (p && p.t < (m.start || Infinity)) || !m.start || T < m.start || m.voorlopig; };
        const vals = open.filter(kan).map(() => full(n));
        const missing = Math.max(0, EXPECT[n - 1] - ms.length);
        for (let i = 0; i < missing; i++) vals.push(full(n));
        nog += vals.reduce((a, b) => a + b, 0);
        if (cfg.joker && vals.length) {
          const jm = jokerOf(M, pid, rd);
          if (jm) { const m = open.find(x => x.id === jm); if (m && kan(m)) nog += full(n); }
          else if (T < roundStart(rd)) nog += full(n); // joker nog te kiezen
        }
      }
      const bonus = [];
      for (const q of M.questions) {
        if (q.out !== '' && q.out != null) continue;
        const ans = (M.bonus[pid] || {})[q.id];
        const geldig = ans && ans.a !== '' && ans.a != null && ans.t < q.close;
        const kanNog = !geldig && T < q.close;
        let kans = geldig || kanNog;
        if (geldig && q.id === 'kampioen') kans = nogErin(ans.a);
        if (geldig && q.id === 'meeste180') {
          const lijst = (M.stats180 && M.stats180.lijst) || [];
          const top = Math.max(0, ...lijst.map(x => x.n));
          const mijn = lijst.find(x => textMatch(ans.a, x.naam));
          kans = nogErin(ans.a) || (!!mijn && mijn.n >= top) || (!lijst.length && vind(ans.a).length > 0);
        }
        if (kans) nog += q.max || 0;
        bonus.push({ id: q.id, q: q.q, a: geldig ? ans.a : '', max: q.max || 0, kans, open: T < q.close });
      }
      nog = Math.round(nog * 100) / 100;
      const max = Math.round(((cur[pid] || 0) + nog) * 100) / 100;
      rows[pid] = { nog, max, bonus, race: max >= leider };
    }
    return { rows, leider };
  }

  function standings(M) {
    const cfg = M.cfg;
    const rows = Object.keys(cfg.members || {}).map(pid => {
      let w = 0, exact = 0, wins = 0, b = 0;
      for (const rd of Object.values(M.rounds)) {
        const jm = jokerOf(M, pid, rd);
        for (const m of rd.matches || []) {
          const r = matchPoints(cfg, rd, m, (M.preds[pid] || {})[m.id], jm === m.id);
          w += r.pts; if (r.exact) exact++; if (r.win) wins++;
        }
      }
      for (const q of M.questions) b += bonusPoints(M, q, pid) || 0;
      w = Math.round(w * 100) / 100;
      // punten die de beheerder iemand heeft gegeven (bijv. bij laat instappen); voor iedereen zichtbaar in de stand
      const x = Math.round((Number(cfg.members[pid].extra) || 0) * 100) / 100;
      return { pid, name: cfg.members[pid].name, fav: M.favs[pid] || null, w, b, x, t: Math.round((w + b + x) * 100) / 100, exact, wins };
    });
    rows.sort((a, b) => b.t - a.t || (cfg.tiebreak === 'exact' ? b.exact - a.exact : 0) || a.name.localeCompare(b.name));
    // plaatsen: gelijke stand (ook na tiebreak) = gedeelde plaats
    rows.forEach((r, i) => {
      const prev = rows[i - 1];
      r.pos = prev && prev.t === r.t && (cfg.tiebreak !== 'exact' || prev.exact === r.exact) ? prev.pos : i + 1;
    });
    // prijzen: gedeelde plaatsen delen het prijzengeld van die plaatsen
    const pot = (cfg.inleg || 0) * rows.length;
    const pr = cfg.prizes || [];
    let i = 0;
    while (i < rows.length) {
      let j = i;
      while (j + 1 < rows.length && rows[j + 1].pos === rows[i].pos) j++;
      let sum = 0;
      for (let k = i; k <= j; k++) sum += (pr[k] || 0);
      for (let k = i; k <= j; k++) rows[k].prize = Math.round(pot * sum / 100 / (j - i + 1) * 100) / 100;
      i = j + 1;
    }
    return { rows, pot };
  }

  // ---------------------------------------------------------------- partijen
  async function matchId(n, a, b) {
    const d = await subtle().digest('SHA-256', te.encode(n + '|' + norm(a) + '|' + norm(b)));
    return 'm' + hex(d).slice(0, 10);
  }
  function parseScore(s, bo) {
    const m = /^\s*(\d{1,2})\s*[-–:]\s*(\d{1,2})\s*$/.exec(String(s == null ? '' : s));
    if (!m) return null;
    const a = +m[1], b = +m[2], need = (bo + 1) / 2;
    if (Math.max(a, b) !== need || Math.min(a, b) >= need) return null;
    return [a, b];
  }
  /** Winnaar van een gespeelde partij, anders null. */
  const winnerOf = m => (m && m.res ? (m.res[0] > m.res[1] ? m.a : m.b) : null);

  /**
   * Volgende ronde vanzelf: partij p in ronde n+1 = winnaar van plek 2p-1 tegen winnaar van plek 2p in ronde n
   * (de volgorde van de loting). Maakt ontbrekende partijen aan (tijd volgt) en werkt nog niet gespeelde partijen bij
   * als een uitslag is verbeterd. Geeft de bijgewerkte rondes terug en welke rondes veranderd zijn.
   */
  async function advance(roundsIn) {
    const rounds = JSON.parse(JSON.stringify(roundsIn || {}));
    const changed = new Set();
    for (let n = 1; n < ROUNDS.length; n++) {
      const rd = rounds[n];
      if (!rd || !rd.matches) continue;
      const byPos = {};
      for (const m of rd.matches) if (m.pos) byPos[m.pos] = m;
      const maxPos = Math.max(0, ...Object.keys(byPos).map(Number));
      for (let p = 1; 2 * p - 1 <= maxPos; p++) {
        const wa = winnerOf(byPos[2 * p - 1]), wb = winnerOf(byPos[2 * p]);
        if (!wa || !wb) continue;
        const def = ROUNDS[n];
        const nx = rounds[n + 1] = rounds[n + 1] || { n: n + 1, name: def.name, bo: def.bo, matches: [] };
        const id = await matchId(n + 1, wa, wb);
        const ex = nx.matches.find(m => m.pos === p);
        if (ex) {
          if (ex.id === id || ex.res) continue; // al goed, of al gespeeld: niet aankomen
          Object.assign(ex, { id, a: wa, b: wb });
        } else if (nx.matches.some(m => m.id === id)) {
          nx.matches.find(m => m.id === id).pos = p; // met de hand of via Excel al toegevoegd
        } else {
          nx.matches.push({ id, a: wa, b: wb, start: null, res: null, pos: p });
        }
        changed.add(n + 1);
      }
    }
    return { rounds, changed: [...changed] };
  }

  // ---------------------------------------------------------------- automatische uitslagen
  const feedCache = {}; // id → {at, data}
  /** De uitslagen van de GitHub Action (hooguit één keer per minuut opgehaald). Geen internet of fout: de vorige, of null. */
  async function getFeed(id) {
    if (!env.feed) return null;
    const c = feedCache[id];
    if (c && env.now() - c.at < 60000) return c.data;
    try {
      const r = await env.feed(FEED_BASE + encodeURIComponent(id) + '.json?m=' + Math.floor(env.now() / 60000));
      if (!r || !r.ok) throw new Error('feed ' + (r && r.status));
      const data = await r.json();
      if (!data || !Array.isArray(data.partijen)) throw new Error('feed leeg');
      feedCache[id] = { at: env.now(), data };
      return data;
    } catch (e) {
      if (c) c.at = env.now(); // niet elke verversing opnieuw proberen
      return c ? c.data : null;
    }
  }
  const wikiCache = {};
  /**
   * De app leest Wikipedia ook zelf, zodat uitslagen er meteen zijn en niet hoeven te wachten op GitHub
   * (dat de geplande runs soms uren te laat start). Alleen uitslagen waarvoor het speelschema en de loting
   * het eens zijn tellen; de rest komt via de GitHub Action (die ook Flashscore en de kwartier-controle heeft).
   */
  async function getWiki(id) {
    const w = WIKI[id];
    if (!w || !WL || !env.wiki) return null;
    const c = wikiCache[id];
    if (c && env.now() - c.at < 60000) return c.data;
    try {
      const url = 'https://en.wikipedia.org/w/api.php?action=parse&prop=wikitext&format=json&formatversion=2&origin=*&page=' + encodeURIComponent(w.title);
      const r = await env.wiki(url);
      if (!r || !r.ok) throw new Error('wiki ' + (r && r.status));
      const j = await r.json();
      const wt = j && j.parse && j.parse.wikitext;
      if (!wt) throw new Error('wiki leeg');
      const data = WL.samenvoegen(WL.leesSchema(wt, w.jaar), WL.leesLoting(wt), [], null).partijen;
      wikiCache[id] = { at: env.now(), data };
      return data;
    } catch (e) {
      if (c) c.at = env.now();
      return c ? c.data : null;
    }
  }
  /** Bron (GitHub) en Wikipedia samen: wat de bron niet heeft, vult Wikipedia aan. */
  function combine(feed, wiki) {
    if (!wiki || !wiki.length) return feed;
    const key = p => p.n + '|' + [norm(p.a), norm(p.b)].sort().join('|');
    const out = feed ? JSON.parse(JSON.stringify(feed)) : { partijen: [], bijgewerkt: null, bron: {} };
    const have = {};
    out.partijen.forEach(p => { have[key(p)] = p; });
    for (const w of wiki) {
      const f = have[key(w)];
      if (!f) { out.partijen.push(w); continue; }
      if (!f.res && w.res) f.res = norm(f.a) === norm(w.a) ? w.res : [w.res[1], w.res[0]];
      if (!f.pos && w.pos) f.pos = w.pos;
      if (f.voorlopig && !w.voorlopig && w.start) { f.start = w.start; delete f.voorlopig; } // Wikipedia heeft de echte tijd al
    }
    out.wiki = true;
    return out;
  }

  const surname = n => {
    const w = norm(n).split(/\s+/), i = w.findIndex((x, j) => j > 0 && /^(van|de|den|der|von|da|di|du|la|le)$/.test(x));
    return (i > 0 ? w.slice(i) : w.slice(-1)).join(' ');
  };
  /** Zelfde spelers (op achternaam, in welke volgorde ook)? Geeft 'recht', 'om' of null. */
  function samePair(m, a, b) {
    const A = surname(m.a), B = surname(m.b), x = surname(a), y = surname(b);
    return A === x && B === y ? 'recht' : A === y && B === x ? 'om' : null;
  }
  const validRes = (res, bo) => Array.isArray(res) && !!parseScore(res[0] + '-' + res[1], bo);

  /**
   * Voegt de uitslagen-bron samen met de rondes van de beheerder. Wat de beheerder zelf invulde (hand/handT) blijft;
   * lege velden worden aangevuld; automatisch ingevulde (auto/autoT) worden bijgewerkt als de bron iets anders zegt.
   * Partijen die er nog niet zijn komen erbij, behalve als de beheerder op die plek al een andere partij heeft.
   */
  async function mergeFeed(roundsIn, feed) {
    const rounds = JSON.parse(JSON.stringify(roundsIn || {}));
    const changed = new Set();
    // Dubbele partijen opruimen (zelfde spelers, andere schrijfwijze, bijv. O'Connor / O’Connor): de eerste blijft
    // (daar staan de voorspellingen op); wat de dubbele wel had en de eerste niet, gaat mee.
    for (const rd of Object.values(rounds)) {
      const keep = [];
      for (const m of rd.matches || []) {
        const twin = keep.find(k => samePair(k, m.a, m.b));
        if (!twin) { keep.push(m); continue; }
        const dir = samePair(twin, m.a, m.b);
        if (!twin.res && m.res) { twin.res = dir === 'om' ? [m.res[1], m.res[0]] : m.res.slice(); twin.auto = true; }
        if (!twin.start && m.start) { twin.start = m.start; twin.autoT = true; }
        if (twin.voorlopig && !m.voorlopig && m.start && !twin.handT) { twin.start = m.start; twin.autoT = true; delete twin.voorlopig; }
        if (!twin.pos && m.pos) twin.pos = m.pos;
        changed.add(rd.n);
      }
      if (rd.matches) rd.matches = keep;
    }
    // Staat dezelfde partij er zowel met een echte tijd als voorlopig in (andere schrijfwijze van een naam),
    // dan telt alleen die met de echte tijd.
    const lijst = ((feed && feed.partijen) || []).filter(f => !f.voorlopig ||
      !((feed && feed.partijen) || []).some(g => g !== f && !g.voorlopig && g.n === f.n && samePair(g, f.a, f.b)));
    for (const f of lijst) {
      const def = ROUNDS[f.n - 1];
      if (!def || !f.a || !f.b) continue;
      const rd = rounds[f.n] = rounds[f.n] || { n: f.n, name: def.name, bo: def.bo, matches: [] };
      rd.matches = rd.matches || [];
      const id = await matchId(f.n, f.a, f.b);
      let m = rd.matches.find(x => x.id === id), dir = m ? (norm(m.a) === norm(f.a) ? 'recht' : 'om') : null;
      if (!m) { m = rd.matches.find(x => samePair(x, f.a, f.b)); dir = m ? samePair(m, f.a, f.b) : null; }
      const res = validRes(f.res, rd.bo) ? (dir === 'om' ? [f.res[1], f.res[0]] : f.res.slice()) : null;
      if (!m) {
        if (f.pos && rd.matches.some(x => x.pos === f.pos)) continue;
        const nm = { id, a: f.a, b: f.b, start: f.start || null, res, pos: f.pos || null, nr: f.nr || null, auto: !!res, autoT: !!f.start };
        if (f.voorlopig) nm.voorlopig = true;
        rd.matches.push(nm);
        changed.add(f.n);
        continue;
      }
      if (res && !m.hand && (!m.res || (m.auto && (m.res[0] !== res[0] || m.res[1] !== res[1])))) {
        m.res = res; m.auto = true; changed.add(f.n);
      }
      if (f.start && !m.handT && (!m.start || (m.autoT && m.start !== f.start))) {
        m.start = f.start; m.autoT = true; changed.add(f.n);
      }
      if (!m.handT && m.autoT && !!m.voorlopig !== !!f.voorlopig) {
        if (f.voorlopig) m.voorlopig = true; else delete m.voorlopig;
        changed.add(f.n);
      }
      if (f.pos && !m.pos && !rd.matches.some(x => x.pos === f.pos)) { m.pos = f.pos; changed.add(f.n); }
      if (f.nr && m.nr !== f.nr) { m.nr = f.nr; changed.add(f.n); }
    }
    return { rounds, changed: [...changed] };
  }

  /** In load(): bron ophalen en samenvoegen. Zet M.feed (status), M.feedChanged (rondes) en M.vrgChanged. */
  async function applyFeed(M) {
    M.feed = null; M.feedChanged = []; M.vrgChanged = false; M.stats180 = null;
    if (!M.cfg || M.cfg.kind !== 'darts' || M.cfg.auto === false) return;
    const id = M.cfg.feed || DEFAULT_FEED;
    const [bron, wiki] = await Promise.all([getFeed(id), getWiki(id)]);
    const feed = combine(bron, wiki);
    if (!feed) return;
    const r = await mergeFeed(M.rounds, feed);
    M.rounds = r.rounds; M.feedChanged = r.changed;
    M.feed = { at: feed.bijgewerkt || null, naam: feed.naam || '', bron: feed.bron || {}, wiki: !!feed.wiki };
    M.stats180 = feed.stats180 && Array.isArray(feed.stats180.lijst) && feed.stats180.lijst.length ? feed.stats180 : null;
    // bonusvraag wereldkampioen vanzelf invullen zodra de finale gespeeld is
    const fin = (M.rounds[7] && M.rounds[7].matches || []).find(m => m.res);
    const q = M.questions.find(x => x.id === 'kampioen');
    if (fin && q && (q.out === '' || q.out == null || (q.auto && q.out !== winnerOf(fin)))) {
      M.questions = M.questions.map(x => (x === q ? Object.assign({}, x, { out: winnerOf(fin), auto: true }) : x));
      M.vrgChanged = true;
    }
  }

  /** Epoch → 'JJJJ-MM-DDTUU:MM' in NL-tijd (voor een datetime-local-veld). */
  function amsLocal(t) {
    if (!t) return '';
    const off = amsOffset(t), d = new Date(t + off);
    const p = n => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
  }
  function fromAmsLocal(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(s || ''));
    return m ? amsToEpoch(+m[1], +m[2], +m[3], +m[4], +m[5]) : null;
  }

  function scoreOptions(bo) {
    const n = (bo + 1) / 2, o = [];
    for (let i = 0; i < n; i++) o.push([n, i]);
    for (let i = n - 1; i >= 0; i--) o.push([i, n]);
    return o;
  }

  const api = {
    DEFAULT_DB, FEED_BASE, DEFAULT_FEED, ROUNDS, getFeed, getWiki, combine, mergeFeed, applyFeed, samePair, setEnv: e => Object.assign(env, e), cleanCode, derive, me, loginCode, useLoginCode,
    myPoules, remember, forget, known, put, del, fetchAll, build, load, create, join, defaultCfg, defaultQuestions,
    amsToEpoch, fmtTime, matchPoints, jokerOf, bonusPoints, standings, potential, trend, recap, SHIRTS, roundStart, factorOf, matchId, parseScore,
    scoreOptions, norm, numv, textMatch, samePub, pubOf, advance, winnerOf, amsLocal, fromAmsLocal
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Poule = api;
})(typeof window !== 'undefined' ? window : globalThis);
