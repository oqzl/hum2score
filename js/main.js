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
import * as i18n from './i18n.js';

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
let playbackAudio = null;   // 「録音を再生」で流す音（AudioBuffer）。録音したらその録音、サンプル旋律を読み込んだらサンプルの音
                            // （再生する音だけを差し替える。解析・変換・デバッグ・WAV の保存は recordedAudio のまま）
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
let lastConvert = null;     // 最後の変換 { source, ok, error, a4, bpm, endSec, smoothedFrames, noteList, notesJson, ly, logs, renderError, renderFailure, renderFirstFailure }
let recordingStats = null;  // 録音の長さ・サンプルレート・音量
let analysisStats = null;   // 解析用(22050Hz モノラル)の音量と、解析にかかった時間

// ───────────────────────── DOM 要素 ─────────────────────────
const btnRecord = document.getElementById('btn-record');
const btnStop = document.getElementById('btn-stop');
const recordStatus = document.getElementById('record-status');
const waveform = document.getElementById('waveform');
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
const playStatus = document.getElementById('play-status');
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
const langButtons = [...document.querySelectorAll('#lang-switch [data-lang]')];

const A4_MIN = 415;
const A4_MAX = 450;

const nextFrame = () => new Promise(r => setTimeout(r, 0)); // 状態表示を先に描画させる

// ───────────────────────── 表示言語 ─────────────────────────
// 既定は英語。選択は localStorage に保存する。楽譜の内容・ファイル名・デバッグの報告本文は変えない

function updateLangButtons(lang) {
  for (const b of langButtons) b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
}
i18n.onChange(updateLangButtons);
i18n.bindStatic();
i18n.setLang(i18n.loadLang(), { save: false });
for (const b of langButtons) b.addEventListener('click', () => i18n.setLang(b.dataset.lang));

// ───────────────────────── 画面の表示 ─────────────────────────

/** 「楽譜にする」の横の状態表示。実際の状態だけを書く */
function setConvertStatus(key, params = {}, isError = false) {
  i18n.bind(convertStatus, key, params);
  convertStatus.classList.toggle('is-error', isError);
}

/** 画面に出すエラー: 「エラー: 理由」の 1 行。reason は { key, params } */
function setConvertError(reason) {
  setConvertStatus('err.prefix', { reason }, true);
}

/** 変換の途中ではないときの状態表示（実際の状態から作る） */
function idleStatus() {
  if (score) return 'status.done';
  if (analyzing) return 'status.analyzing';
  if (pitchFrames) return 'status.pressConvert';
  return 'status.noRecording';
}

