/**
 * shared/engine.js — 汉字骑士（Hanzi Knight）单一共享引擎
 *
 * 架构约束（复刻 OWK）：
 *   - 本文件不允许 require / import 任何模块，也不直接读写 localStorage 或 SQLite。
 *   - 通过 UMD 导出：Node 使用 require('./shared/engine.js')，浏览器由 build-pages.js 内联得到 window.HK。
 *   - 所有判题、10 天打卡里程碑、抽奖资格与家庭码并集合并均以此文件为唯一真相源。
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

  const DEFAULT_MILESTONES = [2, 5, 9];
  const DEFAULT_PRIZES = [
    { id: 'pen', name: '签字笔' },
    { id: 'ruler', name: '尺子' },
    { id: 'agate', name: '玛瑙石' }
  ];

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

  function defaultState(prizes) {
    return {
      currentDay: 1,
      qIndex: 0,
      solvedIds: [],
      completedDays: [],
      remainingPrizes: prizeIdList(prizes),
      wonPrizes: [],
      stars: 0,
      updatedAt: 0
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

    return {
      currentDay: currentDay,
      qIndex: qIndex,
      solvedIds: solvedIds,
      completedDays: completedDays,
      remainingPrizes: remainingPrizes,
      wonPrizes: wonPrizes,
      stars: stars,
      updatedAt: updatedAt
    };
  }

  function mergeStates(localState, remoteState, prizes) {
    const pIds = prizeIdList(prizes);
    const a = normalizeState(localState, pIds);
    const b = normalizeState(remoteState, pIds);
    if (!localState) return b;
    if (!remoteState) return a;

    const newer = b.updatedAt > a.updatedAt ? b : a;
    const solvedIds = uniqueInOrder(a.solvedIds.concat(b.solvedIds));
    const completedDays = uniqueInOrder(a.completedDays.concat(b.completedDays)).sort(function (x, y) { return x - y; });
    const wonPrizes = mergeWonPrizes(a.wonPrizes, b.wonPrizes, pIds);
    const remainingPrizes = deriveRemainingPrizes(pIds, wonPrizes);
    const stars = Math.max(a.stars, b.stars, solvedIds.length * 2);

    return {
      currentDay: newer.currentDay,
      qIndex: newer.qIndex,
      solvedIds: solvedIds,
      completedDays: completedDays,
      remainingPrizes: remainingPrizes,
      wonPrizes: wonPrizes,
      stars: stars,
      updatedAt: Math.max(a.updatedAt, b.updatedAt)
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
    return '🎭 象形猜字';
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

  function createEngine(env) {
    const cfg = env || {};
    const items = Array.isArray(cfg.items) ? cfg.items : [];
    const itemMap = new Map(items.map(function (x) { return [x.id, x]; }));
    const daysPlan = Array.isArray(cfg.daysPlan) ? cfg.daysPlan : [];
    const drawMilestones = Array.isArray(cfg.drawMilestones) ? cfg.drawMilestones : DEFAULT_MILESTONES;
    const prizes = Array.isArray(cfg.prizes) && cfg.prizes.length ? cfg.prizes : DEFAULT_PRIZES;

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
    defaultState: defaultState,
    normalizeState: normalizeState,
    mergeStates: mergeStates,
    generateFamCode: generateFamCode,
    normalizeFamCode: normalizeFamCode,
    modeLabel: modeLabel,
    gradeTrap: gradeTrap,
    gradePhonetic: gradePhonetic,
    gradeMorph: gradeMorph,
    createEngine: createEngine
  };
});
