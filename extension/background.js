// LoopSub background: translation, dictionary lookup, review badge/reminders.
'use strict';
importScripts('shared.js');
let dictPromise = null, formsPromise = null;
function loadJson(path) {
  return fetch(chrome.runtime.getURL(path)).then(r => r.json()).catch(() => ({}));
}
function getDict() { return dictPromise || (dictPromise = loadJson('data/dict.json')); }
function getForms() { return formsPromise || (formsPromise = loadJson('data/forms.json')); }

const translateCache = new Map();
const translateInflight = new Map();
let cacheLoaded = null, cacheSaveTimer = null;
function loadTranslateCache() {
  if (!cacheLoaded) {
    cacheLoaded = chrome.storage.local.get('translateCacheV1').then(({ translateCacheV1 }) => {
      for (const [k, v] of Object.entries(translateCacheV1 || {})) translateCache.set(k, v);
    }).catch(() => {});
  }
  return cacheLoaded;
}
function rememberTranslation(text, tr) {
  translateCache.set(text, tr);
  if (translateCache.size > 4000) {
    for (const k of [...translateCache.keys()].slice(0, translateCache.size - 4000)) translateCache.delete(k);
  }
  clearTimeout(cacheSaveTimer);
  cacheSaveTimer = setTimeout(() => {
    chrome.storage.local.set({ translateCacheV1: Object.fromEntries(translateCache) }).catch(() => {});
  }, 1500);
}
async function fetchWithTimeout(url, opts, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctrl.signal }); }
  finally { clearTimeout(timer); }
}
async function googleTranslate(text) {
  const resp = await fetchWithTimeout('https://translate.googleapis.com/translate_a/single', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client: 'gtx', sl: 'en', tl: 'zh-CN', dt: 't', q: text })
  }, 3500);
  if (!resp.ok) throw new Error('HTTP ' + resp.status);
  const data = await resp.json();
  return (data[0] || []).map(seg => seg[0]).join('');
}
async function clients5Translate(text) {
  const url = 'https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=en&tl=zh-CN&q=' +
    encodeURIComponent(text);
  const resp = await fetchWithTimeout(url, {}, 3500);
  if (!resp.ok) throw new Error('HTTP ' + resp.status);
  const data = await resp.json();
  return Array.isArray(data) ? String(data[0] || '') : '';
}
async function myMemoryTranslate(text) {
  const url = 'https://api.mymemory.translated.net/get?q=' +
    encodeURIComponent(text.slice(0, 480)) + '&langpair=en|zh-CN';
  const resp = await fetchWithTimeout(url, {}, 3000);
  if (!resp.ok) throw new Error('HTTP ' + resp.status);
  const data = await resp.json();
  const tr = data && data.responseData && data.responseData.translatedText;
  if (!tr || /MYMEMORY WARNING|QUERY LENGTH LIMIT/i.test(tr)) throw new Error('quota');
  return tr;
}
const endpointDownUntil = { google: 0, clients5: 0, mymemory: 0 };
async function translateOne(text) {
  await loadTranslateCache();
  if (translateCache.has(text)) return translateCache.get(text);
  if (translateInflight.has(text)) return translateInflight.get(text);
  const job = (async () => {
    let tr = '';
    if (Date.now() > endpointDownUntil.google) {
      try { tr = (await googleTranslate(text)).trim(); }
      catch (e) { endpointDownUntil.google = Date.now() + 120000; }
    }
    if (!tr && Date.now() > endpointDownUntil.clients5) {
      try { tr = (await clients5Translate(text)).trim(); }
      catch (e) { endpointDownUntil.clients5 = Date.now() + 120000; }
    }
    if (!tr && Date.now() > endpointDownUntil.mymemory) {
      try { tr = (await myMemoryTranslate(text)).trim(); }
      catch (e) { endpointDownUntil.mymemory = Date.now() + 120000; }
    }
    if (tr) rememberTranslation(text, tr);
    return tr;
  })();
  translateInflight.set(text, job);
  try { return await job; } finally { translateInflight.delete(text); }
}
async function translateBatch(texts) {
  await loadTranslateCache();
  const out = new Array(texts.length).fill('');
  const missing = [];
  texts.forEach((t, i) => {
    if (translateCache.has(t)) out[i] = translateCache.get(t);
    else missing.push(i);
  });
  // 10-cue POST batches, 4 in parallel. (Sequential whole-episode batches
  // made the current line wait behind hundreds of earlier cues.)
  const batches = [];
  for (let s = 0; s < missing.length; s += 10) batches.push(missing.slice(s, s + 10));
  let cursor = 0;
  async function worker() {
    while (cursor < batches.length) {
      const idx = batches[cursor++];
      let parts = null;
      if (Date.now() > endpointDownUntil.google) {
        try {
          const full = await googleTranslate(idx.map(i => texts[i]).join('\n@@@\n'));
          const split = full.split(/\n?@@@\n?/);
          if (split.length === idx.length) parts = split;
        } catch (e) { endpointDownUntil.google = Date.now() + 120000; }
      }
      await Promise.all(idx.map(async (i, k) => {
        out[i] = parts ? parts[k].trim() : await translateOne(texts[i]);
        if (out[i]) rememberTranslation(texts[i], out[i]);
      }));
    }
  }
  await Promise.all([worker(), worker()]);
  return out;
}

