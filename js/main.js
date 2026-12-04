/**
 * main.js
 * 責務：UI 配線と状態管理
 *
 * 変換の一本道（pipeline.js の純粋関数を、ボタンや入力の変更に応じて必要な段だけ呼び直す）：
 *   録音ごとに 1 回      : リサンプル → ピッチ検出                 → pitchFrames
 *   「楽譜にする」       : 音符化 → 量子化 → .ly / MIDI → SVG 描画
 *   基準ピッチ A4 の変更 : 音符化以降をやり直す（録音は再解析しない）
 *   BPM の変更           : 保持している音符列から、量子化以降をやり直す
 * 変換に失敗しても録音（recordedAudio と pitchFrames）は捨てない。
 */

import * as recorder from './recorder.js';
import * as pitch from './pitch.js';
import * as lilypond from './lilypond.js';
import * as player from './player.js';
import * as pipeline from './pipeline.js';
import * as debugView from './debug.js';

// サンプル旋律データ（かえるのうた7音）。notes.json 形式：{ bpm, notes: [{ note, start_u, dur_u }] }
// note: MIDI ノート番号（休符は -1）、start_u/dur_u: 16分音符単位。BPM は画面の入力を使う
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

// ───────────────────────── 状態 ─────────────────────────
let recordedAudio = null;   // 録音（AudioBuffer）。変換に失敗しても捨てない
let pitchFrames = null;     // ピッチ検出の結果。録音ごとに 1 回だけ作る
let analyzedSec = null;     // 解析した音声の長さ（秒）。量子化の endSec に必ず渡す
let analyzing = false;      // 録音を解析している途中か
let noteListCache = null;   // { a4, list } 基準ピッチごとの音符列。BPM を変えても作り直さない
let score = null;           // 表示中・ダウンロードできる楽譜 { source, notesJson, ly, midiBytes, svg }
let activeSource = null;    // 最後に変換を始めた入力元 'recording' | 'sample'。BPM や基準ピッチの変更で作り直す対象
let converting = false;     // 変換（描画まで）の途中か
let convertSeq = 0;         // 古い変換結果が、新しい操作の結果を上書きしないための番号
let analysisId = 0;         // 古い解析結果が、新しい録音を上書きしないための番号

// 実測用（コンソールと window.getDebugState() で見られる）
const debug = { analysisCount: 0, convertCount: 0, timings: {} };

// デバッグ表示(観測だけ。変換の結果には影響しない)のために、変換で実際に使われた中間の値を持つ
let lastConvert = null;     // 最後の変換 { source, ok, error, a4, bpm, endSec, smoothedFrames, noteList, notesJson, ly, logs, renderError }
let recordingStats = null;  // 録音の長さ・サンプルレート・音量
let analysisStats = null;   // 解析用(22050Hz モノラル)の音量と、解析にかかった時間

// ───────────────────────── DOM 要素 ─────────────────────────
const btnRecord = document.getElementById('btn-record');
const btnStop = document.getElementById('btn-stop');
const recordStatus = document.getElementById('record-status');
const btnPlayRecording = document.getElementById('btn-play-recording');
const playbackRow = document.getElementById('playback-row');
const micError = document.getElementById('mic-error');
const recordError = document.getElementById('record-error');
const recordErrorMessage = document.getElementById('record-error-message');
const btnRetryDecode = document.getElementById('btn-retry-decode');
const bpmInput = document.getElementById('bpm-input');
const btnConvert = document.getElementById('btn-convert');
const convertStatus = document.getElementById('convert-status');
const scoreArea = document.getElementById('score-area');
const btnPlayScore = document.getElementById('btn-play-score');
const btnDlLy = document.getElementById('btn-dl-ly');
const btnDlMidi = document.getElementById('btn-dl-midi');
const btnSample = document.getElementById('btn-sample');
const a4Input = document.getElementById('a4-input');
const pitchSummary = document.getElementById('pitch-summary');
const debugPanel = document.getElementById('debug-panel');
const debugText = document.getElementById('debug-text');
const debugCopy = document.getElementById('btn-debug-copy');
const debugRebuild = document.getElementById('btn-debug-rebuild');
const debugWav = document.getElementById('btn-debug-wav');
const debugStatus = document.getElementById('debug-status');

const A4_MIN = 415;
const A4_MAX = 450;

const nextFrame = () => new Promise(r => setTimeout(r, 0)); // 状態表示を先に描画させる

