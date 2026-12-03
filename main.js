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

// 録音開始
btnRecord.addEventListener('click', async () => {
  try {
    btnRecord.disabled = true;
    micError.hidden = true;
    // TODO: T3 で録音機能を接続
    console.log('録音開始（未実装）');
    
    // ※ T3 実装時に録音完了後、次の手順を有効化する:
    // btnConvert.disabled = false;
    // convertStatus.textContent = '';
  } catch (err) {
    console.error('録音エラー:', err);
    micError.textContent = 'マイクへのアクセスに失敗しました。ブラウザの設定を確認してください。';
    micError.hidden = false;
  } finally {
    btnRecord.disabled = false;
  }
});

// 録音停止
btnStop.addEventListener('click', () => {
  // TODO: T3 で録音停止機能を接続
  console.log('録音停止（未実装）');
});

// 録音再生
btnPlayRecording.addEventListener('click', () => {
  // TODO: T3 で録音再生機能を接続
  console.log('録音再生（未実装）');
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
