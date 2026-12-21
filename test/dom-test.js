'use strict';
// Integration test: run content.js + popup.js in jsdom with a fake chrome API.
const assert = require('assert');
const fs = require('fs');
const { JSDOM } = require('jsdom');
const ext = __dirname + '/../extension/';
const dict = JSON.parse(fs.readFileSync(ext + 'data/dict.json', 'utf8'));
const forms = JSON.parse(fs.readFileSync(ext + 'data/forms.json', 'utf8'));

const store = { wordbook: {}, sentences: [], settings: {} };
const listeners = [];
global.chrome = {
  storage: {
    local: {
      get: async keys => Object.fromEntries([].concat(keys).map(k => [k, store[k]])),
      set: async obj => { Object.assign(store, obj); listeners.forEach(f => f(Object.fromEntries(Object.keys(obj).map(k => [k, { newValue: obj[k] }])), 'local')); }
    },
    onChanged: { addListener: f => listeners.push(f) }
  },
  runtime: {
    getURL: p => 'chrome-extension://test/' + p,
    sendMessage: async msg => {
      if (msg.type === 'translate') return { translations: msg.texts.map(t => '译:' + t.slice(0, 6)) };
      if (msg.type === 'aiExplain') return { ok: true, data: { contextMeaning: '巨大的（语境义）', why: '形容兔子体型', collocation: 'enormous rabbit', example: 'An enormous dog.', exampleZh: '一只巨大的狗。', note: '' } };
      if (msg.type === 'lookup') {
        const lemma = forms[msg.word] || msg.word;
        const e = dict[lemma];
        return e ? { lemma, phonetic: e[0], meaning: e[1], tags: e[2] } : { lemma, phonetic: '', meaning: 'x', tags: [] };
      }
    }
  },
  tabs: { create: () => {} }
};
global.fetch = async url => ({ json: async () => (String(url).includes('forms') ? forms : dict) });
global.LanguageModel = {
  availability: async () => 'available',
  create: async () => ({ prompt: async () => JSON.stringify({contextMeaning:'巨大的（语境义）',why:'形容兔子体型',collocation:'enormous rabbit',example:'An enormous dog.',exampleZh:'一只巨大的狗。',note:''}), destroy: () => {} })
};

const dom = new JSDOM(`<!doctype html><body>
  <div id="loopsub-demo-player"><video></video></div></body>`,
  { url: 'chrome-extension://test/demo.html', runScripts: 'outside-only', pretendToBeVisual: true });
global.window = dom.window; global.document = dom.window.document;
global.location = dom.window.location; global.speechSynthesis = { speak: () => {} };
global.SpeechSynthesisUtterance = function () {};
window.__LOOPSUB_DEMO_CUES__ = [
  { start: 0, end: 5, text: 'The enormous rabbit went home.' },
  { start: 5, end: 10, text: 'He was determined to win.' }
];
const video = document.querySelector('video');
Object.defineProperty(video, 'currentTime', { value: 1, writable: true });
video.play = () => {}; video.pause = () => {};
Object.defineProperty(video, 'paused', { value: false, writable: true });

global.self = window;
eval(fs.readFileSync(ext + 'shared.js', 'utf8'));
eval(fs.readFileSync(ext + 'content/content.js', 'utf8'));

