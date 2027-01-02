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
  const AUTH_SESSION_KEY = 'hk_auth_session_v1';
  const USER_OVERRIDES_KEY = 'hk_user_overrides_v1';
  // 仅保存校验摘要，源码中不出现明文密码
  const ACCOUNT_PROFILES = {
    Alan: {
      account: 'Alan',
      hash: '0ec7f7fdc7f1ecdb57d9ec8a920b72d4bc9df8220145281e4bfa36d070e780bf',
      token: '068256c93d0c401ff6af69d606f8b1d5',
      syncCode: 'ALAN',
      storageSuffix: '',
      dictationOnly: false,
      useBaseFeedback: true
    },
    xuxu: {
      account: 'xuxu',
      hash: '2bfdbe6d69e5c30cfde0b56cbe12f7fb05dea8fee3d341231c4b8676b7182197',
      token: '715f016979c612a056e112bd22daf426',
      syncCode: 'XUXU',
      storageSuffix: '_xuxu',
      dictationOnly: true,
      useBaseFeedback: false
    }
  };

  function getAccountProfile(accountOrSession) {
    const acc = typeof accountOrSession === 'string'
      ? String(accountOrSession).trim()
      : (accountOrSession && accountOrSession.account ? String(accountOrSession.account).trim() : '');
    const prof = (acc && Object.prototype.hasOwnProperty.call(ACCOUNT_PROFILES, acc))
      ? ACCOUNT_PROFILES[acc]
      : ACCOUNT_PROFILES.Alan;
    return {
      account: prof.account,
      syncCode: prof.syncCode,
      storageSuffix: prof.storageSuffix,
      dictationOnly: !!prof.dictationOnly,
      useBaseFeedback: !!prof.useBaseFeedback
    };
  }

  /** 纯 JS SHA-256（file:// / HTTP / Node 下行为一致，不依赖 crypto.subtle） */
  function sha256Hex(str) {
    const K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];
    const bytes = [];
    const s = unescape(encodeURIComponent(String(str)));
    for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i));
    const bitLen = bytes.length * 8;
    bytes.push(0x80);
    while ((bytes.length % 64) !== 56) bytes.push(0);
    const hi = Math.floor(bitLen / 0x100000000);
    const lo = bitLen >>> 0;
    bytes.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255,
      (lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);
    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const rotr = function (x, n) { return (x >>> n) | (x << (32 - n)); };
    const w = new Array(64);
    for (let off = 0; off < bytes.length; off += 64) {
      for (let i = 0; i < 16; i++) {
        w[i] = ((bytes[off + i * 4] << 24) | (bytes[off + i * 4 + 1] << 16) | (bytes[off + i * 4 + 2] << 8) | bytes[off + i * 4 + 3]) | 0;
      }
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K[i] + w[i]) | 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
      h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
    }
    return [h0, h1, h2, h3, h4, h5, h6, h7].map(function (x) {
      return ('00000000' + (x >>> 0).toString(16)).slice(-8);
    }).join('');
  }

  function verifyLogin(account, password) {
    const acc = String(account == null ? '' : account).trim();
    const pwd = String(password == null ? '' : password);
    const prof = (acc && Object.prototype.hasOwnProperty.call(ACCOUNT_PROFILES, acc))
      ? ACCOUNT_PROFILES[acc]
      : null;
    if (!prof) return { ok: false, error: '账号或密码不正确' };
    if (sha256Hex('hk:v1:' + acc + ':' + pwd) !== prof.hash) {
      return { ok: false, error: '账号或密码不正确' };
    }
    return { ok: true, account: prof.account, token: prof.token, profile: getAccountProfile(prof.account) };
  }

  function isSessionValid(session) {
    if (!session || !session.account || !session.token) return false;
    const acc = String(session.account).trim();
    const prof = Object.prototype.hasOwnProperty.call(ACCOUNT_PROFILES, acc) ? ACCOUNT_PROFILES[acc] : null;
    return !!(prof && session.token === prof.token);
  }

  function normalizeUserOverrides(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const wordOverrides = [];
    const seenW = new Map();
    (Array.isArray(r.wordOverrides) ? r.wordOverrides : []).forEach(function (o) {
      if (!o || !o.word) return;
      const w = String(o.word);
      const copy = Object.assign({}, o, { word: w, updatedAt: Math.max(0, Number(o.updatedAt) || 0) });
      if (o.weight === null) copy.weight = null;
      else if (typeof o.weight === 'number' && Number.isFinite(o.weight)) copy.weight = o.weight;
      else delete copy.weight;
      const prev = seenW.get(w);
      if (!prev || copy.updatedAt >= prev.updatedAt) seenW.set(w, copy);
    });
    seenW.forEach(function (v) { wordOverrides.push(v); });

    const seenE = new Map();
    (Array.isArray(r.extraWords) ? r.extraWords : []).forEach(function (e) {
      if (!e || !e.word) return;
      const w = String(e.word);
      const copy = Object.assign({}, e, { word: w, updatedAt: Math.max(0, Number(e.updatedAt) || 0) });
      const prev = seenE.get(w);
      if (!prev || copy.updatedAt >= prev.updatedAt) seenE.set(w, copy);
    });
    const extraWords = Array.from(seenE.values());
    const maxTs = wordOverrides.concat(extraWords).reduce(function (m, x) { return Math.max(m, x.updatedAt || 0); }, Math.max(0, Number(r.updatedAt) || 0));
    return { updatedAt: maxTs, wordOverrides: wordOverrides, extraWords: extraWords };
  }

  function mergeUserOverrides(localRaw, remoteRaw) {
    const a = normalizeUserOverrides(localRaw);
    const b = normalizeUserOverrides(remoteRaw);
    const byWord = new Map();
    a.wordOverrides.forEach(function (o) { byWord.set(o.word, Object.assign({}, o)); });
    b.wordOverrides.forEach(function (o) {
      const prev = byWord.get(o.word);
      if (!prev) { byWord.set(o.word, Object.assign({}, o)); return; }
      const newer = (o.updatedAt || 0) >= (prev.updatedAt || 0) ? o : prev;
      const older = newer === o ? prev : o;
      const merged = Object.assign({}, older, newer);
      // 保留显式 null（恢复默认）墓碑值，防止旧设备值复活
      if (newer.weight === null) merged.weight = null;
      merged.updatedAt = Math.max(prev.updatedAt || 0, o.updatedAt || 0);
      byWord.set(o.word, merged);
    });
    const extraByWord = new Map();
    a.extraWords.forEach(function (e) { extraByWord.set(e.word, Object.assign({}, e)); });
    b.extraWords.forEach(function (e) {
      const prev = extraByWord.get(e.word);
      if (!prev || (e.updatedAt || 0) >= (prev.updatedAt || 0)) extraByWord.set(e.word, Object.assign({}, e));
    });
    return normalizeUserOverrides({
      updatedAt: Math.max(a.updatedAt || 0, b.updatedAt || 0),
      wordOverrides: Array.from(byWord.values()),
      extraWords: Array.from(extraByWord.values())
    });
  }

  /** 将云端/本地覆写（调权/置顶/屏蔽/补充词）合并到静态 feedback 之上，同词用户修改优先 */
  function mergeFeedbackData(base, userOverrides) {
    const b = base && typeof base === 'object' ? base : {};
    const u = normalizeUserOverrides(userOverrides);
    const byWord = new Map();
    (Array.isArray(b.wordOverrides) ? b.wordOverrides : []).forEach(function (o) {
      if (o && o.word) byWord.set(o.word, Object.assign({}, o));
    });
    u.wordOverrides.forEach(function (o) {
      if (!o || !o.word) return;
      const next = Object.assign({}, byWord.get(o.word) || {}, o);
      if (o.weight === null) delete next.weight;
      byWord.set(o.word, next);
    });
    const extraByWord = new Map();
    (Array.isArray(b.extraWords) ? b.extraWords : []).concat(u.extraWords).forEach(function (e) {
      if (e && e.word) extraByWord.set(e.word, e);
    });
    return Object.assign({}, b, {
      wordOverrides: Array.from(byWord.values()),
      extraWords: Array.from(extraByWord.values())
    });
  }


  const DEFAULT_MILESTONES = [2, 5, 9];
  const DEFAULT_PRIZES = [
    { id: 'pen', name: '签字笔' },
    { id: 'ruler', name: '尺子' },
    { id: 'agate', name: '玛瑙石' }
  ];

  // 期末听写复习闯关：按全部 8 个单元每日一关（今晚首推第四、八单元），每单元错字 ≤ 5 个奖励玛瑙石
  const FINAL_DICTATION_UNITS = [
    { id: 'u1', day: 1, title: '第一单元', lessons: ['1', '2'], label: '第1、2课' },
    { id: 'u2', day: 2, title: '第二单元', lessons: ['4', '5', '6'], label: '第4、5、6课' },
    { id: 'u3', day: 3, title: '第三单元', lessons: ['8', '语文园地三'], label: '第8课+园地三' },
    { id: 'u4', day: 4, title: '第四单元', lessons: ['11', '12', '语文园地四'], label: '第11、12课+园地四', featured: true },
    { id: 'u5', day: 5, title: '第五单元', lessons: ['14', '15'], label: '第14、15课' },
    { id: 'u6', day: 6, title: '第六单元', lessons: ['16', '17', '18'], label: '第16、17、18课' },
    { id: 'u7', day: 7, title: '第七单元', lessons: ['20', '21', '22', '语文园地七'], label: '第20-22课+园地七' },
    { id: 'u8', day: 8, title: '第八单元', lessons: ['23', '24', '25', '语文园地八'], label: '第23-25课+园地八', featured: true }
  ];
  const FINAL_MAX_WRONG = 5;

  function normalizeFinalDictation(raw) {
    const out = { units: {} };
    if (!raw || typeof raw !== 'object' || !raw.units || typeof raw.units !== 'object') return out;
    const keys = Object.keys(raw.units);
    for (let i = 0; i < keys.length; i++) {
      const uid = String(keys[i]);
      const u = raw.units[uid];
      if (!u || typeof u !== 'object') continue;
      const wordResults = {};
      if (u.wordResults && typeof u.wordResults === 'object') {
        const ws = Object.keys(u.wordResults);
        for (let j = 0; j < ws.length; j++) {
          const w = ws[j];
          const r = u.wordResults[w];
          if (!w || !r || typeof r !== 'object') continue;
          const wrongChars = Array.isArray(r.wrongChars) ? r.wrongChars.map(String).filter(Boolean) : [];
          wordResults[w] = {
            passed: !!r.passed,
            wrongChars: wrongChars,
            updatedAt: Math.max(0, Number(r.updatedAt) || 0)
          };
        }
      }
      out.units[uid] = {
        wordResults: wordResults,
        completed: !!u.completed,
        agateWon: !!u.agateWon,
        completedAt: Math.max(0, Number(u.completedAt) || 0)
      };
    }
    return out;
  }

  function mergeFinalDictation(aRaw, bRaw) {
    const a = normalizeFinalDictation(aRaw);
    const b = normalizeFinalDictation(bRaw);
    const out = { units: {} };
    const uids = uniqueInOrder(Object.keys(a.units).concat(Object.keys(b.units)));
    for (let i = 0; i < uids.length; i++) {
      const uid = uids[i];
      const ua = a.units[uid];
      const ub = b.units[uid];
      if (ua && !ub) { out.units[uid] = ua; continue; }
      if (!ua && ub) { out.units[uid] = ub; continue; }
      const mergedResults = {};
      const ws = uniqueInOrder(Object.keys(ua.wordResults).concat(Object.keys(ub.wordResults)));
      for (let j = 0; j < ws.length; j++) {
        const w = ws[j];
        const ra = ua.wordResults[w];
        const rb = ub.wordResults[w];
        if (ra && !rb) { mergedResults[w] = ra; continue; }
        if (!ra && rb) { mergedResults[w] = rb; continue; }
        mergedResults[w] = rb.updatedAt >= ra.updatedAt ? rb : ra;
      }
      out.units[uid] = {
        wordResults: mergedResults,
        completed: !!(ua.completed || ub.completed),
        agateWon: !!(ua.agateWon || ub.agateWon),
        completedAt: Math.max(ua.completedAt || 0, ub.completedAt || 0)
      };
    }
    return out;
  }

  const DEFAULT_WEIGHTS = {
    blueDefault: 2.0,
    blackDefault: 1.0,
    trapDefault: 2.5,
    missBoost: 3.5,
    recentDecay: 0.15,
    hesitationMs: 8000,
    hesitationBoost: 0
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

  function normalizeSprint7(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const tasks = {};
    if (r.tasks && typeof r.tasks === 'object') {
      Object.keys(r.tasks).forEach(function (k) {
        if (r.tasks[k]) tasks[String(k)] = true;
      });
    }
    const agates = {};
    if (r.agates && typeof r.agates === 'object') {
      Object.keys(r.agates).forEach(function (k) {
        const ts = Number(r.agates[k]);
        if (Number.isFinite(ts) && ts > 0) agates[String(k)] = ts;
      });
    }
    return { tasks: tasks, agates: agates };
  }

  function mergeSprint7(aRaw, bRaw) {
    const a = normalizeSprint7(aRaw);
    const b = normalizeSprint7(bRaw);
    const tasks = {};
    Object.keys(a.tasks).concat(Object.keys(b.tasks)).forEach(function (k) {
      if (a.tasks[k] || b.tasks[k]) tasks[k] = true;
    });
    const agates = {};
    Object.keys(a.agates).concat(Object.keys(b.agates)).forEach(function (k) {
      const ta = a.agates[k] || 0;
      const tb = b.agates[k] || 0;
      if (ta && tb) agates[k] = Math.min(ta, tb);
      else if (ta || tb) agates[k] = ta || tb;
    });
    return { tasks: tasks, agates: agates };
  }

  function normalizeMorningDrill(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const mastered = {};
    const errWords = {};
    const streak = {};
    if (r.mastered && typeof r.mastered === 'object') {
      Object.keys(r.mastered).forEach(function (k) { if (r.mastered[k]) mastered[k] = true; });
    }
    if (r.errWords && typeof r.errWords === 'object') {
      Object.keys(r.errWords).forEach(function (k) { if (r.errWords[k]) errWords[k] = true; });
    }
    if (r.streak && typeof r.streak === 'object') {
      Object.keys(r.streak).forEach(function (k) {
        const n = Math.max(0, Number(r.streak[k]) || 0);
        if (n > 0) streak[k] = n;
      });
    }
    return {
      mastered: mastered,
      errWords: errWords,
      streak: streak,
      elapsedSec: Math.max(0, Number(r.elapsedSec) || 0)
    };
  }

  function mergeMorningDrill(aRaw, bRaw) {
    const a = normalizeMorningDrill(aRaw);
    const b = normalizeMorningDrill(bRaw);
    const mastered = Object.assign({}, a.mastered, b.mastered);
    const errWords = Object.assign({}, a.errWords, b.errWords);
    const streak = {};
    Object.keys(a.streak).concat(Object.keys(b.streak)).forEach(function (k) {
      streak[k] = Math.max(a.streak[k] || 0, b.streak[k] || 0);
    });
    return {
      mastered: mastered,
      errWords: errWords,
      streak: streak,
      elapsedSec: Math.max(a.elapsedSec, b.elapsedSec)
    };
  }

  function normalizeOutlineProgress(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const checks = {};
    const dayChecks = {};
    if (r.checks && typeof r.checks === 'object') {
      Object.keys(r.checks).forEach(function (k) { if (r.checks[k]) checks[k] = true; });
    }
    if (r.dayChecks && typeof r.dayChecks === 'object') {
      Object.keys(r.dayChecks).forEach(function (k) { if (r.dayChecks[k]) dayChecks[k] = true; });
    }
    return { checks: checks, dayChecks: dayChecks };
  }

  function mergeOutlineProgress(aRaw, bRaw) {
    const a = normalizeOutlineProgress(aRaw);
    const b = normalizeOutlineProgress(bRaw);
    return {
      checks: Object.assign({}, a.checks, b.checks),
      dayChecks: Object.assign({}, a.dayChecks, b.dayChecks)
    };
  }

  function normalizeExamStats(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    Object.keys(raw).forEach(function (qid) {
      const e = raw[qid];
      if (!qid || !e || typeof e !== 'object') return;
      const wRaw = Number(e.weight);
      const weight = Number.isFinite(wRaw) ? Number(Math.max(1, Math.min(12, wRaw)).toFixed(2)) : 1;
      out[String(qid)] = {
        ok: Math.max(0, Number(e.ok) || 0),
        err: Math.max(0, Number(e.err) || 0),
        streak: Math.max(0, Number(e.streak) || 0),
        weight: weight,
        lastAt: Math.max(0, Number(e.lastAt) || 0)
      };
    });
    return out;
  }

  function mergeExamStats(aRaw, bRaw) {
    const a = normalizeExamStats(aRaw);
    const b = normalizeExamStats(bRaw);
    const out = {};
    const ids = uniqueInOrder(Object.keys(a).concat(Object.keys(b)));
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      const ea = a[id];
      const eb = b[id];
      if (ea && !eb) { out[id] = ea; continue; }
      if (!ea && eb) { out[id] = eb; continue; }
      const err = Math.max(ea.err, eb.err);
      const ok = Math.max(ea.ok, eb.ok);
      const newer = eb.lastAt >= ea.lastAt ? eb : ea;
      const streak = newer.streak;
      const lastAt = Math.max(ea.lastAt, eb.lastAt);
      const rawW = (err > 0 && streak < 2) ? Math.max(ea.weight, eb.weight) : newer.weight;
      out[id] = {
        ok: ok,
        err: err,
        streak: streak,
        weight: Number(Math.max(1, Math.min(12, rawW)).toFixed(2)),
        lastAt: lastAt
      };
    }
    return out;
  }

  function getExamQuestionWeight(q, rawState, doneSet) {
    const id = q && q.id ? String(q.id) : '';
    const stat = id && rawState && rawState.examStats ? rawState.examStats[id] : null;
    if (stat && stat.err > 0 && stat.streak < 2) {
      return Number((Math.max(3, stat.weight || 3) * 4).toFixed(2));
    }
    if (doneSet && id && !doneSet.has(id)) {
      if (q && q.priority === 'high' && q.inputType === 'fill') return 6;
      return (q && q.priority === 'high') ? 4 : 2.5;
    }
    if (q && q.boostDays) return 1.2;
    return 0.3;
  }

  function recordExamAttempt(rawState, qid, ok, kind, nowMs, prizes) {
    const st = normalizeState(rawState, prizes);
    const id = String(qid || '');
    if (!id) {
      return { state: st, stat: null, mastered: false, needsMoreStreak: false, weight: 1 };
    }
    const ts = typeof nowMs === 'number' ? nowMs : Date.now();
    const doneKey = kind === 'grammar' ? 'grammarDone' : 'examDone';
    const prev = st.examStats[id] || { ok: 0, err: 0, streak: 0, weight: 1, lastAt: 0 };
    const next = {
      ok: prev.ok,
      err: prev.err,
      streak: prev.streak,
      weight: prev.weight,
      lastAt: ts
    };
    let mastered = false;
    let needsMoreStreak = false;
    if (!ok) {
      next.err = prev.err + 1;
      next.streak = 0;
      next.weight = Number(Math.min(12, Math.max(2.5, (prev.weight || 1) * 1.8 + 1.2)).toFixed(2));
      st[doneKey] = (st[doneKey] || []).filter(function (x) { return x !== id; });
    } else {
      next.ok = prev.ok + 1;
      next.streak = prev.streak + 1;
      needsMoreStreak = prev.err > 0 && next.streak < 2;
      if (needsMoreStreak) {
        next.weight = Number(Math.max(1.8, (prev.weight || 2.5) * 0.65).toFixed(2));
        st[doneKey] = (st[doneKey] || []).filter(function (x) { return x !== id; });
      } else {
        next.weight = 1;
        mastered = true;
        if ((st[doneKey] || []).indexOf(id) < 0) {
          st[doneKey] = (st[doneKey] || []).concat([id]);
          st.stars = (st.stars || 0) + 2;
        }
      }
    }
    st.examStats[id] = next;
    st.updatedAt = Math.max(st.updatedAt || 0, ts);
    return {
      state: st,
      stat: next,
      mastered: mastered,
      needsMoreStreak: needsMoreStreak,
      weight: next.weight
    };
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
      adventureRounds: 0,
      dailyProgress: {},
      finalDictation: { units: {} },
      sprint7: { tasks: {}, agates: {} },
      examDone: [],
      grammarDone: [],
      examStats: {},
      morningDrill: { mastered: {}, errWords: {}, streak: {}, elapsedSec: 0 },
      outlineProgress: { checks: {}, dayChecks: {} },
      userOverrides: { updatedAt: 0, wordOverrides: [], extraWords: [] }
    };
  }

  function normalizeDailyProgress(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    const days = Object.keys(raw);
    for (let i = 0; i < days.length; i++) {
      const dk = String(days[i]);
      const dObj = raw[dk];
      if (!dObj || typeof dObj !== 'object') continue;
      const normDay = {};
      const words = Object.keys(dObj);
      for (let j = 0; j < words.length; j++) {
        const w = words[j];
        const e = dObj[w];
        if (!w || !e || typeof e !== 'object') continue;
        normDay[w] = {
          hadError: !!e.hadError,
          streak: Math.max(0, Number(e.streak) || 0),
          mastered: !!e.mastered
        };
      }
      out[dk] = normDay;
    }
    return out;
  }

  function mergeDailyProgress(aMap, bMap) {
    const a = normalizeDailyProgress(aMap);
    const b = normalizeDailyProgress(bMap);
    const out = {};
    const dayKeys = uniqueInOrder(Object.keys(a).concat(Object.keys(b)));
    for (let i = 0; i < dayKeys.length; i++) {
      const dk = dayKeys[i];
      const da = a[dk] || {};
      const db = b[dk] || {};
      const mergedDay = {};
      const words = uniqueInOrder(Object.keys(da).concat(Object.keys(db)));
      for (let j = 0; j < words.length; j++) {
        const w = words[j];
        const ea = da[w];
        const eb = db[w];
        if (ea && !eb) { mergedDay[w] = ea; continue; }
        if (!ea && eb) { mergedDay[w] = eb; continue; }
        const hadError = !!(ea.hadError || eb.hadError);
        const mastered = !!(ea.mastered || eb.mastered);
        const streak = mastered
          ? Math.max(ea.streak, eb.streak, hadError ? 2 : 1)
          : Math.max(ea.streak, eb.streak);
        mergedDay[w] = { hadError: hadError, streak: streak, mastered: mastered };
      }
      out[dk] = mergedDay;
    }
    return out;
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
    const dailyProgress = normalizeDailyProgress(raw.dailyProgress);
    const finalDictation = normalizeFinalDictation(raw.finalDictation);
    const sprint7 = normalizeSprint7(raw.sprint7);
    const examDone = uniqueInOrder((Array.isArray(raw.examDone) ? raw.examDone : []).map(String).filter(Boolean));
    const grammarDone = uniqueInOrder((Array.isArray(raw.grammarDone) ? raw.grammarDone : []).map(String).filter(Boolean));
    const examStats = normalizeExamStats(raw.examStats);
    const morningDrill = normalizeMorningDrill(raw.morningDrill);
    const outlineProgress = normalizeOutlineProgress(raw.outlineProgress);
    const userOverrides = normalizeUserOverrides(raw.userOverrides);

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
      adventureRounds: adventureRounds,
      dailyProgress: dailyProgress,
      finalDictation: finalDictation,
      sprint7: sprint7,
      examDone: examDone,
      grammarDone: grammarDone,
      examStats: examStats,
      morningDrill: morningDrill,
      outlineProgress: outlineProgress,
      userOverrides: userOverrides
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
    const dailyProgress = mergeDailyProgress(a.dailyProgress, b.dailyProgress);
    const finalDictation = mergeFinalDictation(a.finalDictation, b.finalDictation);
    const sprint7 = mergeSprint7(a.sprint7, b.sprint7);
    const examStats = mergeExamStats(a.examStats, b.examStats);
    const isErrPending = function (id) {
      const es = examStats[id];
      return !!(es && es.err > 0 && es.streak < 2);
    };
    const examDone = uniqueInOrder(a.examDone.concat(b.examDone)).filter(function (id) { return !isErrPending(id); });
    const grammarDone = uniqueInOrder(a.grammarDone.concat(b.grammarDone)).filter(function (id) { return !isErrPending(id); });
    const morningDrill = mergeMorningDrill(a.morningDrill, b.morningDrill);
    const outlineProgress = mergeOutlineProgress(a.outlineProgress, b.outlineProgress);
    const userOverrides = mergeUserOverrides(a.userOverrides, b.userOverrides);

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
      adventureRounds: adventureRounds,
      dailyProgress: dailyProgress,
      finalDictation: finalDictation,
      sprint7: sprint7,
      examDone: examDone,
      grammarDone: grammarDone,
      examStats: examStats,
      morningDrill: morningDrill,
      outlineProgress: outlineProgress,
      userOverrides: userOverrides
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
      // 犹豫耗时不再计入加权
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
    const drawMilestones = Array.isArray(cfg.drawMilestones) ? cfg.drawMilestones : DEFAULT_MILESTONES;
    const prizes = Array.isArray(cfg.prizes) && cfg.prizes.length ? cfg.prizes : DEFAULT_PRIZES;
    const lexicon = Array.isArray(cfg.lexicon) ? cfg.lexicon : [];
    const feedback = mergeFeedbackData(cfg.feedback || {}, cfg.userOverrides || {});
    const scopeKey = Array.isArray(feedback.activeLessons) && feedback.activeLessons.length > 0
      ? feedback.activeLessons.map(String).join(',')
      : '';
    const daysPlan = (scopeKey && cfg.scopedDays && Array.isArray(cfg.scopedDays[scopeKey]))
      ? cfg.scopedDays[scopeKey]
      : (Array.isArray(cfg.daysPlan) ? cfg.daysPlan : []);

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

    function getActiveLessonSet() {
      if (Array.isArray(feedback.activeLessons) && feedback.activeLessons.length > 0) {
        return new Set(feedback.activeLessons.map(String));
      }
      return null;
    }

    function activePool() {
      const pool = fullPool();
      const activeSet = getActiveLessonSet();
      if (!activeSet) return pool;
      return pool.filter(function (e) {
        const ls = Array.isArray(e.lessons) && e.lessons.length ? e.lessons : [e.lesson];
        return ls.some(function (l) { return activeSet.has(String(l)); });
      });
    }

    function getScopeInfo() {
      const activeSet = getActiveLessonSet();
      return {
        activeLessons: activeSet ? Array.from(activeSet) : null,
        scopeLabel: activeSet && feedback.scopeLabel ? String(feedback.scopeLabel) : '',
        activeCount: activePool().length,
        totalCount: fullPool().length
      };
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

    function computeDailyBuckets() {
      const pool = activePool();
      const total = pool.length;
      const numDays = 10;
      const activeSet = getActiveLessonSet();
      const buckets = [];
      if (activeSet && total <= 50) {
        // 考前集中复习范围（如第1、2、5课共45词）：单日完整覆盖全部范围词，不泄露超范围课次
        for (let d = 0; d < numDays; d++) buckets.push(pool.slice());
        return buckets;
      }
      const base = Math.floor(total / numDays);
      const rem = total % numDays;
      let off = 0;
      for (let d = 0; d < numDays; d++) {
        const size = base + (d < rem ? 1 : 0);
        buckets.push(pool.slice(off, off + size));
        off += size;
      }
      return buckets;
    }

    function getDayPlanWords(day) {
      const d = Math.max(1, Math.min(10, Number(day) || 1));
      const buckets = computeDailyBuckets();
      const newWords = buckets[d - 1] || [];
      const reviewWords = d > 1 ? (buckets[d - 2] || []) : [];
      const seen = new Set();
      const allWords = [];
      newWords.concat(reviewWords).forEach(function (e) {
        if (e && e.word && !seen.has(e.word)) {
          seen.add(e.word);
          allWords.push(e);
        }
      });
      return { day: d, newWords: newWords, reviewWords: reviewWords, allWords: allWords };
    }

    function getDayProgress(rawState, day) {
      const st = normalizeState(rawState, prizes);
      const plan = getDayPlanWords(day);
      const dMap = (st.dailyProgress && st.dailyProgress[String(plan.day)]) || {};
      const statusOf = function (w) {
        const e = dMap[w];
        if (!e) return { hadError: false, streak: 0, mastered: false, needed: 1 };
        return {
          hadError: !!e.hadError,
          streak: Math.max(0, Number(e.streak) || 0),
          mastered: !!e.mastered,
          needed: e.hadError ? 2 : 1
        };
      };
      const newMastered = plan.newWords.filter(function (e) { return statusOf(e.word).mastered; }).length;
      const reviewMastered = plan.reviewWords.filter(function (e) { return statusOf(e.word).mastered; }).length;
      const retryPending = plan.allWords.filter(function (e) {
        const s = statusOf(e.word);
        return s.hadError && !s.mastered;
      }).length;
      const totalRequired = plan.allWords.length;
      const totalMastered = plan.allWords.filter(function (e) { return statusOf(e.word).mastered; }).length;
      return {
        day: plan.day,
        newTotal: plan.newWords.length,
        newMastered: newMastered,
        reviewTotal: plan.reviewWords.length,
        reviewMastered: reviewMastered,
        retryPending: retryPending,
        totalRequired: totalRequired,
        totalMastered: totalMastered,
        isComplete: totalRequired > 0 && totalMastered === totalRequired,
        wordStatus: statusOf
      };
    }

    function recordDailyWordResult(rawState, day, word, ok, ms, nowMs) {
      const d = Math.max(1, Math.min(10, Number(day) || 1));
      const dk = String(d);
      const ts = typeof nowMs === 'number' ? nowMs : Date.now();
      const prevNorm = normalizeState(rawState, prizes);
      const wasPreviouslyMissed = prevNorm.missWords.indexOf(word) >= 0;
      const prevDayMap = prevNorm.dailyProgress[dk] || {};
      const prevEntry = prevDayMap[word] || { hadError: false, streak: 0, mastered: false };

      let st = recordWordFeedback(prevNorm, word, !!ok, ms, ts);
      const dMap = st.dailyProgress[dk] || (st.dailyProgress[dk] = {});
      const entry = {
        hadError: !!(prevEntry.hadError || (!ok) || wasPreviouslyMissed),
        streak: Math.max(0, Number(prevEntry.streak) || 0),
        mastered: !!prevEntry.mastered
      };
      let justMastered = false;

      if (!ok) {
        entry.hadError = true;
        entry.streak = 0;
        entry.mastered = false;
        if (st.missWords.indexOf(word) < 0) st.missWords.push(word);
      } else {
        if (!entry.hadError) {
          entry.streak = 1;
          if (!entry.mastered) {
            entry.mastered = true;
            justMastered = true;
            st.stars = (st.stars || 0) + 2;
          }
        } else {
          entry.streak = entry.streak + 1;
          if (entry.streak >= 2) {
            if (!entry.mastered) {
              entry.mastered = true;
              justMastered = true;
              st.stars = (st.stars || 0) + 2;
            }
          } else {
            entry.mastered = false;
            // 尚未连续答对 2 次，继续保留在 missWords 中
            if (st.missWords.indexOf(word) < 0) st.missWords.push(word);
          }
        }
      }
      dMap[word] = entry;
      st.updatedAt = Math.max(st.updatedAt || 0, ts);

      let justCompletedDay = false;
      let justUnlockedDraw = false;
      const prog = getDayProgress(st, d);
      if (prog.isComplete && st.completedDays.indexOf(d) < 0) {
        st.completedDays.push(d);
        st.completedDays.sort(function (a, b) { return a - b; });
        justCompletedDay = true;
        if (getPendingDraws(st) > 0 && st.remainingPrizes.length > 0) {
          justUnlockedDraw = true;
        }
      }

      return {
        state: st,
        entry: entry,
        justMastered: justMastered,
        needsMoreStreak: entry.hadError && !entry.mastered,
        streak: entry.streak,
        progress: prog,
        justCompletedDay: justCompletedDay,
        justUnlockedDraw: justUnlockedDraw
      };
    }

    function materializeWordCard(entry, rng) {
      return materializeCard(entry, rng);
    }

    function getWordFocusMeta(word) {
      if (!word) return null;
      const ovMap = indexOverrides(feedback);
      const ov = ovMap.get(word);
      if (!ov) return null;
      return {
        word: word,
        weight: typeof ov.weight === 'number' ? ov.weight : 1,
        pinned: !!ov.pinned,
        errorCount: Number(ov.errorCount) || 0,
        errorTag: ov.errorTag || '',
        source: ov.source || '',
        note: ov.note || ''
      };
    }

    function getFinalUnitWords(unitId) {
      const unit = FINAL_DICTATION_UNITS.find(function (u) { return u.id === unitId; }) || FINAL_DICTATION_UNITS[0];
      const set = new Set(unit.lessons.map(String));
      const ovMap = indexOverrides(feedback);
      const filtered = fullPool().filter(function (e) {
        const ls = Array.isArray(e.lessons) && e.lessons.length ? e.lessons : [e.lesson];
        return ls.some(function (l) { return set.has(String(l)); });
      });
      // 蓝字词严格优先（先过蓝字再过非蓝字）；同组内维持：置顶红圈高频错词优先 → 动态权重降序 → 原序
      return filtered.map(function (e, idx) {
        const ov = ovMap.get(e.word);
        const w = computeWordWeight(e, null, feedback, ovMap);
        return { e: e, idx: idx, isBlue: !!e.isBlue, pinned: !!(ov && ov.pinned), w: w };
      }).sort(function (a, b) {
        if (a.isBlue !== b.isBlue) return a.isBlue ? -1 : 1;
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        if (Math.abs(b.w - a.w) > 1e-6) return b.w - a.w;
        return a.idx - b.idx;
      }).map(function (x) { return x.e; });
    }

    function getFinalUnitSummary(rawState, unitId) {
      const st = normalizeState(rawState, prizes);
      const unit = FINAL_DICTATION_UNITS.find(function (u) { return u.id === unitId; }) || FINAL_DICTATION_UNITS[0];
      const words = getFinalUnitWords(unit.id);
      const uData = (st.finalDictation && st.finalDictation.units && st.finalDictation.units[unit.id]) || { wordResults: {}, completed: false, agateWon: false };
      let doneWords = 0;
      let wrongCharCount = 0;
      const wrongWords = [];
      words.forEach(function (e) {
        const r = uData.wordResults && uData.wordResults[e.word];
        if (!r) return;
        doneWords++;
        const wc = Array.isArray(r.wrongChars) ? r.wrongChars.length : 0;
        if (!r.passed || wc > 0) {
          wrongCharCount += Math.max(wc, r.passed ? 0 : 1);
          wrongWords.push(e.word);
        }
      });
      const totalAgatesWon = FINAL_DICTATION_UNITS.filter(function (u) {
        const ud = st.finalDictation && st.finalDictation.units && st.finalDictation.units[u.id];
        return !!(ud && ud.agateWon);
      }).length;
      return {
        unit: unit,
        totalWords: words.length,
        doneWords: doneWords,
        wrongCharCount: wrongCharCount,
        wrongWords: wrongWords,
        maxWrongAllowed: FINAL_MAX_WRONG,
        completed: doneWords === words.length && words.length > 0,
        agateWon: !!uData.agateWon,
        totalAgatesWon: totalAgatesWon
      };
    }

    function recordFinalWordResult(rawState, unitId, word, wrongCharsArr, nowMs) {
      const st = normalizeState(rawState, prizes);
      const ts = typeof nowMs === 'number' ? nowMs : Date.now();
      const unit = FINAL_DICTATION_UNITS.find(function (u) { return u.id === unitId; }) || FINAL_DICTATION_UNITS[0];
      const wrongChars = uniqueInOrder((Array.isArray(wrongCharsArr) ? wrongCharsArr : []).map(String).filter(Boolean));
      const passed = wrongChars.length === 0;

      // 同步更新全局词库统计与错词池
      const next = recordWordFeedback(st, word, passed, 4000, ts);
      const units = next.finalDictation.units;
      const uData = units[unit.id] || (units[unit.id] = { wordResults: {}, completed: false, agateWon: false, completedAt: 0 });
      uData.wordResults[word] = { passed: passed, wrongChars: wrongChars, updatedAt: ts };
      if (passed) next.stars = (next.stars || 0) + 2;

      const preDone = !!uData.completed;
      const preAgate = !!uData.agateWon;
      const sum = getFinalUnitSummary(next, unit.id);
      let justCompletedUnit = false;
      let justWonAgate = false;

      if (sum.completed) {
        uData.completed = true;
        if (!preDone) {
          uData.completedAt = ts;
          justCompletedUnit = true;
        }
        if (sum.wrongCharCount <= FINAL_MAX_WRONG && !preAgate) {
          uData.agateWon = true;
          next.stars = (next.stars || 0) + 10;
          justWonAgate = true;
        }
      }
      next.updatedAt = Math.max(next.updatedAt || 0, ts);
      return {
        state: next,
        summary: getFinalUnitSummary(next, unit.id),
        justCompletedUnit: justCompletedUnit,
        justWonAgate: justWonAgate
      };
    }

    function resetFinalUnit(rawState, unitId, wrongOnly) {
      const st = normalizeState(rawState, prizes);
      const uData = st.finalDictation && st.finalDictation.units && st.finalDictation.units[unitId];
      if (!uData) return st;
      if (wrongOnly) {
        Object.keys(uData.wordResults).forEach(function (w) {
          const r = uData.wordResults[w];
          if (!r || !r.passed || (r.wrongChars && r.wrongChars.length > 0)) {
            delete uData.wordResults[w];
          }
        });
        uData.completed = false;
      } else {
        delete st.finalDictation.units[unitId];
      }
      st.updatedAt = Math.max(st.updatedAt || 0, Date.now());
      return st;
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

      const pool = activePool().filter(function (e) {
        const ov = ovMap.get(e.word);
        return !(ov && ov.muted);
      });
      if (!pool.length) return [];

      const picked = [];
      const usedWords = new Set();
      const usedChars = new Set();
      const entryChars = function (e) {
        const cs = [e.targetChar];
        if (Array.isArray(e.curatedItemIds)) {
          e.curatedItemIds.forEach(function (cid) {
            const it = itemMap.get(cid);
            if (it && it.char) cs.push(it.char);
          });
        }
        return cs;
      };
      const hasCharConflict = function (e) {
        return entryChars(e).some(function (c) { return usedChars.has(c); });
      };
      const markCharsUsed = function (e) {
        entryChars(e).forEach(function (c) { usedChars.add(c); });
      };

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
        if (usedWords.has(e.word) || hasCharConflict(e)) continue;
        picked.push(e);
        usedWords.add(e.word);
        markCharsUsed(e);
      }

      // 2) 剩余名额全部走 weightedPick 全池抽样
      let guard = 0;
      while (picked.length < targetCount && guard < pool.length * 4) {
        guard++;
        const avail = pool.filter(function (e) {
          return !usedWords.has(e.word) && !hasCharConflict(e);
        });
        if (!avail.length) break;
        const chosen = weightedPick(avail, function (e) {
          return computeWordWeight(e, st, feedback, ovMap);
        }, rand);
        if (!chosen) break;
        picked.push(chosen);
        usedWords.add(chosen.word);
        markCharsUsed(chosen);
      }

      // 3) 整轮打散（pinned 已入选，不会被洗出）并物化题卡
      const ordered = shuffle(picked, rand);
      return ordered.map(function (e) { return materializeCard(e, rand); });
    }

    /** 词库管理后台汇总：总词数、复习进度、权重、出错次数 */
    function getLexiconSummary(rawState) {
      const st = normalizeState(rawState, prizes);
      const ovMap = indexOverrides(feedback);
      const pool = fullPool();
      const activeWordSet = new Set(activePool().map(function (e) { return e.word; }));
      const extraSet = new Set((Array.isArray(feedback.extraWords) ? feedback.extraWords : []).map(function (e) { return e.word; }));
      const lessonMap = new Map();
      const rows = pool.map(function (e, idx) {
        const stat = st.wordStats[e.word] || null;
        const ov = ovMap.get(e.word) || null;
        const isMiss = st.missWords.indexOf(e.word) >= 0;
        const okCount = stat ? stat.ok : 0;
        const errCount = stat ? stat.err : 0;
        let status = 'new';
        if (isMiss) status = 'miss';
        else if (stat && stat.ok > 0) status = okCount >= 2 || errCount === 0 ? 'mastered' : 'reviewing';
        const row = {
          index: idx + 1,
          id: e.id || '',
          word: e.word,
          lesson: e.lesson || '补充',
          lessons: e.lessons || [e.lesson || '补充'],
          isBlue: !!e.isBlue,
          isExtra: extraSet.has(e.word) || !e.id,
          isCurated: !!(e.curatedItemIds && e.curatedItemIds.length),
          inActiveScope: activeWordSet.has(e.word),
          targetChar: e.targetChar,
          targetIndex: e.targetIndex,
          pinyin: e.targetPinyin,
          tags: e.tags || [],
          currentWeight: computeWordWeight(e, st, feedback, ovMap),
          manualWeight: ov && typeof ov.weight === 'number' ? ov.weight : null,
          pinned: !!(ov && ov.pinned),
          muted: !!(ov && ov.muted),
          note: ov && ov.note ? ov.note : '',
          okCount: okCount,
          errCount: errCount,
          lastMs: stat ? stat.lastMs : 0,
          reviewed: !!stat,
          status: status
        };
        const lkey = row.lesson;
        if (!lessonMap.has(lkey)) lessonMap.set(lkey, { lesson: lkey, total: 0, reviewed: 0, mastered: 0, errors: 0 });
        const L = lessonMap.get(lkey);
        L.total++;
        if (row.reviewed) L.reviewed++;
        if (status === 'mastered') L.mastered++;
        L.errors += errCount;
        return row;
      });
      const totalWords = rows.length;
      const reviewedCount = rows.filter(function (r) { return r.reviewed; }).length;
      const sumW = rows.reduce(function (a, r) { return a + r.currentWeight; }, 0);
      return {
        totalWords: totalWords,
        blueCount: rows.filter(function (r) { return r.isBlue; }).length,
        blackCount: rows.filter(function (r) { return !r.isBlue; }).length,
        extraCount: rows.filter(function (r) { return r.isExtra; }).length,
        curatedCount: rows.filter(function (r) { return r.isCurated; }).length,
        reviewedCount: reviewedCount,
        masteredCount: rows.filter(function (r) { return r.status === 'mastered'; }).length,
        missCount: rows.filter(function (r) { return r.status === 'miss'; }).length,
        totalErrors: rows.reduce(function (a, r) { return a + r.errCount; }, 0),
        pinnedCount: rows.filter(function (r) { return r.pinned; }).length,
        mutedCount: rows.filter(function (r) { return r.muted; }).length,
        avgWeight: totalWords ? Number((sumW / totalWords).toFixed(2)) : 0,
        reviewPct: totalWords ? Math.round((reviewedCount / totalWords) * 100) : 0,
        scope: getScopeInfo(),
        lessons: Array.from(lessonMap.values()),
        rows: rows
      };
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
      getDaysPlan: function () { return daysPlan; },
      getDayPlanWords: getDayPlanWords,
      getDayProgress: getDayProgress,
      recordDailyWordResult: recordDailyWordResult,
      materializeWordCard: materializeWordCard,
      getFinalUnitWords: getFinalUnitWords,
      getWordFocusMeta: getWordFocusMeta,
      getFinalUnitSummary: getFinalUnitSummary,
      recordFinalWordResult: recordFinalWordResult,
      resetFinalUnit: resetFinalUnit,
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
      activePoolSize: function () { return activePool().length; },
      getScopeInfo: getScopeInfo,
      getLexiconSummary: getLexiconSummary,
      defaultState: function () { return defaultState(prizes); },
      normalizeState: function (raw) { return normalizeState(raw, prizes); },
      mergeStates: function (a, b) { return mergeStates(a, b, prizes); },
      loadState: loadState,
      saveState: saveState
    };
  }

  return {
    AUTH_SESSION_KEY: AUTH_SESSION_KEY,
    USER_OVERRIDES_KEY: USER_OVERRIDES_KEY,
    sha256Hex: sha256Hex,
    verifyLogin: verifyLogin,
    isSessionValid: isSessionValid,
    getAccountProfile: getAccountProfile,
    normalizeUserOverrides: normalizeUserOverrides,
    mergeUserOverrides: mergeUserOverrides,
    normalizeSprint7: normalizeSprint7,
    mergeSprint7: mergeSprint7,
    normalizeMorningDrill: normalizeMorningDrill,
    mergeMorningDrill: mergeMorningDrill,
    normalizeOutlineProgress: normalizeOutlineProgress,
    mergeOutlineProgress: mergeOutlineProgress,
    normalizeExamStats: normalizeExamStats,
    mergeExamStats: mergeExamStats,
    recordExamAttempt: recordExamAttempt,
    getExamQuestionWeight: getExamQuestionWeight,
    mergeFeedbackData: mergeFeedbackData,
    STORAGE_KEY: STORAGE_KEY,
    FINAL_DICTATION_UNITS: FINAL_DICTATION_UNITS,
    FINAL_MAX_WRONG: FINAL_MAX_WRONG,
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
