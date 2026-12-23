/* Uitslagen van het WK darts lezen uit Wikipedia (speelschema + loting) en Flashscore.
   Gedeeld door de app (web/poule.js, rechtstreeks Wikipedia lezen) en de GitHub Action (tools/uitslagen.js).
   In de browser: window.WikiLees; in Node: require('./wikilees.js'). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WikiLees = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const BO = [5, 5, 7, 7, 9, 11, 13];
  const RONDE = { '1': 1, '2': 2, '3': 3, '4': 4, QF: 5, SF: 6, F: 7 };
  const MAANDEN = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

  // ------------------------------------------------------------------ hulpjes
  const norm = s => String(s == null ? '' : s).trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’‘`´]/g, "'")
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
  /** Een tabelrij splitsen op '||', maar niet binnen {{...}} of [[...]] (bijv. {{PDCFlag|Naam||avg=}}). */
  function cellen(rij) {
    const out = [];
    let diep = 0, cur = '';
    for (let i = 0; i < rij.length; i++) {
      const two = rij.substr(i, 2);
      if (two === '{{' || two === '[[') { diep++; cur += two; i++; continue; }
      if ((two === '}}' || two === ']]') && diep > 0) { diep--; cur += two; i++; continue; }
      if (two === '||' && diep === 0) { out.push(cur); cur = ''; i++; continue; }
      cur += rij[i];
    }
    out.push(cur);
    return out;
  }

  function speler(c) {
    const raw = String(c || '');
    // nieuwe schrijfwijze: {{PDCFlag|Naam|avg=96.96|b=1}} (b=1 = winnaar), ook {{PDCFlag|txt=Naam|flag=POL}}
    const pf = /PDCFlag\s*\|([^{}]*)\}\}/i.exec(raw);
    if (pf) {
      const ps = parameters(pf[1]);
      const txt = ps.find(x => /^\s*txt\s*=/.test(x));
      const naam = celTekst(txt ? txt.replace(/^\s*txt\s*=/, '') : (ps.find(x => !x.includes('=')) || '')).replace(/'{2,}/g, '').trim();
      if (!/[a-z]/i.test(naam) || /^(tbd|tba|winner|loser)\b/i.test(naam)) return null;
      const av = ps.find(x => /^\s*avg\s*=/.test(x));
      const avg = av ? parseFloat(av.replace(/^\s*avg\s*=/, '').replace(',', '.')) : NaN;
      return { naam: naam.replace(/[’‘`´]/g, "'"), vet: /'''/.test(raw) || ps.some(x => /^\s*b\s*=\s*1\s*$/.test(x)), avg: isFinite(avg) ? avg : null };
    }
    let s = celTekst(raw);
    const vet = /'''/.test(s);
    const am = /\b(\d{2,3}[.,]\d{1,2})\b/.exec(s.replace(/\{\{[^}]*\}\}/g, ''));
    s = s.replace(/\{\{[^}]*\}\}/g, '').replace(/'{2,}/g, '').replace(/&nbsp;/g, ' ');
    s = s.replace(/\(\s*\d+\s*\)/g, '').replace(/\b\d{2,3}[.,]\d{1,2}\b/g, '').replace(/\s+/g, ' ').trim();
    if (!/[a-z]/i.test(s) || /^(tbd|tba|winner|loser)\b/i.test(s)) return null;
    return { naam: s.replace(/[’‘`´]/g, "'"), vet, avg: am ? +am[1].replace(',', '.') : null };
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
    const rondeStart = {}; // ronde → eerste sessie (ook als de namen er nog niet staan)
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
      const cells = cellen(line.replace(/^\|\s*/, ''));
      const nr = parseInt(celTekst(cells[0]).replace(/'/g, ''), 10);
      if (!Number.isFinite(nr)) continue;
      let i = 1;
      if (/rowspan/i.test(cells[1]) || RONDE[celTekst(cells[1]).trim()] !== undefined) {
        const r = celTekst(cells[1]).replace(/rowspan\s*=\s*"?\d+"?\s*\|?/i, '').trim();
        ronde = RONDE[r] || null;
        i = 2;
      }
      if (!ronde || !dag || !tijd) continue;
      const t0 = Date.UTC(dag.y, dag.mo, dag.d, tijd.h, tijd.mi);
      if (!rondeStart[ronde] || t0 < rondeStart[ronde]) rondeStart[ronde] = t0;
      const A = speler(cells[i]), B = speler(cells[i + 2]);
      if (!A || !B) continue;
      let res = stand(cells[i + 1]);
      if (res && !geldig(res, ronde)) res = null;
      // vetgedrukt = winnaar; als dat niet past bij de stand, vertrouwen we de stand niet
      if (res && (A.vet || B.vet) && (A.vet !== (res[0] > res[1]) || B.vet !== (res[1] > res[0]))) res = null;
      out.push({
        nr, n: ronde, a: A.naam, b: B.naam, res,
        start: Date.UTC(dag.y, dag.mo, dag.d, tijd.h, tijd.mi), // GMT = UTC in december/januari
        avgA: A.avg, avgB: B.avg
      });
    }
    out.rondeStart = rondeStart;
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
    const plek = new Map(), uitslag = [], paren = [];
    if (!sect) return { plek, uitslag, paren };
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
        if (m[2] === 'team') { const naam = bracketNaam(m[4]); if (naam) teams[k] = naam.replace(/[’‘`´]/g, "'"); }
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
          paren.push({ n, pos, a, b });
          const sa = scores[rd + '-' + (2 * j - 1)], sb = scores[rd + '-' + (2 * j)];
          if (Number.isFinite(sa) && Number.isFinite(sb) && geldig([sa, sb], n)) uitslag.push({ n, a, b, res: [sa, sb] });
        }
      }
      if (grootte === 16) sectie++;
    }
    return { plek, uitslag, paren };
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

    // Latere rondes staan pas met namen in het speelschema als de PDC de volgorde bekendmaakt.
    // Paren die al vaststaan (loting/bracket) komen er alvast bij, met als start de eerste sessie van die ronde.
    const rondeStart = schema.rondeStart || {};
    // vergelijken op achternaam: de loting en het schema schrijven voornamen soms anders ("Robert Owen" / "Rob Owen")
    const achter = n => { const w = norm(n).split(' '), i = w.findIndex((t, j) => j > 0 && /^(van|de|den|der|von|da|di|du|la|le)$/.test(t)); return (i > 0 ? w.slice(i) : w.slice(-1)).join(' '); };
    const paarA = (a, b) => [achter(a), achter(b)].sort().join('|');
    const inSchema = new Set(schema.map(x => x.n + '|' + paarA(x.a, x.b)));
    const extra = (loting.paren || []).filter(x => x.n > 1 && rondeStart[x.n] && !inSchema.has(x.n + '|' + paarA(x.a, x.b)))
      .map(x => ({ nr: 1000 + x.n * 100 + x.pos, n: x.n, a: x.a, b: x.b, res: null, start: rondeStart[x.n], voorlopig: true }));
    const rij = schema.concat(extra).sort((x, y) => x.n - y.n || x.nr - y.nr);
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
      const pt = { n: s.n, nr: s.nr, pos, a: s.a, b: s.b, start: s.start, res };
      if (s.voorlopig) pt.voorlopig = true; // speeltijd nog niet bekend: start = eerste sessie van de ronde (uiterste sluittijd)
      partijen.push(pt);
    }
    // Nog niet in schema of bracket, maar beide winnaars bekend: die partij staat ook al vast.
    for (let n = 1; n < 7; n++) {
      const w = winnaarOp[n] || {}, volgende = n + 1;
      if (!rondeStart[volgende]) continue;
      const bezet = new Set(partijen.filter(p => p.n === volgende && p.pos).map(p => p.pos));
      const naam = {};
      partijen.filter(p => p.n === n && p.res).forEach(p => { naam[norm(p.res[0] > p.res[1] ? p.a : p.b)] = p.res[0] > p.res[1] ? p.a : p.b; });
      for (const q of Object.keys(w).map(Number).filter(q => q % 2 === 1)) {
        const pos = (q + 1) / 2;
        if (bezet.has(pos) || !w[q + 1]) continue;
        const a = naam[w[q]], b = naam[w[q + 1]];
        if (!a || !b) continue;
        partijen.push({ n: volgende, nr: 1000 + volgende * 100 + pos, pos, a, b, start: rondeStart[volgende], res: null, voorlopig: true });
        bezet.add(pos);
      }
    }
    return { partijen, kand };
  }

  return { BO, norm, paar, geldig, leesSchema, leesLoting, leesFlashscore, samenvoegen, zelfdeSpeler, zelfdePartij };
}));
