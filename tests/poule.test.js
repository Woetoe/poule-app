// Test van web/poule.js tegen de nep-Firebase (met de echte databaseregels).
// Draaien: node --test tests/
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { start } = require('../tools/nepfirebase.js');
const Poule = require('../web/poule.js');

function memStorage() {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
}
let db;
const devices = {};
function as(name) {
  if (!devices[name]) devices[name] = memStorage();
  Poule.setEnv({ storage: devices[name] });
  devices[name].setItem('poule-db', JSON.stringify(db.url));
}
const HOUR = 3600000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

test.before(async () => {
  db = await start();
  Poule.setEnv({ fetch: (u, o) => fetch(u, o), crypto: globalThis.crypto, now: () => Date.now(), feed: null, wiki: null });
});
test.after(() => db.stop());

test('NL-tijd klopt, ook in de zomer', () => {
  assert.strictEqual(Poule.amsToEpoch(2026, 12, 11, 20, 0), Date.UTC(2026, 11, 11, 19, 0));
  assert.strictEqual(Poule.amsToEpoch(2028, 6, 9, 21, 0), Date.UTC(2028, 5, 9, 19, 0));
});

test('setstanden en code', () => {
  assert.deepStrictEqual(Poule.scoreOptions(5), [[3, 0], [3, 1], [3, 2], [2, 3], [1, 3], [0, 3]]);
  assert.deepStrictEqual(Poule.parseScore('3-1', 5), [3, 1]);
  assert.strictEqual(Poule.parseScore('3-3', 5), null);
  assert.strictEqual(Poule.parseScore('4-1', 5), null);
  assert.deepStrictEqual(Poule.parseScore('7 - 6', 13), [7, 6]);
  assert.strictEqual(Poule.cleanCode('Doe mee! Code: ABCD-EFGH'), 'ABCDEFGH');
  assert.strictEqual(Poule.cleanCode('https://x/darts.html?join=WXYZ2345'), 'WXYZ2345');
  assert.ok(Poule.textMatch('littler', 'Luke Littler'));
  assert.ok(!Poule.textMatch('lit', 'Luke Littler'));
});

