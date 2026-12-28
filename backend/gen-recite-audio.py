#!/usr/bin/env python3
"""
backend/gen-recite-audio.py — 为第 21 课《大自然的声音》第 2、3 段生成标准女声伴唱 MP3 与逐字卡拉 OK 时间戳

用法：
  uv run --with edge-tts python3 backend/gen-recite-audio.py
"""
import asyncio
import json
import re
from pathlib import Path

import edge_tts

ROOT = Path(__file__).resolve().parent.parent
OUT_JSON = ROOT / "data" / "recite-l21.json"
OUT_AUDIO_DIR = ROOT / "docs" / "recite" / "l21"

VOICE = "zh-CN-XiaoxiaoNeural"
RATE = "-10%"
PITCH = "+0Hz"

ALNUM_CJK_RE = re.compile(r"[\u4e00-\u9fff0-9A-Za-z]")

DATA = {
    "lesson": 21,
    "title": "大自然的声音",
    "subtitle": "第 2、3 段 · 图文卡拉 OK 背诵馆",
    "paragraphs": [
        {
            "id": "p2",
            "num": 2,
            "label": "🌬️ 第2段 · 风",
            "theme": "wind",
            "summary": "先总说“风是音乐家”，再写手风琴和树叶歌手，接着对比不一样的树叶和季节，最后用微风与狂风画句号。",
            "audio": "recite/l21/p2.mp3",
            "lines": [
                {
                    "id": "p2-1",
                    "sceneKey": "wind-accordion",
                    "badge": "① 总起句",
                    "cue": "风是音乐家，森林里拉手风琴",
                    "text": "风，是大自然的音乐家。他会在森林里演奏他的手风琴。",
                    "keywords": ["风", "音乐家", "森林", "演奏", "手风琴"],
                    "pinyin": {"奏": "zòu"}
                },
                {
                    "id": "p2-2",
                    "sceneKey": "leaf-singer",
                    "badge": "② 树叶歌手",
                    "cue": "翻动树叶 → 像歌手唱歌",
                    "text": "当他翻动树叶，树叶便像歌手一样，唱出各种不同的歌曲。",
                    "keywords": ["翻动", "树叶", "歌手", "各种不同", "歌曲"],
                    "pinyin": {"翻": "fān"}
                },
                {
                    "id": "p2-3",
                    "sceneKey": "seasons-leaves",
                    "badge": "③ 对比排比",
                    "cue": "树叶不同→声音；季节不同→音乐",
                    "text": "不一样的树叶，有不一样的声音；不一样的季节，有不一样的音乐。",
                    "keywords": ["不一样", "树叶", "声音", "季节", "音乐"],
                    "pinyin": {}
                },
                {
                    "id": "p2-4",
                    "sceneKey": "breeze-whisper",
                    "badge": "④ 轻柔画面",
                    "cue": "微风拂过 → 呢喃细语 → 温柔",
                    "text": "当微风拂过，那声音轻轻柔柔的，好像呢喃细语，让人感受到大自然的温柔；",
                    "keywords": ["微风", "轻轻柔柔", "呢喃细语", "温柔"],
                    "pinyin": {"呢": "ní", "喃": "nán", "拂": "fú"}
                },
                {
                    "id": "p2-5",
                    "sceneKey": "gale-symphony",
                    "badge": "⑤ 狂风高潮",
                    "cue": "狂风吹起 → 雄伟乐曲 → 威力",
                    "text": "当狂风吹起，整座森林都激动起来，合奏出一首雄伟的乐曲，那声音充满力量，令人感受到大自然的威力。",
                    "keywords": ["狂风", "激动", "合奏", "雄伟", "充满力量", "威力"],
                    "pinyin": {"激": "jī", "伟": "wěi", "充": "chōng", "威": "wēi"}
                }
            ]
        },
        {
            "id": "p3",
            "num": 3,
            "label": "💧 第3段 · 水",
            "theme": "water",
            "summary": "先总说“水也是音乐家”，下雨玩打击乐器，再用拟声词写万物发声，最后从山中小曲唱到海洋大合唱。",
            "audio": "recite/l21/p3.mp3",
            "lines": [
                {
                    "id": "p3-1",
                    "sceneKey": "water-percussion",
                    "badge": "① 总起句",
                    "cue": "水也是音乐家，下雨玩打击乐器",
                    "text": "水，也是大自然的音乐家。下雨的时候，他喜欢玩打击乐器。",
                    "keywords": ["水", "音乐家", "下雨", "打击乐器"],
                    "pinyin": {"击": "jī", "器": "qì"}
                },
                {
                    "id": "p3-2",
                    "sceneKey": "raindrop-concert",
                    "badge": "② 音乐会开场",
                    "cue": "小雨滴敲敲打打 → 热闹开场",
                    "text": "小雨滴敲敲打打，一场热闹的音乐会便开始了。",
                    "keywords": ["小雨滴", "敲敲打打", "热闹", "音乐会", "开始"],
                    "pinyin": {"敲": "qiāo"}
                },
                {
                    "id": "p3-3",
                    "sceneKey": "raindrop-ripples",
                    "badge": "③ 拟声词",
                    "cue": "滴滴答答……叮叮咚咚……",
                    "text": "滴滴答答……叮叮咚咚……",
                    "keywords": ["滴滴答答", "叮叮咚咚"],
                    "pinyin": {"答": "dā", "咚": "dōng"}
                },
                {
                    "id": "p3-4",
                    "sceneKey": "forest-house-chain",
                    "badge": "④ 顶真衔接",
                    "cue": "树林→树叶，房子→屋顶和窗户",
                    "text": "所有的树林，树林里的每片树叶，所有的房子，房子的屋顶和窗户，都发出不同的声音。",
                    "keywords": ["树林", "树叶", "房子", "屋顶", "窗户", "不同"],
                    "pinyin": {"窗": "chuāng"}
                },
                {
                    "id": "p3-5",
                    "sceneKey": "stream-river-sea",
                    "badge": "⑤ 三级水流",
                    "cue": "小溪淙淙 → 河流潺潺 → 大海哗哗",
                    "text": "当小雨滴汇聚起来，他们便一起唱着歌：小溪淙淙，流向河流；河流潺潺，流向大海；大海哗哗，汹涌澎湃。",
                    "keywords": ["汇聚", "小溪", "淙淙", "河流", "潺潺", "大海", "哗哗", "汹涌澎湃"],
                    "pinyin": {"汇": "huì", "淙": "cóng", "潺": "chán", "汹": "xiōng", "澎": "péng", "湃": "pài"}
                },
                {
                    "id": "p3-6",
                    "sceneKey": "ocean-chorus",
                    "badge": "⑥ 气势收尾",
                    "cue": "轻快山中小曲 → 波澜壮阔大合唱",
                    "text": "从一首轻快的山中小曲，唱到波澜壮阔的海洋大合唱。",
                    "keywords": ["轻快", "山中小曲", "波澜壮阔", "海洋大合唱"],
                    "pinyin": {"澜": "lán", "阔": "kuò"}
                }
            ]
        }
    ]
}


