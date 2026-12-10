// AI-1 check: narrations of the Phase 1 samples (BRAINSTORM §9.2: "cite valid steps and lines and match the trace").
//   npm run narrate-check                     prompts only, no API call: scope ranges and prompt sizes
//   npm run narrate-check -- --print          ...and print every prompt
//   npm run narrate-check -- --live           also ask Claude (bills ANTHROPIC_API_KEY) and check every citation:
//                                             each [step N] / [steps N–M] must be a step of the narrated scope, and
//                                             "[step N] line L" must name the line step N is really on
// Other samples: npm run narrate-check -- samples/45-coin-change.cpp
import { promises as fs } from 'fs';
import * as path from 'path';
import { DEFAULT_MODEL, describeError, streamClaude } from '../src/claude';
import { narratePrompt } from '../src/prompts';
import { runSolution } from '../src/runner';
import { loopAt, scopeRange, type ScopeRange } from '../src/slicer';
import type { CaseResult, Scope } from '../src/types';

const root = path.join(__dirname, '..');
const PHASE1 = ['05-reverse-string', '06-move-zeroes', '07-binary-search', '08-two-sum-ii', '09-container-with-most-water'];
const headers = (src: string, key: string) => [...src.matchAll(new RegExp(`^//\\s*${key}:?\\s*(.*)$`, 'gm'))].map((m) => m[1].trim());

/** Problems with the citations in a narration, or [] if they all check out. */
export function checkCitations(text: string, c: CaseResult, range: ScopeRange): string[] {
  const problems: string[] = [];
  let count = 0;
  for (const m of text.matchAll(/\[steps? (\d+)(?:\s*[–-]\s*(\d+))?\](?:\s*line (\d+))?/g)) {
    count++;
    const from = Number(m[1]);
    const to = m[2] ? Number(m[2]) : from;
    if (from < range.from + 1 || to > range.to + 1 || from > to) problems.push(`${m[0]}: outside the scope (steps ${range.from + 1}–${range.to + 1})`);
    else if (m[3] && !c.steps.slice(from - 1, to).some((s) => s.line === Number(m[3]))) problems.push(`${m[0]}: step ${from} is on line ${c.steps[from - 1].line}`);
  }
  if (count === 0) problems.push('no step citations');
  return problems;
}

async function main() {
  const args = process.argv.slice(2);
  const live = args.includes('--live');
  const print = args.includes('--print');
  let files = args.filter((a) => !a.startsWith('--'));
  if (files.length === 0) files = PHASE1.map((f) => path.join(root, 'samples', `${f}.cpp`));
  const model = process.env.VIZ_MODEL ?? DEFAULT_MODEL;
  if (live && !process.env.ANTHROPIC_API_KEY) throw new Error('--live needs ANTHROPIC_API_KEY');

  let failures = 0;
  let total = 0;
  for (const file of files) {
    const code = await fs.readFile(file, 'utf8');
    const r = await runSolution(code, headers(code, 'input').join('\n'), { wasmDir: path.join(root, 'dist'), cppDir: path.join(root, 'cpp') });
    const c = r.cases[0];
    if (!c || r.error) throw new Error(`${file}: the run failed`);
    // a step inside a loop, about 40% of the way through the run
    const inLoop = c.steps.map((s, i) => i).filter((i) => loopAt(r.loops, c.steps[i].line));
    const focus = inLoop.length ? inLoop[Math.floor(inLoop.length * 0.4)] : Math.floor(c.steps.length / 2);
    for (const scope of ['step', 'iteration', 'call'] as Scope[]) {
      const range = scopeRange(c.steps, r.loops, focus, scope);
      if (!range) continue;
      const prompt = narratePrompt(code, c, headers(code, 'expected')[0], range);
      const name = `${path.basename(file, '.cpp')} · ${scope} (steps ${range.from + 1}–${range.to + 1})`;
      if (print) console.log(`\n===== ${name}\n${prompt.user}\n`);
      if (!live) {
        console.log(`${name.padEnd(58)} prompt ≈ ${Math.round((prompt.system.length + prompt.user.length) / 4)} tokens`);
        continue;
      }
      let text = '';
      try {
        const res = await streamClaude({ model, maxTokens: 8000, ...prompt, onText: (t) => (text += t) });
        const problems = checkCitations(text, c, range);
        total += res.cost ?? 0;
        if (problems.length) failures++;
        console.log(`${problems.length ? 'FAIL' : 'PASS'}  ${name.padEnd(58)} $${(res.cost ?? 0).toFixed(4)}${problems.map((p) => `\n      ${p}`).join('')}`);
        if (print || problems.length) console.log(text.replace(/^/gm, '      | '));
      } catch (e) {
        failures++;
        console.log(`FAIL  ${name}: ${describeError(e, model).message}`);
      }
    }
  }
  if (live) console.log(`\n${failures ? `${failures} failed` : 'all citations valid'} · total ≈ $${total.toFixed(4)}`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
