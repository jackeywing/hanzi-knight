#!/usr/bin/env python3
"""
backend/gen-audio-edge.py — 零 API Key 预生成自然神经网络中文女声 MP3

默认音色：zh-CN-XiaoxiaoNeural（晓晓 · 温暖自然标准普通话女声，rate=-4%）
  — 最贴近通义千问 Cherry（芊悦）标准女声的免费神经网络音色。

用法：
  uv run --with edge-tts python3 backend/gen-audio-edge.py --audition
  uv run --with edge-tts python3 backend/gen-audio-edge.py
  uv run --with edge-tts python3 backend/gen-audio-edge.py --voice zh-CN-XiaoyiNeural --rate=-4% --force
"""
from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
AUDIO_DIR = ROOT / "docs" / "audio"
CLIPS_DIR = AUDIO_DIR / "clips"
AUDITION_DIR = AUDIO_DIR / "audition"
MANIFEST_PATH = AUDIO_DIR / "manifest.json"

COMMON_PHRASES = [
    "请听题",
    "选出空位里正确的字！",
    "再仔细读一读词语，选出正确的字哦！",
    "答对啦！",
    "合体成功！",
    "拼对啦！",
    "偏旁选对啦，但位置不对哦，换个方向摆摆看！",
    "部件选对啦，试试切换另一种方向摆摆看！",
    "部件对啦，顺序反了哦，换一下位置！",
    "这两个这样搭拼不出来哦，换个组合或方向试试！",
    "哇！恭喜你抽中了签字笔！",
    "哇！恭喜你抽中了尺子！",
    "哇！恭喜你抽中了玛瑙石！",
    "再仔细想想哦！",
    "再听一遍提示试试看！",
    "哎呀，拼成别的字啦！再想想我们要拼的字哦！",
    "答对啦！再连对一次就彻底记住咯！",
    "写出空位里正确的字！",
    "请先在田字格里写一写哦！",
    "写得真棒！",
    "哎呀，写错字啦，对照右边的范例仔细看看哦！",
    "有几笔需要改一改，对照右边的高亮范例再写一遍吧！",
    "笔顺或连笔有点小问题，点一下演示笔顺再练一遍吧！",
    "笔画细节要注意哦，对照右边高亮范例看看哪里不一样！",
    "太棒啦！本单元听写错字在五个以内，恭喜赢得一颗玛瑙石！",
    "字的整体结构不对哦，先看清上下左右再写一遍吧！",
    "部件写的先后顺序不对哦，记得先左后右、先上后下！",
]

AUDITION_VARIANTS = [
    ("xiaoxiao_std", "zh-CN-XiaoxiaoNeural", "-4%", "+0Hz", "晓晓 · 标准（默认，最贴近千问女声）"),
    ("xiaoxiao_warm", "zh-CN-XiaoxiaoNeural", "-4%", "+3Hz", "晓晓 · 亲切（略微提亮，童趣教学感）"),
    ("xiaoyi_std", "zh-CN-XiaoyiNeural", "-4%", "+0Hz", "晓伊 · 温柔（清甜柔和女声）"),
    ("xiaoyi_bright", "zh-CN-XiaoyiNeural", "-2%", "+2Hz", "晓伊 · 轻快（明快活泼女声）"),
]

AUDITION_TEXT = "请听题：水平线的线！选出正确的部件！深浅、飘扬、小鸟张开小嘴巴，口加鸟叫鸣鸣鸣。"


def text_hash(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:12]


def collect_texts() -> list[str]:
    texts: set[str] = set(COMMON_PHRASES)

    lexicon = json.loads((DATA_DIR / "lexicon.json").read_text(encoding="utf-8"))
    fb_path = DATA_DIR / "feedback.json"
    fb_extra = json.loads(fb_path.read_text(encoding="utf-8")).get("extraWords", []) if fb_path.exists() else []
    for entry in lexicon + fb_extra:
        w = entry.get("word", "").strip()
        if not w:
            continue
        texts.add(w)

    items = json.loads((DATA_DIR / "items.json").read_text(encoding="utf-8"))
    for it in items:
        for field in ("word", "voicePrompt", "voiceHint", "rhyme"):
            val = (it.get(field) or "").strip()
            if val:
                texts.add(val)
        wrong_tips = it.get("wrongTips") or {}
        if isinstance(wrong_tips, dict):
            for tip in wrong_tips.values():
                val = (tip or "").strip()
                if val:
                    texts.add(val)

    oracle_lib = json.loads((DATA_DIR / "oracle-lib.json").read_text(encoding="utf-8"))
    for entry in oracle_lib.values():
        note = (entry.get("note") or "").strip()
        if note:
            texts.add(note)

    return sorted(texts)


async def synth_one(edge_tts, text: str, out_path: Path, voice: str, rate: str, pitch: str, retries: int = 3) -> None:
    last_err = None
    for attempt in range(retries):
        try:
            communicate = edge_tts.Communicate(text=text, voice=voice, rate=rate, pitch=pitch)
            tmp_path = out_path.with_suffix(".tmp.mp3")
            await communicate.save(str(tmp_path))
            if tmp_path.stat().st_size == 0:
                raise RuntimeError("empty mp3 generated")
            tmp_path.replace(out_path)
            return
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            await asyncio.sleep(0.8 * (attempt + 1))
    raise RuntimeError(f"failed after {retries} attempts for {text!r}: {last_err}")


