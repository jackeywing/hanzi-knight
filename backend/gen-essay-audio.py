#!/usr/bin/env python3
"""
backend/gen-essay-audio.py — 使用 zh-CN-XiaoxiaoNeural 为作文「升级后全文」生成标准女声朗读 MP3，
并同步提取 WordBoundary 时间戳，写入 data/essays.json 中各高亮片段的 start / end（秒）。

用法：
  uv run --with edge-tts python3 backend/gen-essay-audio.py --all
  uv run --with edge-tts python3 backend/gen-essay-audio.py smart-rabbit bike-injury
"""
import asyncio
import json
import re
import sys
from pathlib import Path

import edge_tts

ROOT = Path(__file__).resolve().parent.parent
ESSAYS_PATH = ROOT / "data" / "essays.json"
VOICE = "zh-CN-XiaoxiaoNeural"
RATE = "-6%"
PITCH = "+0Hz"

ALNUM_CJK_RE = re.compile(r"[\u4e00-\u9fff0-9A-Za-z]")


def norm_chars(s: str) -> list[str]:
    return ALNUM_CJK_RE.findall(s)


def align_segments(title: str, paragraphs: list[list[dict]], events: list[tuple[float, float, str]]) -> int:
    """将 WordBoundary 事件按字符顺序线性插值，回填每个高亮片段的 start / end。"""
    char_times: list[tuple[str, float, float]] = []
    for t_start, t_end, w_text in events:
        chars = norm_chars(w_text)
        if not chars:
            continue
        dur = max(0.02, t_end - t_start)
        step = dur / len(chars)
        for i, ch in enumerate(chars):
            char_times.append((ch, t_start + i * step, t_start + (i + 1) * step))

    if not char_times:
        raise RuntimeError("No WordBoundary events returned by edge-tts")

    cursor = 0
    total = len(char_times)

    def advance_to(ch: str) -> tuple[float, float]:
        nonlocal cursor
        # 先在局部窗口内查找精确匹配，容忍少量 TTS 分词/归一化差异
        limit = min(total, cursor + 14)
        for idx in range(cursor, limit):
            if char_times[idx][0] == ch:
                cursor = idx + 1
                return char_times[idx][1], char_times[idx][2]
        # 兜底：推进 1 个位置或复用最后一个时间点
        if cursor < total:
            t0, t1 = char_times[cursor][1], char_times[cursor][2]
            cursor += 1
            return t0, t1
        return char_times[-1][1], char_times[-1][2]

    # 跳过标题字符
    for ch in norm_chars(title):
        advance_to(ch)

    updated = 0
    prev_end = 0.0
    for segs in paragraphs:
        for seg in segs:
            chars = norm_chars(seg.get("t", ""))
            if not chars:
                continue
            first_t = None
            last_t = None
            for ch in chars:
                t0, t1 = advance_to(ch)
                if first_t is None:
                    first_t = t0
                last_t = t1
            if seg.get("dim"):
                start = round(max(0.01, first_t), 2)
                end = round(max(start + 0.1, last_t), 2)
                if start < prev_end - 0.5:
                    raise RuntimeError(
                        f"Non-monotonic timestamp for segment {seg.get('t','')[:12]!r}: {start} < {prev_end}"
                    )
                seg["start"] = start
                seg["end"] = end
                prev_end = end
                updated += 1
    return updated


async def synth_essay(essays: list[dict], essay_id: str) -> None:
    essay = next((e for e in essays if e.get("id") == essay_id), None)
    if not essay or not essay.get("upgradedEssay"):
        raise SystemExit(f"Essay not found or missing upgradedEssay: {essay_id}")

    title = essay["title"].strip()
    paragraphs = essay["upgradedEssay"]["paragraphs"]
    paras = ["".join(seg.get("t", "") for seg in p).strip() for p in paragraphs]
    full_text = f"{title}。\n\n" + "\n\n".join(paras)

    out_dir = ROOT / "docs" / "essays" / essay_id
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / "reading.mp3"
    tmp_path = out_dir / "reading.tmp.mp3"

    audio_chunks: list[bytes] = []
    events: list[tuple[float, float, str]] = []
    communicate = edge_tts.Communicate(
        text=full_text,
        voice=VOICE,
        rate=RATE,
        pitch=PITCH,
        boundary="WordBoundary",
    )
    async for msg in communicate.stream():
        mtype = msg.get("type")
        if mtype == "audio":
            audio_chunks.append(msg["data"])
        elif mtype == "WordBoundary":
            t0 = msg["offset"] / 1e7
            t1 = (msg["offset"] + msg["duration"]) / 1e7
            events.append((t0, t1, msg.get("text", "")))

    if not audio_chunks:
        raise RuntimeError(f"Generated empty MP3 for {essay_id}")
    tmp_path.write_bytes(b"".join(audio_chunks))
    tmp_path.replace(out_path)

    n_spans = align_segments(title, paragraphs, events)
    essay["upgradedEssay"]["audio"] = f"essays/{essay_id}/reading.mp3"
    last_ts = events[-1][1] if events else 0.0
    print(
        f"OK: {essay_id} -> {out_path.name} ({out_path.stat().st_size / 1024:.1f} KB, "
        f"dur~{last_ts:.1f}s, events={len(events)}, spans={n_spans})"
    )


async def main() -> None:
    essays = json.loads(ESSAYS_PATH.read_text(encoding="utf-8"))
    args = sys.argv[1:]
    if not args or "--all" in args:
        targets = [e["id"] for e in essays if e.get("upgradedEssay")]
    else:
        targets = args
    for essay_id in targets:
        await synth_essay(essays, essay_id)
    ESSAYS_PATH.write_text(json.dumps(essays, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"SAVED: {ESSAYS_PATH}")


if __name__ == "__main__":
    asyncio.run(main())
