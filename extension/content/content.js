// LoopSub content script: subtitle overlay, word popup, shortcuts.
// Also runs on the bundled demo page (window.__LOOPSUB_DEMO_CUES__).
(function () {
  'use strict';
  const LS = window.LoopSub;
  const isDemo = !!window.__LOOPSUB_DEMO_CUES__;
  const state = {
    cues: [], translations: [], zhCues: [], zhPending: {}, zhFailedAt: {}, zhRequested: {}, zhTrackNoted: false, mode: 'dual', // none | en | dual | blur
    autoPause: false, mask: false, maskGeo: null, panel: false, panelFilter: 'ielts', panelTab: 'all', lastPanelOrder: -1, barOffset: null, panelCollapsed: false, wordList: [], phraseList: [], sentenceList: [], dict: null, phrasesData: null, idiomsData: null, aiClassicBusy: false, panelHover: false, wordbook: {}, forms: {}, currentIdx: -1, video: null, player: null, lastUrl: location.href
  };

  const root = document.createElement('div');
  root.id = 'loopsub-root';
  root.innerHTML = `
    <div id="loopsub-bar">
      <span id="loopsub-grip" title="拖动移动工具栏和字幕（双击复位）">⠿</span>
      <button data-mode="none" title="无字幕 (Z)">无<kbd class="ls-key">Z</kbd></button>
      <button data-mode="en" title="英文字幕 (X)">EN<kbd class="ls-key">X</kbd></button>
      <button data-mode="dual" title="中英双语 (V)">双语<kbd class="ls-key">V</kbd></button>
      <button data-mode="blur" title="模糊中文，悬停显示 (B)">模糊<kbd class="ls-key">B</kbd></button>
      <span class="loopsub-sep"></span>
      <button id="loopsub-prev" title="上一句 (A)">⏮<kbd class="ls-key">A</kbd></button>
      <button id="loopsub-replay" title="重播本句 (S)">↺<kbd class="ls-key">S</kbd></button>
      <button id="loopsub-next" title="下一句 (D)">⏭<kbd class="ls-key">D</kbd></button>
      <button id="loopsub-autopause" title="每句自动暂停 (Q)">⏸句<kbd class="ls-key">Q</kbd></button>
      <button id="loopsub-save-sentence" title="收藏本句 (R)">★句<kbd class="ls-key">R</kbd></button>
      <span class="loopsub-sep"></span>
      <button id="loopsub-mask-btn" title="遮住视频原有硬字幕 (H)">遮原字幕<kbd class="ls-key">H</kbd></button>
      <button id="loopsub-wordbook-btn" title="打开单词本 (W)">单词本<kbd class="ls-key">W</kbd></button>
      <button id="loopsub-panel-btn" title="本集单词表看板 (P)">词表<kbd class="ls-key">P</kbd></button>
    </div>
    <div id="loopsub-subs"><div id="loopsub-en"></div><div id="loopsub-zh"></div></div>
    <div id="loopsub-card" hidden></div>
    <div id="loopsub-toast" hidden></div>`;

  // Mask strip covering burned-in subtitles (pixels in the video, cannot
  // be erased, only covered). Sits below the toolbar/subtitle layer.
  const mask = document.createElement('div');
  mask.id = 'loopsub-mask';
  mask.hidden = true;
  mask.innerHTML = '<div class="ls-mask-top" title="拖动调整遮罩高度"></div>' +
    '<button class="ls-mask-close" title="关闭遮罩 (H)">✕</button>' +
    '<div class="ls-mask-corner" title="拖动调整遮罩大小"></div>';

  // Episode word-list board (right side of the player).
  const panel = document.createElement('div');
  panel.id = 'loopsub-panel';
  panel.hidden = true;
  panel.innerHTML = `
    <div class="ls-panel-head">
      <div class="ls-panel-title">本集词表</div>
      <div class="ls-panel-progress"></div>
      <button class="ls-panel-ai-mini" title="AI 精选经典句（习语/谚语/金句）">AI精选</button>
      <button class="ls-panel-collapse" title="收起看板">›</button>
    </div>
    <button class="ls-panel-expand" title="展开本集词表看板">‹<span>本集词表</span></button>
    <div class="ls-panel-list"></div>`;
  panel.addEventListener('mouseenter', () => { state.panelHover = true; });
  panel.addEventListener('mouseleave', () => { state.panelHover = false; });

  function mount() {
    const player = document.querySelector('#movie_player') || document.querySelector('.html5-video-player') ||
      document.getElementById('loopsub-demo-player');
    if (!player) return false;
    if (!mask.isConnected) player.appendChild(mask);
    if (!panel.isConnected) player.appendChild(panel);
    if (!root.isConnected) player.appendChild(root);
    state.player = player;
    state.video = player.querySelector('video') || document.querySelector('video');
    syncNativeCaptions();
    return true;
  }

  const esc = s => String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function toast(text, ms) {
    const el = root.querySelector('#loopsub-toast');
    el.textContent = text; el.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => { el.hidden = true; }, ms || 2200);
  }

  async function loadState() {
    const data = await chrome.storage.local.get(['wordbook', 'settings']);
    state.wordbook = data.wordbook || {};
    if (data.settings && data.settings.mode) state.mode = data.settings.mode;
    if (data.settings && data.settings.mask) state.mask = true;
    if (data.settings && data.settings.maskGeo) state.maskGeo = data.settings.maskGeo;
    if (data.settings && data.settings.panel) state.panel = true;
    if (data.settings && data.settings.panelCollapsed) state.panelCollapsed = true;
    if (data.settings && data.settings.barOffset) { state.barOffset = data.settings.barOffset; applyBarOffset(); }
    try {
      state.forms = await (await fetch(chrome.runtime.getURL('data/forms.json'))).json();
    } catch (e) { state.forms = {}; }
    renderBar();
  }
  function saveSettings() { chrome.storage.local.set({ settings: { mode: state.mode, mask: state.mask, maskGeo: state.maskGeo, panel: state.panel, panelFilter: state.panelFilter, panelTab: state.panelTab, panelCollapsed: state.panelCollapsed, barOffset: state.barOffset } }); }

  function applyBarOffset() {
    root.style.transform = state.barOffset
      ? `translate(${state.barOffset.x}px, ${state.barOffset.y}px)` : '';
  }
  (function initBarDrag() {
    const grip = root.querySelector('#loopsub-grip');
    let drag = null;
    grip.addEventListener('pointerdown', e => {
      drag = { sx: e.clientX, sy: e.clientY, ox: state.barOffset ? state.barOffset.x : 0, oy: state.barOffset ? state.barOffset.y : 0 };
      grip.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    grip.addEventListener('pointermove', e => {
      if (!drag) return;
      state.barOffset = { x: drag.ox + e.clientX - drag.sx, y: drag.oy + e.clientY - drag.sy };
      applyBarOffset();
    });
    grip.addEventListener('pointerup', () => { if (drag) { drag = null; saveSettings(); } });
    grip.addEventListener('dblclick', () => { state.barOffset = null; applyBarOffset(); saveSettings(); });
  })();

  // LoopSub owns the subtitle layer once cues are loaded, in every mode.
  // 无 mode hides native CC immediately, even before cues arrive, so
  // "no subtitles" really means none. Burned-in video subtitles are
  // pixels in the video and cannot be hidden this way.
  function syncNativeCaptions() {
    if (state.player) state.player.classList.toggle('loopsub-hide-native',
      !isDemo && (state.cues.length > 0 || state.mode === 'none'));
  }

  function renderBar() {
    root.querySelectorAll('#loopsub-bar [data-mode]').forEach(b =>
      b.classList.toggle('active', b.dataset.mode === state.mode));
    root.querySelector('#loopsub-autopause').classList.toggle('active', state.autoPause);
    root.querySelector('#loopsub-subs').style.display = state.mode === 'none' ? 'none' : '';
    root.querySelector('#loopsub-mask-btn').classList.toggle('active', state.mask);
    mask.hidden = !state.mask;
    applyMaskGeo();
    root.querySelector('#loopsub-panel-btn').classList.toggle('active', state.panel);
    panel.hidden = !state.panel;
    panel.classList.toggle('collapsed', state.panelCollapsed);
    syncNativeCaptions();
  }
  function setMode(mode) { state.mode = mode; saveSettings(); renderBar(); renderCue(state.currentIdx, true); }
  function toggleMask() {
    state.mask = !state.mask; saveSettings(); renderBar();
    toast(state.mask ? '已遮住原字幕：可拖动遮罩、拖上边缘/右下角改大小（H 取消）' : '已取消遮罩', 3500);
  }
  function applyMaskGeo() {
    const g = state.maskGeo;
    if (!g) { mask.style.cssText = ''; return; }
    mask.style.left = g.left + '%'; mask.style.bottom = g.bottom + '%';
    mask.style.width = g.width + '%'; mask.style.height = g.height + '%';
  }
  // Drag to move, top edge to change height, corner to resize (geometry
  // stored as % of the player so it survives window/fullscreen changes).
  mask.addEventListener('pointerdown', e => {
    if (e.target.closest('.ls-mask-close')) return;
    const player = state.player; if (!player) return;
    const pr = player.getBoundingClientRect(), mr = mask.getBoundingClientRect();
    const geo = {
      left: (mr.left - pr.left) / pr.width * 100,
      bottom: (pr.bottom - mr.bottom) / pr.height * 100,
      width: mr.width / pr.width * 100,
      height: mr.height / pr.height * 100
    };
    const mode = e.target.closest('.ls-mask-corner') ? 'resize'
      : e.target.closest('.ls-mask-top') ? 'height' : 'move';
    const sx = e.clientX, sy = e.clientY;
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    function onMove(ev) {
      const dx = (ev.clientX - sx) / pr.width * 100;
      const dy = (ev.clientY - sy) / pr.height * 100;
      const g = { ...geo };
      if (mode === 'move') {
        g.left = clamp(geo.left + dx, 0, 100 - geo.width);
        g.bottom = clamp(geo.bottom - dy, 0, 100 - geo.height);
      } else if (mode === 'height') {
        g.height = clamp(geo.height - dy, 6, 45);
      } else {
        g.width = clamp(geo.width + dx, 20, 100 - geo.left);
        g.height = clamp(geo.height + dy, 6, 45);
        g.bottom = clamp(geo.bottom - dy, 0, 100 - g.height);
      }
      state.maskGeo = g; applyMaskGeo();
    }
    function onUp() {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      saveSettings();
    }
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    e.preventDefault();
  });
  mask.addEventListener('click', e => {
    if (e.target.closest('.ls-mask-close')) toggleMask();
  });

  const PANEL_FILTERS = { ielts: ['雅思', '托福'] };
  async function ensureDict() {
    if (state.dict) return state.dict;
    try { state.dict = await (await fetch(chrome.runtime.getURL('data/dict.json'))).json(); }
    catch (e) { state.dict = {}; }
    return state.dict;
  }
  async function ensurePhrases() {
    if (state.phrasesData) return state.phrasesData;
    try { state.phrasesData = await (await fetch(chrome.runtime.getURL('data/phrases.json'))).json(); }
    catch (e) { state.phrasesData = {}; }
    return state.phrasesData;
  }
  async function ensureCommon() {
    if (!state.commonData) {
      try {
        const resp = await fetch(chrome.runtime.getURL('data/common.json'));
        state.commonData = new Set(await resp.json());
      } catch (e) { state.commonData = new Set(); }
    }
    return state.commonData;
  }
  async function ensureIdioms() {
    if (state.idiomsData) return state.idiomsData;
    try { state.idiomsData = await (await fetch(chrome.runtime.getURL('data/idioms.json'))).json(); }
    catch (e) { state.idiomsData = {}; }
    return state.idiomsData;
  }
  function fmtTime(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
  }
  function panelRowHtml(item, order) {
    return `
      <div class="ls-panel-row" data-word="${esc(item.word)}" data-order="${order || 0}">
        <div class="ls-panel-row-main">
          <span class="ls-panel-word">${esc(item.word)}</span>
          <span class="ls-panel-count">×${item.count}</span>
        </div>
        <div class="ls-panel-tags">${(item.tags || []).map(tag => `<span class="ls-tag">${esc(tag)}</span>`).join('')}</div>
        <div class="ls-panel-gloss">${item.phonetic ? '/' + esc(item.phonetic) + '/ ' : ''}<span class="ls-panel-meaning">${esc(item.meaning || '翻译中…')}</span></div>
        <div class="ls-panel-dots">${item.occurrences.slice(0, 20).map(i =>
          `<span class="ls-dot" data-cue="${i}"></span>`).join('')}</div>
        <div class="ls-panel-remain"></div>
        <button class="ls-panel-add" title="加入单词本">${state.wordbook[item.word] ? '✓' : '＋'}</button>
      </div>`;
  }
  function sentenceRowHtml(s, i, order) {
    return `
        <div class="ls-panel-row ls-panel-sentence" data-sentence="${i}" data-order="${order || 0}">
          <div class="ls-panel-tags"><span class="ls-tag">${esc(s.kind || '经典长句')}</span>${s.count > 1 ? `<span class="ls-tag">出现 ${s.count} 次</span>` : ''}</div>
          <div class="ls-panel-sentence-en">${esc(s.sentence)}</div>
          ${s.reason ? `<div class="ls-panel-reason">${esc(s.reason)}</div>` : ''}
          <div class="ls-panel-gloss ls-panel-sentence-zh">${esc(s.translation || '翻译中…')}</div>
          <div class="ls-panel-bar"><div class="ls-panel-bar-fill" style="width:${state.video && state.video.duration ? Math.min(100, s.startTime / state.video.duration * 100) : 0}%"></div></div>
          <div class="ls-panel-remain">${fmtTime(s.startTime)} 出现 · 点行跳到这句</div>
          <button class="ls-panel-add" title="收藏这句">★</button>
        </div>`;
  }
  async function buildPanel() {
    if (!state.panel) return;
    const listEl = panel.querySelector('.ls-panel-list');
    if (!state.cues.length) {
      listEl.innerHTML = '<div class="ls-panel-empty">字幕加载后自动生成本集词表</div>';
      panel.querySelector('.ls-panel-progress').textContent = '';
      return;
    }
    const cacheKey = state.panelFilter;
    if (state.panelCacheCues === state.cues && state.panelCacheKey === cacheKey && state.wordList.length) {
      renderPanelList(listEl);
      updatePanel(true);
      return;
    }
    const [dict, curated, idioms, common] = await Promise.all([ensureDict(), ensurePhrases(), ensureIdioms(), ensureCommon()]);
    // Words: syllabus-tagged only, capped at 300 most valuable (frequent /
    // advanced first) so the board stays a selection, not a dump.
    let words = LS.buildWordList(state.cues, state.forms, dict, PANEL_FILTERS[state.panelFilter],
      ['四级'], common);
    if (words.length > 300) {
      const rank = w => w.count * 2 + (w.tags.some(tag => ['雅思', '托福', 'GRE'].includes(tag)) ? 3 : 0);
      words = [...words].sort((a, b) => rank(b) - rank(a)).slice(0, 300)
        .sort((a, b) => a.firstIdx - b.firstIdx);
    }
    state.wordList = words;
    const curatedList = LS.buildPhraseList(state.cues, curated);
    const mined = LS.mineRepeatedPhrases(state.cues, new Set(curatedList.map(x => x.word)), 3, 30)
      .filter(x => !x.word.split(' ').every(w => {
        const base = w.replace(/'(m|re|ve|ll|d|s)$/, '');
        return common.has(LS.lemma(base, state.forms)) || common.has(base) || common.has(w);
      }));
    state.phraseList = [...curatedList, ...mined].sort((a, b) => a.firstIdx - b.firstIdx || b.count - a.count);
    // Classic sentences = idioms/proverbs (any length, dictionary hit)
    // + rule-scored long sentences + AI picks already gathered.
    const idiomHits = LS.buildIdiomList(state.cues, idioms, state.forms);
    const longOnes = LS.selectSentences(state.cues, state.translations, state.forms, dict, 24);
    const aiOnes = state.sentenceList.filter(s => s.kind && s.kind.startsWith('AI'));
    const merged = [...idiomHits, ...longOnes, ...aiOnes];
    const seenSentence = new Set();
    state.sentenceList = merged.filter(s => {
      const key = s.sentence.toLowerCase();
      if (seenSentence.has(key)) return false;
      seenSentence.add(key); return true;
    }).sort((a, b) => a.startIdx - b.startIdx);
    state.panelCacheCues = state.cues;
    state.panelCacheKey = cacheKey;
    renderPanelList(listEl);
    updatePanel(true);
    return;
    state.lastPanelOrder = -1;
  }
  function renderPanelList(listEl) {
    state.lastPanelOrder = -1;
    state.panelLastIdx = -999;
    state.panelZhComplete = false;
    const stream = [
      ...state.wordList.map(item => ({ at: item.firstIdx, html: o => panelRowHtml(item, o) })),
      ...state.phraseList.map(item => ({ at: item.firstIdx, html: o => panelRowHtml(item, o) })),
      ...state.sentenceList.map((s, i) => ({ at: s.startIdx, html: o => sentenceRowHtml(s, i, o) }))
    ].sort((a, b) => a.at - b.at);
    listEl.innerHTML = stream.length
      ? stream.map((entry, order) => entry.html(order)).join('')
      : '<div class="ls-panel-empty">本集没有挑出雅思/托福词、短语或经典句</div>';
    fillPhraseGlosses(); fillSentenceTranslations();
    // Cache row refs once; per-cue updates then touch only changed rows.
    const wordItems = [...state.wordList, ...state.phraseList];
    state.panelRows = [...listEl.querySelectorAll('.ls-panel-row')].map(row => ({
      row,
      order: Number(row.dataset.order || 0),
      sentence: row.classList.contains('ls-panel-sentence')
        ? state.sentenceList[Number(row.dataset.sentence)] : null,
      item: row.classList.contains('ls-panel-sentence') ? null
        : wordItems.find(w => w.word === row.dataset.word),
      dots: [...row.querySelectorAll('.ls-dot')],
      remain: row.querySelector('.ls-panel-remain'),
      addBtn: row.querySelector('.ls-panel-add'),
      lastPassed: -1, lastState: ''
    }));
    paintPanelTranslations();
    updatePanel(true);
  }
  let panelFillBusy = false, panelFillLastTry = 0;
  // Every phrase and sentence on the board must carry Chinese. Sources,
  // in order: curated gloss, merged cue translations (YouTube zh track /
  // subtitle translation), then a dedicated translate request. Retried
  // whenever new subtitle translations land, not just once at build.
  async function fillPanelTranslations(force) {
    if (!state.panel || panelFillBusy) return;
    if (!force && state.panelZhComplete) return;
    // First merge whatever subtitle translations already exist.
    for (const s of state.sentenceList) {
      if (!s.translation && s.startIdx != null) {
        const parts = [];
        for (let i = s.startIdx; i <= (s.endIdx ?? s.startIdx); i++) {
          if (state.translations[i]) parts.push(state.translations[i]);
        }
        if (parts.length) s.translation = parts.join('');
      }
    }
    paintPanelTranslations();
    const missingPhrases = state.phraseList.filter(x => !x.meaning);
    const missingSentences = state.sentenceList.filter(s => !s.translation);
    if (!missingPhrases.length && !missingSentences.length) {
      state.panelZhComplete = true;
      return;
    }
    if (!force && Date.now() - panelFillLastTry < 10000) return;
    panelFillLastTry = Date.now();
    panelFillBusy = true;
    try {
      const texts = [...missingPhrases.map(x => x.word), ...missingSentences.map(s => s.sentence)];
      const resp = await chrome.runtime.sendMessage({ type: 'translate', texts }).catch(() => null);
      const trs = (resp && resp.translations) || [];
      missingPhrases.forEach((item, k) => { if (trs[k]) item.meaning = trs[k]; });
      missingSentences.forEach((s, k) => {
        const tr = trs[missingPhrases.length + k];
        if (tr) s.translation = tr;
      });
    } finally {
      panelFillBusy = false;
      paintPanelTranslations();
    }
  }
  function paintPanelTranslations() {
    panel.querySelectorAll('.ls-panel-sentence').forEach(row => {
      const s = state.sentenceList[Number(row.dataset.sentence)];
      const el = row.querySelector('.ls-panel-sentence-zh');
      if (s && el) el.textContent = s.translation || '中文翻译加载中…';
    });
    panel.querySelectorAll('.ls-panel-row[data-word]').forEach(row => {
      const item = state.phraseList.find(x => x.word === row.dataset.word);
      const el = row.querySelector('.ls-panel-meaning');
      if (item && el && item.meaning) el.textContent = item.meaning;
    });
  }
  function fillPhraseGlosses() { fillPanelTranslations(true); }
  function fillSentenceTranslations() { fillPanelTranslations(true); }
  function updatePanel(forceScroll) {
    if (!state.panel || state.panelCollapsed || !state.panelRows) return;
    const idx = state.currentIdx;
    if (idx === state.panelLastIdx && !forceScroll) return;
    state.panelLastIdx = idx;
    const wordItems = [...state.wordList, ...state.phraseList];
    const total = wordItems.length + state.sentenceList.length;
    const seen = wordItems.filter(x => x.firstIdx <= idx).length +
      state.sentenceList.filter(s => s.startIdx <= idx).length;
    panel.querySelector('.ls-panel-progress').textContent = `${seen} / ${total}`;
    // Only rows whose state actually changed get DOM writes.
    const candidates = [];
    for (const entry of state.panelRows) {
      let isCurrent = false, isPassed = false, startsNow = false;
      if (entry.sentence) {
        const s = entry.sentence;
        isCurrent = idx >= s.startIdx && idx <= s.endIdx;
        isPassed = idx > s.endIdx;
        startsNow = idx === s.startIdx;
      } else if (entry.item) {
        const item = entry.item;
        isCurrent = item.occurrences.includes(idx);
        isPassed = item.occurrences.every(i => i < idx);
        startsNow = item.firstIdx === idx;
        const passed = item.occurrences.filter(i => i <= idx).length;
        if (passed !== entry.lastPassed) {
          entry.lastPassed = passed;
          entry.dots.forEach(dot => dot.classList.toggle('on', Number(dot.dataset.cue) <= idx));
          if (entry.remain) {
            const left = item.count - passed;
            entry.remain.textContent = left > 0
              ? `已出现 ${passed} / 共 ${item.count} 次 · 还会出现 ${left} 次`
              : `已出现 ${passed} / 共 ${item.count} 次 · 后面不再出现`;
          }
          if (entry.addBtn) entry.addBtn.textContent = state.wordbook[item.word] ? '✓' : '＋';
        }
      } else continue;
      const stateKey = isCurrent ? 'current' : isPassed ? 'passed' : 'upcoming';
      if (stateKey !== entry.lastState) {
        entry.lastState = stateKey;
        entry.row.classList.toggle('passed', stateKey === 'passed');
        if (stateKey !== 'current') entry.row.classList.remove('current', 'current-soft');
      }
      if (isCurrent) candidates.push({ entry, startsNow });
    }
    if (!candidates.length && idx >= 0) {
      let best = null;
      for (const entry of state.panelRows) {
        const at = entry.sentence ? entry.sentence.startIdx
          : entry.item ? entry.item.occurrences.find(i => i > idx) : undefined;
        if (at !== undefined && at > idx && (!best || at < best.at)) best = { entry, at };
      }
      if (best) candidates.push({ entry: best.entry, startsNow: false, fallback: true });
    }
    candidates.sort((a, b) => (b.startsNow - a.startsNow) || (b.entry.order - a.entry.order));
    // Exactly one strong highlight: clear the previous set first, so a
    // row that stays 'current' across cues cannot keep a stale label.
    for (const entry of state.panelHighlighted || []) {
      entry.row.classList.remove('current', 'current-soft');
    }
    state.panelHighlighted = candidates.map(c => c.entry);
    candidates.forEach((c, i) => {
      c.entry.row.classList.add(i === 0 && !c.fallback ? 'current' : 'current-soft');
    });
    scrollPanelOneStep(candidates[0] ? candidates[0].entry.row : null, forceScroll);
    fillPanelTranslations(false);
  }
  // One new item reached = the board moves down exactly one row. It
  // never scrolls up and never jumps several rows at once.
  function scrollPanelOneStep(row, force) {
    if (!row) return;
    const listEl = panel.querySelector('.ls-panel-list');
    if (!listEl) return;
    const order = Number(row.dataset.order || 0);
    if (force) {
      const target = Math.max(0, row.offsetTop - listEl.clientHeight * 0.35);
      if (listEl.scrollTo) listEl.scrollTo({ top: target, behavior: 'auto' });
      else listEl.scrollTop = target;
      state.lastPanelOrder = order;
      return;
    }
    if (state.panelHover) { state.lastPanelOrder = order; return; }
    if (order > state.lastPanelOrder) {
      const step = row.offsetHeight + 6;
      if (listEl.scrollTo) listEl.scrollTo({ top: listEl.scrollTop + step, behavior: 'smooth' });
      else listEl.scrollTop += step;
    }
    state.lastPanelOrder = order;
  }
  async function runAiClassic() {
    if (state.aiClassicBusy || !state.cues.length) return;
    state.aiClassicBusy = true; buildPanel();
    const all = LS.allSentences(state.cues);
    const picks = [];
    let usedAi = false, lastError = '';
    for (let s = 0; s < all.length; s += 40) {
      const chunk = all.slice(s, s + 40);
      let resp = await chrome.runtime.sendMessage(
        { type: 'aiClassic', sentences: chunk.map(x => x.sentence) }).catch(() => null);
      if ((!resp || !resp.ok) && typeof LanguageModel !== 'undefined') {
        try {
          if (await LanguageModel.availability() !== 'unavailable') {
            const session = await LanguageModel.create();
            const text = await session.prompt(LS.classicPrompt(chunk.map(x => x.sentence)));
            const parsed = LS.parseClassicJson(text);
            if (parsed) resp = { ok: true, picks: parsed };
          }
        } catch (e) { /* fall through */ }
      }
      if (resp && resp.ok) {
        usedAi = true;
        for (const pick of resp.picks) {
          const src = chunk[pick.i];
          if (!src) continue;
          picks.push({
            sentence: src.sentence, translation: pick.zh || '', reason: pick.reason || '',
            kind: 'AI·' + (pick.type || '金句'),
            startIdx: src.startIdx, endIdx: src.endIdx, startTime: src.startTime
          });
        }
      } else if (resp && resp.error) lastError = resp.error;
    }
    state.aiClassicBusy = false;
    if (!usedAi) {
      toast(lastError === 'no-settings' || !lastError
        ? 'AI 未配置：点插件图标 →「AI 设置」填 Key（或用 Chrome 内置 AI），再点 AI 精选'
        : 'AI 精选失败：' + lastError, 4500);
      buildPanel();
      return;
    }
    const existing = new Set(state.sentenceList.map(s => s.sentence.toLowerCase()));
    const fresh = picks.filter(s => !existing.has(s.sentence.toLowerCase()));
    state.sentenceList = [...state.sentenceList, ...fresh].sort((a, b) => a.startIdx - b.startIdx);
    toast(`AI 精选完成：新增 ${fresh.length} 句经典句`);
    buildPanel();
  }
  function togglePanel() {
    state.panel = !state.panel; saveSettings(); renderBar();
    if (state.panel) buildPanel();
  }
  panel.addEventListener('click', async e => {
    if (e.target.closest('.ls-panel-collapse')) {
      state.panelCollapsed = true; saveSettings(); renderBar(); return;
    }
    if (e.target.closest('.ls-panel-expand')) {
      state.panelCollapsed = false; saveSettings(); renderBar(); buildPanel(); return;
    }
    if (e.target.closest('.ls-panel-ai') || e.target.closest('.ls-panel-ai-mini')) { runAiClassic(); return; }
    const sentenceRow = e.target.closest('.ls-panel-sentence');
    if (sentenceRow) {
      const s = state.sentenceList[Number(sentenceRow.dataset.sentence)];
      if (!s) return;
      if (e.target.closest('.ls-panel-add')) { saveSentence(s.startIdx); return; }
      seekCue(s.startIdx); return;
    }
    const row = e.target.closest('.ls-panel-row');
    if (!row) return;
    const item = [...state.wordList, ...state.phraseList].find(w => w.word === row.dataset.word);
    if (!item) return;
    if (e.target.closest('.ls-panel-add')) {
      if (state.wordbook[item.word]) { toast(`已在单词本：${item.word}`); return; }
      const occ = item.occurrences.find(i => i >= state.currentIdx) ?? item.occurrences[0];
      const { wordbook = {} } = await chrome.storage.local.get('wordbook');
      LS.addWord(wordbook, {
        lemma: item.word, phonetic: item.phonetic, meaning: item.meaning,
        tags: item.tags, context: contextForCue(occ)
      }, Date.now());
      await chrome.storage.local.set({ wordbook });
      state.wordbook = wordbook;
      updatePanel(false); renderCue(state.currentIdx, true);
      toast(`已加入单词本：${item.word}（按 W 查看）`);
      return;
    }
    const next = item.occurrences.find(i => i > state.currentIdx) ?? item.occurrences[0];
    seekCue(next);
  });

  function isSaved(word) { return !!state.wordbook[LS.lemma(word, state.forms)]; }

  function renderCue(idx, force) {
    if (idx === state.currentIdx && !force) return;
    state.currentIdx = idx;
    const en = root.querySelector('#loopsub-en');
    const zh = root.querySelector('#loopsub-zh');
    const cue = state.cues[idx];
    if (!cue || state.mode === 'none') { en.innerHTML = ''; zh.textContent = ''; return; }
    en.innerHTML = '';
    for (const tok of LS.tokenize(cue.text)) {
      if (!tok.word) { en.appendChild(document.createTextNode(tok.text)); continue; }
      const span = document.createElement('span');
      span.className = 'loopsub-word' + (isSaved(tok.word) ? ' saved' : '');
      span.textContent = tok.text;
      span.dataset.word = tok.word;
      en.appendChild(span);
    }
    const showZh = state.mode === 'dual' || state.mode === 'blur';
    if (showZh && !state.translations[idx]) {
      zh.textContent = state.zhFailedAt[idx] ? '中文翻译暂时加载失败，正在自动重试…' : '中文翻译加载中…';
      zh.className = 'ls-zh-pending';
      requestZh(idx);
    } else {
      zh.textContent = showZh ? (state.translations[idx] || '') : '';
      zh.className = state.mode === 'blur' ? 'blur' : '';
    }
  }

  // YouTube's own auto-translated Chinese track (tlang=zh-Hans, fetched by
  // hook.js) is the primary translation source: same network path as the
  // video itself. Google Translate batch is the fallback for missing lines.
  function applyZhCues() {
    if (!state.zhCues.length || !state.cues.length) return;
    state.cues.forEach((cue, i) => {
      if (state.translations[i]) return;
      let lo = 0, hi = state.zhCues.length - 1, best = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (state.zhCues[mid].start <= cue.start) { best = mid; lo = mid + 1; } else hi = mid - 1;
      }
      for (const j of [best, best + 1]) {
        const z = state.zhCues[j];
        if (z && Math.abs(z.start - cue.start) <= 1.6 && z.text) { state.translations[i] = z.text; break; }
      }
    });
    if (state.currentIdx >= 0) renderCue(state.currentIdx, true);
    fillPanelTranslations(false);
  }
  function requestZh(idx) {
    const cue = state.cues[idx];
    if (!cue || state.zhPending[idx]) return;
    if (state.zhFailedAt[idx] && Date.now() - state.zhFailedAt[idx] < 6000) return;
    state.zhPending[idx] = true;
    state.zhRequested[idx] = true;
    chrome.runtime.sendMessage({ type: 'translate', texts: [cue.text] })
      .then(resp => {
        const tr = resp && resp.translations && resp.translations[0];
        if (tr) { state.translations[idx] = tr; delete state.zhFailedAt[idx]; }
        else state.zhFailedAt[idx] = Date.now();
      })
      .catch(() => { state.zhFailedAt[idx] = Date.now(); })
      .finally(() => {
        delete state.zhPending[idx];
        if (state.currentIdx === idx) renderCue(idx, true);
      });
  }
  // Translate the window around the playhead first (current line + next
  // ~18 cues), so Chinese appears immediately instead of after the whole
  // episode's batch queue. The rest fills in behind, chunk by chunk.
  function ensureZhWindow(center) {
    if (!state.cues.length || center < 0) return;
    const want = [];
    for (let i = Math.max(0, center - 3); i <= Math.min(state.cues.length - 1, center + 18); i++) {
      if (!state.translations[i] && !state.zhRequested[i]) want.push(i);
    }
    if (!want.length) return;
    want.forEach(i => { state.zhRequested[i] = true; });
    const cuesRef = state.cues;
    chrome.runtime.sendMessage({ type: 'translate', texts: want.map(i => cuesRef[i].text) })
      .then(resp => {
        if (state.cues !== cuesRef) return;
        want.forEach((cueIdx, k) => {
          const tr = resp && resp.translations && resp.translations[k];
          if (tr && !state.translations[cueIdx]) state.translations[cueIdx] = tr;
          else if (!tr) delete state.zhRequested[cueIdx];
        });
        if (state.currentIdx >= 0) renderCue(state.currentIdx, true);
      })
      .catch(() => want.forEach(i => delete state.zhRequested[i]));
  }
  async function setCues(cues) {
    if (!cues.length) return;
    state.cues = cues;
    state.currentIdx = -1;
    state.translations = cues.map(() => '');
    state.zhPending = {}; state.zhFailedAt = {}; state.zhRequested = {};
    applyZhCues();
    syncNativeCaptions();
    toast(`LoopSub 已加载 ${cues.length} 条字幕`);
    tick();
    if (state.panel) buildPanel();
    ensureZhWindow(state.currentIdx >= 0 ? state.currentIdx : 0);
  }

  function cueIndexAt(t) {
    let lo = 0, hi = state.cues.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (state.cues[mid].start <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    if (ans >= 0 && t <= state.cues[ans].end + 0.4) return ans;
    return ans >= 0 && t - state.cues[ans].end < 1.2 ? ans : -1;
  }
  let lastPausedIdx = -1;
  function tick() {
    if (!state.video) mount();
    if (!state.video || !state.cues.length) return;
    const idx = cueIndexAt(state.video.currentTime);
    if (state.autoPause && idx >= 0 && idx !== lastPausedIdx &&
        state.video.currentTime >= state.cues[idx].end - 0.05 && !state.video.paused) {
      state.video.pause(); lastPausedIdx = idx;
    }
    const changed = idx !== state.currentIdx;
    renderCue(idx);
    if (changed && state.panel) updatePanel(false);
    if (idx >= 0 && (state.mode === 'dual' || state.mode === 'blur') && !state.translations[idx]) {
      if (changed) { ensureZhWindow(idx); requestZh(idx); }
      else if (!state.zhPending[idx] && Date.now() - (state.zhRetryAt || 0) > 4000) {
        state.zhRetryAt = Date.now();
        delete state.zhRequested[idx];
        ensureZhWindow(idx); requestZh(idx);
      }
    }
  }
  setInterval(tick, 200);

  function seekCue(idx) {
    const cue = state.cues[idx];
    if (!cue || !state.video) return;
    lastPausedIdx = -1;
    state.video.currentTime = cue.start + 0.01;
    state.video.play();
    renderCue(idx, true);
  }

  function contextForCue(cueIdx) {
    const cue = state.cues[cueIdx];
    if (!cue) return { sentence: '', translation: '', videoTitle: '', url: location.href.split('&')[0], time: 0, merged: 0 };
    // Caption cues are often sentence fragments: rebuild the full sentence
    // from neighbouring cues (also used for word-card context).
    const full = LS.fullSentence(state.cues, cueIdx);
    let translation = '';
    for (let i = full.startIdx; i <= full.endIdx; i++) {
      const zh = state.translations[i];
      if (zh && !translation.includes(zh)) translation += zh;
    }
    return {
      sentence: full.sentence,
      translation,
      videoTitle: document.title.replace(/ - YouTube$/, ''),
      url: location.href.split('&')[0],
      time: Math.floor(state.cues[full.startIdx].start),
      merged: full.merged
    };
  }

  function currentContext() { return contextForCue(state.currentIdx); }

  async function showCard(word) {
    const card = root.querySelector('#loopsub-card');
    const lemmaGuess = LS.lemma(word, state.forms);
    const saved = state.wordbook[lemmaGuess];
    card.hidden = false;
    card.innerHTML = `<div class="ls-card-word">${word}</div><div class="ls-card-body">查询中…</div>`;
    const info = await chrome.runtime.sendMessage({ type: 'lookup', word }).catch(() => null) ||
      { lemma: lemmaGuess, phonetic: '', meaning: '', tags: [] };
    const already = !!state.wordbook[info.lemma];
    const tags = (info.tags || []).map(t => `<span class="ls-tag">${t}</span>`).join('');
    card.innerHTML = `
      <button class="ls-card-close" title="关闭">✕</button>
      <div class="ls-card-word">${info.lemma} ${info.phonetic ? `<span class="ls-phonetic">/${info.phonetic}/</span>` : ''}
        <button class="ls-speak" title="发音">🔊</button></div>
      <div class="ls-tags">${tags}</div>
      <div class="ls-card-body">${info.meaning || '暂无释义'}</div>
      <div class="ls-ai"><div class="ls-ai-title">AI 语境释义</div><div class="ls-ai-body">分析原句中…</div></div>
      <div class="ls-card-ctx">${currentContext().sentence}</div>
      <button class="ls-add" ${already ? 'disabled' : ''}>${already ? '✓ 已加入单词本' : '＋ 加入单词本'}</button>`;
    loadAiExplain(card, info);
    card.querySelector('.ls-card-close').onclick = () => { card.hidden = true; };
    card.querySelector('.ls-speak').onclick = () => {
      const u = new SpeechSynthesisUtterance(info.lemma); u.lang = 'en-US'; speechSynthesis.speak(u);
    };
    const addBtn = card.querySelector('.ls-add');
    if (!already) addBtn.onclick = async () => {
      const { wordbook = {} } = await chrome.storage.local.get('wordbook');
      LS.addWord(wordbook, {
        lemma: info.lemma, phonetic: info.phonetic, meaning: info.meaning,
        tags: info.tags, context: currentContext()
      }, Date.now());
      await chrome.storage.local.set({ wordbook });
      state.wordbook = wordbook;
      addBtn.disabled = true; addBtn.textContent = '✓ 已加入单词本';
      renderCue(state.currentIdx, true);
      toast(`已加入单词本：${info.lemma}（点浏览器右上角 LoopSub 图标 →「单词本」查看）`, 4000);
    };
    if (saved) { /* already in book: contexts merge on next add via popup */ }
  }

  async function tryBuiltinAi(word, sentence, body) {
    // Chrome built-in AI (Gemini Nano): free, on-device, no API key.
    if (typeof LanguageModel === 'undefined') return null;
    try {
      const availability = await LanguageModel.availability();
      if (availability === 'unavailable') return null;
      if (availability !== 'available') body.textContent = '正在下载 Chrome 内置 AI 模型（首次约 4GB）…';
      const session = await LanguageModel.create();
      const text = await session.prompt(LS.aiPrompt(word, sentence));
      if (session.destroy) session.destroy();
      const parsed = LS.parseAiJson(text);
      return parsed ? { ok: true, data: parsed, builtin: true } : null;
    } catch (e) { return null; }
  }

  async function loadAiExplain(card, info) {
    const body = card.querySelector('.ls-ai-body');
    const sentence = currentContext().sentence;
    if (!sentence) { body.textContent = '无原句，跳过语境分析'; return; }
    const { aiSettings } = await chrome.storage.local.get('aiSettings');
    let resp = null;
    if (aiSettings && aiSettings.baseUrl) {
      resp = await chrome.runtime.sendMessage({
        type: 'aiExplain', word: info.lemma, sentence
      }).catch(() => null);
    }
    if (!resp || !resp.ok) {
      const builtin = await tryBuiltinAi(info.lemma, sentence, body);
      if (builtin) resp = builtin;
    }
    if (!card.isConnected) return;
    if (resp && resp.ok) {
      const d = resp.data;
      info.meaning = d.contextMeaning; // 加入单词本时存语境义
      body.innerHTML =
        `<b>${esc(d.contextMeaning)}</b>` +
        (d.why ? `<div>${esc(d.why)}</div>` : '') +
        (d.collocation ? `<div>搭配：${esc(d.collocation)}</div>` : '') +
        (d.example ? `<div class="ls-ai-example">${esc(d.example)}<br>${esc(d.exampleZh)}</div>` : '') +
        (d.note ? `<div>注意：${esc(d.note)}</div>` : '');
    } else if (!resp || resp.error === 'no-settings') {
      body.innerHTML = 'Chrome 内置 AI 在这台设备上不可用。点插件图标 →「AI 设置」填入自己的 API Key（DeepSeek/通义/OpenAI/本地 Ollama），即可看语境释义。';
    } else {
      body.textContent = 'AI 解释失败（' + ((resp && resp.error) || '无响应') + '），已显示词典释义。';
    }
  }

  async function saveSentence(cueIdx) {
    const ctx = cueIdx == null ? currentContext() : contextForCue(cueIdx);
    if (!ctx.sentence) { toast('当前没有字幕句'); return; }
    const { sentences = [] } = await chrome.storage.local.get('sentences');
    if (sentences.some(s => s.sentence === ctx.sentence)) { toast('这句已在句子本'); return; }
    if (!ctx.translation) {
      const resp = await chrome.runtime.sendMessage({ type: 'translate', texts: [ctx.sentence] }).catch(() => null);
      if (resp && resp.translations && resp.translations[0]) ctx.translation = resp.translations[0];
    }
    sentences.unshift(Object.assign({ addedAt: Date.now() }, ctx));
    await chrome.storage.local.set({ sentences });
    toast(ctx.merged > 1
      ? `已收藏整句（自动合并 ${ctx.merged} 条字幕）：${ctx.sentence}`
      : `已收藏本句：${ctx.sentence}`, 4000);
  }
  function openWordbook() {
    chrome.runtime.sendMessage({ type: 'openWordbook' }).catch(() => {});
  }

  root.addEventListener('click', e => {
    const modeBtn = e.target.closest('[data-mode]');
    if (modeBtn) return setMode(modeBtn.dataset.mode);
    if (e.target.closest('#loopsub-prev')) return seekCue(Math.max(0, state.currentIdx - 1));
    if (e.target.closest('#loopsub-next')) return seekCue(Math.min(state.cues.length - 1, state.currentIdx + 1));
    if (e.target.closest('#loopsub-replay')) return seekCue(state.currentIdx);
    if (e.target.closest('#loopsub-autopause')) {
      state.autoPause = !state.autoPause; lastPausedIdx = -1; renderBar();
      toast(state.autoPause ? '每句自动暂停：开' : '每句自动暂停：关'); return;
    }
    if (e.target.closest('#loopsub-save-sentence')) return saveSentence();
    if (e.target.closest('#loopsub-mask-btn')) return toggleMask();
    if (e.target.closest('#loopsub-wordbook-btn')) return openWordbook();
    if (e.target.closest('#loopsub-panel-btn')) return togglePanel();
    const wordEl = e.target.closest('.loopsub-word');
    if (wordEl) {
      if (state.video && !state.video.paused) state.video.pause();
      showCard(wordEl.dataset.word);
    }
  });

  // Shortcuts deliberately avoid every YouTube player key (0-9 seek/chapter,
  // C captions, F fullscreen, K/J/L, M, T, I, arrows...), so nothing is
  // intercepted: no preventDefault, no stopPropagation. Modes sit on the
  // bottom row Z X V B (C skipped, it toggles YouTube captions).
  document.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (!root.isConnected) return;
    if (e.target && e.target.matches && e.target.matches('input, textarea, [contenteditable]')) return;
    const k = e.key.toLowerCase();
    if (k === 'z') setMode('none');
    else if (k === 'x') setMode('en');
    else if (k === 'v') setMode('dual');
    else if (k === 'b') setMode('blur');
    else if (k === 'a') seekCue(Math.max(0, state.currentIdx - 1));
    else if (k === 's') seekCue(state.currentIdx);
    else if (k === 'd') seekCue(Math.min(state.cues.length - 1, state.currentIdx + 1));
    else if (k === 'q') root.querySelector('#loopsub-autopause').click();
    else if (k === 'r') saveSentence();
    else if (k === 'h') toggleMask();
    else if (k === 'w') openWordbook();
    else if (k === 'p') togglePanel();
    else if (k === 'escape') root.querySelector('#loopsub-card').hidden = true;
  });

  window.addEventListener('message', e => {
    if (!e.data || e.data.source !== 'loopsub') return;
    if (e.data.type === 'cues') setCues(e.data.cues);
    else if (e.data.type === 'zhcues') {
      state.zhCues = e.data.cues || []; applyZhCues();
      if (state.zhCues.length && !state.zhTrackNoted) {
        state.zhTrackNoted = true;
        toast(`中文轨已加载（YouTube 自动翻译，${state.zhCues.length} 条）`);
      }
    }
  });

  // DOM-caption fallback: if no track arrived, mirror YouTube's own caption
  // line so dual mode still shows something (translation of current line).
  let domFallbackText = '';
  setInterval(async () => {
    if (state.cues.length || isDemo) return;
    const seg = document.querySelector('.ytp-caption-window-container');
    const text = seg ? seg.innerText.replace(/\n/g, ' ').trim() : '';
    if (text && text !== domFallbackText) {
      domFallbackText = text;
      const t = state.video ? state.video.currentTime : 0;
      setCues([{ start: t, end: t + 3600, text }]);
      state.cues = [{ start: 0, end: 1e9, text }];
    }
  }, 1000);

  // SPA navigation: reset when the video changes.
  setInterval(() => {
    if (location.href !== state.lastUrl) {
      state.lastUrl = location.href;
      state.cues = []; state.translations = []; state.zhCues = []; state.zhTrackNoted = false; state.currentIdx = -1; domFallbackText = '';
      syncNativeCaptions();
      mount(); renderCue(-1, true);
    }
    if (!root.isConnected) mount();
  }, 1000);

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.wordbook) {
      state.wordbook = changes.wordbook.newValue || {};
      renderCue(state.currentIdx, true);
    }
  });

  mount();
  loadState().then(() => {
    if (isDemo) setCues(window.__LOOPSUB_DEMO_CUES__);
  });
})();
