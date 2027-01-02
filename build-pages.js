/**
 * build-pages.js — 构建 GitHub Pages 静态产物 docs/index.html 与 docs/lexicon.html
 *
 * 复刻 OWK 构建防回归模式：
 *   · 内联 data/（items / days-plan / oracle-lib / lexicon / feedback）
 *   · 内联 shared/engine.js（剥离 shebang，得到 window.HK，单一真相源）
 *   · 注入 window.HK_SYNC_BASE / window.HK_SYNC_OFF（必须在 writeFileSync 之前）
 *   · 对所有产物 <script> 块执行 new Function 语法自检
 *   · 安全断言：产物严禁出现明文密码、已移除功能或外链字体
 */
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const OUT_DIR = path.join(ROOT, 'docs');

const items = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'items.json'), 'utf8'));
const daysPlanData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'days-plan.json'), 'utf8'));
const oracleLib = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'oracle-lib.json'), 'utf8'));
const lexicon = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'lexicon.json'), 'utf8'));
const feedbackData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'feedback.json'), 'utf8'));
const essaysPath = path.join(ROOT, 'data', 'essays.json');
const essaysData = fs.existsSync(essaysPath) ? JSON.parse(fs.readFileSync(essaysPath, 'utf8')) : [];
const grammarPath = path.join(ROOT, 'data', 'grammar.json');
const grammarData = fs.existsSync(grammarPath) ? JSON.parse(fs.readFileSync(grammarPath, 'utf8')) : { punctuation: [], sentences: [] };
const examPracticePath = path.join(ROOT, 'data', 'exam-practice.json');
const examPracticeData = fs.existsSync(examPracticePath) ? JSON.parse(fs.readFileSync(examPracticePath, 'utf8')) : { polyphones: [], garden: [], reading: [] };
const sprintPlanPath = path.join(ROOT, 'data', 'sprint-plan.json');
const sprintPlanData = fs.existsSync(sprintPlanPath) ? JSON.parse(fs.readFileSync(sprintPlanPath, 'utf8')) : { days: [], rules: [] };
const reciteL21Path = path.join(ROOT, 'data', 'recite-l21.json');
const reciteL21Data = fs.existsSync(reciteL21Path) ? JSON.parse(fs.readFileSync(reciteL21Path, 'utf8')) : null;
const poemAudioPath = path.join(ROOT, 'data', 'poem-audio.json');
const poemAudioData = fs.existsSync(poemAudioPath) ? JSON.parse(fs.readFileSync(poemAudioPath, 'utf8')) : [];

