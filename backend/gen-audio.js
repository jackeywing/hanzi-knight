#!/usr/bin/env node
/**
 * backend/gen-audio.js — 预生成贴近千问标准女声的离线 MP3（Static-First）
 *
 * 默认供应商：阿里云 DashScope Qwen-TTS（model: qwen-tts, voice: Cherry 芊悦标准女声）
 * 备选供应商：Azure Speech（voice: zh-CN-XiaoxiaoNeural）
 *
 * 用法：
 *   node backend/gen-audio.js                    # 默认 qwen，增量生成
 *   node backend/gen-audio.js --provider azure   # 使用 Azure XiaoxiaoNeural
 *   node backend/gen-audio.js --voice Serena     # 切换千问女声音色
 *   node backend/gen-audio.js --limit 10         # 只试跑前 10 条
 *   node backend/gen-audio.js --audition         # 生成 3 条试听样本页 docs/audio/audition.html
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const AUDIO_DIR = path.join(ROOT, 'docs', 'audio');
const CLIPS_DIR = path.join(AUDIO_DIR, 'clips');
const MANIFEST = path.join(AUDIO_DIR, 'manifest.json');

const argv = process.argv.slice(2);
const argVal = (name, def) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def;
};
const PROVIDER = String(argVal('provider', 'qwen')).toLowerCase();
const LIMIT = Number(argVal('limit', 0)) || 0;
const AUDITION = argv.includes('--audition');

function loadEnv() {
  const f = path.join(__dirname, '.env');
  const env = {};
  if (fs.existsSync(f)) {
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '').trim();
    }
  }
  return env;
}
const ENV = loadEnv();
const QWEN_KEY = process.env.DASHSCOPE_API_KEY || ENV.DASHSCOPE_API_KEY || '';
const QWEN_MODEL = argVal('model', process.env.QWEN_TTS_MODEL || ENV.QWEN_TTS_MODEL || 'qwen-tts');
const QWEN_VOICE = argVal('voice', process.env.QWEN_TTS_VOICE || ENV.QWEN_TTS_VOICE || 'Cherry');
const AZ_KEY = process.env.AZURE_SPEECH_KEY || ENV.AZURE_SPEECH_KEY || '';
const AZ_REGION = process.env.AZURE_SPEECH_REGION || ENV.AZURE_SPEECH_REGION || 'eastasia';
const AZ_VOICE = argVal('voice', process.env.AZURE_SPEECH_VOICE || ENV.AZURE_SPEECH_VOICE || 'zh-CN-XiaoxiaoNeural');

function hashText(t) {
  return crypto.createHash('sha1').update(String(t)).digest('hex').slice(0, 12);
}

/** OWK 同款确定性 RMS 尾静音裁剪（峰值 2% + 300ms 尾缓冲 + 30ms 淡出，禁用 silenceremove） */
function trimTailRms(inFile, outFile) {
  const tmpWav = outFile + '.tmp.wav';
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', inFile, '-ac', '1', '-ar', '24000', tmpWav]);
  const buf = fs.readFileSync(tmpWav);
  const dataOff = buf.indexOf(Buffer.from('data')) + 8;
  const totalSamples = Math.floor((buf.length - dataOff) / 2);
  let peak = 0;
  for (let i = 0; i < totalSamples; i++) {
    const s = Math.abs(buf.readInt16LE(dataOff + i * 2));
    if (s > peak) peak = s;
  }
  const threshold = Math.max(120, peak * 0.02);
  const win = 240; // 10ms @ 24kHz
  let lastActive = totalSamples - 1;
  for (let end = totalSamples; end > win; end -= win) {
    let sumSq = 0;
    for (let i = end - win; i < end; i++) {
      const s = buf.readInt16LE(dataOff + i * 2);
      sumSq += s * s;
    }
    if (Math.sqrt(sumSq / win) >= threshold) {
      lastActive = end;
      break;
    }
  }
  const keepSec = Math.min(totalSamples, lastActive + 7200) / 24000; // +300ms 尾缓冲
  const fadeStart = Math.max(0, keepSec - 0.03);
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error', '-i', tmpWav,
    '-t', keepSec.toFixed(3),
    '-af', `afade=t=out:st=${fadeStart.toFixed(3)}:d=0.03`,
    '-codec:a', 'libmp3lame', '-b:a', '64k',
    outFile
  ]);
  fs.unlinkSync(tmpWav);
}

