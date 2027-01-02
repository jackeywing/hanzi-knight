/**
 * backend/test/engine.test.js — shared/engine.js 单元测试 + 60 轮全库抽样统计验收
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const HK = require('../../shared/engine.js');

const ROOT = path.join(__dirname, '..', '..');
const items = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'items.json'), 'utf8'));
const daysPlanData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'days-plan.json'), 'utf8'));
const lexicon = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'lexicon.json'), 'utf8'));
const feedback = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'feedback.json'), 'utf8'));

const itemMap = Object.fromEntries(items.map((x) => [x.id, x]));

const engine = HK.createEngine({
  items,
  daysPlan: daysPlanData.days,
  scopedDays: daysPlanData.scopedDays,
  drawMilestones: daysPlanData.drawMilestones,
  prizes: daysPlanData.prizes,
  lexicon,
  feedback
});

// 确定性伪随机数发生器（确保统计测试可复现）
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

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
const t1 = itemMap.t1;
assert.strictEqual(HK.gradeTrap(t1, '戋').ok, true);
assert.strictEqual(HK.gradeTrap(t1, '戈').ok, false);
assert.strictEqual(HK.gradeTrap(t1, { g: '戋', ok: true }).ok, true);
assert.strictEqual(HK.gradeTrap(t1, { g: '戈', ok: false }).ok, false);

// 3. gradePhonetic — 3 分支 × 4 方向
for (const id of ['p1', 'p5', 'p9', 'p12']) {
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
const m1 = itemMap.m1;
const m3 = itemMap.m3;
const m7 = itemMap.m7;
assert.strictEqual(HK.gradeMorph(m1, 'lr', ['口', '鸟']).status, 'correct');
assert.strictEqual(HK.gradeMorph(m1, 'lr', ['甲', '鸟']).formed, '鸭');
assert.strictEqual(HK.gradeMorph(m3, 'tb', ['雨', '彐']).formed, '雪');
assert.strictEqual(HK.gradeMorph(m7, 'tb', ['田', '力']).formed, '男');
assert.strictEqual(HK.gradeMorph(m1, 'tb', ['口', '鸟']).status, 'wrong_layout');
assert.strictEqual(HK.gradeMorph(m1, 'lr', ['鸟', '口']).status, 'swapped');
assert.strictEqual(HK.gradeMorph(m1, 'lr', ['甲', '口']).status, 'invalid');

// 5. gradeCloze
const sampleEntry = lexicon.find((x) => x.word === '山坡');
const clozeCard = HK.buildClozeItem(sampleEntry, mulberry32(42));
assert.strictEqual(clozeCard.mode, 'cloze');
assert.strictEqual(clozeCard.before, '山');
assert.strictEqual(clozeCard.after, '');
assert.strictEqual(clozeCard.char, '坡');
assert.strictEqual(clozeCard.choices.length, 4);
assert.strictEqual(HK.gradeCloze(clozeCard, '坡').ok, true);
assert.strictEqual(HK.gradeCloze(clozeCard, '披').ok, false);

// 6. recordWordFeedback（答错入错词池、答对立即移出、窗口上限 24）
let fbState = engine.defaultState();
fbState = engine.recordWordFeedback(fbState, '山坡', false, 3500, 100);
assert.deepStrictEqual(fbState.missWords, ['山坡']);
assert.strictEqual(fbState.wordStats['山坡'].err, 1);
fbState = engine.recordWordFeedback(fbState, '山坡', true, 1200, 200);
assert.deepStrictEqual(fbState.missWords, [], '答对后应立即从 missWords 移出');
assert.strictEqual(fbState.wordStats['山坡'].ok, 1);
assert.strictEqual(fbState.wordStats['山坡'].lastMs, 1200);
for (let i = 0; i < 30; i++) {
  fbState = engine.recordWordFeedback(fbState, '词' + i, true, 1000, 300 + i);
}
assert.strictEqual(fbState.recentWords.length, 24, 'recentWords 窗口上限必须为 24');

// 7. 60 轮抽样统计验收（7A: 当前 activeLessons 范围 75 词; 7B: 全库 352 词）
{
  const scopeInfo = engine.getScopeInfo();
  const activeSet = scopeInfo.activeLessons ? new Set(scopeInfo.activeLessons.map(String)) : null;
  if (activeSet) {
    const expectedCount = lexicon.filter((e) => (e.lessons || [e.lesson]).some((l) => activeSet.has(String(l)))).length;
    assert.strictEqual(scopeInfo.activeCount, expectedCount, '范围词数应与 lexicon 一致');
    const scopeKey = scopeInfo.activeLessons.join(',');
    if (daysPlanData.scopedDays && Array.isArray(daysPlanData.scopedDays[scopeKey])) {
      const dp = engine.getDaysPlan();
      assert.strictEqual(dp.length, 10, 'scoped 每日必做必须为 10 天');
      let dayOutOfScope = 0;
      for (let d = 0; d < dp.length; d++) {
        for (const id of dp[d]) {
          const matched = lexicon.filter((e) => (e.curatedItemIds || []).includes(id));
          const ls = matched.flatMap((e) => (e.lessons || [e.lesson]).map(String));
          if (!ls.some((l) => activeSet.has(l))) dayOutOfScope++;
        }
      }
      assert.strictEqual(dayOutOfScope, 0, '每日必做 10 天内不可出现超范围课次的题');
    }
  }

  const rng = mulberry32(20261224);
  let simState = engine.defaultState();
  const rounds = [];
  const uniqueWords = new Set();
  let outOfScope = 0;

  for (let r = 0; r < 60; r++) {
    const cards = engine.pickAdventureRound(simState, 8, rng);
    assert.strictEqual(cards.length, 8, '每轮必须抽满 8 题');
    const rWords = new Set();
    const rChars = new Set();
    for (const c of cards) {
      assert.ok(!rWords.has(c.word), `第 ${r + 1} 轮出现重词: ${c.word}`);
      assert.ok(!rChars.has(c.char), `第 ${r + 1} 轮出现重字: ${c.char}`);
      if (activeSet) {
        const ls = c.lessons || [c.lesson];
        if (!ls.some((l) => activeSet.has(String(l)))) outOfScope++;
      }
      rWords.add(c.word);
      rChars.add(c.char);
      uniqueWords.add(c.word);
      simState = engine.recordWordFeedback(simState, c.word, true, 2000, 1000 + r * 100);
    }
    rounds.push(cards.map((c) => c.word));
  }

  assert.strictEqual(outOfScope, 0, 'activeLessons 范围内抽题不可越界');
  const overlaps = rounds.slice(1).map((r, i) => {
    const prev = new Set(rounds[i]);
    return r.filter((w) => prev.has(w)).length;
  });
  const avgOverlap = overlaps.reduce((a, b) => a + b, 0) / overlaps.length;
  const maxOverlap = (activeSet && scopeInfo.activeCount <= 50) ? 1.5 : 1.0;
  assert.ok(avgOverlap < maxOverlap, `相邻两轮平均重合过高: ${avgOverlap.toFixed(3)}/8`);
  const minUnique = activeSet ? Math.min(40, scopeInfo.activeCount) : 150;
  assert.ok(uniqueWords.size >= minUnique, `60 轮覆盖不同词数过低: ${uniqueWords.size}`);

  // 对照组 A：missWords 加权显著高于基线
  const testWord = '学校';
  const countHits = (withMiss) => {
    const crng = mulberry32(999);
    const baseState = engine.defaultState();
    if (withMiss) baseState.missWords = [testWord];
    let hits = 0;
    for (let r = 0; r < 60; r++) {
      const cards = engine.pickAdventureRound(baseState, 8, crng);
      if (cards.some((c) => c.word === testWord)) hits++;
    }
    return hits;
  };
  const baseHits = countHits(false);
  const missHits = countHits(true);
  assert.ok(missHits > baseHits, `missWords 加权对照组未生效: miss=${missHits}, base=${baseHits}`);

  // 对照组 B：muted 词 60 轮命中 === 0
  const mutedWord = '山坡';
  const mutedFeedback = JSON.parse(JSON.stringify(feedback));
  mutedFeedback.wordOverrides.push({ word: mutedWord, weight: 1.0, pinned: false, muted: true });
  const mutedEngine = HK.createEngine({
    items,
    daysPlan: daysPlanData.days,
    drawMilestones: daysPlanData.drawMilestones,
    prizes: daysPlanData.prizes,
    lexicon,
    feedback: mutedFeedback
  });
  const mrng = mulberry32(777);
  let mutedHits = 0;
  for (let r = 0; r < 60; r++) {
    const cards = mutedEngine.pickAdventureRound(mutedEngine.defaultState(), 8, mrng);
    if (cards.some((c) => c.word === mutedWord)) mutedHits++;
  }
  assert.strictEqual(mutedHits, 0, 'muted 词在 60 轮内必须 0 命中');

  // 7B：全库无限制（activeLessons: null）60 轮验收
  const fullEngine = HK.createEngine({
    items,
    daysPlan: daysPlanData.days,
    drawMilestones: daysPlanData.drawMilestones,
    prizes: daysPlanData.prizes,
    lexicon,
    feedback: Object.assign({}, feedback, { activeLessons: null })
  });
  const frng = mulberry32(20261224);
  let fState = fullEngine.defaultState();
  const fRounds = [];
  const fUnique = new Set();
  for (let r = 0; r < 60; r++) {
    const cards = fullEngine.pickAdventureRound(fState, 8, frng);
    cards.forEach((c) => {
      fUnique.add(c.word);
      fState = fullEngine.recordWordFeedback(fState, c.word, true, 2000, 1000 + r * 100);
    });
    fRounds.push(cards.map((c) => c.word));
  }
  const fOverlaps = fRounds.slice(1).map((r, i) => {
    const prev = new Set(fRounds[i]);
    return r.filter((w) => prev.has(w)).length;
  });
  const fAvgOverlap = fOverlaps.reduce((a, b) => a + b, 0) / fOverlaps.length;
  assert.ok(fAvgOverlap < 1.0, `全库相邻两轮平均重合过高: ${fAvgOverlap.toFixed(3)}/8`);
  assert.ok(fUnique.size >= 150, `全库 60 轮覆盖不同词数过低: ${fUnique.size}`);

  console.log(
    '60-round scoped simulation: uniqueWords=' + uniqueWords.size + '/' + scopeInfo.activeCount
    + ', outOfScope=' + outOfScope
    + ', avgAdjOverlap=' + avgOverlap.toFixed(3) + '/8'
    + ', missBoost(' + testWord + '): ' + baseHits + ' -> ' + missHits
    + ', mutedHits=' + mutedHits
  );
  console.log(
    '60-round full simulation: uniqueWords=' + fUnique.size + '/' + lexicon.length
    + ', avgAdjOverlap=' + fAvgOverlap.toFixed(3) + '/8'
  );
}

// 8. 10 天打卡里程碑 [2, 5, 9] 与 Lucky Draw 资格流转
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

let res = completeDay(1, 1000);
assert.strictEqual(res.justCompletedDay, true);
assert.strictEqual(res.justUnlockedDraw, false);
assert.strictEqual(engine.getDaysToNextDraw(st), 1);
assert.strictEqual(st.stars, 6);

res = completeDay(2, 2000);
assert.strictEqual(res.justUnlockedDraw, true);
st = engine.applyDrawWin(st, 'pen', '2026-12-24T10:00:00.000Z');
assert.strictEqual(engine.getPendingDraws(st), 0);
assert.deepStrictEqual(st.remainingPrizes, ['ruler', 'agate']);
assert.strictEqual(engine.getDaysToNextDraw(st), 3);

const stDup = engine.applyDrawWin(st, 'ruler', '2026-12-24T10:01:00.000Z');
assert.strictEqual(stDup.wonPrizes.length, 1);

completeDay(3, 3000);
completeDay(4, 4000);
res = completeDay(5, 5000);
assert.strictEqual(res.justUnlockedDraw, true);
assert.strictEqual(engine.getDaysToNextDraw(st), 4);
st = engine.applyDrawWin(st, 'ruler', '2026-12-25T10:00:00.000Z');
assert.deepStrictEqual(st.remainingPrizes, ['agate']);

completeDay(6, 6000);
completeDay(7, 7000);
completeDay(8, 8000);
res = completeDay(9, 9000);
assert.strictEqual(res.justUnlockedDraw, true);
st = engine.applyDrawWin(st, 'agate', '2026-12-26T10:00:00.000Z');
assert.deepStrictEqual(st.remainingPrizes, []);
assert.strictEqual(engine.getDaysToNextDraw(st), 0);

completeDay(10, 10000);
assert.strictEqual(st.completedDays.length, 10);
assert.strictEqual(st.solvedIds.length, 30);
assert.strictEqual(st.stars, 60);

// 9. mergeStates 跨设备并集合并（含 wordStats / missWords / recentWords / adventureRounds）
const devA = {
  currentDay: 4,
  qIndex: 1,
  solvedIds: ['t1', 'p1', 'm1', 't2', 'p5', 'm3'],
  completedDays: [1, 2],
  remainingPrizes: ['pen', 'ruler', 'agate'],
  wonPrizes: [{ id: 'pen', milestone: 2, wonAt: '2026-12-24T09:00:00.000Z' }],
  stars: 12,
  updatedAt: 5000,
  wordStats: { '山坡': { ok: 1, err: 2, lastMs: 3000, lastAt: 4000 }, '学校': { ok: 2, err: 0, lastMs: 1100, lastAt: 4500 } },
  missWords: ['山坡'],
  recentWords: ['山坡', '学校'],
  adventureRounds: 3
};
const devB = {
  currentDay: 6,
  qIndex: 2,
  solvedIds: ['t1', 't3', 'p9', 'm4'],
  completedDays: [3],
  remainingPrizes: ['pen', 'agate'],
  wonPrizes: [
    { id: 'pen', milestone: 2, wonAt: '2026-12-24T08:00:00.000Z' },
    { id: 'ruler', milestone: 5, wonAt: '2026-12-25T12:00:00.000Z' }
  ],
  stars: 10,
  updatedAt: 9000,
  wordStats: { '山坡': { ok: 3, err: 1, lastMs: 1500, lastAt: 8000 }, '飘扬': { ok: 1, err: 1, lastMs: 2400, lastAt: 8500 } },
  missWords: ['飘扬'],
  recentWords: ['飘扬', '深浅'],
  adventureRounds: 5
};
const merged = HK.mergeStates(devA, devB, daysPlanData.prizes);
assert.strictEqual(merged.currentDay, 6);
assert.strictEqual(merged.qIndex, 2);
assert.deepStrictEqual(merged.completedDays, [1, 2, 3]);
assert.strictEqual(merged.solvedIds.length, 9);
assert.strictEqual(merged.stars, 18);
assert.deepStrictEqual(merged.remainingPrizes, ['agate']);
assert.strictEqual(merged.wonPrizes.length, 2);
assert.strictEqual(merged.wonPrizes.find((w) => w.id === 'pen').wonAt, '2026-12-24T08:00:00.000Z');
assert.strictEqual(merged.updatedAt, 9000);
assert.strictEqual(merged.adventureRounds, 5);
assert.deepStrictEqual(merged.missWords, ['山坡', '飘扬']);
assert.deepStrictEqual(merged.recentWords, ['飘扬', '深浅']);
assert.deepStrictEqual(merged.wordStats['山坡'], { ok: 3, err: 2, lastMs: 1500, lastAt: 8000 });
assert.ok(merged.wordStats['学校'] && merged.wordStats['飘扬']);

// 10. 登录校验（仅 Alan + 指定密码；不写明文字面量）
{
  const pwd = String.fromCharCode(50, 48, 49, 55, 49, 49, 48, 50);
  const ok = HK.verifyLogin('Alan', pwd);
  assert.strictEqual(ok.ok, true);
  assert.strictEqual(ok.account, 'Alan');
  assert.strictEqual(HK.isSessionValid({ account: ok.account, token: ok.token }), true);
  assert.strictEqual(HK.verifyLogin('alan', pwd).ok, false, '账号必须区分大小写');
  assert.strictEqual(HK.verifyLogin('Alan', '00000000').ok, false, '错误密码必须拒绝');
  assert.strictEqual(HK.verifyLogin('Bob', pwd).ok, false, '非 Alan 账号必须拒绝');
  assert.strictEqual(HK.isSessionValid({ account: 'Alan', token: 'bad' }), false);
}

// 11. 用户覆写合并 + getLexiconSummary 统计
{
  const ov = {
    wordOverrides: [
      { word: '山坡', weight: 4.5, pinned: true, muted: false, note: '手动加权' },
      { word: '学校', muted: true }
    ],
    extraWords: [{
      id: 'ext_1', word: '摔倒', lesson: '补充', lessons: ['补充'], isBlue: true,
      targetChar: '摔', targetIndex: 0, targetPinyin: 'shuāi', distractors: ['率', '碎', '脚'],
      tags: ['hand-radical', 'extra'], curatedItemIds: []
    }]
  };
  const customEng = HK.createEngine({
    items, daysPlan: daysPlanData.days, drawMilestones: daysPlanData.drawMilestones,
    prizes: daysPlanData.prizes, lexicon, feedback, userOverrides: ov
  });
  let s = customEng.defaultState();
  s = customEng.recordWordFeedback(s, '山坡', false, 3000, 100);
  s = customEng.recordWordFeedback(s, '摔倒', true, 1500, 200);
  const sum = customEng.getLexiconSummary(s);
  const baseExtra = Array.isArray(feedback.extraWords) ? feedback.extraWords.length : 0;
  assert.strictEqual(sum.totalWords, lexicon.length + baseExtra + 1);
  assert.strictEqual(sum.extraCount, baseExtra + 1);
  assert.strictEqual(sum.reviewedCount, 2);
  assert.strictEqual(sum.missCount, 1);
  assert.strictEqual(sum.totalErrors, 1);
  assert.strictEqual(sum.mutedCount, 1);
  const shanpo = sum.rows.find((r) => r.word === '山坡');
  assert.strictEqual(shanpo.pinned, true);
  assert.strictEqual(shanpo.manualWeight, 4.5);
  assert.strictEqual(shanpo.status, 'miss');
  assert.strictEqual(sum.rows.find((r) => r.word === '学校').currentWeight, 0);
}

// 12. 10 天全库 352 词遍历（35-36新词/天 + 昨日复习 + 错词连对2次才能过关）
{
  // 12A: 当前集中复习范围（如第1、2、5课 45 词）验证单日覆盖且不越界
  const curScope = engine.getScopeInfo();
  if (curScope.activeLessons) {
    const curSet = new Set(curScope.activeLessons.map(String));
    const d1 = engine.getDayPlanWords(1);
    assert.strictEqual(d1.newWords.length, curScope.activeCount, '集中复习范围 Day 1 应完整覆盖当前范围全部词');
    const out = d1.newWords.filter((e) => !(e.lessons || [e.lesson]).some((l) => curSet.has(String(l))));
    assert.strictEqual(out.length, 0, '集中复习范围不可混入超范围词');
  }

  // 12B: 全册 352 词 10 天均匀遍历验收
  const fullDailyEngine = HK.createEngine({
    items, daysPlan: daysPlanData.days, scopedDays: daysPlanData.scopedDays,
    drawMilestones: daysPlanData.drawMilestones, prizes: daysPlanData.prizes,
    lexicon, feedback: Object.assign({}, feedback, { activeLessons: null })
  });
  let totalNew = 0;
  const seenAll = new Set();
  const totalExpected = lexicon.length + (feedback.extraWords || []).length;
  const minPerDay = Math.floor(totalExpected / 10);
  const maxPerDay = Math.ceil(totalExpected / 10);
  for (let d = 1; d <= 10; d++) {
    const plan = fullDailyEngine.getDayPlanWords(d);
    assert.ok(plan.newWords.length >= minPerDay && plan.newWords.length <= maxPerDay, `第 ${d} 天新词数应在 ${minPerDay}-${maxPerDay} 之间，实际 ${plan.newWords.length}`);
    totalNew += plan.newWords.length;
    plan.newWords.forEach((e) => {
      assert.ok(!seenAll.has(e.word), `10 天新词出现重复: ${e.word}`);
      seenAll.add(e.word);
    });
    if (d === 1) {
      assert.strictEqual(plan.reviewWords.length, 0, '第 1 天无昨日旧词');
    } else {
      const prev = fullDailyEngine.getDayPlanWords(d - 1);
      assert.deepStrictEqual(
        plan.reviewWords.map((e) => e.word),
        prev.newWords.map((e) => e.word),
        `第 ${d} 天复习词必须等于第 ${d - 1} 天新词`
      );
    }
  }
  const expectedTotal = lexicon.length + (Array.isArray(feedback.extraWords) ? feedback.extraWords.length : 0);
  assert.strictEqual(totalNew, expectedTotal, '10 天新词总数必须遍历全部词库含补充词');

  // 错词连续答对 2 次规则测试
  let ds = engine.defaultState();
  const d1Words = engine.getDayPlanWords(1).newWords.map((e) => e.word);
  const wErr = d1Words[0];
  // 答错一次 -> 标记 hadError, streak=0, mastered=false
  let dr = engine.recordDailyWordResult(ds, 1, wErr, false, 2000, 100);
  ds = dr.state;
  assert.strictEqual(dr.entry.hadError, true);
  assert.strictEqual(dr.entry.streak, 0);
  assert.strictEqual(dr.entry.mastered, false);
  assert.ok(ds.missWords.includes(wErr));

  // 第 1 次答对 -> streak=1, 仍未掌握, 仍在 missWords
  dr = engine.recordDailyWordResult(ds, 1, wErr, true, 1500, 200);
  ds = dr.state;
  assert.strictEqual(dr.entry.streak, 1);
  assert.strictEqual(dr.entry.mastered, false);
  assert.strictEqual(dr.needsMoreStreak, true);
  assert.ok(ds.missWords.includes(wErr), '连对 1/2 次时仍应保留在 missWords');

  // 中途又错 -> streak 重置为 0
  dr = engine.recordDailyWordResult(ds, 1, wErr, false, 1800, 300);
  ds = dr.state;
  assert.strictEqual(dr.entry.streak, 0);
  assert.strictEqual(dr.entry.mastered, false);

  // 连续答对 2 次 -> mastered=true, 移出 missWords
  dr = engine.recordDailyWordResult(ds, 1, wErr, true, 1200, 400);
  ds = dr.state;
  assert.strictEqual(dr.entry.streak, 1);
  assert.strictEqual(dr.entry.mastered, false);
  dr = engine.recordDailyWordResult(ds, 1, wErr, true, 1100, 500);
  ds = dr.state;
  assert.strictEqual(dr.entry.streak, 2);
  assert.strictEqual(dr.entry.mastered, true);
  assert.ok(!ds.missWords.includes(wErr), '连对 2 次后应移出 missWords');

  // 其余词全部答对后才算当天打卡成功
  for (let i = 1; i < d1Words.length; i++) {
    assert.strictEqual(engine.getDayProgress(ds, 1).isComplete, false);
    dr = engine.recordDailyWordResult(ds, 1, d1Words[i], true, 1000, 600 + i);
    ds = dr.state;
  }
  assert.strictEqual(engine.getDayProgress(ds, 1).isComplete, true);
  assert.ok(ds.completedDays.includes(1));

  // mergeStates 合并 dailyProgress
  const other = engine.defaultState();
  other.dailyProgress = { '1': { [wErr]: { hadError: true, streak: 1, mastered: false } } };
  const mergedDp = HK.mergeStates(ds, other, daysPlanData.prizes);
  assert.strictEqual(mergedDp.dailyProgress['1'][wErr].mastered, true);
  assert.strictEqual(mergedDp.dailyProgress['1'][wErr].streak, 2);

  // 音频拆分校验："答对啦！山坡！" 剥离末尾感叹号后命中神经网络 MP3
  const audioIdx = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'audio', 'index.json'), 'utf8'));
  const aMap = audioIdx.map || {};
  const clozeVoice = HK.gradeCloze(HK.buildClozeItem(lexicon[0]), lexicon[0].targetChar).voice;
  assert.ok(clozeVoice.startsWith('答对啦！'));
  const rest = clozeVoice.slice('答对啦！'.length).replace(/[！!。，,？?]+$/g, '');
  assert.ok(aMap['答对啦！'] && aMap[rest], `答对音频未命中 MP3: ${clozeVoice}`);
}

// 13. 期末听写复习闯关（全部 8 个单元，首推第三单元，每单元错字 ≤ 5 个奖励玛瑙石）
{
  const units = HK.FINAL_DICTATION_UNITS;
  assert.deepStrictEqual(units.map((u) => u.id), ['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7', 'u8']);
  const counts = {};
  let total = 0;
  units.forEach((u) => {
    const ws = engine.getFinalUnitWords(u.id);
    counts[u.id] = ws.length;
    total += ws.length;
  });
  assert.deepStrictEqual(counts, { u1: 27, u2: 48, u3: 27, u4: 47, u5: 28, u6: 65, u7: 71, u8: 64 });
  assert.strictEqual(total, 377);

  // 场景 A：第 3 单元前 5 词必须全部为蓝字词（含 恒心/妥当/培植/好哦/风吹日晒），后 22 词均为非蓝字词；错 5 字（≤ 5）→ 奖励玛瑙石
  let fs = engine.defaultState();
  const u3Words = engine.getFinalUnitWords('u3');
  const u3First5 = u3Words.slice(0, 5);
  assert.ok(u3First5.every((e) => e.isBlue === true), 'u3 前 5 词必须全部为蓝字词');
  assert.deepStrictEqual(
    u3First5.map((e) => e.word).sort(),
    ['好哦', '妥当', '培植', '恒心', '风吹日晒'].sort(),
    'u3 蓝字词集合必须包含 恒心/妥当/培植/好哦/风吹日晒'
  );
  assert.ok(u3Words.slice(5).every((e) => !e.isBlue), 'u3 后 22 词必须全部为非蓝字词');
  let lastRes;
  u3Words.forEach((e, i) => {
    const wrongs = i < 5 ? [e.targetChar] : [];
    lastRes = engine.recordFinalWordResult(fs, 'u3', e.word, wrongs, 1000 + i);
    fs = lastRes.state;
  });
  assert.strictEqual(lastRes.summary.completed, true);
  assert.strictEqual(lastRes.summary.wrongCharCount, 5);
  assert.strictEqual(lastRes.summary.agateWon, true, '错字 5 个（≤5）应赢得玛瑙石');
  assert.strictEqual(lastRes.justWonAgate, true);

  // 场景 B：第 3 关（第五单元）错 6 字（> 5）→ 不奖励玛瑙石
  const u5Words = engine.getFinalUnitWords('u5');
  u5Words.forEach((e, i) => {
    const wrongs = i < 6 ? [e.targetChar] : [];
    lastRes = engine.recordFinalWordResult(fs, 'u5', e.word, wrongs, 2000 + i);
    fs = lastRes.state;
  });
  assert.strictEqual(lastRes.summary.completed, true);
  assert.strictEqual(lastRes.summary.wrongCharCount, 6);
  assert.strictEqual(lastRes.summary.agateWon, false, '错字 6 个（>5）不应赢得玛瑙石');
}

// 14. 犹豫时间不再加权 + userOverrides 跨设备合并（含 weight: null 恢复默认墓碑）
{
  const e0 = lexicon.find((x) => x.word === '山坡');
  const stFast = engine.defaultState();
  stFast.wordStats['山坡'] = { ok: 1, err: 0, lastMs: 1000 };
  const stSlow = engine.defaultState();
  stSlow.wordStats['山坡'] = { ok: 1, err: 0, lastMs: 25000 };
  const wFast = HK.computeWordWeight(e0, stFast, feedback);
  const wSlow = HK.computeWordWeight(e0, stSlow, feedback);
  assert.strictEqual(wSlow, wFast, '犹豫耗时（lastMs=25000 vs 1000）不应影响权重');

  // 跨设备合并：PC 更新为 5.0 覆盖 iPad 旧值 2.0；随后 PC 恢复默认(null) 同步后不能复活 2.0
  const ipadState = engine.defaultState();
  ipadState.userOverrides = { updatedAt: 1000, wordOverrides: [{ word: '山坡', weight: 2.0, updatedAt: 1000 }], extraWords: [] };
  const pcBoost = engine.defaultState();
  pcBoost.userOverrides = { updatedAt: 2000, wordOverrides: [{ word: '山坡', weight: 5.0, updatedAt: 2000 }], extraWords: [] };
  const m1 = HK.mergeStates(ipadState, pcBoost, daysPlanData.prizes);
  assert.strictEqual(m1.userOverrides.wordOverrides.find((o) => o.word === '山坡').weight, 5.0);

  const pcReset = engine.defaultState();
  pcReset.userOverrides = { updatedAt: 3000, wordOverrides: [{ word: '山坡', weight: null, updatedAt: 3000 }], extraWords: [] };
  const m2 = HK.mergeStates(m1, pcReset, daysPlanData.prizes);
  const ovReset = m2.userOverrides.wordOverrides.find((o) => o.word === '山坡');
  assert.strictEqual(ovReset.weight, null, '恢复默认墓碑 weight: null 必须保留');
  const mergedFb = HK.mergeFeedbackData({ wordOverrides: [{ word: '山坡', weight: 4.0 }] }, m2.userOverrides);
  assert.strictEqual('weight' in mergedFb.wordOverrides.find((o) => o.word === '山坡'), false, 'weight: null 应删除静态/旧覆写权重');
}

// 15. 7天期末冲刺打卡 sprint7 跨设备并集合并（已赢得玛瑙石永不丢失，保留最早时间戳）
{
  const sA = engine.defaultState();
  sA.sprint7 = { tasks: { 'd1-a': true, 'd1-b': true }, agates: { d1: 5000 } };
  const sB = engine.defaultState();
  sB.sprint7 = { tasks: { 'd1-c': true, 'd2-a': true }, agates: { d1: 3000, d2: 9000 } };
  const merged = HK.mergeStates(sA, sB, daysPlanData.prizes);
  assert.strictEqual(merged.sprint7.tasks['d1-a'], true);
  assert.strictEqual(merged.sprint7.tasks['d1-c'], true);
  assert.strictEqual(merged.sprint7.tasks['d2-a'], true);
  assert.strictEqual(merged.sprint7.agates.d1, 3000, '同日玛瑙石应保留最早解锁时间');
  assert.strictEqual(merged.sprint7.agates.d2, 9000);
}

// 16. 多账号鉴权与词库权重基线隔离（Alan vs xuxu 纯听写镜像）
{
  const badAlan = HK.verifyLogin('Alan', 'wrong');
  assert.strictEqual(badAlan.ok, false, 'Alan 错误密码应被拒绝');
  const badXuxu = HK.verifyLogin('xuxu', 'wrong');
  assert.strictEqual(badXuxu.ok, false, 'xuxu 错误密码应被拒绝');
  const xuxuProf = HK.getAccountProfile('xuxu');
  assert.strictEqual(xuxuProf.syncCode, 'XUXU');
  assert.strictEqual(xuxuProf.storageSuffix, '_xuxu');
  assert.strictEqual(xuxuProf.dictationOnly, true);
  assert.strictEqual(xuxuProf.useBaseFeedback, false);
  const alanProf = HK.getAccountProfile('Alan');
  assert.strictEqual(alanProf.syncCode, 'ALAN');
  assert.strictEqual(alanProf.storageSuffix, '');
  assert.strictEqual(alanProf.dictationOnly, false);
  assert.strictEqual(alanProf.useBaseFeedback, true);
  // 校验空 token / 跨账号 token 不能伪造会话
  assert.strictEqual(HK.isSessionValid({ account: 'xuxu', token: '068256c93d0c401ff6af69d606f8b1d5' }), false);
  assert.strictEqual(HK.isSessionValid({ account: 'Alan', token: '715f016979c612a056e112bd22daf426' }), false);
  assert.strictEqual(HK.isSessionValid({ account: 'xuxu', token: '715f016979c612a056e112bd22daf426' }), true);
  // xuxu 使用空 feedback 基线：全库 352 词初始权重均为 1.0，无置顶，u8 为标准 53 词
  const xuxuEngine = HK.createEngine({
    items,
    daysPlan: daysPlanData.days,
    scopedDays: daysPlanData.scopedDays,
    drawMilestones: daysPlanData.drawMilestones,
    prizes: daysPlanData.prizes,
    lexicon,
    feedback: { version: 1, activeLessons: null, wordOverrides: [], extraWords: [], rules: [] },
    userOverrides: { updatedAt: 0, wordOverrides: [], extraWords: [] }
  });
  assert.strictEqual(xuxuEngine.getFinalUnitWords('u8').length, 53);
  const summary = xuxuEngine.getLexiconSummary(xuxuEngine.defaultState());
  assert.strictEqual(summary.rows.length, 352);
  assert.ok(summary.rows.every((r) => r.manualWeight === null && !r.pinned && !r.muted && !r.reviewed), 'xuxu 初始词库必须零覆写、零置顶、零屏蔽、零进度');
}

// 17. 专项练习进度(examDone/grammarDone/morningDrill/outlineProgress)跨设备无损并集合并
{
  const sA = engine.defaultState();
  sA.examDone = ['rd-c1', 'gd-poem-1'];
  sA.grammarDone = ['punct-1'];
  sA.morningDrill = { mastered: { 卷曲: true }, errWords: { 猛烈: true }, streak: { 猛烈: 1 }, elapsedSec: 120 };
  sA.outlineProgress = { checks: { w1: true }, dayChecks: { 'd3-a': true } };

  const sB = engine.defaultState();
  sB.examDone = ['gd-poem-1', 'rd-t1'];
  sB.grammarDone = ['sent-2'];
  sB.morningDrill = { mastered: { 肯定: true }, errWords: { 猛烈: true }, streak: { 猛烈: 2 }, elapsedSec: 185 };
  sB.outlineProgress = { checks: { a1: true }, dayChecks: { 'd3-b': true } };

  const merged = HK.mergeStates(sA, sB, daysPlanData.prizes);
  assert.deepStrictEqual(merged.examDone.sort(), ['gd-poem-1', 'rd-c1', 'rd-t1']);
  assert.deepStrictEqual(merged.grammarDone.sort(), ['punct-1', 'sent-2']);
  assert.strictEqual(merged.morningDrill.mastered['卷曲'], true);
  assert.strictEqual(merged.morningDrill.mastered['肯定'], true);
  assert.strictEqual(merged.morningDrill.streak['猛烈'], 2);
  assert.strictEqual(merged.morningDrill.elapsedSec, 185);
  assert.strictEqual(merged.outlineProgress.checks.w1, true);
  assert.strictEqual(merged.outlineProgress.checks.a1, true);
  assert.strictEqual(merged.outlineProgress.dayChecks['d3-a'], true);
  assert.strictEqual(merged.outlineProgress.dayChecks['d3-b'], true);
}

// 18. 期末闯关专项错题记录(examStats)、动态加权与连对 2 遍清零合并
{
  let s = engine.defaultState();
  // 首次答错：err=1, streak=0, weight=3.0，不进入 examDone
  let r1 = HK.recordExamAttempt(s, 'pp-mo-1', false, 'exam', 1000, daysPlanData.prizes);
  s = r1.state;
  assert.strictEqual(r1.stat.err, 1);
  assert.strictEqual(r1.stat.streak, 0);
  assert.strictEqual(r1.stat.weight, 3);
  assert.strictEqual(r1.mastered, false);
  assert.strictEqual(s.examDone.includes('pp-mo-1'), false);

  // 再次答错：权重进一步提高至 6.6
  let r2 = HK.recordExamAttempt(s, 'pp-mo-1', false, 'exam', 2000, daysPlanData.prizes);
  s = r2.state;
  assert.strictEqual(r2.stat.err, 2);
  assert.strictEqual(r2.stat.streak, 0);
  assert.strictEqual(r2.stat.weight, 6.6);

  // 错题首次答对：needsMoreStreak=true，仍在错题队列中
  let r3 = HK.recordExamAttempt(s, 'pp-mo-1', true, 'exam', 3000, daysPlanData.prizes);
  s = r3.state;
  assert.strictEqual(r3.stat.streak, 1);
  assert.strictEqual(r3.needsMoreStreak, true);
  assert.strictEqual(r3.mastered, false);
  assert.strictEqual(s.examDone.includes('pp-mo-1'), false);

  // 权重比较：未清零错题 > 未做题 > 已掌握题
  const doneSet = new Set(['rd-c1']);
  const wErr = HK.getExamQuestionWeight({ id: 'pp-mo-1' }, s, doneSet);
  const wNew = HK.getExamQuestionWeight({ id: 'rd-c2' }, s, doneSet);
  const wDone = HK.getExamQuestionWeight({ id: 'rd-c1' }, s, doneSet);
  assert.ok(wErr > wNew && wNew > wDone, `weight order invalid: ${wErr} > ${wNew} > ${wDone}`);

  // 跨设备合并：旧设备 examDone 不得掩盖未清零错题
  const oldDev = engine.defaultState();
  oldDev.examDone = ['pp-mo-1', 'rd-c1'];
  const m = HK.mergeStates(s, oldDev, daysPlanData.prizes);
  assert.strictEqual(m.examDone.includes('pp-mo-1'), false, '未清零错题不可被旧设备 examDone 掩盖');
  assert.strictEqual(m.examDone.includes('rd-c1'), true);
  assert.strictEqual(m.examStats['pp-mo-1'].err, 2);

  // 错题连续答对第 2 遍：清零权重并标记掌握
  let r4 = HK.recordExamAttempt(s, 'pp-mo-1', true, 'exam', 4000, daysPlanData.prizes);
  s = r4.state;
  assert.strictEqual(r4.stat.streak, 2);
  assert.strictEqual(r4.mastered, true);
  assert.strictEqual(r4.stat.weight, 1);
  assert.strictEqual(s.examDone.includes('pp-mo-1'), true);

  // 标点/改病句(grammar)同样支持从已掌握打回错题
  let g1 = HK.recordExamAttempt(s, 'punct-1', true, 'grammar', 5000, daysPlanData.prizes);
  assert.strictEqual(g1.state.grammarDone.includes('punct-1'), true);
  let g2 = HK.recordExamAttempt(g1.state, 'punct-1', false, 'grammar', 6000, daysPlanData.prizes);
  assert.strictEqual(g2.state.grammarDone.includes('punct-1'), false);
  assert.strictEqual(g2.stat.err, 1);
  assert.strictEqual(g2.stat.weight, 3);
}

console.log('engine.test: ALL PASS');
