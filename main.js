/**
 * main.js
 * 責務：UI 配線と状態管理
 *
 * 状態：未録音 / 録音あり / 変換中 / 表示中 / エラー
 */

import * as recorder from './recorder.js';
import * as pitch from './pitch.js';
import * as notes from './notes.js';
import * as quantize from './quantize.js';
import * as lilypond from './lilypond.js';
import * as midi from './midi.js';
import * as player from './player.js';

// サンプル旋律データ（かえるのうた7音）
// notes.json 形式：{ bpm, notes: [{ note, start_u, dur_u }] }
// note: MIDI ノート番号、start_u/dur_u: 16分音符単位
// かえるのうた: ド(C4) レ(D4) ミ(E4) ファ(F4) ミ レ ド（2分音符）
const SAMPLE_NOTES = {
  bpm: 120,
  notes: [
    { note: 60, start_u: 0,  dur_u: 4 },  // C4 四分音符
    { note: 62, start_u: 4,  dur_u: 4 },  // D4 四分音符
    { note: 64, start_u: 8,  dur_u: 4 },  // E4 四分音符
    { note: 65, start_u: 12, dur_u: 4 },  // F4 四分音符
    { note: 64, start_u: 16, dur_u: 4 },  // E4 四分音符
    { note: 62, start_u: 20, dur_u: 4 },  // D4 四分音符
    { note: 60, start_u: 24, dur_u: 8 }   // C4 二分音符
  ]
};

// 状態
let recordedAudio = null;
let pitchFrames = null;
let currentNotesJson = null;
let currentLilypondSource = null;
let currentSvg = null;
let currentMidiBytes = null;

// DOM 要素
const btnRecord = document.getElementById('btn-record');
const btnStop = document.getElementById('btn-stop');
const recordStatus = document.getElementById('record-status');
const btnPlayRecording = document.getElementById('btn-play-recording');
const playbackRow = document.getElementById('playback-row');
const micError = document.getElementById('mic-error');
const bpmInput = document.getElementById('bpm-input');
const btnConvert = document.getElementById('btn-convert');
const convertStatus = document.getElementById('convert-status');
const scoreArea = document.getElementById('score-area');
const secOutput = document.getElementById('sec-output');
const btnPlayScore = document.getElementById('btn-play-score');
const btnDlLy = document.getElementById('btn-dl-ly');
const btnDlMidi = document.getElementById('btn-dl-midi');
const btnSample = document.getElementById('btn-sample');
const playerContainer = document.getElementById('player-container');
const a4Input = document.getElementById('a4-input');
const pitchSummary = document.getElementById('pitch-summary');

const A4_MIN = 415;
const A4_MAX = 450;
let analysisId = 0; // 古い解析結果が新しい録音を上書きしないための番号

// 基準ピッチ欄の表示
function showPitchSummary(message, isError = false) {
  pitchSummary.textContent = message;
  pitchSummary.classList.toggle('is-error', isError);
  pitchSummary.hidden = false;
}

// 基準ピッチ A4 の入力値。範囲外・空欄・小数なら null
function readReferenceA4() {
  const v = Number(a4Input.value);
  if (a4Input.value.trim() === '' || !Number.isInteger(v) || v < A4_MIN || v > A4_MAX) return null;
  return v;
}

// 保持している解析結果から、基準ピッチを使って音名を付け直して表示する。録音は再解析しない。
function refreshNoteNames() {
  const a4 = readReferenceA4();
  if (a4 === null) {
    showPitchSummary(`基準ピッチは ${A4_MIN}〜${A4_MAX} Hz の整数で入力してください。`, true);
    return;
  }
  const voiced = pitch.framesToNotes(pitchFrames, a4).filter(n => n.midi !== null);
  if (voiced.length === 0) {
    showPitchSummary('録音から音の高さを検出できませんでした。', true);
    return;
  }
  // いちばん多く出た音を代表にする
  const counts = new Map();
  for (const n of voiced) counts.set(n.midi, (counts.get(n.midi) || 0) + 1);
  const topMidi = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const same = voiced.filter(n => n.midi === topMidi);
  const cents = Math.round(same.reduce((s, n) => s + n.cents, 0) / same.length);
  const sign = cents > 0 ? '+' : '';
  showPitchSummary(`基準 A4 = ${a4}Hz で判定: いちばん多い音は ${same[0].name}（${sign}${cents}セント）`);
}

