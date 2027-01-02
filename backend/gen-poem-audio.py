#!/usr/bin/env python3
"""
backend/gen-poem-audio.py — 使用 zh-CN-XiaoxiaoNeural 为 6 首带注释古诗生成
参考「凯叔讲故事 / 凯叔诗词来了」双段语速与自然气口停顿的干声 MP3：
  1. 古诗完整朗读段（舒缓吟诵，RECITE_RATE = "-26%"）：
     - 标题后停顿 0.55s
     - 朝代作者后停顿 0.75s
     - 诗句联间停顿 0.65s
     - 全诗读完留白 1.50s（让真实古筝/古琴配乐自然呼吸）
  2. 逐句注释与句意讲解段（娓娓道来，EXPLAIN_RATE = "-20%"）：
     - 每段（「下面我们逐句讲解…」「先说题目：」「第一句：」…「第四句：」）之间停顿 0.75s

输出直接写入 backend/.cache/poem-voice-raw/<id>.mp3，随后运行：
  python3 backend/mix-poem-bgm.py
即可重新混入真实中国古典名曲录音。

用法：
  uv run --with edge-tts python3 backend/gen-poem-audio.py
"""
import asyncio
import json
import re
import shutil
import subprocess
from pathlib import Path

import edge_tts

ROOT = Path(__file__).resolve().parent.parent
DATA_PATH = ROOT / "data" / "poem-audio.json"
RAW_CACHE = ROOT / "backend" / ".cache" / "poem-voice-raw"
SEG_ROOT = ROOT / "backend" / ".cache" / "poem-tts-segs"

VOICE = "zh-CN-XiaoxiaoNeural"
RECITE_RATE = "-26%"
EXPLAIN_RATE = "-20%"
PITCH = "+0Hz"
SEP = "……下面我们逐句讲解注释词和诗句的意思。"


def split_recite_segments(recite_text: str) -> list[tuple[str, float]]:
    parts = [p.strip() for p in recite_text.split("。") if p.strip()]
    segs: list[tuple[str, float]] = []
    for i, p in enumerate(parts):
        text = p + "。"
        if i == len(parts) - 1:
            pause = 1.50  # 全诗读完后留白，让配乐自然呼吸
        elif i == 0:
            pause = 0.55  # 标题后气口
        elif i == 1:
            pause = 0.75  # 朝代作者后气口
        else:
            pause = 0.65  # 联间气口
        segs.append((text, pause))
    return segs


def split_explain_segments(explain_text: str) -> list[tuple[str, float]]:
    # 保留「先说题目：」「第一句：」「第二句：」「第三句：」「第四句：」完整开头
    chunks = re.split(r"(?=(?:先说题目：|第[一二三四]句：))", explain_text.strip())
    chunks = [c.strip() for c in chunks if c.strip()]
    segs: list[tuple[str, float]] = []
    for i, c in enumerate(chunks):
        pause = 0.0 if i == len(chunks) - 1 else 0.75
        segs.append((c, pause))
    return segs


def probe_duration(path: Path) -> float:
    out = subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", str(path)],
        text=True,
    ).strip()
    return float(out)


async def synth_seg(text: str, rate: str, out_path: Path) -> None:
    comm = edge_tts.Communicate(text, VOICE, rate=rate, pitch=PITCH)
    await comm.save(str(out_path))


def concat_with_pauses(seg_files: list[tuple[Path, float]], out_mp3: Path) -> None:
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
    filter_parts = []
    concat_inputs = []
    idx = 0
    for mp3_path, pause_s in seg_files:
        cmd += ["-i", str(mp3_path)]
        filter_parts.append(f"[{idx}:a]aformat=sample_rates=44100:channel_layouts=stereo[a{idx}]")
        concat_inputs.append(f"[a{idx}]")
        idx += 1
        if pause_s > 0.0:
            filter_parts.append(
                f"anullsrc=r=44100:cl=stereo:d={pause_s:.2f}[s{idx}]"
            )
            concat_inputs.append(f"[s{idx}]")

    n_concat = len(concat_inputs)
    filter_complex = ";".join(filter_parts) + f";{''.join(concat_inputs)}concat=n={n_concat}:v=0:a=1[out]"
    cmd += [
        "-filter_complex", filter_complex,
        "-map", "[out]",
        "-ar", "44100", "-ac", "2", "-b:a", "128k",
        str(out_mp3),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"ffmpeg concat failed for {out_mp3.name}: {res.stderr}")


async def gen_one(item: dict) -> None:
    pid = item["id"]
    script = item["ttsScript"].strip()
    if SEP not in script:
        raise ValueError(f"separator not found in {pid} ttsScript")

    recite_part, rest = script.split(SEP, 1)
    intro = "下面我们逐句讲解注释词和诗句的意思。"
    recite_segs = split_recite_segments(recite_part)
    explain_segs = [(intro, 0.75)] + split_explain_segments(rest)

    seg_dir = SEG_ROOT / pid
    if seg_dir.exists():
        shutil.rmtree(seg_dir)
    seg_dir.mkdir(parents=True, exist_ok=True)
    RAW_CACHE.mkdir(parents=True, exist_ok=True)

    ordered: list[tuple[Path, float]] = []
    n = 0
    for text, pause in recite_segs:
        f = seg_dir / f"seg-{n:02d}.mp3"
        await synth_seg(text, RECITE_RATE, f)
        ordered.append((f, pause))
        n += 1
    for text, pause in explain_segs:
        f = seg_dir / f"seg-{n:02d}.mp3"
        await synth_seg(text, EXPLAIN_RATE, f)
        ordered.append((f, pause))
        n += 1

    out_file = RAW_CACHE / f"{pid}.mp3"
    concat_with_pauses(ordered, out_file)
    dur = probe_duration(out_file)
    size_kb = out_file.stat().st_size / 1024
    print(f"generated {pid}: {len(ordered)} segs | dur={dur:.1f}s | {size_kb:.1f} KB")


async def main() -> None:
    items = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    for it in items:
        await gen_one(it)
    print(f"done: {len(items)} Kaishu-paced dry voice tracks -> {RAW_CACHE.relative_to(ROOT)}")


if __name__ == "__main__":
    asyncio.run(main())
