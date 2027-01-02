#!/usr/bin/env python3
"""
backend/mix-poem-bgm.py — 为 6 首古诗朗读与精讲音频混入真实的中国古典名曲录音
（按每首诗的意境与地理单独选曲，低音量暖化 + 人声出现时侧链闪避）。

特点：
  - 干声朗读读取自 backend/.cache/poem-voice-raw/<id>.mp3（绝不覆盖干声）。
  - 真实古典配乐读取自 backend/.cache/poem-bgm-real/<file>。
  - 开头留 1.5 秒轻柔引子，人声开始时配乐自动压低（sidechaincompress），结尾淡出。
"""
import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_PATH = ROOT / "data" / "poem-audio.json"
POEM_DIR = ROOT / "docs" / "audio" / "poems"
RAW_CACHE = ROOT / "backend" / ".cache" / "poem-voice-raw"
REAL_BGM_DIR = ROOT / "backend" / ".cache" / "poem-bgm-real"

# 每首古诗对应的真实古典名曲录音及轻柔混音参数
REAL_BGM = {
    "shan-xing": {
        "file": "shan-xing.mp3",          # 经典民乐《渔舟唱晚》
        "start_s": 0.0,
        "gain": 0.16,
    },
    "wang-tianmenshan": {
        "file": "wang-tianmenshan.mp3",   # 古筝独奏《高山流水》（付娜）
        "start_s": 1.6,
        "gain": 0.16,
    },
    "wang-dongting": {
        "file": "wang-dongting.mp3",      # 传统民乐《月儿高》
        "start_s": 0.0,
        "gain": 0.15,
    },
    "ye-shu-suo-jian": {
        "file": "ye-shu-suo-jian.mp3",    # 古筝独奏《阳关三叠》
        "start_s": 0.0,
        "gain": 0.16,
    },
    "lu-zhai": {
        "file": "lu-zhai.ogg",            # 古琴名曲《平沙落雁》
        "start_s": 0.0,
        "gain": 0.18,
    },
    "yin-hu-shang": {
        "file": "yin-hu-shang.mp3",       # 古筝独奏《平湖秋月》（付娜）
        "start_s": 2.1,
        "gain": 0.16,
    },
}


def probe_duration(path: Path) -> float:
    out = subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", str(path)],
        text=True,
    ).strip()
    return float(out)


def mix_one(item: dict) -> None:
    pid = item["id"]
    cfg = REAL_BGM[pid]
    raw_mp3 = RAW_CACHE / f"{pid}.mp3"
    bgm_file = REAL_BGM_DIR / cfg["file"]
    final_mp3 = POEM_DIR / f"{pid}.mp3"

    if not raw_mp3.exists():
        raise FileNotFoundError(f"missing dry voice cache: {raw_mp3}")
    if not bgm_file.exists():
        raise FileNotFoundError(f"missing real BGM recording: {bgm_file}")

    voice_dur = probe_duration(raw_mp3)
    total_dur = voice_dur + 4.0  # 1.5s 前奏 + 2.5s 尾音渐弱
    fade_out_start = max(0.5, total_dur - 2.8)
    start_s = float(cfg.get("start_s", 0.0))
    gain = float(cfg.get("gain", 0.16))

    # 混音：
    # - 人声延迟 1.5s 并微提，分出 sidechain 控制信号
    # - 真实乐曲循环/裁剪至 total_dur，轻度响度均衡 + 暖化低通 + 淡入淡出 + 低音量
    # - sidechaincompress 在人声出现时自动柔和压低配乐
    filter_complex = (
        f"[0:a]aformat=sample_rates=44100:channel_layouts=stereo,"
        f"adelay=1500|1500,volume=1.08,asplit=2[voice][sc];"
        f"[1:a]aformat=sample_rates=44100:channel_layouts=stereo,"
        f"atrim=0:{total_dur:.2f},asetpts=PTS-STARTPTS,"
        f"dynaudnorm=f=180:g=11:p=0.9,"
        f"lowpass=f=3600,"
        f"afade=t=in:st=0:d=1.5,afade=t=out:st={fade_out_start:.2f}:d=2.8,"
        f"volume={gain:.2f}[bgm0];"
        f"[bgm0][sc]sidechaincompress=threshold=0.025:ratio=3.5:attack=40:release=450[bgm];"
        f"[voice][bgm]amix=inputs=2:duration=longest:dropout_transition=2:normalize=0,"
        f"alimiter=limit=0.95[out]"
    )
    cmd = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-i", str(raw_mp3),
        "-ss", f"{start_s:.2f}", "-stream_loop", "-1", "-i", str(bgm_file),
        "-filter_complex", filter_complex,
        "-map", "[out]",
        "-ar", "44100", "-ac", "2", "-b:a", "128k",
        str(final_mp3),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"ffmpeg failed for {pid}: {res.stderr}")

    size_kb = final_mp3.stat().st_size / 1024
    print(f"mixed {pid} <- {bgm_file.name}: voice={voice_dur:.1f}s -> total={total_dur:.1f}s | {size_kb:.1f} KB")


def main() -> None:
    POEM_DIR.mkdir(parents=True, exist_ok=True)
    items = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    for it in items:
        mix_one(it)
    print(f"done: {len(items)} poems mixed with real classical recordings")


if __name__ == "__main__":
    main()
