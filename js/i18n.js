/**
 * i18n.js
 * 責務：画面の文字列の切り替え（英語 / 日本語）。既定は英語。選択は localStorage に保存する。
 *
 * - 文言は辞書（STRINGS）にキーで持つ。{name} の部分は引数で差し込む
 * - 静的な要素は HTML の data-i18n（textContent）/ data-i18n-aria（aria-label）で指定する
 * - 状態表示のように後から書き換わる要素は bind(el, key, params) で書く。言語を切り替えると、
 *   最後に書いたキーで書き直す（画面に残っている文言も切り替わる）
 * - 楽譜の内容・ファイル名・デバッグの報告本文は対象外（変えない）
 */

export const LANGS = ['en', 'ja'];
const STORAGE_KEY = 'hum2score.lang';

const STRINGS = {
  en: {
    'app.subtitle': 'Record a hummed melody and turn it into a draft score',
    'lang.label': 'Language',

    'h.record': '1. Record',
    'btn.record': 'Start recording',
    'btn.stop': 'Stop',
    'btn.playRecording': 'Play recording',
    'btn.playingRecording': 'Playing…',
    'btn.retryDecode': 'Load the recording again',
    'aria.waveform': 'Microphone input waveform',

    'h.params': '2. Convert',
    'label.a4': 'Reference pitch A4 (Hz)',
    'label.bpm': 'BPM',
    'btn.convert': 'Make score',

    'h.score': 'Score',
    'score.placeholder': 'The score will appear here',
    'score.renderFailed': 'The score could not be displayed',
    'score.convertFailed': 'Could not make a score',

    'h.output': '3. Play & Download',
    'btn.play': 'Play',
    'btn.dlLy': 'Download .ly',
    'btn.dlMidi': 'Download MIDI',
    'btn.sample': 'Try the sample melody (Kaeru no Uta)',

    'debug.summary': 'Debug',
    'debug.copy': 'Copy',
    'debug.rebuild': 'Re-convert and refresh',
    'debug.wav': 'Download recording (WAV)',
    'aria.debugText': 'Debug information (copy it into a report)',
    'debug.copied': 'Copied',
    'debug.copyFailed': 'Could not copy. Long-press the text box, select all, and copy.',
    'debug.rebuilding': 'Re-converting…',
    'debug.updated': 'Updated',
    'debug.rebuildFailed': 'Could not re-convert. See the debug text for details.',
    'debug.wavSaved': 'Saved the recording ({sec} s / {rate} Hz / {ch} ch)',
    'debug.wavFailed': 'Could not download the recording.',
    'debug.reportFailed': 'Could not build the debug text: {reason}',

    'status.noRecording': 'No recording yet',
    'status.analyzing': 'Analyzing the recording…',
    'status.pressConvert': 'Press "Make score"',
    'status.done': 'Done',
    'status.recording': 'Recording',
    'status.making': 'Making the score…',
    'status.rendering': 'Drawing the score…',
    'status.loadingEngine': 'Loading the LilyPond engine…',
    'status.initEngine': 'Starting the LilyPond engine… {percent}%',
    'status.initEngineNoPercent': 'Starting the LilyPond engine…',
    'status.renderRetry': 'Drawing failed. Trying once more…',

    'err.prefix': 'Error: {reason}',
    'err.keptRecording': '{reason} The recording is kept.',
    'err.a4': 'Enter the reference pitch as a whole number from {min} to {max} Hz.',
    'err.bpm': 'Enter the BPM as a whole number from {min} to {max}.',
    'err.render': 'This browser cannot display the score. The .ly and MIDI downloads still work.',
    'err.noPitch': 'No pitch was detected. The recording may be too quiet, too short, or too noisy.',
    'err.noNotes': 'No notes could be made. The recording may be too short or too broken up.',
    'err.convert': 'Something went wrong while making the score.',
    'err.analyze': 'Could not analyze the recording. Please record again.',
    'err.download': 'Could not download {label}.',

    'pitch.analyzing': 'Analyzing the recording…',
    'pitch.none': 'No pitch was detected in the recording.',
    'pitch.failed': 'Could not analyze the recording.',
    'pitch.summary': 'At A4 = {a4} Hz, the most frequent note is {name} ({cents} cents)',
    'pitch.a4Set': 'Reference pitch set to {a4} Hz. Notes will be judged against it when you record.',

    'record.elapsed': 'Recording… {sec} s',
    'record.maxReached': 'Reached the maximum recording time. Stopping…',
    'record.stopping': 'Stopping…',
    'record.done': 'Recording finished ({sec} s)',
    'record.loadFailed': 'Could not load the recording',
    'record.loading': 'Loading the recording…',
    'record.sampleLoading': 'Loading the sample melody…',
    'record.sampleLoaded': 'Sample melody loaded (Kaeru no Uta, {sec} s)',
    'record.sampleLoadFailed': 'Could not load the sample melody. Check the network and try again.',
    'record.reasonDecode': 'The recording could not be read as audio.',
    'record.reasonOther': 'The recording could not be loaded.',
    'record.retryHint': '{reason} The recording is kept. Press "Load the recording again" or record again.',
    'record.againHint': '{reason} Please record again.',

    'mic.insecure': 'The microphone only works when the page is opened over https or on localhost.',
    'mic.denied': 'Microphone access was not allowed. Allow it in the browser settings, or try the sample melody.',
    'mic.notFound': 'No microphone was found. Check the connection, or try the sample melody.',
    'mic.failed': 'Could not access the microphone.',
    'mic.sampleGuide': '→ You can try every step with the "Try the sample melody (Kaeru no Uta)" button at the bottom of the page.',

    'play.loading': 'Preparing playback…',
    'play.playing': 'Playing',
    'play.errNoLibrary': 'Playback did not start: the player could not be loaded (check the network).',
    'play.errLoad': 'Playback did not start: the sound data could not be loaded.',
    'play.errTimeout': 'Playback did not start in time. Press ▶ in the player.',
    'play.errBlocked': 'The browser blocked the sound. Press ▶ in the player.',
    'play.errOther': 'Playback did not start.',
  },
  ja: {
    'app.subtitle': '鼻歌を録音して楽譜に変換します',
    'lang.label': '表示言語',

    'h.record': '1. 録音する',
    'btn.record': '録音を開始',
    'btn.stop': '停止',
    'btn.playRecording': '録音を再生',
    'btn.playingRecording': '再生中...',
    'btn.retryDecode': '録音をもう一度読み込む',
    'aria.waveform': 'マイク入力の波形',

    'h.params': '2. 楽譜にする',
    'label.a4': '基準ピッチ A4（Hz）',
    'label.bpm': 'BPM',
    'btn.convert': '楽譜にする',

    'h.score': '楽譜',
    'score.placeholder': 'ここに楽譜が表示されます',
    'score.renderFailed': '楽譜を表示できませんでした',
    'score.convertFailed': '楽譜を作れませんでした',

    'h.output': '3. 再生とダウンロード',
    'btn.play': '再生',
    'btn.dlLy': '.ly をダウンロード',
    'btn.dlMidi': 'MIDI をダウンロード',
    'btn.sample': 'サンプルを試す（かえるのうた）',

    'debug.summary': 'デバッグ',
    'debug.copy': 'コピー',
    'debug.rebuild': '再変換してデバッグ更新',
    'debug.wav': '録音をダウンロード（WAV）',
    'aria.debugText': 'デバッグ情報（コピーして報告に貼れます）',
    'debug.copied': 'コピーしました',
    'debug.copyFailed': 'コピーできませんでした。テキスト欄を長押しして、全選択してコピーしてください',
    'debug.rebuilding': '再変換しています…',
    'debug.updated': '更新しました',
    'debug.rebuildFailed': '再変換できませんでした。詳しくはデバッグのテキストを見てください。',
    'debug.wavSaved': '録音を保存しました（{sec}秒 / {rate} Hz / {ch}ch）',
    'debug.wavFailed': '録音をダウンロードできませんでした。',
    'debug.reportFailed': 'デバッグ表示を作れませんでした: {reason}',

    'status.noRecording': 'まだ録音がありません',
    'status.analyzing': '録音を解析しています…',
    'status.pressConvert': '「楽譜にする」を押してください',
    'status.done': '完了',
    'status.recording': '録音中です',
    'status.making': '楽譜を作っています…',
    'status.rendering': '楽譜を描画しています…',
    'status.loadingEngine': 'LilyPond エンジンを読み込んでいます…',
    'status.initEngine': 'LilyPond エンジンを初期化しています… {percent}%',
    'status.initEngineNoPercent': 'LilyPond エンジンを初期化しています…',
    'status.renderRetry': '描画に失敗したので、もう一度試しています…',

    'err.prefix': 'エラー: {reason}',
    'err.keptRecording': '{reason} 録音は残してあります。',
    'err.a4': '基準ピッチは {min}〜{max} Hz の整数で入力してください。',
    'err.bpm': 'BPM は {min}〜{max} の整数で入力してください。',
    'err.render': 'このブラウザでは楽譜の表示ができません。.ly と MIDI のダウンロードは使えます。',
    'err.noPitch': '音の高さを検出できませんでした。無音に近い、短すぎる、または雑音が多い録音かもしれません。',
    'err.noNotes': '音符を作れませんでした。録音が短すぎるか、音が途切れすぎている可能性があります。',
    'err.convert': '楽譜を作る途中で問題が起きました。',
    'err.analyze': '録音を解析できませんでした。録音し直してください。',
    'err.download': '{label} をダウンロードできませんでした。',

    'pitch.analyzing': '録音を解析中...',
    'pitch.none': '録音から音の高さを検出できませんでした。',
    'pitch.failed': '録音を解析できませんでした。',
    'pitch.summary': '基準 A4 = {a4}Hz で判定: いちばん多い音は {name}（{cents}セント）',
    'pitch.a4Set': '基準ピッチを {a4}Hz に設定しました。録音すると、この値を基準に音名を判定します。',

    'record.elapsed': '録音中... {sec}秒',
    'record.maxReached': '最大録音時間に達しました。停止しています...',
    'record.stopping': '停止中...',
    'record.done': '録音完了（{sec}秒）',
    'record.loadFailed': '録音の読み込みに失敗しました',
    'record.loading': '録音を読み込み中...',
    'record.sampleLoading': 'サンプル旋律を読み込んでいます…',
    'record.sampleLoaded': 'サンプル旋律を読み込みました（かえるのうた、{sec}秒）',
    'record.sampleLoadFailed': 'サンプル旋律を読み込めませんでした。通信を確認して、もう一度押してください。',
    'record.reasonDecode': 'この録音データを音声として読み込めませんでした。',
    'record.reasonOther': '録音データを読み込めませんでした。',
    'record.retryHint': '{reason} 録音データは残してあります。「録音をもう一度読み込む」を押すか、録音し直してください。',
    'record.againHint': '{reason} もう一度録音してください。',

    'mic.insecure': 'マイクは https または localhost で開いたときだけ使えます。',
    'mic.denied': 'マイクの使用が許可されませんでした。ブラウザの設定で許可するか、サンプル旋律をお試しください。',
    'mic.notFound': 'マイクが見つかりませんでした。接続を確認するか、サンプル旋律をお試しください。',
    'mic.failed': 'マイクを使えませんでした。',
    'mic.sampleGuide': '→ 画面下部の「サンプルを試す（かえるのうた）」ボタンで機能を確認できます。',

    'play.loading': '再生の準備をしています…',
    'play.playing': '再生中',
    'play.errNoLibrary': '再生できませんでした: プレイヤーを読み込めませんでした（通信を確認してください）。',
    'play.errLoad': '再生できませんでした: 音のデータを読み込めませんでした。',
    'play.errTimeout': '再生が始まりませんでした。プレイヤーの ▶ を押してください。',
    'play.errBlocked': 'ブラウザが音を止めました。プレイヤーの ▶ を押してください。',
    'play.errOther': '再生が始まりませんでした。',
  },
};

