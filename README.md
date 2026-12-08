# LeetCode Visualizer (POC)

A VS Code extension: paste a C++ LeetCode solution and its input, then dry-run it step by step. You see the current line, the call stack, every variable, and arrays/strings drawn as cells with index pointers (`l`, `r`, `mid`, …) that slide as they move. Out-of-bounds indexes, crashes and compile errors are pointed out on your own line numbers.

The design and roadmap are in `BRAINSTORM.md`.

## Requirements

- macOS with the Xcode command line tools (`xcode-select --install`), which provide `clang++`
- Node.js 18+ (only for building from source)

## Run it from source

```bash
npm install
npm run build
```

Then open this folder in VS Code and press **F5**. A second VS Code window opens; there, run **"LeetCode Visualizer: Open"** from the Command Palette (⇧⌘P).

## Install it as a normal extension (for friends)

```bash
npm install && npm run build
npx @vscode/vsce package --no-dependencies --allow-missing-repository
```

That produces `leetcode-visualizer-0.0.1.vsix`. In VS Code: Extensions view → `…` menu → **Install from VSIX…**

## Using it

1. Paste the whole `class Solution { ... };` (`#include <bits/stdc++.h>` and `using namespace std;` are fine either way).
2. Input in LeetCode style: `nums = [2,7,11,15], target = 9`, or one value per line.
3. Optional: the expected output, e.g. `[0,1]`.
4. **▶ Run & Record**, then step with ◀ ▶ (or ← → keys), drag the slider, or press ▷ / Space to play.

Supported so far: `int`/`long long`/`bool`/`double`/`char`/`string` and (nested) `vector` inputs, any return type.
Inside the solution, `vector`, `string`, maps, sets, `pair`, `stack`/`queue`/`priority_queue` are all recorded; arrays and strings get the cell view, other containers are shown as text for now.

**Overrides:** if the pointer arrows guess wrong, add a comment: `// @viz pointers(nums: l, r)`.

**Settings:** `leetcodeViz.stepCap` (default 10000) and `leetcodeViz.timeoutMs` (default 5000).

## Development

| Command | What it does |
|---|---|
| `npm run build` / `npm run watch` | Build `dist/` (extension, webview, CLI) |
| `npm run typecheck` | TypeScript check |
| `npm run try` | Run every `samples/*.cpp` through the full pipeline and check the results |
| `node dist/try.js --dump samples/07-binary-search.cpp` then open `dev/preview.html?autorun&step=5` | Preview the panel in a browser with a recorded run |

Each sample's header comments say what to expect (`// input:`, `// expected:`, `// expect-error: runtime`, …).

### How it works

```
pasted code ──tree-sitter──▶ instrumented code (+ generated main) ──clang++──▶ run ──▶ trace.jsonl ──▶ webview
```

- `src/instrument.ts` inserts `viz::step(line)` before each statement, plus `viz::Watch` for every variable as it's declared and `viz::Frame` in every function and lambda. Insertions never add lines, so line numbers stay the same as yours.
- `cpp/viz.hpp` keeps the live call stack and writes one JSON line per step (flushed, so a crash keeps everything up to the crash).
- `src/runner.ts` compiles with `-std=c++17` and libc++ hardening (out-of-bounds `[]` becomes a clear error), runs with a step cap and a timeout, and reads the trace.
- `webview/index.tsx` is the React + SVG panel.