async def run_audition(edge_tts) -> None:
    AUDITION_DIR.mkdir(parents=True, exist_ok=True)
    rows_html = []
    for vid, voice, rate, pitch, label in AUDITION_VARIANTS:
        out = AUDITION_DIR / f"{vid}.mp3"
        print(f"  [audition] {vid}: {voice} rate={rate} pitch={pitch}")
        await synth_one(edge_tts, AUDITION_TEXT, out, voice, rate, pitch)
        rows_html.append(
            f"""<div class="card">
  <div class="head"><strong>{vid}</strong><span>{label}</span></div>
  <div class="meta">{voice} · rate={rate} · pitch={pitch}</div>
  <audio controls preload="metadata" src="audition/{vid}.mp3"></audio>
</div>"""
        )

    page = f"""<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>汉字骑士 · 中文标准女声音色试听</title>
<style>
  body{{margin:0;padding:24px;font-family:-apple-system,"PingFang SC",sans-serif;background:linear-gradient(160deg,#e0f2fe,#fefce8,#ffedd5);color:#0f172a;min-height:100vh}}
  .wrap{{max-width:720px;margin:0 auto}}
  h1{{margin:0 0 6px;font-size:22px}}
  .sub{{color:#475569;font-size:14px;margin-bottom:18px;line-height:1.5}}
  .card{{background:#fff;border:2.5px solid #bae6fd;border-radius:16px;padding:14px 16px;margin-bottom:12px;box-shadow:0 4px 0 #e0f2fe}}
  .head{{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:15px}}
  .head strong{{color:#0284c7}}
  .meta{{font-size:12px;color:#64748b;margin:4px 0 8px}}
  audio{{width:100%;height:38px}}
  .sample{{background:#fffbeb;border:2px dashed #fcd34d;border-radius:12px;padding:10px 14px;margin-bottom:16px;font-size:14px;color:#78350f}}
</style></head>
<body><div class="wrap">
  <h1>🎧 汉字骑士 · 中文标准女声音色试听</h1>
  <div class="sub">对比 4 组免费神经网络中文标准女声（当前默认已启用 <b>xiaoxiao_std</b>）。试听后告诉我你最喜欢的 ID（如 <code>xiaoxiao_warm</code>），即可一键重新生成全库 MP3。</div>
  <div class="sample">试听文本：{AUDITION_TEXT}</div>
  {''.join(rows_html)}
</div></body></html>
"""
    (AUDIO_DIR / "audition.html").write_text(page, encoding="utf-8")
    print(f"wrote {AUDIO_DIR / 'audition.html'}")


async def run_batch(edge_tts, voice: str, rate: str, pitch: str, limit: int, force: bool, conc: int) -> None:
    CLIPS_DIR.mkdir(parents=True, exist_ok=True)
    texts = collect_texts()
    if limit > 0:
        texts = texts[:limit]

    manifest = {"provider": "edge-tts", "voice": voice, "rate": rate, "pitch": pitch, "items": {}}
    if MANIFEST_PATH.exists() and not force:
        try:
            old = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
            if old.get("voice") == voice and old.get("rate") == rate and old.get("pitch") == pitch:
                manifest = old
        except Exception:  # noqa: BLE001
            pass

    pending = []
    for t in texts:
        rel = f"clips/{text_hash(t)}.mp3"
        out = AUDIO_DIR / rel
        if not force and out.exists() and out.stat().st_size > 0:
            manifest["items"][t] = rel
        else:
            pending.append((t, rel, out))

    print(f"gen-audio-edge: voice={voice} rate={rate} pitch={pitch} total={len(texts)} cached={len(texts)-len(pending)} todo={len(pending)}")

    sem = asyncio.Semaphore(conc)
    done = 0
    failed = []

    async def worker(t: str, rel: str, out: Path) -> None:
        nonlocal done
        async with sem:
            try:
                await synth_one(edge_tts, t, out, voice, rate, pitch)
                manifest["items"][t] = rel
                done += 1
                if done % 50 == 0 or done == len(pending):
                    print(f"  progress: {done}/{len(pending)}")
            except Exception as exc:  # noqa: BLE001
                failed.append((t, str(exc)))

    await asyncio.gather(*(worker(t, rel, out) for t, rel, out in pending))

    manifest["provider"] = "edge-tts"
    manifest["voice"] = voice
    manifest["rate"] = rate
    manifest["pitch"] = pitch
    MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    if failed:
        print(f"⚠️ failed clips: {len(failed)}")
        for t, err in failed[:5]:
            print(f"   - {t[:24]}: {err}")
        sys.exit(1)

    subprocess.run(["node", str(ROOT / "backend" / "build-audio-index.js")], check=True)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--voice", default="zh-CN-XiaoxiaoNeural")
    parser.add_argument("--rate", default="-4%")
    parser.add_argument("--pitch", default="+0Hz")
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--concurrency", type=int, default=8)
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--audition", action="store_true")
    args = parser.parse_args()

    try:
        import edge_tts  # type: ignore
    except ImportError:
        print("❌ 缺少 edge-tts，请使用：uv run --with edge-tts python3 backend/gen-audio-edge.py", file=sys.stderr)
        sys.exit(1)

    if args.audition:
        asyncio.run(run_audition(edge_tts))
    else:
        asyncio.run(run_batch(edge_tts, args.voice, args.rate, args.pitch, args.limit, args.force, max(1, min(12, args.concurrency))))


if __name__ == "__main__":
    main()
