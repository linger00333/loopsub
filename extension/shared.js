// LoopSub shared logic — used by content script, popup and Node tests.
(function (root) {
  'use strict';
  const IRREGULAR = {
    went:'go',gone:'go',goes:'go',was:'be',were:'be',been:'be',am:'be',is:'be',are:'be',
    had:'have',has:'have',did:'do',done:'do',does:'do',said:'say',made:'make',took:'take',
    taken:'take',came:'come',saw:'see',seen:'see',knew:'know',known:'know',got:'get',
    gotten:'get',gave:'give',given:'give',found:'find',thought:'think',told:'tell',
    became:'become',left:'leave',felt:'feel',brought:'bring',began:'begin',begun:'begin',
    kept:'keep',held:'hold',wrote:'write',written:'write',stood:'stand',heard:'hear',
    let:'let',meant:'mean',set:'set',met:'meet',ran:'run',paid:'pay',sat:'sit',
    spoke:'speak',spoken:'speak',led:'lead',read:'read',grew:'grow',grown:'grow',
    lost:'lose',fell:'fall',fallen:'fall',sent:'send',built:'build',understood:'understand',
    drew:'draw',drawn:'draw',broke:'break',broken:'break',spent:'spend',cut:'cut',
    rose:'rise',risen:'rise',drove:'drive',driven:'drive',bought:'buy',wore:'wear',
    worn:'wear',chose:'choose',chosen:'choose',children:'child',men:'man',women:'woman',
    people:'person',feet:'foot',teeth:'tooth',mice:'mouse',better:'good',best:'good',
    worse:'bad',worst:'bad'
  };
  function normalize(w) {
    return String(w || '').toLowerCase().replace(/^[^a-z']+|[^a-z']+$/g, '').replace(/'s$/, '');
  }
  // forms: optional {inflected: lemma} map from ECDICT exchange data.
  function lemma(word, forms) {
    let w = normalize(word);
    if (!w) return '';
    if (forms && forms[w]) return forms[w];
    if (IRREGULAR[w]) return IRREGULAR[w];
    if (w.length > 4 && w.endsWith('ies')) w = w.slice(0, -3) + 'y';
    else if (w.length > 5 && w.endsWith('ing')) {
      let stem = w.slice(0, -3);
      if (/(.)\1$/.test(stem) && !/[aeiou]\1$/.test(stem)) stem = stem.slice(0, -1);
      w = stem;
    } else if (w.length > 4 && w.endsWith('ed')) {
      let stem = w.slice(0, -2);
      if (/(.)\1$/.test(stem) && !/[aeiou]\1$/.test(stem)) stem = stem.slice(0, -1);
      w = stem;
    } else if (w.length > 3 && /(ses|xes|zes|ches|shes)$/.test(w)) w = w.slice(0, -2);
    else if (w.length > 3 && w.endsWith('s') && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
    return w;
  }
  const INTERVALS = [1, 2, 4, 7, 15, 30, 60, 120]; // days, forgetting-curve ladder
  function newReview(now) {
    return { stage: 0, due: now + INTERVALS[0] * 864e5, reps: 0, lapses: 0 };
  }
  // grade: 0 forgot, 1 fuzzy, 2 remembered
  function gradeReview(review, grade, now) {
    const r = Object.assign({}, review);
    r.reps += 1;
    if (grade === 0) { r.lapses += 1; r.stage = Math.max(0, r.stage - 1); r.due = now + 10 * 60e3; }
    else if (grade === 1) { r.due = now + Math.max(1, INTERVALS[r.stage] / 2) * 864e5; }
    else { r.stage = Math.min(INTERVALS.length - 1, r.stage + 1); r.due = now + INTERVALS[r.stage] * 864e5; }
    return r;
  }
  function dueItems(wordbook, now) {
    return Object.values(wordbook || {}).filter(e => e.review && e.review.due <= now)
      .sort((a, b) => a.review.due - b.review.due);
  }
  // Add or merge a word entry. Returns {entry, created}.
  function addWord(wordbook, data, now) {
    const key = data.lemma;
    const existing = wordbook[key];
    if (existing) {
      existing.seenCount = (existing.seenCount || 1) + 1;
      if (data.context && !existing.contexts.some(c => c.sentence === data.context.sentence)) {
        existing.contexts.push(data.context);
      }
      if (!existing.meaning && data.meaning) existing.meaning = data.meaning;
      if ((!existing.tags || !existing.tags.length) && data.tags) existing.tags = data.tags;
      return { entry: existing, created: false };
    }
    const entry = {
      word: key, phonetic: data.phonetic || '', meaning: data.meaning || '',
      tags: data.tags || [], contexts: data.context ? [data.context] : [],
      addedAt: now, seenCount: 1, review: newReview(now)
    };
    wordbook[key] = entry;
    return { entry, created: true };
  }
  function tokenize(text) {
    return String(text || '').split(/([A-Za-z][A-Za-z'-]*)/).filter(Boolean).map(tok => ({
      text: tok, word: /^[A-Za-z][A-Za-z'-]*$/.test(tok) ? normalize(tok) : null
    }));
  }
  function aiPrompt(word, sentence) {
    return [
      '你是英语老师，学生是中国人。解释单词在句子中的语境含义。',
      `单词: ${word}`,
      `原句: ${sentence}`,
      '只输出 JSON，不要其他文字，字段:',
      '{"contextMeaning":"该词在这句中的中文意思（简短）","why":"为什么是这个意思，结合句意一句话说明","collocation":"该词在此用法下的固定搭配或句型，没有则空字符串","example":"用该词造一个新英文例句","exampleZh":"例句中文翻译","note":"易错点或与近义词区别，没有则空字符串"}'
    ].join('\n');
  }
  function parseAiJson(text) {
    if (!text) return null;
    const cleaned = String(text).replace(/```(?:json)?/g, '').trim();
    const start = cleaned.indexOf('{'), end = cleaned.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    try {
      const obj = JSON.parse(cleaned.slice(start, end + 1));
      if (!obj.contextMeaning) return null;
      return {
        contextMeaning: String(obj.contextMeaning),
        why: String(obj.why || ''), collocation: String(obj.collocation || ''),
        example: String(obj.example || ''), exampleZh: String(obj.exampleZh || ''),
        note: String(obj.note || '')
      };
    } catch (e) { return null; }
  }
  // Rebuild a complete sentence around cue idx: caption cues are often
  // fragments (auto-captions split mid-sentence, rolling lines repeat
  // words). Expand left/right until terminal punctuation, a long pause,
  // or safety caps; dedupe word overlap between neighbouring cues.
  const TERMINAL = /[.!?…。！？]["'”’)]*$/;
  function mergeText(a, b) {
    if (!a) return b;
    if (!b) return a;
    const aw = a.split(/\s+/), bw = b.split(/\s+/);
    const norm = w => w.toLowerCase().replace(/[^a-z0-9']/g, '');
    let overlap = 0;
    for (let n = Math.min(aw.length, bw.length, 8); n > 0; n--) {
      if (aw.slice(-n).map(norm).join(' ') === bw.slice(0, n).map(norm).join(' ')) { overlap = n; break; }
    }
    return a + ' ' + bw.slice(overlap).join(' ');
  }
  function fullSentence(cues, idx) {
    if (!cues || !cues[idx]) return { sentence: '', startIdx: idx, endIdx: idx, merged: 0 };
    let start = idx, end = idx;
    while (start > 0 && idx - start < 6) {
      const prev = cues[start - 1];
      if (TERMINAL.test(prev.text.trim())) break;
      if (cues[start].start - prev.end > 2.5) break;
      start--;
      if (cues.slice(start, end + 1).reduce((n, c) => n + c.text.length, 0) > 260) { start++; break; }
    }
    const mergedUpTo = () => cues.slice(start, end + 1).map(c => c.text).reduce(mergeText, '');
    while (end < cues.length - 1 && end - idx < 6) {
      if (TERMINAL.test(mergedUpTo().trim())) break;
      const next = cues[end + 1];
      if (next.start - cues[end].end > 2.5) break;
      end++;
      if (mergedUpTo().length > 300) break;
    }
    let sentence = mergedUpTo().replace(/\s+/g, ' ').trim();
    // If the merged block holds several sentences, keep the one spanning
    // the original cue (boundaries outside it belong to neighbours).
    const parts = sentence.match(/[^.!?…。！？]+[.!?…。！？]+["'”’)]*\s*|[^.!?…。！？]+$/g) || [sentence];
    if (parts.length > 1) {
      const cuePos = sentence.toLowerCase().indexOf(cues[idx].text.trim().slice(0, 24).toLowerCase());
      let acc = 0;
      for (const part of parts) {
        if (cuePos >= acc && cuePos < acc + part.length) { sentence = part.trim(); break; }
        acc += part.length;
      }
    }
    return { sentence, startIdx: start, endIdx: end, merged: end - start + 1 };
  }
  const STOPWORDS = new Set(('the of and a an in to is are was were be been being am do does did have has had will would shall should can could may might must i you he she it we they me him her us them my your his its our their this that these those there here what which who whom whose when where why how all any both each few more most other some such no nor not only own same so than too very just as at by for with about against between into through during before after above below from up down out on off over under again further then once if but or because until while per via also one two first get got go going say said know think take see come way thing things people time year day man woman child world life hand part place case week company system program question work government number point home water room mother area money story fact month lot right study book eye job word business issue side kind head house service friend father power hour game line end member law car city community name team minute idea body information back parent face others level office door health person art war history party result change morning reason research girl boy moment air teacher force education').split(' '));
  function shortMeaning(meaning) {
    return String(meaning || '')
      .replace(/\[[^\]]*\]/g, '')
      .split(/[;；,，]/).map(s => s.trim().replace(/^(n|v|vt|vi|a|ad|adv|prep|conj|pron|num|int|aux)\.\s*/i, ''))
      .filter(Boolean).slice(0, 2).join('；');
  }
  // Episode word list: exam-tagged words from the caption track, lemma
  // deduped, with occurrence cue indices for progress dots / seeking.
  // allowedTags: null = any exam tag, else entry must carry one of them.
  function buildWordList(cues, forms, dict, allowedTags, excludeTags, commonWords) {
    const byWord = new Map();
    (cues || []).forEach((cue, cueIdx) => {
      for (const tok of tokenize(cue.text)) {
        if (!tok.word || tok.word.length < 3) continue;
        const word = lemma(tok.word, forms);
        if (!word || word.length < 3 || STOPWORDS.has(word)) continue;
        const entry = dict && dict[word];
        if (!entry) continue;
        const tags = entry[2] || [];
        if (allowedTags && !tags.some(tag => allowedTags.includes(tag))) continue;
        if (excludeTags && tags.some(tag => excludeTags.includes(tag))) continue;
        if (commonWords && commonWords.has(word)) continue;
        let item = byWord.get(word);
        if (!item) {
          item = { word, phonetic: entry[0] || '', meaning: shortMeaning(entry[1]), tags, count: 0, occurrences: [], firstIdx: cueIdx };
          byWord.set(word, item);
        }
        item.count += 1;
        if (item.occurrences[item.occurrences.length - 1] !== cueIdx) item.occurrences.push(cueIdx);
      }
    });
    return [...byWord.values()].sort((a, b) => a.firstIdx - b.firstIdx || b.count - a.count);
  }
  function cueWords(cue) {
    return tokenize(cue.text).filter(tok => tok.word).map(tok => tok.word.toLowerCase());
  }
  // Curated syllabus phrases found in the episode, with occurrence cues.
  function buildPhraseList(cues, curated) {
    const perCue = (cues || []).map(cueWords);
    const byFirst = new Map();
    for (const [phrase, gloss] of Object.entries(curated || {})) {
      const pw = phrase.split(' ');
      if (!byFirst.has(pw[0])) byFirst.set(pw[0], []);
      byFirst.get(pw[0]).push({ phrase, gloss, pw, count: 0, occurrences: [] });
    }
    perCue.forEach((words, cueIdx) => {
      for (let i = 0; i < words.length; i++) {
        const candidates = byFirst.get(words[i]);
        if (!candidates) continue;
        for (const cand of candidates) {
          if (i + cand.pw.length > words.length) continue;
          if (cand.pw.every((w, k) => words[i + k] === w)) {
            cand.count += 1;
            if (cand.occurrences[cand.occurrences.length - 1] !== cueIdx) cand.occurrences.push(cueIdx);
          }
        }
      }
    });
    const out = [];
    for (const candidates of byFirst.values()) {
      for (const cand of candidates) {
        if (cand.count) out.push({
          word: cand.phrase, meaning: cand.gloss, phonetic: '', tags: ['短语'],
          count: cand.count, occurrences: cand.occurrences,
          firstIdx: cand.occurrences[0], kind: 'phrase'
        });
      }
    }
    return out.sort((a, b) => a.firstIdx - b.firstIdx || b.count - a.count);
  }
  // Episode-specific repeated collocations (e.g. "super intelligence" x14)
  // that no phrase dictionary would contain. Gloss filled by translation.
  function mineRepeatedPhrases(cues, exclude, minCount, limit) {
    const counts = new Map();
    (cues || []).forEach((cue, cueIdx) => {
      const words = cueWords(cue);
      for (let n = 2; n <= 3; n++) {
        for (let i = 0; i + n <= words.length; i++) {
          const gram = words.slice(i, i + n);
          const content = gram.filter(w => !STOPWORDS.has(w) && w.length >= 3);
          const okPattern = content.length === n ||
            (n === 3 && content.length >= 1 && ['a', 'an', 'the', 'of'].includes(gram[0]) === false && gram[2] === 'of') ||
            (n === 3 && ['a', 'an', 'the'].includes(gram[0]) && gram[2] === 'of' && content.length === 1);
          if (!okPattern) continue;
          if (new Set(gram).size !== gram.length) continue;
          const key = gram.join(' ');
          if (exclude && exclude.has(key)) continue;
          let item = counts.get(key);
          if (!item) { item = { word: key, count: 0, occurrences: [] }; counts.set(key, item); }
          item.count += 1;
          if (item.occurrences[item.occurrences.length - 1] !== cueIdx) item.occurrences.push(cueIdx);
        }
      }
    });
    let list = [...counts.values()].filter(x => x.count >= (minCount || 3));
    // Drop shorter grams subsumed by a longer one with similar count.
    list = list.filter(x => !list.some(y => y !== x && y.word.includes(x.word) && y.count >= x.count * 0.8));
    return list.sort((a, b) => b.count - a.count).slice(0, limit || 30)
      .map(x => ({ ...x, meaning: '', phonetic: '', tags: ['本集高频'], firstIdx: x.occurrences[0], kind: 'phrase' }))
      .sort((a, b) => a.firstIdx - b.firstIdx);
  }
  const SUBORDINATORS = new Set(['although', 'though', 'because', 'which', 'that', 'if', 'when', 'while', 'whereas', 'unless', 'since', 'so', 'but', 'however', 'therefore', 'whether', 'whatever', 'whoever', 'whenever', 'wherever', 'despite', 'instead', 'rather', 'either', 'neither', 'both', 'not', 'only', 'even', 'still', 'yet', 'once', 'until', 'before', 'after', 'as']);
  // Classic long sentences: complete, 14-34 words, rich in exam words /
  // clause structure. Top-scored, shown chronologically.
  function selectSentences(cues, translations, forms, dict, limit) {
    const seen = new Set();
    const candidates = [];
    (cues || []).forEach((cue, idx) => {
      const full = fullSentence(cues, idx);
      if (!full.sentence || seen.has(full.startIdx)) return;
      seen.add(full.startIdx);
      const words = full.sentence.split(/\s+/).filter(Boolean);
      if (words.length < 14 || words.length > 34) return;
      let exam = 0, sub = 0;
      for (const raw of words) {
        const w = lemma(raw, forms);
        if (dict && dict[w] && !STOPWORDS.has(w)) exam += 1;
        if (SUBORDINATORS.has(w)) sub += 1;
      }
      if (exam < 3 && sub < 2) return;
      const zh = [];
      for (let i = full.startIdx; i <= full.endIdx; i++) {
        if (translations && translations[i]) zh.push(translations[i]);
      }
      candidates.push({
        sentence: full.sentence, translation: zh.join(''),
        startIdx: full.startIdx, endIdx: full.endIdx,
        startTime: cues[full.startIdx].start,
        kind: '经典长句', score: exam * 2 + sub * 3 + Math.min(words.length, 30) / 10
      });
    });
    return candidates.sort((a, b) => b.score - a.score).slice(0, limit || 24)
      .sort((a, b) => a.startIdx - b.startIdx);
  }
  const PRONOUN_SLOTS = new Set(['someone', "someone's", 'somebody', "somebody's", 'your', 'my', 'his', 'her', 'their', 'our', 'you', 'me', 'him', 'them', 'us']);
  // Idioms/proverbs bypass the length/score rules entirely: a short
  // saying is classic because it is a saying, not because it is long.
  // Matching is lemma-based with pronoun wildcards ("pulling my leg"
  // matches "pull someone's leg").
  function buildIdiomList(cues, idioms, forms) {
    const perCue = (cues || []).map(cue => cueWords(cue).map(w => lemma(w, forms)));
    const byFirst = new Map();
    for (const [idiom, gloss] of Object.entries(idioms || {})) {
      const iw = idiom.split(' ').map(w => lemma(w.replace(/'s$/, ''), forms));
      const key = PRONOUN_SLOTS.has(iw[0]) ? '*' : iw[0];
      if (!byFirst.has(key)) byFirst.set(key, []);
      byFirst.get(key).push({ idiom, gloss, iw, count: 0, occurrences: [] });
    }
    perCue.forEach((words, cueIdx) => {
      for (let i = 0; i < words.length; i++) {
        const candidates = [...(byFirst.get(words[i]) || []), ...(byFirst.get('*') || [])];
        for (const cand of candidates) {
          if (i + cand.iw.length > words.length) continue;
          const hit = cand.iw.every((w, k) => PRONOUN_SLOTS.has(w) || words[i + k] === w);
          if (hit) {
            cand.count += 1;
            if (cand.occurrences[cand.occurrences.length - 1] !== cueIdx) cand.occurrences.push(cueIdx);
          }
        }
      }
    });
    const out = [];
    for (const candidates of byFirst.values()) {
      for (const cand of candidates) {
        if (cand.count) out.push({
          sentence: cand.idiom, translation: cand.gloss, kind: '习语/谚语', count: cand.count,
          startIdx: cand.occurrences[0], endIdx: cand.occurrences[0],
          startTime: cues[cand.occurrences[0]] ? cues[cand.occurrences[0]].start : 0,
          occurrences: cand.occurrences
        });
      }
    }
    return out.sort((a, b) => a.startIdx - b.startIdx);
  }
  function allSentences(cues) {
    const seen = new Set();
    const out = [];
    (cues || []).forEach((cue, idx) => {
      const full = fullSentence(cues, idx);
      if (!full.sentence || seen.has(full.startIdx)) return;
      seen.add(full.startIdx);
      out.push({ sentence: full.sentence, startIdx: full.startIdx, endIdx: full.endIdx, startTime: cues[full.startIdx].start });
    });
    return out;
  }
  function classicPrompt(sentences) {
    return [
      '你是英语学习编辑。下面是编号的英文字幕句子。挑出真正值得中文学习者收藏的"经典句"，标准：',
      '1. 习语、谚语、歇后语式表达、名言警句（短也可以，越短越精越好）；',
      '2. 观点鲜明、可以引用的金句；',
      '3. 句式或搭配特别地道、值得模仿的句子。',
      '普通叙述、口头填充（um/you know/like）、信息句不要选。宁缺毋滥，每批最多选 8 句。',
      '只输出 JSON 数组，每项 {"i":编号,"type":"习语|谚语|金句|地道句式","zh":"中文翻译或释义","reason":"为什么经典，一句话"}，不要输出其他文字。',
      '',
      sentences.map((s, i) => i + '. ' + s).join('\n')
    ].join('\n');
  }
  function parseClassicJson(text) {
    if (!text) return null;
    const match = String(text).match(/\[[\s\S]*\]/);
    if (!match) return null;
    try {
      const arr = JSON.parse(match[0]);
      if (!Array.isArray(arr)) return null;
      return arr.filter(x => x && Number.isInteger(x.i));
    } catch (e) { return null; }
  }
  const api = { IRREGULAR, INTERVALS, normalize, lemma, newReview, gradeReview, dueItems, addWord, tokenize, aiPrompt, parseAiJson, fullSentence, mergeText, buildWordList, shortMeaning, STOPWORDS, buildPhraseList, mineRepeatedPhrases, selectSentences, buildIdiomList, allSentences, classicPrompt, parseClassicJson };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.LoopSub = api;
})(typeof self !== 'undefined' ? self : this);
