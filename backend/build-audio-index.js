#!/usr/bin/env node
/**
 * backend/build-audio-index.js — 扫描 docs/audio/ 生成轻量 index.json
 *
 * 目录或 mp3 不存在时优雅跳过（不报错），供静态前端优先播放预生成千问标准女声 MP3。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const AUDIO_DIR = path.join(ROOT, 'docs', 'audio');
const MANIFEST = path.join(AUDIO_DIR, 'manifest.json');
const INDEX_OUT = path.join(AUDIO_DIR, 'index.json');

if (!fs.existsSync(AUDIO_DIR)) {
  console.log('audio-index: skipped (docs/audio/ not created yet)');
  process.exit(0);
}

const map = {};
if (fs.existsSync(MANIFEST)) {
  try {
    const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
    if (manifest && manifest.items && typeof manifest.items === 'object') {
      for (const [text, rel] of Object.entries(manifest.items)) {
        if (fs.existsSync(path.join(AUDIO_DIR, rel))) map[text] = rel;
      }
    }
  } catch (e) {
    console.warn('audio-index: manifest parse warning:', e.message);
  }
}

const out = {
  generatedAt: new Date().toISOString(),
  count: Object.keys(map).length,
  map
};
fs.writeFileSync(INDEX_OUT, JSON.stringify(out, null, 2) + '\n', 'utf8');
console.log('audio-index: wrote docs/audio/index.json (' + out.count + ' clips)');
