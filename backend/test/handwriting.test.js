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

console.log('handwriting.test: ALL PASS');
