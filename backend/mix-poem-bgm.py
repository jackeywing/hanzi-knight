#!/usr/bin/env python3
"""
backend/mix-poem-bgm.py — 为 6 首古诗朗读与精讲音频合成并混入贴合意境的低音量中国古典配乐
（古筝 / 古琴泛音 / 轻柔洞箫五声音阶，纯标准库 Karplus-Strong 物理建模 + ffmpeg 混音与侧链闪避）。

特点：
  - 首次运行会把干声 MP3 备份至 backend/.cache/poem-voice-raw/<id>.mp3，避免重复叠混。
  - 开头留 1.2 秒轻柔古筝引子，人声开始时配乐自动压低（sidechaincompress），结尾淡出。
"""
import json
import math
import random
import shutil
import subprocess
import struct
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_PATH = ROOT / "data" / "poem-audio.json"
POEM_DIR = ROOT / "docs" / "audio" / "poems"
RAW_CACHE = ROOT / "backend" / ".cache" / "poem-voice-raw"
TMP_BGM = ROOT / "backend" / ".cache" / "poem-bgm-wav"
SR = 44100

# 按每首古诗意境匹配五声音阶、速度、音色与乐句
PROFILES = {
    "shan-xing": {
        "seed": 101,
        "bpm": 78,
        "mode": "guzheng",
        "xiao_gain": 0.10,
        "decay": 0.9962,
        # D 宫五声（D E F# A B）— 明朗秋韵古筝
        "scale": [146.83, 164.81, 185.00, 220.00, 246.94, 293.66, 329.63, 369.99, 440.00, 493.88, 587.33],
        "drone": 146.83,
        "motif": [5, 7, 8, 9, 8, 7, 5, 3, 5, 6, 8, 7, 5, 4, 3, 5],
        "intro_arp": [0, 3, 5, 7, 8, 10],
    },
    "wang-tianmenshan": {
        "seed": 202,
        "bpm": 86,
        "mode": "guzheng",
        "xiao_gain": 0.13,
        "decay": 0.9966,
        # G 徵五声（G A B D E）— 豪迈山水古筝
        "scale": [196.00, 220.00, 246.94, 293.66, 329.63, 392.00, 440.00, 493.88, 587.33, 659.25, 783.99],
        "drone": 146.83,
        "motif": [3, 5, 7, 8, 10, 8, 7, 5, 3, 4, 5, 7, 8, 5, 4, 3],
        "intro_arp": [0, 2, 3, 5, 7, 8, 10],
    },
    "wang-dongting": {
        "seed": 303,
        "bpm": 66,
        "mode": "guzheng",
        "xiao_gain": 0.16,
        "decay": 0.9968,
        # C 宫五声（C D E G A）— 静谧月夜古筝与轻箫
        "scale": [130.81, 146.83, 164.81, 196.00, 220.00, 261.63, 293.66, 329.63, 392.00, 440.00, 523.25],
        "drone": 130.81,
        "motif": [5, 7, 8, 5, 3, 5, 6, 5, 4, 3, 2, 3, 5, 7, 5, 3],
        "intro_arp": [0, 2, 3, 5, 7, 8],
    },
    "ye-shu-suo-jian": {
        "seed": 404,
        "bpm": 64,
        "mode": "guqin",
        "xiao_gain": 0.18,
        "decay": 0.9972,
        # A 羽五声（A C D E G）— 秋夜思乡古琴与洞箫
        "scale": [110.00, 130.81, 146.83, 164.81, 196.00, 220.00, 261.63, 293.66, 329.63, 392.00, 440.00],
        "drone": 110.00,
        "motif": [5, 4, 3, 2, 0, 2, 3, 5, 4, 3, 1, 2, 3, 2, 0, 3],
        "intro_arp": [0, 3, 5, 7],
    },
    "lu-zhai": {
        "seed": 505,
        "bpm": 58,
        "mode": "guqin",
        "xiao_gain": 0.15,
        "decay": 0.9976,
        # E 羽五声（E G A B D）— 空山禅意古琴泛音
        "scale": [164.81, 196.00, 220.00, 246.94, 293.66, 329.63, 392.00, 440.00, 493.88, 587.33],
        "drone": 164.81,
        "motif": [5, 3, 5, 7, 5, 3, 2, 0, 3, 5, 4, 2, 0, 3],
        "intro_arp": [0, 3, 5, 8],
    },
    "yin-hu-shang": {
        "seed": 606,
        "bpm": 74,
        "mode": "guzheng",
        "xiao_gain": 0.13,
        "decay": 0.9965,
        # F 宫五声（F G A C D）— 江南西湖流水古筝
        "scale": [174.61, 196.00, 220.00, 261.63, 293.66, 349.23, 392.00, 440.00, 523.25, 587.33, 698.46],
        "drone": 174.61,
        "motif": [5, 6, 7, 8, 7, 6, 5, 3, 5, 8, 9, 8, 7, 5, 4, 3],
        "intro_arp": [0, 2, 3, 5, 7, 8, 10],
    },
}