/** 楽譜の表示エリアを、案内（または失敗）の文言にする */
function showScorePlaceholder(key, isError = false) {
  const p = document.createElement('p');
  p.className = 'placeholder' + (isError ? ' is-error' : '');
  i18n.bind(p, key);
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
function resetScore() {
  convertSeq++;
  lastConvert = null;
  score = null;
  activeSource = null;
  converting = false;
  setScoreButtons(false);
  setPlayStatus(null);
  showScorePlaceholder('score.placeholder');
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
const A4_REASON = { key: 'err.a4', params: { min: A4_MIN, max: A4_MAX } };
const BPM_REASON = { key: 'err.bpm', params: { min: pipeline.BPM_MIN, max: pipeline.BPM_MAX } };

// 基準ピッチ欄の表示
function showPitchSummary(key, params = {}, isError = false) {
  i18n.bind(pitchSummary, key, params);
  pitchSummary.classList.toggle('is-error', isError);
  pitchSummary.hidden = false;
}

// 保持している解析結果から、基準ピッチを使って音名の表示をやり直す。録音は再解析しない。
function refreshNoteNames() {
  const a4 = readReferenceA4();
  if (a4 === null) {
    showPitchSummary(A4_REASON.key, A4_REASON.params, true);
    return;
  }
  const voiced = pitch.framesToNotes(pitchFrames, a4).filter(n => n.midi !== null);
  if (voiced.length === 0) {
    showPitchSummary('pitch.none', {}, true);
    return;
  }
  // いちばん多く出た音を代表にする
  const counts = new Map();
  for (const n of voiced) counts.set(n.midi, (counts.get(n.midi) || 0) + 1);
  const topMidi = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const same = voiced.filter(n => n.midi === topMidi);
  const cents = Math.round(same.reduce((s, n) => s + n.cents, 0) / same.length);
  const sign = cents > 0 ? '+' : '';
  showPitchSummary('pitch.summary', { a4, name: same[0].name, cents: `${sign}${cents}` });
}

// 録音を解析して結果を保持する（録音ごとに 1 回）。終わったら「楽譜にする」を押せるようにする
async function analyzeRecording() {
  const myId = ++analysisId;
  analyzing = true;
  setConvertStatus('status.analyzing');
  showPitchSummary('pitch.analyzing');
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
    console.error('解析エラー:', err); // 詳しい理由はコンソールに残す。画面は 1 行
    pitchFrames = null;
    analyzing = false;
    updateConvertButton();
    showPitchSummary('pitch.failed', {}, true);
    setConvertError({ key: 'err.analyze' });
    renderDebug();
  }
}

// ───────────────────────── 変換と表示 ─────────────────────────

/** 変換の失敗を、画面に出す理由（{ key, params }）にする。想定外の例外の中身は画面に出さない */
function conversionReason(err) {
  if (err instanceof pipeline.ConversionError) {
    if (err.code === 'NO_PITCH') return { key: 'err.noPitch' };
    if (err.code === 'NO_NOTES') return { key: 'err.noNotes' };
    if (err.code === 'BAD_BPM') return BPM_REASON;
  }
  return { key: 'err.convert' };
}

/** 変換の失敗を画面に出す。録音は捨てない。再試行できる状態（ボタンが押せる）に戻す */
function showConvertFailure(err, keepsRecording) {
  console.error('変換エラー:', err);
  const reason = conversionReason(err);
  score = null;
  setScoreButtons(false);
  showScorePlaceholder('score.convertFailed', true);
  setConvertError(keepsRecording ? { key: 'err.keptRecording', params: { reason } } : reason);
  // デバッグには、例外のメッセージをそのまま残す
  if (lastConvert) { lastConvert.ok = false; lastConvert.error = String(err && err.message ? err.message : err); }
  renderDebug();
}

/** 描画の進み具合 → 状態表示のキー */
function renderProgressStatus(p) {
  if (p.stage === 'loading') return ['status.loadingEngine', {}];
  if (p.stage === 'preloading') return Number.isFinite(p.percent) ? ['status.initEngine', { percent: p.percent }] : ['status.initEngineNoPercent', {}];
  return ['status.rendering', {}];
}

/**
 * 作った .ly と MIDI を保持して、楽譜(SVG)を描画して表示する。
 * .ly と MIDI は描画の前にできているので、描画に失敗してもダウンロードは使える（部分的な無効化で全体を守る）。
 * 描画に失敗したら、コンパイラを作り直して 1 回だけやり直す（iPhone などで WASM の状態が壊れる場合の対策）。
 * 古い変換の結果(seq が古い)は捨てる。
 */
async function showScore(data, source, seq) {
  score = { source, notesJson: data.notesJson, ly: data.ly, midiBytes: data.midiBytes, svg: null };
  setScoreButtons(true);
  const t0 = performance.now();
  const onProgress = (p) => {
    if (seq === convertSeq) setConvertStatus(...renderProgressStatus(p));
  };
  const render = () => lilypond.renderSVG(data.ly, onProgress);
  try {
    setConvertStatus('status.rendering');
    let result;
    try {
      result = await render();
    } catch (firstErr) {
      if (seq !== convertSeq) return;
      console.error('描画エラー(1 回目。コンパイラを作り直して再試行します):', firstErr);
      if (lastConvert) lastConvert.renderFirstFailure = debugView.describeRenderFailure(firstErr, data.ly, performance.now() - t0); // デバッグ表示のための観測
      setConvertStatus('status.renderRetry');
      lilypond.resetCompiler();
      result = await render();
    }
    if (seq !== convertSeq) return;
    if (lastConvert) lastConvert.logs = result.logs; // デバッグ表示のための観測
    score.svg = result.svg;
    scoreArea.innerHTML = result.svg;
    scoreArea.scrollTop = 0;
    setConvertStatus('status.done');
  } catch (err) {
    if (seq !== convertSeq) return;
    console.error('描画エラー(再試行も失敗):', err);
    showScorePlaceholder('score.renderFailed', true);
    // 画面には 1 行だけ。例外の全文(WASM のスタックなど)はコンソールとデバッグに残す
    setConvertError({ key: 'err.render' });
    const reason = String(err && err.message ? err.message : err).split('\n')[0];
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
    setConvertStatus(A4_REASON.key, A4_REASON.params, true);
    return;
  }
  const bpm = readBpm();
  if (bpm === null) {
    setConvertStatus(BPM_REASON.key, BPM_REASON.params, true);
    return;
  }

  const seq = ++convertSeq;
  activeSource = 'recording';
  // デバッグ表示のための観測。この変換で実際に使われた値を、ここに集める
  const conv = lastConvert = { source: 'recording', ok: null, a4, bpm, endSec: analyzedSec, smoothedFrames: null, noteList: null, notesJson: null, ly: null, logs: null, renderError: null };
  setConverting(true);
  setScoreButtons(false);
  setConvertStatus('status.making');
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
    setConvertStatus(BPM_REASON.key, BPM_REASON.params, true);
    return;
  }
  const seq = ++convertSeq;
  activeSource = 'sample';
  const conv = lastConvert = { source: 'sample', ok: null, a4: null, bpm, endSec: null, smoothedFrames: null, noteList: null, notesJson: null, ly: null, logs: null, renderError: null }; // デバッグ表示のための観測
  btnSample.disabled = true;
  setConverting(true);
  setScoreButtons(false);
  setConvertStatus('status.sample');
  try {
    await nextFrame();
    if (seq !== convertSeq) return;
    const data = pipeline.buildFromNotesJson({ ...SAMPLE_NOTES, bpm });
    useSampleForPlayback(data.notesJson); // 「録音を再生」でサンプルの音が流れるようにする（変換・描画とは別に進む）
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
setConvertStatus(idleStatus()); // 初期表示も、言語の切り替えで書き直せるように bind する

// BPM の変更: 保持している音符列から再量子化して、表示を更新する（録音は再解析しない）
bpmInput.addEventListener('change', () => {
  renderDebug();
  if (readBpm() === null) {
    setConvertStatus(BPM_REASON.key, BPM_REASON.params, true);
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
    showPitchSummary(A4_REASON.key, A4_REASON.params, true);
    return;
  }
  if (pitchFrames) {
    refreshNoteNames();
    if (activeSource === 'recording') convertFromRecording(); // 表示中の楽譜も換算し直す
  } else {
    showPitchSummary('pitch.a4Set', { a4: a4Input.value });
  }
});

// ───────────────────────── 再生とダウンロード ─────────────────────────

/** 再生の状態（再生ボタンの下の 1 行）。key が null なら消す */
function setPlayStatus(key, isError = false) {
  if (key === null) {
    i18n.bind(playStatus, null);
    playStatus.hidden = true;
    return;
  }
  i18n.bind(playStatus, key);
  playStatus.classList.toggle('is-error', isError);
  playStatus.hidden = false;
}

const PLAY_ERROR_KEYS = {
  NO_LIBRARY: 'play.errNoLibrary',
  LOAD_FAILED: 'play.errLoad',
  TIMEOUT: 'play.errTimeout',
  BLOCKED: 'play.errBlocked',
};

let playSeq = 0; // 古い再生の結果が、新しい再生の表示を上書きしないための番号

// 「再生」: プレイヤーを表示し、読み込みを待ってそのまま再生を始める。始まらなければ理由を 1 行出す
btnPlayScore.addEventListener('click', async () => {
  if (!score) return;
  player.unlockAudio(); // await より前（ボタンを押したその場）で音声を使えるようにする
  const mySeq = ++playSeq;
  setPlayStatus('play.loading');
  try {
    await player.playMidi(score.midiBytes, {
      onStop: () => { if (mySeq === playSeq) setPlayStatus(null); },
    });
    if (mySeq === playSeq) setPlayStatus('play.playing');
  } catch (err) {
    if (mySeq !== playSeq) return;
    console.error('再生エラー:', err);
    setPlayStatus(PLAY_ERROR_KEYS[err && err.code] ?? 'play.errOther', true);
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
    setConvertError({ key: 'err.download', params: { label } });
  }
}

btnDlLy.addEventListener('click', () => {
  if (score) download('.ly', score.ly, 'hum2score.ly', 'text/plain;charset=utf-8');
});
btnDlMidi.addEventListener('click', () => {
  if (score) download('MIDI', score.midiBytes, 'hum2score.mid', 'audio/midi');
});

// ───────────────────────── 録音中の波形 ─────────────────────────
// マイク入力を AnalyserNode で見て、波形を描く。録音できているか(無音なら平坦)を一目で分かるようにする。
// 観測だけで、録音データには影響しない。録音を止めたら描画も止める（最後の波形を薄く残す）

const wave = { rafId: null, running: false, frames: 0, peak: 0, buf: null };

function drawWaveform() {
  const analyser = recorder.getAnalyser();
  if (!analyser) { stopWaveform(); return; }
  if (!wave.buf || wave.buf.length !== analyser.fftSize) wave.buf = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(wave.buf);

  // 表示の大きさに合わせて、画素数をそろえる（にじまないように）
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(waveform.clientWidth * dpr));
  const h = Math.max(1, Math.round(waveform.clientHeight * dpr));
  if (waveform.width !== w || waveform.height !== h) { waveform.width = w; waveform.height = h; }

  const g = waveform.getContext('2d');
  g.clearRect(0, 0, w, h);
  g.strokeStyle = '#ddd';
  g.lineWidth = 1;
  g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
  let peak = 0;
  g.strokeStyle = '#2e7d32';
  g.lineWidth = Math.max(1, 1.5 * dpr);
  g.beginPath();
  const n = wave.buf.length;
  for (let i = 0; i < n; i++) {
    const v = wave.buf[i];
    if (Math.abs(v) > peak) peak = Math.abs(v);
    const x = (i / (n - 1)) * w;
    const y = h / 2 - v * (h / 2) * 0.95;
    if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
  }
  g.stroke();
  wave.peak = peak;
  wave.frames++;
  wave.rafId = requestAnimationFrame(drawWaveform);
}

function startWaveform() {
  stopWaveform();
  if (!recorder.getAnalyser()) { waveform.hidden = true; return; } // 用意できなければ出さない（偽の波形は描かない）
  waveform.hidden = false;
  waveform.classList.remove('is-stopped');
  wave.running = true;
  wave.frames = 0;
  wave.rafId = requestAnimationFrame(drawWaveform);
}

function stopWaveform() {
  if (wave.rafId !== null) cancelAnimationFrame(wave.rafId);
  wave.rafId = null;
  wave.running = false;
  waveform.classList.add('is-stopped');
}

// ───────────────────────── 録音 ─────────────────────────

// エラー表示ヘルパー
function showMicError(key, showSampleGuide = false) {
  const p = document.createElement('p');
  p.style.margin = '0';
  i18n.bind(p, key);
  micError.replaceChildren(p);
  if (showSampleGuide) {
    const guide = document.createElement('p');
    guide.style.margin = '8px 0 0 0';
    guide.style.fontSize = '14px';
    i18n.bind(guide, 'mic.sampleGuide');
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
    i18n.bind(recordStatus, 'record.elapsed', { sec: 0 });
    micError.hidden = true;
    recordError.hidden = true;
    playbackRow.hidden = true;
    playbackAudio = null;
    sampleAudioSeq++; // 作りかけのサンプルの音は使わない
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
    setConvertStatus('status.recording');

    await recorder.start(
      ({ elapsed }) => {
        i18n.bind(recordStatus, 'record.elapsed', { sec: elapsed });
      },
      () => {
        // 15秒自動停止
        i18n.bind(recordStatus, 'record.maxReached');
        finishRecording();
      }
    );
    startWaveform();
  } catch (err) {
    console.error('録音エラー:', err);
    stopWaveform();
    waveform.hidden = true;
    btnRecord.disabled = false;
    btnRecord.hidden = false;
    btnStop.hidden = true;
    recordStatus.hidden = true;
    setConvertStatus(idleStatus());

    if (err.message === 'INSECURE_CONTEXT') {
      showMicError('mic.insecure', true);
    } else if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
      showMicError('mic.denied', true);
    } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
      showMicError('mic.notFound', true);
    } else {
      showMicError('mic.failed', true); // 詳しい理由はコンソールに残す
    }
  }
});

