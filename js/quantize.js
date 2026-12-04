/**
 * quantize.js
 * 責務：量子化（DOM に触らない純粋関数）
 * 入力 → 出力：音符列 { midi, startSec, durSec } + bpm → notes.json
 *
 * notes.json 形式（tech.md「データ形式」）：
 *   { bpm: number, notes: [{ note, start_u, dur_u }] }
 *   start_u, dur_u は16分音符単位、note は MIDI ノート番号。休符は note: -1 の項目で表す。
 *
 * 処理は試作 reference/hum2score.py の quantize を正として移植した（tech.md 準拠）：
 *   1. 16分音符グリッド（4/4）へ寄せる。最小の長さは 1 ユニット
 *   2. 開始位置の重なり・逆転を直す（前の終わりより早く始まる区間は削る。全部削れたら捨てる）
 *   3. 連続する同じ音・同じ休符を 1 つに結合する
 *   4. 先頭の位相合わせ：最初の音の開始が 0 になるよう全体をずらす（先行する休符は切り捨てる）
 *   5. 境界の ±1 ユニットの揺れを直す：隣り合う 2 つの長さが偶数に、音の開始が 4 分の拍に近づく方へ寄せる
 *   6. 最後の音が奇数長で、すぐ後ろが休符なら、1 ユニットを休符へ返す
 *   7. 末尾の休符は出さない
 *
 * BPM は引数で受け取る（画面の BPM 入力は pipeline.js 経由で渡る）。自動推定はしない。
 *
 * 参照実装との違いは、次の 3 点だけ：
 *   - 入力の検査を足した（NaN や bpm <= 0 は、参照では Python の例外か無限大・NaN になる）
 *   - quantize() は、音だけの音符列（notes.js の出力）から、音の間に休符の区間を補って quantizeSegments() に渡す。
 *     先頭の休符は補わない（どうせ位相合わせで捨てるため。参照は、先頭の無声が 1 ユニット未満のとき
 *     休符が最小 1 ユニットに繰り上がって最初の音を 1 ユニット削るので、それを避ける）。
 *     末尾の休符は、録音の終わり（options.endSec）が渡されたときだけ補う
 *   - 【参照実装からの意図的な逸脱】quantize() で、音と音の隙間が unit/2（16 分音符の半分）未満なら、休符の区間を作らず、
 *     直前の音の終わりを次の音の開始まで延ばして繋ぐ。参照の流れでは、こうした短い休符も丸めで最小 1 ユニットに
 *     繰り上がり、次の音の頭を 1 ユニット削る。次の音が短いと削られて消えてしまう（実声の歌唱で、
 *     子音などでできる数十 ms の隙間のあとの短い音が消えた）。unit/2 未満の隙間は、丸めると長さ 0 になる＝
 *     グリッド上では休符として表せない長さなので、繋いでも楽譜に出る休符は変わらない
 */

/** notes.json で休符を表す note の値 */
const REST = -1;

/** quantize() で、前の音の終わりと次の音の開始がこの秒数以内なら「続いている」とみなす（浮動小数点の誤差を吸収） */
const ADJACENT_EPS_SEC = 1e-6;
/**
 * quantize() で、音と音の隙間がこの割合 × unit 未満なら休符を作らず直前の音に繋ぐ（参照実装からの意図的な逸脱。上の説明を参照）
 */
const JOIN_GAP_UNITS = 0.5;

/**
 * Python の % と同じ（m > 0 なら必ず 0 以上）。
 * 量子化の流れでは負の値は渡らない（gridDist(onset + shift) が負になるのは onset が 0 のときだけで、
 * そのとき shift = -1 は直前の音の長さの条件で選ばれない）。参照と同じ意味にしてあるだけで、
 * テストでは JS の % に置き換えても結果が変わらない。
 */
const pyMod = (a, m) => ((a % m) + m) % m;

/**
 * Python の round() と同じ丸め（ちょうど .5 は偶数へ）。JS の Math.round は .5 を切り上げるので、
 * 0.5 → 0、1.5 → 2、2.5 → 2、3.5 → 4 となる Python とは結果が違う。
 */
function pyRound(x) {
  const f = Math.floor(x);
  const d = x - f;
  let r;
  if (d < 0.5) r = f;
  else if (d > 0.5) r = f + 1;
  else r = f % 2 === 0 ? f : f + 1;
  return r === 0 ? 0 : r; // -0 を 0 にする
}