test('hele poule: maken, meedoen, voorspellen, punten, valsspelen', async () => {
  // Wouter maakt de poule
  as('wouter');
  const code = await Poule.create({ name: 'Darts met de jongens', inleg: 10 }, 'Wouter');
  let { P, M } = await Poule.load(code);
  assert.strictEqual(M.cfg.name, 'Darts met de jongens');
  assert.strictEqual(Object.keys(M.cfg.members).length, 1);
  assert.strictEqual(M.questions.length, 2);
  const wouter = (await Poule.me()).pid;
  // bonusvragen in deze test nog een dag open (standaard sluiten ze bij de start van het echte WK, en die is voorbij)
  await Poule.put(P, 'vrg/main', { list: M.questions.map(q => Object.assign({}, q, { close: Date.now() + 86400000 })) });

  // Bart doet mee
  as('bart');
  await Poule.join(code, 'Bart');
  const bart = (await Poule.me()).pid;
  ({ M } = await Poule.load(code));
  assert.ok(!M.cfg.members[bart], 'nog niet toegelaten');

  // Wouter ziet het verzoek en laat Bart toe
  as('wouter');
  ({ P, M } = await Poule.load(code));
  assert.strictEqual(M.requests.length, 1);
  assert.strictEqual(M.requests[0].name, 'Bart');
  const cfg = Object.assign({}, M.cfg, { members: Object.assign({}, M.cfg.members, { [bart]: { name: 'Bart', pub: M.requests[0].pub } }) });
  await Poule.put(P, 'cfg/main', cfg);

  // Partijen van ronde 1 (start over een uur)
  const now = Date.now();
  const m1 = await Poule.matchId(1, 'Luke Littler', 'Ryan Joyce');
  const m2 = await Poule.matchId(1, 'Gian van Veen', 'Ricky Evans');
  const rd = { n: 1, name: 'Ronde 1', bo: 5, matches: [
    { id: m1, a: 'Luke Littler', b: 'Ryan Joyce', start: now + HOUR, res: null },
    { id: m2, a: 'Gian van Veen', b: 'Ricky Evans', start: now + 2 * HOUR, res: null }] };
  await Poule.put(P, 'rnd/1', rd);
  await Poule.put(P, 'vsp/' + wouter + '-' + m1, { s: [3, 0] });

  // Bart voorspelt en zet zijn joker; bonusvraag
  as('bart');
  ({ P, M } = await Poule.load(code));
  assert.ok(M.cfg.members[bart], 'Bart is lid');
  await Poule.put(P, 'vsp/' + bart + '-' + m1, { s: [3, 1] });
  await Poule.put(P, 'jok/' + bart + '-1', { m: m1 });
  await Poule.put(P, 'bon/' + bart + '-kampioen', { a: 'littler' });

  // Indringer zonder lidmaatschap probeert te schrijven
  as('indringer');
  const Pi = await Poule.derive(code);
  await Poule.put(Pi, 'vsp/' + bart + '-' + m2, { s: [0, 3] });           // namens Bart: andere sleutel
  await Poule.put(Pi, 'rnd/1', Object.assign({}, rd, { name: 'gehackt' })); // als beheerder: geweigerd

  // Partij 1 is begonnen en gespeeld: 3-1. Bart voorspelt daarna nog partij 1 opnieuw (te laat)
  as('wouter');
  ({ P, M } = await Poule.load(code));
  assert.strictEqual(M.rounds['1'], undefined, 'gehackte ronde telt niet en overschreef de echte');
  await sleep(5);
  const started = Date.now();
  rd.matches[0].start = started;
  rd.matches[0].res = [3, 1];
  await Poule.put(P, 'rnd/1', rd);
  await Poule.put(P, 'vrg/main', { list: M.questions.map(q => (q.id === 'kampioen' ? Object.assign({}, q, { out: 'Luke Littler' }) : q)) });

  as('bart');
  ({ P } = await Poule.load(code));
  await Poule.put(P, 'jok/' + bart + '-1', { m: m2 }); // joker verzetten na de start: telt niet

  ({ P, M } = await Poule.load(code));
  assert.ok(M.rejected >= 1, 'record van de indringer geweigerd');
  assert.strictEqual(Poule.jokerOf(M, bart, M.rounds['1']), null, 'te laat verzette joker telt niet');
  const st = Poule.standings(M);
  const rb = st.rows.find(r => r.pid === bart), rw = st.rows.find(r => r.pid === wouter);
  // Bart: winnaar 2 + exact 3 = 5 (joker te laat verzet → geen ×2) + bonus 15
  assert.strictEqual(rb.w, 5);
  assert.strictEqual(rb.b, 15);
  assert.strictEqual(rb.t, 20);
  // Wouter: goede winnaar 2
  assert.strictEqual(rw.t, 2);
  assert.strictEqual(st.pot, 20);
  assert.strictEqual(rb.prize, 12);
  assert.strictEqual(rw.prize, 6);
  assert.strictEqual(rb.pos, 1);
});

test('joker op tijd telt dubbel', async () => {
  as('anne');
  const code = await Poule.create({ name: 'Joker' }, 'Anne');
  let { P } = await Poule.load(code);
  const anne = (await Poule.me()).pid;
  const id = await Poule.matchId(5, 'A', 'B');
  const rd = { n: 5, name: 'Kwartfinale', bo: 9, matches: [{ id, a: 'A', b: 'B', start: Date.now() + HOUR, res: null }] };
  await Poule.put(P, 'rnd/5', rd);
  await Poule.put(P, 'vsp/' + anne + '-' + id, { s: [5, 4] });
  await Poule.put(P, 'jok/' + anne + '-5', { m: id });
  await sleep(5);
  rd.matches[0].start = Date.now();
  rd.matches[0].res = [5, 4];
  await Poule.put(P, 'rnd/5', rd);
  let M;
  ({ M } = await Poule.load(code));
  // (2 + 3) × factor kwartfinale 2 × joker 2 = 20
  assert.strictEqual(Poule.standings(M).rows[0].w, 20);
});

