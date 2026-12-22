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
  stats180: 'https://dartsuk.co.uk/world-darts-championship-2027-stats/', // meeste 180's per speler (geen account nodig)
  jaar: 2026,            // het jaar waarin het toernooi begint (januari = jaar + 1)
  van: Date.UTC(2026, 11, 1), tot: Date.UTC(2027, 0, 5)
};
const { BO, leesSchema, leesLoting, leesFlashscore, samenvoegen, zelfdeSpeler, zelfdePartij, geldig } = require('../web/wikilees.js');

// ------------------------------------------------------------------ ophalen
const UA = 'PouleApp/1.0 (https://github.com/Woetoe/poule-app; uitslagen voor een vriendenpoule)';
const BROWSER = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
async function haal(url, ua) {
  const r = await fetch(url, { headers: { 'User-Agent': ua }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(url + ' gaf ' + r.status);
  return r.text();
}
/**
 * Meeste 180's van het toernooi, uit de tabel "Most 180s at the Worlds › 2027 leaders" op dartsuk.co.uk.
 * Geeft [{naam, n, partijen}] (hoogstens 10) of [] als de tabel er niet (meer) zo uitziet.
 */
function lees180(html) {
  const s = String(html || '');
  const i = s.search(/Most 180s at the Worlds\s*<\/h2>/i);
  if (i < 0) return [];
  const t = s.slice(i, s.indexOf('</table>', i));
  const out = [];
  for (const m of t.matchAll(/<tr>\s*<td>\s*\d+\s*<\/td>\s*<td>(?:<a[^>]*>)?([^<]+)(?:<\/a>)?<\/td>\s*<td>(?:<b>)?\s*(\d+)\s*(?:<\/b>)?<\/td>\s*<td>\s*(\d+)\s*<\/td>/g)) {
    const naam = m[1].replace(/&#0?39;|&apos;/g, "'").replace(/&amp;/g, '&').trim();
    if (naam) out.push({ naam, n: +m[2], partijen: +m[3] });
  }
  return out.slice(0, 10);
}
async function ophalen(T, vorige) {
  const wiki = await haal('https://en.wikipedia.org/w/index.php?action=raw&title=' + encodeURIComponent(T.wiki.replace(/ /g, '_')), UA);
  let fsHtml = '', fsFout = null;
  try { fsHtml = await haal(T.flashscore, BROWSER); } catch (e) { fsFout = String(e.message || e); }
  const uit = bouw(T, wiki, fsHtml, vorige, fsFout);
  // 180's: hooguit elk half uur ophalen; lukt het niet, dan blijft de vorige lijst staan
  const oud = vorige && vorige.stats180;
  if (T.stats180 && (!oud || Date.now() - (oud.opgehaald || 0) > 30 * 60000)) {
    try {
      const lijst = lees180(await haal(T.stats180, BROWSER));
      if (lijst.length) uit.stats180 = { lijst, bron: T.stats180, opgehaald: Date.now() };
      else if (oud) uit.stats180 = oud;
    } catch (e) { if (oud) uit.stats180 = oud; }
  } else if (oud) uit.stats180 = oud;
  return uit;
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
const zelfde = (x, y) => {
  if (!x || !y) return false;
  const zonder = o => { const c = Object.assign({}, o, { bijgewerkt: 0 }); if (c.stats180) c.stats180 = Object.assign({}, c.stats180, { opgehaald: 0 }); return JSON.stringify(c); };
  return zonder(x) === zonder(y);
};

module.exports = { TOERNOOI, lees180, leesSchema, leesLoting, leesFlashscore, samenvoegen, bouw, zelfdeSpeler, zelfdePartij, geldig, zelfde };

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
    if (nu < TOERNOOI.van || nu > TOERNOOI.tot) { console.log('Buiten de toernooiperiode: niets te doen.'); process.exitCode = 3; return; }
    const uit = await ophalen(TOERNOOI, vorige);
    if (!uit.partijen.length) throw new Error('Geen partijen gevonden op Wikipedia: is de pagina veranderd?');
    // Veel minder partijen uit het speelschema dan de vorige keer? Dan is de pagina anders opgebouwd: niets overschrijven.
    const oud = vorige && vorige.bron && vorige.bron.schema;
    if (oud && uit.bron.schema < oud / 2) throw new Error(`Speelschema: ${uit.bron.schema} partijen gelezen, vorige keer ${oud}. Is de Wikipedia-pagina anders opgebouwd? Vorige uitkomst blijft staan.`);
    if (zelfde(uit, vorige)) { console.log('Niets veranderd (' + uit.partijen.length + ' partijen).'); return; }
    uit.bijgewerkt = nu;
    fs.writeFileSync(doel, JSON.stringify(uit));
    const klaar = uit.partijen.filter(p => p.res).length;
    console.log(`${uit.partijen.length} partijen, ${klaar} uitslagen, ${Object.keys(uit.kand).length} nog te bevestigen. Bronnen:`, uit.bron);
  })().catch(e => { console.error(e); process.exit(1); });
}
