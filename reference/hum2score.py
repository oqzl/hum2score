#!/usr/bin/env python3
"""hum2score: 鼻歌（単旋律の音声）を LilyPond 譜面・PDF・MIDI に変換する試作 CLI。

使い方:
    python hum2score.py input.wav [--bpm 100] [--output-dir out]

処理: librosa.pyin で f0 抽出 → MIDI ノート化＋中央値フィルタで平滑化 →
安定区間を音符化（80ms 未満は吸収）→ 16分音符グリッドへ量子化（4/4）→
\\relative 表記の .ly / PDF（lilypond がある場合）/ MIDI / notes.json を出力。
"""
from __future__ import annotations

import argparse
import json
import math
import shutil
import subprocess
import sys
from pathlib import Path

import librosa
import numpy as np
from scipy.ndimage import median_filter

SR = 22050
HOP = 256  # pyin のホップ。1フレーム ≒ 11.6ms
MIN_NOTE_MS = 80.0
MAX_GAP_FILL_MS = 90.0  # 同じ音に挟まれたこの長さ以下の無声は休符にしない


# ---------------------------------------------------------------- pitch 系列
def extract_note_frames(y: np.ndarray, sr: int) -> np.ndarray:
    """フレームごとの MIDI ノート番号（無声 = -1）の配列を返す。"""
    f0, voiced, _ = librosa.pyin(
        y,
        fmin=librosa.note_to_hz("C2"),
        fmax=librosa.note_to_hz("C7"),
        sr=sr,
        frame_length=1024,
        hop_length=HOP,
    )
    if f0 is None:
        raise RuntimeError("pyin がピッチを返しませんでした")
    midi = np.full(len(f0), -1, dtype=int)
    ok = voiced & ~np.isnan(f0)
    midi[ok] = np.round(librosa.hz_to_midi(f0[ok])).astype(int)
    # 中央値フィルタ（有声部分のみ、無声は前後の値で一時的に埋めてから戻す）
    if ok.sum() >= 5:
        filled = midi.astype(float)
        idx = np.arange(len(filled))
        filled[~ok] = np.interp(idx[~ok], idx[ok], filled[ok])
        smoothed = median_filter(filled, size=5, mode="nearest")
        midi[ok] = np.round(smoothed[ok]).astype(int)
    return midi


# ---------------------------------------------------------------- 音符化
def segment_notes(midi_frames: np.ndarray, frame_sec: float) -> list[dict]:
    """フレーム列を (note, start_frame, end_frame) の区間列にしてから掃除する。"""
    segs: list[list] = []  # [note(-1=休符), start, end)
    cur, start = int(midi_frames[0]), 0
    for i in range(1, len(midi_frames)):
        if int(midi_frames[i]) != cur:
            segs.append([cur, start, i])
            cur, start = int(midi_frames[i]), i
    segs.append([cur, start, len(midi_frames)])

    min_frames = max(1, round(MIN_NOTE_MS / 1000.0 / frame_sec))
    gap_frames = max(1, round(MAX_GAP_FILL_MS / 1000.0 / frame_sec))

    def merge_adjacent(lst: list[list]) -> list[list]:
        merged: list[list] = []
        for seg in lst:
            if merged and merged[-1][0] == seg[0] and merged[-1][2] == seg[1]:
                merged[-1][2] = seg[2]
            else:
                merged.append(list(seg))
        return merged

    changed = True
    while changed:
        changed = False
        # 1) 同じ音に挟まれた短い無声は埋める（息継ぎ・子音での瞬断対策）
        for i in range(1, len(segs) - 1):
            n, s, e = segs[i]
            if n == -1 and (e - s) <= gap_frames and segs[i - 1][0] == segs[i + 1][0] != -1:
                segs[i - 1][2] = segs[i + 1][2]
                del segs[i : i + 2]
                changed = True
                break
        if changed:
            segs = merge_adjacent(segs)
            continue
        # 2) 短すぎる音は、長い方の隣接区間へ吸収する（隣が無声なら無声へ）
        for i, (n, s, e) in enumerate(segs):
            if n != -1 and (e - s) < min_frames and len(segs) > 1:
                left = segs[i - 1] if i > 0 else None
                right = segs[i + 1] if i < len(segs) - 1 else None
                if left is not None and (right is None or (left[2] - left[1]) >= (right[2] - right[1])):
                    left[2] = e
                elif right is not None:
                    right[1] = s
                del segs[i]
                changed = True
                break
        if changed:
            segs = merge_adjacent(segs)

    return [
        {"note": n, "start": s * frame_sec, "end": e * frame_sec}
        for n, s, e in segs
    ]


