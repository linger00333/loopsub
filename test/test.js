'use strict';
const assert = require('assert');
const fs = require('fs');
const LS = require('../extension/shared.js');
const dict = JSON.parse(fs.readFileSync(__dirname + '/../extension/data/dict.json', 'utf8'));
const forms = JSON.parse(fs.readFileSync(__dirname + '/../extension/data/forms.json', 'utf8'));

// lemma / word-form normalization
assert.strictEqual(LS.lemma('went', forms), 'go');
assert.strictEqual(LS.lemma('Rodents', forms), 'rodent');
assert.strictEqual(LS.lemma('studies'), 'study');
assert.strictEqual(LS.lemma('running'), 'run');
assert.strictEqual(LS.lemma('stopped'), 'stop');
assert.strictEqual(LS.lemma('boxes'), 'box');
assert.strictEqual(LS.lemma("rabbit's"), 'rabbit');

// exam tags + offline dictionary coverage
assert.ok(Object.keys(dict).length > 10000, 'dict size');
assert.ok(dict['enormous'] && dict['enormous'][2].length, 'enormous has exam tag: ' + JSON.stringify(dict['enormous']));
assert.strictEqual(forms['determined'], 'determine');
assert.ok(dict['determine'][2].includes('四级'), 'determine tagged 四级');

// wordbook add + dedup merge
const wb = {};
const now = Date.now();
let r = LS.addWord(wb, { lemma: 'go', meaning: '去', tags: ['四级'], context: { sentence: 'He went home.' } }, now);
assert.strictEqual(r.created, true);
r = LS.addWord(wb, { lemma: 'go', meaning: '去', context: { sentence: 'Go now.' } }, now);
assert.strictEqual(r.created, false);
assert.strictEqual(wb.go.seenCount, 2);
assert.strictEqual(wb.go.contexts.length, 2);
r = LS.addWord(wb, { lemma: 'go', context: { sentence: 'Go now.' } }, now);
assert.strictEqual(wb.go.contexts.length, 2, 'same sentence not duplicated');

// review scheduling (forgetting-curve ladder)
let review = LS.newReview(now);
assert.strictEqual(Math.round((review.due - now) / 864e5), 1);
review = LS.gradeReview(review, 2, now);
assert.strictEqual(Math.round((review.due - now) / 864e5), 2);
review = LS.gradeReview(review, 2, now);
assert.strictEqual(Math.round((review.due - now) / 864e5), 4);
const forgot = LS.gradeReview(review, 0, now);
assert.ok(forgot.due - now <= 10 * 60e3 + 1000, 'forgot -> retry in 10min');
assert.strictEqual(forgot.lapses, 1);

// due items
wb.go.review.due = now - 1000;
assert.strictEqual(LS.dueItems(wb, now).length, 1);

// tokenize keeps punctuation separate
const toks = LS.tokenize('Hello, world!');
assert.deepStrictEqual(toks.filter(t => t.word).map(t => t.word), ['hello', 'world']);

// manifest sanity
const manifest = JSON.parse(fs.readFileSync(__dirname + '/../extension/manifest.json', 'utf8'));
assert.strictEqual(manifest.manifest_version, 3);
for (const cs of manifest.content_scripts) for (const f of cs.js) {
  assert.ok(fs.existsSync(__dirname + '/../extension/' + f), 'exists ' + f);
}

// AI prompt + tolerant JSON parsing
assert.ok(LS.aiPrompt('bank','We sat on the bank.').includes('bank'));
const parsed = LS.parseAiJson('```json\n{"contextMeaning":"河岸","why":"坐在河边","collocation":"on the bank of","example":"We fished on the bank.","exampleZh":"我们在河岸钓鱼。","note":""}\n```');
assert.strictEqual(parsed.contextMeaning, '河岸');
assert.strictEqual(LS.parseAiJson('no json here'), null);
assert.strictEqual(LS.parseAiJson('{"why":"x"}'), null);
// full-sentence reconstruction from caption fragments
const frag = [
  { start: 0, end: 2, text: 'Over the past several months,' },
  { start: 2, end: 4, text: 'members of this committee' },
  { start: 4, end: 6, text: 'have been working on this issue.' },
  { start: 6, end: 8, text: 'It is required by law.' }
];
assert.strictEqual(LS.fullSentence(frag, 1).sentence,
  'Over the past several months, members of this committee have been working on this issue.');