// 録音を解析して結果を保持し、音名を表示する
async function analyzeRecording() {
  const myId = ++analysisId;
  showPitchSummary('録音を解析中...');
  try {
    await new Promise(r => setTimeout(r, 0)); // 「解析中」を先に描画させる
    const samples = await recorder.resample(recordedAudio);
    await new Promise(r => setTimeout(r, 0));
    const frames = pitch.detectPitch(samples);
    if (myId !== analysisId) return;
    pitchFrames = frames;
    refreshNoteNames();
  } catch (err) {
    if (myId !== analysisId) return;
    console.error('解析エラー:', err);
    pitchFrames = null;
    showPitchSummary('録音の解析に失敗しました: ' + err.message, true);
  }
}

// 基準ピッチの変更
a4Input.addEventListener('change', () => {
  if (readReferenceA4() === null) {
    showPitchSummary(`基準ピッチは ${A4_MIN}〜${A4_MAX} Hz の整数で入力してください。`, true);
    return;
  }
  if (pitchFrames) {
    refreshNoteNames(); // 再録音せず、保持した解析結果から更新
  } else {
    showPitchSummary(`基準ピッチを ${a4Input.value}Hz に設定しました。録音すると、この値を基準に音名を判定します。`);
  }
});

// エラー表示ヘルパー
function showMicError(message, showSampleGuide = false) {
  micError.innerHTML = message;
  if (showSampleGuide) {
    const guide = document.createElement('p');
    guide.style.marginTop = '8px';
    guide.style.fontSize = '14px';
    guide.textContent = '→ 画面下部の「サンプル旋律（かえるのうた）で試す」ボタンで機能を確認できます。';
    micError.appendChild(guide);
  }
  micError.hidden = false;
}

// 録音開始
btnRecord.addEventListener('click', async () => {
  try {
    btnRecord.disabled = true;
    btnRecord.hidden = true;
    btnStop.hidden = false;
    recordStatus.hidden = false;
    recordStatus.textContent = '録音中... 0秒';
    micError.hidden = true;
    playbackRow.hidden = true;
    // 前の録音の解析結果は破棄する
    analysisId++;
    pitchFrames = null;
    pitchSummary.hidden = true;

    await recorder.start(
      ({ elapsed }) => {
        recordStatus.textContent = `録音中... ${elapsed}秒`;
      },
      async () => {
        // 15秒自動停止
        recordStatus.textContent = '最大録音時間に達しました。停止しています...';
        const audioBuffer = await recorder.stop();
        recordedAudio = audioBuffer;
        onRecordingComplete();
      }
    );
  } catch (err) {
    console.error('録音エラー:', err);
    btnRecord.disabled = false;
    btnRecord.hidden = false;
    btnStop.hidden = true;
    recordStatus.hidden = true;

    if (err.message === 'INSECURE_CONTEXT') {
      showMicError(
        'マイクは https または localhost で開いたときだけ使えます。',
        true
      );
    } else if (
      err.name === 'NotAllowedError' ||
      err.name === 'PermissionDeniedError'
    ) {
      showMicError(
        'マイクの使用が許可されませんでした。ブラウザの設定で許可するか、サンプル旋律をお試しください。',
        true
      );
    } else if (
      err.name === 'NotFoundError' ||
      err.name === 'DevicesNotFoundError'
    ) {
      showMicError(
        'マイクが見つかりませんでした。接続を確認するか、サンプル旋律をお試しください。',
        true
      );
    } else {
      showMicError(
        `マイクへのアクセスに失敗しました: ${err.message}`,
        true
      );
    }
  }
});

