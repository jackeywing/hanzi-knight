/**
 * backend/validate-content.js — 题库、全量词库、反馈数据、防剧透、甲骨文覆盖与构建产物自动化体检
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const HK = require('../shared/engine.js');
const ROOT = path.join(__dirname, '..');

const items = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'items.json'), 'utf8'));
const daysPlanData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'days-plan.json'), 'utf8'));
const oracleLib = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'oracle-lib.json'), 'utf8'));
const lexicon = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'lexicon.json'), 'utf8'));
const feedbackData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'feedback.json'), 'utf8'));

// 1. 精做题库规模与结构覆盖（基础 30 题 + 1-6课拓展精做题）
assert.ok(items.length >= 30, 'ITEMS 总题数至少为 30');
const trapItems = items.filter((x) => x.mode === 'trap');
const phoneticItems = items.filter((x) => x.mode === 'phonetic');
const morphItems = items.filter((x) => x.mode === 'morph');

assert.ok(trapItems.length >= 9, 'trap 题数至少为 9');
assert.ok(phoneticItems.length >= 14, 'phonetic 题数至少为 14');
assert.ok(morphItems.length >= 7, 'morph 题数至少为 7');

const posCounts = { left: 0, right: 0, top: 0, bottom: 0 };
for (const p of phoneticItems) {
  assert.ok(posCounts.hasOwnProperty(p.pos), 'phonetic pos 非法: ' + p.id + ' -> ' + p.pos);
  posCounts[p.pos]++;
  const sz = p.structureZoom;
  assert.ok(sz && typeof sz === 'object', 'phonetic 缺少 structureZoom: ' + p.id);
  assert.ok(sz.badge && sz.changeTitle && sz.detail, 'structureZoom 文案不完整: ' + p.id);
  assert.ok(Array.isArray(sz.highlights) && sz.highlights.length >= 1, 'structureZoom 缺少 highlights: ' + p.id);
  for (const h of sz.highlights) {
    assert.ok(['x', 'y', 'w', 'h'].every((k) => typeof h[k] === 'number' && Number.isFinite(h[k])), 'structureZoom highlight 坐标非法: ' + p.id);
  }
}
assert.ok(Object.values(posCounts).every((c) => c >= 3), 'phonetic 四向覆盖不足');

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

// 3. 全量词库 data/lexicon.json 校验
const EXPECTED_LESSONS = [
  '1', '2', '4', '5', '6', '8', '语文园地三',
  '11', '12', '语文园地四', '14', '15', '16', '17', '18',
  '20', '21', '22', '语文园地七', '23', '24', '25', '语文园地八'
];
const lexWords = new Set();
const lexLessons = new Set();
const boundCurated = new Set();
const TONE_OR_NEUTRAL_RE = /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]|^(o|si|lu)$/;

for (const e of lexicon) {
  assert.ok(e.word && typeof e.word === 'string', 'lexicon 词条缺少 word');
  assert.ok(!lexWords.has(e.word), 'lexicon 存在重复词: ' + e.word);
  lexWords.add(e.word);
  assert.ok(Number.isInteger(e.targetIndex) && e.targetIndex >= 0 && e.targetIndex < e.word.length, 'targetIndex 越界: ' + e.word);
  assert.strictEqual(e.word[e.targetIndex], e.targetChar, `word[targetIndex] !== targetChar: ${e.word}`);
  assert.ok(TONE_OR_NEUTRAL_RE.test(e.targetPinyin), `拼音缺少声调或非法: ${e.word} -> ${e.targetPinyin}`);
  assert.ok(Array.isArray(e.distractors) && e.distractors.length === 3, `干扰字必须恰好 3 个: ${e.word}`);
  const distSet = new Set(e.distractors);
  assert.strictEqual(distSet.size, 3, `干扰字存在重复: ${e.word} -> ${JSON.stringify(e.distractors)}`);
  for (const d of e.distractors) {
    assert.strictEqual(Array.from(d).length, 1, `干扰字必须为单字: ${e.word} -> ${d}`);
    assert.notStrictEqual(d, e.targetChar, `干扰字不能等于目标字: ${e.word} -> ${d}`);
  }
  for (const l of (e.lessons || [e.lesson])) lexLessons.add(l);
  for (const cid of (e.curatedItemIds || [])) {
    assert.ok(itemMap.has(cid), `curatedItemId 不存在: ${e.word} -> ${cid}`);
    boundCurated.add(cid);
  }
}

assert.strictEqual(lexicon.length, 352, 'lexicon 唯一词数应为 352（354 条目合并落叶/庭院）');
for (const l of EXPECTED_LESSONS) {
  assert.ok(lexLessons.has(l), 'lexicon 缺少课次/园地: ' + l);
}
assert.strictEqual(boundCurated.size, items.length, '全部精做题必须全部绑定到 lexicon');

// 4. data/feedback.json 校验
assert.ok(feedbackData && typeof feedbackData === 'object', 'feedback.json 格式非法');
const extraSet = new Set((feedbackData.extraWords || []).map((x) => x.word));
for (const [k, v] of Object.entries(feedbackData.weights || {})) {
  assert.ok(typeof v === 'number' && Number.isFinite(v) && v >= 0, `feedback.weights.${k} 非法: ${v}`);
}
for (const ov of (feedbackData.wordOverrides || [])) {
  assert.ok(lexWords.has(ov.word) || extraSet.has(ov.word), `feedback.wordOverrides 未命中词库: ${ov.word}`);
}
if (Array.isArray(feedbackData.activeLessons) && feedbackData.activeLessons.length > 0) {
  const activeSet = new Set(feedbackData.activeLessons.map(String));
  for (const l of activeSet) {
    assert.ok(lexLessons.has(l), `feedback.activeLessons 包含未知课次: ${l}`);
  }
  const scopeKey = feedbackData.activeLessons.map(String).join(',');
  const scopedPlan = daysPlanData.scopedDays && daysPlanData.scopedDays[scopeKey];
  if (Array.isArray(scopedPlan)) {
    assert.strictEqual(scopedPlan.length, 10, `scopedDays["${scopeKey}"] 必须为 10 天`);
    const seenScoped = new Set();
    const hitLessons = new Set();
    scopedPlan.forEach((dayIds, idx) => {
      const day = idx + 1;
      assert.strictEqual(dayIds.length, 3, `scoped 第 ${day} 天必须恰好 3 题`);
      const chars = new Set();
      const modes = new Set();
      for (const id of dayIds) {
        assert.ok(itemMap.has(id), `scoped 第 ${day} 天包含未知题号: ${id}`);
        assert.ok(!seenScoped.has(id), `scoped 题号重复: ${id}`);
        seenScoped.add(id);
        const it = itemMap.get(id);
        assert.ok(!chars.has(it.char), `scoped 第 ${day} 天出现重复汉字: ${it.char}`);
        chars.add(it.char);
        modes.add(it.mode);
        const matched = lexicon.filter((e) => (e.curatedItemIds || []).includes(id));
        assert.ok(matched.length > 0, `scoped 题号未绑定词库: ${id}`);
        const matchedLessons = matched.flatMap((e) => (e.lessons || [e.lesson]).map(String));
        assert.ok(matchedLessons.some((l) => activeSet.has(l)), `scoped 第 ${day} 天题号 ${id} (${it.word}) 不在 activeLessons 范围内: ${JSON.stringify(matchedLessons)}`);
        matchedLessons.forEach((l) => { if (activeSet.has(l)) hitLessons.add(l); });
      }
      assert.strictEqual(modes.size, 3, `scoped 第 ${day} 天必须同时包含 trap / phonetic / morph 三大板块`);
    });
    for (const l of activeSet) {
      assert.ok(hitLessons.has(l), `scoped 10 天计划未覆盖课次: ${l}`);
    }
  }
}

// 5. 防剧透审计（items.json + 全量 352 条 buildClozeItem 提示词）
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
      const answerRadRe = RADICAL_NAME_MAP[item.radical];
      if (answerRadRe) {
        assert.ok(!answerRadRe.test(txt), `[防剧透-正确偏旁名] ${item.id}.${field}: ${txt}`);
      }
    } else {
      assert.ok(!RADICAL_NAME_SPOILER_RE.test(txt), `[防剧透-偏旁名] ${item.id}.${field}: ${txt}`);
    }
  }
}

for (const e of lexicon) {
  const card = HK.buildClozeItem(e);
  for (const [field, txt] of [['voicePrompt', card.voicePrompt], ['voiceHint', card.voiceHint]]) {
    assert.ok(!DIR_SPOILER_RE.test(txt), `[cloze防剧透-方向] ${e.word}.${field}: ${txt}`);
    assert.ok(!STROKE_SPOILER_RE.test(txt), `[cloze防剧透-笔画] ${e.word}.${field}: ${txt}`);
    assert.ok(!RADICAL_NAME_SPOILER_RE.test(txt), `[cloze防剧透-偏旁名] ${e.word}.${field}: ${txt}`);
  }
}

// 6. ORACLE_LIB 覆盖率校验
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

// 7. 若构建产物存在，额外校验已移除项、外链字体与无明文密码
const FORBIDDEN_PLAIN_PWD = String.fromCharCode(50, 48, 49, 55, 49, 49, 48, 50);
const engineSrc = fs.readFileSync(path.join(ROOT, 'shared', 'engine.js'), 'utf8');
assert.ok(!engineSrc.includes(FORBIDDEN_PLAIN_PWD), 'shared/engine.js 不可包含明文密码');

for (const page of ['index.html', 'lexicon.html']) {
  const builtPath = path.join(ROOT, 'docs', page);
  if (fs.existsSync(builtPath)) {
    const built = fs.readFileSync(builtPath, 'utf8');
    const REMOVED_RE = /attachAsrButton|SpeechRecognition|跟读/;
    assert.ok(!REMOVED_RE.test(built), `docs/${page} 仍包含已移除的跟读相关内容`);
    assert.ok(!built.includes('fonts.googleapis.com'), `docs/${page} 不可包含 Google Fonts 外链`);
    assert.ok(!built.includes(FORBIDDEN_PLAIN_PWD), `docs/${page} 不可包含明文密码`);
    assert.ok(built.includes('window.HK_SYNC_OFF='), `docs/${page} 缺少 window.HK_SYNC_OFF 注入`);
    assert.ok(built.includes('LEXICON') && built.includes('FEEDBACK_DATA'), `docs/${page} 缺少 LEXICON/FEEDBACK_DATA 注入`);
  }
}

const blueCount = lexicon.filter((x) => x.isBlue).length;

// 8. 音频索引全覆盖校验（确保所有词音、题干、口诀、错题提示、常用反馈句均命中 zh-CN-XiaoxiaoNeural MP3）
const audioIdxPath = path.join(ROOT, 'docs', 'audio', 'index.json');
if (fs.existsSync(audioIdxPath)) {
  const audioIdx = JSON.parse(fs.readFileSync(audioIdxPath, 'utf8'));
  const aMap = (audioIdx && audioIdx.map) || {};
  const missing = [];
  for (const e of lexicon) {
    if (!aMap[e.word]) missing.push('word:' + e.word);
  }
  for (const it of items) {
    for (const f of ['word', 'voicePrompt', 'voiceHint', 'rhyme']) {
      if (it[f] && !aMap[it[f]]) missing.push(it.id + '.' + f);
    }
    if (it.wrongTips && typeof it.wrongTips === 'object') {
      for (const [k, v] of Object.entries(it.wrongTips)) {
        if (v && !aMap[v]) missing.push(it.id + '.wrongTips[' + k + ']');
      }
    }
  }
  for (const [k, v] of Object.entries(oracleLib)) {
    if (v.note && !aMap[v.note]) missing.push('oracle:' + k);
  }
  for (const phrase of [
    '请听题',
    '选出空位里正确的字！',
    '再仔细读一读词语，选出正确的字哦！',
    '答对啦！',
    '合体成功！',
    '拼对啦！',
    '答对啦！再连对一次就彻底记住咯！',
    '哎呀，拼成别的字啦！再想想我们要拼的字哦！',
    '写出空位里正确的字！',
    '请先在田字格里写一写哦！',
    '写得真棒！',
    '哎呀，写错字啦，对照右边的范例仔细看看哦！',
    '有几笔需要改一改，对照右边的高亮范例再写一遍吧！',
    '笔顺或连笔有点小问题，点一下演示笔顺再练一遍吧！',
    '笔画细节要注意哦，对照右边高亮范例看看哪里不一样！',
    '太棒啦！本单元听写错字在五个以内，恭喜赢得一颗玛瑙石！',
    '字的整体结构不对哦，先看清上下左右再写一遍吧！',
    '部件写的先后顺序不对哦，记得先左后右、先上后下！'
  ]) {
    if (!aMap[phrase]) missing.push('phrase:' + phrase);
  }
  assert.strictEqual(missing.length, 0, '音频索引缺失条目: ' + missing.slice(0, 10).join(', '));
  console.log('  audio coverage: 100% PASS (' + Object.keys(aMap).length + ' neural clips)');
}

// 9. Make Me a Hanzi（docs/hanzi-data/bundle.js）覆盖率校验
const hanziBundlePath = path.join(ROOT, 'docs', 'hanzi-data', 'bundle.js');
if (fs.existsSync(hanziBundlePath)) {
  const code = fs.readFileSync(hanziBundlePath, 'utf8');
  const win = {};
  new Function('window', code)(win);
  const hd = win.HK_HANZI_DATA || {};
  const missingTargets = [];
  const missingStruct = [];
  for (const e of lexicon) {
    if (!hd[e.targetChar] || !hd[e.targetChar].m || !hd[e.targetChar].m.length) {
      missingTargets.push(e.targetChar);
    } else if (!hd[e.targetChar].st || !hd[e.targetChar].st.t) {
      missingStruct.push(e.targetChar);
    }
  }
  assert.strictEqual(missingTargets.length, 0, 'hanzi-data 缺少目标字笔顺: ' + missingTargets.slice(0, 10).join(''));
  assert.strictEqual(missingStruct.length, 0, 'hanzi-data 缺少整体结构元数据: ' + missingStruct.slice(0, 10).join(''));
  console.log('  hanzi-data coverage: 100% PASS (' + Object.keys(hd).length + ' chars, with structure metadata)');
}

// 10. 选择题正确选项位置均衡性校验（防止再次出现大规模答案集中在 A）
const examPracticePath = path.join(ROOT, 'data', 'exam-practice.json');
if (fs.existsSync(examPracticePath)) {
  const exData = JSON.parse(fs.readFileSync(examPracticePath, 'utf8'));
  const idxCounts = [0, 0, 0, 0];
  let totalMcq = 0;
  for (const k of ['polyphones', 'garden', 'reading']) {
    for (const q of (exData[k] || [])) {
      if (!Array.isArray(q.options) || q.options.length < 2) continue;
      const ai = q.options.indexOf(q.answer);
      assert.ok(ai >= 0, `exam-practice.${k}.${q.id} 缺少匹配选项的 answer`);
      idxCounts[ai] = (idxCounts[ai] || 0) + 1;
      totalMcq++;
    }
  }
  const maxRatio = totalMcq > 0 ? Math.max(...idxCounts) / totalMcq : 0;
  assert.ok(maxRatio <= 0.45, `选择题正确选项位置过于集中: ${JSON.stringify(idxCounts)} (maxRatio=${maxRatio.toFixed(2)})`);
  console.log('  exam MCQ balance: A=' + idxCounts[0] + ' B=' + idxCounts[1] + ' C=' + idxCounts[2] + ' D=' + idxCounts[3] + ' PASS');
}

console.log('validate-content: OK');
console.log('  items:', items.length, '(trap=' + trapItems.length + ', phonetic=' + phoneticItems.length + ', morph=' + morphItems.length + ')');
console.log('  lexicon:', lexicon.length, '(blue=' + blueCount + ', black=' + (lexicon.length - blueCount) + ', lessons=' + lexLessons.size + ', curatedBound=' + boundCurated.size + ')');
console.log('  feedback overrides:', (feedbackData.wordOverrides || []).length, '| rules:', (feedbackData.radicalConfusionRules || []).length);
console.log('  phonetic pos:', JSON.stringify(posCounts));
console.log('  days:', daysPlanData.days.length, '| milestones:', JSON.stringify(daysPlanData.drawMilestones));
console.log('  oracle keys:', oracleKeys.length, '(100% coverage verified)');
console.log('  anti-spoiler: PASS (items + 352 cloze cards)');
