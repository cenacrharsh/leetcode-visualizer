// Compiles the instrumented solution with clang++, runs it, and reads back the trace.
// No VS Code dependency, so scripts/try.ts can run it from the command line.
import { execFile } from 'child_process';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { prepare, UserError } from './instrument';
import type { CaseResult, Json, RunResult, TraceStep } from './types';

export interface RunOptions {
  wasmDir: string; // where web-tree-sitter.wasm and tree-sitter-cpp.wasm live
  cppDir: string; // where viz.hpp and shim/ live
  stepCap?: number;
  timeoutMs?: number;
}

interface ExecOutcome {
  code: number | null;
  signal: NodeJS.Signals | null;
  killed: boolean;
  stdout: string;
  stderr: string;
}

function exec(file: string, args: string[], opts: { timeout: number; env?: NodeJS.ProcessEnv }): Promise<ExecOutcome> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: opts.timeout, env: opts.env, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      const e = err as (NodeJS.ErrnoException & { code?: number | string; signal?: NodeJS.Signals; killed?: boolean }) | null;
      resolve({
        code: e ? (typeof e.code === 'number' ? e.code : 1) : 0,
        signal: e?.signal ?? null,
        killed: !!e?.killed,
        stdout: String(stdout),
        stderr: String(stderr) || (e && typeof e.code === 'string' ? e.message : ''),
      });
    });
  });
}

export async function runSolution(code: string, input: string, opts: RunOptions): Promise<RunResult> {
  const empty: RunResult = { cases: [], hints: { pointers: {}, cursors: {}, windows: {}, kinds: {}, stores: {} } };

  let prepared;
  try {
    prepared = await prepare(code, input, opts.wasmDir);
  } catch (e) {
    if (e instanceof UserError) return { ...empty, error: { kind: e.kind, message: e.message, line: e.line } };
    return { ...empty, error: { kind: 'internal', message: String(e) } };
  }

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'leetcode-viz-'));
  try {
    const src = path.join(dir, 'main.cpp');
    const exe = path.join(dir, 'solution');
    await fs.writeFile(src, prepared.source);

    const compile = await exec(
      'clang++',
      [
        '-std=c++17',
        '-g',
        '-O0',
        '-D_LIBCPP_HARDENING_MODE=_LIBCPP_HARDENING_MODE_DEBUG', // out-of-bounds [] reports a message instead of reading garbage
        ...prepared.defines.map((d) => `-D${d}`),
        '-I',
        path.join(opts.cppDir, 'shim'),
        '-I',
        opts.cppDir,
        src,
        '-o',
        exe,
      ],
      { timeout: 60_000 },
    );
    // The runtime uses Apple's toolchain and memory APIs (G70)
    if (process.platform !== 'darwin') {
      return { ...empty, error: { kind: 'setup', message: 'Only macOS is supported for now: the recorder needs Apple clang and macOS memory APIs.' } };
    }
    // No compiler: macOS without Apple's command line tools has a `clang++` stub that only says "invalid active developer path"
    if (compile.code !== 0 && /ENOENT|invalid active developer path|missing xcrun|xcode-select/.test(compile.stderr)) {
      return {
        ...empty,
        error: { kind: 'setup', message: "No C++ compiler found. Install Apple's command line tools once: run  xcode-select --install  in a terminal, then press Run again." },
      };
    }
    if (compile.code !== 0) {
      const message = compile.stderr.split(dir + path.sep).join('');
      const line = /solution\.cpp:(\d+):\d+: (?:fatal )?error/.exec(message)?.[1];
      return { ...empty, error: { kind: 'compile', message, line: line ? Number(line) : undefined } };
    }

    const cases: CaseResult[] = [];
    for (let k = 0; k < prepared.cases.length; k++) {
      cases.push(await runCase(exe, k, prepared.cases[k].text, path.join(dir, `trace-${k}.jsonl`), opts));
    }
    return { cases, hints: prepared.hints, loops: prepared.loops };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** Runs one test case of the compiled solution and reads its trace. */
async function runCase(exe: string, k: number, input: string, tracePath: string, opts: RunOptions): Promise<CaseResult> {
  const timeoutMs = opts.timeoutMs ?? 5_000;
  const run = await exec(exe, [String(k)], {
    timeout: timeoutMs,
    env: { ...process.env, VIZ_TRACE: tracePath, VIZ_STEP_CAP: String(opts.stepCap ?? 10_000) },
  });

  const steps: TraceStep[] = [];
  let result: Json | undefined;
  let hasResult = false;
  let truncated = false;
  let prevRaw = '';
  const outs: Json[] = []; // design problems: one output per operation
  const raw = await fs.readFile(tracePath, 'utf8').catch(() => '');
  for (const line of raw.split('\n')) {
    if (!line) continue;
    let rec: { line?: number; stack?: TraceStep['stack']; heap?: TraceStep['heap']; ret?: Json; acc?: TraceStep['acc']; result?: Json; truncated?: boolean; out?: Json; outDone?: boolean };
    try {
      rec = JSON.parse(line);
    } catch {
      continue; // a partial last line after a crash
    }
    if (rec.truncated) truncated = true;
    else if ('out' in rec) outs.push(rec.out ?? null);
    else if (rec.outDone) {
      result = outs;
      hasResult = true;
    } else if ('result' in rec) {
      result = rec.result;
      hasResult = true;
    } else if (rec.line !== undefined && rec.stack) {
      // e.g. `if (c) return x;` on one line records the same state twice; keep one
      if (line !== prevRaw) steps.push({ line: rec.line, stack: rec.stack, heap: rec.heap, ...('ret' in rec ? { ret: rec.ret } : {}), ...(rec.acc ? { acc: rec.acc } : {}) });
      prevRaw = line;
    }
  }

  const out: CaseResult = { input, steps, result, hasResult, truncated, stdout: run.stdout };
  const lastLine = steps.at(-1)?.line;
  if (run.killed) {
    out.error = { kind: 'timeout', message: `Stopped after ${timeoutMs / 1000}s (infinite loop?).`, line: lastLine };
  } else if (run.code !== 0 || run.signal) {
    const stderr = run.stderr.trim().replace(/^.*libc\+\+ Hardening assertion (.*) failed: (.*)$/m, '$2 (libc++ check `$1` failed)');
    const why = stderr || (run.signal ? `Killed by ${run.signal}` : `Exited with code ${run.code}`);
    out.error = { kind: 'runtime', message: `Crashed after step ${steps.length}: ${why}`, line: lastLine };
  }
  return out;
}
