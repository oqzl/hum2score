/**
 * テスト用: 標準 MIDI ファイルを読み、音符(note-on と note-off の組)を取り出す
 *
 * lilypond-engine.test.mjs(LilyPond が出した MIDI)と midi.test.mjs(midi.js が出した MIDI)が使う。
 * 実装(midi.js)とは別に書いた読み取り側なので、書き出し側の間違いを見つけられる。
 */

/**
 * @param {Uint8Array} bytes - 標準 MIDI ファイル
 * @returns {{division: number, tempo: number|null, notes: Array<{note: number, on: number, off: number}>}}
 *   division は 4 分音符 1 つの tick 数、tempo は最初の Set Tempo(マイクロ秒/4 分音符)、
 *   on / off は tick。notes は開始順。全トラックを対象にする
 */
export function parseMidi(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (at, n) => String.fromCharCode(...bytes.subarray(at, at + n));
  if (text(0, 4) !== 'MThd') throw new Error('MIDI ヘッダーがありません');
  const headerLen = dv.getUint32(4);
  const trackCount = dv.getUint16(10);
  const division = dv.getUint16(12);
  let p = 8 + headerLen;

  const events = [];
  let tempo = null;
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
      if (status === 0xff) {
        const type = bytes[p++];
        const len = vlq();
        if (type === 0x51 && len === 3 && tempo === null) tempo = (bytes[p] << 16) | (bytes[p + 1] << 8) | bytes[p + 2];
        p += len;
      } else if (status === 0xf0 || status === 0xf7) {
        p += vlq();
      } else {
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
  if (open.length > 0) throw new Error(`note-off の無い音が ${open.length} 個あります`);
  notes.sort((a, b) => a.on - b.on);
  return { division, tempo, notes };
}
