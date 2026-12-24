/**
 * backend/validate-content.js — 题库、防剧透、甲骨文覆盖与构建产物自动化体检
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

const items = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'items.json'), 'utf8'));
const daysPlanData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'days-plan.json'), 'utf8'));
const oracleLib = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'oracle-lib.json'), 'utf8'));

// 1. 题库规模与结构覆盖
assert.strictEqual(items.length, 30, 'ITEMS 总题数必须为 30');
const trapItems = items.filter((x) => x.mode === 'trap');
const phoneticItems = items.filter((x) => x.mode === 'phonetic');
const morphItems = items.filter((x) => x.mode === 'morph');

assert.strictEqual(trapItems.length, 9, 'trap 题数必须为 9');
assert.strictEqual(phoneticItems.length, 14, 'phonetic 题数必须为 14');
assert.strictEqual(morphItems.length, 7, 'morph 题数必须为 7');

const posCounts = { left: 0, right: 0, top: 0, bottom: 0 };
for (const p of phoneticItems) {
  assert.ok(posCounts.hasOwnProperty(p.pos), 'phonetic pos 非法: ' + p.id + ' -> ' + p.pos);
  posCounts[p.pos]++;
}
assert.deepStrictEqual(posCounts, { left: 4, right: 4, top: 3, bottom: 3 }, 'phonetic 四向分布异常');

// 2. 10 天闯关计划校验
assert.strictEqual(daysPlanData.days.length, 10, 'DAYS_PLAN 必须为 10 天');
assert.deepStrictEqual(daysPlanData.drawMilestones, [2, 5, 9], 'DRAW_MILESTONES 必须为 [2, 5, 9]');
assert.deepStrictEqual(
  daysPlanData.prizes.map((p) => p.id),
  ['pen', 'ruler', 'agate'],
  'PRIZES 必须为 pen / ruler / agate'
);

const itemMap = new Map(items.map((x) => [x.id, x]));
const coveredIds = new Set();
daysPlanData.days.forEach((dayIds, idx) => {
  const day = idx + 1;
  assert.strictEqual(dayIds.length, 3, `第 ${day} 天必须恰好 3 题`);
  const chars = new Set();
  for (const id of dayIds) {
    assert.ok(itemMap.has(id), `第 ${day} 天包含未知题号: ${id}`);
    assert.ok(!coveredIds.has(id), `题号重复出现于 DAYS_PLAN: ${id}`);
    coveredIds.add(id);
    const ch = itemMap.get(id).char;
    assert.ok(!chars.has(ch), `第 ${day} 天出现重复汉字: ${ch}`);
    chars.add(ch);
  }
});
assert.strictEqual(coveredIds.size, 30, 'DAYS_PLAN 必须覆盖全部 30 题');

// 3. 防剧透审计
const DIR_SPOILER_RE = /左形右声|右形左声|上形下声|下形上声|左边|右边|上面|下面/;
// 注意：“看清楚一点 / 看仔细一点”为口语程度副词，非笔画剧透
const STROKE_SPOILER_RE = /一横|两横|封口|敞口|加点|少点|两点|(?<!清楚|仔细|差)一点/;
const RADICAL_NAME_SPOILER_RE = /足字旁|鱼字旁|目字旁|草字头|竹字头/;
const RADICAL_NAME_MAP = {
  '⻊': /足字旁/,
  '鱼': /鱼字旁/,
  '目': /目字旁/,
  '艹': /草字头/,
  '⺮': /竹字头/
};

for (const item of items) {
  const texts = [];
  if (item.voicePrompt) texts.push(['voicePrompt', item.voicePrompt, false]);
  if (item.voiceHint) texts.push(['voiceHint', item.voiceHint, false]);
  if (item.wrongTips && typeof item.wrongTips === 'object') {
    for (const [k, v] of Object.entries(item.wrongTips)) {
      texts.push([`wrongTips[${k}]`, v, true]);
    }
  }
  for (const [field, txt, isWrongTip] of texts) {
    assert.ok(!DIR_SPOILER_RE.test(txt), `[防剧透-方向] ${item.id}.${field}: ${txt}`);
    assert.ok(!STROKE_SPOILER_RE.test(txt), `[防剧透-笔画] ${item.id}.${field}: ${txt}`);
    if (isWrongTip) {
      // wrongTips 允许指出学生误选的干扰偏旁名称，但严禁泄露正确偏旁名称
      const answerRadRe = RADICAL_NAME_MAP[item.radical];
      if (answerRadRe) {
        assert.ok(!answerRadRe.test(txt), `[防剧透-正确偏旁名] ${item.id}.${field}: ${txt}`);
      }
    } else {
      assert.ok(!RADICAL_NAME_SPOILER_RE.test(txt), `[防剧透-偏旁名] ${item.id}.${field}: ${txt}`);
    }
  }
}

// 4. ORACLE_LIB 覆盖率校验
const oracleKeys = Object.keys(oracleLib);
assert.strictEqual(oracleKeys.length, 28, 'ORACLE_LIB 必须包含 28 项');
assert.strictEqual(oracleLib['⻊'].name, '足字旁（象形偏旁）', '⻊ 标题必须为 足字旁（象形偏旁）');

for (const p of phoneticItems) {
  for (const ch of p.choices) {
    assert.ok(oracleLib[ch], `phonetic 选项缺少 ORACLE_LIB 覆盖: ${p.id} -> ${ch}`);
  }
}
for (const m of morphItems) {
  assert.ok(oracleLib[m.oracleKey], `morph oracleKey 缺少 ORACLE_LIB 覆盖: ${m.id} -> ${m.oracleKey}`);
}
for (const t of trapItems) {
  if (t.compare && t.compare.rightPart === '戈') {
    assert.ok(oracleLib['戈'], 'trap 对照缺少 戈 甲骨文');
  }
}

// 5. 若构建产物存在，额外校验已移除项与外链字体
const builtPath = path.join(ROOT, 'docs', 'index.html');
if (fs.existsSync(builtPath)) {
  const built = fs.readFileSync(builtPath, 'utf8');
  const REMOVED_RE = /听写练字|renderWrite|write-canvas|tz-box/;
  assert.ok(!REMOVED_RE.test(built), 'docs/index.html 仍包含已移除的听写练字相关内容');
  assert.ok(!built.includes('fonts.googleapis.com'), 'docs/index.html 不可包含 Google Fonts 外链');
  assert.ok(built.includes('window.HK_SYNC_OFF='), 'docs/index.html 缺少 window.HK_SYNC_OFF 注入');
}

console.log('validate-content: OK');
console.log('  items:', items.length, '(trap=' + trapItems.length + ', phonetic=' + phoneticItems.length + ', morph=' + morphItems.length + ')');
console.log('  phonetic pos:', JSON.stringify(posCounts));
console.log('  days:', daysPlanData.days.length, '| milestones:', JSON.stringify(daysPlanData.drawMilestones));
console.log('  oracle keys:', oracleKeys.length, '(100% coverage verified)');
console.log('  anti-spoiler: PASS');
