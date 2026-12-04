/**
 * i18n.js のテスト
 *   - 英語と日本語の辞書のキーがそろっている（片方だけの文言がない）
 *   - index.html の data-i18n / data-i18n-aria と、js/ の bind・t・setConvertStatus などで使うキーが辞書にある
 *   - 差し込み（{name}）と入れ子の理由、保存された言語の読み出し（既定は英語）
 *   - 画面に出すエラー文に、内部の関数名やスタックらしいものが入っていない
 * 実行: node tests/i18n.test.mjs
 */
import fs from 'node:fs';
import { t, keys, loadLang, LANGS } from '../js/i18n.js';

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) failed++;
}

const en = keys('en');
const ja = keys('ja');
const onlyEn = en.filter(k => !ja.includes(k));
const onlyJa = ja.filter(k => !en.includes(k));
check('英語と日本語でキーがそろっている', onlyEn.length === 0 && onlyJa.length === 0, `英語だけ ${onlyEn.join(',')} / 日本語だけ ${onlyJa.join(',')}`);
check('文言が空のキーがない', LANGS.every(l => keys(l).every(k => t(k, {}, l).trim() !== '')));
// 差し込みの名前も両方でそろっている
const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',');
const mismatch = en.filter(k => placeholders(t(k, {}, 'en')) !== placeholders(t(k, {}, 'ja')));
check('差し込み {…} の名前が英語と日本語で同じ', mismatch.length === 0, mismatch.join(','));

// ── HTML と JS で使っているキーが辞書にある ──
const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const htmlKeys = [...html.matchAll(/data-i18n(?:-aria)?="([^"]+)"/g)].map(m => m[1]);
const missingHtml = htmlKeys.filter(k => !en.includes(k));
check('index.html の data-i18n のキーがすべて辞書にある', htmlKeys.length >= 20 && missingHtml.length === 0, `${htmlKeys.length} 個 / 無い: ${missingHtml.join(',')}`);
const mainJs = fs.readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
// 'xxx.yyy' の形の文字列のうち、辞書の名前空間で始まるものを集める
const NS = ['app', 'lang', 'h', 'btn', 'aria', 'label', 'score', 'debug', 'status', 'err', 'pitch', 'record', 'mic', 'play'];
const jsKeys = [...new Set([...mainJs.matchAll(/'([a-z]+\.[A-Za-z0-9]+)'/g)].map(m => m[1]).filter(k => NS.includes(k.split('.')[0])))];
const missingJs = jsKeys.filter(k => !en.includes(k));
check('main.js で使っているキーがすべて辞書にある', jsKeys.length >= 40 && missingJs.length === 0, `${jsKeys.length} 個 / 無い: ${missingJs.join(',')}`);
const unused = en.filter(k => !htmlKeys.includes(k) && !jsKeys.includes(k));
check('辞書に、どこからも使われないキーがない', unused.length === 0, unused.join(','));

// ── HTML の初期表示（JS が動く前）は英語の文言と同じ ──
const initial = [...html.matchAll(/data-i18n="([^"]+)"[^>]*>([^<]*)</g)].map(m => [m[1], m[2]]);
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const diff = initial.filter(([k, text]) => decode(text) !== t(k, {}, 'en'));
check('HTML の初期の文言は英語の辞書と同じ', initial.length >= 15 && diff.length === 0, diff.map(d => d.join('=')).join(' | '));
check('HTML の lang は en（既定は英語）', /<html lang="en">/.test(html));

// ── 差し込みと入れ子 ──
check('差し込み: 英語', t('record.done', { sec: '3.2' }, 'en') === 'Recording finished (3.2 s)');
check('差し込み: 日本語', t('record.done', { sec: '3.2' }, 'ja') === '録音完了（3.2秒）');
check('入れ子の理由: 英語', t('err.prefix', { reason: { key: 'err.keptRecording', params: { reason: { key: 'err.noPitch' } } } }, 'en')
  === 'Error: No pitch was detected. The recording may be too quiet, too short, or too noisy. The recording is kept.');
check('入れ子の理由: 日本語', t('err.prefix', { reason: { key: 'err.bpm', params: { min: 40, max: 240 } } }, 'ja')
  === 'エラー: BPM は 40〜240 の整数で入力してください。');
check('描画失敗の文言(日本語)が指定の趣旨', t('err.render', {}, 'ja') === 'このブラウザでは楽譜の表示ができません。.ly と MIDI のダウンロードは使えます。');
check('辞書にないキーは、キーそのものを返す(気づけるように)', t('no.such.key') === 'no.such.key');

// ── 保存された言語 ──
const store = (v) => ({ getItem: () => v });
check('保存がなければ英語', loadLang(store(null)) === 'en');
check('保存された ja を読む', loadLang(store('ja')) === 'ja');
check('不正な値は英語', loadLang(store('fr')) === 'en');
check('localStorage が例外を投げても英語', loadLang({ getItem: () => { throw new Error('SecurityError'); } }) === 'en');
check('localStorage が無くても英語', loadLang(undefined) === 'en');

// ── 画面のエラー文は 1 行で、内部の名前を含まない ──
const errKeys = en.filter(k => k.startsWith('err.') || k.startsWith('play.err') || k.startsWith('mic.') || k.startsWith('record.reason'));
const bad = [];
for (const l of LANGS) for (const k of errKeys) {
  const s = t(k, { reason: 'R', label: 'L', min: 1, max: 2 }, l).replace(/^(Error|エラー): /, '');
  if (s.includes('\n') || /wasm|stack|Error\b|TypeError|function|\.js|\.mjs|undefined/i.test(s)) bad.push(`${l}:${k}`);
}
check('エラー文は 1 行で、WASM・スタック・関数名などを含まない', bad.length === 0, bad.join(','));

if (failed > 0) {
  console.log(`\n${failed} 件失敗`);
  process.exit(1);
}
console.log('\n全テスト合格');
