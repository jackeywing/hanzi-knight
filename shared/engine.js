/**
 * shared/engine.js — 汉字骑士（Hanzi Knight）单一共享引擎
 *
 * 架构约束（复刻 OWK）：
 *   - 本文件不允许 require / import 任何模块，也不直接读写 localStorage 或 SQLite。
 *   - 通过 UMD 导出：Node 使用 require('./shared/engine.js')，浏览器由 build-pages.js 内联得到 window.HK。
 *   - 所有判题、10 天打卡里程碑、抽奖资格、全库加权抽样（weightedPick）、反馈闭环与家庭码并集合并
 *     均以此文件为唯一真相源。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HK = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const STORAGE_KEY = 'hanzi_knight_10d_v1';
  const FAM_CODE_KEY = 'hk_fam_code';
  // 剔除易混字符 0 / O / 1 / I
  const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const FAM_CODE_RE = /^[A-Z0-9]{4,12}$/;
  const RECENT_WINDOW = 24; // 最近 3 轮 × 8 题

  const DEFAULT_MILESTONES = [2, 5, 9];
  const DEFAULT_PRIZES = [
    { id: 'pen', name: '签字笔' },
    { id: 'ruler', name: '尺子' },
    { id: 'agate', name: '玛瑙石' }
  ];

  const DEFAULT_WEIGHTS = {
    blueDefault: 2.0,
    blackDefault: 1.0,
    trapDefault: 2.5,
    missBoost: 3.5,
    recentDecay: 0.15,
    hesitationMs: 8000,
    hesitationBoost: 1.2
  };

  function prizeIdList(prizes) {
    const list = Array.isArray(prizes) && prizes.length ? prizes : DEFAULT_PRIZES;
    return list.map(function (p) { return typeof p === 'string' ? p : p.id; }).filter(Boolean);
  }

  function uniqueInOrder(arr) {
    const seen = new Set();
    const out = [];
    for (let i = 0; i < (arr || []).length; i++) {
      const v = arr[i];
      if (!seen.has(v)) {
        seen.add(v);
        out.push(v);
      }
    }
    return out;
  }

  function shuffle(arr, rng) {
    const rand = typeof rng === 'function' ? rng : Math.random;
    const out = (arr || []).slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  /** OWK 全池加权比例抽样（严禁先排序再截断前 K） */
  function weightedPick(arr, weightOf, rng) {
    if (!arr || !arr.length) return null;
    const rand = typeof rng === 'function' ? rng : Math.random;
    const ws = new Array(arr.length);
    let total = 0;
    for (let i = 0; i < arr.length; i++) {
      const w = Math.max(0, Number(weightOf(arr[i])) || 0);
      ws[i] = w;
      total += w;
    }
    if (!(total > 0)) return arr[Math.floor(rand() * arr.length)];
    let r = rand() * total;
    for (let i = 0; i < arr.length; i++) {
      r -= ws[i];
      if (r <= 0) return arr[i];
    }
    return arr[arr.length - 1];
  }

  function parseWonTime(wonAt) {
    if (!wonAt) return Infinity;
    const t = Date.parse(wonAt);
    return Number.isFinite(t) ? t : Infinity;
  }

  function pickEarlierWon(a, b) {
    if (!a) return b;
    if (!b) return a;
    const ta = parseWonTime(a.wonAt);
    const tb = parseWonTime(b.wonAt);
    if (ta !== tb) return ta < tb ? a : b;
    const sa = String(a.wonAt || '');
    const sb = String(b.wonAt || '');
    if (sa && sb) return sa <= sb ? a : b;
    return a.wonAt ? a : b;
  }

  function mergeWonPrizes(listA, listB, validIds) {
    const validSet = validIds && validIds.length ? new Set(validIds) : null;
    const byId = new Map();
    const all = (Array.isArray(listA) ? listA : []).concat(Array.isArray(listB) ? listB : []);
    for (let i = 0; i < all.length; i++) {
      const entry = all[i];
      if (!entry) continue;
      const obj = typeof entry === 'string'
        ? { id: entry, milestone: 0, wonAt: '' }
        : {
            id: String(entry.id || ''),
            milestone: Number(entry.milestone) || 0,
            wonAt: entry.wonAt ? String(entry.wonAt) : ''
          };
      if (!obj.id) continue;
      if (validSet && !validSet.has(obj.id)) continue;
      if (!byId.has(obj.id)) {
        byId.set(obj.id, obj);
      } else {
        const earlier = pickEarlierWon(byId.get(obj.id), obj);
        byId.set(obj.id, {
          id: earlier.id,
          milestone: earlier.milestone || obj.milestone || 0,
          wonAt: earlier.wonAt || obj.wonAt || ''
        });
      }
    }
    return Array.from(byId.values());
  }

  function deriveRemainingPrizes(prizes, wonPrizes) {
    const wonIds = new Set((wonPrizes || []).map(function (w) { return w && w.id; }).filter(Boolean));
    return prizeIdList(prizes).filter(function (id) { return !wonIds.has(id); });
  }

  function normalizeWordStats(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    const keys = Object.keys(raw);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = raw[k];
      if (!k || !v || typeof v !== 'object') continue;
      out[k] = {
        ok: Math.max(0, Number(v.ok) || 0),
        err: Math.max(0, Number(v.err) || 0),
        lastMs: Math.max(0, Number(v.lastMs) || 0),
        lastAt: Math.max(0, Number(v.lastAt) || 0)
      };
    }
    return out;
  }

  function mergeWordStats(aStats, bStats) {
    const a = normalizeWordStats(aStats);
    const b = normalizeWordStats(bStats);
    const keys = uniqueInOrder(Object.keys(a).concat(Object.keys(b)));
    const out = {};
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const ea = a[k];
      const eb = b[k];
      if (ea && !eb) { out[k] = ea; continue; }
      if (!ea && eb) { out[k] = eb; continue; }
      const newer = eb.lastAt >= ea.lastAt ? eb : ea;
      out[k] = {
        ok: Math.max(ea.ok, eb.ok),
        err: Math.max(ea.err, eb.err),
        lastMs: newer.lastMs,
        lastAt: Math.max(ea.lastAt, eb.lastAt)
      };
    }
    return out;
  }

  function defaultState(prizes) {
    return {
      currentDay: 1,
      qIndex: 0,
      solvedIds: [],
      completedDays: [],
      remainingPrizes: prizeIdList(prizes),
      wonPrizes: [],
      stars: 0,
      updatedAt: 0,
      wordStats: {},
      missWords: [],
      recentWords: [],
      adventureRounds: 0
    };
  }

  function normalizeState(raw, prizes) {
    const base = defaultState(prizes);
    if (!raw || typeof raw !== 'object') return base;

    const pIds = prizeIdList(prizes);
    const solvedIds = uniqueInOrder(
      (Array.isArray(raw.solvedIds) ? raw.solvedIds : []).map(String).filter(Boolean)
    );
    const completedDays = uniqueInOrder(
      (Array.isArray(raw.completedDays) ? raw.completedDays : [])
        .map(Number)
        .filter(function (d) { return Number.isInteger(d) && d >= 1 && d <= 10; })
    ).sort(function (a, b) { return a - b; });

    const wonPrizes = mergeWonPrizes(raw.wonPrizes, [], pIds);
    // 强制由 PRIZES - wonPrizes 推导，绝不信任单一旧端缓存的 remainingPrizes
    const remainingPrizes = deriveRemainingPrizes(pIds, wonPrizes);

    const dayNum = Number(raw.currentDay);
    const currentDay = Number.isInteger(dayNum) && dayNum >= 1 && dayNum <= 10 ? dayNum : 1;
    const qNum = Number(raw.qIndex);
    const qIndex = Number.isInteger(qNum) && qNum >= 0 ? qNum : 0;
    const stars = Math.max(Number(raw.stars) || 0, solvedIds.length * 2);
    const updatedAt = Math.max(0, Number(raw.updatedAt) || 0);

    const wordStats = normalizeWordStats(raw.wordStats);
    const missWords = uniqueInOrder(
      (Array.isArray(raw.missWords) ? raw.missWords : []).map(String).filter(Boolean)
    );
    const recentRaw = uniqueInOrder(
      (Array.isArray(raw.recentWords) ? raw.recentWords : []).map(String).filter(Boolean)
    );
    const recentWords = recentRaw.slice(-RECENT_WINDOW);
    const adventureRounds = Math.max(0, Number(raw.adventureRounds) || 0);

    return {
      currentDay: currentDay,
      qIndex: qIndex,
      solvedIds: solvedIds,
      completedDays: completedDays,
      remainingPrizes: remainingPrizes,
      wonPrizes: wonPrizes,
      stars: stars,
      updatedAt: updatedAt,
      wordStats: wordStats,
      missWords: missWords,
      recentWords: recentWords,
      adventureRounds: adventureRounds
    };
  }

  function mergeStates(localState, remoteState, prizes) {
    const pIds = prizeIdList(prizes);
    const a = normalizeState(localState, pIds);
    const b = normalizeState(remoteState, pIds);
    if (!localState) return b;
    if (!remoteState) return a;

    const newer = b.updatedAt > a.updatedAt ? b : a;
    const older = newer === b ? a : b;
    const solvedIds = uniqueInOrder(a.solvedIds.concat(b.solvedIds));
    const completedDays = uniqueInOrder(a.completedDays.concat(b.completedDays)).sort(function (x, y) { return x - y; });
    const wonPrizes = mergeWonPrizes(a.wonPrizes, b.wonPrizes, pIds);
    const remainingPrizes = deriveRemainingPrizes(pIds, wonPrizes);
    const stars = Math.max(a.stars, b.stars, solvedIds.length * 2);
    const wordStats = mergeWordStats(a.wordStats, b.wordStats);
    // 保守取并集，避免薄弱词在跨设备合并时丢失
    const missWords = uniqueInOrder(a.missWords.concat(b.missWords));
    const recentWords = (newer.recentWords && newer.recentWords.length ? newer.recentWords : older.recentWords).slice(-RECENT_WINDOW);
    const adventureRounds = Math.max(a.adventureRounds, b.adventureRounds);

    return {
      currentDay: newer.currentDay,
      qIndex: newer.qIndex,
      solvedIds: solvedIds,
      completedDays: completedDays,
      remainingPrizes: remainingPrizes,
      wonPrizes: wonPrizes,
      stars: stars,
      updatedAt: Math.max(a.updatedAt, b.updatedAt),
      wordStats: wordStats,
      missWords: missWords,
      recentWords: recentWords,
      adventureRounds: adventureRounds
    };
  }

  function generateFamCode(rng) {
    const rand = typeof rng === 'function' ? rng : Math.random;
    let out = '';
    for (let i = 0; i < 6; i++) {
      out += CODE_ALPHABET.charAt(Math.floor(rand() * CODE_ALPHABET.length));
    }
    return out;
  }

  function normalizeFamCode(code) {
    const clean = String(code == null ? '' : code).trim().replace(/\s+/g, '').toUpperCase();
    return FAM_CODE_RE.test(clean) ? clean : '';
  }

  function modeLabel(mode) {
    if (mode === 'trap') return '🔬 微笔画找茬';
    if (mode === 'phonetic') return '⚔️ 偏旁拼字';
    if (mode === 'morph') return '🎭 象形猜字';
    return '🔍 词语选字';
  }

  function gradeTrap(item, choice) {
    if (!item) return { ok: false, feedback: '题目数据缺失', voice: '' };
    let isOk = false;
    if (choice && typeof choice === 'object') {
      isOk = !!choice.ok;
    } else {
      const hit = (item.choices || []).find(function (c) { return c.g === choice; });
      isOk = !!(hit && hit.ok);
    }
    if (isOk) {
      return {
        ok: true,
        feedback: '太棒啦！快去下一题吧！',
        voice: '答对啦！' + (item.rhyme || '')
      };
    }
    return {
      ok: false,
      feedback: '差一点点，听听提示再试一次！',
      voice: item.voiceHint || '再仔细想想哦！'
    };
  }

  function gradePhonetic(item, radical, pos) {
    if (!item) return { status: 'wrong_radical', ok: false, feedback: '题目数据缺失', voice: '' };
    if (radical === item.radical && pos === item.pos) {
      return {
        status: 'correct',
        ok: true,
        feedback: '拼字大成功！原来它是「' + item.structLabel + '」结构！',
        voice: '合体成功！' + (item.rhyme || '')
      };
    }
    if (radical === item.radical && pos !== item.pos) {
      const msg = '偏旁选对啦，但位置不对哦，换个方向摆摆看！';
      return {
        status: 'wrong_pos',
        ok: false,
        feedback: msg,
        voice: msg
      };
    }
    const tip = (item.wrongTips && item.wrongTips[radical]) || '再听一遍提示试试看！';
    return {
      status: 'wrong_radical',
      ok: false,
      feedback: '偏旁不太对哦，再想想！',
      voice: tip
    };
  }

  function gradeMorph(item, layout, slots) {
    const s0 = slots && slots[0];
    const s1 = slots && slots[1];
    if (!item || !s0 || !s1) {
      return { status: 'invalid', ok: false, feedback: '先拖入两个部件再看看！', voice: '' };
    }
    const key = layout + ':' + s0 + '+' + s1;
    const formed = (item.comboMap && item.comboMap[key]) || null;

    if (layout === item.requiredLayout && s0 === item.answer[0] && s1 === item.answer[1]) {
      return {
        status: 'correct',
        ok: true,
        formed: item.char,
        feedback: '小侦探拼字大成功！原来它是「' + item.structLabel + '」结构！',
        voice: '拼对啦！' + (item.rhyme || '')
      };
    }
    if (formed && formed !== item.char) {
      return {
        status: 'wrong_char',
        ok: false,
        formed: formed,
        feedback: '哎呀，' + s0 + ' + ' + s1 + ' 拼成了「' + formed + '」，再换一块试试！',
        voice: '哎呀，拼成了' + formed + '！再想想我们要拼的字哦！'
      };
    }
    if (s0 === item.answer[0] && s1 === item.answer[1] && layout !== item.requiredLayout) {
      return {
        status: 'wrong_layout',
        ok: false,
        formed: null,
        feedback: '部件选对啦，试试切换另一种「左右 / 上下」方向摆摆看！',
        voice: '部件选对啦，试试切换另一种方向摆摆看！'
      };
    }
    if (layout === item.requiredLayout && s1 === item.answer[0] && s0 === item.answer[1]) {
      return {
        status: 'swapped',
        ok: false,
        formed: null,
        feedback: '部件对啦，顺序反了哦，换一下位置！',
        voice: '部件对啦，顺序反了哦，换一下位置！'
      };
    }
    return {
      status: 'invalid',
      ok: false,
      formed: null,
      feedback: s0 + ' 和 ' + s1 + ' 这样搭拼不出来哦，点一下重新选！',
      voice: '这两个这样搭拼不出来哦，换个组合或方向试试！'
    };
  }

  function gradeCloze(item, chosenChar) {
    if (!item) return { ok: false, feedback: '题目数据缺失', voice: '' };
    const isOk = chosenChar === item.char;
    if (isOk) {
      return {
        ok: true,
        feedback: '答对啦！「' + item.word + '」记牢咯！',
        voice: '答对啦！' + item.word + '！'
      };
    }
    return {
      ok: false,
      feedback: '再仔细想想哦，听听读音再选一次！',
      voice: item.voiceHint || ('再想想' + item.word + '怎么写哦！')
    };
  }

  function indexOverrides(feedback) {
    const map = new Map();
    const list = (feedback && Array.isArray(feedback.wordOverrides)) ? feedback.wordOverrides : [];
    for (let i = 0; i < list.length; i++) {
      const ov = list[i];
      if (ov && ov.word) map.set(ov.word, ov);
    }
    return map;
  }

  /**
   * 唯一权重入口函数：
   *   muted -> 0
   *   基础权重：wordOverride.weight 或 (micro-trap: 2.5 / isBlue: 2.0 / 黑字: 1.0)
   *   + radicalConfusionRules 规则温和加权
   *   + missWords 加权（+3.5）
   *   + 迟疑耗时 > hesitationMs 加权（+1.2）
   *   × recentWords 衰减（×0.15，抑制近 3 轮连撞）
   */
  function computeWordWeight(entry, state, feedback, overrideMap) {
    if (!entry || !entry.word) return 0;
    const fb = feedback || {};
    const cfgW = Object.assign({}, DEFAULT_WEIGHTS, fb.weights || {});
    const ovMap = overrideMap || indexOverrides(fb);
    const ov = ovMap.get(entry.word);
    if (ov && ov.muted) return 0;

    const tags = Array.isArray(entry.tags) ? entry.tags : [];
    let w;
    if (ov && typeof ov.weight === 'number') {
      w = Math.max(0, ov.weight);
    } else if (tags.indexOf('micro-trap') >= 0) {
      w = cfgW.trapDefault;
    } else if (entry.isBlue) {
      w = cfgW.blueDefault;
    } else {
      w = cfgW.blackDefault;
    }

    // 偏旁易混规则加权（如 扌 vs ⻊）
    const rules = Array.isArray(fb.radicalConfusionRules) ? fb.radicalConfusionRules : [];
    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i];
      if (!rule || !Array.isArray(rule.tags)) continue;
      const hit = rule.tags.some(function (t) { return tags.indexOf(t) >= 0; });
      if (hit) w += Number(rule.boost) || 0;
    }

    if (state) {
      if (Array.isArray(state.missWords) && state.missWords.indexOf(entry.word) >= 0) {
        w += cfgW.missBoost;
      }
      const stat = state.wordStats && state.wordStats[entry.word];
      if (stat && stat.lastMs > cfgW.hesitationMs) {
        w += cfgW.hesitationBoost;
      }
      if (Array.isArray(state.recentWords) && state.recentWords.indexOf(entry.word) >= 0) {
        w *= cfgW.recentDecay;
      }
    }

    return Math.max(0, Number(w.toFixed(4)));
  }

  /** 将词条转化为严格闭卷零剧透的 cloze 选字题卡 */
  function buildClozeItem(entry, rng) {
    const idx = Number.isInteger(entry.targetIndex) ? entry.targetIndex : 0;
    const before = entry.word.slice(0, idx);
    const after = entry.word.slice(idx + 1);
    const dists = Array.isArray(entry.distractors) ? entry.distractors.slice(0, 3) : [];
    const choiceObjs = shuffle([
      { g: entry.targetChar, ok: true }
    ].concat(dists.map(function (d) { return { g: d, ok: false }; })), rng);

    return {
      id: 'c_' + entry.id,
      wordId: entry.id,
      mode: 'cloze',
      char: entry.targetChar,
      word: entry.word,
      lesson: entry.lesson,
      lessons: entry.lessons || [entry.lesson],
      isBlue: !!entry.isBlue,
      before: before,
      after: after,
      pinyin: entry.targetPinyin,
      voicePrompt: '请听题：' + entry.word + '！选出空位里正确的字！',
      voiceHint: '再仔细读一读词语，看看哪一个才是' + entry.word + '！',
      choices: choiceObjs,
      tags: entry.tags || []
    };
  }

  function createEngine(env) {
    const cfg = env || {};
    const items = Array.isArray(cfg.items) ? cfg.items : [];
    const itemMap = new Map(items.map(function (x) { return [x.id, x]; }));
    const daysPlan = Array.isArray(cfg.daysPlan) ? cfg.daysPlan : [];
    const drawMilestones = Array.isArray(cfg.drawMilestones) ? cfg.drawMilestones : DEFAULT_MILESTONES;
    const prizes = Array.isArray(cfg.prizes) && cfg.prizes.length ? cfg.prizes : DEFAULT_PRIZES;
    const lexicon = Array.isArray(cfg.lexicon) ? cfg.lexicon : [];
    const feedback = cfg.feedback || {};

    function fullPool() {
      const seen = new Set();
      const out = [];
      const extra = Array.isArray(feedback.extraWords) ? feedback.extraWords : [];
      const all = lexicon.concat(extra);
      for (let i = 0; i < all.length; i++) {
        const e = all[i];
        if (!e || !e.word || seen.has(e.word)) continue;
        seen.add(e.word);
        out.push(e);
      }
      return out;
    }

    function getDayIds(day) {
      const idx = Math.max(0, Math.min(daysPlan.length - 1, (Number(day) || 1) - 1));
      return daysPlan[idx] || [];
    }

    function getItem(day, qIndex) {
      const ids = getDayIds(day);
      if (!ids.length) return null;
      const idx = Math.abs(Number(qIndex) || 0) % ids.length;
      return itemMap.get(ids[idx]) || null;
    }

    function getUnlockedDraws(state) {
      const done = (state && Array.isArray(state.completedDays)) ? state.completedDays.length : 0;
      return drawMilestones.filter(function (m) { return done >= m; }).length;
    }

    function getPendingDraws(state) {
      const wonCount = (state && Array.isArray(state.wonPrizes)) ? state.wonPrizes.length : 0;
      return Math.max(0, getUnlockedDraws(state) - wonCount);
    }

    function getDaysToNextDraw(state) {
      const done = (state && Array.isArray(state.completedDays)) ? state.completedDays.length : 0;
      const nextM = drawMilestones.find(function (m) { return m > done; });
      return nextM !== undefined ? nextM - done : 0;
    }

    function markItemSolved(rawState, itemId, nowMs) {
      const st = normalizeState(rawState, prizes);
      const ts = typeof nowMs === 'number' ? nowMs : Date.now();
      let justCompletedDay = false;
      let justUnlockedDraw = false;

      if (itemId && !st.solvedIds.includes(itemId)) {
        st.solvedIds.push(itemId);
        st.stars = Math.max(st.stars + 2, st.solvedIds.length * 2);
        st.updatedAt = Math.max(st.updatedAt, ts);
      }

      const dayIds = getDayIds(st.currentDay);
      if (dayIds.length && dayIds.every(function (id) { return st.solvedIds.includes(id); }) && !st.completedDays.includes(st.currentDay)) {
        st.completedDays.push(st.currentDay);
        st.completedDays.sort(function (a, b) { return a - b; });
        st.updatedAt = Math.max(st.updatedAt, ts);
        justCompletedDay = true;
        if (getPendingDraws(st) > 0 && st.remainingPrizes.length > 0) {
          justUnlockedDraw = true;
        }
      }

      return {
        state: st,
        justCompletedDay: justCompletedDay,
        justUnlockedDraw: justUnlockedDraw
      };
    }

    function applyDrawWin(rawState, winnerId, nowIso) {
      const st = normalizeState(rawState, prizes);
      const validIds = prizeIdList(prizes);
      if (!winnerId || !validIds.includes(winnerId)) return st;
      if (st.wonPrizes.some(function (w) { return w.id === winnerId; })) return st;
      if (getPendingDraws(st) <= 0 || !st.remainingPrizes.includes(winnerId)) return st;

      const iso = nowIso || new Date().toISOString();
      const milestone = drawMilestones[st.wonPrizes.length] || st.completedDays.length;
      st.wonPrizes.push({ id: winnerId, milestone: milestone, wonAt: iso });
      st.remainingPrizes = deriveRemainingPrizes(validIds, st.wonPrizes);
      const parsed = Date.parse(iso);
      st.updatedAt = Math.max(st.updatedAt, Number.isFinite(parsed) ? parsed : Date.now());
      return st;
    }

    function recordWordFeedback(rawState, word, ok, ms, nowMs) {
      const st = normalizeState(rawState, prizes);
      if (!word) return st;
      const ts = typeof nowMs === 'number' ? nowMs : Date.now();
      const prev = st.wordStats[word] || { ok: 0, err: 0, lastMs: 0, lastAt: 0 };
      st.wordStats[word] = {
        ok: prev.ok + (ok ? 1 : 0),
        err: prev.err + (ok ? 0 : 1),
        lastMs: Math.max(0, Number(ms) || 0),
        lastAt: ts
      };
      if (ok) {
        st.missWords = st.missWords.filter(function (w) { return w !== word; });
        const dedupRecent = st.recentWords.filter(function (w) { return w !== word; });
        dedupRecent.push(word);
        st.recentWords = dedupRecent.slice(-RECENT_WINDOW);
      } else {
        if (!st.missWords.includes(word)) st.missWords.push(word);
      }
      st.updatedAt = Math.max(st.updatedAt, ts);
      return st;
    }

    function materializeCard(entry, rng) {
      const rand = typeof rng === 'function' ? rng : Math.random;
      if (Array.isArray(entry.curatedItemIds) && entry.curatedItemIds.length) {
        const candidates = entry.curatedItemIds
          .map(function (id) { return itemMap.get(id); })
          .filter(Boolean);
        if (candidates.length) {
          const picked = candidates[Math.floor(rand() * candidates.length)];
          return Object.assign({}, picked, {
            wordId: entry.id,
            lesson: entry.lesson,
            lessons: entry.lessons || [entry.lesson],
            isBlue: !!entry.isBlue
          });
        }
      }
      return buildClozeItem(entry, rand);
    }

    /**
     * 抽取一轮全库闯关（默认 8 题）：
     *   - 过滤 muted
     *   - pinned 先洗牌再最多取 Math.min(2, Math.floor(count / 4)) 个（防洗掉，也不垄断全轮）
     *   - 剩余名额用 weightedPick 全池加权抽样，严格轮内无重词、无重目标汉字
     *   - 最后将选出题卡打散呈现
     */
    function pickAdventureRound(rawState, count, rng) {
      const st = normalizeState(rawState, prizes);
      const targetCount = Math.max(1, Number(count) || 8);
      const rand = typeof rng === 'function' ? rng : Math.random;
      const ovMap = indexOverrides(feedback);

      const pool = fullPool().filter(function (e) {
        const ov = ovMap.get(e.word);
        return !(ov && ov.muted);
      });
      if (!pool.length) return [];

      const picked = [];
      const usedWords = new Set();
      const usedChars = new Set();

      // 1) pinned 先洗牌再插入（最多 2 个），且避开 recentWords 连续霸屏
      const pinnedMax = Math.min(2, Math.floor(targetCount / 4));
      const pinnedAll = shuffle(pool.filter(function (e) {
        const ov = ovMap.get(e.word);
        return ov && ov.pinned;
      }), rand);
      const pinnedFresh = pinnedAll.filter(function (e) { return !st.recentWords.includes(e.word); });
      // 尊重 recentWords 冷却窗口，避免少数 pinned 词每轮霸占固定名额导致相邻轮重合
      for (let i = 0; i < pinnedFresh.length && picked.length < pinnedMax; i++) {
        const e = pinnedFresh[i];
        if (usedWords.has(e.word) || usedChars.has(e.targetChar)) continue;
        picked.push(e);
        usedWords.add(e.word);
        usedChars.add(e.targetChar);
      }

      // 2) 剩余名额全部走 weightedPick 全池抽样
      let guard = 0;
      while (picked.length < targetCount && guard < pool.length * 4) {
        guard++;
        const avail = pool.filter(function (e) {
          return !usedWords.has(e.word) && !usedChars.has(e.targetChar);
        });
        if (!avail.length) break;
        const chosen = weightedPick(avail, function (e) {
          return computeWordWeight(e, st, feedback, ovMap);
        }, rand);
        if (!chosen) break;
        picked.push(chosen);
        usedWords.add(chosen.word);
        usedChars.add(chosen.targetChar);
      }

      // 3) 整轮打散（pinned 已入选，不会被洗出）并物化题卡
      const ordered = shuffle(picked, rand);
      return ordered.map(function (e) { return materializeCard(e, rand); });
    }

    function loadState() {
      const raw = typeof cfg.readState === 'function' ? cfg.readState() : null;
      return normalizeState(raw, prizes);
    }

    function saveState(st) {
      const norm = normalizeState(st, prizes);
      if (typeof cfg.writeState === 'function') cfg.writeState(norm);
      return norm;
    }

    return {
      getDayIds: getDayIds,
      getItem: getItem,
      modeLabel: modeLabel,
      getUnlockedDraws: getUnlockedDraws,
      getPendingDraws: getPendingDraws,
      getDaysToNextDraw: getDaysToNextDraw,
      markItemSolved: markItemSolved,
      applyDrawWin: applyDrawWin,
      recordWordFeedback: recordWordFeedback,
      pickAdventureRound: pickAdventureRound,
      fullPoolSize: function () { return fullPool().length; },
      defaultState: function () { return defaultState(prizes); },
      normalizeState: function (raw) { return normalizeState(raw, prizes); },
      mergeStates: function (a, b) { return mergeStates(a, b, prizes); },
      loadState: loadState,
      saveState: saveState
    };
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    FAM_CODE_KEY: FAM_CODE_KEY,
    CODE_ALPHABET: CODE_ALPHABET,
    weightedPick: weightedPick,
    computeWordWeight: computeWordWeight,
    buildClozeItem: buildClozeItem,
    defaultState: defaultState,
    normalizeState: normalizeState,
    mergeStates: mergeStates,
    generateFamCode: generateFamCode,
    normalizeFamCode: normalizeFamCode,
    modeLabel: modeLabel,
    gradeTrap: gradeTrap,
    gradePhonetic: gradePhonetic,
    gradeMorph: gradeMorph,
    gradeCloze: gradeCloze,
    pickAdventureRound: function (env, state, count, rng) {
      return createEngine(env).pickAdventureRound(state, count, rng);
    },
    createEngine: createEngine
  };
});
