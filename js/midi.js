/**
 * midi.js
 * 責務：MIDI ファイル生成
 * 入力 → 出力：notes.json → Uint8Array（標準 MIDI ファイル）
 * 休符（note: -1）は読み飛ばす。
 *
 * フォーマット: MIDI Format 0（単一トラック）
 * 仕様: http://midi.teragonaudio.com/tech/midifile.htm
 */

// 可変長数値エンコード（MIDI Variable Length Quantity）
function encodeVLQ(value) {
  const bytes = [];
  bytes.unshift(value & 0x7F);
  value >>= 7;
  while (value > 0) {
    bytes.unshift((value & 0x7F) | 0x80);
    value >>= 7;
  }
  return bytes;
}

// 32bit ビッグエンディアン
function uint32BE(value) {
  return [
    (value >> 24) & 0xFF,
    (value >> 16) & 0xFF,
    (value >> 8) & 0xFF,
    value & 0xFF
  ];
}

// 16bit ビッグエンディアン
function uint16BE(value) {
  return [
    (value >> 8) & 0xFF,
    value & 0xFF
  ];
}

/** notes.json で休符を表す note の値（tech.md「データ形式」）。MIDI には何も書かず、時間だけ進める */
const REST = -1;

export function generateMIDI(notesJson) {
  const { bpm, notes } = notesJson;
  
  if (!notes || notes.length === 0) {
    throw new Error('notes が空です');
  }
  // note は 0〜127 の MIDI ノート番号か、休符の -1。それ以外は壊れた MIDI を作ってしまうので例外にする
  notes.forEach((n, i) => {
    const valid = Number.isInteger(n.note) && (n.note === REST || (n.note >= 0 && n.note <= 127));
    if (!valid) {
      throw new Error(`${i + 1} 番目の音符: note は 0〜127 の MIDI ノート番号、休符は ${REST} にしてください（受け取った値: ${n.note}）`);
    }
  });
  if (notes.every(n => n.note === REST)) {
    throw new Error('notes に音符がありません（休符だけです）');
  }
  
  // MIDI ヘッダー
  const header = [
    0x4D, 0x54, 0x68, 0x64, // "MThd"
    ...uint32BE(6),          // ヘッダー長
    ...uint16BE(0),          // フォーマット 0（単一トラック）
    ...uint16BE(1),          // トラック数 1
    ...uint16BE(480)         // 分解能 480 ticks/四分音符
  ];
  
  const ticksPerQuarter = 480;
  
  // BPM → テンポ（マイクロ秒/四分音符）
  const microsecondsPerQuarter = Math.round(60000000 / bpm);
  
  // トラックイベント
  const events = [];
  
  // メタイベント: テンポ設定
  events.push(
    ...encodeVLQ(0),  // デルタタイム 0
    0xFF, 0x51, 0x03, // メタイベント: Set Tempo
    (microsecondsPerQuarter >> 16) & 0xFF,
    (microsecondsPerQuarter >> 8) & 0xFF,
    microsecondsPerQuarter & 0xFF
  );
  
  // 音符イベント
  let prevStartTicks = 0;
  
  notes.forEach((n, i) => {
    // 休符は読み飛ばす。次の音の Note On の差分時間が start_u から決まるので、休符の長さは自然に空く
    if (n.note === REST) return;

    // start_u: 16分音符単位 → ticks
    // 16分音符 = 四分音符 / 4 = ticksPerQuarter / 4
    const startTicks = Math.round(n.start_u * ticksPerQuarter / 4);
    const durationTicks = Math.round(n.dur_u * ticksPerQuarter / 4);
    
    const deltaStart = startTicks - prevStartTicks;
    
    // Note On
    events.push(
      ...encodeVLQ(deltaStart),
      0x90,          // Note On, channel 0
      n.note,        // MIDI ノート番号
      0x64           // ベロシティ 100
    );
    
    // Note Off
    events.push(
      ...encodeVLQ(durationTicks),
      0x80,          // Note Off, channel 0
      n.note,
      0x00
    );
    
    prevStartTicks = startTicks + durationTicks;
  });
  
  // メタイベント: End of Track
  events.push(
    ...encodeVLQ(0),
    0xFF, 0x2F, 0x00
  );
  
  // トラックチャンク
  const track = [
    0x4D, 0x54, 0x72, 0x6B, // "MTrk"
    ...uint32BE(events.length),
    ...events
  ];
  
  return new Uint8Array([...header, ...track]);
}

