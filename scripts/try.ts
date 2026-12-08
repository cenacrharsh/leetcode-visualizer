// Runs sample solutions through the full pipeline (instrument → compile → run → trace) without VS Code.
//   npm run try                       all samples
//   npm run try -- samples/07*.cpp    some samples
//   npm run try -- --dump <file>      also write the RunResult JSON to dist/preview-data.js (for dev/preview.html)
//
// Sample header comments:
//   // input: ...              one line per test case (repeat the line for more cases)
//   // expected: ...           one line per test case, in the same order
//   // expect-error: <kind>    compile / runtime / ... instead of a result
//   // expect-truncated        the step cap stops the run
//   // expect-mismatch         runs fine but gives a wrong answer
import { promises as fs } from 'fs';
import * as path from 'path';
import { runSolution } from '../src/runner';
import type { CaseResult } from '../src/types';

const root = path.join(__dirname, '..');

const headers = (src: string, key: string) => [...src.matchAll(new RegExp(`^//\\s*${key}:?\\s*(.*)$`, 'gm'))].map((m) => m[1].trim());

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
    const input = headers(code, 'input').join('\n');
    const expected = headers(code, 'expected');
    const expectError = headers(code, 'expect-error')[0];
    const expectTruncated = headers(code, 'expect-truncated').length > 0;
    const expectMismatch = headers(code, 'expect-mismatch').length > 0;

    const t0 = Date.now();
    const r = await runSolution(code, input, { wasmDir: path.join(root, 'dist'), cppDir: path.join(root, 'cpp') });
    const ms = Date.now() - t0;

    const caseOk = (c: CaseResult, i: number) => {
      const matches = c.hasResult && expected[i] !== undefined && sameJson(c.result, expected[i]);
      if (expectError) return c.error?.kind === expectError;
      if (expectTruncated) return c.truncated && !c.error;
      if (expectMismatch) return !c.error && c.hasResult && !matches;
      return !c.error && matches && c.steps.length > 0;
    };
    const ok = r.error ? r.error.kind === expectError : r.cases.length > 0 && r.cases.every(caseOk);
    if (!ok) failures++;

    const describe = (c: CaseResult) =>
      c.error
        ? `${c.error.kind}${c.error.line ? ` @line ${c.error.line}` : ''}: ${c.error.message.split('\n')[0]}`
        : `${JSON.stringify(c.result)}${c.truncated ? ' (truncated)' : ''}`;
    const detail = r.error
      ? `${r.error.kind}${r.error.line ? ` @line ${r.error.line}` : ''}: ${r.error.message.split('\n').find((l) => l.includes('error') || l.trim()) ?? ''}`
      : r.cases.map((c, i) => `#${i + 1} steps=${c.steps.length} ${caseOk(c, i) ? '' : '✗ '}${describe(c)}`).join(' | ');
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${path.basename(file).padEnd(34)} ${String(ms).padStart(5)}ms  ${detail}`);

    if (dump) {
      const data = { code, input, expected: expected.join('\n'), result: r };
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