// ───────────────────────── 画面の表示 ─────────────────────────

/** 「楽譜にする」の横の状態表示。実際の状態だけを書く */
function setConvertStatus(text, isError = false) {
  convertStatus.textContent = text;
  convertStatus.classList.toggle('is-error', isError);
}

/** 変換の途中ではないときの状態表示（実際の状態から作る） */
function idleStatus() {
  if (score) return '完了';
  if (analyzing) return '録音を解析しています…';
  if (pitchFrames) return '「楽譜にする」を押してください';
  return 'まだ録音がありません';
}

/** 楽譜の表示エリアを、案内（または失敗）の文言にする */
function showScorePlaceholder(text, isError = false) {
  const p = document.createElement('p');
  p.className = 'placeholder' + (isError ? ' is-error' : '');
  p.textContent = text;
  scoreArea.replaceChildren(p);
}

/** 再生・ダウンロードのボタン。楽譜のデータ（.ly と MIDI）があるときだけ有効 */
function setScoreButtons(enabled) {
  btnPlayScore.disabled = !enabled;
  btnDlLy.disabled = !enabled;
  btnDlMidi.disabled = !enabled;
}

/** 「楽譜にする」ボタンは、解析済みの録音があり、変換の途中でないときだけ有効 */
function updateConvertButton() {
  btnConvert.disabled = !(pitchFrames && !converting);
  updateDebugControls();
}

function setConverting(value) {
  converting = value;
  updateConvertButton();
}

/** 楽譜とその元データを破棄して、案内の表示に戻す。進行中の変換の結果も捨てる */
function resetScore(placeholderText = 'ここに楽譜が表示されます') {
  convertSeq++;
  lastConvert = null;
  score = null;
  activeSource = null;
  converting = false;
  setScoreButtons(false);
  showScorePlaceholder(placeholderText);
  updateConvertButton();
}

// ───────────────────────── 基準ピッチ A4 と、録音の解析 ─────────────────────────

// 基準ピッチ A4 の入力値。範囲外・空欄・小数なら null
function readReferenceA4() {
  const v = Number(a4Input.value);
  if (a4Input.value.trim() === '' || !Number.isInteger(v) || v < A4_MIN || v > A4_MAX) return null;
  return v;
}

// BPM の入力値。整数で BPM_MIN〜BPM_MAX でなければ null（generateLilypond が整数の BPM だけ受け付けるため）
function readBpm() {
  const s = bpmInput.value.trim();
  if (!/^\d+$/.test(s)) return null;
  const v = Number(s);
  return pipeline.isValidBpm(v) ? v : null;
}
const bpmMessage = () => `BPM は ${pipeline.BPM_MIN}〜${pipeline.BPM_MAX} の整数で入力してください。`;

// 基準ピッチ欄の表示
function showPitchSummary(message, isError = false) {
  pitchSummary.textContent = message;
  pitchSummary.classList.toggle('is-error', isError);
  pitchSummary.hidden = false;
}

// 保持している解析結果から、基準ピッチを使って音名の表示をやり直す。録音は再解析しない。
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

// 録音を解析して結果を保持する（録音ごとに 1 回）。終わったら「楽譜にする」を押せるようにする
async function analyzeRecording() {
  const myId = ++analysisId;
  analyzing = true;
  setConvertStatus('録音を解析しています…');
  showPitchSummary('録音を解析中...');
  updateConvertButton();
  try {
    await nextFrame();
    const t0 = performance.now();
    const samples = await recorder.resample(recordedAudio);
    const t1 = performance.now();
    await nextFrame();
    const t2 = performance.now();
    const frames = pitch.detectPitch(samples);
    const t3 = performance.now();
    if (myId !== analysisId) return;
    pitchFrames = frames;
    analyzedSec = samples.length / recorder.ANALYSIS_SAMPLE_RATE;
    // デバッグ表示のための観測(音量を測るだけ。解析の結果には影響しない)
    recordingStats = debugView.recordingStats(recordedAudio);
    analysisStats = { ...debugView.audioStats(samples), audioSec: analyzedSec, sampleRate: recorder.ANALYSIS_SAMPLE_RATE, resampleMs: t1 - t0, detectMs: t3 - t2 };
    debug.analysisCount++;
    debug.timings = { audioSec: analyzedSec, resampleMs: t1 - t0, detectMs: t3 - t2 };
    console.log(`録音の解析: ${analyzedSec.toFixed(1)} 秒の音声 / リサンプル ${Math.round(t1 - t0)}ms / ピッチ検出 ${Math.round(t3 - t2)}ms`);
    analyzing = false;
    refreshNoteNames();
    updateConvertButton();
    setConvertStatus(idleStatus());
    renderDebug();
  } catch (err) {
    if (myId !== analysisId) return;
    console.error('解析エラー:', err);
    pitchFrames = null;
    analyzing = false;
    updateConvertButton();
    showPitchSummary('録音の解析に失敗しました: ' + err.message, true);
    setConvertStatus(`エラー: 録音の解析に失敗しました（${err.message}）。録音し直してください。`, true);
    renderDebug();
  }
}

