/**
 * generateLilypond の出力を、本物の LilyPond(WASM) でコンパイルして確かめるテスト
 *
 * 文字列の照合(lilypond.test.mjs)は、期待値も実装も同じ理解から作るので、理解が間違っていれば両方間違う。
 * ここでは LilyPond 自身に .ly を読ませ、出てきた MIDI の「音の高さ・開始位置・終わりの位置」が
 * 元の notes.json と一致するかを見る。\relative のオクターブ、タイ、休符が実際にそう解釈されている証拠になる。
 * あわせて、コンパイルのログに警告やエラー(小節チェック `|` の失敗を含む)が無いことを確かめる。
 * 最後の小節を休符で埋めた結果も、小節チェックが通ること(位置の計算が合っていること)で確かめられる。
 *
 * 実行: node tests/lilypond-engine.test.mjs   (約 30 秒。LilyPond のエンジンを読み込むため)
 */
import { generateLilypond } from '../js/lilypond.js';
import { createReusableCompiler } from '../vendor/lilypond-wasm/src/index.mjs';
import { CASES } from './lilypond-cases.mjs';
import { parseMidi } from './midi-util.mjs';
import { renderSVG } from '../js/lilypond.js';

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) failed++;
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

    // 休符(note: -1)は MIDI に音として出ないので、期待からは除く
    const want = c.notes.notes
      .filter(n => n.note !== -1)
      .map(n => ({ note: n.note, on: n.start_u * unit, off: (n.start_u + n.dur_u) * unit }));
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

// ── renderSVG(画面が使う描画関数)が、従来の戻り値(svg・midi)に加えて、LilyPond のログを返す ──
{
  const ly = generateLilypond(CASES[0].notes);
  const r = await renderSVG(ly);
  check('renderSVG: SVG と MIDI を従来どおり返す', typeof r.svg === 'string' && r.svg.includes('<svg') && r.midi instanceof Uint8Array && r.midi.length > 0, `svg ${r.svg.length} 文字 / midi ${r.midi?.length} バイト`);
  check('renderSVG: LilyPond のログ(logs)を返す(デバッグ表示用)。文字列の配列で、成功の行を含む',
    Array.isArray(r.logs) && r.logs.length > 0 && r.logs.every(l => typeof l === 'string') && r.logs.some(l => /success|compil/i.test(l)),
    `${r.logs.length} 行: ${r.logs.slice(-1)[0]}`);
  check('renderSVG: ログに警告・エラーが無い(このケースは正常)', !r.logs.some(l => /warning|error/i.test(l)));
}

console.log(failed === 0 ? '\n全テスト合格' : `\n${failed} 件失敗`);
process.exit(failed === 0 ? 0 : 1);
