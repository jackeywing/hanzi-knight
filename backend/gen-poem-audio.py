#!/usr/bin/env python3
"""
backend/gen-poem-audio.py — 使用 zh-CN-XiaoxiaoNeural 为 6 首带注释古诗生成
「完整朗读 + 逐句注释词义与整句意思讲解」标准女声 MP3。

用法：
  uv run --with edge-tts python3 backend/gen-poem-audio.py
"""
import asyncio
import json
from pathlib import Path

import edge_tts

ROOT = Path(__file__).resolve().parent.parent
DATA_PATH = ROOT / "data" / "poem-audio.json"
OUT_DIR = ROOT / "docs" / "audio" / "poems"
VOICE = "zh-CN-XiaoxiaoNeural"
RATE = "-15%"
PITCH = "+0Hz"


async def gen_one(item: dict) -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_file = OUT_DIR / f"{item['id']}.mp3"
    comm = edge_tts.Communicate(item["ttsScript"], VOICE, rate=RATE, pitch=PITCH)
    await comm.save(str(out_file))
    size_kb = out_file.stat().st_size / 1024
    print(f"generated {out_file.relative_to(ROOT)} ({size_kb:.1f} KB)")


async def main() -> None:
    items = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    for it in items:
        await gen_one(it)
    print(f"done: {len(items)} poem audio files")


if __name__ == "__main__":
    asyncio.run(main())