test('inlogcode: zelfde account op een ander toestel', async () => {
  as('wouter');
  const lc = await Poule.loginCode();
  const pid = (await Poule.me()).pid;
  const codes = Poule.myPoules().map(p => p.code);
  as('nieuwe-telefoon');
  await Poule.useLoginCode('Mijn code: ' + lc);
  assert.strictEqual((await Poule.me()).pid, pid);
  assert.deepStrictEqual(Poule.myPoules().map(p => p.code).sort(), codes.sort());
  await assert.rejects(Poule.useLoginCode('onzin'));
});

test('beheerder vervangen wordt opgemerkt', async () => {
  as('wouter');
  const code = await Poule.create({ name: 'TOFU' }, 'Wouter');
  as('indringer');
  const Pi = await Poule.derive(code);
  const me = await Poule.me();
  await Poule.put(Pi, 'cfg/main', Object.assign(Poule.defaultCfg(), { name: 'Overgenomen', admin: { pid: me.pid, pub: me.pub }, members: {} }));
  as('wouter');
  const { M } = await Poule.load(code);
  assert.strictEqual(M.cfg, null);
  assert.ok(M.adminChanged);
});

test('volgende ronde vanzelf', async () => {
  const mk = async (n, pos, a, b, res) => ({ id: await Poule.matchId(n, a, b), a, b, start: 1, res, pos });
  const rounds = { 1: { n: 1, name: 'Ronde 1', bo: 5, matches: [
    await mk(1, 1, 'A', 'B', [3, 1]), await mk(1, 2, 'C', 'D', [0, 3]),
    await mk(1, 3, 'E', 'F', [3, 2]), await mk(1, 4, 'G', 'H', null)] } };
  let r = await Poule.advance(rounds);
  assert.deepStrictEqual(r.changed, [2]);
  assert.strictEqual(r.rounds[2].matches.length, 1, 'alleen plek 1: plek 3-4 is nog niet klaar');
  const m = r.rounds[2].matches[0];
  assert.deepStrictEqual([m.a, m.b, m.pos, m.start, m.res], ['A', 'D', 1, null, null]);
  assert.strictEqual(m.id, await Poule.matchId(2, 'A', 'D'), 'zelfde id als bij Excel-import');
  assert.strictEqual(r.rounds[2].bo, 5);

  // opnieuw draaien verandert niets
  assert.deepStrictEqual((await Poule.advance(r.rounds)).changed, []);

  // uitslag verbeterd (C won toch): nog niet gespeelde partij in ronde 2 wordt bijgewerkt
  r.rounds[1].matches[1].res = [3, 2];
  r = await Poule.advance(r.rounds);
  assert.deepStrictEqual([r.rounds[2].matches[0].a, r.rounds[2].matches[0].b], ['A', 'C']);

  // gespeelde partij wordt niet meer aangepast
  r.rounds[2].matches[0].res = [3, 0];
  r.rounds[1].matches[0].res = [1, 3];
  r = await Poule.advance(r.rounds);
  assert.deepStrictEqual([r.rounds[2].matches[0].a, r.rounds[2].matches[0].res], ['A', [3, 0]]);

  // tot en met de finale (bo13)
  const r6 = { 6: { n: 6, name: 'Halve finale', bo: 11, matches: [await mk(6, 1, 'P', 'Q', [6, 2]), await mk(6, 2, 'R', 'S', [4, 6])] } };
  const f = (await Poule.advance(r6)).rounds[7];
  assert.deepStrictEqual([f.name, f.bo, f.matches[0].a, f.matches[0].b], ['Finale', 13, 'P', 'S']);
});

test('NL-tijd heen en terug', () => {
  const t = Poule.amsToEpoch(2026, 12, 20, 13, 30);
  assert.strictEqual(Poule.amsLocal(t), '2026-12-20T13:30');
  assert.strictEqual(Poule.fromAmsLocal('2026-12-20T13:30'), t);
  assert.strictEqual(Poule.fromAmsLocal(''), null);
});

