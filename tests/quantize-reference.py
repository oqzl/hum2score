"""参照実装 reference/hum2score.py の quantize に、JSON の入力ケースを渡して結果を JSON に書く。

使い方: python tests/quantize-reference.py <入力.json> <出力.json>
  入力: [{ "name", "bpm", "segments": [{ "note", "start", "end" }] }, ...]
  出力: [{ "name", "expected": [{ "note", "start_u", "dur_u" }] }, ...]

hum2score.py は先頭で librosa / numpy / scipy を import するが、quantize は使わない。
そこで import だけ空のスタブに差し替え、本物のソースをそのまま読み込む(ソースは書き換えない)。
"""
import importlib.util
import json
import sys
import types
from pathlib import Path

sys.dont_write_bytecode = True  # reference/ に __pycache__ を作らない

for name in ("librosa", "numpy", "scipy", "scipy.ndimage"):
    sys.modules[name] = types.ModuleType(name)
sys.modules["scipy.ndimage"].median_filter = None
sys.modules["scipy"].ndimage = sys.modules["scipy.ndimage"]

SRC = Path(__file__).resolve().parent.parent / "reference" / "hum2score.py"
spec = importlib.util.spec_from_file_location("hum2score_ref", SRC)
ref = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ref)

cases = json.load(open(sys.argv[1], encoding="utf-8"))
out = []
for c in cases:
    # 参照の quantize は入力の辞書を使うので、コピーを渡す
    segments = [dict(s) for s in c["segments"]]
    out.append({"name": c["name"], "expected": ref.quantize(segments, c["bpm"])})

json.dump(out, open(sys.argv[2], "w", encoding="utf-8"), ensure_ascii=False)
print(f"{len(out)} ケースを参照の quantize で計算しました")
