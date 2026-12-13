#!/usr/bin/env node
/* Uitslagen ophalen voor de darts-poule (draait elk kwartier in GitHub, zie .github/workflows/uitslagen.yml).

   Bronnen (allebei zonder account):
   - Wikipedia (hoofdbron): het speelschema (datum + sessietijd per partij, uitslagen) en de loting (volgorde).
   - Flashscore (reserve): uitslagen van afgelopen partijen, voor als Wikipedia achterloopt.

   Uitkomst: één JSON-bestand met alle partijen (ronde, plek in het schema, spelers, start van de sessie, uitslag).
   De app leest dat en vult alleen aan wat de beheerder nog niet zelf heeft ingevuld.

   Een uitslag komt pas in het bestand als hij te vertrouwen is:
   - twee bronnen zeggen hetzelfde (schema + loting op Wikipedia, of Wikipedia + Flashscore), of
   - dezelfde uitslag stond er de vorige keer ook al (dus minstens een kwartier zo).
   Zo telt een foute of half-ingevulde bewerking op Wikipedia niet meteen mee.

   (Een push die dit bestand verandert start meteen een extra run.)

   Gebruik:
     node tools/uitslagen.js <uit.json> [vorige.json]      ophalen en wegschrijven
     node tools/uitslagen.js --test <wiki.txt> [fs.html]   alleen lezen uit bestanden en tonen
*/
'use strict';

const TOERNOOI = {
  id: 'wk-darts-2027',
  naam: 'WK Darts 2026/27',
  wiki: '2027 PDC World Darts Championship',
  flashscore: 'https://www.flashscore.com/darts/world/pdc-world-championship/results/',
  jaar: 2026,            // het jaar waarin het toernooi begint (januari = jaar + 1)
  van: Date.UTC(2026, 11, 1), tot: Date.UTC(2027, 0, 5)
};
const BO = [5, 5, 7, 7, 9, 11, 13];
const RONDE = { '1': 1, '2': 2, '3': 3, '4': 4, QF: 5, SF: 6, F: 7 };
const MAANDEN = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

// ------------------------------------------------------------------ hulpjes
const norm = s => String(s == null ? '' : s).trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/ß/g, 'ss').replace(/ł/g, 'l')
  .replace(/([a-z])(?:ue|oe|ae)/g, (m, x) => x + m[1]).replace(/\s+/g, ' '); // Grüllich = Gruellich
