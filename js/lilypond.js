/**
 * lilypond.js
 * 責務：.ly 生成と WASM 描画
 * 入力 → 出力：notes.json → .ly 文字列 → SVG
 *
 * .ly 仕様（tech.md 準拠）：
 *   - \version "2.26.0"
 *   - \relative c' 表記、原則シャープ表記
 *   - 4/4 拍子。小節境界をまたぐ音はタイで分割する
 *
 * generateLilypond は DOM に触らない純粋関数。renderSVG だけがブラウザの WASM を使う。
 */

/** 4/4 拍子の 1 小節 = 16 分音符 16 個 */
const BAR_UNITS = 16;

/** 原則シャープ表記の音名（ピッチクラス 0〜11 = C〜B） */
const SHARP_NAMES = ['c', 'cis', 'd', 'dis', 'e', 'f', 'fis', 'g', 'gis', 'a', 'ais', 'b'];

/** 音名の頭文字 → 階名の番号（五線上の位置。C=0 … B=6） */
const LETTER_INDEX = { c: 0, d: 1, e: 2, f: 3, g: 4, a: 5, b: 6 };

/**
 * 1 つの音符・休符として書ける長さ（16 分単位）→ LilyPond の音価。大きい順。
 * 付点は 1 つまで。これ以外の長さは、タイでつないだ複数の音符に分けて書く。
 */
const WRITABLE_DURATIONS = [
  [16, '1'], [12, '2.'], [8, '2'], [6, '4.'], [4, '4'], [3, '8.'], [2, '8'], [1, '16'],
];

/** \relative c' の基準音 c'（C4 = MIDI 60）の五線上の通し番号。通し番号 = オクターブ × 7 + 階名 */
const RELATIVE_START_INDEX = 4 * 7 + 0;

/** notes.json で休符を表す note の値（tech.md「データ形式」）。他の負の値は使えない */
const REST = -1;

/** MIDI ノート番号 → { name: シャープ表記の音名, index: 五線上の通し番号 } */
function spell(midi) {
  const name = SHARP_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1; // C4 = 60 → 4
  return { name, index: octave * 7 + LETTER_INDEX[name[0]] };
}

/**
 * \relative のオクターブ記号。
 * LilyPond は、前の音から五線上の距離が最も近い位置（最大でも 4 度）に音名を置く。
 * その位置から目的の音までのオクターブ差を ' または , で書く。半音の差は使わない。
 *
 * @param {number} prevIndex - 前の音の通し番号
 * @param {number} targetIndex - 目的の音の通し番号
 * @returns {string}
 */
function octaveMarks(prevIndex, targetIndex) {
  const prevLetter = ((prevIndex % 7) + 7) % 7;
  const targetLetter = ((targetIndex % 7) + 7) % 7;
  const up = (targetLetter - prevLetter + 7) % 7; // 上向きに数えた階名の差 0〜6
  // 上へ 3 以下（4 度まで）なら上、それ以外は下へ (7 - up)（下の 4 度まで）
  const defaultIndex = up <= 3 ? prevIndex + up : prevIndex + up - 7;
  const octaves = (targetIndex - defaultIndex) / 7;
  return octaves > 0 ? "'".repeat(octaves) : ','.repeat(-octaves);
}

/** 長さ（16 分単位、1〜16）以下で、1 つの音符として書ける最大の長さ */
function largestWritable(units) {
  return WRITABLE_DURATIONS.find(([u]) => u <= units);
}

/** notes.json の中身を検査する。生成できない入力は、黙って直さず理由付きで例外にする */
function validate(notesJson) {
  const { bpm, notes } = notesJson ?? {};
  if (!Number.isInteger(bpm) || bpm <= 0) {
    throw new Error(`bpm は 1 以上の整数で指定してください（受け取った値: ${bpm}）`);
  }
  if (!Array.isArray(notes) || notes.length === 0) {
    throw new Error('notes が空です');
  }
  let end = 0;
  notes.forEach((n, i) => {
    const label = `${i + 1} 番目の音符`;
    if (!Number.isInteger(n.note)) {
      throw new Error(`${label}: note は整数の MIDI ノート番号にしてください（受け取った値: ${n.note}）`);
    }
    if (n.note < 0 && n.note !== REST) {
      throw new Error(`${label}: note に負の値は使えません。休符は ${REST}、音符は 0 以上の MIDI ノート番号です（受け取った値: ${n.note}）`);
    }
    if (!Number.isInteger(n.start_u) || n.start_u < 0) {
      throw new Error(`${label}: start_u は 0 以上の整数にしてください（受け取った値: ${n.start_u}）`);
    }
    if (!Number.isInteger(n.dur_u) || n.dur_u < 1) {
      throw new Error(`${label}: dur_u は 1 以上の整数にしてください（受け取った値: ${n.dur_u}）`);
    }
    if (n.start_u < end) {
      throw new Error(`${label}: 前の音符と重なっているか、start_u の順序が逆です（start_u=${n.start_u}、前の音符の終わり=${end}）`);
    }
    end = n.start_u + n.dur_u;
  });
  if (notes.every(n => n.note === REST)) {
    throw new Error('notes に音符がありません（休符だけです）');
  }
}