# ---------------------------------------------------------------- 量子化
def quantize(segments: list[dict], bpm: float) -> list[dict]:
    """16分音符グリッド（単位 = 16分音符1つ）へ寄せる。"""
    unit = 60.0 / bpm / 4.0
    out: list[dict] = []
    for seg in segments:
        start_u = int(round(seg["start"] / unit))
        end_u = int(round(seg["end"] / unit))
        if end_u <= start_u:
            end_u = start_u + 1
        out.append({"note": seg["note"], "start_u": start_u, "dur_u": end_u - start_u})
    # 開始位置の重なり・逆転を直し、連続する同一音／休符を結合する
    fixed: list[dict] = []
    cursor = 0
    for seg in out:
        if seg["start_u"] < cursor:
            seg["dur_u"] -= cursor - seg["start_u"]
            seg["start_u"] = cursor
            if seg["dur_u"] <= 0:
                continue
        if fixed and fixed[-1]["note"] == seg["note"] and fixed[-1]["start_u"] + fixed[-1]["dur_u"] == seg["start_u"]:
            fixed[-1]["dur_u"] += seg["dur_u"]
        else:
            fixed.append(seg)
        cursor = seg["start_u"] + seg["dur_u"]

    # フレーズの先頭（最初の音の開始）を拍の頭に合わせる。
    # 先行する無音は録音の都合で長さが不定なので、ここで位相をそろえる。
    first = next((n for n in fixed if n["note"] != -1), None)
    if first is not None and first["start_u"] > 0:
        shift0 = first["start_u"]
        rephased: list[dict] = []
        for seg in fixed:
            seg["start_u"] -= shift0
            if seg["start_u"] < 0:  # 先行休符は切り捨てる
                seg["dur_u"] += seg["start_u"]
                seg["start_u"] = 0
            if seg["dur_u"] > 0:
                rephased.append(seg)
        fixed = rephased

    # 境界の ±1 ユニットの揺れを直す：隣り合う2音の長さが 8分音符
    # （2ユニット）の倍数に近づき、開始位置が 4分グリッドに近づく方へ寄せる。
    def penalty(dur: int) -> int:
        return 0 if dur % 2 == 0 else 1

    def grid_dist(u: int) -> int:
        r = u % 4
        return min(r, 4 - r)

    for i in range(len(fixed) - 1):
        a, b = fixed[i], fixed[i + 1]
        onset = b["start_u"]

        def cost(shift: int) -> float:
            c = penalty(a["dur_u"] + shift) + penalty(b["dur_u"] - shift)
            if b["note"] != -1:
                c += grid_dist(onset + shift)
            return c

        best_shift, best_cost = 0, cost(0)
        for shift in (-1, 1):
            if a["dur_u"] + shift >= 1 and b["dur_u"] - shift >= 1 and cost(shift) < best_cost:
                best_shift, best_cost = shift, cost(shift)
        if best_shift:
            a["dur_u"] += best_shift
            b["start_u"] += best_shift
            b["dur_u"] -= best_shift

    # 最後の音が休符へはみ出して奇数長になっている場合は、休符側へ1つ返す
    if len(fixed) >= 2:
        a, b = fixed[-2], fixed[-1]
        if b["note"] == -1 and a["note"] != -1 and a["dur_u"] % 2 == 1 and a["dur_u"] > 1:
            a["dur_u"] -= 1
            b["start_u"] -= 1
            b["dur_u"] += 1
    # 末尾の休符（録音の余分な無音）は落とす。小節の穴埋めは出力側で行う
    while fixed and fixed[-1]["note"] == -1:
        fixed.pop()
    return fixed