let current = 'en';

/** 辞書にあるキーの一覧（テスト用） */
export function keys(lang) {
  return Object.keys(STRINGS[lang]);
}

/** 保存された言語。なければ英語。localStorage が使えない環境(プライベートブラウズ等)でも例外にしない */
export function loadLang(storage = globalThis.localStorage) {
  try {
    const v = storage && storage.getItem(STORAGE_KEY);
    return LANGS.includes(v) ? v : 'en';
  } catch {
    return 'en';
  }
}

export function getLang() {
  return current;
}

/**
 * 文言を作る。params の値が { key, params } なら、それも訳してから差し込む（理由の入れ子など）。
 * 辞書にないキーは、気づけるようにキーそのものを返す。
 */
export function t(key, params = {}, lang = current) {
  const table = STRINGS[lang] ?? STRINGS.en;
  let s = table[key];
  if (s === undefined) return key;
  return s.replace(/\{(\w+)\}/g, (m, name) => {
    const v = params[name];
    if (v === undefined) return m;
    if (v && typeof v === 'object' && 'key' in v) return t(v.key, v.params ?? {}, lang);
    return String(v);
  });
}

// ───────────── DOM への反映（ブラウザだけ） ─────────────

/** bind で書いた要素 → { key, params, attr } */
const bound = new Map();
const listeners = new Set();