async function lookup(word) {
  const [dict, forms] = await Promise.all([getDict(), getForms()]);
  const w = String(word || '').toLowerCase();
  const lemma = forms[w] || w;
  const entry = dict[lemma] || dict[w];
  if (entry) return { lemma: dict[lemma] ? lemma : w, phonetic: entry[0], meaning: entry[1], tags: entry[2] };
  const [meaning] = await translateBatch([w]);
  return { lemma, phonetic: '', meaning, tags: [] };
}

async function refreshBadge() {
  const { wordbook = {} } = await chrome.storage.local.get('wordbook');
  const now = Date.now();
  const due = Object.values(wordbook).filter(e => e.review && e.review.due <= now).length;
  chrome.action.setBadgeText({ text: due ? String(due) : '' });
  chrome.action.setBadgeBackgroundColor({ color: '#2563eb' });
  return due;
}
chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create('loopsub-review', { periodInMinutes: 60 });
  refreshBadge();
});
chrome.alarms.onAlarm.addListener(async alarm => {
  if (alarm.name !== 'loopsub-review') return;
  const due = await refreshBadge();
  const { lastNotifyDay } = await chrome.storage.local.get('lastNotifyDay');
  const today = new Date().toDateString();
  if (due > 0 && lastNotifyDay !== today) {
    chrome.storage.local.set({ lastNotifyDay: today });
    chrome.notifications.create({
      type: 'basic', iconUrl: 'icons/128.png', title: 'LoopSub 今日复习',
      message: `有 ${due} 个单词到期，点插件图标开始复习。`
    });
  }
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.wordbook) refreshBadge();
});

const aiCache = new Map();
async function aiExplain(word, sentence, settingsOverride) {
  const { aiSettings } = settingsOverride ? { aiSettings: settingsOverride }
    : await chrome.storage.local.get('aiSettings');
  if (!aiSettings || !aiSettings.baseUrl || !aiSettings.model) {
    return { ok: false, error: 'no-settings' };
  }
  const cacheKey = word + '|' + sentence;
  if (aiCache.has(cacheKey)) return { ok: true, data: aiCache.get(cacheKey), cached: true };
  try {
    const resp = await fetch(aiSettings.baseUrl + '/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(aiSettings.apiKey ? { Authorization: 'Bearer ' + aiSettings.apiKey } : {})
      },
      body: JSON.stringify({
        model: aiSettings.model, temperature: 0.2,
        messages: [{ role: 'user', content: self.LoopSub.aiPrompt(word, sentence) }]
      })
    });
    if (!resp.ok) return { ok: false, error: 'HTTP ' + resp.status };
    const data = await resp.json();
    const text = data.choices && data.choices[0] && data.choices[0].message.content;
    const parsed = self.LoopSub.parseAiJson(text);
    if (!parsed) return { ok: false, error: 'AI 返回格式无法解析' };
    aiCache.set(cacheKey, parsed);
    return { ok: true, data: parsed };
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  }
}

async function aiClassic(sentences) {
  const { aiSettings } = await chrome.storage.local.get('aiSettings');
  if (!aiSettings || !aiSettings.baseUrl || !aiSettings.model) {
    return { ok: false, error: 'no-settings' };
  }
  try {
    const resp = await fetch(aiSettings.baseUrl + '/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(aiSettings.apiKey ? { Authorization: 'Bearer ' + aiSettings.apiKey } : {})
      },
      body: JSON.stringify({
        model: aiSettings.model, temperature: 0.2,
        messages: [{ role: 'user', content: self.LoopSub.classicPrompt(sentences) }]
      })
    });
    if (!resp.ok) return { ok: false, error: 'HTTP ' + resp.status };
    const data = await resp.json();
    const text = data.choices && data.choices[0] && data.choices[0].message.content;
    const parsed = self.LoopSub.parseClassicJson(text);
    if (!parsed) return { ok: false, error: 'AI 返回格式无法解析' };
    return { ok: true, picks: parsed };
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  }
}

async function openWordbook() {
  await chrome.storage.local.set({ popupTab: 'words' });
  try {
    if (!chrome.action.openPopup) throw new Error('openPopup unavailable');
    await chrome.action.openPopup();
  } catch (e) {
    chrome.tabs.create({ url: chrome.runtime.getURL('popup/popup.html?tab=words') });
  }
}
chrome.commands.onCommand.addListener(command => {
  if (command === 'open-wordbook') openWordbook();
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'openWordbook') { openWordbook(); return false; }
  if (msg.type === 'aiExplain') {
    aiExplain(msg.word, msg.sentence, msg.settings).then(sendResponse);
    return true;
  }
  if (msg.type === 'aiClassic') {
    aiClassic(msg.sentences || []).then(sendResponse);
    return true;
  }
  if (msg.type === 'translate') {
    translateBatch(msg.texts || []).then(translations => sendResponse({ translations }));
    return true;
  }
  if (msg.type === 'lookup') {
    lookup(msg.word).then(sendResponse);
    return true;
  }
  return false;
});
