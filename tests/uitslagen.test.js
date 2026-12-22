// Test van tools/uitslagen.js (uitslagen van Wikipedia en Flashscore lezen) met nagemaakte pagina's.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const U = require('../tools/uitslagen.js');

const T = Object.assign({}, U.TOERNOOI, { jaar: 2026 });
// Zoals op Wikipedia: speelschema (twee schrijfwijzen) en loting (bracket, ook met txt= en twee velden op één regel).
const WIKI = `
==Schedule==
Intro.
{{hidden begin|expanded=no|title=Friday, 11 December 2026}}
{| class="wikitable"
! colspan="10" | Evening session (19:00 GMT)
|-
| '''01''' || rowspan="2" | 1 || '''[[Luke Littler]]''' 101.54 || {{dart score|3|0}} || [[Christian Kist]] 95.25 || {{dart score|3|2}} || x
|-
| '''02''' || [[Joe Cullen (darts player)|Joe Cullen]] 99.10 || 1–3 || '''Tommy Morris''' 90.00 || x
|}
{{hidden end}}
{{hidden begin|expanded=yes|title=Sunday, 3 January}}
{| class="wikitable"
|+ '''Evening session (20:00 [[Greenwich Mean Time|GMT]])'''
|- style=text-align:center;
| 127 || F || style="text-align:center;" | [[Luke Littler]] ||  || style="text-align:center;" | [[Dawid Herberg]] ||  || 
|}
{{hidden end}}

==Draw==
===First quarter===
====Section 1====
{{#invoke:bracket|16TeamBracket
| RD1-seed01 = 1
| RD1-team01 = {{PDCFlag|Luke Littler|avg=}}
| RD1-score01= 3
| RD1-team02 = {{#invoke:DartsRankings|PDCFlag|Christian Kist|avg=95.25}}
| RD1-score02= 0
|RD1-team03 = {{flagicon|IRL}} [[Joe Cullen (darts player)|Joe Cullen]]| RD1-score03=
| RD1-team04 = {{PDCFlag|txt=Tommy Morris|flag=ENG|avg=}}
| RD1-score04=
}}
==References==
`;

test('Wikipedia: speelschema lezen', () => {
  const s = U.leesSchema(WIKI, 2026);
  assert.strictEqual(s.length, 3);
  assert.deepStrictEqual(s.map(x => [x.nr, x.n, x.a, x.b, x.res]), [
    [1, 1, 'Luke Littler', 'Christian Kist', [3, 0]],
    [2, 1, 'Joe Cullen', 'Tommy Morris', [1, 3]],
    [127, 7, 'Luke Littler', 'Dawid Herberg', null]
  ]);
  assert.strictEqual(s[0].start, Date.UTC(2026, 11, 11, 19, 0));
  assert.strictEqual(s[2].start, Date.UTC(2027, 0, 3, 20, 0), 'januari = volgend jaar');
  assert.strictEqual(s[0].avgA, 101.54);
});

test('Wikipedia: loting lezen', () => {
  const l = U.leesLoting(WIKI);
  assert.strictEqual(l.plek.get('1|christian kist|luke littler'), 1);
  assert.strictEqual(l.plek.get('1|jo cullen|tommy morris'), 2);
  assert.deepStrictEqual(l.uitslag, [{ n: 1, a: 'Luke Littler', b: 'Christian Kist', res: [3, 0] }]);
});