# ---------------------------------------------------------------- LilyPond
LETTERS = ["c", "d", "e", "f", "g", "a", "b"]
LETTER_SEMI = [0, 2, 4, 5, 7, 9, 11]
# pitch class -> (letter, alter) 原則シャープ表記。ただし F / C 系はそのまま
PC_SPELL = [
    (0, 0), (0, 1), (1, 0), (1, 1), (2, 0), (3, 0),
    (3, 1), (4, 0), (4, 1), (5, 0), (5, 1), (6, 0),
]
ALTER_NAME = {-1: "es", 0: "", 1: "is"}


def spell(midi_note: int) -> tuple[int, str]:
    """MIDI 番号 -> (letter index, LilyPond 名（オクターブ記号なし）)"""
    letter, alter = PC_SPELL[midi_note % 12]
    return letter, LETTERS[letter] + ALTER_NAME[alter]


def dur_tokens(units: int) -> list[int]:
    """16分単位の長さを LilyPond の音価（16分=1 換算）の列へ貪欲に分解する。"""
    table = [16, 12, 8, 6, 4, 3, 2, 1]  # 全, 付点2分, 2分, 付点4分, 4分, 付点8分, 8分, 16分
    out = []
    rest = units
    while rest > 0:
        for v in table:
            if v <= rest:
                out.append(v)
                rest -= v
                break
    return out


DUR_NAME = {16: "1", 12: "2.", 8: "2", 6: "4.", 4: "4", 3: "8.", 2: "8", 1: "16"}