def ks_pluck(freq: float, dur_s: float, amp: float, decay: float, brightness: float, rng: random.Random) -> list[float]:
    """Karplus-Strong 拨弦物理建模：模拟古筝/古琴丝弦泛音与自然衰减。"""
    n_out = int(dur_s * SR)
    period = max(2, int(round(SR / max(40.0, freq))))
    buf = []
    prev = 0.0
    for _ in range(period):
        x = rng.uniform(-1.0, 1.0)
        # 柔和初始激励，降低金属刺耳感，更接近指甲/指腹拨弦
        v = brightness * x + (1.0 - brightness) * prev
        prev = v
        buf.append(v)
    out = [0.0] * n_out
    idx = 0
    for i in range(n_out):
        nxt = (idx + 1) % period
        sample = buf[idx]
        # 轻微泛音包络淡入
        env = min(1.0, i / 110.0)
        out[i] = sample * amp * env
        buf[idx] = 0.5 * (buf[idx] + buf[nxt]) * decay
        idx = nxt
    return out


def add_note(mix_l: list[float], mix_r: list[float], start_s: float, samples: list[float], pan: float) -> None:
    s0 = int(start_s * SR)
    n = len(mix_l)
    gl = math.cos((pan + 1.0) * math.pi * 0.25)
    gr = math.sin((pan + 1.0) * math.pi * 0.25)
    end = min(n, s0 + len(samples))
    for i in range(max(0, s0), end):
        v = samples[i - s0]
        mix_l[i] += v * gl
        mix_r[i] += v * gr


def synth_classical_wav(wav_path: Path, dur_s: float, prof: dict) -> None:
    rng = random.Random(prof["seed"])
    n = int(dur_s * SR)
    mix_l = [0.0] * n
    mix_r = [0.0] * n
    scale = prof["scale"]
    beat = 60.0 / prof["bpm"]
    is_qin = prof["mode"] == "guqin"

    # 1. 极轻柔的洞箫/空气长音垫底（随呼吸缓慢起伏）
    drone_f = prof["drone"]
    fifth_f = drone_f * 1.498
    xiao_gain = prof["xiao_gain"]
    for i in range(n):
        t = i / SR
        breath = 0.55 + 0.45 * math.sin(2.0 * math.pi * t / 11.5)
        vib = 1.0 + 0.0022 * math.sin(2.0 * math.pi * 4.8 * t)
        s1 = math.sin(2.0 * math.pi * drone_f * vib * t)
        s2 = 0.35 * math.sin(2.0 * math.pi * (drone_f * 2.0) * vib * t)
        s3 = 0.22 * math.sin(2.0 * math.pi * fifth_f * t)
        v = (s1 + s2 + s3) * xiao_gain * breath * 0.14
        mix_l[i] += v * 0.85
        mix_r[i] += v * 0.85

    # 2. 开头古筝/古琴轻柔刮奏引子
    arp = prof["intro_arp"]
    for k, note_idx in enumerate(arp):
        f = scale[min(note_idx, len(scale) - 1)]
        smp = ks_pluck(f, 3.6, 0.22 if not is_qin else 0.26, prof["decay"], 0.32 if not is_qin else 0.18, rng)
        add_note(mix_l, mix_r, 0.08 + k * (0.14 if not is_qin else 0.24), smp, -0.45 + 0.9 * (k / max(1, len(arp) - 1)))

    # 3. 主体：五声音阶轮回乐句 + 低音托弦 + 偶发高音泛音点缀
    motif = prof["motif"]
    t = 1.35
    step = 0
    while t < dur_s - 2.0:
        m_idx = motif[step % len(motif)]
        f = scale[min(m_idx, len(scale) - 1)]
        # 古筝更轻盈连贯，古琴留白更多
        if is_qin:
            note_dur = beat * rng.uniform(2.6, 4.2)
            amp = rng.uniform(0.18, 0.25)
            bright = 0.17
            gap = beat * rng.choice([2.0, 2.5, 3.0])
        else:
            note_dur = beat * rng.uniform(2.1, 3.2)
            amp = rng.uniform(0.16, 0.23)
            bright = 0.28
            gap = beat * rng.choice([1.0, 1.5, 2.0])

        smp = ks_pluck(f, note_dur, amp, prof["decay"], bright, rng)
        pan = rng.uniform(-0.38, 0.38)
        add_note(mix_l, mix_r, t, smp, pan)

        # 每 4 拍轻拨低音弦稳住意境
        if step % 4 == 0:
            bass_idx = 0 if (step % 8 == 0) else 3
            bf = scale[bass_idx] * 0.5
            bsmp = ks_pluck(bf, beat * 4.6, 0.16, min(0.998, prof["decay"] + 0.0005), 0.14, rng)
            add_note(mix_l, mix_r, t, bsmp, -0.15 if bass_idx == 0 else 0.15)

        # 古筝偶发轻柔花指/小刮奏
        if not is_qin and step % 8 == 7 and t + 1.2 < dur_s - 2.2:
            for j in range(3):
                gf = scale[min(len(scale) - 1, 5 + j * 2)]
                gsmp = ks_pluck(gf, 2.2, 0.10, prof["decay"], 0.25, rng)
                add_note(mix_l, mix_r, t + 0.18 + j * 0.09, gsmp, 0.25 - j * 0.18)

        t += gap
        step += 1

    # 4. 结尾回归主音收束
    end_t = max(1.0, dur_s - 3.0)
    add_note(mix_l, mix_r, end_t, ks_pluck(scale[0], 2.9, 0.20, 0.9972, 0.16, rng), -0.1)
    add_note(mix_l, mix_r, end_t + 0.25, ks_pluck(scale[5], 2.6, 0.18, 0.9970, 0.20, rng), 0.1)

    # 归一化写 WAV
    peak = max(max(abs(x) for x in mix_l), max(abs(x) for x in mix_r), 1e-6)
    norm = 0.72 / peak
    with wave.open(str(wav_path), "w") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        frames = bytearray()
        for i in range(n):
            lv = max(-1.0, min(1.0, mix_l[i] * norm))
            rv = max(-1.0, min(1.0, mix_r[i] * norm))
            frames += struct.pack("<hh", int(lv * 32767), int(rv * 32767))
        wf.writeframes(frames)


