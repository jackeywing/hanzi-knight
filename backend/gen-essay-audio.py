#!/usr/bin/env python3
"""
backend/gen-essay-audio.py — 使用 zh-CN-XiaoxiaoNeural 为指定作文的「升级后全文」生成标准女声朗读 MP3

用法：
  uv run --with edge-tts python3 backend/gen-essay-audio.py bike-injury
"""
import asyncio
import json
import sys
from pathlib import Path

import edge_tts

ROOT = Path(__file__).resolve().parent.parent
ESSAYS_PATH = ROOT / "data" / "essays.json"
VOICE = "zh-CN-XiaoxiaoNeural"
RATE = "-6%"
PITCH = "+0Hz"


async def synth_essay(essay_id: str) -> None:
    essays = json.loads(ESSAYS_PATH.read_text(encoding="utf-8"))
    essay = next((e for e in essays if e.get("id") == essay_id), None)
    if not essay or not essay.get("upgradedEssay"):
        raise SystemExit(f"Essay not found or missing upgradedEssay: {essay_id}")

    title = essay["title"].strip()
    paras = ["".join(seg.get("t", "") for seg in p).strip() for p in essay["upgradedEssay"]["paragraphs"]]
    # 标题与段落之间自然停顿
    full_text = f"{title}。\n\n" + "\n\n".join(paras)

    out_dir = ROOT / "docs" / "essays" / essay_id
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / "reading.mp3"
    tmp_path = out_dir / "reading.tmp.mp3"

    communicate = edge_tts.Communicate(text=full_text, voice=VOICE, rate=RATE, pitch=PITCH)
    await communicate.save(str(tmp_path))
    if tmp_path.stat().st_size == 0:
        raise RuntimeError("Generated empty MP3")
    tmp_path.replace(out_path)
    print(f"OK: wrote {out_path} ({out_path.stat().st_size / 1024:.1f} KB, chars={len(full_text)})")


if __name__ == "__main__":
    target = sys.argv[1] if len(sys.argv) > 1 else "bike-injury"
    asyncio.run(synth_essay(target))
