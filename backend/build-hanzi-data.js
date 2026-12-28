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
const fbPath = path.join(DATA_DIR, 'feedback.json');
const feedback = fs.existsSync(fbPath) ? JSON.parse(fs.readFileSync(fbPath, 'utf8')) : {};

const chars = new Set();
const isCjk = (ch) => /[\u4e00-\u9fff]/.test(ch);

for (const e of lexicon.concat(feedback.extraWords || [])) {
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

const SAMPLE_CHARS = ['山', '坡', '未', '末', '木', '口', '霜', '线', '划', '勾', '勺', '令', '今', '风', '明', '学', '玩', '耍', '翠', '羽', '鸟', '钓', '国', '庭', '远'];
for (const ch of SAMPLE_CHARS) chars.add(ch);
// 12.24 五、六单元听写扫描件中的真实易混错字（用于 wrongChar 精确比对）
const SCAN_CONFUSION_CHARS = ['提', '贡', '史', '涂', '凉', '拘', '经', '视', '外', '羽'];
for (const ch of SCAN_CONFUSION_CHARS) chars.add(ch);

const sorted = Array.from(chars).sort();
const bundle = {};
const sample = {};
const missing = [];

function roundMedians(medians) {
  return (medians || []).map((stroke) =>
    stroke.map((pt) => [Math.round(pt[0]), Math.round(pt[1])])
  );
}

function strokeBbox(medians, idxs) {
  let minX = 9999, minY = 9999, maxX = -9999, maxY = -9999;
  for (const i of idxs) {
    const st = medians[i] || [];
    for (const [x, y] of st) {
      const sy = 900 - y;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (sy < minY) minY = sy;
      if (sy > maxY) maxY = sy;
    }
  }
  return {
    minX, maxX, minY, maxY,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
    w: Math.max(1, maxX - minX),
    h: Math.max(1, maxY - minY)
  };
}

function isContig(arr) {
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] !== arr[i - 1] + 1) return false;
  }
  return true;
}

// 少数几何边界模糊字的教科书标准结构覆写
const STRUCT_OVERRIDES = {
  '果': { t: 'single', l: '独体字' },
  '式': { t: 'half_enclose', l: '半包围结构', a: [0, 4, 5], b: [1, 2, 3], o: 'outer_first' },
  '街': { t: 'lr', l: '左右结构', a: [0, 1, 2], b: [3, 4, 5, 6, 7, 8, 9, 10, 11], o: 'a_first' },
  '医': { t: 'half_enclose', l: '半包围结构', a: [0, 6], b: [1, 2, 3, 4, 5], o: 'wrap_close_last' },
  '歪': { t: 'tb', l: '上下结构', a: [0, 1, 2, 3], b: [4, 5, 6, 7, 8], o: 'a_first' }
};

function inferStructure(ch, medians, radStrokes) {
  if (STRUCT_OVERRIDES[ch]) return STRUCT_OVERRIDES[ch];
  const n = (medians || []).length;
  const rs = (radStrokes || []).slice().filter((i) => i >= 0 && i < n).sort((a, b) => a - b);
  if (!rs.length || rs.length >= n) return { t: 'single', l: '独体字' };
  const rsSet = new Set(rs);
  const rest = [];
  for (let i = 0; i < n; i++) if (!rsSet.has(i)) rest.push(i);
  const rb = strokeBbox(medians, rs);
  const ob = strokeBbox(medians, rest);
  const dx = ob.cx - rb.cx;
  const dy = ob.cy - rb.cy;
  const xo = Math.max(0, Math.min(rb.maxX, ob.maxX) - Math.max(rb.minX, ob.minX)) / Math.min(rb.w, ob.w);
  const yo = Math.max(0, Math.min(rb.maxY, ob.maxY) - Math.max(rb.minY, ob.minY)) / Math.min(rb.h, ob.h);
  const rCont = isContig(rs);
  const oCont = isContig(rest);

  // 全包围结构（如 国/回/团/图/园/围）
  if (!rCont && oCont && xo > 0.7 && yo > 0.7 && rb.w > ob.w * 1.1 && rb.h > ob.h * 1.1) {
    return { t: 'enclose', l: '全包围结构', a: rs, b: rest, o: 'wrap_close_last' };
  }
  // 左右结构（如 玩/坡/明/飘/校/粗）
  if (Math.abs(dx) >= Math.abs(dy) * 1.35 && yo > 0.4 && xo < 0.65 && rCont && oCont) {
    const left = dx > 0 ? rs : rest;
    const right = dx > 0 ? rest : rs;
    const order = left[left.length - 1] < right[0] ? 'a_first' : (right[right.length - 1] < left[0] ? 'b_first' : 'free');
    return { t: 'lr', l: '左右结构', a: left, b: right, o: order };
  }
  // 上下结构（如 耍/翠/霜/笛/学/罚）
  if (Math.abs(dy) >= Math.abs(dx) * 1.35 && xo > 0.4 && yo < 0.65 && rCont && oCont) {
    const top = dy > 0 ? rs : rest;
    const bot = dy > 0 ? rest : rs;
    const order = top[top.length - 1] < bot[0] ? 'a_first' : (bot[bot.length - 1] < top[0] ? 'b_first' : 'free');
    return { t: 'tb', l: '上下结构', a: top, b: bot, o: order };
  }
  // 半包围结构（如 庭/床/病/远/这/迟/闹）
  if (rCont && oCont && rs.length >= 2 && rest.length >= 2) {
    const isOuterFirst = rs[rs.length - 1] < rest[0];
    const isInnerFirst = rest[rest.length - 1] < rs[0];
    const wrapsTopLeft = rb.minX <= ob.minX - 60 && rb.minY <= ob.minY - 60 && xo > 0.45 && yo > 0.45;
    const wrapsBotLeft = rb.minX <= ob.minX - 60 && rb.maxY >= ob.maxY + 20 && xo > 0.45 && yo > 0.45;
    const wrapsTopRight = rb.maxX >= ob.maxX + 60 && rb.minY <= ob.minY - 60 && xo > 0.45 && yo > 0.45;
    const wrapsArch = rb.minX <= ob.minX - 40 && rb.maxX >= ob.maxX + 40 && rb.minY <= ob.minY - 40;
    if ((wrapsTopLeft || wrapsBotLeft || wrapsTopRight || wrapsArch) && (isOuterFirst || isInnerFirst)) {
      return {
        t: 'half_enclose',
        l: '半包围结构',
        a: rs,
        b: rest,
        o: isOuterFirst ? 'outer_first' : 'inner_first'
      };
    }
  }
  return { t: 'single', l: '独体字' };
}

for (const ch of sorted) {
  const file = path.join(HWD_DIR, ch + '.json');
  if (!fs.existsSync(file)) {
    missing.push(ch);
    continue;
  }
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const medians = roundMedians(raw.medians || []);
  const entry = {
    s: raw.strokes || [],
    m: medians,
    st: inferStructure(ch, medians, raw.radStrokes || [])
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