test('samenvoegen: twee bronnen eens = meteen, één bron = na de volgende keer', () => {
  const r1 = U.bouw(T, WIKI, '', null);
  const p = n => r1.partijen.find(x => x.nr === n);
  assert.deepStrictEqual([p(1).res, p(1).pos], [[3, 0], 1], 'schema + loting eens');
  assert.deepStrictEqual([p(2).res, p(2).pos], [null, 2], 'alleen schema: nog niet');
  assert.strictEqual(Object.keys(r1.kand).length, 1);
  const r2 = U.bouw(T, WIKI, '', r1);
  assert.deepStrictEqual(r2.partijen.find(x => x.nr === 2).res, [1, 3], 'stond er al: nu wel');
  // foute bewerking: bronnen oneens → vertrouwde uitslag blijft
  const fout = U.bouw(T, WIKI.replace('{{dart score|3|0}}', '{{dart score|3|1}}'), '', r2);
  assert.deepStrictEqual(fout.partijen.find(x => x.nr === 1).res, [3, 0]);
  // vetgedrukte winnaar past niet bij de stand: niet vertrouwen
  const s = U.leesSchema(WIKI.replace("'''Tommy Morris'''", "Tommy Morris").replace('[[Joe Cullen (darts player)|Joe Cullen]]', "'''[[Joe Cullen]]'''"), 2026);
  assert.strictEqual(s[1].res, null);
});

test('Flashscore als reserve, ook met andere schrijfwijze', () => {
  const rec = (id, a, b, ga, gb, st) => `~AA÷${id}¬AD÷1797016500¬AB÷${st}¬WU÷${a}¬WV÷${b}¬AG÷${ga}¬AH÷${gb}¬`;
  const html = `<script>cjs.initialFeeds['results'] = { data: \`SA÷14¬~ZA÷WORLD: PDC World Championship¬${rec('x1', 'morris-tommy', 'cullen-joe', 3, 1, 3)}${rec('x2', 'kist-christian', 'littler-luke', 0, 3, 3)}${rec('x3', 'littler-luke', 'herberg-david', 1, 1, 2)}~A1÷x¬\`, };</script>`;
  const fs = U.leesFlashscore(html);
  assert.strictEqual(fs.length, 2, 'alleen afgelopen partijen');
  assert.strictEqual(U.zelfdePartij({ a: 'scuut-connor', b: 'whitlock-simon' }, 'Connor Scutt', 'Simon Whitlock'), 'recht');
  assert.strictEqual(U.zelfdePartij({ a: 'van-veen-gian', b: 'anderson-gary' }, 'Michael van Gerwen', 'Gary Anderson'), null);
  // schema zonder uitslag voor partij 2, Flashscore heeft hem (omgekeerd): met het schema samen meteen goed
  const r = U.bouw(T, WIKI, html, null);
  assert.deepStrictEqual(r.partijen.find(x => x.nr === 2).res, [1, 3]);
  assert.strictEqual(r.bron.flashscore, 2);
});

test('latere ronde: bekende paren uit de loting komen er alvast bij, met de eerste sessie van die ronde', () => {
  const wt = `==Schedule==
{{hidden begin|title=Friday, 11 December 2026}}
{|
|+ '''Evening session (19:00 GMT)'''
|-
| 01 || rowspan="4" | 1 || '''[[Luke Littler]]''' || {{dart score|3|0}} || [[Christian Kist]]
|-
| 02 || [[Adam Sevada]] || {{dart score|3|2}} || [[Maik Kuivenhoven]]
|-
| 03 || '''[[Joe Cullen]]''' || {{dart score|3|1}} || [[Tommy Morris]]
|-
| 04 || [[Scott Williams]] || {{dart score|3|0}} || [[Jeffrey de Zwaan]]
|}
{{hidden end}}
{{hidden begin|title=Sunday, 20 December}}
{|
|+ '''Afternoon session (12:30 GMT)'''
|-
| '''65''' || rowspan="2" | 2 || style="text-align:center;" |  ||  || style="text-align:center;" |  ||
|-
| '''66''' || style="text-align:center;" |  ||  || style="text-align:center;" |  ||
|}
{{hidden end}}
==Draw==
{{#invoke:bracket|16TeamBracket
| RD1-team01 = {{PDCFlag|Luke Littler}}
| RD1-score01= 3
| RD1-team02 = {{PDCFlag|Christian Kist}}
| RD1-score02= 0
| RD1-team03 = {{PDCFlag|Maik Kuivenhoven}}
| RD1-score03= 2
| RD1-team04 = {{PDCFlag|Adam Sevada}}
| RD1-score04= 3
| RD1-team05 = {{PDCFlag|Joe Cullen}}
| RD1-score05= 3
| RD1-team06 = {{PDCFlag|Tommy Morris}}
| RD1-score06= 1
| RD1-team07 = {{PDCFlag|Scott Williams}}
| RD1-score07= 3
| RD1-team08 = {{PDCFlag|Jeffrey de Zwaan}}
| RD1-score08= 0
| RD2-team01 = {{PDCFlag|Luke Littler}}
| RD2-team02 = {{PDCFlag|Adam Sevada}}
}}
==Notes==
`;
  const r = U.samenvoegen(U.leesSchema(wt, 2026), U.leesLoting(wt), [], null);
  const r2 = r.partijen.filter(p => p.n === 2).sort((x, y) => x.pos - y.pos);
  assert.deepStrictEqual(r2.map(p => [p.pos, p.a, p.b, p.start]), [
    [1, 'Luke Littler', 'Adam Sevada', Date.UTC(2026, 11, 20, 12, 30)], // uit de loting
    [2, 'Joe Cullen', 'Scott Williams', Date.UTC(2026, 11, 20, 12, 30)]  // uit de winnaars
  ]);
});