def align_paragraph_chars(para: dict, events: list[tuple[float, float, str]]) -> None:
    char_events: list[tuple[str, float, float]] = []
    for t0, t1, wtext in events:
        chs = ALNUM_CJK_RE.findall(wtext)
        if not chs:
            continue
        dur = max(0.02, t1 - t0)
        step = dur / len(chs)
        for i, ch in enumerate(chs):
            char_events.append((ch, t0 + i * step, t0 + (i + 1) * step))

    if not char_events:
        raise RuntimeError(f"No WordBoundary events returned for {para['id']}")

    cursor = 0
    total = len(char_events)
    last_end = 0.0

    def take_char(ch: str) -> tuple[float, float]:
        nonlocal cursor, last_end
        limit = min(total, cursor + 16)
        for idx in range(cursor, limit):
            if char_events[idx][0] == ch:
                t0, t1 = char_events[idx][1], char_events[idx][2]
                cursor = idx + 1
                t0 = max(t0, last_end - 0.01)
                t1 = max(t0 + 0.02, t1)
                last_end = t1
                return t0, t1
        if cursor < total:
            t0, t1 = char_events[cursor][1], char_events[cursor][2]
            cursor += 1
            t0 = max(t0, last_end - 0.01)
            t1 = max(t0 + 0.02, t1)
            last_end = t1
            return t0, t1
        t0 = last_end
        t1 = last_end + 0.05
        last_end = t1
        return t0, t1

    for line in para["lines"]:
        text = line["text"]
        char_times = []
        line_start = None
        line_end = last_end
        for ch in text:
            if ALNUM_CJK_RE.match(ch):
                t0, t1 = take_char(ch)
                t0r, t1r = round(t0, 3), round(t1, 3)
                if line_start is None:
                    line_start = t0r
                line_end = t1r
                char_times.append([t0r, t1r])
            else:
                pt = round(last_end, 3)
                char_times.append([pt, pt])
        line["start"] = line_start if line_start is not None else round(last_end, 3)
        line["end"] = max(line["start"] + 0.1, round(line_end, 3))
        line["charTimes"] = char_times


async def synth_para(para: dict) -> None:
    full_text = "".join(ln["text"] for ln in para["lines"])
    OUT_AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    out_path = OUT_AUDIO_DIR / f"{para['id']}.mp3"
    tmp_path = OUT_AUDIO_DIR / f"{para['id']}.tmp.mp3"

    audio_chunks: list[bytes] = []
    events: list[tuple[float, float, str]] = []
    comm = edge_tts.Communicate(
        text=full_text,
        voice=VOICE,
        rate=RATE,
        pitch=PITCH,
        boundary="WordBoundary",
    )
    async for msg in comm.stream():
        mtype = msg.get("type")
        if mtype == "audio":
            audio_chunks.append(msg["data"])
        elif mtype == "WordBoundary":
            t0 = msg["offset"] / 1e7
            t1 = (msg["offset"] + msg["duration"]) / 1e7
            events.append((t0, t1, msg.get("text", "")))

    if not audio_chunks:
        raise RuntimeError(f"Empty audio for {para['id']}")
    tmp_path.write_bytes(b"".join(audio_chunks))
    tmp_path.replace(out_path)

    align_paragraph_chars(para, events)
    para["duration"] = round(para["lines"][-1]["end"] + 0.3, 2)
    print(
        f"OK {para['id']}: {out_path.name} ({out_path.stat().st_size / 1024:.1f} KB, "
        f"dur~{para['duration']:.1f}s, events={len(events)}, lines={len(para['lines'])})"
    )


async def main() -> None:
    for para in DATA["paragraphs"]:
        await synth_para(para)
    OUT_JSON.write_text(json.dumps(DATA, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"SAVED: {OUT_JSON}")


if __name__ == "__main__":
    asyncio.run(main())
