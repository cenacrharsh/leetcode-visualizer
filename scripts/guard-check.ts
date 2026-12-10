// Checks the spoiler guard on planted replies, fed in random chunk sizes like a real stream.
//   npm run guard-check
import { HIDDEN_MARKER as M, SpoilerGuard } from '../src/spoilerGuard';

const cases: { name: string; reply: string; expected: string }[] = [
  {
    name: 'fenced block between prose',
    reply: 'Your loop stops one early.\n```cpp\nfor (int i = 0; i <= n; i++) {\n    sum += nums[i];\n}\n```\nLook at line 4.',
    expected: `Your loop stops one early.\n${M}\nLook at line 4.`,
  },
  {
    name: 'unfenced corrected line',
    reply: 'Change it to:\n    if (dp[i] > best) best = dp[i];\nThat fixes it.',
    expected: `Change it to:\n${M}\nThat fixes it.`,
  },
  {
    name: 'statements without indentation, with blank lines between',
    reply: 'Try this:\nint best = 0;\n\nbest = max(best, cur);\nreturn best;\n\nThen rerun.',
    expected: `Try this:\n${M}\n\nThen rerun.`,
  },
  {
    name: 'values in prose are kept',
    reply: 'At step 12, `dp[3]` becomes 5.\ndp[3] = 5 at step 12, because dp[1] + nums[3] = 5.\nfor each index i, the loop reads two cells.\n- `i` moves right; `j` stays.',
    expected: 'At step 12, `dp[3]` becomes 5.\ndp[3] = 5 at step 12, because dp[1] + nums[3] = 5.\nfor each index i, the loop reads two cells.\n- `i` moves right; `j` stays.',
  },
  {
    name: 'unterminated fence',
    reply: 'Here is the idea:\n~~~\nwhile (lo < hi) {\n  int mid = (lo + hi) / 2;',
    expected: `Here is the idea:\n${M}\n`,
  },
  {
    name: 'calls and member calls',
    reply: 'You need:\nresult.push_back(path);\nswap(a, b);\nnode->next = prev;\nThat is all.',
    expected: `You need:\n${M}\nThat is all.`,
  },
  {
    name: 'markdown structure is kept',
    reply: '## Why it fails\n1. `lo` never moves.\n**Hint:** compare line 7 with line 9.',
    expected: '## Why it fails\n1. `lo` never moves.\n**Hint:** compare line 7 with line 9.',
  },
];

function run(reply: string, chunk: () => number) {
  const g = new SpoilerGuard();
  let out = '';
  for (let i = 0; i < reply.length; ) {
    const n = chunk();
    out += g.push(reply.slice(i, i + n));
    i += n;
  }
  return out + g.flush();
}

let failed = 0;
let seed = 7;
const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) % 9) + 1; // deterministic chunk sizes 1..9
for (const c of cases) {
  for (const [how, chunk] of [['whole', () => 1e9], ['1 char', () => 1], ['random', random]] as const) {
    const got = run(c.reply, chunk);
    if (got !== c.expected) {
      failed++;
      console.log(`FAIL  ${c.name} (${how})\n  expected: ${JSON.stringify(c.expected)}\n  got:      ${JSON.stringify(got)}`);
    }
  }
  if (!failed) console.log(`PASS  ${c.name}`);
}
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exitCode = failed ? 1 : 0;