// ───────────────────────── 変換と表示 ─────────────────────────

/** 変換の失敗を画面に出す。録音は捨てない。再試行できる状態（ボタンが押せる）に戻す */
function showConvertFailure(err, keepsRecording) {
  console.error('変換エラー:', err);
  const reason = err instanceof pipeline.ConversionError
    ? err.message
    : `変換中に問題が起きました（${String(err && err.message ? err.message : err).split('\n')[0]}）`;
  score = null;
  setScoreButtons(false);
  showScorePlaceholder('楽譜を作れませんでした', true);
  setConvertStatus(`エラー: ${reason}${keepsRecording ? ' 録音は残してあります。' : ''}`, true);
  if (lastConvert) { lastConvert.ok = false; lastConvert.error = reason; } // デバッグ表示のための観測
  renderDebug();
}

/**
 * 作った .ly と MIDI を保持して、楽譜(SVG)を描画して表示する。
 * .ly と MIDI は描画の前にできているので、描画に失敗してもダウンロードは使える（部分的な無効化で全体を守る）。
 * 古い変換の結果(seq が古い)は捨てる。
 */
async function showScore(data, source, seq) {
  score = { source, notesJson: data.notesJson, ly: data.ly, midiBytes: data.midiBytes, svg: null };
  setScoreButtons(true);
  const t0 = performance.now();
  try {
    setConvertStatus('楽譜を描画しています…');
    const { svg, logs } = await lilypond.renderSVG(data.ly, (p) => {
      if (seq === convertSeq) setConvertStatus(p.message || '楽譜を描画しています…');
    });
    if (seq !== convertSeq) return;
    if (lastConvert) lastConvert.logs = logs; // デバッグ表示のための観測
    score.svg = svg;
    scoreArea.innerHTML = svg;
    setConvertStatus('完了');
  } catch (err) {
    if (seq !== convertSeq) return;
    console.error('描画エラー:', err);
    showScorePlaceholder('楽譜を描画できませんでした', true);
    // 理由は 1 行目だけを出す(読み込みの失敗などは、メッセージにスタックトレースが続く)
    const reason = String(err && err.message ? err.message : err).split('\n')[0];
    setConvertStatus(`エラー: 楽譜の描画に失敗しました（${reason}）。.ly と MIDI のダウンロードは使えます。`, true);
    if (lastConvert) { lastConvert.renderError = reason; lastConvert.renderFailure = debugView.describeRenderFailure(err, data.ly, performance.now() - t0); lastConvert.logs = err && err.logs ? err.logs : null; } // デバッグ表示のための観測
  }
  debug.timings.renderMs = performance.now() - t0;
  renderDebug();
}