// 録音停止
btnStop.addEventListener('click', async () => {
  try {
    btnStop.disabled = true;
    recordStatus.textContent = '停止中...';
    const audioBuffer = await recorder.stop();
    recordedAudio = audioBuffer;
    onRecordingComplete();
  } catch (err) {
    console.error('停止エラー:', err);
    recordStatus.textContent = 'エラー: ' + err.message;
    // エラー時も停止ボタンを有効に戻す（再試行可能にする）
    btnStop.disabled = false;
  }
});

// 録音完了時の処理
function onRecordingComplete() {
  btnRecord.disabled = false;
  btnRecord.hidden = false;
  btnStop.disabled = false;  // 次回録音のために戻す
  btnStop.hidden = true;
  recordStatus.textContent = `録音完了（${recordedAudio.duration.toFixed(1)}秒）`;
  playbackRow.hidden = false;
  btnConvert.disabled = false;
  convertStatus.textContent = '';
  console.log('録音完了:', recordedAudio.duration, '秒', recordedAudio.sampleRate, 'Hz');
  
  // デバッグ用にグローバル公開
  window.recordedAudio = recordedAudio;
  window.recorder = recorder;

  analyzeRecording();
}

// 録音再生
btnPlayRecording.addEventListener('click', async () => {
  if (!recordedAudio) return;
  try {
    btnPlayRecording.disabled = true;
    btnPlayRecording.textContent = '再生中...';
    await recorder.playBack(recordedAudio);
    btnPlayRecording.textContent = '録音を再生';
  } catch (err) {
    console.error('再生エラー:', err);
  } finally {
    btnPlayRecording.disabled = false;
  }
});

// 楽譜変換
// TODO: T13 で録音からの変換パイプラインを接続
btnConvert.addEventListener('click', async () => {
  console.log('楽譜にするボタン（T13 で実装予定）');
});

// BPM 変更時の再量子化
bpmInput.addEventListener('change', () => {
  // TODO: T13 で BPM 変更時の再量子化を実装
  console.log('BPM 変更:', bpmInput.value);
});

// 楽譜再生
btnPlayScore.addEventListener('click', async () => {
  if (!currentMidiBytes) return;
  try {
    player.playMidi(currentMidiBytes);
  } catch (err) {
    console.error('再生エラー:', err);
  }
});

// .ly ダウンロード
btnDlLy.addEventListener('click', () => {
  // TODO: T14 で実装
  console.log('.ly ダウンロード（未実装）');
});

// MIDI ダウンロード
btnDlMidi.addEventListener('click', () => {
  // TODO: T14 で実装
  console.log('MIDI ダウンロード（未実装）');
});

// サンプル旋律で試す
btnSample.addEventListener('click', async () => {
  try {
    btnSample.disabled = true;
    convertStatus.textContent = 'サンプル旋律を処理中...';
    
    // notes.json をセット
    currentNotesJson = SAMPLE_NOTES;
    
    // .ly 生成
    currentLilypondSource = lilypond.generateLilypond(currentNotesJson);
    console.log('Generated .ly:', currentLilypondSource);
    
    // WASM 描画
    const result = await lilypond.renderSVG(currentLilypondSource, (progress) => {
      convertStatus.textContent = progress.message || '描画中...';
    });
    
    currentSvg = result.svg;
    currentMidiBytes = result.midi;
    
    // 楽譜を表示
    scoreArea.innerHTML = currentSvg;
    
    // 状態更新
    convertStatus.textContent = '完了';
    btnPlayScore.disabled = false;
    btnDlLy.disabled = false;
    btnDlMidi.disabled = false;
    
    console.log('楽譜表示完了');
  } catch (err) {
    console.error('サンプル処理エラー:', err);
    convertStatus.textContent = 'エラー: ' + err.message;
    scoreArea.innerHTML = '<p class="placeholder" style="color: #c62828;">楽譜の生成に失敗しました</p>';
  } finally {
    btnSample.disabled = false;
  }
});

console.log('Hum2Score Lite 起動完了（T2: サンプルデータ組み込み済み）');
// コンソールから参照できるよう公開
window.SAMPLE_NOTES = SAMPLE_NOTES;
console.log('SAMPLE_NOTES:', JSON.stringify(SAMPLE_NOTES, null, 2));