async function synthQwen(text, outRaw) {
  if (!QWEN_KEY) throw new Error('缺少 DASHSCOPE_API_KEY（请写入 backend/.env）');
  const res = await fetch('https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation', {
    method: 'POST',
    headers: {
      'Authorization': 'Bearer ' + QWEN_KEY,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: QWEN_MODEL,
      input: { text, voice: QWEN_VOICE }
    })
  });
  if (!res.ok) throw new Error('DashScope TTS HTTP ' + res.status + ': ' + await res.text());
  const d = await res.json();
  const audioUrl = d && d.output && d.output.audio && d.output.audio.url;
  if (!audioUrl) throw new Error('DashScope 返回缺少 audio.url');
  const ab = await (await fetch(audioUrl)).arrayBuffer();
  fs.writeFileSync(outRaw, Buffer.from(ab));
}

async function synthAzure(text, outRaw) {
  if (!AZ_KEY) throw new Error('缺少 AZURE_SPEECH_KEY（请写入 backend/.env）');
  const esc = String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const ssml = `<speak version='1.0' xml:lang='zh-CN'><voice name='${AZ_VOICE}'><prosody rate='-4%' pitch='+2%'>${esc}</prosody></voice></speak>`;
  const res = await fetch(`https://${AZ_REGION}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: 'POST',
    headers: {
      'Ocp-Apim-Subscription-Key': AZ_KEY,
      'Content-Type': 'application/ssml+xml',
      'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3'
    },
    body: ssml
  });
  if (!res.ok) throw new Error('Azure TTS HTTP ' + res.status);
  const ab = await res.arrayBuffer();
  fs.writeFileSync(outRaw, Buffer.from(ab));
}

function collectTexts() {
  const items = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'items.json'), 'utf8'));
  const lexicon = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'lexicon.json'), 'utf8'));
  const set = new Set();
  for (const it of items) {
    if (it.voicePrompt) set.add(it.voicePrompt);
    if (it.voiceHint) set.add(it.voiceHint);
    if (it.word) set.add(it.word);
  }
  for (const e of lexicon) {
    if (e.word) set.add(e.word);
    set.add('请听题：' + e.word + '！选出空位里正确的字！');
  }
  return Array.from(set);
}

async function main() {
  fs.mkdirSync(CLIPS_DIR, { recursive: true });
  const manifest = fs.existsSync(MANIFEST)
    ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8'))
    : { provider: PROVIDER, voice: PROVIDER === 'qwen' ? QWEN_VOICE : AZ_VOICE, items: {} };

  const allTexts = AUDITION
    ? ['请听题：水平线的线！选出正确的部件！', '深浅', '小鸟张开小嘴巴，口加鸟叫鸣鸣鸣。']
    : collectTexts();
  const list = LIMIT > 0 ? allTexts.slice(0, LIMIT) : allTexts;

  console.log(`gen-audio: provider=${PROVIDER} voice=${PROVIDER === 'qwen' ? QWEN_VOICE : AZ_VOICE} total=${list.length}`);
  for (let i = 0; i < list.length; i++) {
    const text = list[i];
    const rel = 'clips/' + hashText(text) + '.mp3';
    const outFile = path.join(AUDIO_DIR, rel);
    if (fs.existsSync(outFile)) { manifest.items[text] = rel; continue; }
    const rawFile = outFile + '.raw';
    if (PROVIDER === 'azure') await synthAzure(text, rawFile);
    else await synthQwen(text, rawFile);
    trimTailRms(rawFile, outFile);
    fs.unlinkSync(rawFile);
    manifest.items[text] = rel;
    console.log(`  [${i + 1}/${list.length}] ${rel}  ${text.slice(0, 24)}`);
  }

  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  execFileSync(process.execPath, [path.join(__dirname, 'build-audio-index.js')], { stdio: 'inherit' });
}

main().catch((e) => {
  console.error('❌ gen-audio failed:', e.message);
  process.exit(1);
});