def probe_duration(path: Path) -> float:
    out = subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", str(path)],
        text=True,
    ).strip()
    return float(out)


def mix_one(item: dict) -> None:
    pid = item["id"]
    prof = PROFILES[pid]
    final_mp3 = POEM_DIR / f"{pid}.mp3"
    raw_mp3 = RAW_CACHE / f"{pid}.mp3"
    bgm_wav = TMP_BGM / f"{pid}.wav"

    RAW_CACHE.mkdir(parents=True, exist_ok=True)
    TMP_BGM.mkdir(parents=True, exist_ok=True)

    # 仅首次缓存原始干声，防止重复执行时多次叠混
    if not raw_mp3.exists():
        shutil.copy2(final_mp3, raw_mp3)

    voice_dur = probe_duration(raw_mp3)
    total_dur = voice_dur + 3.8  # 1.2s 前奏 + 2.6s 尾音渐弱
    synth_classical_wav(bgm_wav, total_dur, prof)

    # 混音：人声清晰置前，古典乐低音量暖化并在人声出现时轻微闪避（sidechaincompress）
    fade_out_start = max(0.5, total_dur - 2.6)
    filter_complex = (
        f"[0:a]adelay=1200|1200,volume=1.08,asplit=2[voice][sc];"
        f"[1:a]lowpass=f=3200,aecho=0.8:0.88:90|180:0.18|0.10,"
        f"afade=t=in:st=0:d=1.2,afade=t=out:st={fade_out_start:.2f}:d=2.6,"
        f"volume=0.22[bgm0];"
        f"[bgm0][sc]sidechaincompress=threshold=0.03:ratio=3.5:attack=40:release=420[bgm];"
        f"[voice][bgm]amix=inputs=2:duration=longest:dropout_transition=2:normalize=0,"
        f"alimiter=limit=0.95[out]"
    )
    cmd = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-i", str(raw_mp3),
        "-i", str(bgm_wav),
        "-filter_complex", filter_complex,
        "-map", "[out]",
        "-ar", "44100", "-ac", "2", "-b:a", "128k",
        str(final_mp3),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        # 兜底：温和固定低音量混音
        fc_fb = (
            f"[0:a]adelay=1200|1200,volume=1.08[voice];"
            f"[1:a]lowpass=f=3200,afade=t=in:st=0:d=1.2,afade=t=out:st={fade_out_start:.2f}:d=2.6,volume=0.12[bgm];"
            f"[voice][bgm]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0.95[out]"
        )
        subprocess.check_call([
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(raw_mp3), "-i", str(bgm_wav),
            "-filter_complex", fc_fb, "-map", "[out]",
            "-ar", "44100", "-ac", "2", "-b:a", "128k",
            str(final_mp3),
        ])

    size_kb = final_mp3.stat().st_size / 1024
    print(f"mixed {pid}: voice={voice_dur:.1f}s -> total={total_dur:.1f}s | {size_kb:.1f} KB")


def main() -> None:
    items = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    for it in items:
        mix_one(it)
    print(f"done: {len(items)} poems mixed with classical BGM")


if __name__ == "__main__":
    main()
