/**
 * midi.js generateMIDI のテスト(T10 + 休符 note: -1 の読み飛ばし)
 * 書き出した MIDI を、別に書いた読み取り側(tests/midi-util.mjs)で読み直して、元の notes.json と照合する。
 * 実行: node tests/midi.test.mjs
 */
import { generateMIDI } from '../js/midi.js';
import { parseMidi } from './midi-util.mjs';

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) failed++;
}

const N = (note, start_u, dur_u) => ({ note, start_u, dur_u });
const show = (notes, unit) => notes.map(n => `${n.note}@${n.on / unit}〜${n.off / unit}`).join(' ');

/** notesJson を MIDI にして読み直し、期待する [note, 開始, 終了](16 分単位)の列と比べる */
function expectNotes(name, notesJson, expected, bpm = notesJson.bpm) {
  let parsed;
  try {
    parsed = parseMidi(generateMIDI(notesJson));
  } catch (e) {
    check(name, false, `例外: ${e.message}`);
    return;
  }
  const unit = parsed.division / 4;
  const got = parsed.notes.map(n => [n.note, n.on / unit, n.off / unit]);
  const ok = JSON.stringify(got) === JSON.stringify(expected) && parsed.division === 480 &&
    parsed.tempo === Math.round(60000000 / bpm);
  check(name, ok, ok ? `→ ${show(parsed.notes, unit)}` : `期待 ${JSON.stringify(expected)} / 結果 ${JSON.stringify(got)} (tempo ${parsed.tempo})`);
}

// ── サンプル旋律(かえるのうた) ──
expectNotes('サンプル旋律: 7 音が正しい高さ・位置で読める',
  { bpm: 120, notes: [N(60, 0, 4), N(62, 4, 4), N(64, 8, 4), N(65, 12, 4), N(64, 16, 4), N(62, 20, 4), N(60, 24, 8)] },
  [[60, 0, 4], [62, 4, 8], [64, 8, 12], [65, 12, 16], [64, 16, 20], [62, 20, 24], [60, 24, 32]]);

// ── 休符(note: -1)は読み飛ばし、時間だけ進む ──
expectNotes('休符(-1): [60,0,4] [-1,4,4] [62,8,4] → 休符の分だけ空いて 2 音',
  { bpm: 120, notes: [N(60, 0, 4), N(-1, 4, 4), N(62, 8, 4)] },
  [[60, 0, 4], [62, 8, 12]]);
expectNotes('休符(-1): 先頭の休符のあとに音が始まる',
  { bpm: 120, notes: [N(-1, 0, 4), N(60, 4, 4)] },
  [[60, 4, 8]]);
expectNotes('休符(-1): 末尾の休符は何も書かない',
  { bpm: 120, notes: [N(60, 0, 4), N(-1, 4, 12)] },
  [[60, 0, 4]]);
expectNotes('休符(-1): 連続する休符でも次の音の位置が合う',
  { bpm: 120, notes: [N(60, 0, 4), N(-1, 4, 4), N(-1, 8, 4), N(62, 12, 4)] },
  [[60, 0, 4], [62, 12, 16]]);
expectNotes('休符(-1): 小節をまたぐ長い休符のあとも位置が合う',
  { bpm: 120, notes: [N(60, 0, 4), N(-1, 4, 20), N(62, 24, 4)] },
  [[60, 0, 4], [62, 24, 28]]);
expectNotes('休符(-1)と隙間の混在でも位置が合う',
  { bpm: 120, notes: [N(60, 0, 4), N(-1, 4, 2), N(62, 8, 4)] },
  [[60, 0, 4], [62, 8, 12]]);
expectNotes('休符を隙間で表した旋律と、(-1)で表した旋律は同じ MIDI の音になる',
  { bpm: 120, notes: [N(60, 0, 4), N(62, 8, 4)] },
  [[60, 0, 4], [62, 8, 12]]);

// 休符を -1 で書いても隙間で書いても、MIDI のバイト列まで同じ
{
  const a = generateMIDI({ bpm: 120, notes: [N(60, 0, 4), N(-1, 4, 4), N(62, 8, 4)] });
  const b = generateMIDI({ bpm: 120, notes: [N(60, 0, 4), N(62, 8, 4)] });
  check('休符(-1)の項目と隙間は、同じ MIDI のバイト列になる', a.length === b.length && a.every((v, i) => v === b[i]));
}

// ── テンポ・音域 ──
expectNotes('テンポ 90 が Set Tempo に入る', { bpm: 90, notes: [N(60, 0, 4)] }, [[60, 0, 4]]);
expectNotes('音域の端(0 と 127)を書ける', { bpm: 120, notes: [N(0, 0, 4), N(127, 4, 4)] }, [[0, 0, 4], [127, 4, 8]]);

// ── 不正な note は壊れた MIDI を作らず、理由付きで例外 ──
const throwsWith = (name, notesJson, re) => {
  let message = null;
  try { generateMIDI(notesJson); } catch (e) { message = e.message; }
  check(name, message !== null && re.test(message), message ?? '(例外なし。何かを返してしまった)');
};
throwsWith('不正: note が -2(-1 以外の負の値)', { bpm: 120, notes: [N(60, 0, 4), N(-2, 4, 4)] }, /2 番目の音符: note は 0〜127.*-2/);
throwsWith('不正: note が 128', { bpm: 120, notes: [N(128, 0, 4)] }, /1 番目の音符: note は 0〜127.*128/);
throwsWith('不正: note が小数', { bpm: 120, notes: [N(60.5, 0, 4)] }, /note は 0〜127/);
throwsWith('不正: note が文字列', { bpm: 120, notes: [N('C4', 0, 4)] }, /note は 0〜127/);
throwsWith('不正: 休符だけ', { bpm: 120, notes: [N(-1, 0, 4), N(-1, 4, 4)] }, /休符だけ/);
throwsWith('不正: notes が空', { bpm: 120, notes: [] }, /notes が空/);

// ── 入力を変更しない ──
{
  const input = { bpm: 120, notes: [N(60, 0, 4), N(-1, 4, 4), N(62, 8, 4)] };
  const copy = JSON.parse(JSON.stringify(input));
  generateMIDI(input);
  check('入力を変更しない', JSON.stringify(input) === JSON.stringify(copy));
}

console.log(failed === 0 ? '\n全テスト合格' : `\n${failed} 件失敗`);
process.exit(failed === 0 ? 0 : 1);
