# LeetCode Visualizer

A VS Code extension: paste a C++ LeetCode solution and its test cases, then dry-run it step by step. You see the current line, the call stack and every variable. Arrays and strings are drawn as cells with index pointers (`l`, `r`, `mid`, …) that slide as they move. Hash maps and sets are drawn as tables whose entries flash when added or updated and are crossed out when erased. Out-of-bounds indexes, crashes and compile errors are pointed out on your own line numbers.

The design and roadmap are in `BRAINSTORM.md`.

## Install it

You need a **Mac** and **VS Code**.

1. **A C++ compiler**, once: open Terminal and run `xcode-select --install` (Apple's command line tools). Already have it if `clang++ --version` prints a version.
2. **The extension:** get the `leetcode-visualizer-0.1.0.vsix` file. In VS Code: Extensions view → `…` menu (top right) → **Install from VSIX…** → pick the file. (Or in Terminal: `code --install-extension leetcode-visualizer-0.1.0.vsix`.)
3. **Open it:** Command Palette (⇧⌘P) → **"LeetCode Visualizer: Open"**. It starts with an example: press **▶ Run & Record**, then step with ← →.
4. **Optional, the AI features:** Command Palette → **"LeetCode Visualizer: Set Anthropic API Key"**, with your own key from platform.claude.com (requests are billed to it). Everything else works without a key.

To update, install a newer `.vsix` the same way. If **Run** says "No C++ compiler found", step 1 is missing.

## Build it from source

Needs Node.js 18+.

```bash
npm install
npm run build      # then open this folder in VS Code and press F5: a second window opens with the extension
npm run package    # makes leetcode-visualizer-<version>.vsix (minified) to share
```

`npm run package` leaves `dist/` minified; F5 rebuilds it normally.

## Using it

1. Paste the whole `class Solution { ... };` (`#include <bits/stdc++.h>` and `using namespace std;` are fine either way). For **design problems** (Min Stack, LRU Cache, …) paste the class itself, e.g. `class MinStack { ... };`.
2. Test cases in LeetCode style, one per line: `nums = [2,7,11,15], target = 9`. LeetCode's own testcase format (one value per line) works too, and a leading `Input:` copied from a problem is ignored. Design problems use LeetCode's two lines per case: `["MinStack","push","getMin"]` then `[[],[-2],[]]`. The output is LeetCode's `[null,null,-2]`.
3. Optional: the expected outputs, one line per test case, e.g. `[0,1]`.
4. **▶ Run & Record**. Each test case gets a ✅/❌ tab, and the first failing one opens automatically. Step with ◀ ▶ (or ← → keys), drag the slider, or press ▷ / Space to play.

Supported so far: `int`/`long long`/`bool`/`double`/`char`/`string` and (nested) `vector` inputs, `ListNode*` inputs (`head = [1,2,3]`, plus LeetCode's `pos = 1` for cycle problems), and `TreeNode*` inputs in level order (`root = [3,9,20,null,null,15,7]`), vectors of them (`lists = [[1,4,5],[1,3,4]]` for `vector<ListNode*>`), Clone Graph's `Node*` (`adjList = [[2,4],[1,3],…]`, printed back the same way), Copy List with Random Pointer's `Node*` (`head = [[7,null],[13,0],…]`), and Flatten a Multilevel Doubly Linked List's `Node*` (`head = [1,2,3,null,4]`, LeetCode's level format). Which `Node` is meant comes from the code: `->random`, `->child`, or else a graph. In problems like Lowest Common Ancestor, `p = 5` means the node with value 5. Any return type: a returned list prints as `[1,2,3]`, a tree in level order, and a node of the input tree as its value.
Inside the solution, everything is recorded. These get a visual view:

| Structure | View |
|---|---|
| `vector`, C arrays, `string` | Cells with index pointers. A shaded **window** spans paired pointers (`l`/`r`, `left`/`right`, `lo`/`hi`, `low`/`high`, `start`/`end`). |
| `vector<vector<T>>` | A grid with row/column numbers. Every `grid[r][c]` index pair in the code is a cursor box that moves around the grid. |
| `map`, `unordered_map` (and `multimap`) | Key → value table. Unordered maps are sorted by key so rows don't jump around. |
| `set`, `unordered_set` (and `multiset`) | A row of cells |
| `stack` (and a `vector`/`string` used with `push_back` + `pop_back`) | A vertical column with `top`. Pushes drop in, pops lift out. |
| `queue`, `deque` | A horizontal lane with `front` / `back`. Dequeued elements slide out of the front. |
| A stack/queue of **indexes** (`temps[st.top()]`) | Each element also shows the array value. On the array, indexes on the stack are tinted and the ones just popped are outlined in red (monotonic stacks). |
| Binary trees (`TreeNode*`, or any struct with `val` + `left` + `right`) | A tidy tree, laid out again each step, so swapped subtrees slide to their new side. The current node is ringed, the recursion path (nodes the outer calls point at) dashed, and visited nodes tinted. Pointer variables are labels next to their node. |
| `priority_queue` (any comparator) | The heap as a **binary tree** (root labelled `top`) plus its array. After a push / pop, elements slide from their old slot, so you see the sift-up / sift-down. Heaps of node pointers show node values. |
| Graphs: an adjacency list (`adj` / `graph`, also weighted `(to, w)` pairs or a map of lists), an edge list (`edges` / `prerequisites` / `times`), an adjacency matrix (`isConnected` / `matrix`), or `Node*` with `neighbors` | A **graph** section, laid out once per test case (force-directed), with arrows for directed edges and weights on edges. Each step shows the **current node** (`node` / `u` / `cur` / `course`, or a recursive DFS's node parameter), the **edge to the neighbor** being looked at (`v` / `next` / `nei` …), the **frontier** (nodes in a queue / stack / Dijkstra heap of `(dist, node)`), **visited** nodes (`visited` / `seen` / `state` arrays or sets), and **badges** from arrays like `dist` / `indegree` / `parent` (`∞` for `INT_MAX`). |
| Grid BFS (Rotting Oranges, islands) | Cells currently in a queue / stack of `(row, col)` pairs get a dashed frontier ring. |
| Linked lists (`ListNode*`, or any struct with `val` + `next`) | Nodes and `next` arrows. Each node keeps its position for the whole run, so relinking shows as arrows moving. Pointer variables (`prev`, `curr`, `slow`, `fast`, `dummy`, …) are labels above their node, and `nullptr` has a `∅` slot. Cycles are drawn as an arrow back. Nodes with a `prev` get a second, fainter arrow below; `random` pointers are dashed arcs over the row; a `child` list hangs below its parent node, with a dashed arrow down. |
| Your own `struct` / `class` (any fields) | By value: `{cost: 3, a: 0, b: 1}`, or field by field when a field is a container (each drawn like a variable). A vector of them is a row of cells like `(3,0,1)` with the field names above. |
| Pointers to your own structs (tries, custom nodes) | A **trie** (children in a `TrieNode* children[26]` or an `unordered_map<char, TrieNode*>`): each node shows the letter that leads to it, and a node that ends a word (`isEnd`, or a stored `word`) is ringed in green with that word under it (`apple`). Other struct nodes are drawn with their simple fields (`cnt=2`) and links labelled by field name. Laid out as a tree when it is one, so new nodes slide in. Pointer variables are labels, the current one filled, the outer calls' dashed (Word Search II's DFS down the trie). |
| Union-find (`parent[x] == x` inside a `find`) | Under the `parent` array, the **forest**: each index points up to its parent, roots at the top, laid out again each step, so `union` and path compression show as nodes moving. `find`'s `x` is highlighted, the outer calls of a recursive `find` are dashed (the path being compressed), and a `rank` / `size` array of the same length appears under the nodes. Works for a `DSU` struct too. |
| Segment tree (an array indexed as `t[2*i]` and `t[2*i+1]`) | Above the array, the **tree** of the nodes the run uses (1- or 0-indexed), each with its `[l..r]` range (from the `l, r` next to the node index). Nodes read are outlined green, the one written flashes, the current `node` is filled. |
| Fenwick tree (an index that moves by `i & -i`) | Under the array, one bar per index showing the positions it sums; the bars of the indexes touched this step light up. |

`pair` is shown as two cells (see the roadmap in `BRAINSTORM.md`). Class member variables are shown in every method (marked `· member`). Containers of node pointers (a BFS `queue<TreeNode*>`) show node values (`→9`).

**Dry-run table:** the **Visual | Dry-run table** switch over the right pane shows the paper dry run: one column per variable of the current call, one row per step, or per pass of a loop (the default when you're inside one). Values that changed since the row above are highlighted; a short array that changes gets a column per changing cell (`dp[3]`), and variables that never change are listed once above the table. Click a row to jump to that step.

**Call stack:** with recursion, a breadcrumb at the top lists the active calls with their arguments (`maxDepth(root→20)`). Only the innermost call's variables are open; click a call to open it.

**Recursion tree:** when a function calls itself, a tree of every call so far appears. Each node shows its arguments (recursive calls show only what changed, like `(start=2, path=[1,2])`), and **its return value appears when it returns** (`↩ 3`). The current call path is highlighted, finished calls are greyed, and calls that returned immediately (base cases, pruned branches) are dashed. Helper calls that aren't recursive are left out. The active call also shows `↩ returns …` on the step where it returns.

**Reads and dependencies (DP):** every `arr[i]`, `grid[i][j]`, `m[key]`, `m.count(k)` / `find` / `at` is tracked. On each step:
- the cells / keys read since the previous step are outlined in green
- the cell written has a solid outline (and flashes)
- when exactly one cell of an array or grid was written, **green arrows go from the cells it was computed from to it** (`dp[i][j] = dp[i-1][j-1] + 1`)
- a map/set lookup that **missed** (`seen.count(7)` → 0) shows as a dashed `not found` row
- in the recursion tree, a call that returned straight from a memo / dp / cache lookup is marked `memo hit`

Indexes written as `name ± k` (`text2[j - 1]`) become pointers labelled `j-1` at the right cell.

**Comparators aren't traced:** a two-argument lambda whose body is a single `return` (like the one passed to `sort` that does `return a[0] < b[0];`) and `operator()` of comparator structs run without steps, because a sort or heap calls them many times per operation.

**Backtracking:** a `vector`/`string` pushed and popped inside a recursive function is drawn as a horizontal **path** that grows and shrinks (`// @viz path(x)` to force it). A `vector<string>` board (N-Queens) is drawn as a character grid with `board[r][c]` cursors.

An index outside the array (like `i == n` when a loop ends) is drawn grey and dashed. It turns red only on the step where the run crashed.

**Overrides:** if the guesses are wrong, add a comment anywhere in the code:
- `// @viz pointers(nums: l, r)`: these variables are the arrows on `nums`
- `// @viz window(nums: a, b)`: shade `nums[a..b]`
- `// @viz stack(x)` / `// @viz queue(x)` / `// @viz path(x)` / `// @viz array(x)`: how to draw a vector or string `x`
- `// @viz forest(x)` / `// @viz segtree(x)` / `// @viz fenwick(x)`: draw an int array `x` as a union-find forest, a segment tree, or a Fenwick tree

**Settings:** `leetcodeViz.stepCap` (default 10000) and `leetcodeViz.timeoutMs` (default 5000).

### Ask Claude (optional, your own API key)

The footer has an **Ask Claude** box. Claude acts as a **tutor**: it explains with your line numbers and the run's real values, and **never writes code for you**. Any code in a reply is removed before it reaches the panel and replaced by a "code hidden" note.

- **Narrate: this step / this iteration / this call**: a dry run in words, one line per step, like you'd do on paper ("[step 4] line 9: nums[2] is 3, less than the target, so…"). Hover a button to see which steps it covers.
- **Explain with Claude** (on a compile error, crash or time limit): what went wrong, on which of your lines, and how the run got there.
- **🐞 Find my bug** (when a test case fails): first only **where** (the step, line and variable; the timeline jumps there), then **Why?** (what the state is vs what it should be), then a **Hint toward the fix** in words, one click at a time. Long runs are read in two passes: checkpoints first, then the suspicious range step by step.
- **Ask**: any question about your code or the step you're on ("why does `hi` never move?"). Claude sees the state at the current step and the steps just before it.

Every `[step N]` in an answer is a link: click it to jump there.

1. Get an Anthropic API key at platform.claude.com → API keys.
2. Command Palette → **"LeetCode Visualizer: Set Anthropic API Key"** (or the **Set API key** button in the panel). The key is stored in your OS keychain (VS Code SecretStorage), never in settings or files, and the panel never sees it. **"Remove Anthropic API Key"** deletes it.
3. Ask. Under each answer: the estimated cost, tokens used, and the model.

Settings: `leetcodeViz.ai.model` (Claude Opus 5.5 by default; Sonnet 5.5, Haiku 5.5 or Fable 5.2) and `leetcodeViz.ai.maxTokens` (cap per request, thinking included; default 8000, at most $0.16 on Opus 5.5). Requests are billed to your key.

## Development

| Command | What it does |
|---|---|
| `npm run build` / `npm run watch` | Build `dist/` (extension, webview, CLI) |
| `npm run typecheck` | TypeScript check |
| `npm run try` | Run every `samples/*.cpp` through the full pipeline and check the results |
| `npm run guard-check` | Feed planted replies with code through the spoiler guard (whole, char by char, random chunks) |
| `npm run bug-eval` | The Find-my-bug eval: 12 deliberately buggy solutions in `eval/bugs/` (no API call: their failures and prompt sizes). `-- --live` asks Claude and scores how often it names the bug's line (target 70%); `VIZ_MODEL=…` to compare models |
| `npm run narrate-check` | Build the narration prompts for the Phase 1 samples (no API call). `-- --live` asks Claude (needs `ANTHROPIC_API_KEY`, billed) and checks that every `[step N] line L` exists in the narrated scope |
| `node dist/try.js --dump samples/07-binary-search.cpp` then open `dev/preview.html?autorun&step=5&speed=off` | Preview the panel in a browser with a recorded run (`speed=off` for screenshots) |

Each sample's header comments say what to expect (`// input:` and `// expected:` once per test case, `// expect-error: runtime`, …).

### How it works

```
pasted code ──tree-sitter──▶ instrumented code (+ generated main) ──clang++──▶ run ──▶ trace.jsonl ──▶ webview
```

- `src/instrument.ts` inserts `viz::step(line)` before each statement, plus `viz::Watch` for every variable as it's declared and `viz::Frame` in every function and lambda. Insertions never add lines, so line numbers stay the same as yours.
- `cpp/viz.hpp` keeps the live call stack and writes one JSON line per step (flushed, so a crash keeps everything up to the crash). C++17 has no reflection, so the instrumenter also adds a `viz_fields()` method to each of your structs (on the closing brace's line) that lists its fields for printing.
- `src/runner.ts` compiles with `-std=c++17` and libc++ hardening (out-of-bounds `[]` becomes a clear error), runs with a step cap and a timeout, and reads the trace.
- `webview/index.tsx` is the React + SVG panel.
- `src/slicer.ts` turns the recorded trace into a short prompt (a step scope, the state at its start, one line per step with what changed and what was read); `src/prompts.ts` has what Claude is asked; `src/claude.ts` streams a reply with the official `@anthropic-ai/sdk` through `src/spoilerGuard.ts`, which filters code out before it reaches the panel; `src/bugFinder.ts` is Find my bug (bisecting, structured answers checked against the trace); `src/ai.ts` is the VS Code side (the key in SecretStorage, the last run).
