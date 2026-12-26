/**
 * shared/handwriting.js — 汉字骑士模糊手写笔画与笔顺诊断引擎（零依赖 UMD）
 *
 * 结合 Make Me a Hanzi（hanzi-writer-data）标准笔顺中线数据，针对小学低年级儿童常见书写问题：
 *   - 正确（ok）
 *   - 笔顺颠倒（order_wrong，基于最长递增子序列 LIS 判定）
 *   - 连笔（merged，1 笔连写覆盖 2 个连续标准笔画）
 *   - 拆笔（split，2 笔拆开合起来匹配 1 个标准笔画）
 *   - 倒插笔（reversed，方向与标准笔画相反）
 *   - 漏笔（missing，标准笔画未被写出）
 *   - 多笔/错笔（extra，儿童多写或形态差异过大的笔画）
 *   - 错别字（wrongChar，与干扰字/易混字库比对，若明显更像某个错字则提示）
 *
 * 坐标系：
 *   - Make Me a Hanzi 标准坐标系：1024×1024，Y 轴向上（基线约 -124..900）
 *   - 屏幕归一化坐标系：[0, 1] × [0, 1]，Y 轴向下
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HK_HW = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const RESAMPLE_N = 20;

  function dist(a, b) {
    return Math.hypot(a[0] - b[0], a[1] - b[1]);
  }

  function polyLen(pts) {
    let total = 0;
    for (let i = 1; i < pts.length; i++) total += dist(pts[i - 1], pts[i]);
    return total;
  }

  function resample(pts, n) {
    const N = n || RESAMPLE_N;
    if (!pts || !pts.length) return [];
    if (pts.length === 1) {
      const out = [];
      for (let i = 0; i < N; i++) out.push([pts[0][0], pts[0][1]]);
      return out;
    }
    const len = polyLen(pts);
    if (len < 1e-6) {
      const out = [];
      for (let i = 0; i < N; i++) out.push([pts[0][0], pts[0][1]]);
      return out;
    }
    const step = len / (N - 1);
    const out = [[pts[0][0], pts[0][1]]];
    let acc = 0;
    let i = 1;
    let prev = [pts[0][0], pts[0][1]];
    while (i < pts.length && out.length < N) {
      const cur = pts[i];
      const d = dist(prev, cur);
      if (acc + d >= step) {
        const t = d > 1e-9 ? (step - acc) / d : 0;
        const nx = prev[0] + t * (cur[0] - prev[0]);
        const ny = prev[1] + t * (cur[1] - prev[1]);
        const np = [nx, ny];
        out.push(np);
        prev = np;
        acc = 0;
      } else {
        acc += d;
        prev = cur;
        i++;
      }
    }
    const last = pts[pts.length - 1];
    while (out.length < N) out.push([last[0], last[1]]);
    return out;
  }

  function normalizeMedian(pts) {
    return (pts || []).map(function (p) {
      return [p[0] / 1024, (900 - p[1]) / 1024];
    });
  }

  function bboxOf(strokes) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < strokes.length; i++) {
      const st = strokes[i];
      for (let j = 0; j < st.length; j++) {
        const x = st[j][0], y = st[j][1];
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
    if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 1, maxY: 1, cx: 0.5, cy: 0.5, size: 1 };
    const w = Math.max(0.08, maxX - minX);
    const h = Math.max(0.08, maxY - minY);
    return { minX: minX, minY: minY, maxX: maxX, maxY: maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, size: Math.max(w, h) };
  }

  /**
   * 柔性对齐儿童笔画到标准汉字外接框：
   * 65% 外接框归一化 + 35% 原始田字格相对位置，既容忍儿童写偏/写小，又保留“未 vs 末”等高低长短差异
   */
  function softAlignUserStrokes(rawUserStrokes, canvasSize, stdNormMedians) {
    const cs = canvasSize || 280;
    const raw = (rawUserStrokes || []).map(function (st) {
      return st.map(function (p) { return [p[0] / cs, p[1] / cs]; });
    }).filter(function (st) { return st.length >= 1; });
    if (!raw.length) return [];

    const ub = bboxOf(raw);
    const sb = bboxOf(stdNormMedians);
    const scale = sb.size / Math.max(0.15, ub.size);
    const blend = 0.65;

    return raw.map(function (st) {
      const aligned = st.map(function (p) {
        const ax = sb.cx + (p[0] - ub.cx) * scale;
        const ay = sb.cy + (p[1] - ub.cy) * scale;
        return [
          blend * ax + (1 - blend) * p[0],
          blend * ay + (1 - blend) * p[1]
        ];
      });
      return resample(aligned, RESAMPLE_N);
    });
  }

  function unitDir(pts) {
    const a = pts[0], b = pts[pts.length - 1];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const l = Math.hypot(dx, dy);
    if (l < 1e-5) return [0, 0, 0];
    return [dx / l, dy / l, l];
  }

  function meanPtDist(a, b) {
    const n = Math.min(a.length, b.length);
    let s = 0;
    for (let i = 0; i < n; i++) s += dist(a[i], b[i]);
    return n ? s / n : 1;
  }

  function meanPtDistRev(a, b) {
    const n = Math.min(a.length, b.length);
    let s = 0;
    for (let i = 0; i < n; i++) s += dist(a[i], b[n - 1 - i]);
    return n ? s / n : 1;
  }

  function strokeCost(uPts, sPts) {
    const dPos = meanPtDist(uPts, sPts);
    const dRev = meanPtDistRev(uPts, sPts);
    const uLen = polyLen(uPts);
    const sLen = polyLen(sPts);
    const lenRatio = Math.max(uLen, sLen, 0.04) / Math.max(Math.min(uLen, sLen), 0.04);
    const dLen = Math.min(1, (lenRatio - 1) * 0.45);

    // 用首尾向量 + 折转向量综合判断方向（兼顾横折、横折钩等复合笔画）
    const ua = unitDir(uPts);
    const sa = unitDir(sPts);
    let dDir = 0;
    if (ua[2] > 0.03 && sa[2] > 0.03) {
      const cos = ua[0] * sa[0] + ua[1] * sa[1];
      dDir = (1 - cos) * 0.5;
    }
    const cost = 0.55 * dPos + 0.25 * dDir + 0.20 * dLen;
    const isReversed = dRev < dPos * 0.68 && dRev < 0.22 && sLen > 0.08;
    const revCost = 0.55 * dRev + 0.20 * dLen + 0.12; // 倒插笔惩罚
    return {
      cost: Math.min(cost, 1.5),
      dPos: dPos,
      dRev: dRev,
      dDir: dDir,
      dLen: dLen,
      isReversed: isReversed,
      matchCost: isReversed ? Math.min(cost, revCost) : cost
    };
  }

  /** 精确匈牙利算法（最小权二分匹配，支持矩形 m × n） */
  function hungarian(costMatrix) {
    const m = costMatrix.length;
    if (!m) return [];
    const n = costMatrix[0].length;
    if (!n) return new Array(m).fill(-1);
    const dim = Math.max(m, n);
    const a = [];
    for (let i = 0; i <= dim; i++) {
      const row = new Array(dim + 1).fill(0);
      if (i >= 1 && i <= m) {
        for (let j = 1; j <= n; j++) row[j] = costMatrix[i - 1][j - 1];
        for (let j = n + 1; j <= dim; j++) row[j] = 10;
      } else if (i > m) {
        for (let j = 1; j <= dim; j++) row[j] = 10;
      }
      a.push(row);
    }
    const u = new Array(dim + 1).fill(0);
    const v = new Array(dim + 1).fill(0);
    const p = new Array(dim + 1).fill(0);
    const way = new Array(dim + 1).fill(0);

    for (let i = 1; i <= dim; i++) {
      p[0] = i;
      let j0 = 0;
      const minv = new Array(dim + 1).fill(Infinity);
      const used = new Array(dim + 1).fill(false);
      do {
        used[j0] = true;
        const i0 = p[j0];
        let delta = Infinity;
        let j1 = 0;
        for (let j = 1; j <= dim; j++) {
          if (!used[j]) {
            const cur = a[i0][j] - u[i0] - v[j];
            if (cur < minv[j]) {
              minv[j] = cur;
              way[j] = j0;
            }
            if (minv[j] < delta) {
              delta = minv[j];
              j1 = j;
            }
          }
        }
        for (let j = 0; j <= dim; j++) {
          if (used[j]) { u[p[j]] += delta; v[j] -= delta; }
          else { minv[j] -= delta; }
        }
        j0 = j1;
      } while (p[j0] !== 0);
      do {
        const j1 = way[j0];
        p[j0] = p[j1];
        j0 = j1;
      } while (j0);
    }
    const ans = new Array(m).fill(-1);
    for (let j = 1; j <= n; j++) {
      if (p[j] >= 1 && p[j] <= m) ans[p[j] - 1] = j - 1;
    }
    return ans;
  }

  /** 计算最长递增子序列（LIS）索引集合 */
  function lisKeepSet(seq) {
    const k = seq.length;
    if (k <= 1) return new Set(seq.map(function (_, i) { return i; }));
    const dp = new Array(k).fill(1);
    const prev = new Array(k).fill(-1);
    let bestLen = 1, bestEnd = 0;
    for (let i = 1; i < k; i++) {
      for (let j = 0; j < i; j++) {
        if (seq[j] < seq[i] && dp[j] + 1 > dp[i]) {
          dp[i] = dp[j] + 1;
          prev[i] = j;
        }
      }
      if (dp[i] > bestLen) { bestLen = dp[i]; bestEnd = i; }
    }
    const keep = new Set();
    let cur = bestEnd;
    while (cur !== -1) {
      keep.add(cur);
      cur = prev[cur];
    }
    return keep;
  }

  function concatResample(ptsA, ptsB) {
    return resample(ptsA.concat(ptsB), RESAMPLE_N);
  }

  function evaluateSingle(userStrokesRaw, stdData, canvasSize) {
    const stdMediansRaw = (stdData && stdData.m) || [];
    const n = stdMediansRaw.length;
    const m = (userStrokesRaw || []).length;
    if (!n) {
      return { score: 0, passed: false, userStrokeReport: [], stdStrokeReport: [], summaryTips: ['暂无该字笔顺数据'], stats: { ok: 0, orderWrong: 0, merged: 0, split: 0, reversed: 0, missing: 0, extra: 0 } };
    }
    if (!m) {
      return {
        score: 0, passed: false,
        userStrokeReport: [],
        stdStrokeReport: stdMediansRaw.map(function (_, si) { return { stdIndex: si, status: 'missing', actualOrder: -1 }; }),
        summaryTips: ['还没有落笔哦，在田字格里写一写再提交！'],
        stats: { ok: 0, orderWrong: 0, merged: 0, split: 0, reversed: 0, missing: n, extra: 0 }
      };
    }

    const stdNorm = stdMediansRaw.map(function (st) { return resample(normalizeMedian(st), RESAMPLE_N); });
    const uNorm = softAlignUserStrokes(userStrokesRaw, canvasSize || 280, stdNorm);

    // Step A: 全局最小代价 1-to-1 匹配
    const mat = uNorm.map(function (u) {
      return stdNorm.map(function (s) { return strokeCost(u, s).matchCost; });
    });
    const assign = hungarian(mat);

    const userStatus = uNorm.map(function (_, ui) {
      const si = assign[ui];
      if (si < 0) return { userIndex: ui, stdIndices: [], status: 'extra', cost: 1, isReversed: false };
      const info = strokeCost(uNorm[ui], stdNorm[si]);
      if (info.matchCost > 0.36) return { userIndex: ui, stdIndices: [], status: 'extra', cost: info.matchCost, isReversed: info.isReversed };
      return {
        userIndex: ui,
        stdIndices: [si],
        status: info.isReversed ? 'reversed' : 'ok',
        cost: info.matchCost,
        isReversed: info.isReversed
      };
    });

    const stdBoundBy = new Array(n).fill(null);
    userStatus.forEach(function (ur) {
      ur.stdIndices.forEach(function (si) { stdBoundBy[si] = ur.userIndex; });
    });

    // Step B: 连笔（merged）模糊检测 — 1 笔儿童笔画覆盖 2 个连续标准笔画
    for (let ui = 0; ui < m; ui++) {
      const ur = userStatus[ui];
      if (ur.stdIndices.length !== 1) continue;
      const sk = ur.stdIndices[0];
      const candidates = [sk + 1, sk - 1].filter(function (x) { return x >= 0 && x < n; });
      for (let ci = 0; ci < candidates.length; ci++) {
        const s2 = candidates[ci];
        if (stdBoundBy[s2] !== null) continue; // 已良好匹配
        const first = Math.min(sk, s2);
        const second = Math.max(sk, s2);
        const combo = concatResample(stdNorm[first], stdNorm[second]);
        const cInfo = strokeCost(uNorm[ui], combo);
        if (cInfo.matchCost < 0.30 && cInfo.matchCost + 0.01 < ur.cost) {
          ur.stdIndices = [first, second];
          ur.status = 'merged';
          ur.cost = cInfo.matchCost;
          ur.isReversed = cInfo.isReversed;
          stdBoundBy[first] = ui;
          stdBoundBy[second] = ui;
          break;
        }
      }
    }

    // Step C: 拆笔（split）模糊检测 — 2 笔连续儿童笔画合起来匹配 1 个标准笔画
    for (let ui = 0; ui < m - 1; ui++) {
      const u1 = userStatus[ui];
      const u2 = userStatus[ui + 1];
      const bothOk = (u1.stdIndices.length === 1 && u1.cost < 0.24) && (u2.stdIndices.length === 1 && u2.cost < 0.24);
      if (bothOk) continue;
      if (u1.status === 'merged' || u2.status === 'merged') continue;
      const comboU = concatResample(uNorm[ui], uNorm[ui + 1]);
      let bestS = -1, bestCost = Infinity, bestPrev = Infinity;
      for (let si = 0; si < n; si++) {
        // 允许覆盖当前仅由 u1/u2 之一或无人占用的标准笔画
        const owner = stdBoundBy[si];
        if (owner !== null && owner !== ui && owner !== ui + 1) continue;
        const cInfo = strokeCost(comboU, stdNorm[si]);
        const prevCost = owner === ui ? u1.cost : (owner === ui + 1 ? u2.cost : 0.65);
        if (cInfo.matchCost < 0.30 && cInfo.matchCost + 0.02 < prevCost && cInfo.matchCost < bestCost) {
          bestCost = cInfo.matchCost;
          bestS = si;
          bestPrev = prevCost;
        }
      }
      if (bestS !== -1) {
        // 释放旧占用
        u1.stdIndices.forEach(function (s) { if (stdBoundBy[s] === ui) stdBoundBy[s] = null; });
        u2.stdIndices.forEach(function (s) { if (stdBoundBy[s] === ui + 1) stdBoundBy[s] = null; });
        u1.stdIndices = [bestS];
        u2.stdIndices = [bestS];
        u1.status = 'split';
        u2.status = 'split';
        u1.cost = bestCost;
        u2.cost = bestCost;
        stdBoundBy[bestS] = ui;
      }
    }

    // Step D: 笔顺颠倒（order_wrong）判定 — 对已匹配标准笔序号做最长递增子序列（LIS）
    const orderedPairs = [];
    for (let ui = 0; ui < m; ui++) {
      const ur = userStatus[ui];
      if (ur.stdIndices.length > 0 && ur.status !== 'extra') {
        const primaryStd = Math.min.apply(null, ur.stdIndices);
        // 拆笔的第二笔沿用同一标准笔序，避免误报
        if (orderedPairs.length && orderedPairs[orderedPairs.length - 1].stdIdx === primaryStd && ur.status === 'split') {
          continue;
        }
        orderedPairs.push({ ui: ui, stdIdx: primaryStd });
      }
    }
    const keep = lisKeepSet(orderedPairs.map(function (p) { return p.stdIdx; }));
    const orderWrongSet = new Set();
    orderedPairs.forEach(function (p, idx) {
      if (!keep.has(idx)) {
        orderWrongSet.add(p.stdIdx);
        if (userStatus[p.ui].status === 'ok') {
          userStatus[p.ui].status = 'order_wrong';
        }
      }
    });

    // 构建标准笔画报告
    const stdReport = [];
    for (let si = 0; si < n; si++) {
      const owner = stdBoundBy[si];
      if (owner === null) {
        stdReport.push({ stdIndex: si, status: 'missing', actualOrder: -1 });
      } else {
        const ur = userStatus[owner];
        let st = ur.status;
        if (orderWrongSet.has(si) && st === 'ok') st = 'order_wrong';
        stdReport.push({ stdIndex: si, status: st, actualOrder: owner + 1 });
      }
    }

    // 统计与评分
    const stats = { ok: 0, orderWrong: 0, merged: 0, split: 0, reversed: 0, missing: 0, extra: 0, detailError: 0 };
    stdReport.forEach(function (sr) {
      if (sr.status === 'ok') stats.ok++;
      else if (sr.status === 'order_wrong') stats.orderWrong++;
      else if (sr.status === 'merged') stats.merged++;
      else if (sr.status === 'split') stats.split++;
      else if (sr.status === 'reversed') stats.reversed++;
      else if (sr.status === 'missing') stats.missing++;
    });
    userStatus.forEach(function (ur) {
      if (ur.status === 'extra') stats.extra++;
    });

    const coverageScore = n ? (n - stats.missing) / n : 0;
    const rawScore = 100 * coverageScore
      - stats.orderWrong * 8
      - stats.merged * 6
      - stats.split * 6
      - stats.reversed * 10
      - stats.extra * 10;
    const score = Math.max(0, Math.min(100, Math.round(rawScore)));
    const passed = score >= 78 && stats.missing === 0 && stats.extra === 0 && stats.reversed === 0;
    const matchedCosts = userStatus.filter(function (ur) { return ur.stdIndices.length > 0 && ur.status !== 'extra'; }).map(function (ur) { return ur.cost; });
    const avgCost = matchedCosts.length ? (matchedCosts.reduce(function (a, b) { return a + b; }, 0) / matchedCosts.length) : 1;

    // 儿童友好诊断建议
    const tips = [];
    if (stats.missing > 0) {
      const missIdx = stdReport.filter(function (s) { return s.status === 'missing'; }).map(function (s) { return '第' + (s.stdIndex + 1) + '笔'; });
      tips.push('漏写了 ' + stats.missing + ' 笔（' + missIdx.join('、') + '），对照右图红色高亮补全吧！');
    }
    if (stats.extra > 0) {
      tips.push('多了 ' + stats.extra + ' 笔（或笔画形状差别较大），看看左图红色笔画！');
    }
    if (stats.orderWrong > 0) {
      const ordIdx = stdReport.filter(function (s) { return s.status === 'order_wrong'; }).map(function (s) { return '第' + (s.stdIndex + 1) + '笔'; });
      tips.push('笔顺颠倒了（' + ordIdx.join('、') + '），点右图「▶️ 演示正确笔顺」再跟着写一遍！');
    }
    if (stats.merged > 0) {
      tips.push('检测到 ' + stats.merged + ' 处「连笔」（紫色高亮）：一笔连写了两个标准笔画，写工整些更容易记牢哦！');
    }
    if (stats.split > 0) {
      tips.push('检测到 ' + stats.split + ' 处「拆笔」（紫色高亮）：把本该一笔写完的笔画拆开啦！');
    }
    if (stats.reversed > 0) {
      tips.push('检测到 ' + stats.reversed + ' 笔「倒插笔」：下笔方向写反了哦！');
    }
    if (!tips.length) {
      tips.push('写得真棒！笔画、笔顺都超级标准！');
    }

    return {
      score: score,
      avgCost: Number(avgCost.toFixed(4)),
      passed: passed,
      userStrokeReport: userStatus,
      stdStrokeReport: stdReport,
      summaryTips: tips,
      stats: stats
    };
  }

  /**
   * 笔画细节规则库（针对小学低年级必考书写细节，如钩的有无、长短比例）
   * - require_hook_left: 结尾必须向左上方出钩（如「耍」上面「而」第4笔横折钩）
   * - forbid_hook_left:  结尾禁止向左上方出钩（如「翠」上面「羽」简化后第1、4笔横折）
   * - forbid_long_drop:  折转后下垂不可过长（如「霜」雨字头第3笔横钩）
   * - shorter_than_next: 第一笔横必须短于第二笔横（如「未」上短下长）
   */
  const STROKE_DETAIL_RULES = {
    '耍': [
      {
        stdIndex: 3,
        rule: 'require_hook_left',
        tip: '🔎 笔画细节：「耍」上面「而」的第4笔必须是「横折钩」，结尾要向左上方出钩，不能写成无钩的「横折」！'
      }
    ],
    '翠': [
      {
        stdIndex: 0,
        rule: 'forbid_hook_left',
        tip: '🔎 笔画细节：「翠」上面的「羽」简化后不能带钩，第1笔必须是「横折」，不能写成「横折钩」！'
      },
      {
        stdIndex: 3,
        rule: 'forbid_hook_left',
        tip: '🔎 笔画细节：「翠」上面的「羽」简化后不能带钩，第4笔必须是「横折」，不能写成「横折钩」！'
      }
    ],
    '霜': [
      {
        stdIndex: 2,
        rule: 'forbid_long_drop',
        tip: '🔎 笔画细节：「霜」雨字头第3笔是短促的「横钩」，不能拉长写成「横折钩」！'
      }
    ],
    '未': [
      {
        pair: [0, 1],
        rule: 'shorter_than_next',
        tip: '🔎 笔画细节：「未」字上横短、下横长，写反就变成「末」啦！'
      }
    ]
  };

  function hasLeftUpHook(pts) {
    if (!pts || pts.length < 3) return false;
    const startIdx = Math.floor(pts.length * 0.4);
    let lowestIdx = startIdx;
    for (let i = startIdx + 1; i < pts.length; i++) {
      if (pts[i][1] > pts[lowestIdx][1]) lowestIdx = i;
    }
    if (lowestIdx >= pts.length - 1) return false;
    const lx = pts[lowestIdx][0], ly = pts[lowestIdx][1];
    for (let i = lowestIdx + 1; i < pts.length; i++) {
      if (pts[i][0] < lx - 0.018 && pts[i][1] < ly - 0.006) return true;
    }
    return false;
  }

  function verticalDropAfterCorner(pts) {
    if (!pts || pts.length < 3) return 0;
    let topRightIdx = 0;
    let bestScore = -Infinity;
    for (let i = 0; i < Math.floor(pts.length * 0.8); i++) {
      const s = pts[i][0] - pts[i][1] * 0.5;
      if (s > bestScore) { bestScore = s; topRightIdx = i; }
    }
    let maxY = pts[topRightIdx][1];
    for (let i = topRightIdx + 1; i < pts.length; i++) {
      if (pts[i][1] > maxY) maxY = pts[i][1];
    }
    return maxY - pts[topRightIdx][1];
  }

  function applyDetailRules(targetChar, rawUserStrokes, canvasSize, res) {
    const rules = targetChar && STROKE_DETAIL_RULES[targetChar];
    if (!rules || !rules.length || !res || !res.stdStrokeReport) return;
    const cs = canvasSize || 280;
    const rawNorm = (rawUserStrokes || []).map(function (st) {
      return st.map(function (p) { return [p[0] / cs, p[1] / cs]; });
    });

    const stdToUser = new Map();
    (res.userStrokeReport || []).forEach(function (ur) {
      (ur.stdIndices || []).forEach(function (si) {
        if (!stdToUser.has(si)) stdToUser.set(si, ur.userIndex);
      });
    });

    const flagStd = function (si, tip) {
      const sr = res.stdStrokeReport.find(function (x) { return x.stdIndex === si; });
      if (sr && sr.status !== 'missing') {
        sr.status = 'detail_error';
        sr.detailTip = tip;
      }
      const ui = stdToUser.get(si);
      if (typeof ui === 'number' && res.userStrokeReport[ui]) {
        res.userStrokeReport[ui].status = 'detail_error';
        res.userStrokeReport[ui].detailTip = tip;
      }
      res.stats.detailError = (res.stats.detailError || 0) + 1;
      res.summaryTips.unshift(tip);
    };

    rules.forEach(function (rule) {
      if (rule.rule === 'require_hook_left' || rule.rule === 'forbid_hook_left' || rule.rule === 'forbid_long_drop') {
        const ui = stdToUser.get(rule.stdIndex);
        if (typeof ui !== 'number' || !rawNorm[ui]) return;
        const pts = rawNorm[ui];
        if (rule.rule === 'require_hook_left' && !hasLeftUpHook(pts)) {
          flagStd(rule.stdIndex, rule.tip);
        } else if (rule.rule === 'forbid_hook_left' && hasLeftUpHook(pts)) {
          flagStd(rule.stdIndex, rule.tip);
        } else if (rule.rule === 'forbid_long_drop' && verticalDropAfterCorner(pts) > 0.14) {
          flagStd(rule.stdIndex, rule.tip);
        }
      } else if (rule.rule === 'shorter_than_next' && Array.isArray(rule.pair)) {
        const u0 = stdToUser.get(rule.pair[0]);
        const u1 = stdToUser.get(rule.pair[1]);
        if (typeof u0 !== 'number' || typeof u1 !== 'number') return;
        const l0 = polyLen(rawNorm[u0] || []);
        const l1 = polyLen(rawNorm[u1] || []);
        if (l1 > 0.05 && l0 >= l1 * 0.96) {
          flagStd(rule.pair[0], rule.tip);
        }
      }
    });

    if (res.stats.detailError > 0) {
      res.score = Math.max(0, res.score - res.stats.detailError * 12);
      res.passed = false;
      res.summaryTips = res.summaryTips.filter(function (v, i, arr) {
        return v !== '写得真棒！笔画、笔顺都超级标准！' && arr.indexOf(v) === i;
      });
    }
  }

  /**
   * 综合评价入口（含干扰字/错别字比对 + 笔画细节校验）
   * @param {Array<Array<[number,number]>>} userStrokes
   * @param {Object} targetData  { s: strokes[], m: medians[] }
   * @param {Object} opts { canvasSize, targetChar, rivals: [{ char, data }] }
   */
  function evaluate(userStrokes, targetData, opts) {
    const o = opts || {};
    const res = evaluateSingle(userStrokes, targetData, o.canvasSize || 280);
    let wrongChar = null;

    if (Array.isArray(o.rivals) && o.rivals.length && userStrokes && userStrokes.length) {
      let bestRival = null;
      for (let i = 0; i < o.rivals.length; i++) {
        const rv = o.rivals[i];
        if (!rv || !rv.data || rv.char === o.targetChar) continue;
        const rr = evaluateSingle(userStrokes, rv.data, o.canvasSize || 280);
        const betterScore = rr.score >= 70 && rr.score >= res.score + 8 && rr.avgCost < res.avgCost * 0.92;
        // 对同笔画易混形近字（如「未 vs 末」「土 vs 士」），用连续笔画平均误差做精细区分
        const clearlyCloserShape = rr.score >= 85 && rr.avgCost < res.avgCost * 0.65 && (res.avgCost - rr.avgCost) >= 0.015;
        if (betterScore || clearlyCloserShape) {
          if (!bestRival || rr.score > bestRival.score || (rr.score === bestRival.score && rr.avgCost < bestRival.avgCost)) {
            bestRival = { char: rv.char, score: rr.score, avgCost: rr.avgCost };
          }
        }
      }
      if (bestRival) {
        wrongChar = { char: bestRival.char, score: bestRival.score };
        res.passed = false;
        res.summaryTips.unshift('⚠️ 看起来写成了错别字「' + wrongChar.char + '」（相似度 ' + wrongChar.score + ' 分），请对照右图「' + (o.targetChar || '') + '」仔细区分！');
      }
    }

    // 笔画细节专项校验（如 耍 第4笔横折钩、翠 第1/4笔无钩横折）
    applyDetailRules(o.targetChar, userStrokes, o.canvasSize || 280, res);

    res.wrongChar = wrongChar;
    return res;
  }

  return {
    RESAMPLE_N: RESAMPLE_N,
    STROKE_DETAIL_RULES: STROKE_DETAIL_RULES,
    resample: resample,
    normalizeMedian: normalizeMedian,
    strokeCost: strokeCost,
    evaluate: evaluate
  };
});
