/**
 * backend/test/handwriting.test.js — 模糊手写笔画与笔顺诊断引擎单元测试
 *
 * 覆盖：
 *   1. 标准书写 → passed=true, score>=90
 *   2. 笔顺颠倒（交换第1、2笔）→ 检出 order_wrong
 *   3. 连笔（将两笔合并为一笔）→ 检出 merged
 *   4. 拆笔（将横折钩/横折拆成两笔）→ 检出 split
 *   5. 漏笔（省略一笔）→ 检出 missing
 *   6. 倒插笔（横向笔画从右往左写）→ 检出 reversed
 *   7. 错别字（目标「未」却写成「末」）→ 检出 wrongChar.char === '末'
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const HW = require('../../shared/handwriting.js');
const ROOT = path.join(__dirname, '..', '..');
const SAMPLE = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'hanzi-sample-test.json'), 'utf8'));

const SIZE = 280;
function toCanvas(medianStroke) {
  return medianStroke.map(([mx, my]) => [(mx / 1024) * SIZE, ((900 - my) / 1024) * SIZE]);
}

function getStd(ch) {
  const d = SAMPLE[ch];
  assert.ok(d && d.m && d.m.length > 0, '缺少样本汉字: ' + ch);
  return d;
}

// 1. 标准书写
{
  const std = getStd('未');
  const u = std.m.map(toCanvas);
  const r = HW.evaluate(u, std, { canvasSize: SIZE, targetChar: '未', rivals: [{ char: '末', data: getStd('末') }] });
  assert.strictEqual(r.passed, true, '标准书写应通过: ' + JSON.stringify(r.stats));
  assert.ok(r.score >= 95, '标准书写应得高分: ' + r.score);
  assert.strictEqual(r.wrongChar, null);
  assert.strictEqual(r.stats.missing, 0);
  assert.strictEqual(r.stats.orderWrong, 0);
}

// 2. 笔顺颠倒（木：先写竖再写横）
{
  const std = getStd('木');
  const u = std.m.map(toCanvas);
  const swapped = [u[1], u[0], u[2], u[3]];
  const r = HW.evaluate(swapped, std, { canvasSize: SIZE, targetChar: '木' });
  assert.ok(r.stats.orderWrong >= 1, '应检出笔顺颠倒: ' + JSON.stringify(r.stats));
  assert.ok(r.stdStrokeReport.some((s) => s.status === 'order_wrong'));
}

// 3. 连笔（口：第 1 笔竖 + 第 2 笔横折连写成一笔）
{
  const std = getStd('口');
  const u = std.m.map(toCanvas);
  const merged = [u[0].concat(u[1]), u[2]];
  const r = HW.evaluate(merged, std, { canvasSize: SIZE, targetChar: '口' });
  assert.ok(r.stats.merged >= 1, '应检出连笔: ' + JSON.stringify(r.stats));
}

// 4. 拆笔（口：第 2 笔横折拆成横 + 竖两笔）
{
  const std = getStd('口');
  const u = std.m.map(toCanvas);
  const s1 = u[1];
  const mid = Math.max(1, Math.floor(s1.length / 2));
  const partA = s1.slice(0, mid + 1);
  const partB = s1.slice(mid);
  const split = [u[0], partA, partB, u[2]];
  const r = HW.evaluate(split, std, { canvasSize: SIZE, targetChar: '口' });
  assert.ok(r.stats.split >= 1, '应检出拆笔: ' + JSON.stringify(r.stats));
}

// 5. 漏笔（令：漏掉最后一笔点）
{
  const std = getStd('令');
  const u = std.m.slice(0, -1).map(toCanvas);
  const r = HW.evaluate(u, std, { canvasSize: SIZE, targetChar: '令' });
  assert.strictEqual(r.stats.missing, 1, '应检出漏笔 1 笔: ' + JSON.stringify(r.stats));
  assert.strictEqual(r.passed, false);
}

// 6. 倒插笔（未：第 1 笔横从右往左写）
{
  const std = getStd('未');
  const u = std.m.map(toCanvas);
  u[0] = u[0].slice().reverse();
  const r = HW.evaluate(u, std, { canvasSize: SIZE, targetChar: '未' });
  assert.ok(r.stats.reversed >= 1, '应检出倒插笔: ' + JSON.stringify(r.stats));
  assert.strictEqual(r.passed, false);
}

// 7. 错别字（目标「未」，却写成了「末」）
{
  const target = getStd('未');
  const rival = getStd('末');
  // 模拟在田字格里按「末」的真实位置与长短写（避免仅靠位置偏置）
  const u = rival.m.map(toCanvas);
  const r = HW.evaluate(u, target, {
    canvasSize: SIZE,
    targetChar: '未',
    rivals: [{ char: '末', data: rival }]
  });
  // 注意：未 vs 末 非常相近，只要分值更偏末或检出 wrongChar 均说明比对有效
  console.log('wrongChar check (未 vs 末): score=' + r.score + ', wrongChar=' + JSON.stringify(r.wrongChar));
  assert.ok(r.wrongChar && r.wrongChar.char === '末', '应检出同笔画形近错别字「末」: ' + JSON.stringify(r.wrongChar));
  const r2 = HW.evaluate(getStd('勺').m.map(toCanvas), getStd('勾'), {
    canvasSize: SIZE,
    targetChar: '勾',
    rivals: [{ char: '勺', data: getStd('勺') }]
  });
  assert.ok(r2.wrongChar && r2.wrongChar.char === '勺', '应检出错别字「勺」: ' + JSON.stringify(r2.wrongChar));
}

// 8. 笔画细节专项：「耍」上面「而」第 4 笔必须是横折钩，不能写成无钩横折
{
  const std = getStd('耍');
  const uOk = std.m.map(toCanvas);
  const rOk = HW.evaluate(uOk, std, { canvasSize: SIZE, targetChar: '耍' });
  assert.strictEqual(rOk.stats.detailError, 0, '标准「耍」不应误报细节错误: ' + JSON.stringify(rOk.summaryTips));
  assert.strictEqual(rOk.passed, true, '标准「耍」应通过: ' + JSON.stringify(rOk.stats));

  const uNoHook = std.m.map(toCanvas);
  // 去掉第 4 笔（索引 3）末尾向上左拐的钩，模拟无钩「横折」
  uNoHook[3] = uNoHook[3].slice(0, -2);
  const rBad = HW.evaluate(uNoHook, std, { canvasSize: SIZE, targetChar: '耍' });
  assert.ok(rBad.stats.detailError >= 1, '「耍」第4笔无钩应触发 detail_error: ' + JSON.stringify(rBad.stats));
  assert.strictEqual(rBad.passed, false);
  assert.ok(rBad.summaryTips.some((t) => t.includes('横折钩')));
}

// 9. 笔画细节专项：「翠」上面「羽」简化后不能有横折钩，第 1、4 笔都是横折
{
  const std = getStd('翠');
  const uOk = std.m.map(toCanvas);
  const rOk = HW.evaluate(uOk, std, { canvasSize: SIZE, targetChar: '翠' });
  assert.strictEqual(rOk.stats.detailError, 0, '标准「翠」不应误报细节错误: ' + JSON.stringify(rOk.summaryTips));
  assert.strictEqual(rOk.passed, true, '标准「翠」应通过: ' + JSON.stringify(rOk.stats));

  const uWithHook = std.m.map(toCanvas);
  // 在第 1 笔（索引 0）和第 4 笔（索引 3）末尾加上向左上方挑出的钩
  const addHook = (st) => {
    const last = st[st.length - 1];
    return st.concat([[last[0] - 12, last[1] - 10]]);
  };
  uWithHook[0] = addHook(uWithHook[0]);
  uWithHook[3] = addHook(uWithHook[3]);
  const rBad = HW.evaluate(uWithHook, std, { canvasSize: SIZE, targetChar: '翠' });
  assert.ok(rBad.stats.detailError >= 2, '「翠」第1、4笔带钩应触发 detail_error: ' + JSON.stringify(rBad.stats));
  assert.strictEqual(rBad.passed, false);
  assert.ok(rBad.summaryTips.some((t) => t.includes('不能带钩')));
}

// 10. 第一关：整体结构校验 — 左右结构写反（玩：元在左、王在右）
{
  const std = getStd('玩');
  assert.strictEqual(std.st.t, 'lr');
  const m = std.m;
  const cxOf = (idxs) => {
    let mn = 9999, mx = -9999;
    idxs.forEach((i) => m[i].forEach(([x]) => { if (x < mn) mn = x; if (x > mx) mx = x; }));
    return (mn + mx) / 2;
  };
  const dx = cxOf(std.st.b) - cxOf(std.st.a);
  const swapped = m.map((st, i) => {
    const shift = std.st.a.includes(i) ? dx : (std.st.b.includes(i) ? -dx : 0);
    return toCanvas(st.map(([x, y]) => [x + shift, y]));
  });
  const r = HW.evaluate(swapped, std, { canvasSize: SIZE, targetChar: '玩' });
  assert.strictEqual(r.tiers.structure.passed, false, '左右互换必须拦截整体结构错: ' + JSON.stringify(r.tiers));
  assert.strictEqual(r.tiers.structure.status, 'swapped');
  assert.strictEqual(r.passed, false);
  assert.ok(r.summaryTips[0].includes('① 整体结构错'), '第一条提示必须先讲整体结构: ' + JSON.stringify(r.summaryTips));
}

// 11. 第一关：整体结构校验 — 上下结构写反（耍：女在上、而在下）
{
  const std = getStd('耍');
  assert.strictEqual(std.st.t, 'tb');
  const m = std.m;
  const cyOf = (idxs) => {
    let mn = 9999, mx = -9999;
    idxs.forEach((i) => m[i].forEach(([, y]) => { if (y < mn) mn = y; if (y > mx) mx = y; }));
    return (mn + mx) / 2;
  };
  const dy = cyOf(std.st.b) - cyOf(std.st.a);
  const swapped = m.map((st, i) => {
    const shift = std.st.a.includes(i) ? dy : (std.st.b.includes(i) ? -dy : 0);
    return toCanvas(st.map(([x, y]) => [x, y + shift]));
  });
  const r = HW.evaluate(swapped, std, { canvasSize: SIZE, targetChar: '耍' });
  assert.strictEqual(r.tiers.structure.passed, false, '上下互换必须拦截整体结构错: ' + JSON.stringify(r.tiers));
  assert.strictEqual(r.tiers.structure.status, 'swapped');
  assert.strictEqual(r.passed, false);
}

// 12. 第一关：整体结构校验 — 左右结构误写成上下叠放（玩）
{
  const std = getStd('玩');
  const m = std.m;
  const cOf = (idxs) => {
    let x0 = 9999, x1 = -9999, y0 = 9999, y1 = -9999;
    idxs.forEach((i) => m[i].forEach(([x, y]) => { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }));
    return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
  };
  const ca = cOf(std.st.a), cb = cOf(std.st.b);
  const stacked = m.map((st, i) => {
    if (std.st.a.includes(i)) return toCanvas(st.map(([x, y]) => [x + (512 - ca.cx), y + (660 - ca.cy)]));
    if (std.st.b.includes(i)) return toCanvas(st.map(([x, y]) => [x + (512 - cb.cx), y + (240 - cb.cy)]));
    return toCanvas(st);
  });
  const r = HW.evaluate(stacked, std, { canvasSize: SIZE, targetChar: '玩' });
  assert.strictEqual(r.tiers.structure.passed, false, '左右写成上下必须拦截方向错位: ' + JSON.stringify(r.tiers));
  assert.strictEqual(r.tiers.structure.status, 'wrong_orientation');
  assert.strictEqual(r.passed, false);
}

// 13. 第二关：整体书写顺序 — 上下结构先写下面再写上面（耍：先女后而）
{
  const std = getStd('耍');
  const u = std.st.b.concat(std.st.a).map((i) => toCanvas(std.m[i]));
  const r = HW.evaluate(u, std, { canvasSize: SIZE, targetChar: '耍' });
  assert.strictEqual(r.tiers.structure.passed, true, '位置正确则整体结构应通过: ' + JSON.stringify(r.tiers));
  assert.strictEqual(r.tiers.globalOrder.passed, false, '先下后上必须拦截整体顺序错: ' + JSON.stringify(r.tiers));
  assert.strictEqual(r.tiers.globalOrder.status, 'reversed');
  assert.strictEqual(r.passed, false);
  assert.ok(r.summaryTips[0].includes('② 整体顺序错'));
}

// 14. 第二关：半包围先内后外（远：应先写元再写辶，测试先写辶再写元）
{
  const std = getStd('远');
  assert.strictEqual(std.st.t, 'half_enclose');
  assert.strictEqual(std.st.o, 'inner_first');
  const uOk = std.m.map(toCanvas);
  assert.strictEqual(HW.evaluate(uOk, std, { canvasSize: SIZE, targetChar: '远' }).passed, true);
  const uWrong = std.st.a.concat(std.st.b).map((i) => toCanvas(std.m[i])); // 先外(辶)后内(元)
  const r = HW.evaluate(uWrong, std, { canvasSize: SIZE, targetChar: '远' });
  assert.strictEqual(r.tiers.structure.passed, true);
  assert.strictEqual(r.tiers.globalOrder.passed, false, '「远」先写走之底必须拦截: ' + JSON.stringify(r.tiers));
}

// 15. 第二关：全包围先外后内再封口（国：太早封口）
{
  const std = getStd('国');
  assert.strictEqual(std.st.t, 'enclose');
  assert.strictEqual(std.st.o, 'wrap_close_last');
  const uOk = std.m.map(toCanvas);
  assert.strictEqual(HW.evaluate(uOk, std, { canvasSize: SIZE, targetChar: '国' }).passed, true);
  // 提前写封口笔（索引 7 放到索引 2）
  const closeEarlyOrder = [0, 1, 7, 2, 3, 4, 5, 6];
  const uEarly = closeEarlyOrder.map((i) => toCanvas(std.m[i]));
  const r = HW.evaluate(uEarly, std, { canvasSize: SIZE, targetChar: '国' });
  assert.strictEqual(r.tiers.structure.passed, true);
  assert.strictEqual(r.tiers.globalOrder.passed, false, '「国」太早封口必须拦截: ' + JSON.stringify(r.tiers));
  assert.strictEqual(r.tiers.globalOrder.status, 'close_early');
}

// 16. 竖钩敏感度（划 s6、招 s2）：去钩必须拦截，标准书写通过
{
  const bundleCode = fs.readFileSync(path.join(ROOT, 'docs', 'hanzi-data', 'bundle.js'), 'utf8');
  const BUNDLE = JSON.parse(bundleCode.match(/window\.HK_HANZI_DATA\s*=\s*(\{[\s\S]*\});?\s*$/)[1]);
  const stripHook = (st) => {
    let low = 0;
    for (let i = 1; i < st.length; i++) if (st[i][1] >= st[low][1]) low = i;
    return st.slice(0, Math.max(2, low + 1));
  };

  for (const [ch, idx] of [['划', 5], ['招', 1], ['球', 5], ['水', 0]]) {
    const std = BUNDLE[ch];
    const uOk = std.m.map(toCanvas);
    assert.strictEqual(HW.evaluate(uOk, std, { canvasSize: SIZE, targetChar: ch }).stats.detailError, 0, ch + ' 标准竖钩不应误报');
    const uNoHook = std.m.map(toCanvas);
    uNoHook[idx] = stripHook(uNoHook[idx]);
    const r = HW.evaluate(uNoHook, std, { canvasSize: SIZE, targetChar: ch });
    assert.strictEqual(r.passed, false, ch + ' 竖钩无钩必须拦截');
    assert.ok(r.stats.detailError >= 1 && r.summaryTips.some((t) => t.includes('竖钩')), ch + ' 应提示竖钩: ' + JSON.stringify(r.summaryTips));
  }

  // 17. 弯钩敏感度（狂 s2、狗 s2、子 s2、家 s6）：去钩必须拦截，标准书写通过
  for (const [ch, idx] of [['狂', 1], ['狗', 1], ['子', 1], ['家', 5]]) {
    const std = BUNDLE[ch];
    const uOk = std.m.map(toCanvas);
    assert.strictEqual(HW.evaluate(uOk, std, { canvasSize: SIZE, targetChar: ch }).stats.detailError, 0, ch + ' 标准弯钩不应误报');
    const uNoHook = std.m.map(toCanvas);
    uNoHook[idx] = stripHook(uNoHook[idx]);
    const r = HW.evaluate(uNoHook, std, { canvasSize: SIZE, targetChar: ch });
    assert.strictEqual(r.passed, false, ch + ' 弯钩无钩必须拦截');
    assert.ok(r.stats.detailError >= 1 && r.summaryTips.some((t) => t.includes('弯钩')), ch + ' 应提示弯钩: ' + JSON.stringify(r.summaryTips));
  }

  // 18. 纯竖禁止多余出钩（木 s2、玩 s3）：加钩必须拦截，微小抖动(3px/2px)仍通过
  const addHook = (st) => {
    const last = st[st.length - 1];
    return st.concat([[last[0] - 12, last[1] - 10]]);
  };
  for (const [ch, idx] of [['木', 1], ['玩', 2]]) {
    const std = BUNDLE[ch];
    const uWithHook = std.m.map(toCanvas);
    uWithHook[idx] = addHook(uWithHook[idx]);
    const r = HW.evaluate(uWithHook, std, { canvasSize: SIZE, targetChar: ch });
    assert.strictEqual(r.passed, false, ch + ' 纯竖加钩必须拦截');
    assert.ok(r.stats.detailError >= 1 && r.summaryTips.some((t) => t.includes('无钩')), ch + ' 应提示无钩: ' + JSON.stringify(r.summaryTips));

    const uJitter = std.m.map(toCanvas);
    const last = uJitter[idx][uJitter[idx].length - 1];
    uJitter[idx] = uJitter[idx].concat([[last[0] - 3, last[1] - 2]]);
    const rj = HW.evaluate(uJitter, std, { canvasSize: SIZE, targetChar: ch });
    assert.strictEqual(rj.passed, true, ch + ' 纯竖微小抖动不应误报');
    assert.strictEqual(rj.stats.detailError, 0);
  }

  // 19. 「翠」上部「羽」头严禁带钩（强化：即使微小左挑 [-6, -2] 或平左折勾 [-7, 0] 也必须拦截，单笔扣 16 分）
  {
    const std = BUNDLE['翠'];
    const uSmallHook = std.m.map(toCanvas);
    const l0 = uSmallHook[0][uSmallHook[0].length - 1];
    uSmallHook[0] = uSmallHook[0].concat([[l0[0] - 6, l0[1] - 2]]);
    const r1 = HW.evaluate(uSmallHook, std, { canvasSize: SIZE, targetChar: '翠' });
    assert.strictEqual(r1.passed, false, '「翠」第1笔微小左挑钩必须拦截');
    assert.ok(r1.stats.detailError >= 1 && r1.summaryTips.some((t) => t.includes('绝对不能带钩')));
    assert.ok(r1.score <= 84, '「翠」羽头带钩强化扣分应 >= 16: score=' + r1.score);

    const uFlatHook = std.m.map(toCanvas);
    const l3 = uFlatHook[3][uFlatHook[3].length - 1];
    uFlatHook[3] = uFlatHook[3].concat([[l3[0] - 7, l3[1]]]);
    const r2 = HW.evaluate(uFlatHook, std, { canvasSize: SIZE, targetChar: '翠' });
    assert.strictEqual(r2.passed, false, '「翠」第4笔平左勾尾必须拦截');
    assert.ok(r2.stats.detailError >= 1);
  }

  // 20. 对照字「羽」（羽毛）：标准带钩通过，去掉第 1 或第 4 笔钩必须拦截
  {
    const std = BUNDLE['羽'];
    const uOk = std.m.map(toCanvas);
    assert.strictEqual(HW.evaluate(uOk, std, { canvasSize: SIZE, targetChar: '羽' }).passed, true, '标准「羽」应通过');
    const uNoHook = std.m.map(toCanvas);
    uNoHook[0] = stripHook(uNoHook[0]);
    const r = HW.evaluate(uNoHook, std, { canvasSize: SIZE, targetChar: '羽' });
    assert.strictEqual(r.passed, false, '「羽」第1笔无钩必须拦截');
    assert.ok(r.stats.detailError >= 1 && r.summaryTips.some((t) => t.includes('横折钩')));
  }

  // 21. 12.24 扫描件真实易混错字（捕捉: 捉->提，除夕: 除->涂，贝壳: 壳->贡）
  {
    for (const [target, wrong] of [['捉', '提'], ['除', '涂'], ['壳', '贡']]) {
      assert.ok(BUNDLE[target] && BUNDLE[wrong], 'bundle 必须包含 ' + target + ' 与 ' + wrong);
      const r = HW.evaluate(BUNDLE[wrong].m.map(toCanvas), BUNDLE[target], {
        canvasSize: SIZE,
        targetChar: target,
        rivals: [{ char: wrong, data: BUNDLE[wrong] }]
      });
      assert.ok(r.wrongChar && r.wrongChar.char === wrong, target + ' 写成 ' + wrong + ' 必须检出 wrongChar: ' + JSON.stringify(r.wrongChar));
    }
  }
  // 22. 字形优先模式（mode: 'shape_first'）：笔顺/顺序/竖钩小细节放宽但温和提示，错别字/整体结构/漏笔仍严格拦截
  {
    const stdMu = BUNDLE['木'];
    const uMuSwap = stdMu.m.map(toCanvas);
    const swappedMu = [uMuSwap[1], uMuSwap[0], uMuSwap[2], uMuSwap[3]];
    const rMu = HW.evaluate(swappedMu, stdMu, { canvasSize: SIZE, targetChar: '木', mode: 'shape_first' });
    assert.strictEqual(rMu.passed, true, 'shape_first 下「木」笔顺颠倒应通过: ' + JSON.stringify(rMu.stats));
    assert.ok(rMu.score >= 85, 'shape_first 下「木」笔顺颠倒应高分: ' + rMu.score);

    const stdShua = BUNDLE['耍'];
    const uShuaRev = stdShua.st.b.concat(stdShua.st.a).map((i) => toCanvas(stdShua.m[i]));
    const rShua = HW.evaluate(uShuaRev, stdShua, { canvasSize: SIZE, targetChar: '耍', mode: 'shape_first' });
    assert.strictEqual(rShua.passed, true, 'shape_first 下「耍」整体顺序颠倒应通过: ' + JSON.stringify(rShua.tiers));
    assert.ok(rShua.score >= 85, 'shape_first 下「耍」整体顺序颠倒应高分: ' + rShua.score);

    const stdZhao = BUNDLE['招'];
    const uZhaoNoHook = stdZhao.m.map(toCanvas);
    uZhaoNoHook[1] = stripHook(uZhaoNoHook[1]);
    const rZhao = HW.evaluate(uZhaoNoHook, stdZhao, { canvasSize: SIZE, targetChar: '招', mode: 'shape_first' });
    assert.strictEqual(rZhao.passed, true, 'shape_first 下「招」竖钩未出钩应通过');
    assert.ok(rZhao.summaryTips.some((t) => t.includes('字形正确')), '应附温和鼓励提示');

    // 核心字形错误仍必须严格拦截
    const rWrong = HW.evaluate(getStd('末').m.map(toCanvas), getStd('未'), {
      canvasSize: SIZE, targetChar: '未', rivals: [{ char: '末', data: getStd('末') }], mode: 'shape_first'
    });
    assert.strictEqual(rWrong.passed, false, 'shape_first 下错别字「未/末」仍须拦截');

    const stdWan = getStd('玩');
    const cxOf = (idxs) => {
      let mn = 9999, mx = -9999;
      idxs.forEach((i) => stdWan.m[i].forEach(([x]) => { if (x < mn) mn = x; if (x > mx) mx = x; }));
      return (mn + mx) / 2;
    };
    const dx = cxOf(stdWan.st.b) - cxOf(stdWan.st.a);
    const wanSwapped = stdWan.m.map((st, i) => toCanvas(st.map(([x, y]) => [x + (stdWan.st.a.includes(i) ? dx : (stdWan.st.b.includes(i) ? -dx : 0)), y])));
    const rStruct = HW.evaluate(wanSwapped, stdWan, { canvasSize: SIZE, targetChar: '玩', mode: 'shape_first' });
    assert.strictEqual(rStruct.passed, false, 'shape_first 下左右结构写反仍须拦截');

    const stdLing = getStd('令');
    const rMiss = HW.evaluate(stdLing.m.slice(0, -1).map(toCanvas), stdLing, { canvasSize: SIZE, targetChar: '令', mode: 'shape_first' });
    assert.strictEqual(rMiss.passed, false, 'shape_first 下漏笔仍须拦截');
  }
}

console.log('handwriting.test: ALL PASS');