const tokens = s => norm(s).split(/[\s\-.']+/).filter(Boolean);
const paar = (a, b) => [norm(a), norm(b)].sort().join('|');

/** Geldige setstand voor deze ronde? (één speler precies het benodigde aantal sets) */
function geldig(res, n) {
  if (!res) return false;
  const need = (BO[n - 1] + 1) / 2;
  return Math.max(res[0], res[1]) === need && Math.min(res[0], res[1]) < need;
}

/** Tekst uit een wikicel: links → naam, sjablonen/refs/opmaak weg. */
function celTekst(c) {
  let s = String(c || '');
  s = s.replace(/<ref[^>]*\/>/g, '').replace(/<ref[^>]*>[\s\S]*?<\/ref>/g, '');
  s = s.replace(/^\s*(?:[a-z-]+\s*=\s*(?:"[^"]*"|[^\s|]+)\s*)+\|(?!\|)/i, ''); // style="..." |
  s = s.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1');
  s = s.replace(/\{\{(?:flagicon|flag)[^}]*\}\}/gi, '');
  return s;
}
function speler(c) {
  let s = celTekst(c);
  const vet = /'''/.test(s);
  s = s.replace(/\{\{[^}]*\}\}/g, '').replace(/'{2,}/g, '').replace(/&nbsp;/g, ' ');
  s = s.replace(/\(\s*\d+\s*\)/g, '').replace(/\b\d{2,3}[.,]\d{1,2}\b/g, '').replace(/\s+/g, ' ').trim();
  if (!/[a-z]/i.test(s) || /^(tbd|tba|winner|loser)\b/i.test(s)) return null;
  return { naam: s, vet };
}
function stand(c) {
  const s = String(c || '');
  let m = /\{\{\s*dart score\s*\|\s*(\d{1,2})\s*\|\s*(\d{1,2})/i.exec(s);
  if (!m) m = /(?:^|[^\d.])(\d{1,2})\s*(?:[-–—:]|&ndash;|\{\{\s*ndash\s*\}\})\s*(\d{1,2})(?![\d.])/.exec(celTekst(s));
  return m ? [+m[1], +m[2]] : null;
}

// ------------------------------------------------------------------ Wikipedia: speelschema
/** Alle partijen uit het hoofdstuk Schedule: {nr, n, a, b, start, res, avgA, avgB}. */
function leesSchema(wt, jaar) {
  const sect = /==\s*Schedule\s*==([\s\S]*?)\n==[^=]/.exec(wt);
  if (!sect) return [];
  const out = [];
  let dag = null, tijd = null, ronde = null;
  for (const raw of sect[1].split('\n')) {
    const line = raw.trim();
    const d = /title\s*=\s*(?:[A-Za-z]+,\s*)?(\d{1,2})\s+([A-Za-z]+)(?:\s+(\d{4}))?/.exec(line);
    if (d && /hidden begin/i.test(line)) {
      const mo = MAANDEN.indexOf(d[2].toLowerCase());
      if (mo >= 0) dag = { y: d[3] ? +d[3] : (mo < 6 ? jaar + 1 : jaar), mo, d: +d[1] };
      continue;
    }
    const t = /session\s*\(\s*(\d{1,2})[:.](\d{2})/i.exec(line);
    if (t) { tijd = { h: +t[1], mi: +t[2] }; continue; }
    if (!line.startsWith('|') || !line.includes('||') || /^\|[-+}]/.test(line)) continue;
    const cells = line.replace(/^\|\s*/, '').split('||');
    const nr = parseInt(celTekst(cells[0]).replace(/'/g, ''), 10);
    if (!Number.isFinite(nr)) continue;
    let i = 1;
    if (/rowspan/i.test(cells[1]) || RONDE[celTekst(cells[1]).trim()] !== undefined) {
      const r = celTekst(cells[1]).replace(/rowspan\s*=\s*"?\d+"?\s*\|?/i, '').trim();
      ronde = RONDE[r] || null;
      i = 2;
    }
    if (!ronde || !dag || !tijd) continue;
    const A = speler(cells[i]), B = speler(cells[i + 2]);
    if (!A || !B) continue;
    let res = stand(cells[i + 1]);
    if (res && !geldig(res, ronde)) res = null;
    // vetgedrukt = winnaar; als dat niet past bij de stand, vertrouwen we de stand niet
    if (res && (A.vet || B.vet) && (A.vet !== (res[0] > res[1]) || B.vet !== (res[1] > res[0]))) res = null;
    const avg = c => { const m = /\b(\d{2,3}[.,]\d{1,2})\b/.exec(celTekst(c).replace(/\{\{[^}]*\}\}/g, '')); return m ? +m[1].replace(',', '.') : null; };
    out.push({
      nr, n: ronde, a: A.naam, b: B.naam, res,
      start: Date.UTC(dag.y, dag.mo, dag.d, tijd.h, tijd.mi), // GMT = UTC in december/januari
      avgA: avg(cells[i]), avgB: avg(cells[i + 2])
    });
  }
  return out;
}

// ------------------------------------------------------------------ Wikipedia: loting (brackets)
/** Splitst een sjabloon in parameters op de '|' die niet binnen [[...]] of {{...}} staan. */
function parameters(tekst) {
  const out = [];
  let diep = 0, cur = '';
  for (let i = 0; i < tekst.length; i++) {
    const two = tekst.substr(i, 2);
    if (two === '{{' || two === '[[') { diep++; cur += two; i++; continue; }
    if ((two === '}}' || two === ']]') && diep > 0) { diep--; cur += two; i++; continue; }
    if (tekst[i] === '|' && diep === 0) { out.push(cur); cur = ''; continue; }
    cur += tekst[i];
  }
  out.push(cur);
  return out;
}
/** Naam uit een bracket-veld: {{PDCFlag|Naam|avg=}}, {{PDCFlag|txt=Naam|flag=POL}}, of {{flagicon|IRL}} [[Naam]]. */
function bracketNaam(v) {
  const pf = /PDCFlag\s*\|([^}]*)\}\}/i.exec(v);
  if (pf) {
    const ps = parameters(pf[1]);
    const txt = ps.find(x => /^\s*txt\s*=/.test(x));
    const naam = txt ? txt.replace(/^\s*txt\s*=/, '') : ps.find(x => !x.includes('='));
    if (naam && naam.trim()) return celTekst(naam).trim();
  }
  const sp = speler(v);
  return sp ? sp.naam : null;
}
/**
 * Uit de brackets onder Draw: plek per paar in elke ronde (de volgorde van de loting), en uitslagen per ronde.
 * 16TeamBracket = één van de acht secties (ronde 1–4); 8TeamBracket = de finales (KF, HF, finale).
 */
function leesLoting(wt) {
  const sect = /==\s*Draw\s*==([\s\S]*?)(?:\n==[^=]|$)/.exec(wt);
  const plek = new Map(), uitslag = [];
  if (!sect) return { plek, uitslag };
  const blokken = sect[1].split(/\{\{\s*#invoke:\s*bracket\s*\|/i).slice(1);
  let sectie = 0;
  for (const blok of blokken) {
    const soort = /^(\d+)TeamBracket/i.exec(blok);
    if (!soort) continue;
    const grootte = +soort[1];
    const eerste = grootte === 16 ? 1 : grootte === 8 ? 5 : null;
    if (!eerste) continue;
    const teams = {}, scores = {};
    for (const p of parameters(blok)) {
      const m = /^\s*RD(\d)-(team|score)(\d+)\s*=([\s\S]*)$/.exec(p);
      if (!m) continue;
      const k = m[1] + '-' + (+m[3]);
      if (m[2] === 'team') { const naam = bracketNaam(m[4]); if (naam) teams[k] = naam; }
      else { const v = parseInt(m[4], 10); if (Number.isFinite(v)) scores[k] = v; }
    }
    for (let rd = 1; rd <= 4; rd++) {
      const n = eerste + rd - 1;
      if (n > 7) break;
      const perRonde = grootte >> rd; // partijen in deze ronde binnen dit blok
      for (let j = 1; j <= perRonde; j++) {
        const a = teams[rd + '-' + (2 * j - 1)], b = teams[rd + '-' + (2 * j)];
        if (!a || !b) continue;
        const pos = grootte === 16 ? sectie * perRonde + j : j;
        plek.set(n + '|' + paar(a, b), pos);
        const sa = scores[rd + '-' + (2 * j - 1)], sb = scores[rd + '-' + (2 * j)];
        if (Number.isFinite(sa) && Number.isFinite(sb) && geldig([sa, sb], n)) uitslag.push({ n, a, b, res: [sa, sb] });
      }
    }
    if (grootte === 16) sectie++;
  }
  return { plek, uitslag };
}

// ------------------------------------------------------------------ Flashscore (reserve)
/** Afgelopen partijen uit de pagina-data: {a, b, res} met de namen uit de link (achternaam-voornaam). */
function leesFlashscore(html) {
  const out = [];
  for (const m of String(html || '').matchAll(/initialFeeds\[['"](?:results|summary-results)['"]\]\s*=\s*\{\s*data:\s*`([^`]*)`/g)) {
    for (const rec of m[1].split('~')) {
      if (!rec.startsWith('AA÷')) continue;
      const f = {};
      for (const kv of rec.split('¬')) { const i = kv.indexOf('÷'); if (i > 0 && !(kv.slice(0, i) in f)) f[kv.slice(0, i)] = kv.slice(i + 1); }
      if (f.AB !== '3' || !f.WU || !f.WV) continue; // 3 = afgelopen
      const ga = parseInt(f.AG, 10), gb = parseInt(f.AH, 10);
      if (!Number.isFinite(ga) || !Number.isFinite(gb)) continue;
      if (!out.some(x => x.id === f.AA)) out.push({ a: f.WU, b: f.WV, res: [ga, gb], id: f.AA });
    }
  }
  return out;
}
/** Past een Flashscore-naam (link, bv. "van-gerwen-michael") bij een volledige naam? 2 = precies, 1 = deels, 0 = nee. */
function lijkt(slug, naam) {
  const A = tokens(slug), B = tokens(naam);
  if (A.slice().sort().join(' ') === B.slice().sort().join(' ')) return 2;
  if (A.join('') === B.join('') || A.slice().reverse().join('') === B.join('')) return 2; // "zong-xiao-chen" = "Xiaochen Zong"
  // deels: achternaam gedeeld ("kumar-nitan" ~ "Nitin Kumar"), of zelfde voornaam en bijna dezelfde achternaam ("scuut-connor" ~ "Connor Scutt")
  const achterA = A.slice(0, -1), voorA = A[A.length - 1], achterB = B.slice(1), voorB = B[0];
  const tussen = new Set(['van', 'de', 'den', 'der', 'von', 'la', 'le', 'du', 'da', 'di', 'del', 'ter', 'ten']);
  if (achterA.some(t => t.length > 2 && !tussen.has(t) && achterB.includes(t))) return 1;
  if (voorA === voorB && afstand(achterA.join(''), achterB.join('')) <= 2) return 1;
  return 0;
}
function afstand(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
const zelfdeSpeler = (slug, naam) => lijkt(slug, naam) === 2;
/** Zelfde partij? Minstens één speler precies, de ander minstens deels (spelfouten als "Scuut" voor "Scutt"). */
function zelfdePartij(x, a, b) {
  const recht = [lijkt(x.a, a), lijkt(x.b, b)], om = [lijkt(x.a, b), lijkt(x.b, a)];
  const ok = r => Math.min(...r) >= 1 && r[0] + r[1] >= 3;
  return ok(recht) ? 'recht' : ok(om) ? 'om' : null;
}

// ------------------------------------------------------------------ samenvoegen
/**
 * Maakt de lijst partijen voor de app. vorige = de vorige uitkomst (voor de controle "stond er al").
 * Geeft {partijen, kand} terug; kand = wat we nu zien maar nog niet vertrouwen.
 */
function samenvoegen(schema, loting, fs, vorige) {
  const oudeKand = (vorige && vorige.kand) || {};
  const oudeRes = {};
  for (const p of (vorige && vorige.partijen) || []) if (p.res) oudeRes[p.n + '|' + paar(p.a, p.b)] = p;
  const kand = {};
  const partijen = [];
  const winnaarOp = {}; // ronde → plek → winnaar (genormaliseerd)

  const rij = schema.slice().sort((x, y) => x.n - y.n || x.nr - y.nr);
  for (const s of rij) {
    const sleutel = s.n + '|' + paar(s.a, s.b);
    const richt = (a, res) => (norm(a) === norm(s.a) ? res : [res[1], res[0]]);
    const bronnen = [];
    if (s.res) bronnen.push(s.res);
    const br = loting.uitslag.find(u => u.n === s.n && paar(u.a, u.b) === paar(s.a, s.b));
    if (br) bronnen.push(richt(br.a, br.res));
    const kandidaten = fs.filter(x => zelfdePartij(x, s.a, s.b));
    const f = kandidaten.length === 1 ? kandidaten[0] : null; // twijfel = niet gebruiken
    if (f && geldig(f.res, s.n)) bronnen.push(zelfdePartij(f, s.a, s.b) === 'recht' ? f.res : [f.res[1], f.res[0]]);

    let res = null;
    const txt = r => r[0] + '-' + r[1];
    const verschil = new Set(bronnen.map(txt));
    if (verschil.size === 1) {
      const r = bronnen[0];
      const eerder = oudeRes[sleutel];
      if (bronnen.length >= 2 || oudeKand[sleutel] === txt(r) || (eerder && txt(richt(eerder.a, eerder.res)) === txt(r))) res = r;
      else kand[sleutel] = txt(r);
    } else if (verschil.size > 1) {
      // bronnen zijn het oneens: alleen een eerder vertrouwde uitslag houden als één bron die nog geeft
      const eerder = oudeRes[sleutel];
      if (eerder && verschil.has(txt(richt(eerder.a, eerder.res)))) res = richt(eerder.a, eerder.res);
    }

    let pos = loting.plek.get(sleutel) || null;
    if (!pos && s.n > 1) {
      const w = winnaarOp[s.n - 1] || {};
      for (const p of Object.keys(w)) {
        const q = +p, partner = q % 2 ? q + 1 : q - 1;
        const set = new Set([w[q], w[partner]]);
        if (set.has(norm(s.a)) && set.has(norm(s.b))) { pos = Math.ceil(q / 2); break; }
      }
    }
    if (res && pos) (winnaarOp[s.n] = winnaarOp[s.n] || {})[pos] = norm(res[0] > res[1] ? s.a : s.b);
    partijen.push({ n: s.n, nr: s.nr, pos, a: s.a, b: s.b, start: s.start, res });
  }
  return { partijen, kand };
}

// ------------------------------------------------------------------ ophalen
const UA = 'PouleApp/1.0 (https://github.com/Woetoe/poule-app; uitslagen voor een vriendenpoule)';
const BROWSER = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
async function haal(url, ua) {
  const r = await fetch(url, { headers: { 'User-Agent': ua }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(url + ' gaf ' + r.status);
  return r.text();
}
async function ophalen(T, vorige) {
  const wiki = await haal('https://en.wikipedia.org/w/index.php?action=raw&title=' + encodeURIComponent(T.wiki.replace(/ /g, '_')), UA);
  let fsHtml = '', fsFout = null;
  try { fsHtml = await haal(T.flashscore, BROWSER); } catch (e) { fsFout = String(e.message || e); }
  return bouw(T, wiki, fsHtml, vorige, fsFout);
}
function bouw(T, wiki, fsHtml, vorige, fsFout) {
  const schema = leesSchema(wiki, T.jaar), loting = leesLoting(wiki), fs = leesFlashscore(fsHtml);
  const { partijen, kand } = samenvoegen(schema, loting, fs, vorige);
  return {
    v: 1, toernooi: T.id, naam: T.naam, bo: BO, partijen, kand,
    bron: { wikipedia: 'https://en.wikipedia.org/wiki/' + T.wiki.replace(/ /g, '_'), schema: schema.length, loting: loting.plek.size, flashscore: fsFout ? 'niet bereikbaar' : fs.length }
  };
}
/** Zelfde inhoud? (zonder tijdstempel) */
const zelfde = (x, y) => !!x && !!y && JSON.stringify(Object.assign({}, x, { bijgewerkt: 0 })) === JSON.stringify(Object.assign({}, y, { bijgewerkt: 0 }));

module.exports = { TOERNOOI, leesSchema, leesLoting, leesFlashscore, samenvoegen, bouw, zelfdeSpeler, zelfdePartij, geldig, zelfde };

if (require.main === module) {
  (async () => {
    const fs = require('fs');
    const arg = process.argv.slice(2);
    if (arg[0] === '--test') {
      const uit = bouw(TOERNOOI, fs.readFileSync(arg[1], 'utf8'), arg[2] ? fs.readFileSync(arg[2], 'utf8') : '', null);
      console.log(JSON.stringify(uit, null, 1));
      return;
    }
    const [doel, vorigPad] = arg;
    if (!doel) { console.error('Gebruik: node tools/uitslagen.js <uit.json> [vorige.json]'); process.exit(2); }
    const nu = Date.now();
    let vorige = null;
    try { vorige = JSON.parse(fs.readFileSync(vorigPad || doel, 'utf8')); } catch (e) { /* eerste keer */ }
    if (nu < TOERNOOI.van || nu > TOERNOOI.tot) { console.log('Buiten de toernooiperiode: niets te doen.'); return; }
    const uit = await ophalen(TOERNOOI, vorige);
    if (!uit.partijen.length) throw new Error('Geen partijen gevonden op Wikipedia: is de pagina veranderd?');
    if (zelfde(uit, vorige)) { console.log('Niets veranderd (' + uit.partijen.length + ' partijen).'); return; }
    uit.bijgewerkt = nu;
    fs.writeFileSync(doel, JSON.stringify(uit));
    const klaar = uit.partijen.filter(p => p.res).length;
    console.log(`${uit.partijen.length} partijen, ${klaar} uitslagen, ${Object.keys(uit.kand).length} nog te bevestigen. Bronnen:`, uit.bron);
  })().catch(e => { console.error(e); process.exit(1); });
}
