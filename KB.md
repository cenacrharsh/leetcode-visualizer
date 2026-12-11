# Knowledge base: C++ Dry Run Visualizer

The technical reference for this project: how every part is built, the data formats between the parts, the conventions, and the state of the work. **A new session should read this first**, then `BRAINSTORM.md` §18 (the known-gaps backlog) and the latest status sections (§19–§28) for detail.

- `README.md`: the user guide (also the VS Code Marketplace page).
- `DEVELOPMENT.md`: build, test, screenshots, publishing steps.
- `BRAINSTORM.md`: the original plan, decision log (§10, decisions #1–#28), roadmap (§9), per-phase status (§12–§28), **known gaps (§18, G1–G72, resolved R1–R26)**.
- `CHANGELOG.md`: user-facing release notes.

---

## 0. Snapshot (2026-12-11)

| | |
|---|---|
| Product | **C++ Dry Run Visualizer**: a VS Code extension. Paste a C++ LeetCode-style solution and test cases; it compiles and runs them, records every step, and replays them as animated data-structure drawings. Optional Claude tutor (bring your own key) that never writes code. |
| Extension ID | `kumarharsh2210.cpp-dry-run-visualizer` (publisher `kumarharsh2210`; `kumar-harsh` was taken), version **0.1.0**, MIT |
| Repository | https://github.com/cenacrharsh/leetcode-visualizer (branch `main`, pushed at `5e1f71d`) |
| Local path | `~/Downloads/Harsh Backup/personal-projects/leetcode-visualizer` |
| Platform | **macOS only** (Apple clang, macOS malloc / pthread APIs) |
| Done | Visualization phases 0–11; AI-0 (plumbing), AI-1 (narrator, error explainer), AI-2 (Find my bug); dry-run table; `.vsix` packaging; Marketplace prep; README with screenshots |
| Pending (Harsh) | Upload `cpp-dry-run-visualizer-0.1.0.vsix` at marketplace.visualstudio.com/manage (New extension → Visual Studio Code). Test the AI features with a real key (never done: all AI code is untested against the live API). |
| Next (roadmap) | **AI-3**: edge-case input generator + hidden AI reference for expected outputs (one-time consent prompt, decision #26). Then side tracks: breakpoints / conditional / run-until-change / watch history, sanitizer crash forensics, LeetCode URL fetch, the §18 backlog. |

### Commit history (main)

| Commit | What |
|---|---|
| `37b69af` | POC (Phase 0/1: pipeline, arrays) |
| `f03caf3` | Phase 2: maps/sets, multiple test cases |
| `5c72bca` | Phase 3: sliding windows, 2D grids |
| `d777495` | Phase 4: stack / queue / deque, design problems |
| `08c374a` | Phase 5: linked lists, heap model |
| `fdab0b4` | Phase 6: binary trees, call stack panel + backlog |
| `5f18d16` | Phase 7: recursion trees, return values, backtracking paths |
| `14e7521` | Phase 8: DP read tracking, dependency arrows |
| `b7e21f6` | Phase 9: heaps / priority queues |
| `8de0325` | Phase 10: graphs |
| `c600206` | Phase 11: custom structs, tries, union-find, segment / Fenwick trees, random/child lists |
| `8b1b9b1` | AI-0: Claude plumbing |
| `063d822` | AI-1: narrator, error explainer, step links; dry-run table |
| `88abd5f` | AI-2: Find my bug, bisecting, eval set |
| `5affb93` | Distribution: `npm run package`, setup error, install guide |
| `5e1f71d` | Marketplace prep: rename, MIT, icon, README + screenshots, DEVELOPMENT.md, cleanup |

---

## 1. Working agreements (how Harsh works with Claude on this repo)

These come from Harsh's instructions over the project; follow them in new sessions.

- **Never commit, branch, push, merge, rebase or reset without asking**, every time (his global `~/.claude/CLAUDE.md`). Prior approval doesn't carry over. Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Phase rhythm:** Harsh says "commit and move to phase N and update the eg." He tests each phase before saying "commit". At the end of every phase (BRAINSTORM §18 "Phase checklist"):
  1. all samples pass (`npm run try`), 2. panel checked in headless Chrome (including a dark-blue theme with Courier New, his theme), 3. **the panel's starter example** (`DEFAULT_CODE/INPUT/EXPECTED` in `webview/index.tsx`) replaced with one showing the new phase (AI-only phases keep it; it's Implement Trie now), 4. README updated + a status section in BRAINSTORM, 5. **new gaps added to BRAINSTORM §18**, fixed ones moved to Resolved, 6. commit only after his test.
- **Manual-test examples go in chat**, never as files in the repo (samples/ is the automated suite, which is fine).
- **Keep all gaps in BRAINSTORM §18** so context survives sessions.
- Surgical changes, no speculative features, match the existing style (his global CLAUDE.md).
- He prefers concise answers with the exact steps; he asks "what's left?" often: answer from §0 above and BRAINSTORM §18.
- The AI features bill **his own** Anthropic key: don't run live API checks without asking.

---

## 2. Repository layout

| Path | Role |
|---|---|
| `src/extension.ts` | VS Code entry: commands, the webview panel (CSP with nonce), message routing |
| `src/instrument.ts` | Parse (tree-sitter), instrument the user's code, generate the harness `main()`, infer drawing hints, loop info |
| `src/runner.ts` | Compile with clang++, run each test case in its own process, parse the trace, map errors |
| `src/types.ts` | Shared types: trace, results, hints, AI requests, webview ↔ extension messages |
| `cpp/viz.hpp` | The C++ runtime the instrumented code calls: serialization, call stack, steps, heap model, result printing |
| `cpp/shim/bits/stdc++.h` | `<bits/stdc++.h>` stand-in (Apple clang has none) |
| `webview/index.tsx` | React app: editor / code view, canvas, controls, test cases, output, starter example |
| `webview/renderers.tsx` | All value renderers (arrays, grids, maps, sets, stacks, lanes, heaps, lists, trees, recursion tree, forest, segment tree, structs) |
| `webview/graph.tsx` | Graph detection, force layout, BFS/DFS/Dijkstra state, GraphView |
| `webview/structures.tsx` | Struct-node view (tries, custom node types) |
| `webview/table.tsx` | Dry-run table |
| `webview/ai.tsx` | AI panel: `useAi` hook, narrate / bug buttons, reply rendering with step links, bug card |
| `webview/style.css` | All styles; theme-variable based |
| `src/ai.ts` | VS Code side of the AI: SecretStorage key, last run, request routing |
| `src/claude.ts` | One Claude request (streamed text or JSON schema) via `@anthropic-ai/sdk`, prices, error words |
| `src/prompts.ts` | System prompts and prompt builders for every AI action |
| `src/slicer.ts` | Trace slicer: scopes, value formatting, diffs, step logs, checkpoints, prompt contexts (pure TS, used by extension AND webview) |
| `src/spoilerGuard.ts` | Streaming filter that removes code from Claude's replies (pure TS) |
| `src/bugFinder.ts` | Find my bug: bisecting, structured answer, validation |
| `scripts/try.ts` | Runs samples through the whole pipeline; `--dump` writes `dist/preview-data.js` |
| `scripts/guard-check.ts` | Spoiler-guard test with planted code, varied chunking |
| `scripts/narrate-check.ts` | Narration prompts for Phase 1 samples; `--live` checks citations |
| `scripts/bug-eval.ts` | Find-my-bug eval over `eval/bugs/`; `--live` scores accuracy |
| `samples/*.cpp` | 71 sample solutions with expected results (the regression suite) |
| `eval/bugs/*.cpp` + `manifest.json` | 12 deliberately buggy solutions; bug lines kept in the manifest, out of the code Claude sees |
| `dev/preview.html` | Browser preview of the panel with a recorded run, plus canned AI replies |
| `images/icon.png`, `images/screenshots/*.png` | Marketplace icon (256×256), README screenshots |
| `esbuild.mjs` | Builds `dist/extension.js`, `dist/webview.js(.css)`, the script CLIs; copies the tree-sitter wasm files |
| `.vscodeignore` | Allowlist of what ships in the `.vsix` |
| `.vscode/launch.json`, `tasks.json` | F5 runs `npm: build` then an Extension Development Host |

Setting / command IDs are still `leetcodeViz.*` (internal; the display name changed only).

---

## 3. The pipeline

```
pasted code ──tree-sitter──▶ instrumented code + generated main() ──clang++──▶ executable
                                                                                  │ one process per test case
                                                         trace-k.jsonl ◀──────────┘ (VIZ_TRACE, VIZ_STEP_CAP)
                                                               │
                                   runner parses ─▶ RunResult ─▶ webview (React + SVG) replays it
```

1. **Webview** posts `{type:'run', code, input}`.
2. **`prepare()`** (instrument.ts): parse; find `class Solution` (or a design class); parse test cases; generate `main()`; instrument every function; add read tracking and struct field printers; compute hints and loops. Source = `#include "viz.hpp"`, `#line 1 "solution.cpp"`, the rewritten code, `#line 1 "harness.cpp"`, the harness.
3. **`runSolution()`** (runner.ts): temp dir; `clang++ -std=c++17 -g -O0 -D_LIBCPP_HARDENING_MODE=_LIBCPP_HARDENING_MODE_DEBUG -D<defines> -I cpp/shim -I cpp main.cpp`; then `solution <k>` per case with `VIZ_TRACE=<file>` and `VIZ_STEP_CAP`; time limit `leetcodeViz.timeoutMs`.
4. **Trace parse**: JSON lines → `CaseResult`. Identical consecutive step lines are deduped.
5. **Extension** remembers the run (`rememberRun`) for the AI, posts `{type:'runResult', result}`.
6. **Webview** draws step `idx` of case `caseIdx`.

---

## 4. Instrumenter (`src/instrument.ts`)

### Parsing and rewriting
- `web-tree-sitter` 0.27 + `tree-sitter-cpp` 0.23 (wasm). The ESM build needs `import.meta.url`, so esbuild aliases `web-tree-sitter` to its CJS build (`web-tree-sitter.cjs`). `getParser(wasmDir)` caches the parser.
- `Rewriter`: insertions/replacements applied in one pass, sorted by `(start, seq)`. **Every insertion stays on the line it belongs to** (no new lines), and `#line 1 "solution.cpp"` makes clang errors and `__LINE__` match the user's lines.

### Statements (`Instrumenter.statement`)
Each statement gets `viz::step(L); ` before it, where L is its 1-based line. Special cases:
- `for (init; cond; upd) body` → `{ init; <watches> for (; viz::step(L), cond; upd) body }` (the initializer is moved out so its variables can be watched).
- range-for: step before the loop, and inside the body `<watch loop var> viz::step(L);` each iteration.
- `while`: `viz::step(L), ` inserted into the condition; `do-while`: into the condition (steps recorded on the condition line).
- single-statement bodies get braces.
- `if`, `switch` (case bodies walked), declarations (step before, watches after), `return`.
- `return expr;` → `return viz::ret(L, (expr));` records the value (not for braced `return {a, b};`).
- Lambdas get their own frame (named after the variable they're assigned to). **Comparators are not traced**: a lambda with 2 parameters whose body is a single `return` (`isComparator`), and every `operator()`. A sort would otherwise make a step per comparison.

### Watches
- Every declared variable: `viz::Watch viz_wN("name", "type", name);` (RAII: added to the current frame, removed at scope end). Names from `declaredNames()` (structured bindings too).
- **Most vexing parse:** inside a function, `vector<vector<int>> adj(n);` parses as a function declaration; `isConstruction()` treats a `function_declarator` whose "parameters" are bare names as a construction and watches it (R20).
- Function frames: `viz::Frame viz_frame("fn");` + parameter watches. Class methods also watch the members: `this->x` with type `"<type> · member"` (static methods: static members only).

### Read tracking (`instrumentAccesses`)
- `arr[i]` → `arr[viz::ix("arr", i)]`; `grid[i][j]` → `grid[viz::ixr(i)][viz::jx("grid", j)]` (C++17 evaluates `a` before `b` in `a[b]`, so the row is known when the column arrives); `m.count(k)` / `find` / `at` → argument wrapped in `viz::ix("m", k)`.
- Only identifier-based subscripts; skipped inside a `for` initializer (`trackable()`), and for braced keys. **Writes are logged too** (the LHS subscript is an access).

### Struct field printers (`addFieldPrinters`)
C++17 has no reflection. For every named struct/class except `Solution`, insert before the closing brace (same line): `public: void viz_fields(viz::Fields& viz_s) const { viz_s.type("Name"); viz_s("a", a); ... }`. Static members and bit-fields are skipped; structs with no fields (comparators) get nothing.

### Choosing what to call
- `findSolutionMethod`: a **public method that no other method calls** (so a public helper like `find` written first isn't picked), else the first public, else the first (R23).
- Design problems (no `Solution`): the input's first operation names the class. Public overloads win over private ones of the same name (R24).

### Input parsing
- `parseCases`: one test case per line as `name = value, ...` (a new case starts when a parameter is assigned again, so one-param-per-line also works), or LeetCode's one-value-per-line (every `params.length` lines = a case). A leading `Input:` is stripped. Design problems: two lines per case (operations, arguments).
- `toCpp(value, type)`: ints (`INT_TYPES`, `LL` suffix past 32 bits), `double`, `bool`, `char` (1-char string), `string`, nested `vector<…>`, `ListNode*` → `viz_list(...)`, `TreeNode*` → `viz_tree(...)` (level order, null → `LLONG_MIN`).
- Optional `pos = k` for list parameters (cycle problems).

### Harness (`harness`, `designHarness`)
- `main(argc, argv)`: `viz::begin(); switch (atoi(argv[1])) { case k: ... }` with one case per test case.
- Builders emitted only when needed: `viz_list(vals, pos)`, `viz_tree(levelOrder)`, `viz_find(root, val)` (LCA's `p = 5` = the node with value 5), `viz_graph(adjList)` (1-indexed values), `viz_random_list([[val, randIdx]...])`, `viz_multilevel(levels with nulls)`.
- **`Node*` parameters**: which LeetCode `Node` is meant comes from the code (`nodeKindOf`): `->random` → random list, `->child` → multilevel list, else Clone Graph's graph. The `adjList =` input label is renamed to the graph parameter's name.
- Results: `viz::result(ret)`. `void` methods: the first argument is printed (in-place problems). LCA-style (node parameters found in the tree, `TreeNode*` returned): the returned node's value. Design problems: `viz::outVoid()` / `viz::out(v)` per operation, then `viz::outDone()` → result `[null, ..., value, ...]`.
- Defines: `VIZ_USER_LISTNODE` / `VIZ_USER_TREENODE` when the code defines them; `VIZ_DEFINE_GRAPH_NODE` / `VIZ_DEFINE_RANDOM_NODE` / `VIZ_DEFINE_MULTILEVEL_NODE` when the code uses `Node` without defining it.

### Hints (`inferHints`) → `VizHints`
- `pointers[arr]`: identifiers used inside `arr[...]`; `name ± k` index expressions become pointers like `j-1` (drawn at `j - 1`); variables compared with `arr.size()` or assigned `arr.size() - …` (assignments need a `-`, so `int n = arr.size()` isn't a pointer).
- `cursors[grid]`: `(row, col)` identifier pairs used as `grid[r][c]`.
- `stores[container]`: arrays a stack/queue holds indexes into (`temps[st.top()]`, or `int j = st.top(); temps[j]`).
- `kinds[name]`: `stack` (vector/string with `pop_back`, never subscripted), `path` (same, inside a recursive function), `forest` / `segtree` / `fenwick` (see below), overrides.
- `treeArrays()`: **forest** when `p[x] == x` / `x != p[x]` appears inside a find-like function (name matches `/find|root|leader|anc|get|par/i`) or the array has a parent-like name; **segtree** when an array is subscripted both as `2*i` / `i*2` / `i<<1` and `2*i+1` / `2*i+2` / `i<<1|1`; **fenwick** when a variable moves by its lowest bit (`i += i & -i`) and subscripts an array.
- `// @viz` overrides: `pointers(arr: a, b)`, `window(arr: a, b)`, `stack|queue|path|array|forest|segtree|fenwick(x)`.
- `windows`: from `@viz window` only (pairs like `l/r` are found in the webview).

### Loops
`RunResult.loops: LoopInfo[]` = `{header, start, end}` for every `for` / range-for / `while` / `do`. `header` is the line steps are recorded on (the first line; for `do-while` the condition line). Used by "narrate this iteration" and the dry-run table.

---

## 5. Runtime (`cpp/viz.hpp`)

### Serialization: `ser(FILE*, const T&)`, dispatch order
null → bool → `char` (1-char string) → integers → floats (`NaN`/`inf` as strings) → `std::string` → C arrays → `char*` → **node pointers** (`{"$ptr":"0x…"}` + queued for the heap) → node objects → **struct pointers** (same, printed as `$struct`) → other pointers (address string) → `vector<bool>` → `pair` (`[a, b]`) → map/set (`{"$map": [[k, v], ...]}` / `{"$set": [...]}`, `"unordered": true` for hash containers) → adaptors (`{"$stack"|"$queue"|"$heap": [...]}`; stack bottom→top, queue front→back, heap in array order, read via `AdaptorPeek`) → deque (`{"$deque": [...]}`) → iterables (arrays) → **structs with `viz_fields`** (`{"$struct": "Name", "f": {...}}`) → `"‹unprintable›"`.

Limits: `kMaxItems = 200` per container (then `"…"`), `kVarBudget = 1500` elements per variable per step, `kMaxNodes = 300` heap nodes per step.

### Heap model
- Node kinds by structure (traits): list node = `val` + `next`; tree node = `val` + `left` + `right`; graph node = `val` + `neighbors`; plus optional `prev`, `random`, `child` (`VIZ_HAS_MEMBER`). User structs with `viz_fields` are "struct nodes".
- Printing a pointer queues `{addr, printer}` in `heapRefs()`; after the stack, `stepWith` prints the reachable nodes once each under `"heap": {"0x…": {...}}` (BFS by queue order, deduped).
- `readable(p)`: inside this thread's stack, or `malloc_zone_from_ptr(p) != nullptr` (macOS) — an uninitialized pointer is written `{"$ptr": "...", "bad": true}` instead of being followed.
- `operator delete` / `delete[]` are **no-ops**: freed nodes stay readable, so a dangling pointer is drawn instead of crashing the visualizer.
- LeetCode's `ListNode` / `TreeNode` are defined unless the code has its own; `Node` variants under the `VIZ_DEFINE_*` defines; `using namespace std;` at the end.

### Call stack and steps
- `viz::Frame` (RAII): pushes `{fn, id = ++callCount, vars}`; ids are unique per call (the recursion tree needs them).
- `viz::Watch`: registers `{name, type, &value, printer}` on the current frame; popped at scope end.
- `viz::step(L)` → `stepWith(L, nullptr)`: if `++stepCount > stepCap` write `{"truncated": true}` and `_Exit(0)`. Else one line: `{"line": L, ["ret": v,] ["acc": [[name, key], ...],] "stack": [{"fn", "id", "vars": [{"n", "t", "v"}]}], ["heap": {...}]}`, flushed (a crash keeps everything up to it).
- `viz::ret(L, value)`: a step with `"ret"`, then returns the value unchanged.
- `viz::ix/ixr/jx`: log accesses (max 64 per step; keys serialized with `open_memstream`), returned unchanged.
- Results: `{"result": ...}` / `{"out": ...}` / `{"outDone": true}`. `serResult` prints LeetCode's formats: list `[1,2,3]`, tree level order without trailing nulls, graph adjacency list sorted by `val`, random list `[[val, randomIndex|null], ...]`.

---

## 6. Runner (`src/runner.ts`)

- Errors (`RunError.kind`): `parse` / `input` (UserError from prepare, maybe with a line), `compile` (clang stderr with the temp dir stripped; line from `solution.cpp:N:M: error`), `setup` (**not macOS**, or **no compiler**: ENOENT / "invalid active developer path" → "run `xcode-select --install`"), `runtime` ("Crashed after step N: …"; libc++ hardening messages rewritten to "vector[] index out of bounds (libc++ check `…` failed)"), `timeout` (killed after `timeoutMs`), `internal`.
- A case is `truncated` when the step cap hit. `stdout` is kept. Parsing tolerates a partial last line.

---

## 7. Data contracts (`src/types.ts`)

- `TraceStep { line, stack: TraceFrame[] (outermost first), heap?, ret?, acc? }`. **Step N shows the state before its line runs** (the panel highlights the line about to run). `acc` = cells/keys accessed since the previous step (reads and writes), `[name, index | [row, col] | key]`.
- `TraceFrame { fn, id?, vars: TraceVar[] }`, `TraceVar { n, t, v }` (latest declaration wins for a name: inner scopes shadow).
- `HeapNode { val?, next?, left?, right?, prev?, random?, child?, $struct?, f? }`.
- `CaseResult { input, steps, result?, hasResult, truncated, stdout, error? }`; `RunResult { cases, error?, hints, loops? }`.
- `VizHints { pointers, cursors, windows, kinds, stores }`.
- AI: `Scope = 'step' | 'iteration' | 'call'`; `AiRequest` = `ask {question, code, input?, caseIdx?, step?, expected?}` | `narrate {scope, caseIdx, step, expected?}` | `explain {caseIdx, expected?}` | `bug {caseIdx, expected?}` (steps are 0-based indexes); `BugReport { step (1-based) | null, line, variable, why, hint }`.
- Messages webview → extension: `run`, `aiRequest {id, req}`, `aiCancel`, `aiSetKey`, `aiStatus`. Extension → webview: `running`, `runResult`, `aiStatus {hasKey, model}` (never the key), `aiDelta {text}`, `aiProgress {text}`, `aiBug {report}`, `aiDone {model, inputTokens?, outputTokens?, cost?, stop?, hidden}`, `aiError {message, needsKey?}`.

---

## 8. Extension host (`src/extension.ts`)

- Commands (category "C++ Dry Run Visualizer"): `leetcodeViz.open`, `leetcodeViz.setApiKey`, `leetcodeViz.clearApiKey`. Activation on command (`activationEvents: []`).
- One panel (`retainContextWhenHidden`, `localResourceRoots: dist`), CSP `default-src 'none'; style-src <cspSource> 'unsafe-inline'; script-src 'nonce-…'`.
- Settings: `leetcodeViz.stepCap` (10000), `leetcodeViz.timeoutMs` (5000), `leetcodeViz.ai.model` (enum: `claude-opus-5-5` default, `claude-sonnet-5-5`, `claude-haiku-5-5`, `claude-fable-5-2`), `leetcodeViz.ai.maxTokens` (8000). AI status is re-posted when `leetcodeViz.ai` settings change.

---

## 9. Webview

### App (`webview/index.tsx`)
- State persisted via `vscode.getState/setState`: `code`, `input`, `expected`. **Starter example** = `DEFAULT_CODE/INPUT/EXPECTED` (currently Implement Trie with two cases).
- Verdict per case: compare `JSON.stringify(result)` with the expected line (JSON-parsed, else whitespace-free text). The first failing case opens after a run.
- Speed: `TRANSITION_MS` (slow 700 / normal 350 / fast 150 / off 0) via CSS var `--dur`; multi-step jumps set `--dur` to 0 (snap). Play interval `PLAY_MS`. Keys: ← → Home End Space (ignored inside inputs).
- Right pane: **Visual | Dry-run table** tabs. Canvas order: call-stack breadcrumb → graph → recursion tree → binary tree → struct nodes / trie → linked list → frames (innermost open; outer frames collapsed buttons) → hidden-variables tray. Contexts: `HeapContext` (node values inside containers), `SegInfoContext`.
- `FrameView`: latest var per name, pin 📌 / hide ✕, `↩ returns X` badge on ret steps, reads passed to the innermost frame only.
- `Output`: error box (labels: Could not read the code / Input problem / Compile error / Runtime error / Time limit / Internal error / Setup needed) with **Explain with Claude** for compile/runtime/timeout, truncation warning, output vs expected, stdout.

### Renderers (`webview/renderers.tsx`)
- `ValueView` dispatch: node pointer (text `→ node 5` / `→ TrieNode isEnd`) → stack/queue/deque/path (`seqOf`: tagged, or hint kinds) → `$heap` → `$map` → `$set` → `$struct` (`StructView`: inline when all fields simple, else field by field through `ValueView`) → `vector<string>` board → 2D grid → int array with kind `forest` / `segtree` / `fenwick` → cells (`isCells`, structs of simple fields allowed, caption with field names) → `string` → scalar.
- `ArrayView`: cell width widens to fit values (44–140px, R25); pointers from `arrayMarks()` (hint pointers + `name±k`), window between pairs (`@viz window` or `WINDOW_PAIRS`: l/r, left/right, lo/hi, low/high, start/end), monotonic-stack members/evicted (`stores`), reads (green), changed (outline + flash), dependency arcs (when exactly one cell changed, from read cells), Fenwick range bars; out-of-range pointers grey, red only on the crash step (R3).
- `MapView` / `SetView`: entries keyed by key, diffed (added / updated / removed / missing for lookups that missed); unordered containers sorted.
- `GridView`: cursors from hint pairs, frontier rings (cells in a queue/stack of `(r, c)` pairs), reads, dependency arrows.
- `StackView` / `LaneView`: alignment diff (`align`) so pushes/pops animate; stored-value sub-labels.
- `HeapView`: tree (≤ 63) + array; `matchHeap` matches elements by value to animate sift moves.
- Linked lists: `layoutLists(steps)` fixes each node's slot **once per case** (steps processed first, last, then the rest, so nodes created later land in their final rows; child lists start under their parent); `ListView` draws `next` arrows (CSS `d` transitions), `prev` (fainter, below), `random` (dashed arcs above), `child` (dashed down), pointer labels, ∅ slot.
- Trees: `layoutTree` per step (in-order x), current / on-path / visited (`firstVisits`).
- Recursion tree: `buildCallTree(steps, hints)` from call ids over the whole case, subtree-width layout with measured text (`measure()`, canvas `measureText` in the editor font), only changed args, return values, memo-hit heuristic (returned within 3 steps after reading a memo/dp/cache variable), helper calls filtered, >400 calls → current path only.
- `ForestView` (union-find): `tidy()` layout per step, edges child→parent, current `x` / recursive find path / rank-size badges. `SegTreeView`: used nodes over the case (`segTreeInfo`: accessed or changed), root 1 or 0, `[l..r]` from frames holding node index + an `l, r`-like pair.
- `ptrKind()` routes pointer variables to list / tree / graph / struct views (null pointers by type name).

### Graphs (`webview/graph.tsx`)
`buildGraph(steps)`: `Node*` graphs from the heap, else index graphs from the best variable: adjacency list (`ADJ_NAME`, weighted pairs, map of lists; priority 3) > matrix (`MATRIX_NAME`, square 0/1; 2) > edge list (`EDGE_NAME`, rows of 2–3; 1), at its fullest step; undirected if every edge has its reverse; unused node 0 dropped. `forceLayout` (deterministic Fruchterman–Reingold) once per case. `graphState`: current (`CURRENT` names or a recursive DFS's node param), neighbor (`NEIGHBOR` names) + highlighted edge, frontier (queue/stack/deque/heap; heap pairs read as `(dist, node)`), visited (`VISITED` names; `state/color` → in-progress vs done; `Node*` maps' keys), badges (`BADGE` names, `∞` for INT_MAX), legend.

### Struct nodes (`webview/structures.tsx`)
Links from pointer fields (labelled by field), pointer arrays (letter for 26 slots, char for 128/256, else index), pointer maps (key). Tree → `tidy` layout per step, else force layout. **Trie mode** (tree and every link from one children container): letter inside the node, the word spelled from the root under nodes with a true flag / non-empty string, plain edges. Member pointers (`root`) are labels but not "current".

### Dry-run table (`webview/table.tsx`)
Rows: the current call's own steps, or one per header hit of a loop (default: loop around the current line). Columns: simple variables first, then containers; constants moved to an "unchanged" line; arrays ≤ 16 of simple values split into per-cell columns for cells that change. Up to 400 rows around the current one; scroll keeps the current row centred (scrolls the table only).

### AI panel (`webview/ai.tsx`)
`useAi(post)`: status, reply (`title`, `text`, `progress[]`, `bug`, `done`, `error`), `send(req, title, caseIdx)`. Narrate buttons computed with `scopeRange` (tooltip = range; iteration disabled outside loops). 🐞 Find my bug when the case is failing (fail / error / truncated). `BugCard`: level 1 location (auto-jump), 2 why, 3 hint. `ReplyText`: `` `code` ``, `**bold**`, `[step N]` / `[steps N–M]` links (only for steps that exist in that case), the guard marker styled as a note.

### Styles
Theme variables only. `--accent` = `--vscode-textLink-foreground` (some themes make `focusBorder` dark navy: labels vanished, R26). Labels on graphics use a background-coloured stroke halo.

---

## 10. AI subsystem

Principles (BRAINSTORM §7.1): optional; **never shows code** (prompt + schema without code fields + spoiler guard); grounded in the recorded run, cites `[step N]`; bring your own Anthropic key in SecretStorage; on demand only; per-request token cap and cost shown.

- **`claude.ts`**: `streamClaude` (beta `messages.stream`, text deltas through `SpoilerGuard`, abort → `stop: 'stopped'`) and `jsonClaude` (`output_config.format = {type: 'json_schema', schema}`, parsed from the text). For `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-fable-5-2` both send `betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default'` (server-side refusal fallback). No `thinking` param (Opus 5.5 is always adaptive; effort default medium). `PRICES` per model ($/M in, out): opus-5-5 4/20, sonnet-5-5 2/10, haiku-5-5 0.1/0.5, fable-5-2 8/40. `describeError` maps SDK error classes to plain words (`needsKey` on 401). SDK `@anthropic-ai/sdk` 1.19.
- **`spoilerGuard.ts`**: removes fenced blocks (``` / ~~~, also unterminated) and lines that are C++ statements (`looksLikeCode`); each run of removed lines → one `HIDDEN_MARKER`. Prose streams live; a line whose start looks like code (`CODE_START`: indentation, fence, C++ keyword, `name =`, `name(`, `name.`) or is shorter than 8 chars is held until the line ends. Values in prose (`dp[3] = 5 at step 12.`) pass.
- **`prompts.ts`**: `TUTOR` (never write code; refer to lines/variables; the run is the truth; cite `[step N]`), `NARRATOR` (lines start `[step N] line L:`; real values; end with one sentence), `EXPLAINER`, `BUG_FINDER` / `BUG_LOCATOR`; `failureOf(case, expected)`; builders `narratePrompt`, `explainPrompt`, `askPrompt` (with the run when it is of the same code), `bugLocatePrompt`, `bugFindPrompt`.
- **`slicer.ts`** (pure; the webview imports `scopeRange`, `loopAt`, `fmt`): `scopeRange(steps, loops, focus, scope)` (step; call = while the frame id is on the stack; iteration = innermost loop around the line, from the header hit to before the next hit or exit, same call). `fmt` (containers cut at 20 with `…(+N more)`, pointers as `node(5)` / `TrieNode{…}`, `INT_MAX` / `INT_MIN` named). `stepEntry`: `[step N] line L · <diffs to step N+1> · reads x[i] = v (from before the line ran; cells the line wrote are skipped) · calls f(...) / back in f() / returns v · node(3).next: node(4) → node(2)`. `stateAt` (call chain + innermost vars). `stepLog(from, to, max=80)` (long ranges keep ~56% head + tail, plus `timelines` of simple variables). `checkpoints(steps, 40)`. Contexts: `narrationContext`, `errorContext` (compile: clang output ≤ 6000 chars with a note about `viz::` / harness; crash/timeout: last 15 steps + final state), `stepContext` (ask: state + 5 steps before).
- **`bugFinder.ts`**: `findBug`: no failure → problem message; ≤ `DIRECT_MAX = 150` steps → one JSON request over the whole log; longer → `bugLocatePrompt` (40 checkpoints) → `{from, to, reason}` → `zoomRange` (≥ 10, ≤ `ZOOM_MAX = 80`, +3 after) → `bugFindPrompt`. Validation: the step must be on the cited line, else moved to the nearest step on that line (`stepMoved`), null if the line never ran. why / hint / variable through the guard.
- **`ai.ts`**: key in SecretStorage `leetcodeViz.anthropicApiKey` (or `ANTHROPIC_API_KEY` env); `lastRun` = the code as run + its result (so the webview sends only case/step); `handleAiRequest` routes ask / narrate / explain (streamed) and bug (`aiProgress`, `aiBug`, summed `aiDone`); cancel via the stored abort.
- **Status: none of this has been run against the live API.** Checks so far: `guard-check` (7 planted replies × 3 chunkings), dry `narrate-check` and `bug-eval`, canned-reply screenshots.

---

## 11. Testing and tooling

| Command | What |
|---|---|
| `npm run build` / `watch` | esbuild → `dist/` |
| `npm run typecheck` | `tsc -p .` (TypeScript 7; `types: ["node","vscode"]` must be explicit; `webview/css.d.ts` for CSS imports) |
| `npm run try [files]` | every `samples/*.cpp` through the full pipeline; header lines `// input:` / `// expected:` (one per case), `// expect-error: <kind>`, `// expect-truncated`, `// expect-mismatch`; `--dump` writes `dist/preview-data.js` |
| `npm run guard-check` | spoiler guard |
| `npm run narrate-check [-- --live] [--print]` | Phase 1 narrations; live = citations valid (`[step N]` in scope, `line L` matches) |
| `npm run bug-eval [-- --live] [filter]` | Find-my-bug eval; live = hit rate vs 70% target (decision #27); `VIZ_MODEL=` |
| `npm run package` | production build + `vsce package` → `cpp-dry-run-visualizer-<v>.vsix` (needs `repository`; it's set) |

- Extra strictness check used for cleanup: `npx tsc --noEmit -p . --noUnusedLocals --noUnusedParameters` (clean).
- **Browser preview** (`dev/preview.html`, reads `dist/preview-data.js`): `?autorun&step=N&speed=off` (speed set after a timeout, React renders async), `&table` (dry-run table), `&ask=…`, `&nokey`, `&narrate=step|iteration|call`, `&explain`, `&bug=1..3` (canned AI replies; no API).
- **Screenshots**: headless Chrome `--headless=new --window-size=1400,820 --virtual-time-budget=5000 --screenshot=…`. Dark-blue theme check: copy `preview.html` with `--vscode-editor-background: #0b1f3a`, Courier New, `--vscode-focusBorder: #1c2f4f`, `--vscode-textLink-foreground: #4daafc`. Keep scratch files in the session scratchpad (it is wiped between sessions).
- **Install check without touching Harsh's VS Code**: `code --user-data-dir <tmp> --extensions-dir <tmp> --install-extension <vsix>` (the `code` CLI is at `/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code`; not on PATH).

---

## 12. Build, package, publish

- `esbuild.mjs`: node bundles (cjs, node18, `external: ['vscode']`, alias web-tree-sitter → CJS) for the extension and scripts; browser IIFE for the webview (JSX automatic); copies `web-tree-sitter.wasm` and `tree-sitter-cpp.wasm` into `dist/`. `--production` = minify, no source maps (used by `npm run package`; F5 rebuilds normally).
- `.vscodeignore` is an allowlist: `package.json`, `README.md`, `LICENSE`, `CHANGELOG.md`, `images/icon.png`, `dist/extension.js`, `dist/webview.js`, `dist/webview.css`, `dist/*.wasm`, `cpp/**`. Screenshots are not shipped: vsce rewrites the README's relative image paths to `github.com/cenacrharsh/leetcode-visualizer/raw/HEAD/...`.
- Package: ~647 KB, 14 files.
- **Publishing**: Azure DevOps PATs (`vsce login`) were retired 2026-12-01. Use a **manual upload** on marketplace.visualstudio.com/manage (first: New extension → Visual Studio Code; later: … → Update), or **GitHub Actions Trusted Publishing** (allow the repo on the publisher's Trusted Publishing tab; job with `permissions: id-token: write` running `npx @vscode/vsce publish --oidc`). Release steps: bump `version`, add to `CHANGELOG.md`, `npm run package`, push, upload, tag `v<version>`. Unpublishing is permanent (the name stays reserved). Cursor / VSCodium need Open VSX (separate).
- Avoid `](` in README text: vsce treats `[](...)` as a link (it broke packaging once).

---

## 13. Lessons and gotchas (things that went wrong and the fix)

- web-tree-sitter ESM needs `import.meta.url` → esbuild alias to the CJS build.
- Chromium's `scrollIntoView()` returns a Promise → React effects must use block bodies (`{ el.scrollIntoView(); }`), else "destroy is not a function".
- Window keydown handler: `e.target` may not be an Element → `instanceof Element` guard before `.closest`.
- TypeScript 7 doesn't auto-load `@types` → `"types": ["node", "vscode"]`.
- Out-of-bounds pointer styling: neutral by default, red only on the crash step (a loop ending at `i == n` is normal).
- `int n = arr.size()` is a length, not a pointer (assignments need a `-`).
- Headless screenshots: set `speed=off` after React's first render (timeout), or the select doesn't exist yet.
- Most vexing parse hid `T x(n);` variables since P0 (R20).
- Pointer cells compared by identity were "changed" every step → compare by value (`sameCell`, R17).
- Generic lambda recursion (`self(self, …)`) is detected via the first parameter.
- Recursion tree readability (Harsh's dark-blue theme): measure text with the real editor font, per-node widths, solid colours (R10). Dark `focusBorder` hid labels → accent from `textLink-foreground` (R26).
- `long long` beyond 2^53 is rounded by `JSON.parse` (G72).
- Trie readability: letters inside nodes + word under end nodes (Harsh found "letters on edges, empty pills" unintuitive).
- The instrumenter logs writes as accesses: the slicer skips cells the same step changed when listing "reads".
- A `for` loop's `i++` has no step: its change shows on the body's last step (G62).
- Bash safety check: very long inline python heredocs with backslash escapes were rejected once; writing the script to the scratchpad and running it works.

---

## 14. Decisions worth remembering (full log: BRAINSTORM §10)

C++ only (#1), code pasted into a panel (#3), compile + instrument rather than a debugger (#5), macOS + Apple clang only (#6), detection + `// @viz` overrides (#18), animated from the start (#19), React + SVG (#24), 10k step cap (#23), C++17 (#22), BYOK Anthropic only with the official SDK (#9, #12, #13), the AI never shows solution code (#14), tiered bug reveal (#16), narrator on demand (#15), per-request cost cap (#17), hidden reference shows outputs only (#20), dry-run table yes (#25), consent prompt for running AI code (#26), Find-my-bug target 70% (#27), default animation speed normal (#28). Publishing (chat, 2026-12-11): publisher `kumarharsh2210`, display name "C++ Dry Run Visualizer", MIT, keep `samples/` and `eval/`.

---

## 15. What's next

1. Harsh: Marketplace upload; live AI test (`narrate-check --live`, `bug-eval --live`, the panel buttons). Fix whatever the live run reveals before building AI-3 (the real request path — fallbacks param, streaming, structured outputs — is unverified).
2. **AI-3** (BRAINSTORM §7.2 features 4–5, §9.2): edge-case generator (structured `[{input, why}]`, each input validated by our own `parseCases` before it's shown; button near the input box) and the hidden reference (Claude writes a brute force; compiled and run locally with the same limits after a **one-time consent prompt**; only outputs shown, labelled "from AI reference"; code never shown, temp folder deleted).
3. Side tracks (§9.3): breakpoints / conditional / run until X changes / watch history; ASan/UBSan crash forensics; LeetCode URL fetch.
4. Backlog highlights (§18): G3 "any order" answers ❌; G11 design problems show nothing between operations; G2 switch/goto/macros; G42–G44 graph name heuristics; G57 guard heuristics; G63 narration scopes > 80 steps; G67–G69 bug finder limits; G70 macOS only; G72 long long rounding.