/**
 * notes.json → .ly 文字列。
 *
 * - 位置は start_u（16 分単位）で決める。休符は note: -1 の項目で表す（tech.md「データ形式」）。
 *   項目と項目の間に隙間があれば、その分も休符（r）として書く（参照実装 to_lilypond と同じ）
 * - note が -1 以外の負の値なら例外にする。休符だけで音符が 1 つも無い入力も例外にする
 * - 小節をまたぐ音は、小節線で分けてタイ（~）でつなぐ。休符はタイなしで分ける
 * - 1 つの音符で書けない長さ（5、7、9 など）も、タイでつないで必ず表現する
 * - 最後の小節の残りは休符で埋める（参照実装 to_lilypond と同じ）。最後の項目が小節の終わりで終わるときは足さない
 * - 各小節の終わりに小節チェック（|）を置く。位置の計算が狂うと LilyPond が警告する
 * - 入力が不正なときは例外を投げる（黙って四分音符などにしない）
 *
 * @param {{bpm: number, notes: Array<{note: number, start_u: number, dur_u: number}>}} notesJson
 * @returns {string}
 */
export function generateLilypond(notesJson) {
  validate(notesJson);
  const { bpm, notes } = notesJson;

  const bars = [];     // 書き終えた小節
  let tokens = [];     // 書きかけの小節
  let cursor = 0;      // 次に書く位置（16 分単位）

  /** length（16 分単位）を、小節線とタイを考えながら音符 / 休符として書く */
  function writeSpan(length, firstText, laterText, tied) {
    let remaining = length;
    let text = firstText;
    while (remaining > 0) {
      const untilBarLine = BAR_UNITS - (cursor % BAR_UNITS);
      const [units, duration] = largestWritable(Math.min(remaining, untilBarLine));
      remaining -= units;
      cursor += units;
      tokens.push(`${text}${duration}${tied && remaining > 0 ? '~' : ''}`);
      text = laterText;
      if (cursor % BAR_UNITS === 0) {
        bars.push(`${tokens.join(' ')} |`);
        tokens = [];
      }
    }
  }

  let prevIndex = RELATIVE_START_INDEX;
  for (const n of notes) {
    if (n.start_u > cursor) writeSpan(n.start_u - cursor, 'r', 'r', false);
    if (n.note === REST) {
      // 休符は相対表記の基準(前の音)を変えない
      writeSpan(n.dur_u, 'r', 'r', false);
      continue;
    }
    const { name, index } = spell(n.note);
    // タイの続きは同じ高さなので、相対表記ではオクターブ記号が要らない
    writeSpan(n.dur_u, name + octaveMarks(prevIndex, index), name, true);
    prevIndex = index;
  }
  // 最後の小節の残りを休符で埋める。これで最後の小節も必ず ` |` で閉じる
  if (cursor % BAR_UNITS !== 0) writeSpan(BAR_UNITS - (cursor % BAR_UNITS), 'r', 'r', false);

  return `\\version "2.26.0"
\\header {
  title = "Hum2Score"
}
\\score {
  \\new Staff \\relative c' {
    \\tempo 4 = ${bpm}
    \\time 4/4
    ${bars.join('\n    ')}
  }
  \\layout { }
  \\midi { }
}
`;
}

// WASM コンパイラのシングルトン
let compilerInstance = null;

/**
 * 再利用しているコンパイラを捨てる。次の renderSVG で作り直す（描画に失敗したときの再試行用）。
 * 作り直すと、エンジンの読み込みからやり直しになる。
 */
export function resetCompiler() {
  if (compilerInstance) {
    try { compilerInstance.dispose(); } catch { /* すでに壊れていても、捨てるだけなので無視する */ }
  }
  compilerInstance = null;
}

export async function renderSVG(lilypondSource, onProgress) {
  if (!compilerInstance) {
    // 初回ロード
    if (onProgress) onProgress({ stage: 'loading', message: 'WASM モジュールを読み込み中...' });
    // js/ から見た vendor の位置（このファイルは js/ にあるので ../vendor）
    const { createReusableCompiler } = await import('../vendor/lilypond-wasm/src/index.mjs');
    compilerInstance = createReusableCompiler();
    
    if (onProgress) onProgress({ stage: 'preloading', message: 'LilyPond エンジンを初期化中...' });
    await compilerInstance.preload({
      onProgress: ({ loadedBytes, totalBytes }) => {
        if (onProgress && totalBytes) {
          const percent = Math.round((loadedBytes / totalBytes) * 100);
          onProgress({ stage: 'preloading', percent, message: `初期化中... ${percent}%` });
        }
      }
    });
  }
  
  if (onProgress) onProgress({ stage: 'compiling', message: '楽譜を描画中...' });
  
  const result = await compilerInstance.compile(lilypondSource, { format: 'svg' });
  
  const svgName = Object.keys(result.files).find(n => n.endsWith('.svg'));
  const midiName = Object.keys(result.files).find(n => n.endsWith('.midi') || n.endsWith('.mid'));
  
  if (!svgName) {
    throw new Error('SVG ファイルが生成されませんでした');
  }
  
  const svgText = new TextDecoder().decode(result.files[svgName]);
  const midiBytes = midiName ? result.files[midiName] : null;
  
  // logs は LilyPond の出力(警告を含む)。デバッグ表示のための観測用で、描画の結果には影響しない
  return { svg: svgText, midi: midiBytes, logs: result.logs ?? [] };
}