test('nieuwe schrijfwijze op Wikipedia: {{PDCFlag|Naam|avg=|b=1}}, ook met een leeg veld', () => {
  const wt = `==Schedule==
{{hidden begin|expanded=yes|titlestyle=text-align:center;|title=Friday, 18 December 2026}}
{| class="wikitable"
|+ '''Afternoon session (12:30 [[Greenwich Mean Time|GMT]])'''
|-
| '''21''' || rowspan="2" | 1 || {{PDCFlag|Kim Huybrechts||avg=86.93}} || {{dart score|0|3}} || {{PDCFlag|Haruki Muramatsu|avg=92.46|b=1}} || {{dart score|2|3}} || colspan=2{{n/a}}
|-
| '''22''' || {{PDCFlag|Joe Cullen|avg=96.96|b=1}} || {{dart score|1|3}} || {{PDCFlag|Tommy Morris|avg=91.54}} || x
|}
{{hidden end}}
==Draw==
`;
  const s = U.leesSchema(wt, 2026);
  assert.deepStrictEqual(s.map(x => [x.nr, x.a, x.b, x.res, x.avgB]), [
    [21, 'Kim Huybrechts', 'Haruki Muramatsu', [0, 3], 92.46],
    [22, 'Joe Cullen', 'Tommy Morris', null, 91.54] // b=1 (winnaar) past niet bij 1-3: niet vertrouwen
  ]);
  assert.strictEqual(s[0].start, Date.UTC(2026, 11, 18, 12, 30));
});

test('meeste 180s lezen (dartsuk-tabel)', () => {
  const html = `<h2>Best match averages at the Worlds</h2><table><tr><td>1</td><td><a href='x'>Michael Smith</a></td><td><b>105.98</b></td><td>x</td></tr></table>
  <h2>Most 180s at the Worlds</h2><h3>2027 leaders</h3><div class='tw'><table class='tbl wide'><thead><tr><th>#</th><th>Player</th><th>180s</th><th>Matches counted</th><th>Most in a match</th></tr></thead><tbody>
  <tr><td>1</td><td><a class='' href='../players/kevin-doets/'>Kevin Doets</a></td><td><b>17</b></td><td>2</td><td>13</td></tr>
  <tr><td>2</td><td><a class='' href='../players/x/'>William O&#039;Connor</a></td><td><b>14</b></td><td>2</td><td>8</td></tr></tbody></table></div>`;
  assert.deepStrictEqual(U.lees180(html), [{ naam: 'Kevin Doets', n: 17, partijen: 2 }, { naam: "William O'Connor", n: 14, partijen: 2 }]);
  assert.deepStrictEqual(U.lees180('<p>niets</p>'), []);
});
