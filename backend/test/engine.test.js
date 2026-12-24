/**
 * backend/test/engine.test.js — shared/engine.js 单元测试（零依赖，仅用 Node assert）
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const HK = require('../../shared/engine.js');

const ROOT = path.join(__dirname, '..', '..');
const items = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'items.json'), 'utf8'));
const daysPlanData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'days-plan.json'), 'utf8'));

const itemMap = Object.fromEntries(items.map((x) => [x.id, x]));

const engine = HK.createEngine({
  items,
  daysPlan: daysPlanData.days,
  drawMilestones: daysPlanData.drawMilestones,
  prizes: daysPlanData.prizes
});

// 1. 家庭码字符集与校验（不含 0/O/1/I）
for (let i = 0; i < 200; i++) {
  const code = HK.generateFamCode();
  assert.strictEqual(code.length, 6, '家庭码应为 6 位');
  assert.ok(!/[0O1I]/.test(code), '家庭码不可含易混字符 0/O/1/I: ' + code);
  assert.strictEqual(HK.normalizeFamCode(' ' + code.toLowerCase() + ' '), code);
}
assert.strictEqual(HK.normalizeFamCode('ab'), '');
assert.strictEqual(HK.normalizeFamCode('ab@12'), '');
assert.strictEqual(HK.normalizeFamCode('abc123'), 'ABC123');

// 2. gradeTrap
const t1 = itemMap.t1; // 线
assert.strictEqual(HK.gradeTrap(t1, '戋').ok, true);
assert.strictEqual(HK.gradeTrap(t1, '戈').ok, false);
assert.strictEqual(HK.gradeTrap(t1, { g: '戋', ok: true }).ok, true);
assert.strictEqual(HK.gradeTrap(t1, { g: '戈', ok: false }).ok, false);

// 3. gradePhonetic — 3 分支 × 4 方向
for (const id of ['p1', 'p5', 'p9', 'p12']) { // left, right, top, bottom
  const p = itemMap[id];
  const wrongPos = p.pos === 'left' ? 'right' : 'left';
  const wrongRad = p.choices.find((c) => c !== p.radical);

  const rOk = HK.gradePhonetic(p, p.radical, p.pos);
  assert.strictEqual(rOk.status, 'correct');
  assert.strictEqual(rOk.ok, true);

  const rPos = HK.gradePhonetic(p, p.radical, wrongPos);
  assert.strictEqual(rPos.status, 'wrong_pos');
  assert.strictEqual(rPos.ok, false);
  assert.strictEqual(rPos.feedback, '偏旁选对啦，但位置不对哦，换个方向摆摆看！');

  const rRad = HK.gradePhonetic(p, wrongRad, p.pos);
  assert.strictEqual(rRad.status, 'wrong_radical');
  assert.strictEqual(rRad.ok, false);
  assert.ok(rRad.voice.length > 0);
}

// 4. gradeMorph — 5 分支
const m1 = itemMap.m1; // 鸣: lr 口+鸟, comboMap lr:甲+鸟 -> 鸭
const m3 = itemMap.m3; // 霜: tb 雨+相, comboMap tb:雨+彐 -> 雪
const m7 = itemMap.m7; // 胃: tb 田+月, comboMap tb:田+力 -> 男

assert.strictEqual(HK.gradeMorph(m1, 'lr', ['口', '鸟']).status, 'correct');
assert.strictEqual(HK.gradeMorph(m1, 'lr', ['甲', '鸟']).status, 'wrong_char');
assert.strictEqual(HK.gradeMorph(m1, 'lr', ['甲', '鸟']).formed, '鸭');
assert.strictEqual(HK.gradeMorph(m3, 'tb', ['雨', '彐']).formed, '雪');
assert.strictEqual(HK.gradeMorph(m7, 'tb', ['田', '力']).formed, '男');
assert.strictEqual(HK.gradeMorph(m1, 'tb', ['口', '鸟']).status, 'wrong_layout');
assert.strictEqual(HK.gradeMorph(m1, 'lr', ['鸟', '口']).status, 'swapped');
assert.strictEqual(HK.gradeMorph(m1, 'lr', ['甲', '口']).status, 'invalid');

// 5. 10 天打卡里程碑 [2, 5, 9] 与 Lucky Draw 资格流转
let st = engine.defaultState();
assert.strictEqual(engine.getDaysToNextDraw(st), 2);
assert.strictEqual(engine.getPendingDraws(st), 0);

function completeDay(day, nowBase) {
  st.currentDay = day;
  const ids = engine.getDayIds(day);
  let lastRes;
  ids.forEach((id, i) => {
    lastRes = engine.markItemSolved(st, id, nowBase + i * 100);
    st = lastRes.state;
  });
  return lastRes;
}

// 完成 Day 1
let res = completeDay(1, 1000);
assert.strictEqual(res.justCompletedDay, true);
assert.strictEqual(res.justUnlockedDraw, false);
assert.strictEqual(engine.getDaysToNextDraw(st), 1);
assert.strictEqual(st.stars, 6);

// 完成 Day 2 -> 解锁第 1 次抽奖
res = completeDay(2, 2000);
assert.strictEqual(res.justCompletedDay, true);
assert.strictEqual(res.justUnlockedDraw, true);
assert.strictEqual(engine.getUnlockedDraws(st), 1);
assert.strictEqual(engine.getPendingDraws(st), 1);

// 抽走签字笔
st = engine.applyDrawWin(st, 'pen', '2026-12-24T10:00:00.000Z');
assert.strictEqual(engine.getPendingDraws(st), 0);
assert.deepStrictEqual(st.remainingPrizes, ['ruler', 'agate']);
assert.strictEqual(engine.getDaysToNextDraw(st), 3);

// 重复调用 applyDrawWin 不得重复消耗
const stDup = engine.applyDrawWin(st, 'ruler', '2026-12-24T10:01:00.000Z');
assert.strictEqual(stDup.wonPrizes.length, 1);

// 完成 Day 3, 4, 5 -> 解锁第 2 次抽奖
completeDay(3, 3000);
completeDay(4, 4000);
res = completeDay(5, 5000);
assert.strictEqual(res.justUnlockedDraw, true);
assert.strictEqual(engine.getDaysToNextDraw(st), 4);
st = engine.applyDrawWin(st, 'ruler', '2026-12-25T10:00:00.000Z');
assert.deepStrictEqual(st.remainingPrizes, ['agate']);

// 完成 Day 6, 7, 8, 9 -> 解锁第 3 次抽奖
completeDay(6, 6000);
completeDay(7, 7000);
completeDay(8, 8000);
res = completeDay(9, 9000);
assert.strictEqual(res.justUnlockedDraw, true);
st = engine.applyDrawWin(st, 'agate', '2026-12-26T10:00:00.000Z');
assert.deepStrictEqual(st.remainingPrizes, []);
assert.strictEqual(engine.getPendingDraws(st), 0);
assert.strictEqual(engine.getDaysToNextDraw(st), 0);

// 完成 Day 10
res = completeDay(10, 10000);
assert.strictEqual(st.completedDays.length, 10);
assert.strictEqual(st.solvedIds.length, 30);
assert.strictEqual(st.stars, 60);

// 6. mergeStates 跨设备并集合并（防重复抽奖、防丢进度）
const devA = {
  currentDay: 4,
  qIndex: 1,
  solvedIds: ['t1', 'p1', 'm1', 't2', 'p5', 'm3'],
  completedDays: [1, 2],
  remainingPrizes: ['pen', 'ruler', 'agate'], // 故意模拟旧缓存未更新
  wonPrizes: [{ id: 'pen', milestone: 2, wonAt: '2026-12-24T09:00:00.000Z' }],
  stars: 12,
  updatedAt: 5000
};
const devB = {
  currentDay: 6,
  qIndex: 2,
  solvedIds: ['t1', 't3', 'p9', 'm4'],
  completedDays: [3],
  remainingPrizes: ['pen', 'agate'], // 旧缓存不含 ruler? 仍应由 wonPrizes 重算
  wonPrizes: [
    { id: 'pen', milestone: 2, wonAt: '2026-12-24T08:00:00.000Z' }, // 更早 wonAt
    { id: 'ruler', milestone: 5, wonAt: '2026-12-25T12:00:00.000Z' }
  ],
  stars: 10,
  updatedAt: 9000
};
const merged = HK.mergeStates(devA, devB, daysPlanData.prizes);
assert.strictEqual(merged.currentDay, 6, 'currentDay 应取 updatedAt 较新一端');
assert.strictEqual(merged.qIndex, 2, 'qIndex 应取 updatedAt 较新一端');
assert.deepStrictEqual(merged.completedDays, [1, 2, 3], 'completedDays 应为升序并集');
assert.strictEqual(merged.solvedIds.length, 9, 'solvedIds 应为去重并集');
assert.strictEqual(merged.stars, 18, 'stars 应不低于 solvedIds.length * 2');
assert.deepStrictEqual(merged.remainingPrizes, ['agate'], 'remainingPrizes 必须由 PRIZES - wonPrizes 重算');
assert.strictEqual(merged.wonPrizes.length, 2, 'wonPrizes 必须按 id 去重');
const penEntry = merged.wonPrizes.find((w) => w.id === 'pen');
assert.strictEqual(penEntry.wonAt, '2026-12-24T08:00:00.000Z', 'wonPrizes 同 id 应保留最早 wonAt');
assert.strictEqual(merged.updatedAt, 9000);

console.log('engine.test: ALL PASS');