/** 録音 → 楽譜。「楽譜にする」ボタンと、基準ピッチ A4・BPM の変更で呼ばれる */
async function convertFromRecording() {
  if (!pitchFrames) return;
  const a4 = readReferenceA4();
  if (a4 === null) {
    setConvertStatus(`基準ピッチは ${A4_MIN}〜${A4_MAX} Hz の整数で入力してください。`, true);
    return;
  }
  const bpm = readBpm();
  if (bpm === null) {
    setConvertStatus(bpmMessage(), true);
    return;
  }

  const seq = ++convertSeq;
  activeSource = 'recording';
  // デバッグ表示のための観測。この変換で実際に使われた値を、ここに集める
  const conv = lastConvert = { source: 'recording', ok: null, a4, bpm, endSec: analyzedSec, smoothedFrames: null, noteList: null, notesJson: null, ly: null, logs: null, renderError: null };
  setConverting(true);
  setScoreButtons(false);
  setConvertStatus('楽譜を作っています…');
  const t0 = performance.now();
  try {
    await nextFrame();
    if (seq !== convertSeq) return;

    // 基準ピッチごとの音符列は保持して使い回す。BPM だけを変えたときは、音符列を作り直さない
    let noteListMs = 0;
    if (!noteListCache || noteListCache.a4 !== a4) {
      const t = performance.now();
      const trace = {}; // デバッグ表示のための観測。変換の結果には影響しない
      try {
        noteListCache = { a4, list: pipeline.toNoteList(pitchFrames, a4, trace), smoothedFrames: trace.smoothedFrames };
      } finally {
        // 音が検出できず例外になるときも、平滑化の結果は観測として残す
        conv.smoothedFrames = trace.smoothedFrames ?? null;
        conv.noteList = trace.noteList ?? null;
      }
      noteListMs = performance.now() - t;
    }
    conv.smoothedFrames = noteListCache.smoothedFrames;
    conv.noteList = noteListCache.list;
    // 解析した音声の長さ(endSec)を必ず渡す(最後の音の長さの調整に必要)
    const data = pipeline.buildScoreData(noteListCache.list, bpm, analyzedSec);
    conv.notesJson = data.notesJson;
    conv.ly = data.ly;
    conv.ok = true;
    debug.convertCount++;
    debug.timings = { ...debug.timings, noteListMs, ...data.timings };
    await showScore(data, 'recording', seq);
    if (seq !== convertSeq) return;
    debug.timings.convertMs = performance.now() - t0;
    console.log('変換時間(ms):', Object.fromEntries(Object.entries(debug.timings).map(([k, v]) => [k, Math.round(v * 10) / 10])));
  } catch (err) {
    if (seq !== convertSeq) return;
    showConvertFailure(err, true);
  } finally {
    if (seq === convertSeq) setConverting(false);
  }
}

/** サンプル旋律 → 楽譜（量子化済みの notes.json から、同じ経路で .ly・MIDI・SVG にする） */
async function showSample() {
  const bpm = readBpm();
  if (bpm === null) {
    setConvertStatus(bpmMessage(), true);
    return;
  }
  const seq = ++convertSeq;
  activeSource = 'sample';
  const conv = lastConvert = { source: 'sample', ok: null, a4: null, bpm, endSec: null, smoothedFrames: null, noteList: null, notesJson: null, ly: null, logs: null, renderError: null }; // デバッグ表示のための観測
  btnSample.disabled = true;
  setConverting(true);
  setScoreButtons(false);
  setConvertStatus('サンプル旋律を処理しています…');
  try {
    await nextFrame();
    if (seq !== convertSeq) return;
    const data = pipeline.buildFromNotesJson({ ...SAMPLE_NOTES, bpm });
    conv.notesJson = data.notesJson;
    conv.ly = data.ly;
    conv.ok = true;
    await showScore(data, 'sample', seq);
  } catch (err) {
    if (seq !== convertSeq) return;
    showConvertFailure(err, false);
  } finally {
    btnSample.disabled = false;
    if (seq === convertSeq) setConverting(false);
  }
}

btnConvert.addEventListener('click', convertFromRecording);
btnSample.addEventListener('click', showSample);

// BPM の変更: 保持している音符列から再量子化して、表示を更新する（録音は再解析しない）
bpmInput.addEventListener('change', () => {
  renderDebug();
  if (readBpm() === null) {
    setConvertStatus(bpmMessage(), true);
    return;
  }
  if (activeSource === 'recording') convertFromRecording();
  else if (activeSource === 'sample') showSample();
  else setConvertStatus(idleStatus());
});

// 基準ピッチの変更: 再録音せず、保持した解析結果から換算し直す
a4Input.addEventListener('change', () => {
  renderDebug();
  if (readReferenceA4() === null) {
    showPitchSummary(`基準ピッチは ${A4_MIN}〜${A4_MAX} Hz の整数で入力してください。`, true);
    return;
  }
  if (pitchFrames) {
    refreshNoteNames();
    if (activeSource === 'recording') convertFromRecording(); // 表示中の楽譜も換算し直す
  } else {
    showPitchSummary(`基準ピッチを ${a4Input.value}Hz に設定しました。録音すると、この値を基準に音名を判定します。`);
  }
});

// ───────────────────────── 再生とダウンロード ─────────────────────────

btnPlayScore.addEventListener('click', () => {
  if (!score) return;
  try {
    player.playMidi(score.midiBytes);
  } catch (err) {
    console.error('再生エラー:', err);
    setConvertStatus(`エラー: 再生できませんでした（${err.message}）`, true);
  }
});