/**
 * 要素に文言を書き、言語を切り替えたときに書き直せるよう覚えておく。
 * key が null なら空にする（覚えたものも消す）。
 */
export function bind(el, key, params = {}, attr = null) {
  if (!el) return;
  if (key === null) {
    bound.delete(el);
    if (attr) el.removeAttribute(attr); else el.textContent = '';
    return;
  }
  bound.set(el, { key, params, attr });
  const text = t(key, params);
  if (attr) el.setAttribute(attr, text); else el.textContent = text;
}

/** 言語を切り替えたあとに呼ばれる関数を登録する（ボタンの押下状態など、bind で表せない表示のため） */
export function onChange(fn) {
  listeners.add(fn);
}

/** HTML の data-i18n / data-i18n-aria を持つ要素を bind する */
export function bindStatic(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) bind(el, el.dataset.i18n);
  for (const el of root.querySelectorAll('[data-i18n-aria]')) bind(el, el.dataset.i18nAria, {}, 'aria-label');
}

/** 言語を切り替える。画面の文言をすべて書き直し、選択を保存する */
export function setLang(lang, { save = true } = {}) {
  if (!LANGS.includes(lang)) throw new Error(`Unsupported language: ${lang}`);
  current = lang;
  if (save) {
    try { localStorage.setItem(STORAGE_KEY, lang); } catch { /* 保存できなくても表示は切り替える */ }
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang;
    for (const [el, { key, params, attr }] of bound) {
      if (!el.isConnected) { bound.delete(el); continue; }
      const text = t(key, params);
      if (attr) el.setAttribute(attr, text); else el.textContent = text;
    }
  }
  for (const fn of listeners) fn(lang);
}
