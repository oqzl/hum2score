/**
 * .ly 生成のテストケース（文字列照合と、本物の LilyPond での検証の両方が使う）
 *
 * 各ケース: { name, notes(notes.json), lines(期待する .ly の音符部分。1 要素 = 1 小節) }
 * lines は LilyPond の規則から手で導いたもので、generateLilypond の出力をコピーしたものではない。
 *
 * 規則の要点:
 *  - \relative c' では、前の音から五線上の距離が最も近い位置に音名を置く(最大 4 度)。
 *    C→G は上の 5 度ではなく下の 4 度に置かれるので、上の G は g' と書く
 *  - 1 つの音符で書ける長さは 1,2,3,4,6,8,12,16(16 分単位)。それ以外は大きい方からタイでつなぐ
 *  - 小節をまたぐ音は小節線で分けてタイでつなぐ。休符はタイなし
 *  - 小節が埋まったら ` |`。最後が途中で終わる小節には付けない
 */

/** [[midi または null(休符), 長さ(16 分単位)], ...] を隙間なく並べた notes.json。null は休符として時間だけ進める */
export function seq(items, bpm = 120) {
  let pos = 0;
  const notes = [];
  for (const [midi, dur] of items) {
    if (midi !== null) notes.push({ note: midi, start_u: pos, dur_u: dur });
    pos += dur;
  }
  return { bpm, notes };
}

/** 音符部分の行から、期待する .ly 全体を組み立てる */
export function lyOf(lines, bpm = 120) {
  return `\\version "2.26.0"
\\header {
  title = "Hum2Score"
}
\\score {
  \\new Staff \\relative c' {
    \\tempo 4 = ${bpm}
    \\time 4/4
    ${lines.join('\n    ')}
  }
  \\layout { }
  \\midi { }
}
`;
}

const C4 = 60, D4 = 62, E4 = 64, F4 = 65, G4 = 67, A4 = 69, B4 = 71, C5 = 72;

export const CASES = [
  // ── 跳躍(五線上の距離で最も近い音を選ぶ) ──
  { name: '上行 5 度 C→G', notes: seq([[C4, 4], [G4, 4]]), lines: ["c4 g'4"] },
  { name: '上行 4 度 C→F', notes: seq([[C4, 4], [F4, 4]]), lines: ['c4 f4'] },
  { name: '上行 6 度 C→A', notes: seq([[C4, 4], [A4, 4]]), lines: ["c4 a'4"] },
  { name: 'オクターブ上 C4→C5', notes: seq([[C4, 4], [C5, 4]]), lines: ["c4 c'4"] },
  { name: '2 オクターブ上 C4→C6', notes: seq([[C4, 4], [84, 4]]), lines: ["c4 c''4"] },
  { name: '下行 4 度 C5→G4', notes: seq([[C5, 4], [G4, 4]]), lines: ["c'4 g4"] },
  { name: '下行 5 度 C5→F4', notes: seq([[C5, 4], [F4, 4]]), lines: ["c'4 f,4"] },
  { name: '下行 6 度 C5→E4', notes: seq([[C5, 4], [E4, 4]]), lines: ["c'4 e,4"] },
  { name: '下行オクターブ C5→C4', notes: seq([[C5, 4], [C4, 4]]), lines: ["c'4 c,4"] },
  { name: '上行の増 4 度 C→F#(シャープ表記)', notes: seq([[C4, 4], [66, 4]]), lines: ['c4 fis4'] },
  { name: '下行の半音 C→B', notes: seq([[C4, 4], [59, 4]]), lines: ['c4 b4'] },
  { name: '高い音から始まる B4→C5(階名の折り返し)', notes: seq([[B4, 4], [C5, 4]]), lines: ["b'4 c4"] },
  { name: '下行 C5→B4(階名の折り返し)', notes: seq([[C5, 4], [B4, 4]]), lines: ["c'4 b4"] },
  { name: '上の G から C へ(4 度上に置かれるので , が要る)', notes: seq([[G4, 4], [C4, 4], [55, 4]]), lines: ["g'4 c,4 g4"] },
  {
    name: '跳躍を含む旋律 C G E C5 A F',
    notes: seq([[C4, 4], [G4, 4], [E4, 4], [C5, 4], [A4, 4], [F4, 4]]),
    lines: ["c4 g'4 e4 c'4 |", 'a4 f4'],
  },
  { name: '全音階の上行と下行(かえるのうた)', notes: seq([[C4, 4], [D4, 4], [E4, 4], [F4, 4], [E4, 4], [D4, 4], [C4, 8]]), lines: ['c4 d4 e4 f4 |', 'e4 d4 c2 |'] },

  // ── 音価(1 小節内。1〜16 のすべて) ──
  ...[
    [1, 'c16'], [2, 'c8'], [3, 'c8.'], [4, 'c4'], [5, 'c4~ c16'], [6, 'c4.'], [7, 'c4.~ c16'],
    [8, 'c2'], [9, 'c2~ c16'], [10, 'c2~ c8'], [11, 'c2~ c8.'], [12, 'c2.'],
    [13, 'c2.~ c16'], [14, 'c2.~ c8'], [15, 'c2.~ c8.'], [16, 'c1 |'],
  ].map(([dur, line]) => ({ name: `音価 ${dur}(16 分単位)`, notes: seq([[C4, dur]]), lines: [line] })),

  // ── 小節をまたぐ音(タイ分割) ──
  { name: 'タイ: 12 + 8 で小節をまたぐ', notes: seq([[C4, 12], [D4, 8]]), lines: ['c2. d4~ |', 'd4'] },
  { name: 'タイ: 1 小節より長い音(20)', notes: seq([[C4, 20]]), lines: ['c1~ |', 'c4'] },
  { name: 'タイ: 3 小節にまたがる音(36)', notes: seq([[C4, 36]]), lines: ['c1~ |', 'c1~ |', 'c4'] },
  { name: 'タイ: 小節をまたぎ、書けない長さ(15)', notes: seq([[C4, 6], [D4, 15]]), lines: ['c4. d2~ d8~ |', 'd4~ d16'] },
  { name: 'タイ: 跳躍してからタイ(続きは同じ高さ)', notes: seq([[C4, 12], [G4, 8]]), lines: ["c2. g'4~ |", 'g4'] },
  { name: 'タイ: 小節末ちょうどで終わる音はタイなし', notes: seq([[C4, 16], [D4, 4]]), lines: ['c1 |', 'd4'] },
  { name: 'タイ: タイの続きのあとの跳躍', notes: seq([[C4, 12], [G4, 8], [C4, 4]]), lines: ["c2. g'4~ |", 'g4 c,4'] },

  // ── 休符 ──
  { name: '休符: 音の間', notes: seq([[C4, 4], [null, 4], [D4, 4]]), lines: ['c4 r4 d4'] },
  { name: '休符: 先頭', notes: seq([[null, 4], [C4, 4]]), lines: ['r4 c4'] },
  { name: '休符: 書けない長さ(5)はタイなしで分ける', notes: seq([[C4, 4], [null, 5], [D4, 4]]), lines: ['c4 r4 r16 d4'] },
  { name: '休符: 小節をまたぐ', notes: seq([[C4, 4], [null, 20], [D4, 4]]), lines: ['c4 r2. |', 'r2 d4'] },
  { name: '休符: 丸ごと 1 小節を含む', notes: seq([[C4, 4], [null, 28], [D4, 4]]), lines: ['c4 r2. |', 'r1 |', 'd4'] },
  { name: '休符をはさんでも相対表記は前の音から', notes: seq([[G4, 4], [null, 4], [C4, 4]]), lines: ["g'4 r4 c,4"] },

  // ── テンポ ──
  { name: 'テンポ 90', notes: seq([[C4, 4]], 90), lines: ['c4'], bpm: 90 },
];