/** 文字列かバイト列をファイルとしてダウンロードさせる */
function downloadFile(data, filename, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function download(label, data, filename, type) {
  try {
    downloadFile(data, filename, type);
  } catch (err) {
    console.error(`${label} のダウンロードエラー:`, err);
    setConvertStatus(`エラー: ${label} をダウンロードできませんでした（${err.message}）`, true);
  }
}

btnDlLy.addEventListener('click', () => {
  if (score) download('.ly', score.ly, 'hum2score.ly', 'text/plain;charset=utf-8');
});
btnDlMidi.addEventListener('click', () => {
  if (score) download('MIDI', score.midiBytes, 'hum2score.mid', 'audio/midi');
});

// ───────────────────────── 録音 ─────────────────────────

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
    recordError.hidden = true;
    playbackRow.hidden = true;
    // 前の録音の解析結果と楽譜は破棄する（新しい録音の結果とまぎれないように）
    analysisId++;
    pitchFrames = null;
    analyzedSec = null;
    analyzing = false;
    noteListCache = null;
    recordingStats = null;
    analysisStats = null;
    pitchSummary.hidden = true;
    resetScore();
    renderDebug();
    setConvertStatus('録音中です');

    await recorder.start(
      ({ elapsed }) => {
        recordStatus.textContent = `録音中... ${elapsed}秒`;
      },
      () => {
        // 15秒自動停止
        recordStatus.textContent = '最大録音時間に達しました。停止しています...';
        finishRecording();
      }
    );
  } catch (err) {
    console.error('録音エラー:', err);
    btnRecord.disabled = false;
    btnRecord.hidden = false;
    btnStop.hidden = true;
    recordStatus.hidden = true;
    setConvertStatus(idleStatus());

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

// 録音停止（停止ボタンと 15 秒の自動停止で共通）。失敗しても画面を固めず、理由を表示する。
async function finishRecording() {
  btnStop.disabled = true;
  recordStatus.textContent = '停止中...';
  recordError.hidden = true;
  try {
    recordedAudio = await recorder.stop();
    onRecordingComplete();
  } catch (err) {
    onRecordingFailed(err);
  }
}

btnStop.addEventListener('click', finishRecording);

// 停止・読み込みの失敗を画面に出す。録音の生データは recorder が保持しているので、読み直せる。
function onRecordingFailed(err) {
  console.error('録音の停止・読み込みエラー:', err);

  // 次の操作ができる状態に戻す（「停止中...」のまま固めない）
  btnRecord.disabled = false;
  btnRecord.hidden = false;
  btnStop.disabled = false;
  btnStop.hidden = true;
  btnRetryDecode.disabled = false;
  playbackRow.hidden = true;

  const reason = err && err.name === 'EncodingError'
    ? 'この録音データを音声として読み込めませんでした。'
    : (err && err.message) || '原因は分かりません。';
  const canRetry = recorder.hasPendingRecording();

  recordStatus.textContent = '録音の読み込みに失敗しました';
  recordErrorMessage.textContent = canRetry
    ? `${reason} 録音データは残してあります。「録音をもう一度読み込む」を押すか、録音し直してください。`
    : `${reason} もう一度録音してください。`;
  btnRetryDecode.hidden = !canRetry;
  recordError.hidden = false;
  setConvertStatus(idleStatus());
}

// 失敗した録音データを読み直す（録音し直さない）
btnRetryDecode.addEventListener('click', async () => {
  btnRetryDecode.disabled = true;
  recordStatus.textContent = '録音を読み込み中...';
  recordError.hidden = true;
  try {
    recordedAudio = await recorder.decodeRecording();
    onRecordingComplete();
  } catch (err) {
    onRecordingFailed(err);
  }
});

// 録音完了時の処理
function onRecordingComplete() {
  btnRecord.disabled = false;
  btnRecord.hidden = false;
  btnStop.disabled = false;  // 次回録音のために戻す
  btnStop.hidden = true;
  recordError.hidden = true;
  recordStatus.textContent = `録音完了（${recordedAudio.duration.toFixed(1)}秒）`;
  playbackRow.hidden = false;
  console.log('録音完了:', recordedAudio.duration, '秒', recordedAudio.sampleRate, 'Hz');

  // デバッグ用にグローバル公開
  window.recordedAudio = recordedAudio;
  window.recorder = recorder;
  updateDebugControls(); // 解析が失敗しても、録音は保存できる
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

// ───────────────────────── デバッグ表示 ─────────────────────────
// 「デバッグ」を開いたときだけ、変換のフェーズごとの中間の値をテキストにして出す。
// 観測だけで、変換には影響しない。ここで例外が起きても、変換の流れを止めない。

function buildDebugSnapshot() {
  return {
    now: new Date(),
    env: { userAgent: navigator.userAgent, secureContext: window.isSecureContext },
    settings: { a4: readReferenceA4(), bpm: readBpm(), a4Text: a4Input.value, bpmText: bpmInput.value },
    recording: recordingStats,
    analysis: analysisStats,
    pitchFrames,
    convert: lastConvert,
  };
}

function renderDebug() {
  if (!debugPanel.open) return;
  try {
    debugText.value = debugView.buildDebugReport(buildDebugSnapshot());
  } catch (err) {
    console.error('デバッグ表示エラー:', err);
    debugText.value = `デバッグ表示を作れませんでした: ${err.message}`;
  }
}

// 「再変換してデバッグ更新」は、録音済みデータがあって、解析・変換の途中でないときだけ押せる
function updateDebugControls() {
  debugRebuild.disabled = !(recordedAudio && !analyzing && !converting);
  debugWav.disabled = !recordedAudio;
}

debugPanel.addEventListener('toggle', renderDebug);

/** テキストをコピーする。https か localhost なら clipboard API、だめなら選択して copy コマンド */
async function copyDebugText() {
  const text = debugText.value;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      debugText.focus();
      debugText.select();
      if (!document.execCommand('copy')) throw new Error('copy コマンドが使えません');
    }
    debugStatus.textContent = 'コピーしました';
  } catch (err) {
    console.error('コピーエラー:', err);
    debugStatus.textContent = 'コピーできませんでした。テキスト欄を長押しして、全選択してコピーしてください';
  }
}
debugCopy.addEventListener('click', copyDebugText);

