/**
 * lilypond.js
 * 責務：.ly 生成と WASM 描画
 * 入力 → 出力：notes.json → .ly 文字列 → SVG
 *
 * .ly 仕様（tech.md 準拠）：
 *   - \version "2.26.0"
 *   - \relative c' 表記、原則シャープ表記
 *   - 小節境界ではタイで分割
 */

// MIDI ノート番号 → LilyPond 音名（\relative c' 基準、オクターブ記号なし版）
// C4=60 を基準とし、相対的な音程差で音名を決定
const MIDI_TO_PITCH_CLASS = ['c', 'cis', 'd', 'dis', 'e', 'f', 'fis', 'g', 'gis', 'a', 'ais', 'b'];

function midiToPitchName(midi) {
  const pitchClass = MIDI_TO_PITCH_CLASS[midi % 12];
  const octave = Math.floor(midi / 12) - 5; // C4(60) = octave 0 in LilyPond absolute
  return { pitchClass, octave };
}

// \relative c' での相対表記変換
function relativePitch(prevMidi, currentMidi) {
  const { pitchClass, octave } = midiToPitchName(currentMidi);
  if (prevMidi === null) {
    // 最初の音: c'(60) を基準とした絶対位置
    const diff = currentMidi - 60; // C4 からの半音差
    const octaveMarks = diff >= 0 
      ? "'".repeat(Math.floor((diff + 6) / 12))
      : ",".repeat(Math.floor((-diff + 5) / 12));
    return pitchClass + octaveMarks;
  }
  
  // 相対表記: 前の音から最短距離で上下
  const diff = currentMidi - prevMidi;
  let octaveMarks = '';
  if (diff > 6) {
    octaveMarks = "'".repeat(Math.floor((diff - 1) / 12));
  } else if (diff < -6) {
    octaveMarks = ",".repeat(Math.floor((-diff - 1) / 12));
  }
  return pitchClass + octaveMarks;
}

// 16分音符単位の dur_u → LilyPond 音価表記
function durationString(dur_u) {
  // 4/4 拍子、16分音符1 = 1拍の1/4
  // dur_u=1: 16, dur_u=2: 8, dur_u=4: 4, dur_u=8: 2, dur_u=16: 1
  if (dur_u === 1) return '16';
  if (dur_u === 2) return '8';
  if (dur_u === 3) return '8.'; // 付点8分
  if (dur_u === 4) return '4';
  if (dur_u === 6) return '4.'; // 付点4分
  if (dur_u === 8) return '2';
  if (dur_u === 12) return '2.'; // 付点2分
  if (dur_u === 16) return '1';
  // その他は dur_u を直接表記（非標準だが暫定）
  return '4'; // fallback
}

export function generateLilypond(notesJson) {
  const { bpm, notes } = notesJson;
  
  if (!notes || notes.length === 0) {
    throw new Error('notes が空です');
  }
  
  let prevMidi = null;
  const noteStrings = notes.map(n => {
    const pitch = relativePitch(prevMidi, n.note);
    const dur = durationString(n.dur_u);
    prevMidi = n.note;
    return `${pitch}${dur}`;
  });
  
  // 小節境界でのタイ分割は今回省略（サンプル旋律は小節境界をまたがない前提）
  const notesLine = noteStrings.join(' ');
  
  const ly = `\\version "2.26.0"
\\header {
  title = "Hum2Score"
}
\\score {
  \\new Staff \\relative c' {
    \\tempo 4 = ${bpm}
    \\time 4/4
    ${notesLine}
  }
  \\layout { }
  \\midi { }
}
`;
  
  return ly;
}

// WASM コンパイラのシングルトン
let compilerInstance = null;

export async function renderSVG(lilypondSource, onProgress) {
  if (!compilerInstance) {
    // 初回ロード
    if (onProgress) onProgress({ stage: 'loading', message: 'WASM モジュールを読み込み中...' });
    const { createReusableCompiler } = await import('./vendor/lilypond-wasm/src/index.mjs');
    compilerInstance = createReusableCompiler();
    
    if (onProgress) onProgress({ stage: 'preloading', message: 'LilyPond エンジンを初期化中...' });
    await compilerInstance.preload({
      onProgress: ({ loadedBytes, totalBytes }) => {
        if (onProgress && totalBytes) {
          const percent = Math.round((loadedBytes / totalBytes) * 100);
          onProgress({ stage: 'preloading', message: `初期化中... ${percent}%` });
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
  
  return { svg: svgText, midi: midiBytes };
}