test('cache van handtekeningen laat geen aangepast bericht door', async () => {
  as('wouter');
  const code = await Poule.create({ name: 'Cache' }, 'Wouter');
  const { P } = await Poule.load(code);
  const me = (await Poule.me()).pid;
  await Poule.put(P, 'vsp/' + me + '-mx', { s: [3, 0] });
  const recs = await Poule.fetchAll(P);
  let M = await Poule.build(P, recs); // vult de cache
  assert.deepStrictEqual(M.preds[me].mx.s, [3, 0]);
  const echt = recs.find(r => r.path === 'vsp/' + me + '-mx');
  const nep = Object.assign({}, echt, { j: JSON.stringify({ s: [0, 3] }) }); // zelfde handtekening, ander bericht
  M = await Poule.build(P, recs.map(r => (r === echt ? nep : r)));
  assert.ok(!M.preds[me], 'aangepaste voorspelling geweigerd');
  assert.ok(M.rejected >= 1);
});

test('automatische uitslagen: aanvullen, beheerder gaat voor, bron mag eigen invulling verbeteren', async () => {
  const t0 = Date.UTC(2026, 11, 11, 19, 0);
  const feed = r1 => ({ naam: 'WK', bijgewerkt: 1, partijen: [
    { n: 1, nr: 1, pos: 1, a: 'Luke Littler', b: 'Christian Kist', start: t0, res: r1 },
    { n: 1, nr: 2, pos: 2, a: 'Joe Cullen', b: 'Tommy Morris', start: t0, res: [1, 3] }
  ] });
  // leeg → alles erbij
  let r = await Poule.mergeFeed({}, feed([3, 0]));
  let ms = r.rounds[1].matches;
  assert.strictEqual(ms.length, 2);
  assert.deepStrictEqual([ms[0].res, ms[0].auto, ms[0].start, ms[0].pos], [[3, 0], true, t0, 1]);
  assert.deepStrictEqual(r.changed, [1]);
  // nog een keer: niets veranderd
  assert.deepStrictEqual((await Poule.mergeFeed(r.rounds, feed([3, 0]))).changed, []);
  // bron verbetert een automatische uitslag
  r = await Poule.mergeFeed(r.rounds, feed([3, 1]));
  assert.deepStrictEqual(r.rounds[1].matches[0].res, [3, 1]);
  // beheerder vult zelf in (met andere schrijfwijze en omgekeerde volgorde): bron komt er niet meer aan
  const eigen = { 1: { n: 1, name: 'Ronde 1', bo: 5, matches: [
    { id: 'mzelf', a: 'Kist', b: 'Littler', start: t0 + 3600000, res: [2, 3], pos: 1, hand: true, handT: true }
  ] } };
  r = await Poule.mergeFeed(eigen, feed([3, 0]));
  ms = r.rounds[1].matches;
  assert.strictEqual(ms.length, 2, 'Littler-Kist niet dubbel');
  assert.deepStrictEqual([ms[0].res, ms[0].start], [[2, 3], t0 + 3600000]);
  // beheerder heeft nog niets ingevuld: uitslag wordt omgedraaid naar zijn volgorde
  eigen[1].matches[0] = { id: 'mzelf', a: 'Kist', b: 'Littler', start: null, res: null, pos: null };
  ms = (await Poule.mergeFeed(eigen, feed([3, 1]))).rounds[1].matches;
  assert.deepStrictEqual([ms[0].res, ms[0].start, ms[0].pos], [[1, 3], t0, 1]);
  // ongeldige setstand uit de bron telt niet
  ms = (await Poule.mergeFeed({}, feed([4, 0]))).rounds[1].matches;
  assert.strictEqual(ms[0].res, null);
});