/** 保持している録音から、リサンプル・ピッチ検出からやり直して再変換する。画面の楽譜も更新される */
async function rebuildForDebug() {
  if (!recordedAudio) return;
  debugRebuild.disabled = true;
  debugStatus.textContent = '再変換しています…';
  try {
    noteListCache = null; // 平滑化・音符化も作り直す
    await analyzeRecording();
    if (pitchFrames) await convertFromRecording();
    debugStatus.textContent = '更新しました';
  } catch (err) {
    console.error('再変換エラー:', err);
    debugStatus.textContent = `再変換できませんでした（${err.message}）`;
  } finally {
    updateDebugControls();
    renderDebug();
  }
}
debugRebuild.addEventListener('click', rebuildForDebug);
/** 保持している録音を WAV(16bit PCM、録音時のサンプルレート)で保存する。実音声を分析に回すためのもの */
function downloadRecordingWav() {
  if (!recordedAudio) return;
  try {
    const channels = [];
    for (let c = 0; c < recordedAudio.numberOfChannels; c++) channels.push(recordedAudio.getChannelData(c));
    const wav = debugView.encodeWav(channels, recordedAudio.sampleRate);
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
    downloadFile(wav, `hum2score-recording-${stamp}.wav`, 'audio/wav');
    debugStatus.textContent = `録音を保存しました（${recordedAudio.duration.toFixed(1)}秒 / ${recordedAudio.sampleRate} Hz / ${channels.length}ch）`;
  } catch (err) {
    console.error('録音のダウンロードエラー:', err);
    debugStatus.textContent = `録音をダウンロードできませんでした（${err.message}）`;
  }
}
debugWav.addEventListener('click', downloadRecordingWav);

console.log('Hum2Score Lite 起動完了');
// コンソールから参照できるよう公開（実測や確認用）
window.SAMPLE_NOTES = SAMPLE_NOTES;
window.getDebugState = () => ({
  analysisCount: debug.analysisCount,
  convertCount: debug.convertCount,
  timings: { ...debug.timings },
  noteListA4: noteListCache ? noteListCache.a4 : null,
  noteList: noteListCache ? noteListCache.list : null,
  source: score ? score.source : null,
  notesJson: score ? score.notesJson : null,
  ly: score ? score.ly : null,
  midiLength: score ? score.midiBytes.length : null,
  hasSvg: !!(score && score.svg),
});
