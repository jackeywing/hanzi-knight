/**
 * build-pages.js — 构建 GitHub Pages 静态产物 docs/index.html
 *
 * 复刻 OWK 构建防回归模式：
 *   · 内联 data/（items / days-plan / oracle-lib / lexicon / feedback）
 *   · 内联 shared/engine.js（剥离 shebang，得到 window.HK，单一真相源）
 *   · 注入 window.HK_SYNC_BASE / window.HK_SYNC_OFF（必须在 writeFileSync 之前）
 *   · 对所有 <script> 块执行 new Function 语法自检
 *   · 关键标记与已移除功能防回归断言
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

const engineSrc = fs.readFileSync(path.join(ROOT, 'shared', 'engine.js'), 'utf8')
  .replace(/^#![^\n]*\n/, '');
let html = fs.readFileSync(path.join(ROOT, 'frontend', 'index.html'), 'utf8');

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
  '</script>'
].join('\n');

const engineScript = [
  '<script>',
  '/* source: shared/engine.js */',
  engineSrc,
  '</script>'
].join('\n');

if (!html.includes('<!-- HK_DATA_INJECT -->')) {
  throw new Error('frontend/index.html 缺少 <!-- HK_DATA_INJECT --> 占位符');
}
if (!html.includes('<!-- HK_ENGINE_INJECT -->')) {
  throw new Error('frontend/index.html 缺少 <!-- HK_ENGINE_INJECT --> 占位符');
}

html = html.replace('<!-- HK_DATA_INJECT -->', function () { return dataScript; });
html = html.replace('<!-- HK_ENGINE_INJECT -->', function () { return engineScript; });

// 注入同步服务地址（必须在 writeFileSync 之前！）
const SYNC_URL = (process.env.HK_SYNC_URL || '').replace(/\/+$/, '');
const syncInject = '<script>window.HK_SYNC_BASE=' + JSON.stringify(SYNC_URL)
  + ';window.HK_SYNC_OFF=' + (SYNC_URL ? 'false' : 'true') + ';</script>';
if (!html.includes('</head>')) {
  throw new Error('frontend/index.html 缺少 </head> 标签');
}
html = html.replace('</head>', function () { return syncInject + '\n</head>'; });
if (!html.includes('window.HK_SYNC_OFF=')) {
  throw new Error('同步配置注入失败：缺少 window.HK_SYNC_OFF=');
}

// 语法自检：逐一检查所有 <script> 块
const scriptRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
let match;
let scriptCount = 0;
while ((match = scriptRe.exec(html)) !== null) {
  scriptCount++;
  try {
    new Function(match[1]);
  } catch (e) {
    throw new Error('第 ' + scriptCount + ' 个 <script> 块存在语法错误: ' + e.message);
  }
}
if (scriptCount < 3) {
  throw new Error('构建产物 <script> 块数量异常: ' + scriptCount);
}
console.log('syntax check: OK (' + scriptCount + ' script blocks)');

// 引擎导出自检（确保共享模块导出完整）
const HK_MOD = require('./shared/engine.js');
for (const fn of ['weightedPick', 'pickAdventureRound', 'gradeCloze', 'gradePhonetic', 'gradeMorph', 'mergeStates', 'createEngine']) {
  if (typeof HK_MOD[fn] !== 'function') {
    throw new Error('shared/engine.js 缺少导出函数: HK.' + fn);
  }
}

// 防回归断言：必需标记
const REQUIRED_MARKERS = [
  'HK.createEngine',
  'shared/engine.js',
  'HK.mergeStates',
  'HK.gradePhonetic',
  'HK.gradeMorph',
  'HK.gradeCloze',
  'weightedPick',
  'pickAdventureRound',
  'ORACLE_LIB',
  'DAYS_PLAN',
  'LEXICON',
  'FEEDBACK_DATA',
  '距下次抽奖还剩',
  'window.HK_SYNC_OFF='
];
for (const marker of REQUIRED_MARKERS) {
  if (!html.includes(marker)) {
    throw new Error('构建产物缺少必需标记: ' + marker);
  }
}

// 防回归断言：严禁残留已移除功能或外链字体
const FORBIDDEN_MARKERS = [
  '听写练字',
  'renderWrite',
  'write-canvas',
  'tz-box',
  'fonts.googleapis.com'
];
for (const forbidden of FORBIDDEN_MARKERS) {
  if (html.includes(forbidden)) {
    throw new Error('构建产物包含禁止内容: ' + forbidden);
  }
}

fs.mkdirSync(OUT_DIR, { recursive: true });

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

const outPath = path.join(OUT_DIR, 'index.html');
fs.writeFileSync(outPath, html, 'utf8');

console.log('wrote docs/index.html', (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1) + ' KB');
console.log('HK_SYNC_OFF=' + (SYNC_URL ? 'false (' + SYNC_URL + ')' : 'true (local-only mode)'));
console.log(
  'embedded: items=' + items.length
  + ', lexicon=' + lexicon.length
  + ', overrides=' + (feedbackData.wordOverrides || []).length
  + ', days=' + daysPlanData.days.length
  + ', oracle=' + Object.keys(oracleLib).length
);