(async () => {
  await new Promise(r => setTimeout(r, 600)); // loadState + setCues + tick
  // shortcut keys are labeled on the toolbar buttons themselves
  const keyLabels = [...document.querySelectorAll('#loopsub-bar .ls-key')].map(e => e.textContent).join('');
  assert.strictEqual(keyLabels, 'ZXVBASDQRHWP', 'toolbar shortcut labels: ' + keyLabels);
  const en = document.querySelector('#loopsub-en');
  assert.ok(en.textContent.includes('enormous'), 'EN subtitle rendered: ' + en.textContent);
  assert.ok(document.querySelector('#loopsub-zh').textContent.startsWith('译:'), 'ZH translation rendered');

  // click a word -> card with exam tags + add button
  const wordEl = [...document.querySelectorAll('.loopsub-word')].find(e => e.dataset.word === 'enormous');
  wordEl.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise(r => setTimeout(r, 100));
  const card = document.querySelector('#loopsub-card');
  assert.ok(card.textContent.includes('四级'), 'exam tag shown');
  assert.ok(card.textContent.includes('巨大的'), 'meaning shown');
  await new Promise(r => setTimeout(r, 100));
  assert.ok(card.textContent.includes('AI 语境释义') && card.textContent.includes('形容兔子体型'), 'AI contextual explanation shown');
  card.querySelector('.ls-add').click();
  await new Promise(r => setTimeout(r, 100));
  assert.ok(store.wordbook.enormous, 'word saved to wordbook');
  assert.strictEqual(store.wordbook.enormous.meaning, '巨大的（语境义）', 'context meaning saved');
  assert.strictEqual(store.wordbook.enormous.contexts[0].sentence, 'The enormous rabbit went home.');
  assert.ok(card.querySelector('.ls-add').textContent.includes('已加入'), 'shows 已加入 after add');

  // saved word highlighted in subtitle
  const savedEl = [...document.querySelectorAll('.loopsub-word')].find(e => e.dataset.word === 'enormous');
  assert.ok(savedEl.classList.contains('saved'), 'saved word highlighted');

  // click again -> 已加入 state
  savedEl.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise(r => setTimeout(r, 100));
  assert.ok(document.querySelector('.ls-add').disabled, 'already-added button disabled');

  // shortcuts: Z none, V dual, R save sentence. Number keys are YouTube's
  // chapter seek and must pass through untouched (no interception).
  let pageSawKey = false;
  document.addEventListener('keydown', () => { pageSawKey = true; });
  const key3 = new window.KeyboardEvent('keydown', { key: '3', bubbles: true, cancelable: true });
  document.dispatchEvent(key3);
  assert.strictEqual(pageSawKey, true, 'number key reaches the page (YouTube chapter seek)');
  assert.strictEqual(key3.defaultPrevented, false, 'number key not intercepted');
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'z', bubbles: true }));
  assert.strictEqual(document.querySelector('#loopsub-subs').style.display, 'none');
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'v', bubbles: true }));
  assert.strictEqual(document.querySelector('#loopsub-subs').style.display, '');
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'r', bubbles: true }));
  await new Promise(r => setTimeout(r, 100));
  assert.strictEqual(store.sentences.length, 1, 'sentence saved with R');
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'r', bubbles: true }));
  await new Promise(r => setTimeout(r, 100));
  assert.strictEqual(store.sentences.length, 1, 'sentence dedup');

  // H toggles the burned-in subtitle mask
  assert.strictEqual(document.querySelector('#loopsub-mask').hidden, true, 'mask off by default');
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'h', bubbles: true }));
  assert.strictEqual(document.querySelector('#loopsub-mask').hidden, false, 'mask on after H');
  assert.ok(document.querySelector('#loopsub-mask-btn').classList.contains('active'), 'mask button active');
  document.querySelector('#loopsub-mask-btn').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  assert.strictEqual(document.querySelector('#loopsub-mask').hidden, true, 'mask off after button click');
  assert.ok(document.querySelector('#loopsub-mask .ls-mask-top'), 'mask top resize handle');
  assert.ok(document.querySelector('#loopsub-mask .ls-mask-corner'), 'mask corner resize handle');
  assert.ok(document.querySelector('#loopsub-mask .ls-mask-close'), 'mask close button');

  // W asks background to open the wordbook
  let openWordbookMsg = false;
  const origSend = chrome.runtime.sendMessage;
  chrome.runtime.sendMessage = async msg => { if (msg.type === 'openWordbook') openWordbookMsg = true; return origSend(msg); };
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'w', bubbles: true }));
  await new Promise(r => setTimeout(r, 50));
  assert.ok(openWordbookMsg, 'W opens wordbook');

  // P toggles the episode word-list board
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'p', bubbles: true }));
  await new Promise(r => setTimeout(r, 200));
  assert.strictEqual(document.querySelector('#loopsub-panel').hidden, false, 'panel open after P');
  const panelRows = [...document.querySelectorAll('.ls-panel-row')];
  assert.ok(panelRows.length > 0, 'panel rows built: ' + panelRows.length);
  assert.ok(!document.querySelector('[data-tab]'), 'no panel tabs');
  assert.ok(document.querySelector('#loopsub-grip'), 'toolbar drag grip exists');
  assert.ok(document.querySelector('.ls-panel-progress').textContent.includes('/'), 'panel progress shown');
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'p', bubbles: true }));
  assert.strictEqual(document.querySelector('#loopsub-panel').hidden, true, 'panel closed after P again');

  console.log('DOM INTEGRATION TESTS PASSED');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
