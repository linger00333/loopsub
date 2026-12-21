'use strict';
const LS = window.LoopSub;
let wordbook = {}, sentences = [], reviewQueue = [], reviewIdx = 0;

const $ = s => document.querySelector(s);
function esc(s) { return String(s || '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }
function fmtDate(ts) { const d = new Date(ts); return `${d.getMonth() + 1}/${d.getDate()}`; }

function switchTab(tab) {
  document.querySelectorAll('nav button').forEach(x => x.classList.toggle('active', x.dataset.tab === tab));
  ['review', 'words', 'sentences'].forEach(x => { $('#tab-' + x).hidden = x !== tab; });
}
async function load() {
  const data = await chrome.storage.local.get(['wordbook', 'sentences', 'popupTab']);
  const wanted = new URLSearchParams(location.search).get('tab') || data.popupTab;
  if (wanted) { switchTab(wanted); chrome.storage.local.remove('popupTab'); }
  wordbook = data.wordbook || {}; sentences = data.sentences || [];
  await backfillTags();
  reviewQueue = LS.dueItems(wordbook, Date.now()); reviewIdx = 0;
  renderStats(); renderReview(); renderWords(); renderSentences();
}
function renderStats() {
  const total = Object.keys(wordbook).length;
  $('#stats').textContent = `单词 ${total} · 句子 ${sentences.length}`;
  $('#due-count').textContent = reviewQueue.length ? `(${reviewQueue.length})` : '';
}
function tagsHtml(tags) {
  const list = tags && tags.length ? tags : ['超纲'];
  return list.map(t => `<span class="tag${t === '超纲' ? ' tag-none' : ''}">${esc(t)}</span>`).join('');
}
let dictCache = null;
async function backfillTags() {
  const missing = Object.values(wordbook).filter(e => !e.tags || !e.tags.length);
  if (!missing.length) return;
  if (!dictCache) {
    try { dictCache = await (await fetch(chrome.runtime.getURL('data/dict.json'))).json(); }
    catch (e) { dictCache = {}; }
  }
  let changed = false;
  for (const e of missing) {
    const entry = dictCache[e.word];
    if (entry && entry[2] && entry[2].length) { e.tags = entry[2]; changed = true; }
    if (entry && !e.phonetic && entry[0]) { e.phonetic = entry[0]; changed = true; }
  }
  if (changed) await chrome.storage.local.set({ wordbook });
}
function ctxHtml(ctx) {
  if (!ctx) return '';
  const link = ctx.url ? `<a href="${esc(ctx.url)}${ctx.url.includes('youtube') ? '&t=' + (ctx.time || 0) + 's' : ''}" target="_blank">跳回原片段</a>` : '';
  return `<div class="ctx">${esc(ctx.sentence)}${ctx.translation ? '<br>' + esc(ctx.translation) : ''}</div>
          <div class="meta"><span>${esc(ctx.videoTitle || '')}</span>${link}</div>`;
}

function renderReview() {
  const el = $('#tab-review');
  const entry = reviewQueue[reviewIdx];
  if (!entry) {
    el.innerHTML = `<div class="empty">🎉 今天到期的单词都复习完了<br>去看个视频，收藏几个新词吧</div>`;
    return;
  }
  const ctx = entry.contexts[0];
  el.innerHTML = `
    <div class="review-card">
      <div style="color:#94a3b8;font-size:12px">第 ${reviewIdx + 1} / ${reviewQueue.length} 个 · 已复习 ${entry.review.reps} 次</div>
      <div class="w">${esc(entry.word)}</div>
      <div>${tagsHtml(entry.tags)}</div>
      ${ctx ? `<div class="ctx">${esc(ctx.sentence.replace(new RegExp(entry.word, 'i'), '____'))}</div>` : ''}
      <button class="show-answer">显示释义</button>
      <div class="answer" hidden>
        ${entry.phonetic ? '/' + esc(entry.phonetic) + '/ ' : ''}${esc(entry.meaning)}
        ${ctxHtml(ctx)}
        <div class="grade">
          <button class="g0" data-grade="0">忘了</button>
          <button class="g1" data-grade="1">模糊</button>
          <button class="g2" data-grade="2">记得</button>
        </div>
      </div>
    </div>`;
  el.querySelector('.show-answer').onclick = e => {
    e.target.hidden = true;
    el.querySelector('.answer').hidden = false;
  };
  el.querySelectorAll('.grade button').forEach(b => b.onclick = async () => {
    entry.review = LS.gradeReview(entry.review, Number(b.dataset.grade), Date.now());
    wordbook[entry.word] = entry;
    await chrome.storage.local.set({ wordbook });
    reviewIdx += 1;
    if (reviewIdx >= reviewQueue.length) reviewQueue = LS.dueItems(wordbook, Date.now()), reviewIdx = 0;
    renderStats(); renderReview(); renderWords();
  });
}

function renderWords() {
  const q = ($('#search').value || '').toLowerCase();
  const list = Object.values(wordbook)
    .filter(e => !q || e.word.includes(q) || (e.meaning || '').includes(q))
    .sort((a, b) => b.addedAt - a.addedAt);
  $('#word-list').innerHTML = list.length ? list.map(e => `
    <div class="word">
      <span class="w">${esc(e.word)}</span><span class="p">${e.phonetic ? '/' + esc(e.phonetic) + '/' : ''}</span>${tagsHtml(e.tags)}
      <div class="m">${esc(e.meaning)}</div>
      ${ctxHtml(e.contexts[0])}
      <div class="meta"><span>${fmtDate(e.addedAt)} 加入 · 出现 ${e.seenCount || 1} 次 · 下次复习 ${fmtDate(e.review.due)}</span>
      <button class="del" data-del="${esc(e.word)}" title="删除">✕</button></div>
    </div>`).join('')
    : `<div class="empty">单词本还是空的<br>看视频时点不懂的词，加入这里</div>`;
  document.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    delete wordbook[b.dataset.del];
    await chrome.storage.local.set({ wordbook });
    load();
  });
}
function renderSentences() {
  $('#sentence-list').innerHTML = sentences.length ? sentences.map((s, i) => `
    <div class="word"><div class="m" style="font-size:15px;color:#0f172a">${esc(s.sentence)}</div>
    <div class="m">${esc(s.translation)}</div>${ctxHtml(s)}
    <div class="meta"><span>${fmtDate(s.addedAt)} 收藏</span><button class="del" data-dels="${i}">✕</button></div></div>`).join('')
    : `<div class="empty">还没有收藏的句子<br>看视频时按 R 收藏当前句</div>`;
  document.querySelectorAll('[data-dels]').forEach(b => b.onclick = async () => {
    sentences.splice(Number(b.dataset.dels), 1);
    await chrome.storage.local.set({ sentences });
    load();
  });
}

function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}
$('#export-csv').onclick = () => {
  const rows = [['word', 'phonetic', 'meaning', 'tags', 'sentence', 'translation']];
  for (const e of Object.values(wordbook)) {
    const c = e.contexts[0] || {};
    rows.push([e.word, e.phonetic, e.meaning, (e.tags || []).join('/'), c.sentence || '', c.translation || '']);
  }
  download('loopsub-words.csv', '﻿' + rows.map(r => r.map(x => `"${String(x || '').replace(/"/g, '""')}"`).join(',')).join('\n'));
};
$('#export-anki').onclick = () => {
  const lines = Object.values(wordbook).map(e => {
    const c = e.contexts[0] || {};
    return [e.word, `${e.meaning}<br>${c.sentence || ''}<br>${c.translation || ''}`, (e.tags || []).join(' ')].join('\t');
  });
  download('loopsub-anki.txt', lines.join('\n'));
};
$('#search').addEventListener('input', renderWords);
document.querySelectorAll('nav button').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
$('#open-options').onclick = () => chrome.runtime.openOptionsPage();
load();
