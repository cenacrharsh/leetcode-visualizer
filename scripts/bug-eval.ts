// AI-2 eval: "Find my bug" on deliberately buggy solutions with known bug lines (eval/bugs/manifest.json).
//   npm run bug-eval                  no API call: each bug's failure, the path (one request or bisecting), prompt sizes
//   npm run bug-eval -- --live        ask Claude (bills ANTHROPIC_API_KEY) and score: a hit when the reported line is
//                                     one of the bug's lines. Target: 70% (BRAINSTORM decision #27). Also checks that
//                                     no code got into the why / hint (the spoiler guard's count).
//   npm run bug-eval -- --live 03     only bugs whose file name contains "03"
// VIZ_MODEL=claude-sonnet-5-5 picks another model.
import { promises as fs } from 'fs';
import * as path from 'path';
import { DIRECT_MAX, findBug } from '../src/bugFinder';
import { DEFAULT_MODEL, describeError } from '../src/claude';
import { bugFindPrompt, bugLocatePrompt, failureOf } from '../src/prompts';
import { runSolution } from '../src/runner';

const root = path.join(__dirname, '..');
const dir = path.join(root, 'eval', 'bugs');
const TARGET = 0.7;
const headers = (src: string, key: string) => [...src.matchAll(new RegExp(`^//\\s*${key}:?\\s*(.*)$`, 'gm'))].map((m) => m[1].trim());
const tokens = (p: { system: string; user: string }) => Math.round((p.system.length + p.user.length) / 4);

async function main() {
  const args = process.argv.slice(2);
  const live = args.includes('--live');
  const only = args.filter((a) => !a.startsWith('--'));
  const model = process.env.VIZ_MODEL ?? DEFAULT_MODEL;
  if (live && !process.env.ANTHROPIC_API_KEY) throw new Error('--live needs ANTHROPIC_API_KEY');
  const manifest: { file: string; bugLines: number[]; bug: string }[] = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'));

  let hits = 0;
  let scored = 0;
  let cost = 0;
  for (const m of manifest.filter((x) => only.length === 0 || only.some((o) => x.file.includes(o)))) {
    const code = await fs.readFile(path.join(dir, m.file), 'utf8');
    const expected = headers(code, 'expected');
    const r = await runSolution(code, headers(code, 'input').join('\n'), { wasmDir: path.join(root, 'dist'), cppDir: path.join(root, 'cpp') });
    const k = r.cases.findIndex((c, i) => failureOf(c, expected[i]));
    const c = r.cases[k];
    const name = m.file.replace(/\.cpp$/, '').padEnd(30);
    if (!c) {
      console.log(`SKIP  ${name} doesn't fail (${r.error ? r.error.kind : 'passes'})`);
      continue;
    }
    const failure = failureOf(c, expected[k])!;
    const bisect = c.steps.length > DIRECT_MAX;
    if (!live) {
      const size = bisect ? `locate ≈ ${tokens(bugLocatePrompt(code, c, expected[k], failure))} tokens, then a zoomed range` : `≈ ${tokens(bugFindPrompt(code, c, expected[k], failure, 0, c.steps.length - 1))} tokens`;
      console.log(`${name} ${String(c.steps.length).padStart(5)} steps · ${bisect ? 'bisect' : 'direct'} · ${size} · bug line ${m.bugLines.join('/')} · ${failure.slice(0, 70)}`);
      continue;
    }
    try {
      const res = await findBug({ model, maxTokens: 8000, code, c, expected: expected[k], onProgress: () => undefined });
      const spent = res.calls.reduce((t, x) => t + (x.cost ?? 0), 0);
      cost += spent;
      scored++;
      const rep = res.report;
      const hit = !!rep && m.bugLines.includes(rep.line);
      if (hit) hits++;
      const hidden = res.calls.reduce((t, x) => t + x.hidden, 0);
      console.log(
        `${hit ? 'HIT ' : 'MISS'}  ${name} line ${rep?.line ?? '-'} (bug ${m.bugLines.join('/')}) · step ${rep?.step ?? '-'}${res.stepMoved ? ' (moved)' : ''} · ${bisect ? `bisect → ${res.range?.join('–')}` : 'direct'} · $${spent.toFixed(4)}${hidden ? ` · ${hidden} code block(s) hidden` : ''}`,
      );
      if (rep) console.log(`      variable: ${rep.variable}\n      why:  ${rep.why}\n      hint: ${rep.hint}`);
      else console.log(`      ${res.problem}`);
    } catch (e) {
      scored++;
      console.log(`MISS  ${name} ${describeError(e, model).message}`);
    }
  }
  if (live && scored) {
    const rate = hits / scored;
    console.log(`\n${hits}/${scored} located (${Math.round(rate * 100)}%, target ${TARGET * 100}%) · ${model} · total ≈ $${cost.toFixed(4)}`);
    process.exit(rate >= TARGET ? 0 : 1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
