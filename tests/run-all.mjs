/**
 * 全テストを 1 コマンドで回す: npm test（= node tests/run-all.mjs）
 *
 * 1. 単体テスト: tests/*.test.mjs を名前順に 1 本ずつ実行する（実際の LilyPond WASM で照合する
 *    lilypond-engine.test.mjs も含む。初回は約 30 秒）
 * 2. 量子化のゴールデン照合: tests/quantize-fixture.mjs --check
 *    参照実装 reference/hum2score.py を実行するので uv（と Python）が要る。uv が無ければ SKIP と表示する
 *    （合格には数えない）。npm test -- --no-reference で、明示的に飛ばせる
 *
 * どれか 1 本でも失敗（終了コード 0 以外）したら、最後に一覧を出して終了コード 1 で終わる。
 * ブラウザでの通しテスト（puppeteer）はここに含めない（README「テスト」を参照）。
 */
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const skipReference = process.argv.includes('--no-reference');

const jobs = readdirSync(here)
  .filter((f) => f.endsWith('.test.mjs'))
  .sort()
  .map((f) => ({ name: f, args: [join('tests', f)] }));

const hasUv = spawnSync('uv', ['--version'], { stdio: 'ignore' }).status === 0;
const results = [];

for (const job of jobs) {
  results.push(run(job));
}
if (skipReference) {
  results.push({ name: 'quantize-fixture --check', status: 'SKIP', note: '--no-reference が指定された' });
} else if (!hasUv) {
  results.push({ name: 'quantize-fixture --check', status: 'SKIP', note: 'uv が見つからない（参照実装を実行できない）' });
} else {
  results.push(run({ name: 'quantize-fixture --check', args: [join('tests', 'quantize-fixture.mjs'), '--check'] }));
}

function run({ name, args }) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ['--no-warnings', ...args], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const ms = Date.now() - t0;
  const out = (r.stdout ?? '') + (r.stderr ?? '');
  const pass = (out.match(/^PASS/gm) ?? []).length;
  const fail = (out.match(/^FAIL/gm) ?? []).length;
  const ok = r.status === 0;
  console.log(`${ok ? 'OK  ' : 'NG  '} ${name.padEnd(28)} ${String(pass).padStart(4)} PASS ${String(fail).padStart(3)} FAIL  ${(ms / 1000).toFixed(1)}s`);
  if (!ok) {
    // 失敗したテストの FAIL 行と、最後の数行(例外など)を見せる
    const lines = out.split('\n');
    for (const l of lines.filter((x) => x.startsWith('FAIL'))) console.log('       ' + l);
    for (const l of lines.filter(Boolean).slice(-5)) console.log('       | ' + l);
  }
  return { name, status: ok ? 'OK' : 'NG', pass, fail };
}

const ng = results.filter((r) => r.status === 'NG');
const skipped = results.filter((r) => r.status === 'SKIP');
for (const s of skipped) console.log(`SKIP ${s.name}（${s.note}）`);
const totalPass = results.reduce((a, r) => a + (r.pass ?? 0), 0);
console.log(`\n${results.length - skipped.length} 本実行 / 合格 ${results.length - skipped.length - ng.length} 本 / 失敗 ${ng.length} 本 / SKIP ${skipped.length} 本（PASS 合計 ${totalPass} 項目）`);
if (ng.length > 0) {
  console.log('失敗: ' + ng.map((r) => r.name).join(', '));
  process.exit(1);
}
console.log(skipped.length ? '実行したテストは全部合格（SKIP あり）' : '全テスト合格');
