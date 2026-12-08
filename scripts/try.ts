// Runs sample solutions through the full pipeline (instrument → compile → run → trace) without VS Code.
//   npm run try                       all samples
//   npm run try -- samples/07*.cpp    some samples
//   npm run try -- --dump <file>      also write the RunResult JSON to dist/preview-data.js (for dev/preview.html)
import { promises as fs } from 'fs';
import * as path from 'path';
import { runSolution } from '../src/runner';

const root = path.join(__dirname, '..');

function header(src: string, key: string): string | undefined {
  return new RegExp(`^//\\s*${key}:?\\s*(.*)$`, 'm').exec(src)?.[1]?.trim();
}

const sameJson = (a: unknown, b: string) => {
  try {
    return JSON.stringify(a) === JSON.stringify(JSON.parse(b));
  } catch {
    return false;
  }
};

async function main() {
  const args = process.argv.slice(2);
  const dump = args.includes('--dump');
  let files = args.filter((a) => a !== '--dump');
  if (files.length === 0) {
    files = (await fs.readdir(path.join(root, 'samples'))).filter((f) => f.endsWith('.cpp')).sort().map((f) => path.join(root, 'samples', f));
  }

  let failures = 0;
  for (const file of files) {
    const code = await fs.readFile(file, 'utf8');
    const input = header(code, 'input') ?? '';
    const expected = header(code, 'expected');
    const expectError = header(code, 'expect-error');
    const expectTruncated = header(code, 'expect-truncated') !== undefined;
    const expectMismatch = header(code, 'expect-mismatch') !== undefined;

    const t0 = Date.now();
    const r = await runSolution(code, input, { wasmDir: path.join(root, 'dist'), cppDir: path.join(root, 'cpp') });
    const ms = Date.now() - t0;

    const matches = r.hasResult && expected !== undefined && sameJson(r.result, expected);
    let ok: boolean;
    if (expectError) ok = r.error?.kind === expectError;
    else if (expectTruncated) ok = r.truncated && !r.error;
    else if (expectMismatch) ok = !r.error && r.hasResult && !matches;
    else ok = !r.error && matches && r.steps.length > 0;
    if (!ok) failures++;

    const detail = r.error
      ? `${r.error.kind}${r.error.line ? ` @line ${r.error.line}` : ''}: ${r.error.message.split('\n').find((l) => l.includes('error') || l.trim()) ?? ''}`
      : `result=${JSON.stringify(r.result)}${r.truncated ? ' (truncated)' : ''}`;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${path.basename(file).padEnd(34)} steps=${String(r.steps.length).padStart(5)}  ${String(ms).padStart(5)}ms  ${detail}`);

    if (dump) {
      const data = { code, input, expected: expected ?? '', result: r };
      await fs.writeFile(path.join(root, 'dist', 'preview-data.js'), `window.PREVIEW_DATA = ${JSON.stringify(data)};\n`);
    }
  }
  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
