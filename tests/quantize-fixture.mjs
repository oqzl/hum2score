/**
 * 量子化(T8)のゴールデンファイル tests/fixtures/quantize-reference.json の生成と検査
 *
 * ゴールデン = 入力ケース(tests/quantize-cases.mjs) + 参照実装 reference/hum2score.py の quantize が返した期待値。
 * 入力と期待値を同じファイルに入れるので、両者がずれることはない。
 * quantize.test.mjs は Node だけで動き、このファイルを読んで quantize.js と照合する。
 *
 * 使い方:
 *   node tests/quantize-fixture.mjs           ゴールデンを作り直す(参照実装を実行する。uv と Python が要る)
 *   node tests/quantize-fixture.mjs --check   参照実装を今実行し直して、コミット済みのゴールデンと一致するか確かめる
 *                                             (reference/hum2score.py や入力ケースを変えたら実行する)
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildInputs } from './quantize-cases.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const GOLDEN_PATH = join(here, 'fixtures', 'quantize-reference.json');
const PY = join(here, 'quantize-reference.py');

/** 入力ケースを参照実装の quantize に渡し、ケースごとの期待値の配列を返す */
export function runReference(inputs) {
  const dir = mkdtempSync(join(tmpdir(), 'quantize-ref-'));
  try {
    const inFile = join(dir, 'in.json');
    const outFile = join(dir, 'out.json');
    writeFileSync(inFile, JSON.stringify(inputs));
    const r = spawnSync('uv', ['run', '--no-project', 'python', PY, inFile, outFile], { encoding: 'utf8' });
    if (r.status !== 0) {
      throw new Error(`参照実装の実行に失敗しました（uv と Python が必要です）:\n${r.stderr || r.stdout || r.error}`);
    }
    const out = JSON.parse(readFileSync(outFile, 'utf8'));
    if (out.length !== inputs.length || out.some((o, i) => o.name !== inputs[i].name)) {
      throw new Error('参照実装の出力が入力ケースと対応していません');
    }
    return out.map(o => o.expected);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** 入力ケースと、参照実装の期待値を合わせたゴールデンを作る */
export function buildGolden() {
  const inputs = buildInputs();
  const expected = runReference(inputs);
  return inputs.map((c, i) => ({ ...c, expected: expected[i] }));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const golden = buildGolden();
  const text = JSON.stringify(golden);
  if (process.argv.includes('--check')) {
    const committed = readFileSync(GOLDEN_PATH, 'utf8').trim();
    if (committed === text) {
      console.log(`ゴールデンは参照実装の今の出力と一致しています（${golden.length} ケース）`);
    } else {
      console.error('ゴールデンが参照実装の今の出力と食い違っています。node tests/quantize-fixture.mjs で作り直してください');
      process.exit(1);
    }
  } else {
    writeFileSync(GOLDEN_PATH, text + '\n');
    console.log(`ゴールデンを書きました: ${GOLDEN_PATH}（${golden.length} ケース）`);
  }
}