test('automatische uitslagen via load: punten en wereldkampioen', async () => {
  as('wouter');
  const code = await Poule.create({ name: 'Auto' }, 'Wouter');
  const t0 = Date.now() + 3600000;
  let { P, M } = await Poule.load(code);
  const me = (await Poule.me()).pid;
  const mid = await Poule.matchId(1, 'Luke Littler', 'Christian Kist');
  await Poule.put(P, 'vsp/' + me + '-' + mid, { s: [3, 0] }); // vóór de start
  const data = { naam: 'WK', bijgewerkt: 5, partijen: [
    { n: 1, nr: 1, pos: 1, a: 'Luke Littler', b: 'Christian Kist', start: t0, res: [3, 0] },
    { n: 7, nr: 127, pos: 1, a: 'Luke Littler', b: 'Gian van Veen', start: t0, res: [7, 1] }
  ] };
  Poule.setEnv({ feed: async () => ({ ok: true, json: async () => data }) });
  try {
    ({ P, M } = await Poule.load(code));
    assert.ok(M.feed);
    assert.deepStrictEqual(M.feedChanged.sort(), [1, 7]);
    assert.strictEqual(Poule.standings(M).rows[0].t, 5, 'winnaar + exacte stand');
    assert.strictEqual(M.questions.find(q => q.id === 'kampioen').out, 'Luke Littler');
    assert.ok(M.vrgChanged);
    // automatisch uit: niets van de bron
    await Poule.put(P, 'cfg/main', Object.assign({}, M.cfg, { auto: false }));
    ({ M } = await Poule.load(code));
    assert.strictEqual(Object.keys(M.rounds).length, 0);
    assert.strictEqual(M.feed, null);
  } finally {
    Poule.setEnv({ feed: null });
  }
});

test('bonusantwoord: achternaam is genoeg en kleine spelfouten tellen niet', () => {
  const t = Poule.textMatch;
  for (const [a, o] of [['Humpfries', 'Luke Humphries'], ['Litler', 'Luke Littler'], ['van Gerwen', 'Michael van Gerwen'], ['Andersen', 'Gary Anderson'], ['LITTLER', 'Luke Littler']]) assert.ok(t(a, o), a);
  for (const [a, o] of [['Luke', 'Luke Littler'], ['Humphries', 'Luke Littler'], ['Clemens', 'Jonny Clayton'], ['Wad', 'James Wade'], ['', 'Luke Littler']]) assert.ok(!t(a, o), a);
});

test('app leest Wikipedia zelf: uitslag erbij als schema en loting het eens zijn', async () => {
  as('wouter');
  const code = await Poule.create({ name: 'Wiki' }, 'Wouter');
  const WT = `==Schedule==
{{hidden begin|title=Friday, 11 December 2026}}
{|
! Evening session (19:00 GMT)
|-
| 01 || rowspan="2" | 1 || '''[[Luke Littler]]''' || {{dart score|3|0}} || [[Christian Kist]]
|-
| 02 || [[Joe Cullen]] || 1–3 || '''Tommy Morris'''
|}
{{hidden end}}
==Draw==
{{#invoke:bracket|16TeamBracket
| RD1-team01 = {{PDCFlag|Luke Littler}}
| RD1-score01= 3
| RD1-team02 = {{PDCFlag|Christian Kist}}
| RD1-score02= 0
| RD1-team03 = {{PDCFlag|Joe Cullen}}
| RD1-team04 = {{PDCFlag|Tommy Morris}}
}}
==Notes==
`;
  const t0 = Date.UTC(2026, 11, 11, 19, 0);
  const feed = { naam: 'WK', bijgewerkt: 1, partijen: [
    { n: 1, nr: 1, pos: 1, a: 'Luke Littler', b: 'Christian Kist', start: t0, res: null },
    { n: 1, nr: 2, pos: 2, a: 'Joe Cullen', b: 'Tommy Morris', start: t0, res: null }
  ] };
  Poule.setEnv({
    feed: async () => ({ ok: true, json: async () => feed }),
    wiki: async u => { assert.match(u, /origin=\*/); return { ok: true, json: async () => ({ parse: { wikitext: WT } }) }; }
  });
  try {
    const { M } = await Poule.load(code);
    const ms = M.rounds[1].matches;
    assert.deepStrictEqual(ms.find(m => m.a === 'Luke Littler').res, [3, 0], 'schema + loting eens: meteen');
    assert.strictEqual(ms.find(m => m.a === 'Joe Cullen').res, null, 'alleen schema: wachten op de GitHub-bron');
    assert.ok(M.feed.wiki);
  } finally {
    Poule.setEnv({ feed: null, wiki: null });
  }
});

