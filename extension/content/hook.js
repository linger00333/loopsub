// Runs in the page (MAIN world). Captures YouTube caption tracks by
// intercepting the player's own timedtext requests, and by reading the
// caption track list from the player response as a fallback.
(function () {
  'use strict';
  if (window.__loopsubHook) return;
  window.__loopsubHook = true;

  function parseJson3(data) {
    const cues = [];
    for (const ev of (data && data.events) || []) {
      if (!ev.segs) continue;
      const text = ev.segs.map(s => s.utf8 || '').join('').replace(/\n/g, ' ').trim();
      if (!text) continue;
      cues.push({ start: ev.tStartMs / 1000, end: (ev.tStartMs + (ev.dDurationMs || 2000)) / 1000, text });
    }
    return cues;
  }
  function send(cues, lang) {
    if (cues.length) window.postMessage({ source: 'loopsub', type: 'cues', cues, lang: lang || '' }, '*');
  }
  // Also fetch YouTube's own auto-translated Chinese track (tlang) for the
  // same caption track: primary Chinese source, aligned by timestamp.
  let triedZhFor = '';
  function fetchZhTrack(url, attempt) {
    try {
      const u = new URL(url, location.href);
      const key = u.searchParams.get('v') || u.pathname + u.searchParams.get('lang');
      if (!key) return;
      if (!attempt && triedZhFor === key) return;
      triedZhFor = key;
      const variants = ['zh-Hans', 'zh-CN', 'zh'];
      u.searchParams.set('fmt', 'json3');
      u.searchParams.set('tlang', variants[Math.min(attempt || 0, variants.length - 1)]);
      origFetch(u.toString()).then(r => r.text()).then(text => {
        const cues = parseJson3(JSON.parse(text));
        if (cues.length) window.postMessage({ source: 'loopsub', type: 'zhcues', cues }, '*');
        else if ((attempt || 0) < variants.length - 1) {
          setTimeout(() => fetchZhTrack(url, (attempt || 0) + 1), 1500);
        }
      }).catch(() => {
        if ((attempt || 0) < variants.length - 1) {
          setTimeout(() => fetchZhTrack(url, (attempt || 0) + 1), 1500);
        }
      });
    } catch (e) {}
  }
  function handleTimedText(url, text) {
    try {
      const u = new URL(url, location.href);
      const lang = u.searchParams.get('lang') || '';
      const tlang = u.searchParams.get('tlang') || '';
      if (tlang) {
        // A Chinese auto-translated track response: use it as zh cues.
        if (/^zh/.test(tlang)) {
          const zh = parseJson3(JSON.parse(text));
          if (zh.length) window.postMessage({ source: 'loopsub', type: 'zhcues', cues: zh }, '*');
        }
        return;
      }
      if (lang && !/^en/.test(lang)) return; // we learn from English tracks
      send(parseJson3(JSON.parse(text)), lang);
      fetchZhTrack(url);
    } catch (e) { /* not json3, ignore */ }
  }

  const origFetch = window.fetch;
  window.fetch = function (...args) {
    const p = origFetch.apply(this, args);
    try {
      const url = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
      if (url.includes('/api/timedtext')) {
        p.then(r => r.clone().text()).then(t => handleTimedText(url, t)).catch(() => {});
      }
    } catch (e) {}
    return p;
  };
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__loopsubUrl = url;
    return origOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    if (this.__loopsubUrl && String(this.__loopsubUrl).includes('/api/timedtext')) {
      this.addEventListener('load', () => handleTimedText(this.__loopsubUrl, this.responseText));
    }
    return origSend.apply(this, args);
  };

  // Fallback: ask the player for its caption track list and fetch the
  // English track directly (works when the signed URL needs no PoToken).
  let triedFor = '';
  function tryPlayerTracks() {
    const vid = new URLSearchParams(location.search).get('v') || '';
    if (!vid || triedFor === vid) return;
    const player = document.getElementById('movie_player');
    let tracks = null;
    try {
      const resp = player && player.getPlayerResponse && player.getPlayerResponse();
      tracks = resp && resp.captions && resp.captions.playerCaptionsTracklistRenderer &&
               resp.captions.playerCaptionsTracklistRenderer.captionTracks;
    } catch (e) {}
    if (!tracks || !tracks.length) return;
    triedFor = vid;
    const track = tracks.find(t => /^en/.test(t.languageCode)) || tracks[0];
    if (!track || !track.baseUrl) return;
    origFetch(track.baseUrl + '&fmt=json3').then(r => r.text())
      .then(t => handleTimedText(track.baseUrl, t)).catch(() => {});
    fetchZhTrack(track.baseUrl);
  }
  setInterval(tryPlayerTracks, 2000);
})();