/** 偶数長なら 0、奇数長なら 1（長さを 8 分音符 = 2 ユニットの倍数へ寄せるための罰点） */
const penalty = (dur) => (dur % 2 === 0 ? 0 : 1);

/** 4 ユニット（4 分音符）の拍の頭からの距離 */
const gridDist = (u) => {
  const r = pyMod(u, 4);
  return Math.min(r, 4 - r);
};

function validateBpm(bpm) {
  if (typeof bpm !== 'number' || !Number.isFinite(bpm) || bpm <= 0) {
    throw new Error(`bpm は 0 より大きい数で指定してください（受け取った値: ${bpm}）`);
  }
}

/**
 * 区間列を 16 分グリッドへ量子化する。reference/hum2score.py の quantize の移植。
 *
 * @param {Array<{note: number, start: number, end: number}>} segments
 *   note は MIDI ノート番号、休符は -1。start / end は秒。時刻の順に並んでいること
 * @param {number} bpm
 * @returns {Array<{note: number, start_u: number, dur_u: number}>}
 *   休符は note: -1 の項目。先頭は 0 から始まり、末尾の休符は含まない。入力は変更しない
 */
export function quantizeSegments(segments, bpm) {
  validateBpm(bpm);
  if (!Array.isArray(segments)) throw new Error('segments は配列で指定してください');
  segments.forEach((s, i) => {
    if (!Number.isInteger(s.note) || (s.note < 0 && s.note !== REST)) {
      throw new Error(`${i + 1} 番目の区間: note は 0 以上の整数の MIDI ノート番号、休符は ${REST} にしてください（受け取った値: ${s.note}）`);
    }
    if (!Number.isFinite(s.start) || !Number.isFinite(s.end)) {
      throw new Error(`${i + 1} 番目の区間: start と end は有限の数（秒）にしてください（受け取った値: ${s.start}, ${s.end}）`);
    }
  });

  // 1) 16 分グリッドへ寄せる（1 ユニット = 16 分音符 1 つ）
  const unit = 60.0 / bpm / 4.0;
  const out = segments.map((seg) => {
    const start_u = pyRound(seg.start / unit);
    let end_u = pyRound(seg.end / unit);
    if (end_u <= start_u) end_u = start_u + 1;
    return { note: seg.note, start_u, dur_u: end_u - start_u };
  });

  // 2) 開始位置の重なり・逆転を直し、3) 連続する同一音／休符を結合する
  let fixed = [];
  let cursor = 0;
  for (const seg of out) {
    if (seg.start_u < cursor) {
      seg.dur_u -= cursor - seg.start_u;
      seg.start_u = cursor;
      if (seg.dur_u <= 0) continue;
    }
    const last = fixed[fixed.length - 1];
    if (last && last.note === seg.note && last.start_u + last.dur_u === seg.start_u) {
      last.dur_u += seg.dur_u;
    } else {
      fixed.push(seg);
    }
    cursor = seg.start_u + seg.dur_u;
  }

  // 4) 先頭の位相合わせ：最初の音の開始を 0 にそろえる。先行する休符は切り捨てる
  const first = fixed.find((n) => n.note !== REST);
  if (first !== undefined && first.start_u > 0) {
    const shift0 = first.start_u;
    const rephased = [];
    for (const seg of fixed) {
      seg.start_u -= shift0;
      if (seg.start_u < 0) {
        seg.dur_u += seg.start_u;
        seg.start_u = 0;
      }
      if (seg.dur_u > 0) rephased.push(seg);
    }
    fixed = rephased;
  }

  // 5) 境界の ±1 ユニットの揺れを直す
  for (let i = 0; i < fixed.length - 1; i++) {
    const a = fixed[i];
    const b = fixed[i + 1];
    const onset = b.start_u;

    const cost = (shift) => {
      let c = penalty(a.dur_u + shift) + penalty(b.dur_u - shift);
      if (b.note !== REST) c += gridDist(onset + shift);
      return c;
    };

    let bestShift = 0;
    let bestCost = cost(0);
    for (const shift of [-1, 1]) {
      // 参照と同じ評価順（長さが 1 以上に保たれるときだけ cost を計算する）
      if (a.dur_u + shift >= 1 && b.dur_u - shift >= 1 && cost(shift) < bestCost) {
        bestShift = shift;
        bestCost = cost(shift);
      }
    }
    if (bestShift !== 0) {
      a.dur_u += bestShift;
      b.start_u += bestShift;
      b.dur_u -= bestShift;
    }
  }

  // 6) 最後の音が休符へはみ出して奇数長になっている場合は、休符側へ 1 つ返す
  if (fixed.length >= 2) {
    const a = fixed[fixed.length - 2];
    const b = fixed[fixed.length - 1];
    if (b.note === REST && a.note !== REST && a.dur_u % 2 === 1 && a.dur_u > 1) {
      a.dur_u -= 1;
      b.start_u -= 1;
      b.dur_u += 1;
    }
  }

  // 7) 末尾の休符は出さない
  while (fixed.length > 0 && fixed[fixed.length - 1].note === REST) fixed.pop();

  return fixed;
}