/** 生成できない入力。generateLilypond は理由付きで例外を投げる(黙って直さない) */
export const INVALID = [
  { name: 'notes が空', input: { bpm: 120, notes: [] }, message: /notes が空/ },
  { name: 'notes が無い', input: { bpm: 120 }, message: /notes が空/ },
  { name: '入力そのものが無い', input: undefined, message: /bpm/ },
  { name: 'dur_u が 0', input: { bpm: 120, notes: [{ note: 60, start_u: 0, dur_u: 0 }] }, message: /1 番目の音符.*dur_u/ },
  { name: 'dur_u が負', input: { bpm: 120, notes: [{ note: 60, start_u: 0, dur_u: -2 }] }, message: /1 番目の音符.*dur_u/ },
  { name: 'dur_u が小数', input: { bpm: 120, notes: [{ note: 60, start_u: 0, dur_u: 1.5 }] }, message: /1 番目の音符.*dur_u/ },
  { name: 'dur_u が数でない', input: { bpm: 120, notes: [{ note: 60, start_u: 0, dur_u: '4' }] }, message: /dur_u/ },
  { name: 'start_u が負', input: { bpm: 120, notes: [{ note: 60, start_u: -1, dur_u: 4 }] }, message: /start_u/ },
  { name: 'start_u が小数', input: { bpm: 120, notes: [{ note: 60, start_u: 0.5, dur_u: 4 }] }, message: /start_u/ },
  { name: 'note が小数', input: { bpm: 120, notes: [{ note: 60.5, start_u: 0, dur_u: 4 }] }, message: /note は整数/ },
  { name: 'note が音名の文字列', input: { bpm: 120, notes: [{ note: 'C4', start_u: 0, dur_u: 4 }] }, message: /note は整数/ },
  {
    name: '前の音符と重なる',
    input: { bpm: 120, notes: [{ note: 60, start_u: 0, dur_u: 4 }, { note: 62, start_u: 2, dur_u: 4 }] },
    message: /2 番目の音符.*重なっている/,
  },
  {
    name: 'start_u の順序が逆',
    input: { bpm: 120, notes: [{ note: 60, start_u: 8, dur_u: 4 }, { note: 62, start_u: 0, dur_u: 4 }] },
    message: /2 番目の音符.*重なっている|逆/,
  },
  { name: 'bpm が小数', input: { bpm: 120.5, notes: [{ note: 60, start_u: 0, dur_u: 4 }] }, message: /bpm は 1 以上の整数/ },
  { name: 'bpm が 0', input: { bpm: 0, notes: [{ note: 60, start_u: 0, dur_u: 4 }] }, message: /bpm は 1 以上の整数/ },
  { name: 'bpm が無い', input: { notes: [{ note: 60, start_u: 0, dur_u: 4 }] }, message: /bpm は 1 以上の整数/ },
];