test('punten erbij van de beheerder tellen mee in de stand', async () => {
  as('wouter');
  const code = await Poule.create({ name: 'Extra' }, 'Wouter');
  let { P, M } = await Poule.load(code);
  const me = (await Poule.me()).pid;
  const mem = Object.assign({}, M.cfg.members);
  mem[me] = Object.assign({}, mem[me], { extra: 88 });
  await Poule.put(P, 'cfg/main', Object.assign({}, M.cfg, { members: mem }));
  ({ M } = await Poule.load(code));
  const r = Poule.standings(M).rows[0];
  assert.deepStrictEqual([r.x, r.t], [88, 88]);
});

test('dubbele partij door andere schrijfwijze (O\u2019Connor) wordt opgeruimd, voorspellingen blijven', async () => {
  const t0 = Date.UTC(2026, 11, 18, 19, 0);
  const idOud = await Poule.matchId(1, "William O'Connor", 'Lihao Wen');
  assert.strictEqual(await Poule.matchId(1, 'William O\u2019Connor', 'Lihao Wen'), idOud, 'zelfde id');
  const rounds = { 1: { n: 1, name: 'Ronde 1', bo: 5, matches: [
    { id: idOud, a: "William O'Connor", b: 'Lihao Wen', start: t0, res: null, pos: 12 },
    { id: 'mdubbel', a: 'William O\u2019Connor', b: 'Lihao Wen', start: t0, res: [3, 1], pos: null, auto: true, autoT: true }
  ] } };
  const r = await Poule.mergeFeed(rounds, { partijen: [{ n: 1, pos: 12, a: 'William O\u2019Connor', b: 'Lihao Wen', start: t0, res: [3, 1] }] });
  assert.strictEqual(r.rounds[1].matches.length, 1);
  assert.deepStrictEqual([r.rounds[1].matches[0].id, r.rounds[1].matches[0].res], [idOud, [3, 1]]);
  assert.deepStrictEqual(r.changed, [1]);
});

test('verloop: punten per sessie, en poppetje (favoriete darter) wordt gelezen', async () => {
  as('wouter');
  const code = await Poule.create({ name: 'Trend' }, 'Wouter');
  let { P, M } = await Poule.load(code);
  const me = (await Poule.me()).pid;
  const t1 = Date.now() + 3600000, t2 = t1 + 3600000;
  const a = await Poule.matchId(1, 'A One', 'B Two'), b = await Poule.matchId(1, 'C Three', 'D Four');
  await Poule.put(P, 'rnd/1', { n: 1, name: 'Ronde 1', bo: 5, matches: [
    { id: a, a: 'A One', b: 'B Two', start: t1, res: [3, 0] }, { id: b, a: 'C Three', b: 'D Four', start: t2, res: [1, 3] }] });
  await Poule.put(P, 'vsp/' + me + '-' + a, { s: [3, 0] });
  await Poule.put(P, 'vsp/' + me + '-' + b, { s: [3, 1] });
  await Poule.put(P, 'fav/' + me + '-main', { d: 'Stephen Bunting', k: 3 });
  ({ M } = await Poule.load(code));
  const tr = Poule.trend(M);
  assert.deepStrictEqual(tr.series[me], [0, 5, 5]);
  assert.strictEqual(tr.pts.length, 3);
  assert.deepStrictEqual(M.favs[me], { d: 'Stephen Bunting', k: 3 });
  const r = Poule.standings(M).rows[0];
  assert.deepStrictEqual([r.wins, r.exact, r.fav.d], [1, 1, 'Stephen Bunting']);
});

test('tijd volgt: voorlopige starttijd wordt de echte zodra die bekend is', async () => {
  const t0 = Date.UTC(2026, 11, 20, 12, 30), echt = Date.UTC(2026, 11, 22, 19, 0);
  let r = await Poule.mergeFeed({}, { partijen: [{ n: 2, pos: 1, a: 'Luke Littler', b: 'Adam Sevada', start: t0, voorlopig: true }] });
  let m = r.rounds[2].matches[0];
  assert.deepStrictEqual([m.start, m.voorlopig], [t0, true]);
  r = await Poule.mergeFeed(r.rounds, { partijen: [{ n: 2, pos: 1, a: 'Luke Littler', b: 'Adam Sevada', start: echt }] });
  m = r.rounds[2].matches[0];
  assert.deepStrictEqual([m.start, !!m.voorlopig], [echt, false]);
  // Wikipedia (in de app) is sneller dan de GitHub-bron: echte tijd gaat voor
  const c = Poule.combine({ partijen: [{ n: 2, pos: 1, a: 'Luke Littler', b: 'Adam Sevada', start: t0, voorlopig: true }] }, [{ n: 2, pos: 1, a: 'Luke Littler', b: 'Adam Sevada', start: echt }]);
  assert.deepStrictEqual([c.partijen[0].start, !!c.partijen[0].voorlopig], [echt, false]);
});