/**
 * 音符列 → notes.json。パイプライン（notes.js の notesFromFrames の出力）から呼ぶ入口。
 *
 * 音符列は音だけで休符を持たないので、音と音の間の空き（前の音の終わり〜次の音の開始）を
 * 休符の区間にして quantizeSegments() に渡す。
 * 時刻は録音の頭からの絶対の秒のまま渡す（グリッドは録音の頭が基準。位相合わせはあとで行われる）。
 *
 * 最後の音の後ろの無音（録音の終わりまで）は、出力には含めないが、処理には効く（手順 5 の最後の境界と
 * 手順 6）。参照の流れでは録音の終わりまでの無音が休符の区間として入力に含まれるので、
 * options.endSec（録音の終わりの秒。T13 では解析した音声の長さ）を渡すと同じ扱いにする。
 * 渡さなければ末尾に休符は補わない（最後の音が奇数長のまま残ることがある）。
 *
 * @param {Array<{midi: number, startSec: number, durSec: number}>} notes - 開始の順。midi は 0 以上の整数（音だけ。休符を混ぜない）
 * @param {number} bpm
 * @param {{endSec?: number}} [options]
 * @returns {{bpm: number, notes: Array<{note: number, start_u: number, dur_u: number}>}}
 *   音が 1 つも無ければ notes は空配列（エラーにするかは呼び出し側が決める）
 */
export function quantize(notes, bpm, options = {}) {
  validateBpm(bpm);
  if (!Array.isArray(notes)) throw new Error('notes は配列で指定してください');
  const { endSec } = options;
  if (endSec !== undefined && !Number.isFinite(endSec)) {
    throw new Error(`endSec は有限の数（秒）で指定してください（受け取った値: ${endSec}）`);
  }

  const segments = [];
  let prevEnd = null;
  const joinGapSec = (60.0 / bpm / 4.0) * JOIN_GAP_UNITS; // unit/2
  notes.forEach((n, i) => {
    if (!Number.isInteger(n.midi) || n.midi < 0) {
      throw new Error(`${i + 1} 番目の音符: midi は 0 以上の整数の MIDI ノート番号にしてください。休符は音符列に入れません（受け取った値: ${n.midi}）`);
    }
    if (!Number.isFinite(n.startSec) || !Number.isFinite(n.durSec)) {
      throw new Error(`${i + 1} 番目の音符: startSec と durSec は有限の数（秒）にしてください（受け取った値: ${n.startSec}, ${n.durSec}）`);
    }
    let start = n.startSec;
    if (prevEnd !== null) {
      const gap = start - prevEnd;
      if (gap > ADJACENT_EPS_SEC && gap < joinGapSec) {
        // 隙間が unit/2 未満：休符を作らず、直前の音を次の音の開始まで延ばして繋ぐ（参照実装からの意図的な逸脱）
        segments[segments.length - 1].end = start;
      } else if (gap > ADJACENT_EPS_SEC) {
        segments.push({ note: REST, start: prevEnd, end: start });
      } else if (Math.abs(start - prevEnd) <= ADJACENT_EPS_SEC) {
        start = prevEnd; // 続いている音は、同じ境界の値を共有して、丸めが食い違わないようにする
      }
    }
    const end = n.startSec + n.durSec;
    segments.push({ note: n.midi, start, end });
    prevEnd = end;
  });

  // 最後の音のあとの無音を、末尾の休符の区間として渡す（出力からは落ちるが、最後の音の長さの調整に効く）
  if (endSec !== undefined && prevEnd !== null && endSec - prevEnd > ADJACENT_EPS_SEC) {
    segments.push({ note: REST, start: prevEnd, end: endSec });
  }

  return { bpm, notes: quantizeSegments(segments, bpm) };
}