assert.strictEqual(LS.fullSentence(frag, 1).merged, 3);
assert.strictEqual(LS.fullSentence(frag, 3).sentence, 'It is required by law.');
const rolling = [
  { start: 0, end: 2, text: 'not the cause of those' },
  { start: 2, end: 4, text: 'of those seeking to undermine' },
  { start: 4, end: 6, text: 'freedoms around the world.' }
];
assert.strictEqual(LS.fullSentence(rolling, 1).sentence,
  'not the cause of those seeking to undermine freedoms around the world.');
const gapped = [
  { start: 0, end: 2, text: 'a fragment with no ending' },
  { start: 20, end: 22, text: 'much later, another thought.' }
];
assert.strictEqual(LS.fullSentence(gapped, 0).merged, 1, 'long pause stops expansion');

// episode word list: exam filter, lemma dedup, occurrence tracking
const wlCues = [
  { start: 0, end: 2, text: 'The enormous rabbit was abrupt.' },
  { start: 2, end: 4, text: 'An enormous and autonomous system.' }
];
const wl = LS.buildWordList(wlCues, forms, dict, ['六级', '考研', '雅思', '托福', 'GRE']);
const enormous = wl.find(w => w.word === 'enormous');
assert.ok(enormous && enormous.count === 2, 'enormous counted twice');
assert.deepStrictEqual(enormous.occurrences, [0, 1]);
assert.ok(wl.some(w => w.word === 'autonomous'), 'autonomous in list');
assert.ok(!wl.some(w => w.word === 'the'), 'stopwords excluded');

// phrases: curated match + mined repeated collocation + classic sentences
const curated = require('../extension/data/phrases.json');
const phCues = Array.from({ length: 5 }, (_, i) => ({
  start: i * 3, end: i * 3 + 3,
  text: 'Super intelligence is a bunch of times more dangerous than we think.'
}));
const curatedList = LS.buildPhraseList(phCues, curated);
assert.ok(curatedList.some(x => x.word === 'a bunch of' && x.count === 5), 'curated phrase counted');
const mined = LS.mineRepeatedPhrases(phCues, new Set(Object.keys(curated)), 3, 30);
assert.ok(mined.some(x => x.word === 'super intelligence' && x.count === 5), 'mined super intelligence');
const classic = LS.selectSentences(
  [{ start: 0, end: 5, text: 'Although the enormous rabbit was abrupt, it changed the autonomous system because intelligence matters in modern society today.' }],
  ['译文'], forms, dict, 24);
assert.strictEqual(classic.length, 1, 'classic sentence selected');
assert.strictEqual(classic[0].translation, '译文');

// idioms bypass length/score: short sayings + pronoun wildcard + inflection
const idioms = require('../extension/data/idioms.json');
const idiomHits = LS.buildIdiomList([
  { start: 0, end: 3, text: 'Stop pulling my leg, that ship has sailed.' },
  { start: 3, end: 6, text: 'Actions speak louder than words, my friend.' }
], idioms, forms);
assert.ok(idiomHits.some(x => x.sentence === "pull someone's leg"), 'pronoun wildcard idiom');
assert.ok(idiomHits.some(x => x.sentence === 'that ship has sailed'), 'short idiom kept');
assert.ok(idiomHits.some(x => x.sentence === 'actions speak louder than words'), 'proverb kept');
assert.ok(LS.classicPrompt(['Hello world.']).includes('歇后语'), 'classic prompt mentions idioms');
assert.strictEqual(LS.parseClassicJson('x [{"i":0,"type":"金句","zh":"译","reason":"好"}] y')[0].i, 0);

console.log('ALL TESTS PASSED');