const engineSrc = fs.readFileSync(path.join(ROOT, 'shared', 'engine.js'), 'utf8')
  .replace(/^#![^\n]*\n/, '');
const hwSrc = fs.readFileSync(path.join(ROOT, 'shared', 'handwriting.js'), 'utf8')
  .replace(/^#![^\n]*\n/, '');

function safeJson(obj) {
  return JSON.stringify(obj).replace(/<\/script/gi, '<\\/script');
}

const dataScript = [
  '<script>',
  'const ITEMS = ' + safeJson(items) + ';',
  'const DAYS_PLAN_DATA = ' + safeJson(daysPlanData) + ';',
  'const ORACLE_LIB = ' + safeJson(oracleLib) + ';',
  'const LEXICON = ' + safeJson(lexicon) + ';',
  'const FEEDBACK_DATA = ' + safeJson(feedbackData) + ';',
  'const ESSAYS_DATA = ' + safeJson(essaysData) + ';',
  'const GRAMMAR_DATA = ' + safeJson(grammarData) + ';',
  'const EXAM_PRACTICE_DATA = ' + safeJson(examPracticeData) + ';',
  'const SPRINT_PLAN_DATA = ' + safeJson(sprintPlanData) + ';',
  'const POEM_AUDIO_DATA = ' + safeJson(poemAudioData) + ';',
  '</script>'
].join('\n');

const engineScript = [
  '<script>',
  '/* source: shared/engine.js */',
  engineSrc,
  '</script>',
  '<script>',
  '/* source: shared/handwriting.js */',
  hwSrc,
  '</script>'
].join('\n');

// 引擎导出自检（确保共享模块导出完整）
const HK_MOD = require('./shared/engine.js');
for (const fn of [
  'weightedPick', 'pickAdventureRound', 'gradeCloze', 'gradePhonetic',
  'gradeMorph', 'mergeStates', 'createEngine', 'verifyLogin', 'isSessionValid',
  'mergeFeedbackData'
]) {
  if (typeof HK_MOD[fn] !== 'function') {
    throw new Error('shared/engine.js 缺少导出函数: HK.' + fn);
  }
}

const SYNC_URL = (process.env.HK_SYNC_URL || '').replace(/\/+$/, '');
const audioIndexPath = path.join(OUT_DIR, 'audio', 'index.json');
let audioIndexObj = null;
if (fs.existsSync(audioIndexPath)) {
  try {
    audioIndexObj = JSON.parse(fs.readFileSync(audioIndexPath, 'utf8'));
    console.log('audio index inlined:', (audioIndexObj && audioIndexObj.count) || 0, 'clips');
  } catch (e) {
    console.warn('⚠️ 音频索引解析失败，跳过内联:', e.message);
  }
}
const syncInject = '<script>window.HK_SYNC_BASE=' + JSON.stringify(SYNC_URL)
  + ';window.HK_SYNC_OFF=' + (SYNC_URL ? 'false' : 'true')
  + ';window.HK_AUDIO_INDEX=' + (audioIndexObj ? safeJson(audioIndexObj) : 'null')
  + ';</script>';

// 注意：避免在此文件字面量中直接书写明文口令，按编码拼接用于构建期安全扫描
const FORBIDDEN_PLAIN_PWD = String.fromCharCode(50, 48, 49, 55, 49, 49, 48, 50);

function buildOne(srcName, outName, requiredMarkers) {
  let html = fs.readFileSync(path.join(ROOT, 'frontend', srcName), 'utf8');
  if (!html.includes('<!-- HK_DATA_INJECT -->')) throw new Error(srcName + ' 缺少 <!-- HK_DATA_INJECT -->');
  if (!html.includes('<!-- HK_ENGINE_INJECT -->')) throw new Error(srcName + ' 缺少 <!-- HK_ENGINE_INJECT -->');
  if (!html.includes('</head>')) throw new Error(srcName + ' 缺少 </head>');

  html = html.replace('<!-- HK_DATA_INJECT -->', function () { return dataScript; });
  html = html.replace('<!-- HK_ENGINE_INJECT -->', function () { return engineScript; });
  html = html.replace('</head>', function () { return syncInject + '\n</head>'; });

  // 语法自检
  const scriptRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  let scriptCount = 0;
  while ((match = scriptRe.exec(html)) !== null) {
    scriptCount++;
    try {
      new Function(match[1]);
    } catch (e) {
      throw new Error(outName + ' 第 ' + scriptCount + ' 个 <script> 块语法错误: ' + e.message);
    }
  }
  if (scriptCount < 3) throw new Error(outName + ' <script> 块数量异常: ' + scriptCount);

  for (const marker of requiredMarkers) {
    if (!html.includes(marker)) throw new Error(outName + ' 缺少必需标记: ' + marker);
  }
  for (const forbidden of ['attachAsrButton', 'SpeechRecognition', '跟读', 'fonts.googleapis.com', FORBIDDEN_PLAIN_PWD]) {
    if (html.includes(forbidden)) {
      throw new Error(outName + ' 包含禁止内容: ' + (forbidden === FORBIDDEN_PLAIN_PWD ? '[PLAINTEXT_PASSWORD]' : forbidden));
    }
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, outName), html, 'utf8');
  console.log('wrote docs/' + outName, (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1) + ' KB | scripts=' + scriptCount + ' OK');
}

buildOne('index.html', 'index.html', [
  'HK.createEngine', 'shared/engine.js', 'HK.mergeStates', 'HK.gradePhonetic',
  'HK.gradeMorph', 'HK.gradeCloze', 'HK.verifyLogin', 'mergeFeedbackData',
  'weightedPick', 'pickAdventureRound', 'ORACLE_LIB', 'DAYS_PLAN',
  'LEXICON', 'FEEDBACK_DATA', 'ESSAYS_DATA', 'GRAMMAR_DATA', 'EXAM_PRACTICE_DATA', 'SPRINT_PLAN_DATA', '作文升级打怪', '标点与改病句', '距下次抽奖还剩', 'window.HK_SYNC_OFF='
]);

buildOne('lexicon.html', 'lexicon.html', [
  'HK.createEngine', 'shared/engine.js', 'HK.verifyLogin', 'mergeFeedbackData',
  'getLexiconSummary', 'LEXICON', 'FEEDBACK_DATA', 'window.HK_SYNC_OFF='
]);

buildOne('report.html', 'report.html', [
  'HK.createEngine', 'shared/engine.js', 'HK.verifyLogin',
  'EXAM_PRACTICE_DATA', 'GRAMMAR_DATA', 'SPRINT_PLAN_DATA', 'window.HK_SYNC_OFF='
]);

// 独立构建无干扰「作文升格全文与提升要点」专注页 docs/essay-upgrade.html
(function buildEssayUpgradePage() {
  const srcPath = path.join(ROOT, 'frontend', 'essay-upgrade.html');
  if (!fs.existsSync(srcPath)) return;
  let html = fs.readFileSync(srcPath, 'utf8');
  if (!html.includes('<!-- HK_ESSAYS_INJECT -->')) throw new Error('essay-upgrade.html 缺少 <!-- HK_ESSAYS_INJECT -->');
  const inject = '<script>\nconst ESSAYS_DATA = ' + safeJson(essaysData) + ';\n</script>';
  html = html.replace('<!-- HK_ESSAYS_INJECT -->', function () { return inject; });

  const scriptRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  let scriptCount = 0;
  while ((match = scriptRe.exec(html)) !== null) {
    scriptCount++;
    try { new Function(match[1]); }
    catch (e) { throw new Error('essay-upgrade.html 第 ' + scriptCount + ' 个 <script> 语法错误: ' + e.message); }
  }
  for (const forbidden of ['attachAsrButton', 'SpeechRecognition', '跟读', 'fonts.googleapis.com', FORBIDDEN_PLAIN_PWD]) {
    if (html.includes(forbidden)) throw new Error('essay-upgrade.html 包含禁止内容');
  }
  fs.writeFileSync(path.join(OUT_DIR, 'essay-upgrade.html'), html, 'utf8');
  console.log('wrote docs/essay-upgrade.html', (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1) + ' KB | scripts=' + scriptCount + ' OK');
})();

// 独立构建第 21 课《大自然的声音》图文卡拉 OK 背诵馆 docs/recite-l21.html
(function buildReciteL21Page() {
  const srcPath = path.join(ROOT, 'frontend', 'recite-l21.html');
  if (!fs.existsSync(srcPath) || !reciteL21Data) return;
  let html = fs.readFileSync(srcPath, 'utf8');
  if (!html.includes('<!-- HK_RECITE_L21_INJECT -->')) throw new Error('recite-l21.html 缺少 <!-- HK_RECITE_L21_INJECT -->');
  const inject = '<script>\nconst RECITE_L21_DATA = ' + safeJson(reciteL21Data) + ';\n</script>';
  html = html.replace('<!-- HK_RECITE_L21_INJECT -->', function () { return inject; });

  const scriptRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  let scriptCount = 0;
  while ((match = scriptRe.exec(html)) !== null) {
    scriptCount++;
    try { new Function(match[1]); }
    catch (e) { throw new Error('recite-l21.html 第 ' + scriptCount + ' 个 <script> 语法错误: ' + e.message); }
  }
  for (const forbidden of ['attachAsrButton', 'SpeechRecognition', '跟读', 'fonts.googleapis.com', FORBIDDEN_PLAIN_PWD]) {
    if (html.includes(forbidden)) throw new Error('recite-l21.html 包含禁止内容: ' + forbidden);
  }
  fs.writeFileSync(path.join(OUT_DIR, 'recite-l21.html'), html, 'utf8');
  console.log('wrote docs/recite-l21.html', (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1) + ' KB | scripts=' + scriptCount + ' OK');
})();

// 独立构建面向 3 年级学生的可量化复习提纲与 6 天时间线 docs/review-outline.html
(function buildReviewOutlinePage() {
  const srcPath = path.join(ROOT, 'frontend', 'review-outline.html');
  if (!fs.existsSync(srcPath)) return;
  let html = fs.readFileSync(srcPath, 'utf8');
  if (!html.includes('<!-- HK_SPRINT_INJECT -->')) throw new Error('review-outline.html 缺少 <!-- HK_SPRINT_INJECT -->');
  const inject = '<script>\nconst SPRINT_PLAN_DATA = ' + safeJson(sprintPlanData) + ';\n</script>';
  html = html.replace('<!-- HK_SPRINT_INJECT -->', function () { return inject; });
  const outlineSync = '<script>window.HK_SYNC_BASE=' + JSON.stringify(SYNC_URL)
    + ';window.HK_SYNC_OFF=' + (SYNC_URL ? 'false' : 'true') + ';</script>';
  html = html.replace('</head>', function () { return outlineSync + '\n</head>'; });

  const scriptRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  let scriptCount = 0;
  while ((match = scriptRe.exec(html)) !== null) {
    scriptCount++;
    try { new Function(match[1]); }
    catch (e) { throw new Error('review-outline.html 第 ' + scriptCount + ' 个 <script> 语法错误: ' + e.message); }
  }
  for (const forbidden of ['attachAsrButton', 'SpeechRecognition', '跟读', 'fonts.googleapis.com', FORBIDDEN_PLAIN_PWD]) {
    if (html.includes(forbidden)) throw new Error('review-outline.html 包含禁止内容: ' + forbidden);
  }
  fs.writeFileSync(path.join(OUT_DIR, 'review-outline.html'), html, 'utf8');
  console.log('wrote docs/review-outline.html', (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1) + ' KB | scripts=' + scriptCount + ' OK');
})();

// 若存在自托管字体，同步复制到 docs/fonts/
const FONT_SRC = path.join(ROOT, 'frontend', 'fonts');
if (fs.existsSync(FONT_SRC)) {
  const fontOut = path.join(OUT_DIR, 'fonts');
  fs.mkdirSync(fontOut, { recursive: true });
  for (const f of fs.readdirSync(FONT_SRC)) {
    fs.copyFileSync(path.join(FONT_SRC, f), path.join(fontOut, f));
  }
  console.log('fonts synced: docs/fonts/');
}

console.log('HK_SYNC_OFF=' + (SYNC_URL ? 'false (' + SYNC_URL + ')' : 'true (local-only mode)'));
console.log(
  'embedded: items=' + items.length
  + ', lexicon=' + lexicon.length
  + ', overrides=' + (feedbackData.wordOverrides || []).length
  + ', days=' + daysPlanData.days.length
  + ', oracle=' + Object.keys(oracleLib).length
  + ', essays=' + essaysData.length
  + ', grammar=' + ((grammarData.punctuation || []).length + (grammarData.sentences || []).length)
);
