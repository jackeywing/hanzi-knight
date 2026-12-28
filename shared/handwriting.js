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

  function evaluateSingle(userStrokesRaw, stdData, canvasSize, mode) {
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

    const shapeFirst = mode === 'shape_first';
    const coverageScore = n ? (n - stats.missing) / n : 0;
    const rawScore = shapeFirst
      ? (100 * coverageScore
        - stats.orderWrong * 3
        - stats.merged * 2
        - stats.split * 2
        - stats.reversed * 4
        - stats.extra * 10)
      : (100 * coverageScore
        - stats.orderWrong * 8
        - stats.merged * 6
        - stats.split * 6
        - stats.reversed * 10
        - stats.extra * 10);
    const score = Math.max(0, Math.min(100, Math.round(rawScore)));
    const passed = shapeFirst
      ? (score >= 72 && stats.missing === 0 && stats.extra === 0 && stats.reversed <= 1)
      : (score >= 78 && stats.missing === 0 && stats.extra === 0 && stats.reversed === 0);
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
        rule: 'forbid_hook_left_strict',
        penalty: 16,
        tip: '🔎 重点强化：「翠」上面的「羽」简化后绝对不能带钩！第1笔必须是平直的「横折」，不能向左出钩或回挑（对比「羽毛」有钩，「翠绿/翠鸟/苍翠」无钩）！'
      },
      {
        stdIndex: 3,
        rule: 'forbid_hook_left_strict',
        penalty: 16,
        tip: '🔎 重点强化：「翠」上面的「羽」简化后绝对不能带钩！第4笔必须是平直的「横折」，不能向左出钩或回挑（对比「羽毛」有钩，「翠绿/翠鸟/苍翠」无钩）！'
      }
    ],
    '羽': [
      {
        stdIndex: 0,
        rule: 'require_hook_left',
        tip: '🔎 笔画细节：单写「羽」（如羽毛）第1笔是「横折钩」，结尾要向左上方出钩（对比「翠」字羽头无钩）！'
      },
      {
        stdIndex: 3,
        rule: 'require_hook_left',
        tip: '🔎 笔画细节：单写「羽」（如羽毛）第4笔是「横折钩」，结尾要向左上方出钩（对比「翠」字羽头无钩）！'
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

  /**
   * 测量笔画底部向左上方出钩的位移（支持 竖钩 / 弯钩 / 横折钩）
   * @param {Array<[number,number]>} pts 归一化屏幕坐标 [0..1]（Y 向下）
   * @param {number} searchFromRatio 从笔画哪一段比例开始找最低点（默认 0.45，避开起笔顿笔）
   */
  function measureLeftUpHook(pts, searchFromRatio) {
    if (!pts || pts.length < 3) return { left: 0, up: 0, len: 0, drop: 0, lowestIdx: -1 };
    const ratio = typeof searchFromRatio === 'number' ? searchFromRatio : 0.45;
    const startIdx = Math.min(pts.length - 2, Math.max(0, Math.floor(pts.length * ratio)));
    let lowestIdx = startIdx;
    for (let i = startIdx + 1; i < pts.length; i++) {
      if (pts[i][1] > pts[lowestIdx][1]) lowestIdx = i;
    }
    const drop = pts[lowestIdx][1] - pts[0][1];
    if (lowestIdx >= pts.length - 1) return { left: 0, up: 0, len: 0, drop: drop, lowestIdx: lowestIdx };
    const lx = pts[lowestIdx][0], ly = pts[lowestIdx][1];
    let bestL = 0, bestU = 0, bestScore = -1;
    for (let i = lowestIdx + 1; i < pts.length; i++) {
      const l = lx - pts[i][0];
      const u = ly - pts[i][1];
      if (l > 0 && u > 0 && (l + u) > bestScore) {
        bestScore = l + u;
        bestL = l;
        bestU = u;
      }
    }
    return { left: bestL, up: bestU, len: Math.hypot(bestL, bestU), drop: drop, lowestIdx: lowestIdx };
  }

  function hasLeftUpHook(pts) {
    const h = measureLeftUpHook(pts, 0.4);
    return h.left > 0.018 && h.up > 0.006;
  }

  /**
   * 严格无钩检测（专项用于「翠」上部「羽」头等高频易带钩笔画）：
   * 只要底部出现明显向左上方回挑（left>=0.013 && up>=0.003）或较明显平左勾尾（left>=0.022 && up>=-0.002），即判定带钩违规
   */
  function hasAnyLeftHookStrict(pts) {
    const h = measureLeftUpHook(pts, 0.4);
    if (h.left >= 0.013 && h.up >= 0.003) return true;
    if (!pts || pts.length < 3 || h.lowestIdx < 0 || h.lowestIdx >= pts.length - 1) return false;
    const lx = pts[h.lowestIdx][0], ly = pts[h.lowestIdx][1];
    for (let i = h.lowestIdx + 1; i < pts.length; i++) {
      const l = lx - pts[i][0];
      const u = ly - pts[i][1];
      if (l >= 0.022 && u >= -0.002) return true;
    }
    // 兼顾部分儿童写成「带弯斜撇勾」：末段相对垂直段明显向左折弯
    if (h.lowestIdx >= 1) {
      const last = pts[pts.length - 1];
      const prev = pts[Math.max(0, pts.length - 2)];
      if (prev[0] - last[0] >= 0.018 && last[1] - prev[1] <= 0.008) return true;
    }
    return false;
  }

  /**
   * 从 Make Me a Hanzi 标准中线自动识别需要校验钩有无的竖向笔画：
   *   - 'shu_gou': 竖钩（如 招/排/球/凉/待/刚/划/水/才/可/东）
   *   - 'wan_gou': 弯钩（如 狂/狗/狐/子/家/手/厚/游）
   *   - 'plain_shu': 纯竖，禁止出钩（如 中/木/国/日/升/玩s3）
   */
  function classifyStdVertStroke(stdMedianPts) {
    const pts = normalizeMedian(stdMedianPts || []);
    const n = pts.length;
    if (n < 2) return null;
    const s = pts[0], e = pts[n - 1];
    let lowest = 0, maxR = -Infinity, minL = Infinity;
    for (let i = 0; i < n; i++) {
      if (pts[i][1] >= pts[lowest][1]) lowest = i;
      if (pts[i][0] > maxR) maxR = pts[i][0];
      if (pts[i][0] < minL) minL = pts[i][0];
    }
    const l = pts[lowest];
    const drop = l[1] - s[1];
    if (drop < 0.24) return null;

    // 1) 先判定纯竖（无钩）
    const endDx = Math.abs(e[0] - s[0]);
    if (maxR - minL <= 0.085 && endDx <= 0.08 && (e[1] - s[1]) >= 0.24) {
      const hookL = l[0] - e[0];
      const hookU = l[1] - e[1];
      if (lowest === n - 1 || (hookL <= 0.015 && hookU <= 0.015)) {
        return 'plain_shu';
      }
    }

    // 2) 再判定左上方出钩的竖钩 / 弯钩（排除 竖提/竖弯钩 向右出钩及 国/因 等横折末梢饰笔）
    if (n < 4 || lowest === 0 || lowest >= n - 1) return null;
    const hookL = l[0] - e[0];
    const hookU = l[1] - e[1];
    if (hookL < 0.072 || hookU < 0.025) return null;

    let preMaxR = -Infinity, preMaxRIdx = 0;
    for (let i = 0; i <= lowest; i++) {
      if (pts[i][0] > preMaxR) { preMaxR = pts[i][0]; preMaxRIdx = i; }
    }
    const preR = preMaxR - s[0];
    const preDropAtR = pts[preMaxRIdx][1] - s[1];
    const dx = l[0] - s[0];
    // 排除明显顶横折下的 横折钩（如 闹/闪/羽/功/耍）与宽幅横折（国/因）
    if (preR > 0.16 && preDropAtR < drop * 0.42) return null;
    if (dx > 0.18) return null;

    // 计算相对首尾连线的最大右凸弓度，区分 竖钩 vs 弯钩
    const clen = Math.hypot(dx, drop) || 1;
    let maxBow = 0;
    for (let i = 1; i < lowest; i++) {
      const t = Math.max(0, Math.min(1, ((pts[i][0] - s[0]) * dx + (pts[i][1] - s[1]) * drop) / (clen * clen)));
      const bow = pts[i][0] - (s[0] + t * dx);
      if (bow > maxBow) maxBow = bow;
    }
    if (preR <= 0.072 && maxBow < 0.058 && Math.abs(dx) < 0.08) return 'shu_gou';
    // 顶部起笔前段平直右走且有折角的是窄幅横折钩（如 放/旁/旅/散/明/船），排除 家 等起笔微小横顿的弯钩
    const topIdx = Math.min(lowest, Math.max(2, Math.floor(lowest * 0.25)));
    const topDx = pts[topIdx][0] - s[0];
    const topDy = pts[topIdx][1] - s[1];
    const startFlat = topDx > 0.06 && Math.abs(topDy) < topDx * 0.45 && preR > 0.09;
    return startFlat ? 'heng_zhe_gou_auto' : 'wan_gou';
  }

  /**
   * 针对儿童输入的 竖钩 / 弯钩 敏感度增强校验：
   * - 标准为 竖钩/弯钩（左上方出钩）但儿童没写出钩 → detail_error
   * - 标准为 纯竖（无钩）但儿童画出了左上方钩 → detail_error
   * 自动跳过已在 STROKE_DETAIL_RULES 显式配置的笔画，避免重复报错。
   */
  function applyAutoVertHookRules(targetChar, rawUserStrokes, targetData, canvasSize, res, mode) {
    if (!targetData || !Array.isArray(targetData.m) || !res || !res.stdStrokeReport) return;
    const cs = canvasSize || 280;
    const rawNorm = (rawUserStrokes || []).map(function (st) {
      return st.map(function (p) { return [p[0] / cs, p[1] / cs]; });
    });

    const explicitStd = new Set();
    const explicitRules = (targetChar && STROKE_DETAIL_RULES[targetChar]) || [];
    explicitRules.forEach(function (r) {
      if (typeof r.stdIndex === 'number') explicitStd.add(r.stdIndex);
      if (Array.isArray(r.pair)) r.pair.forEach(function (i) { explicitStd.add(i); });
    });

    const stdToUser = new Map();
    (res.userStrokeReport || []).forEach(function (ur) {
      // 跳过连笔/拆笔/倒插笔，避免在复合误差下误报钩错误
      if (!ur.stdIndices || ur.stdIndices.length !== 1 || ur.status === 'extra' || ur.status === 'reversed') return;
      const si = ur.stdIndices[0];
      if (!stdToUser.has(si)) stdToUser.set(si, ur.userIndex);
    });

    let added = 0;
    const flagAuto = function (si, tip) {
      const sr = res.stdStrokeReport.find(function (x) { return x.stdIndex === si; });
      if (sr && sr.status !== 'missing' && sr.status !== 'detail_error') {
        sr.status = 'detail_error';
        sr.detailTip = tip;
      }
      const ui = stdToUser.get(si);
      if (typeof ui === 'number' && res.userStrokeReport[ui] && res.userStrokeReport[ui].status !== 'detail_error') {
        res.userStrokeReport[ui].status = 'detail_error';
        res.userStrokeReport[ui].detailTip = tip;
      }
      res.stats.detailError = (res.stats.detailError || 0) + 1;
      res.summaryTips.unshift(tip);
      added++;
    };

    targetData.m.forEach(function (stdPts, si) {
      if (explicitStd.has(si)) return;
      const ui = stdToUser.get(si);
      if (typeof ui !== 'number' || !rawNorm[ui] || rawNorm[ui].length < 2) return;
      const kind = classifyStdVertStroke(stdPts);
      if (!kind) return;
      const uPts = rawNorm[ui];
      const h = measureLeftUpHook(uPts, kind === 'plain_shu' ? 0.55 : 0.45);
      const drop = Math.max(0.12, h.drop);

      if (kind === 'shu_gou' || kind === 'wan_gou' || kind === 'heng_zhe_gou_auto') {
        const reqL = Math.max(0.022, Math.min(0.036, drop * 0.055));
        const reqU = Math.max(0.008, Math.min(0.015, drop * 0.022));
        const reqFlatL = Math.max(0.036, Math.min(0.050, drop * 0.085));
        const hasClearHook = (h.left >= reqL && h.up >= reqU) || (h.left >= reqFlatL && h.up >= 0.004);
        if (!hasClearHook) {
          const label = kind === 'shu_gou' ? '竖钩' : (kind === 'wan_gou' ? '弯钩' : '横折钩');
          const hint = kind === 'wan_gou' ? '要先微弯再向左上方出钩哦！' : '结尾要向左上方出钩哦！';
          flagAuto(si, '🔎 笔画细节：第' + (si + 1) + '笔是「' + label + '」，' + hint);
        }
      } else if (kind === 'plain_shu') {
        const fL = Math.max(0.028, Math.min(0.036, drop * 0.05));
        const fU = Math.max(0.012, Math.min(0.018, drop * 0.024));
        const hasUnwantedHook = h.left >= fL && h.up >= fU;
        if (hasUnwantedHook) {
          flagAuto(si, '🔎 笔画细节：第' + (si + 1) + '笔是普通「竖」（无钩），结尾不要向左上方出钩哦！');
        }
      }
    });

    if (added > 0) {
      const shapeFirst = mode === 'shape_first';
      res.score = Math.max(0, res.score - added * (shapeFirst ? 3 : 12));
      if (!shapeFirst) res.passed = false;
      res.summaryTips = res.summaryTips.filter(function (v, i, arr) {
        return v !== '写得真棒！笔画、笔顺都超级标准！' && arr.indexOf(v) === i;
      });
    }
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

  function applyDetailRules(targetChar, rawUserStrokes, canvasSize, res, mode) {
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

    let extraPenalty = 0;
    let blockingDetailError = false;
    const flagStd = function (si, tip, penalty, isBlocking) {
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
      extraPenalty += (typeof penalty === 'number' ? penalty : 12);
      if (isBlocking) blockingDetailError = true;
      res.summaryTips.unshift(tip);
    };

    rules.forEach(function (rule) {
      if (rule.rule === 'require_hook_left' || rule.rule === 'forbid_hook_left' || rule.rule === 'forbid_hook_left_strict' || rule.rule === 'forbid_long_drop') {
        const ui = stdToUser.get(rule.stdIndex);
        if (typeof ui !== 'number' || !rawNorm[ui]) return;
        const pts = rawNorm[ui];
        if (rule.rule === 'require_hook_left' && !hasLeftUpHook(pts)) {
          flagStd(rule.stdIndex, rule.tip, rule.penalty, false);
        } else if (rule.rule === 'forbid_hook_left' && hasLeftUpHook(pts)) {
          flagStd(rule.stdIndex, rule.tip, rule.penalty, false);
        } else if (rule.rule === 'forbid_hook_left_strict' && hasAnyLeftHookStrict(pts)) {
          flagStd(rule.stdIndex, rule.tip, rule.penalty, true);
        } else if (rule.rule === 'forbid_long_drop' && verticalDropAfterCorner(pts) > 0.14) {
          flagStd(rule.stdIndex, rule.tip, rule.penalty, false);
        }
      } else if (rule.rule === 'shorter_than_next' && Array.isArray(rule.pair)) {
        const u0 = stdToUser.get(rule.pair[0]);
        const u1 = stdToUser.get(rule.pair[1]);
        if (typeof u0 !== 'number' || typeof u1 !== 'number') return;
        const l0 = polyLen(rawNorm[u0] || []);
        const l1 = polyLen(rawNorm[u1] || []);
        if (l1 > 0.05 && l0 >= l1 * 0.96) {
          flagStd(rule.pair[0], rule.tip, rule.penalty, true);
        }
      }
    });

    if (res.stats.detailError > 0) {
      const shapeFirst = mode === 'shape_first';
      res.score = Math.max(0, res.score - (shapeFirst ? Math.round(extraPenalty * 0.4) : extraPenalty));
      if (!shapeFirst || blockingDetailError) res.passed = false;
      res.summaryTips = res.summaryTips.filter(function (v, i, arr) {
        return v !== '写得真棒！笔画、笔顺都超级标准！' && arr.indexOf(v) === i;
      });
    }
  }

  /**
   * 3-Tier 结构与整体顺序校验（先看整体结构 → 再看整体顺序 → 最后看局部笔顺和笔画）
   */
  const ORDER_LABELS = {
    a_first: '先左后右',
    b_first: '先右后左',
    tb_a_first: '先上后下',
    tb_b_first: '先下后上',
    outer_first: '先外后内',
    inner_first: '先内后外',
    wrap_close_last: '先外后内再封口',
    free: '按笔顺书写',
    single: '按笔顺书写'
  };

  function getOrderLabel(st) {
    if (!st || st.t === 'single') return '按笔顺书写';
    if (st.t === 'tb') {
      if (st.o === 'a_first') return '先上后下';
      if (st.o === 'b_first') return '先下后上';
    }
    return ORDER_LABELS[st.o] || '按笔顺书写';
  }

  function shiftMediansGroup(medians, idxs, dx, dy) {
    const out = medians.map(function (st) { return st.slice(); });
    idxs.forEach(function (i) {
      if (!out[i]) return;
      out[i] = out[i].map(function (p) { return [p[0] + dx, p[1] + dy]; });
    });
    return out;
  }

  function centerOfMedians(medians, idxs) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    idxs.forEach(function (i) {
      (medians[i] || []).forEach(function (p) {
        if (p[0] < minX) minX = p[0];
        if (p[0] > maxX) maxX = p[0];
        if (p[1] < minY) minY = p[1];
        if (p[1] > maxY) maxY = p[1];
      });
    });
    if (!Number.isFinite(minX)) return { cx: 512, cy: 450, minX: 0, maxX: 1024, minY: 0, maxY: 900 };
    return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, minX: minX, maxX: maxX, minY: minY, maxY: maxY };
  }

  function buildSwappedMedians(medians, st) {
    if (!st || !Array.isArray(st.a) || !Array.isArray(st.b)) return null;
    if (st.t !== 'lr' && st.t !== 'tb') return null;
    const ca = centerOfMedians(medians, st.a);
    const cb = centerOfMedians(medians, st.b);
    let m1 = medians.map(function (s) { return s.slice(); });
    if (st.t === 'lr') {
      const dx = cb.cx - ca.cx;
      m1 = shiftMediansGroup(m1, st.a, dx, 0);
      m1 = shiftMediansGroup(m1, st.b, -dx, 0);
    } else {
      const dy = cb.cy - ca.cy;
      m1 = shiftMediansGroup(m1, st.a, 0, dy);
      m1 = shiftMediansGroup(m1, st.b, 0, -dy);
    }
    return m1;
  }

  function buildTransposedMedians(medians, st) {
    if (!st || !Array.isArray(st.a) || !Array.isArray(st.b)) return null;
    if (st.t !== 'lr' && st.t !== 'tb') return null;
    const ca = centerOfMedians(medians, st.a);
    const cb = centerOfMedians(medians, st.b);
    let m1 = medians.map(function (s) { return s.slice(); });
    if (st.t === 'lr') {
      // 假设儿童把左右结构写成了上下结构（左部在上、右部在下）
      m1 = shiftMediansGroup(m1, st.a, 512 - ca.cx, 660 - ca.cy);
      m1 = shiftMediansGroup(m1, st.b, 512 - cb.cx, 240 - cb.cy);
    } else {
      // 假设儿童把上下结构写成了左右结构（上部在左、下部在右）
      m1 = shiftMediansGroup(m1, st.a, 290 - ca.cx, 420 - ca.cy);
      m1 = shiftMediansGroup(m1, st.b, 730 - cb.cx, 420 - cb.cy);
    }
    return m1;
  }

  function userGroupBbox(rawNormStrokes, userIndices) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    userIndices.forEach(function (ui) {
      (rawNormStrokes[ui] || []).forEach(function (p) {
        if (p[0] < minX) minX = p[0];
        if (p[0] > maxX) maxX = p[0];
        if (p[1] < minY) minY = p[1];
        if (p[1] > maxY) maxY = p[1];
      });
    });
    if (!Number.isFinite(minX)) return null;
    return {
      minX: minX, maxX: maxX, minY: minY, maxY: maxY,
      cx: (minX + maxX) / 2, cy: (minY + maxY) / 2,
      w: Math.max(0.01, maxX - minX), h: Math.max(0.01, maxY - minY)
    };
  }

  function checkTiers(targetChar, rawUserStrokes, targetData, canvasSize, res, mode) {
    const st = targetData && targetData.st;
    const cs = canvasSize || 280;
    const rawNorm = (rawUserStrokes || []).map(function (s) {
      return s.map(function (p) { return [p[0] / cs, p[1] / cs]; });
    });

    if (!st || st.t === 'single' || !Array.isArray(st.a) || !Array.isArray(st.b)) {
      return {
        structure: {
          type: 'single',
          label: '独体字',
          passed: true,
          status: 'ok',
          tip: ''
        },
        globalOrder: {
          rule: 'single',
          label: '按笔顺书写',
          passed: true,
          status: 'ok',
          tip: ''
        },
        localDetail: {
          passed: res.passed,
          tips: res.summaryTips.slice()
        }
      };
    }

    const structLabel = st.l || (st.t === 'lr' ? '左右结构' : (st.t === 'tb' ? '上下结构' : (st.t === 'enclose' ? '全包围结构' : '半包围结构')));
    const orderLabel = getOrderLabel(st);
    const stdA = new Set(st.a);
    const stdB = new Set(st.b);
    const n = (targetData.m || []).length;

    const structureTier = {
      type: st.t,
      label: structLabel,
      passed: true,
      status: 'ok',
      tip: ''
    };
    const globalOrderTier = {
      rule: st.o || 'free',
      label: orderLabel,
      passed: true,
      status: 'ok',
      tip: ''
    };

    // --- 第一关：整体结构校验（先检测“左右/上下互换”和“结构方向错位”） ---
    const swappedM = buildSwappedMedians(targetData.m || [], st);
    const transposedM = buildTransposedMedians(targetData.m || [], st);
    const normalMatchedCount = (res.stdStrokeReport || []).filter(function (s) { return s.status !== 'missing'; }).length;

    if (swappedM && rawUserStrokes && rawUserStrokes.length >= Math.max(2, Math.floor(n * 0.6))) {
      const sr = evaluateSingle(rawUserStrokes, { s: targetData.s, m: swappedM }, cs);
      const swMatched = (sr.stdStrokeReport || []).filter(function (s) { return s.status !== 'missing'; }).length;
      if (swMatched >= Math.ceil(n * 0.7) && sr.avgCost < res.avgCost * 0.75 && (res.avgCost - sr.avgCost) >= 0.04) {
        structureTier.passed = false;
        structureTier.status = 'swapped';
        structureTier.tip = st.t === 'lr'
          ? '① 整体结构错：「' + (targetChar || '') + '」是左右结构，但你把左右部件的位置写反啦！'
          : '① 整体结构错：「' + (targetChar || '') + '」是上下结构，但你把上下部件的位置写反啦！';
        // 标记所有手写笔画为结构错位高亮（便于儿童一眼看清）
        (res.userStrokeReport || []).forEach(function (ur) {
          if (ur.status === 'ok' || ur.status === 'extra' || ur.status === 'order_wrong') ur.status = 'struct_error';
        });
        (res.stdStrokeReport || []).forEach(function (s) {
          s.status = 'struct_error';
        });
        // 结构写反时把该次匹配成本与实际得分清晰压低
        res.score = Math.max(0, Math.min(res.score, Math.round(sr.score * 0.55) - 10));
        res.passed = false;
      }
    }

    if (structureTier.passed && transposedM && rawUserStrokes && rawUserStrokes.length >= Math.max(2, Math.floor(n * 0.6))) {
      const tr = evaluateSingle(rawUserStrokes, { s: targetData.s, m: transposedM }, cs);
      const trMatched = (tr.stdStrokeReport || []).filter(function (s) { return s.status !== 'missing'; }).length;
      if (trMatched >= Math.ceil(n * 0.7) && tr.avgCost < res.avgCost * 0.72 && (res.avgCost - tr.avgCost) >= 0.05) {
        structureTier.passed = false;
        structureTier.status = 'wrong_orientation';
        structureTier.tip = st.t === 'lr'
          ? '① 整体结构错：「' + (targetChar || '') + '」是左右结构，不能上下叠在一起写哦！'
          : '① 整体结构错：「' + (targetChar || '') + '」是上下结构，不能左右并排写哦！';
        (res.userStrokeReport || []).forEach(function (ur) {
          if (ur.status === 'ok' || ur.status === 'extra' || ur.status === 'order_wrong') ur.status = 'struct_error';
        });
        (res.stdStrokeReport || []).forEach(function (s) {
          s.status = 'struct_error';
        });
        res.score = Math.max(0, Math.min(res.score, 40));
        res.passed = false;
      }
    }

    // 采集每个部件已匹配的儿童笔画索引（时间先后 = userIndex）
    const uIdxA = [];
    const uIdxB = [];
    (res.userStrokeReport || []).forEach(function (ur) {
      if (!ur.stdIndices || !ur.stdIndices.length || ur.status === 'extra') return;
      const inA = ur.stdIndices.some(function (si) { return stdA.has(si); });
      const inB = ur.stdIndices.some(function (si) { return stdB.has(si); });
      if (inA) uIdxA.push(ur.userIndex);
      if (inB) uIdxB.push(ur.userIndex);
    });

    // 若未触发互换/转置假说，再检查真实质心与包围框
    if (structureTier.passed && uIdxA.length >= 1 && uIdxB.length >= 1 && normalMatchedCount >= Math.ceil(n * 0.5)) {
      const boxA = userGroupBbox(rawNorm, uIdxA);
      const boxB = userGroupBbox(rawNorm, uIdxB);
      if (boxA && boxB) {
        const dx = boxB.cx - boxA.cx;
        const dy = boxB.cy - boxA.cy;
        if (st.t === 'lr') {
          if (boxA.cx > boxB.cx + 0.02) {
            structureTier.passed = false;
            structureTier.status = 'swapped';
            structureTier.tip = '① 整体结构错：「' + (targetChar || '') + '」是左右结构，但左右部件写反啦！';
          } else if (Math.abs(dy) > Math.abs(dx) * 1.15 && Math.abs(dy) > 0.14) {
            structureTier.passed = false;
            structureTier.status = 'wrong_orientation';
            structureTier.tip = '① 整体结构错：「' + (targetChar || '') + '」是左右结构，注意左右并排，不要写成上下哦！';
          }
        } else if (st.t === 'tb') {
          if (boxA.cy > boxB.cy + 0.02) {
            structureTier.passed = false;
            structureTier.status = 'swapped';
            structureTier.tip = '① 整体结构错：「' + (targetChar || '') + '」是上下结构，但上下部件写反啦！';
          } else if (Math.abs(dx) > Math.abs(dy) * 1.15 && Math.abs(dx) > 0.14) {
            structureTier.passed = false;
            structureTier.status = 'wrong_orientation';
            structureTier.tip = '① 整体结构错：「' + (targetChar || '') + '」是上下结构，注意上下对齐，不要写成左右哦！';
          }
        } else if (st.t === 'enclose' || st.t === 'half_enclose') {
          const pad = st.t === 'enclose' ? 0.05 : 0.10;
          const outOfBox = boxB.cx < boxA.minX - pad || boxB.cx > boxA.maxX + pad || boxB.cy < boxA.minY - pad || boxB.cy > boxA.maxY + pad;
          if (outOfBox) {
            structureTier.passed = false;
            structureTier.status = 'misplaced';
            structureTier.tip = '① 整体结构错：「' + (targetChar || '') + '」是' + structLabel + '，里面的部件跑到外面框外去啦！';
          }
        }
        if (!structureTier.passed) {
          res.score = Math.max(0, res.score - 25);
          res.passed = false;
        }
      }
    }

    // --- 第二关：整体书写顺序校验（先左后右 / 先上后下 / 先外后内 / 先内后外 / 先外后内再封口） ---
    if (structureTier.passed && uIdxA.length >= 1 && uIdxB.length >= 1) {
      const minA = Math.min.apply(null, uIdxA);
      const maxA = Math.max.apply(null, uIdxA);
      const minB = Math.min.apply(null, uIdxB);
      const maxB = Math.max.apply(null, uIdxB);

      const rule = st.o || 'free';
      if (rule === 'a_first' || rule === 'outer_first') {
        if (maxA > minB) {
          globalOrderTier.passed = false;
          if (minA > maxB) {
            globalOrderTier.status = 'reversed';
            globalOrderTier.tip = '② 整体顺序错：「' + (targetChar || '') + '」是' + structLabel + '，要「' + orderLabel + '」，你先写了' + (st.t === 'lr' ? '右边' : (st.t === 'tb' ? '下面' : '里面')) + '哦！';
          } else {
            globalOrderTier.status = 'interleaved';
            globalOrderTier.tip = '② 整体顺序错：「' + (targetChar || '') + '」是' + structLabel + '，要完整写完' + (st.t === 'lr' ? '左边再写右边' : (st.t === 'tb' ? '上面再写下面' : '外框再写里面')) + '，不要来回穿插写哦！';
          }
        }
      } else if (rule === 'b_first' || rule === 'inner_first') {
        if (maxB > minA) {
          globalOrderTier.passed = false;
          if (minB > maxA) {
            globalOrderTier.status = 'reversed';
            globalOrderTier.tip = '② 整体顺序错：「' + (targetChar || '') + '」是' + structLabel + '，要「' + orderLabel + '」，记住先写里面再写外面（如走之底）！';
          } else {
            globalOrderTier.status = 'interleaved';
            globalOrderTier.tip = '② 整体顺序错：「' + (targetChar || '') + '」要「' + orderLabel + '」，不要内外穿插着写哦！';
          }
        }
      } else if (rule === 'wrap_close_last' && st.a.length >= 2) {
        // 全包围（如 国/回/团/图）：末笔封口必须在内部部件写完之后！
        const closeStd = st.a[st.a.length - 1];
        const openStdSet = new Set(st.a.slice(0, -1));
        let closeUser = -1;
        const openUsers = [];
        (res.userStrokeReport || []).forEach(function (ur) {
          if (!ur.stdIndices || ur.status === 'extra') return;
          if (ur.stdIndices.indexOf(closeStd) >= 0) closeUser = ur.userIndex;
          if (ur.stdIndices.some(function (si) { return openStdSet.has(si); })) openUsers.push(ur.userIndex);
        });
        if (openUsers.length && Math.max.apply(null, openUsers) > minB) {
          globalOrderTier.passed = false;
          globalOrderTier.status = 'reversed';
          globalOrderTier.tip = '② 整体顺序错：「' + (targetChar || '') + '」是' + structLabel + '，要先写外框（不封口），再写里面！';
        } else if (closeUser !== -1 && closeUser < maxB) {
          globalOrderTier.passed = false;
          globalOrderTier.status = 'close_early';
          globalOrderTier.tip = '② 整体顺序错：「' + (targetChar || '') + '」是' + structLabel + '，要「先外后内再封口」，你太早封口啦！';
        }
      }

      if (!globalOrderTier.passed) {
        const shapeFirst = mode === 'shape_first';
        res.score = Math.max(0, res.score - (shapeFirst ? 5 : 15));
        if (!shapeFirst) res.passed = false;
        // 标记整体顺序错误涉及的逆序笔画
        const flagSet = (rule === 'a_first' || rule === 'outer_first') ? uIdxB.filter(function (i) { return i < maxA; }) :
          ((rule === 'b_first' || rule === 'inner_first') ? uIdxA.filter(function (i) { return i < maxB; }) : []);
        flagSet.forEach(function (ui) {
          if (res.userStrokeReport[ui] && res.userStrokeReport[ui].status === 'ok') {
            res.userStrokeReport[ui].status = 'order_wrong';
          }
        });
      }
    }

    // 整理第三关（局部笔顺与笔画）
    const rawLocalTips = (res.summaryTips || []).filter(function (v) {
      return v !== '写得真棒！笔画、笔顺都超级标准！';
    });
    const localPassed = structureTier.status !== 'swapped' && structureTier.status !== 'wrong_orientation'
      ? (res.stats.missing === 0 && res.stats.extra === 0 && res.stats.reversed === 0 && res.stats.orderWrong === 0 && res.stats.merged === 0 && res.stats.split === 0 && (res.stats.detailError || 0) === 0 && !res.wrongChar)
      : false;

    return {
      structure: structureTier,
      globalOrder: globalOrderTier,
      localDetail: {
        passed: localPassed,
        tips: rawLocalTips
      }
    };
  }

  /**
   * 综合评价入口（3 关层级诊断：整体结构 → 整体书写顺序 → 局部笔顺/笔画/错别字/细节）
   * @param {Array<Array<[number,number]>>} userStrokes
   * @param {Object} targetData  { s: strokes[], m: medians[], st?: structure }
   * @param {Object} opts { canvasSize, targetChar, rivals: [{ char, data }] }
   */
  function evaluate(userStrokes, targetData, opts) {
    const o = opts || {};
    const mode = o.mode === 'shape_first' ? 'shape_first' : 'strict';
    const res = evaluateSingle(userStrokes, targetData, o.canvasSize || 280, mode);
    let wrongChar = null;

    if (Array.isArray(o.rivals) && o.rivals.length && userStrokes && userStrokes.length) {
      let bestRival = null;
      for (let i = 0; i < o.rivals.length; i++) {
        const rv = o.rivals[i];
        if (!rv || !rv.data || rv.char === o.targetChar) continue;
        const rr = evaluateSingle(userStrokes, rv.data, o.canvasSize || 280, 'strict');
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
    applyDetailRules(o.targetChar, userStrokes, o.canvasSize || 280, res, mode);
    // 竖钩 / 弯钩 / 纯竖 有钩无钩敏感度自动增强校验（覆盖全词库）
    applyAutoVertHookRules(o.targetChar, userStrokes, targetData, o.canvasSize || 280, res, mode);
    res.wrongChar = wrongChar;

    // 3 关层级诊断（结构 → 整体顺序 → 局部细节）
    const tiers = checkTiers(o.targetChar, userStrokes, targetData, o.canvasSize || 280, res, mode);
    res.tiers = tiers;
    res.structureLabel = tiers.structure.label;
    res.mode = mode;

    // 严格按照「① 整体结构 → ② 整体顺序 → ③ 局部笔顺与笔画」重排诊断文案
    const orderedTips = [];
    if (!tiers.structure.passed && tiers.structure.tip) orderedTips.push(tiers.structure.tip);
    if (!tiers.globalOrder.passed && tiers.globalOrder.tip) orderedTips.push(tiers.globalOrder.tip);
    if (tiers.structure.passed || tiers.structure.status === 'misplaced') {
      tiers.localDetail.tips.forEach(function (t) { orderedTips.push(t); });
    }
    if (mode === 'shape_first' && res.passed && orderedTips.length > 0) {
      orderedTips.unshift('✅ 字形正确！笔顺/小细节稍加留意就更完美啦！');
    }
    if (!orderedTips.length) {
      orderedTips.push('三关全过！整体结构、书写顺序和局部笔画都很标准！');
    }
    res.summaryTips = orderedTips;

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
