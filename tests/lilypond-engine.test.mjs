/**
 * generateLilypond の出力を、本物の LilyPond(WASM) でコンパイルして確かめるテスト
 *
 * 文字列の照合(lilypond.test.mjs)は、期待値も実装も同じ理解から作るので、理解が間違っていれば両方間違う。
 * ここでは LilyPond 自身に .ly を読ませ、出てきた MIDI の「音の高さ・開始位置・終わりの位置」が
 * 元の notes.json と一致するかを見る。\relative のオクターブ、タイ、休符が実際にそう解釈されている証拠になる。
 * あわせて、コンパイルのログに警告やエラー(小節チェック `|` の失敗を含む)が無いことを確かめる。
 *
 * 実行: node tests/lilypond-engine.test.mjs   (約 1 分。LilyPond のエンジンを読み込むため)
 */
import { generateLilypond } from '../lilypond.js';
import { createReusableCompiler } from '../vendor/lilypond-wasm/src/index.mjs';
import { CASES } from './lilypond-cases.mjs';

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) failed++;
}

/** 標準 MIDI ファイルから { division, notes: [{note, on, off}] } を取り出す(全トラック) */
function parseMidi(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (at, n) => String.fromCharCode(...bytes.subarray(at, at + n));
  if (text(0, 4) !== 'MThd') throw new Error('MIDI ヘッダーがありません');
  const headerLen = dv.getUint32(4);
  const trackCount = dv.getUint16(10);
  const division = dv.getUint16(12);
  let p = 8 + headerLen;

  const events = [];
  for (let t = 0; t < trackCount; t++) {
    if (text(p, 4) !== 'MTrk') throw new Error('MIDI トラックがありません');
    const end = p + 8 + dv.getUint32(p + 4);
    p += 8;
    let tick = 0;
    let running = 0;
    const vlq = () => {
      let v = 0;
      for (;;) { const b = bytes[p++]; v = (v << 7) | (b & 0x7f); if (!(b & 0x80)) return v; }
    };
    while (p < end) {
      tick += vlq();
      let status = bytes[p];
      if (status < 0x80) status = running;
      else { p++; if (status < 0xf0) running = status; }
      if (status === 0xff) { p++; p += vlq(); }
      else if (status === 0xf0 || status === 0xf7) { p += vlq(); }
      else {
        const kind = status & 0xf0;
        const d1 = bytes[p++];
        const d2 = kind === 0xc0 || kind === 0xd0 ? 0 : bytes[p++];
        if (kind === 0x90 && d2 > 0) events.push({ tick, on: true, note: d1 });
        else if (kind === 0x80 || kind === 0x90) events.push({ tick, on: false, note: d1 });
      }
    }
    p = end;
  }

  events.sort((a, b) => a.tick - b.tick || (a.on ? 1 : 0) - (b.on ? 1 : 0)); // 同時刻は終わりを先に
  const open = [];
  const notes = [];
  for (const e of events) {
    if (e.on) open.push({ note: e.note, on: e.tick });
    else {
      const i = open.findIndex(o => o.note === e.note);
      if (i >= 0) notes.push({ note: e.note, on: open[i].on, off: e.tick }), open.splice(i, 1);
    }
  }
  notes.sort((a, b) => a.on - b.on);
  return { division, notes };
}

const compiler = createReusableCompiler();
try {
  await compiler.preload({});

  for (const c of CASES) {
    const ly = generateLilypond(c.notes);
    let result;
    try {
      result = await compiler.compile(ly, { format: 'svg' });
    } catch (e) {
      check(c.name, false, `LilyPond がコンパイルに失敗: ${String(e.message).split('\n').slice(0, 4).join(' / ')}`);
      continue;
    }

    // 警告・エラー(小節チェックの失敗 "Barcheck failed" を含む)が無いこと
    const bad = (result.logs ?? []).filter(l => /warning|error|barcheck/i.test(l));

    const midiName = Object.keys(result.files).find(n => n.endsWith('.midi') || n.endsWith('.mid'));
    if (!midiName) { check(c.name, false, 'MIDI が出力されませんでした'); continue; }
    const { division, notes: got } = parseMidi(result.files[midiName]);
    const unit = division / 4; // 16 分音符 1 つ分の tick

    const want = c.notes.notes.map(n => ({ note: n.note, on: n.start_u * unit, off: (n.start_u + n.dur_u) * unit }));
    const same = got.length === want.length &&
      want.every((w, i) => got[i].note === w.note && got[i].on === w.on && got[i].off === w.off);

    const fmt = (arr) => arr.map(n => `${n.note}@${n.on / unit}〜${n.off / unit}`).join(' ');
    check(c.name, same && bad.length === 0,
      same && bad.length === 0
        ? `LilyPond の MIDI = ${fmt(got)}`
        : `期待 ${fmt(want)} / LilyPond ${fmt(got)} ${bad.length ? '/ ログ: ' + bad.join(' | ') : ''}`);
  }
} finally {
  compiler.dispose();
}

console.log(failed === 0 ? '\n全テスト合格' : `\n${failed} 件失敗`);
process.exit(failed === 0 ? 0 : 1);