def to_lilypond(notes: list[dict], bpm: float, title: str) -> str:
    """\\relative 表記の LilyPond ソースを組み立てる。"""
    total_u = 0
    if notes:
        total_u = max(n["start_u"] + n["dur_u"] for n in notes)
    total_u = int(math.ceil(total_u / 16.0)) * 16  # 小節単位に切り上げ

    events: list[str] = []
    prev_letter = 0  # \relative c' の起点
    prev_pos = 7     # 7 * octave_marks + letter の譜表位置（c' = 7）
    pos_u = 0
    ordered = sorted(notes, key=lambda n: n["start_u"])
    idx = 0
    # 休符込みの時系列に直す
    timeline: list[dict] = []
    cur = 0
    for n in ordered:
        if n["start_u"] > cur:
            timeline.append({"note": -1, "start_u": cur, "dur_u": n["start_u"] - cur})
        timeline.append(n)
        cur = n["start_u"] + n["dur_u"]
    if cur < total_u:
        timeline.append({"note": -1, "start_u": cur, "dur_u": total_u - cur})

    for seg in timeline:
        # 小節境界で分割する
        chunks = []
        s, d = seg["start_u"], seg["dur_u"]
        while d > 0:
            room = 16 - (s % 16)
            take = min(d, room)
            chunks.append((s, take))
            s += take
            d -= take
        for ci, (cs, cd) in enumerate(chunks):
            parts = dur_tokens(cd)
            for pi, units in enumerate(parts):
                dur = DUR_NAME[units]
                if seg["note"] == -1:
                    events.append(f"r{dur}")
                else:
                    letter, name = spell(seg["note"])
                    # 既定位置：前音（休符は読み飛ばす）から四度以内の diatonic 移動
                    step = (letter - prev_letter) % 7
                    delta = step if step <= 3 else step - 7
                    cand_pos = prev_pos + delta
                    cand_midi = 48 + 12 * (cand_pos // 7) + LETTER_SEMI[letter]
                    alter = seg["note"] - cand_midi
                    marks = 0
                    while alter > 6:
                        marks += 1
                        alter -= 12
                    while alter < -6:
                        marks -= 1
                        alter += 12
                    cand_pos += 7 * marks
                    prev_letter = letter
                    prev_pos = cand_pos
                    sym = "'" * marks if marks > 0 else "," * (-marks)
                    tie = "~" if (pi < len(parts) - 1) or (ci < len(chunks) - 1) else ""
                    events.append(f"{name}{sym}{dur}{tie}")
        pos_u = seg["start_u"] + seg["dur_u"]
        idx += 1

    body = " ".join(events)
    return (
        '\\version "2.24.0"\n'
        f'\\header {{ title = "{title}" }}\n'
        "\\score {\n"
        f"  \\new Staff \\relative c' {{\n"
        f"    \\tempo 4 = {int(round(bpm))}\n"
        "    \\time 4/4\n"
        f"    {body}\n"
        "  }\n"
        "  \\layout { }\n"
        "  \\midi { }\n"
        "}\n"
    )


# ---------------------------------------------------------------- MIDI
def to_midi(notes: list[dict], bpm: float, path: Path) -> None:
    import mido

    mid = mido.MidiFile(ticks_per_beat=480)
    track = mido.MidiTrack()
    mid.tracks.append(track)
    track.append(mido.MetaMessage("set_tempo", tempo=mido.bpm2tempo(bpm), time=0))
    events: list[tuple[int, int, int]] = []  # (tick, type order, msg index)
    msgs: list[tuple[int, "mido.Message"]] = []
    for n in notes:
        if n["note"] == -1:
            continue
        start = n["start_u"] * 120
        end = start + n["dur_u"] * 120
        msgs.append((start, mido.Message("note_on", note=n["note"], velocity=80)))
        msgs.append((end, mido.Message("note_off", note=n["note"], velocity=0)))
    msgs.sort(key=lambda t: (t[0], 0 if t[1].type == "note_off" else 1))
    last = 0
    for tick, msg in msgs:
        msg.time = tick - last
        last = tick
        track.append(msg)
    mid.save(str(path))


# ---------------------------------------------------------------- main
def estimate_bpm(y: np.ndarray, sr: int) -> float:
    try:
        tempo = librosa.feature.tempo(y=y, sr=sr)
        bpm = float(np.atleast_1d(tempo)[0])
        if 40.0 <= bpm <= 240.0:
            return bpm
    except Exception:
        pass
    return 120.0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="鼻歌の音声を LilyPond 譜面に変換する")
    ap.add_argument("input", help="入力音声ファイル（wav/mp3/m4a 等）")
    ap.add_argument("--bpm", type=float, default=None, help="テンポ（省略時は自動推定、失敗したら 120）")
    ap.add_argument("--output-dir", default=None, help="出力先（既定: 入力と同階層の <名前>_score/）")
    args = ap.parse_args(argv)

    in_path = Path(args.input)
    if not in_path.exists():
        print(f"入力ファイルがありません: {in_path}", file=sys.stderr)
        return 1
    out_dir = Path(args.output_dir) if args.output_dir else in_path.with_name(in_path.stem + "_score")
    out_dir.mkdir(parents=True, exist_ok=True)

    y, sr = librosa.load(str(in_path), sr=SR, mono=True)
    bpm = args.bpm if args.bpm else estimate_bpm(y, sr)

    frames = extract_note_frames(y, sr)
    segments = segment_notes(frames, HOP / sr)
    notes = quantize(segments, bpm)

    ly = to_lilypond(notes, bpm, in_path.stem)
    ly_path = out_dir / (in_path.stem + ".ly")
    ly_path.write_text(ly, encoding="utf-8")

    mid_path = out_dir / (in_path.stem + ".mid")
    to_midi(notes, bpm, mid_path)

    json_path = out_dir / (in_path.stem + ".notes.json")
    json_path.write_text(
        json.dumps({"bpm": bpm, "notes": notes}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    # LilyPond は PATH には無いが、この VM には既に入っている
    # (~/workspace/contrabass-lilypond/lp/lilypond-2.27.4/bin/lilypond)。
    # PATH に無い場合はそちらをフォールバックで使う。
    lilypond_bin = shutil.which("lilypond") or str(
        Path.home() / "workspace/contrabass-lilypond/lp/lilypond-2.27.4/bin/lilypond"
    )
    if lilypond_bin and Path(lilypond_bin).exists():
        r = subprocess.run(
            [lilypond_bin, "-o", str(out_dir / in_path.stem), str(ly_path)],
            capture_output=True, text=True,
        )
        if r.returncode == 0:
            pdf_path = out_dir / (in_path.stem + ".pdf")
        else:
            print("lilypond のコンパイルに失敗しました:\n" + r.stderr[-2000:], file=sys.stderr)

    played = [n for n in notes if n["note"] != -1]
    print(f"BPM: {bpm:.1f} / 検出した音符: {len(played)} 音")
    print(f"LilyPond: {ly_path}")
    print(f"MIDI:     {mid_path}")
    print(f"notes:    {json_path}")
    print(f"PDF:      {pdf_path if pdf_path else '（lilypond が無いため未生成）'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
