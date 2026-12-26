/**
 * backend/build-hanzi-data.js — 从 Make Me a Hanzi (hanzi-writer-data) 构建单文件笔顺数据束
 *
 * 输出：
 *   - docs/hanzi-data/bundle.js   （window.HK_HANZI_DATA，覆盖词库/精做题/干扰字全部汉字）
 *   - data/hanzi-sample-test.json （精简 16 字样本，用于 Node 单元测试快速加载）
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const OUT_DIR = path.join(ROOT, 'docs', 'hanzi-data');
const HWD_DIR = path.join(ROOT, 'node_modules', 'hanzi-writer-data');

if (!fs.existsSync(HWD_DIR)) {
  console.error('缺少 node_modules/hanzi-writer-data，请先运行: npm install --save-dev hanzi-writer-data');
  process.exit(1);
}

const lexicon = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'lexicon.json'), 'utf8'));
const items = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'items.json'), 'utf8'));

const chars = new Set();
const isCjk = (ch) => /[\u4e00-\u9fff]/.test(ch);

for (const e of lexicon) {
  for (const ch of Array.from(e.word || '')) if (isCjk(ch)) chars.add(ch);
  for (const d of (e.distractors || [])) {
    for (const ch of Array.from(d || '')) if (isCjk(ch)) chars.add(ch);
  }
}
for (const it of items) {
  for (const ch of Array.from(it.char || '')) if (isCjk(ch)) chars.add(ch);
  if (it.compare && it.compare.rightChar) {
    for (const ch of Array.from(it.compare.rightChar)) if (isCjk(ch)) chars.add(ch);
  }
}

const SAMPLE_CHARS = ['山', '坡', '未', '末', '木', '口', '霜', '线', '划', '勾', '勺', '令', '今', '风', '明', '学', '玩', '耍', '翠', '鸟'];
for (const ch of SAMPLE_CHARS) chars.add(ch);

const sorted = Array.from(chars).sort();
const bundle = {};
const sample = {};
const missing = [];

function roundMedians(medians) {
  return (medians || []).map((stroke) =>
    stroke.map((pt) => [Math.round(pt[0]), Math.round(pt[1])])
  );
}

for (const ch of sorted) {
  const file = path.join(HWD_DIR, ch + '.json');
  if (!fs.existsSync(file)) {
    missing.push(ch);
    continue;
  }
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const entry = {
    s: raw.strokes || [],
    m: roundMedians(raw.medians || [])
  };
  bundle[ch] = entry;
  if (SAMPLE_CHARS.includes(ch)) sample[ch] = entry;
}

fs.mkdirSync(OUT_DIR, { recursive: true });
const js = '/* Make Me a Hanzi (hanzi-writer-data) subset for Hanzi Knight */\n'
  + 'window.HK_HANZI_DATA=' + JSON.stringify(bundle) + ';\n';
const outPath = path.join(OUT_DIR, 'bundle.js');
fs.writeFileSync(outPath, js, 'utf8');

const samplePath = path.join(DATA_DIR, 'hanzi-sample-test.json');
fs.writeFileSync(samplePath, JSON.stringify(sample), 'utf8');

const kb = (Buffer.byteLength(js, 'utf8') / 1024).toFixed(1);
console.log('build-hanzi-data: OK');
console.log('  wrote docs/hanzi-data/bundle.js:', kb, 'KB | chars:', Object.keys(bundle).length);
console.log('  wrote data/hanzi-sample-test.json | chars:', Object.keys(sample).length);
if (missing.length) {
  console.warn('  missing in hanzi-writer-data (' + missing.length + '):', missing.join(''));
}