// 録音停止（停止ボタンと 15 秒の自動停止で共通）。失敗しても画面を固めず、理由を表示する。
async function finishRecording() {
  btnStop.disabled = true;
  stopWaveform();
  i18n.bind(recordStatus, 'record.stopping');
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

  const reason = { key: err && err.name === 'EncodingError' ? 'record.reasonDecode' : 'record.reasonOther' };
  const canRetry = recorder.hasPendingRecording();

  i18n.bind(recordStatus, 'record.loadFailed');
  i18n.bind(recordErrorMessage, canRetry ? 'record.retryHint' : 'record.againHint', { reason });
  btnRetryDecode.hidden = !canRetry;
  recordError.hidden = false;
  setConvertStatus(idleStatus());
}

// 失敗した録音データを読み直す（録音し直さない）
btnRetryDecode.addEventListener('click', async () => {
  btnRetryDecode.disabled = true;
  i18n.bind(recordStatus, 'record.loading');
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
  i18n.bind(recordStatus, 'record.done', { sec: recordedAudio.duration.toFixed(1) });
  playbackAudio = recordedAudio; // 「録音を再生」は、いま録った音
  playbackRow.hidden = false;
  console.log('録音完了:', recordedAudio.duration, '秒', recordedAudio.sampleRate, 'Hz');

  // デバッグ用にグローバル公開
  window.recordedAudio = recordedAudio;
  window.recorder = recorder;
  updateDebugControls(); // 解析が失敗しても、録音は保存できる
  analyzeRecording();
}

/**
 * サンプル旋律の音を作り、「録音を再生」の対象をそれに差し替える（サンプルを「現在の録音」として聞けるように）。
 * 作っている間に録音し直したら、作った音は使わない。失敗しても変換・楽譜の表示には影響しない
 */
let sampleAudioSeq = 0;
async function useSampleForPlayback(notesJson) {
  const mySeq = ++sampleAudioSeq;
  try {
    const buf = await player.renderNotesAudio(notesJson);
    if (mySeq !== sampleAudioSeq) return;
    playbackAudio = buf;
    playbackRow.hidden = false;
  } catch (err) {
    console.error('サンプルの音を作れませんでした:', err);
  }
}

// 録音再生
btnPlayRecording.addEventListener('click', async () => {
  if (!playbackAudio) return;
  try {
    btnPlayRecording.disabled = true;
    i18n.bind(btnPlayRecording, 'btn.playingRecording');
    await recorder.playBack(playbackAudio);
  } catch (err) {
    console.error('再生エラー:', err);
  } finally {
    i18n.bind(btnPlayRecording, 'btn.playRecording');
    btnPlayRecording.disabled = false;
  }
});

// ───────────────────────── デバッグ表示 ─────────────────────────
// 「デバッグ」を開いたときだけ、変換のフェーズごとの中間の値をテキストにして出す。
// 観測だけで、変換には影響しない。ここで例外が起きても、変換の流れを止めない。
// 報告の本文は、そのまま報告に貼るためのもので、表示言語に関係なく日本語のまま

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
    debugText.value = i18n.t('debug.reportFailed', { reason: err.message });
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
    i18n.bind(debugStatus, 'debug.copied');
  } catch (err) {
    console.error('コピーエラー:', err);
    i18n.bind(debugStatus, 'debug.copyFailed');
  }
}
debugCopy.addEventListener('click', copyDebugText);

/** 保持している録音から、リサンプル・ピッチ検出からやり直して再変換する。画面の楽譜も更新される */
async function rebuildForDebug() {
  if (!recordedAudio) return;
  debugRebuild.disabled = true;
  i18n.bind(debugStatus, 'debug.rebuilding');
  try {
    noteListCache = null; // 平滑化・音符化も作り直す
    await analyzeRecording();
    if (pitchFrames) await convertFromRecording();
    i18n.bind(debugStatus, 'debug.updated');
  } catch (err) {
    console.error('再変換エラー:', err);
    i18n.bind(debugStatus, 'debug.rebuildFailed');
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
    i18n.bind(debugStatus, 'debug.wavSaved', { sec: recordedAudio.duration.toFixed(1), rate: recordedAudio.sampleRate, ch: channels.length });
  } catch (err) {
    console.error('録音のダウンロードエラー:', err);
    i18n.bind(debugStatus, 'debug.wavFailed');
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
  lang: i18n.getLang(),
  waveform: { running: wave.running, frames: wave.frames, peak: wave.peak },
});