test('zelfde partij voorlopig (Robert Owen) en met echte tijd (Rob Owen): echte tijd wint', async () => {
  const zo = Date.UTC(2026, 11, 20, 12, 30), di = Date.UTC(2026, 11, 22, 19, 0);
  const id = await Poule.matchId(2, 'Ross Smith', 'Robert Owen');
  const rounds = { 2: { n: 2, name: 'Ronde 2', bo: 5, matches: [{ id, a: 'Ross Smith', b: 'Robert Owen', start: zo, res: null, pos: 22, voorlopig: true, autoT: true }] } };
  const feed = { partijen: [
    { n: 2, nr: 88, pos: 22, a: 'Ross Smith', b: 'Rob Owen', start: di, res: null },
    { n: 2, nr: 1222, pos: 22, a: 'Ross Smith', b: 'Robert Owen', start: zo, res: null, voorlopig: true }
  ] };
  const r = await Poule.mergeFeed(rounds, feed);
  const ms = r.rounds[2].matches;
  assert.strictEqual(ms.length, 1);
  assert.deepStrictEqual([ms[0].id, ms[0].start, !!ms[0].voorlopig], [id, di, false], 'zelfde partij (voorspellingen blijven), echte tijd');
});

test('potentie: open partijen, latere rondes, kampioen nog in het toernooi of niet', async () => {
  as('wouter');
  const code = await Poule.create({ name: 'Pot' }, 'Wouter');
  let { P, M } = await Poule.load(code);
  const me = (await Poule.me()).pid;
  // bonusvragen nu dicht, met antwoorden vooraf
  const close = Date.now() + 60000;
  await Poule.put(P, 'vrg/main', { list: M.questions.map(q => Object.assign({}, q, { close })) });
  await Poule.put(P, 'bon/' + me + '-kampioen', { a: 'Littler' });
  await Poule.put(P, 'bon/' + me + '-meeste180', { a: 'Doets' });
  const t = Date.now() + 3600000;
  const fin = await Poule.matchId(6, 'Luke Littler', 'Kevin Doets');
  await Poule.put(P, 'rnd/6', { n: 6, name: 'Halve finale', bo: 11, matches: [{ id: fin, a: 'Luke Littler', b: 'Kevin Doets', start: t, res: [6, 2] }] });
  ({ M } = await Poule.load(code));
  const pot = Poule.potential(M, close + 1000);
  const r = pot.rows[me];
  const kamp = r.bonus.find(b => b.id === 'kampioen'), d180 = r.bonus.find(b => b.id === 'meeste180');
  assert.strictEqual(kamp.kans, true, 'Littler zit nog in het toernooi');
  assert.strictEqual(d180.kans, true, 'zonder 180-lijst: speler bestaat → nog mogelijk');
  // Doets is uit; met een 180-lijst waar hij niet bovenaan staat: geen kans meer
  M.stats180 = { lijst: [{ naam: 'Luke Littler', n: 40 }, { naam: 'Kevin Doets', n: 30 }] };
  const r2 = Poule.potential(M, close + 1000).rows[me];
  assert.strictEqual(r2.bonus.find(b => b.id === 'meeste180').kans, false);
  // halve finale is gespeeld (geen potentie), finale komt nog (telt mee voor iedereen), bonusvragen tellen mee
  const full7 = (M.cfg.pts.win + M.cfg.pts.exact) * Poule.factorOf(M.cfg, 7);
  assert.ok(r.nog >= full7 + 25, 'finale + beide bonusvragen');
  assert.strictEqual(r2.nog, r.nog - 10, 'zonder kans op de 180-vraag: 10 minder');
  assert.ok(r.race);
});
