# LeetCode Visualizer: VS Code Extension (Brainstorm)

> Status: **Phases 0–11 built (the whole visualization track), plus AI-0 (Claude plumbing), AI-1 (narrator + error explainer) and AI-2 (Find my bug). Distribution: ready for the VS Code Marketplace as **C++ Dry Run Visualizer** (`kumarharsh2210.cpp-dry-run-visualizer`)**. See [§12](#12-poc-status-2026-12-08) to [§17](#17-phase-6-status-2026-12-08), [§19](#19-phase-7-status-2026-12-08) for Phase 7 [§20](#20-phase-8-status-2026-12-09) for Phase 8, [§21](#21-phase-9-status-2026-12-09) for Phase 9, [§22](#22-phase-10-status-2026-12-09) for Phase 10 [§23](#23-phase-11-status-2026-12-10) for Phase 11, [§24](#24-ai-0-status-2026-12-10) for AI-0, [§25](#25-ai-1-status-2026-12-10) for AI-1, [§26](#26-ai-2-status-2026-12-10) for AI-2, [§27](#27-distribution-status-2026-12-11) for the `.vsix` and [§28](#28-marketplace-prep-2026-12-11) for the Marketplace prep.
>
> **How everything is implemented (architecture, data formats, conventions, tooling, lessons): `KB.md`.** Read it first in a new session.
>
> **Every known gap and limitation is tracked in [§18 Known gaps backlog](#18-known-gaps-backlog-living-list).** That list is the source of truth when picking up work. It's updated at the end of every phase. All the original open questions are answered (see the [Decision Log](#10-decision-log)). The small remaining questions in [§11](#11-open-questions-) don't block anything and will be settled by trying the tool.

---

## 1. The idea in one line

Paste a C++ LeetCode solution into VS Code, give it a test input, and **dry-run it visually**: watch the data structures change step by step (arrays with moving pointers, stacks pushing and popping, trees being traversed, DP tables filling in). An **optional AI assistant** (Claude, each user's own API key) reads that *real* recorded run, **narrates it like a paper dry run** and **points at where your logic goes wrong**. It **never hands you the correct code**, because the point is to learn by figuring it out yourself.

## 2. Who is it for, and what problem does it solve?

**Users:** Harsh and friends, all on macOS, solving LeetCode in C++. It is shared as a repo or `.vsix`; publishing on the Marketplace is optional.

- **Debugging a wrong answer:** "My output is `[1,3]` but expected `[1,2,3]`. At which step did it go wrong?"
- **Dry-running and understanding:** see what *your* code actually does, step by step, instead of simulating it in your head or on paper.
- **Learning, not copying:** hints and explanations only, never a solution.

Plain debugging (print statements, LLDB) shows **variables as text**. General AI chat can explain code but **can't see what actually ran**, and it tends to just rewrite your solution. The gap is a **visual, execution-grounded dry run** plus an AI that says *"look at step 37, line 12"* instead of *"here's the fixed code"*.

## 3. Prior art (to learn from and to differ from)

| Tool | What it does | Gap / what we can do better |
|---|---|---|
| **Python Tutor** (pythontutor.com) | Records the whole run and replays it as boxes and arrows (has C++ via Valgrind, Linux only) | Web only, generic boxes and arrows, no algorithm-aware views, no LeetCode harness |
| **Debug Visualizer** (VS Code ext, `hediet.debug-visualizer`) | Visualizes an expression during a live debug session | You have to write the expressions yourself, it needs a debug setup, and it knows nothing about LeetCode |
| **VisuAlgo** | Polished animations of *textbook* algorithms | Can't run *your* code |
| **LeetCode VS Code ext** | Fetch and submit problems | No visualization, no debugging |
| **ChatGPT / Claude / Copilot chat** | Explain code, guess at bugs | **Don't see execution**, and they usually give away the fix |

**Differentiator:** LeetCode-aware (understands `class Solution`, `ListNode`, `TreeNode` and input formats like `[1,null,2]`), **only needs a compiler**, **animated, algorithm-aware views**, **time travel**, and an **AI tutor grounded in the real trace that never spoils the solution**.

## 4. Core user flow

```
1. Open the "LeetCode Visualizer" panel
2. Paste the C++ solution             ─┐
3. Paste the test input                 ├─ later: fetch from a LeetCode URL, or ✨ AI edge cases
   e.g. nums = [2,7,11,15], target = 9 ─┘
   (optional) expected output           ← or ✨ computed by a hidden AI reference (code never shown)
4. Click ▶ Run & Record
5. Panel shows:
   ┌────────────────────────────────┬──────────────────────────────┐
   │ Code (current line highlighted)│  Visualization canvas        │
   │                                │  [2][7][11][15]  (animated)  │
   │                                │   ↑i      ↑j                 │
   │                                │  seen = {2:0}                │
   ├────────────────────────────────┴──────────────────────────────┤
   │ ⏮ ◀ ▶ ⏭   ──────●──────────────  step 14 / 87   [Output] ❌   │
   ├───────────────────────────────────────────────────────────────┤
   │ ✨ AI: [Narrate step] [Narrate iteration] [Find my bug]        │
   │   📍 Step 37 · line 12 · `r`          [Why?] [Hint toward fix] │
   └───────────────────────────────────────────────────────────────┘
6. Scrub the timeline (animations run forward and backward), pin/hide variables, ask the AI
```

Without an API key configured, the AI row is hidden. **Everything else works fully offline.**

## 5. Capturing execution (C++)

Everything depends on a **trace**: a list of steps, each with the current line, the call stack and every variable's value. Both the visualizations *and* the AI read this trace.

**Chosen approach: source instrumentation + compile** (decision #5).

| | **Instrumentation (chosen)** | Drive a debugger (LLDB) | LLM simulates execution |
|---|---|---|---|
| How | Parse the pasted code (tree-sitter), inject `TRACE(line, vars…)` after each statement, `#include "viz.hpp"`, compile with `clang++`, run it, read the JSON trace | Compile with `-g -O0`, step through with LLDB/DAP, read the locals at every step | Ask a model to predict the steps |
| Friends need | **Only the Xcode CLT** | Plus a working LLDB setup (code-signing/permissions) | An API key |
| Speed | Fast (native run) | Slow (one round trip per step) | Slow and costly |
| Trust | Exact | Exact | ❌ **Unreliable.** The AI *reads* traces but never *produces* them. |

### What the tracer must handle

- **Harness generation:** LeetCode code has no `main`. Parse the `Solution` method signature, parse the input into the right C++ types, call the method and serialize the return value.
- **Input parsing:** `[1,2,3]`, `[[1,0],[0,1]]`, `"abc"`, `true`, and trees and lists as level-order arrays with `null`.
- **LeetCode prelude:** a `bits/stdc++.h` shim (Apple clang doesn't ship one), `using namespace std;`, and the `ListNode`/`TreeNode`/`Node` definitions.
- **Standard:** `clang++ -std=c++17` (decision #22). The instrumenter targets C++17 syntax: `auto`, range-for, structured bindings and lambdas are the hard cases.
- **Scope analysis:** which locals are declared and in scope at each line. Fallback: "watch only these variables".
- **STL serializers in `viz.hpp`:** `vector`, `string`, `map`, `unordered_map`, `set`, `unordered_set`, `pair`, `stack`/`queue`/`priority_queue` (via the protected `c` member trick), `deque`, `ListNode*`, `TreeNode*`.
- **Object identity:** pointer address as the object id, so aliasing (`slow == fast`) comes for free. Cycle-safe serialization.
- **Line mapping:** map instrumented line numbers back to the user's lines for compile errors, crashes and the AI's references.
- **Crashes:** flush after every step, so after a segfault or out-of-range error we can show *the last good step*. Optionally compile with `-fsanitize=address,undefined`.
- **Safety limits:** **step cap 10,000 by default, adjustable in settings**, with a "trace truncated" warning (decision #23). Plus a wall-clock timeout, recursion depth and output size limits.

## 6. Data structures and visualization

### 6.1 Detection: how do we know what a variable *is*?

**Decision #18: auto-detect plus comment overrides.**

1. **By static type (from the AST):** `vector<int>`, `vector<vector<int>>`, `unordered_map<…>`, `stack<…>`, `priority_queue<…>`, `ListNode*`, `TreeNode*`.
2. **By usage:** a `vector` used only with `push_back` + `pop_back` + `back()` is a stack. `parent[find(x)]` is union-find.
3. **By name:** `st`/`stack`, `q`/`queue`, `dp`, `memo`, `visited`/`vis`, `adj`/`graph`, `parent`/`par`.
4. **Pointer inference:** `int` variables used as indexes (`nums[i]`) are drawn *as arrows on that array*.
5. **Comment overrides** (win over everything else): `// @viz stack`, `// @viz pointers(nums: l, r)`, `// @viz grid`, `// @viz hide`.

### 6.2 Visualization catalogue

**Decision #19: animated from the start.** Every renderer ships with its transitions in the same phase, not as a later polish pass.

| Structure / pattern | Visualization | Animation of flow in and out |
|---|---|---|
| Array / string | Row of cells | Pointer arrows (`i`, `j`, `lo`, `hi`, `mid`) slide, changed cells flash, swaps animate |
| Sliding window | Array with a shaded range `[l, r]` | Window grows and shrinks |
| Hash map / set | Key → value table | New key slides in, updated value flashes, erased key fades out |
| Stack | Vertical column | Push drops in from the top, pop lifts out |
| Queue / deque | Horizontal lane | Enqueue at the back, dequeue at the front |
| Heap / priority queue | Tree view plus array view | Sift-up and sift-down swaps |
| Linked list | Nodes and arrows | Pointer relinking (reversal!), `slow`/`fast` markers move |
| Binary tree / BST | Tree layout | Current node highlighted, visited path, traversal order |
| Graph (adj list / matrix / edges) | Node-link layout | BFS/DFS frontier, visited colouring |
| 2D grid / DP table | Matrix | Cell being filled, the cells it read from (dependency arrows) |
| Recursion / backtracking | **Recursion tree** plus call stack | Calls branch out, returns bubble up, pruned branches greyed out |
| Union-find | Forest | `union` merges trees, path compression |
| Trie | Tree of characters | Insert and search path |
| Monotonic stack | Stack plus the array it walks | Elements popped *because of* the current element |

**Animation rules (so "animated from the start" stays manageable):**
- Every visual element is keyed by a **stable identity** (heap address, container index or key), so the renderer *moves* elements between steps instead of re-drawing them.
- Steps are **reversible**: stepping backward plays the transition in reverse.
- **Fast scrubbing or holding a step key skips animations** and snaps to the state. Animation speed can be set, including off.
- One shared animation layer (React + SVG with a motion library), so each renderer only declares *what* changed.

### 6.3 Canvas contents

**Decision #21: show all variables, with pin and hide.** Every variable is shown by default. Pin moves a variable to the top; hide collapses it into a "hidden (3)" tray. The choice persists for that pasted problem.

### 6.4 Debugging aids (non-AI)

- ⏮ **Time travel:** step forward and back, scrub, jump to step N.
- 🔴 **Breakpoints and conditional breakpoints** (`stop when i == 3`), plus "run until variable X changes".
- 👀 **Watch list:** variable history over time.
- ✅ **Expected vs actual:** several test cases, each marked ✅ or ❌.
- 🔍 **Diff highlighting:** what changed between step N-1 and N.
- 💥 **Crash forensics:** the last good step before a segfault, with ASan/UBSan reports mapped to the user's lines.
- 📋 **Dry-run table** ✅ *(built 2026-12-10, decision #25)*: the classic paper dry run, with one row per step or loop iteration and one column per variable. It's the non-AI counterpart of the narrator.

## 7. AI assistant (Claude, bring your own key)

### 7.1 Principles

1. **Optional.** The extension is fully usable with no key. AI features appear only once a key is set.
2. **Never spoil the solution.** 🎓 The AI **never writes or shows corrected or solution code**, because the user's goal is to learn by dry-running their own code (decision #14). Enforced in three layers:
   - the system prompt forbids code solutions;
   - structured response schemas have **no field for code**;
   - a **spoiler guard** post-check removes code blocks from any free-text answer and asks the model again if needed.
3. **Grounded in the trace.** The AI gets the *real* recorded execution and must cite **step numbers and lines**. The UI turns those into "jump to step" links. It never simulates execution.
4. **Bring your own key, Anthropic only** (decisions #9, #12). Each user enters their own Anthropic API key. Keys go in **VS Code `SecretStorage`** (macOS Keychain), **never** in `settings.json`, the repo or the webview. The client is the **official `@anthropic-ai/sdk`** (decision #13). There's no multi-provider abstraction until it's actually needed.
5. **Structured outputs wherever the UI acts on the answer** (bug location, edge-case inputs), validated against a schema and the trace before use.
6. **Cost: a per-request cap only** (decision #17). Each request has a max-token budget, and the panel shows the **estimated cost of each call**. There are no monthly budgets; each person watches their own bill.
7. **On demand.** Nothing calls the API automatically. Every AI action is a button click (decision #15).

### 7.2 Features (prioritized: debugging and dry run first)

| Priority | Feature | What the user gets | Grounding / output |
|---|---|---|---|
| 1 | **Dry-run narrator** (on demand) | Buttons: **Narrate this step**, **Narrate this loop iteration**, **Narrate this call**. Plain words, the way you'd dry-run on paper: *"i=2: nums[2]=11, need -2, not in `seen` → insert 11→2"* | Code + the state at the focus step + diffs → text with step/line refs |
| 2 | **Explain compile error / crash** | A wall of clang template errors, or an ASan report, turned into a plain sentence pointing at the user's line. What's wrong is described in words, with no rewritten code. | Compiler/sanitizer output + code → text |
| 3 | **Find my bug: tiered** (decision #16) | **Level 1 📍 Location:** first suspicious step, line and variable, and the timeline jumps there. **Level 2 [Why?]:** what the state is vs what it should be, and why. **Level 3 [Hint toward fix]:** a nudge *in words* (for example "think about when `seen` should be updated relative to moving `r`"). **Never code.** | Code + input + expected vs actual + sliced trace → `{ step, line, variable, why, hint }`. The levels are revealed one click at a time. |
| 4 | **Edge-case generator** | Tricky inputs in LeetCode format: empty, single element, duplicates, negatives, overflow, worst case | Code + signature (+ problem text later) → `[{ input, why }]`, parsed by *our* input parser before it's shown |
| 5 | **Hidden reference for expected outputs** (decision #20) | The AI writes a brute-force reference **that is never shown**. It's compiled and run locally on the inputs, and **only the expected outputs** are shown, labelled "from AI reference". | Reference code → local compile and run → outputs only |

**Parked (not planned):** divergence finder (step-by-step comparison against a reference would reveal the algorithm), AI visualization suggestions (comment overrides cover it), learning extras such as pattern naming and complexity analysis. Revisit after AI-3.

### 7.3 Context building: the trace slicer

The slicer is the core AI engineering piece: **turn a big trace (up to 10k steps) into a small, accurate prompt.**
- Always include: the user's code (with line numbers), the input, expected vs actual, final state and the error or crash, if any.
- Around a focus step: the full state at that step plus the **diffs** for ±N steps, instead of full snapshots.
- **Iteration and call scopes** for the narrator: the steps from one loop-header hit to the next, or from call to return.
- Whole run: a summary of each variable's timeline (for example `r: 0→1→2…→9`, `seen` grew to 7 keys), loop boundaries and the call/return skeleton.
- Large containers are truncated with an explicit `…(+120 more)`.
- For "find my bug": **bisect**. Send coarse checkpoints first, then zoom in on the suspicious range in a second call. Keep both within the per-request cap.

### 7.4 Safety notes

- **Hidden reference code** (feature 5) is AI-written and **compiled and run locally** under the same limits as user code (timeout, step cap, no network use expected). It is stored only in a temp folder, never shown in the UI and deleted after the run. ❓ Should there be a one-time consent prompt (§11)?
- Hidden-reference outputs are labelled "from AI reference". If the reference itself is wrong, the ❌ could be misleading, so the label must make that clear.
- The pasted code goes only to Anthropic, using the user's own key.
- If the API fails (no key, rate limit, network), show the error, and the non-AI features keep working.

## 8. Architecture

```
┌──────────────────────────── VS Code ─────────────────────────────┐
│  Extension Host (TypeScript)                                      │
│   ├─ Commands / panel management                                  │
│   ├─ Parser: web-tree-sitter (WASM) + tree-sitter-cpp             │
│   ├─ Harness builder (signature + input → main.cpp)               │
│   ├─ Instrumenter (inject TRACE calls, line map, @viz comments)   │
│   ├─ Runner ──spawn──▶ clang++ -std=c++17 … && ./a.out ─▶ trace   │
│   ├─ Trace post-processor (DS detection, pointer inference, diffs)│
│   ├─ AI service                                                   │
│   │   ├─ Claude client: @anthropic-ai/sdk (streaming)             │
│   │   ├─ Key store: SecretStorage (Keychain)                      │
│   │   ├─ Trace slicer / prompt builder                            │
│   │   ├─ Schema validation + spoiler guard                        │
│   │   └─ Hidden reference runner (reuses Runner, outputs only)    │
│   └─ postMessage ⇄ Webview  (no keys or network calls in webview) │
│                                                                   │
│  Webview: React + SVG + shared animation layer                    │
│   ├─ Code pane with line highlight + inputs                       │
│   ├─ Visualization canvas (one animated renderer per DS type)     │
│   ├─ Variable tray (pin / hide)                                   │
│   ├─ Timeline / controls / output / test cases                    │
│   └─ AI panel (streamed answers, tiered reveal, "jump to step")   │
└───────────────────────────────────────────────────────────────────┘
```

**Trace format (draft):**
```json
{
  "steps": [
    {
      "line": 5,
      "event": "line | call | return | crash",
      "stack": [{ "func": "twoSum", "locals": { "i": 1, "nums": {"ref": "0x6000a1"}, "seen": {"ref": "0x6000b2"} } }],
      "heap": {
        "0x6000a1": { "type": "vector<int>", "items": [2,7,11,15] },
        "0x6000b2": { "type": "unordered_map<int,int>", "entries": [[2,0]] }
      },
      "stdout": ""
    }
  ],
  "result": [0, 1],
  "error": null,
  "truncated": false
}
```

**Build notes (macOS only):**
- Ship the `bits/stdc++.h` shim and add its folder with `-I`.
- `web-tree-sitter` is WASM, so there are no native node modules and the `.vsix` installs cleanly on friends' Macs.
- `clang++ -std=c++17 -g -O0`, optionally `-fsanitize=address,undefined`.
- The webview is bundled separately (React + SVG). The extension host bundles `@anthropic-ai/sdk`.
- Claude model: a setting. The default is picked at AI-0 based on how it does on the cost/quality eval set.

## 9. Phased roadmap (basic → complex)

Every phase ends with a **usable extension** and a fixed set of **acceptance problems**. A phase is done when those problems paste, run and **visualize with animations** correctly. Each data-structure phase adds a `viz.hpp` serializer, detection rules (plus `@viz` override names) and an animated renderer. The **AI track (§9.2)** runs alongside.

### 9.1 Visualization track

**Phase 0: Foundations (the end-to-end pipe, primitives only)**
- Extension skeleton and a **webview panel** (React) with a code box, an input box, an optional expected-output box and a ▶ Run button
- Harness generator for `int`, `long long`, `bool`, `double`, `string`, `vector<int>`, generating `main()`
- Instrumenter v0: `TRACE` after each statement, **primitive locals in scope**, `@viz` comment parsing
- `viz.hpp` v0: JSON trace writer, flushed every step. Step cap of 10k, adjustable.
- Runner: compile (C++17), run with a timeout, map **compile errors and crashes** back to the user's lines
- UI v0: highlighted current line, variables panel with **pin/hide**, ⏮ ◀ ▶ ⏭, a timeline slider, output vs expected
- **Animation layer v0:** keyed elements, reversible transitions, snap when scrubbing fast, a speed setting
- **Acceptance:** Fibonacci (iterative), Climbing Stairs, Power of Two, Palindrome Number

**Phase 1: Arrays and strings**
- `vector<T>`, `string`, C arrays as a row of cells. **Pointer inference** (index variables drawn as arrows).
- Animated: pointers slide, cells flash on write, swaps animate, out-of-bounds index shown in red
- **Acceptance:** Reverse String, Move Zeroes, Binary Search, Two Sum II, Container With Most Water

**Phase 2: Hash maps and sets**
- `unordered_map`, `map`, `unordered_set`, `set`, `pair` as a key → value table. Insert, update and erase animate.
- **Multiple test cases** with ✅/❌
- **Acceptance:** Two Sum, Valid Anagram, Contains Duplicate, Group Anagrams

**Phase 3: Sliding window and 2D grids**
- Window detection (`l`/`r`, `left`/`right`, `start`/`end`) as an animated shaded range
- `vector<vector<T>>` as a matrix, with the cell being written and the cells being read highlighted
- **Acceptance:** Longest Substring Without Repeating Characters, Minimum Size Subarray Sum, Number of Islands, Spiral Matrix, Rotate Image

**Phase 4: Stack, queue, deque**
- `stack`, `queue`, `deque` serializers. Push/pop and enqueue/dequeue animations.
- Monotonic-stack view: which elements got popped *because of* the current element
- **Acceptance:** Valid Parentheses, Daily Temperatures, Min Stack, Sliding Window Maximum

**Phase 5: Linked lists (first pointer and heap structures)**
- **Heap model** keyed by address. Pointer markers (`slow`, `fast`, `prev`, `curr`) move, `nullptr` shown.
- `[1,2,3]` parsed into a `ListNode*` chain, `next` relinking animated, cycle-safe serialization
- **Acceptance:** Reverse Linked List, Merge Two Sorted Lists, Linked List Cycle, Remove Nth Node From End, Middle of the Linked List

**Phase 6: Binary trees**
- `[1,null,2,3]` parsed into a `TreeNode*`. Tidy tree layout, animated traversal and visited path.
- First **call stack panel**
- **Acceptance:** Maximum Depth, Invert Binary Tree, Level Order Traversal, Validate BST, Lowest Common Ancestor

**Phase 7: Recursion and backtracking**
- **Recursion tree** from call and return events: calls branch out, returns bubble up, pruned branches greyed out
- Path / choice-list view for backtracking (`push_back` / `pop_back`)
- **Acceptance:** Subsets, Permutations, Combination Sum, N-Queens, Fibonacci (naive recursion)

**Phase 8: Dynamic programming**
- 1D/2D DP table with **dependency arrows**. That needs read tracking on `dp[...]`.
- Memo map view for top-down DP
- **Acceptance:** House Robber, Coin Change, Longest Common Subsequence, Edit Distance, Unique Paths

**Phase 9: Heaps / priority queues**
- `priority_queue` (including custom comparators): tree view plus array view, animated sift-up and sift-down
- **Acceptance:** Kth Largest Element, Top K Frequent Elements, Merge k Sorted Lists, Last Stone Weight

**Phase 10: Graphs**
- Adjacency list, matrix or edge list detection. Force-directed layout, animated BFS/DFS frontier, visited colouring, `Node*` graphs, Dijkstra distance table.
- **Acceptance:** Course Schedule, Number of Provinces, Clone Graph, Network Delay Time, Rotting Oranges

**Phase 11: Advanced and custom structures**
- Generic user-defined `struct`/`class` serialization (generated from the fields with tree-sitter)
- Union-find as a forest, Trie as a character tree, segment tree / BIT
- **Acceptance:** Redundant Connection, Implement Trie, Word Search II, Range Sum Query – Mutable

### 9.2 AI track (Claude, bring your own key, debugging first)

| Step | Delivers | Can start after | Done when |
|---|---|---|---|
| **AI-0: Plumbing** | `@anthropic-ai/sdk` client, "Set Anthropic API key" command (SecretStorage), model and max-token settings, streaming into the AI panel, cost estimate per call, error handling, **spoiler guard** | Phase 0 | A streamed reply works, the key never shows up in settings or the webview, and the spoiler guard removes a planted code block |
| **AI-1: Dry-run narrator + error explainer** | Features **1** and **2**: narrate step, iteration or call, plus compile error and crash explanations, with "jump to step" links. First version of the trace slicer. | Phase 1 | Narrations on the Phase 1 problems cite valid steps and lines and match the real trace |
| **AI-2: Find my bug (tiered)** ⭐ | Feature **3**: 📍 → Why? → Hint, revealed one click at a time, plus the bisecting slicer for long traces | Phase 2 (expected vs actual on multiple tests) | On the buggy eval set it points at the right step and line in most cases (❓ target %), and **never outputs code** |
| **AI-3: Test inputs** | Feature **4** (edge-case generator) + **5** (hidden reference, only outputs shown) | AI-2 | Generated inputs parse, the hidden reference catches a seeded bug, and its code never reaches the UI |

**AI evaluation set:** a folder of *deliberately buggy* solutions (off-by-one, wrong window shrink, missing base case, wrong comparator, null dereference) with known bug lines. It's used to test AI-2, check the spoiler guard and choose the default Claude model.

### 9.3 Cross-cutting tracks (slot in between phases)
- **Debugging aids:** breakpoints → conditional breakpoints → "run until X changes" → watch history → dry-run table (if accepted)
- **Crash forensics:** last good step, ASan/UBSan reports mapped to the user's lines
- **LeetCode URL fetch:** examples + expected outputs + problem text (the problem text also improves the edge-case generator)
- **Distribution** ✅ *(2026-12-11, §27)*: `vsce package` to a `.vsix`, a README for friends (install the Xcode CLT → install the `.vsix` → optionally set an Anthropic key)

## 10. Decision log

| # | Decision | Choice | Why | Date |
|---|---|---|---|---|
| 1 | MVP language | **C++** | The language Harsh solves LeetCode in | 2026-12-07 |
| 2 | Main goal | **Both equally**: debugging aids and good visuals | | 2026-12-07 |
| 3 | Input flow | **Paste code into a dedicated panel** | How Harsh will actually use it | 2026-12-07 |
| 4 | Audience | **Harsh + friends.** Shared repo or `.vsix`; publishing optional | It has to work on their machines with minimal setup | 2026-12-07 |
| 5 | C++ tracer | **Source instrumentation + compile** | Only needs a compiler. Fast. Full time travel. | 2026-12-07 |
| 6 | Platform | **macOS + Apple clang (libc++) only**, for now | Everyone uses a Mac. Only requirement: `xcode-select --install`. | 2026-12-07 |
| 7 | Test input | **Manual paste first, LeetCode URL fetch later** | Simpler and works offline | 2026-12-07 |
| 8 | Build order | **Phased: basic data structures → complex** (§9.1) | Each phase ships something usable | 2026-12-07 |
| 9 | AI | **Included, optional, bring your own key**: each user enters their own key (cloud, not local models), grounded in the real trace | Friends pay for and control their own usage | 2026-12-08 |
| 10 | AI key storage | **VS Code SecretStorage** (Keychain). Never in settings, the repo or the webview. | The repo is shared with friends | 2026-12-08 |
| 11 | AI build order | **Separate AI track (§9.2)** alongside the visualization phases | AI depends on the trace and test-case features | 2026-12-08 |
| 12 | AI provider | **Anthropic (Claude) only** | The only provider needed on day one. No multi-provider abstraction yet. | 2026-12-08 |
| 13 | AI client | **Official `@anthropic-ai/sdk`** | Typed, handles streaming and retries | 2026-12-08 |
| 14 | AI and solutions | **The AI never writes or shows solution or corrected code** | "If AI shows me the correct code then how will I learn": the point is to dry-run and understand your own code | 2026-12-08 |
| 15 | AI focus | **Debugging / dry run first.** Narrator and error explanation, then Find my bug. All AI actions on demand. | Harsh's top priority is seeing what is happening in the code | 2026-12-08 |
| 16 | Bug reveal | **Tiered, user-chosen:** 📍 location → Why? → hint in words. Never code. | The user controls how much help they get | 2026-12-08 |
| 17 | AI cost | **Per-request token cap + estimated cost per call.** No monthly budget. | Simple. Each person watches their own bill. | 2026-12-08 |
| 18 | DS detection | **Auto-detect + `// @viz` comment overrides** | Comments fix wrong guesses | 2026-12-08 |
| 19 | Animation | **Animated from the start** (every renderer ships with transitions) | Harsh's choice. Kept manageable by the shared animation layer (§6.2). | 2026-12-08 |
| 20 | Expected outputs | **The user's own, or a hidden AI brute-force reference** that is run locally, with **only the outputs shown** | Gets expected outputs without revealing a solution | 2026-12-08 |
| 21 | Canvas contents | **All variables + pin/hide** | Nothing is missing by default, and noise can be hidden | 2026-12-08 |
| 22 | C++ standard | **C++17** | Covers LeetCode usage. Fewer instrumenter edge cases. | 2026-12-08 |
| 23 | Step cap | **10,000 by default, adjustable**, with a truncation warning | Enough for example inputs, keeps the UI and AI context light | 2026-12-08 |
| 24 | Webview stack | **React + SVG** | Familiar, easy to style, fine at LeetCode scale | 2026-12-08 |
| 25 | Dry-run table (§11 Q1) | **Yes**: a "Dry-run table" view next to "Visual", rows per step or per loop pass, a column per variable | The non-AI paper dry run; cheap to build | 2026-12-10 |
| 26 | Hidden-reference consent (§11 Q2) | **A one-time consent prompt** before AI-3 first runs AI-written code on the user's Mac | It's code the user didn't write, running locally | 2026-12-10 |
| 27 | Find-my-bug accuracy target (§11 Q3) | **Start at 70%**: the Level 1 location hits the known bug line on 70% of the buggy eval set; raise it once there are real numbers | Harsh: "start with whatever you want" | 2026-12-10 |
| 28 | Default animation speed (§11 Q4) | **Normal stays the default** (350ms); fast, slow and off are in the dropdown, and jumps already snap | Harsh left it to Claude; the current default works | 2026-12-10 |

## 11. Open questions ❓

All the original open questions are answered (decisions #1–#24). New, smaller questions:

1. ✅ **Dry-run table** (§6.4): yes, built (decision #25).
2. ✅ **Hidden reference consent:** a one-time consent prompt (decision #26).
3. ✅ **Find my bug accuracy target:** start at 70% (decision #27).
4. ✅ **Animation speed default:** normal stays (decision #28).

## 12. POC status (2026-12-08)

**Built:** Phase 0 + Phase 1 of §9.1, without AI. Code layout and usage are in `README.md`.

| Piece | Where | Notes |
|---|---|---|
| Instrumenter + harness | `src/instrument.ts` | tree-sitter (WASM). Inserts `viz::step` / `viz::Watch` / `viz::Frame` **on the same lines**, so line numbers match the user's code with no mapping. `for` init variables are hoisted so `i` is visible on the loop header. Lambdas get their own frame. |
| Runtime | `cpp/viz.hpp`, `cpp/shim/bits/stdc++.h` | RAII watchers handle scope automatically, so there's **no scope analysis** in TypeScript. That turned out much simpler than §5 assumed. Serializes primitives, strings, any iterable, pairs, and stack/queue/priority_queue. |
| Runner | `src/runner.ts` | `clang++ -std=c++17` + **libc++ hardening (debug mode)**: out-of-bounds `[]` gives "vector[] index out of bounds" instead of silent garbage. Step cap, timeout, consecutive identical steps merged. |
| Webview | `webview/` | React + SVG. Array/string cells, sliding pointer arrows (red when out of bounds), changed-value flash, call stack frames, pin/hide, timeline, play/speed, ✅/❌ vs expected. |
| Extension | `src/extension.ts` | One command, "LeetCode Visualizer: Open". Settings `leetcodeViz.stepCap` and `leetcodeViz.timeoutMs`. |

**Verified:** `npm run try` passes all 14 samples (Phase 0 and Phase 1 acceptance problems, a lambda/range-for case, plus out-of-bounds, compile-error, infinite-loop and wrong-answer cases). The panel was checked in headless Chrome via `dev/preview.html`, the extension bundle was smoke-tested with a stubbed VS Code API, and the `.vsix` packages cleanly. **Not yet tried inside a real VS Code window.**

**Learned while building**
- Animations use **CSS transitions on keyed SVG elements** rather than a motion library (§6.2). That was enough for sliding pointers and flashes. Revisit when linked-list relinking needs real path animation.
- In new Chromium, `scrollIntoView()` returns a Promise. A React effect that implicitly returns it crashes the webview, so effects must use block bodies.
- web-tree-sitter must be bundled from its CJS build (its ESM build needs `import.meta.url`).

**Known gaps (by design for this POC):** `ListNode`/`TreeNode` inputs (Phase 5/6), maps/sets/2D grids rendered as text only (Phase 2/3), no return-value steps, no AI (AI-0 onward). `switch` bodies with declarations, `goto` and macros are only lightly handled.

**Next step:** try it on real problems, collect what feels wrong, then continue with Phase 2 (hash maps + multiple test cases) and AI-0.

## 13. Phase 2 status (2026-12-08)

**Built:** hash maps, sets, and multiple test cases.

- **Maps and sets** (`map`, `unordered_map`, `set`, `unordered_set`, and the `multi` variants) are tagged in the trace as `{"$map": [[k, v], …]}` or `{"$set": […]}`, with `"unordered": true` where it applies, so the UI can tell them apart from arrays.
- **Map view:** a key → value table. **Set view:** a row of cells. Entries are keyed by their key, so rows **slide** when an insert shifts them. Added entries flash, updated values flash, and erased entries stay for one step **crossed out in red**. Unordered containers are **sorted by key** so a rehash doesn't make rows jump.
- **Multiple test cases:** one per line (`nums = [...], target = 9`), or LeetCode's one-value-per-line format. A leading `Input:` is ignored. Expected outputs go one line per case. The code is **compiled once** and each case runs as its own process with its own trace. Each case gets a ✅/❌/⚠️ tab, and **the first failing case opens automatically**.
- **Acceptance:** Two Sum (3 cases), Valid Anagram (with `erase`), Contains Duplicate, Group Anagrams, Contains Duplicate II (set window with `erase`), plus a LeetCode line-format sample. All 20 samples pass `npm run try`, and the panel was checked in headless Chrome.

**Known gaps:**
- Problems that accept answers in **any order** (Group Anagrams with `unordered_map`, for example) can show ❌ for a correct answer, because the comparison is exact.
- Maps don't yet highlight which key was *looked up* (`count`/`find`); that needs read tracking, like the DP dependency arrows in Phase 8.
- `pair` is shown as two cells.


## 14. Phase 3 status (2026-12-08)

**Built:** sliding windows and 2D grids.

- **Window shading** between paired index variables: `l`/`r`, `left`/`right`, `lo`/`hi`, `low`/`high`, `start`/`end`. It slides and resizes as they move and disappears when the window is empty (`lo > hi`). `// @viz window(arr: a, b)` overrides the pairing. Binary search now shades the search space.
- **Better pointer guessing:** a variable compared with or set from `arr.size()` (`hi = nums.size() - 1`, `r < s.size()`) counts as a pointer on `arr`, even if it's never used as `arr[...]`. Previously binary search showed only `mid`.
- **Grid view** for `vector<vector<T>>`: row and column numbers, changed cells flash, `true` cells tinted. Every `grid[r][c]` index pair in the code becomes a **cursor box** that slides around the grid. `matrix[i][j]` and `matrix[j][i]` give two cursors.
- **Out-of-bounds indexes** are grey and dashed by default (`i == n` at the end of a loop is normal) and **red only on the step where the run crashed**.
- **Acceptance:** Longest Substring Without Repeating Characters, Minimum Size Subarray Sum, Number of Islands (recursive DFS), Spiral Matrix, Rotate Image. All 25 samples pass, and the panel was checked in headless Chrome.

**Known gaps:**
- **"Cells being read"** (§9.1) is approximated by the cursors, i.e. where the current indexes point. Real read tracking comes with the DP dependency arrows in Phase 8.
- **In deep recursion** (DFS on a grid), every frame shows the full grid, which takes a lot of vertical space. Collapsing inactive frames belongs with the call-stack work in Phase 6/7.
- Windows are inclusive (`[l, r]`); half-open windows (`[l, r)`) are shaded one cell too wide.
- 3D containers are shown as text.

## 15. Phase 4 status (2026-12-08)

**Built:** stacks, queues, deques, monotonic stacks, and design problems.

- **Tagged in the trace:** `{"$stack": [bottom…top]}`, `{"$queue": [front…back]}`, `{"$deque": […]}`, and `{"$heap": […]}` for `priority_queue` (drawn as its array until Phase 9).
- **Stack view:** a vertical column with `top`. Pushes drop in; popped elements stay one step as ghosts lifting out. **Queue/deque view:** a horizontal lane with `front`/`back`. Each step is matched against the previous one (what was removed at the front or back, what was added), so dequeued elements slide out of the front.
- **Hand-rolled stacks:** a `vector`/`string` used with `push_back` + `pop_back` and never indexed is drawn as a stack. Overrides: `// @viz stack(x)` / `queue(x)` / `array(x)`.
- **Monotonic stack view:** when a container holds indexes into an array (`temps[st.top()]`, or `int j = st.top(); … temps[j]`), each element shows `arr[x]`, and the array tints the indexes on the stack and outlines in red the ones **popped because of the current element**.
- **Design problems** (decided here because Min Stack is an acceptance problem): if there is no `class Solution`, the input is LeetCode's two lines (operations + arguments). Each operation produces one output, giving `[null,null,-3,…]`. **Class member variables are watched in every method** (marked `· member`), for `Solution` classes too.
- **Safety:** each variable is capped at 1,500 serialized elements per step, so a big `dp` table can't flood the trace.
- **Fix:** `int n = arr.size()` is a length, not an index. Only `size() - …` or a comparison makes a pointer (Daily Temperatures showed a stray `n=8` arrow).
- **Dev:** `dev/preview.html?…&speed=off` gives screenshots of the settled state (headless Chrome doesn't advance CSS animations).
- **Acceptance:** Valid Parentheses, Daily Temperatures, Min Stack (design), Sliding Window Maximum (deque of indexes), plus RecentCounter (design + queue) and Remove Adjacent Duplicates (string used as a stack). All 31 samples pass.
- **Starter example:** Daily Temperatures.

**Known gaps:**
- The queue/deque match is a heuristic. With repeated values, an ambiguous step can be animated as a removal from the other end.
- In design problems, steps exist only inside method calls, so there is nothing to see between operations.
- Out-of-class method definitions (`int Foo::bar() {…}`) don't get member watches.

## 16. Phase 5 status (2026-12-08)

**Built:** linked lists, with the first heap model.

- **Heap model:** any struct with `val` + `next` counts as a list node (LeetCode's `ListNode` or the user's own, detected structurally, so a definition pasted after our header works). A pointer to one is written as `{"$ptr": "0x…"}`, and each step carries a `heap` of every node reachable from the variables, by address, safe against cycles and capped at 300 nodes. A node *object* (`ListNode dummy(0);`) is shown as a pointer to itself.
- **Crash safety:**
  - A pointer is only followed if it points into the stack or a live heap block (`malloc_zone_from_ptr`), so an uninitialized pointer shows as "invalid" instead of crashing the run.
  - `delete` doesn't free memory during a run, so a pointer to a deleted node stays drawable.
- **Input/output:** `head = [1,2,3]` builds a real chain. LeetCode's `pos = k` (named input only) links the tail back for cycle problems. A returned `ListNode*` prints as `[…]`.
- **List view:**
  - **Node positions are fixed for the whole test case**: computed once, following `next` from the variables in order, with new rows for new chains. Relinking therefore shows as **arrows morphing** (`d` transitions) instead of nodes jumping.
  - Backward arrows (reversal, cycles) curve under the row.
  - The innermost frame's pointer variables are labels above their node, and `nullptr` points at a `∅` slot.
  - In the variable list, a pointer shows as `→ node 3`.
- **Acceptance:** Reverse Linked List, Merge Two Sorted Lists (stack-allocated `dummy`), Linked List Cycle (`pos`), Remove Nth Node From End (with `delete`), Middle of the Linked List, plus a user-defined `ListNode`. All 37 samples pass, and the panel was checked in headless Chrome.
- **Starter example:** Reverse Linked List.

**Known gaps:**
- Only the innermost frame's pointers get labels (recursive solutions show other frames' pointers in their variable lists).
- A deleted node stays drawn, without a "deleted" mark.
- Lists that are rebuilt with new nodes keep growing to the right, because positions are never reused.
- `Node` with `random`/`child` pointers comes with Phase 11's custom structs; trees (`left`/`right`) come in Phase 6.

## 17. Phase 6 status (2026-12-08)

**Built:** binary trees and the call stack panel.

- **Tree nodes** (`val` + `left` + `right`, LeetCode's `TreeNode` or the user's own) join the same heap model as list nodes. A returned tree prints in LeetCode's level order, with trailing nulls dropped.
- **Inputs:** `root = [3,9,20,null,null,15,7]` builds a real tree. For a later `TreeNode*` parameter given as a number (LCA's `p = 5, q = 1`), the harness finds the node with that value in the first tree. In that case a returned `TreeNode*` prints as the node's value, as LeetCode does.
- **Tree view:** laid out **again each step** (in-order position for x, depth for y), so when Invert swaps children, **subtrees slide** to their new side and edges morph. Highlights:
  - **current node:** pointed at by the innermost call's pointers
  - **recursion path:** pointed at by outer calls, dashed
  - **visited:** pointed at by the innermost call at any earlier step, tinted
  - pointer variables as labels, null ones at a `∅` slot
- **Pointers split by kind:** list pointers go to the list view and tree pointers to the tree view. A null pointer is classified by its type.
- **Containers of node pointers** (the BFS `queue<TreeNode*>`) show node values (`→9`) through a heap context.
- **Call stack panel:** a breadcrumb of active calls with their first arguments (`maxDepth(root→20)`). **Only the innermost call is expanded**; outer calls are one-line rows that open on click. This also fixes the Phase 3 gap where deep recursion (Number of Islands) repeated the whole grid in every frame.
- **Acceptance:** Maximum Depth, Invert Binary Tree, Level Order Traversal, Validate BST, Lowest Common Ancestor. All 42 samples pass, and the panel was checked in headless Chrome.
- **Starter example:** Invert Binary Tree.

**Known gaps:**
- Layout is in-order spacing, not Reingold–Tilford, so wide trees get wide (fine for LeetCode sizes).
- "Visited" means "the innermost call pointed at it", which fits recursion; an iterative traversal using an explicit stack shows visits only through its pointer variables.
- A tree built bottom-up (Build Tree from Preorder/Inorder) appears as separate small trees until they're linked.

## 18. Known gaps backlog (living list)

Every limitation found so far, in one place, so nothing depends on chat history. **Status:** 🔴 open · 🟡 planned for a specific phase · ✅ resolved (kept for history). **From:** the phase in which it was found.

### Phase checklist (done at the end of every phase)
1. Acceptance samples in `samples/` pass with `npm run try` (all older ones too).
2. The panel was checked in headless Chrome (`dev/preview.html?autorun&speed=off&step=N`).
3. **Starter example** (`DEFAULT_*` in `webview/index.tsx`) replaced with one that shows the new phase, and verified.
4. README updated. Phase status section added here.
5. **New gaps added to this backlog**, and fixed ones marked ✅.
6. Committed only after Harsh has tested and says so.

### Open
| # | Gap | From | Status / plan |
|---|---|---|---|
| G1 | No edge-case generator or hidden reference yet | Plan | 🟡 AI-3; AI-0 to AI-2 done |
| G2 | `switch` bodies with declarations, `goto`, and macros are only lightly instrumented | POC | 🔴 open |
| G3 | Answers accepted "in any order" (Group Anagrams with `unordered_map`, Subsets, Permutations) can show ❌ for a correct answer, because the comparison is exact | P2 | 🔴 open: needs an "any order" toggle or per-problem comparison |
| G6 | `pair` is shown as two plain cells | P2 | 🔴 open (small) |
| G7 | Windows are inclusive `[l, r]`; a half-open `[l, r)` window is shaded one cell too wide | P3 | 🔴 open: could infer from `r - l` vs `r - l + 1`, or `// @viz window` |
| G8 | 3D+ containers are shown as text | P3 | 🔴 open |
| G9 | Swaps in arrays flash both cells instead of animating the values moving past each other | P1 | 🔴 open |
| G10 | Queue/deque diff is a heuristic: with repeated values, an ambiguous step can animate the removal at the wrong end | P4 | 🔴 open |
| G11 | Design problems: steps exist only inside method calls, so nothing is shown between operations, and the current operation isn't labeled | P4 | 🔴 open |
| G12 | Out-of-class method definitions (`int Foo::bar() {…}`) get no member watches | P4 | 🔴 open |
| G14 | Only the innermost frame's pointers get labels in the list view (recursive list solutions) | P5 | 🔴 open |
| G15 | A deleted node stays drawn with no "deleted" mark (`delete` is a no-op during runs) | P5 | 🔴 open: could record deleted addresses in the runtime |
| G16 | Lists rebuilt with new nodes keep growing to the right (positions are never reused) | P5 | 🔴 open |
| G17 | Merge-style problems: arrows between rows cross and get busy | P5 | 🔴 open: smarter row ordering |
| G18 | Nodes that are static/global, or live inside a container (`vector<ListNode> pool`), aren't followed (the readable-pointer check only accepts stack + heap-block starts) | P5 | 🔴 open |
| G19 | LeetCode's `pos` for cycles works with `name = value` input only, not one-value-per-line | P5 | 🔴 open (small) |
| G21 | Tree layout uses in-order spacing (wide trees get wide), not Reingold–Tilford | P6 | 🔴 open (fine at LeetCode sizes) |
| G22 | "Visited" tree nodes = those the innermost call pointed at, so iterative traversals with an explicit stack show only what their pointer variables touched | P6 | 🔴 open |
| G23 | A tree built bottom-up (Build Tree from Preorder/Inorder) shows as separate small trees until linked | P6 | 🔴 open |
| G25 | Uninitialized non-pointer locals show garbage values (reading them is UB anyway) | POC | 🔴 open: could mark "uninitialized" until first assignment |
| G26 | Open questions in §11 (dry-run table, hidden-reference consent, Find-my-bug accuracy target, default animation speed) | Plan | 🔴 open: decide when AI / debugging aids start |
| G27 | `return x;` is wrapped as `return viz::ret(L, (x));`, which returns a reference to `x`, so the function's return copies instead of moving. A move-only local (`unique_ptr`) would fail to compile | P7 | 🔴 open (rare in LeetCode): skip wrapping when the return type isn't copyable, or wrap with a move |
| G28 | Recursion tree layout is fixed per test case and grows wide for big trees. Above 400 calls only the current path and its direct calls are shown | P7 | 🔴 open: collapse finished subtrees, zoom |
| G29 | Recursion tree labels hide arguments passed by non-const reference (shared state) unless they are a detected path; a reference param that really is the per-call state is hidden | P7 | 🔴 open: `// @viz` override for tree labels |
| G31 | `scrollIntoView` on the current recursion-tree node can also scroll the outer canvas while stepping | P7 | 🔴 open: scroll only the tree's own container |
| G32 | Reads are logged by **variable name** and shown only in the innermost frame. A same-named variable in an outer frame, or an alias (`auto& row = grid[i]; row[j]`), isn't linked to the real container | P8 | 🔴 open |
| G33 | Read tracking covers `a[i]`, `a[i][j]`, `.count/.find/.at`; 3D+ subscripts, iterators, range-for over a container, and `.front()/.back()` reads aren't tracked. Capped at 64 accesses per step | P8 | 🔴 open |
| G34 | Dependency arrows appear only when exactly one cell of that array/grid changed in the step, and only within the same variable; reads from other arrays are outlined, not connected by arrows | P8 | 🔴 open: cross-variable arrows |
| G35 | Index pointers understand `name` and `name ± k` only; other index expressions (`lo + (hi - lo) / 2`, `n - i - 1`) still put an arrow at each identifier's own value | P8 | 🔴 open |
| G36 | "memo hit" is a heuristic: a call that returned within 3 steps after reading a variable named like memo/dp/cache | P8 | 🔴 open |
| G37 | `vector<int> cnt(128); cnt[c]` with a `char` index logs the read as a character, so it isn't matched to the cell | P8 | 🔴 open (small) |
| G38 | Heap animation matches elements **by value** between steps: with duplicates an element may slide from a different slot than it really came from, and each push/pop is one library call, so the individual sift swaps aren't recorded, only start → end | P9 | 🔴 open |
| G39 | Comparators (two-argument single-`return` lambdas, `operator()` of structs) aren't traced at all, so a bug inside a comparator can't be stepped through | P9 | 🔴 open: a toggle / `// @viz trace` to include them |
| G40 | Heaps built by hand on a vector (`make_heap` / `push_heap` / `pop_heap`) are drawn as plain arrays | P9 | 🔴 open |
| G41 | The heap tree is drawn up to 63 elements; bigger heaps show the array only | P9 | 🔴 open (fine at LeetCode sizes) |
| G42 | Graph detection relies on variable names (`adj`, `graph`, `g`, `edges`, `prerequisites`, `times`, `isConnected`, `matrix`, …) plus value shape; a graph in a differently named variable isn't drawn | P10 | 🔴 open: `// @viz graph(x)` override |
| G43 | Graph state is guessed by names too: visited (`visited` / `seen` / `state` / `color`…), badges (`dist` / `indegree` / `parent`…), current (`node` / `u` / `cur` / `course`…), neighbor (`v` / `next` / `nei`…); other names aren't picked up | P10 | 🔴 open: overrides |
| G44 | Frontier pairs are read as `(dist, node)` in a heap and `(node, …)` in a queue / stack; other layouts mark the wrong element | P10 | 🔴 open |
| G45 | Graph layout is computed once from the fullest version of the graph; very large graphs (60+ nodes) get cramped | P10 | 🔴 open (fine at LeetCode sizes) |
| G46 | Out-of-bounds grid cursor labels (`nr,nc=0,-1`) overlap neighbouring cells | P10 | 🔴 open (small) |
| G47 | A struct field pointing to a struct declared **later** in the code (`struct A { B* b; }; struct B {…};`) prints as a raw address: when A's printer is compiled, B is still incomplete | P11 | 🔴 open (rare) |
| G48 | Bit-fields and static members aren't printed; an anonymous struct/union member prints as `‹unprintable›` | P11 | 🔴 open (rare) |
| G49 | List / tree / graph nodes print only their links and `val`: other fields of the user's own node (LRU Cache's `key` in a `DLinkedNode`) aren't shown | P11 | 🔴 open: print the remaining simple fields under the node |
| G50 | `Node` with `left` + `right` + `next` (Populating Next Right Pointers) is drawn as a plain tree without its `next` links, and a `Node*` input is assumed to be a graph / random list / multilevel list (no input builder for it) | P11 | 🔴 open |
| G51 | Union-find is found by `p[x] == x` / `x != p[x]` in a find-like function (or on a parent-like name). Size-encoded DSUs (`parent[x] < 0` for roots) need `// @viz forest(parent)`. Index 0 of a 1-indexed DSU is drawn as a lonely root | P11 | 🔴 open |
| G52 | Segment tree ranges come from an `l, r`-like pair next to the node index, so iterative (bottom-up) trees show `#i` instead. A node the run never reads or changes is hidden (an all-zero part of a tree that's never touched) | P11 | 🔴 open (fine for the usual recursive tree) |
| G53 | Fenwick trees: only the coverage bars (touched ones lit); the 0-indexed variant (`i | (i + 1)`, `(i & (i + 1)) - 1`) isn't detected | P11 | 🔴 open: `// @viz fenwick(x)` works for the bars |
| G54 | Struct nodes that don't form a tree (a node with two incoming links) get a force layout recomputed every step, so nodes can jump while stepping | P11 | 🔴 open: lay out once per case, like graphs |
| G55 | Tries built on index arrays (`int trie[N][26]`, `vector<array<int, 26>>`) are drawn as grids, not as a trie | P11 | 🔴 open |
| G56 | List view: `random` arcs and pointer labels share the space above a row and can overlap; after flattening a multilevel list, the `next` arrows between rows get busy (positions stay fixed for the run) | P11 | 🔴 open (small) |
| G57 | The spoiler guard is a heuristic: a whole statement inside an inline `code` span in a sentence, a statement without its `;`, or code described in words ("set best to the max of best and cur") gets through. Fenced blocks and statement lines are caught | AI-0 | 🔴 open: tighten with the AI-2 eval set (planted-code cases) |
| G58 | "Ask Claude" has no memory: each question starts fresh, without the earlier questions and answers. (Since AI-1 it does see the run: the state at the current step and the 5 steps before it.) | AI-0 | 🔴 open |
| G59 | The cost shown is an estimate from list prices for the four models in the setting; a reply served by a refusal fallback is billed at the fallback model's rates. There's no running total or monthly budget | AI-0 | 🔴 open |
| G60 | Credentials: a key saved with the command, or `ANTHROPIC_API_KEY` in VS Code's environment. An `ant auth login` profile isn't used | AI-0 | 🔴 open (small) |
| G61 | The default model (Claude Opus 5.5) was picked without measuring; the eval set exists since AI-2 (`npm run bug-eval -- --live`, `VIZ_MODEL=` to compare models) but hasn't been run: it bills the API | AI-0 | 🟡 run the eval with Harsh's key |
| G62 | "This iteration" is the innermost loop around the current line, in the current call. A `for` loop's increment (`i++`) has no step of its own, so its change shows on the body's last step; a do-while's passes are split at its condition line | AI-1 | 🔴 open (small) |
| G63 | Narration scopes over 80 steps are shortened in the middle (the first 45 and last 30 steps, plus each simple variable's values over the range): "this call" on a deep recursion loses the middle. (Find my bug bisects since AI-2; narration doesn't) | AI-1 | 🔴 open |
| G64 | Every `[step N]` that exists in the case becomes a link; a narration citing a step outside its scope, or the wrong line, isn't flagged in the panel (only `npm run narrate-check -- --live` checks that) | AI-1 | 🔴 open |
| G65 | Compile errors are explained from clang's text, cut at 6000 characters. Clang quotes the instrumented source, so `viz::` calls show up in it; the prompt tells Claude to ignore them | AI-1 | 🔴 open (small) |
| G67 | Find my bug names one line. When a bug is two lines together (Two Sum inserting into `seen` before looking up the complement), it picks one; the eval counts any of the bug's lines | AI-2 | 🔴 open |
| G68 | Bisecting picks one range from 40 evenly spaced checkpoints, with no second round: a bug whose effect shows only between checkpoints, or far from where it starts, can be missed | AI-2 | 🔴 open: a second zoom round when the detailed range shows nothing wrong |
| G69 | The eval set is small (12 bugs, one test case each) and scores only the line; the why / hint are read by eye. Accuracy hasn't been measured yet (it bills the API) | AI-2 | 🔴 open: grow the set, grade why / hint |
| G70 | macOS only: the runtime uses Apple's `malloc_zone_from_ptr` and `pthread_get_stackaddr_np`, and the setup assumes Apple clang. On Linux / Windows, Run says "Only macOS is supported for now" (the listing says macOS too) | Dist | 🔴 open: Linux needs `malloc_usable_size`-style checks and the stack bounds from `pthread_getattr_np` |
| G71 | Publishing is a manual `.vsix` upload on the Marketplace manage page (Azure DevOps PATs were retired on 2026-12-01). No source repo yet, so no `repository` link, no Trusted Publishing from GitHub Actions, and no Open VSX listing (Cursor / VSCodium) | Dist | 🟡 Harsh creates the publisher and uploads; automate once the code is on GitHub |
| G72 | `long long` values beyond 2^53 (about 9·10^15) are shown rounded, because the trace is parsed into JavaScript numbers: `LLONG_MIN` shows as `-9223372036854776000` (Validate BST's bounds) | P0 | 🔴 open: write big integers as strings in the trace, or name `LLONG_MIN` / `LLONG_MAX` |
| G66 | Dry-run table: only the current call's own steps (a callee's steps aren't rows; switch to a step inside it to see its table). Arrays longer than 16, grids, maps and containers stay one shortened column (full value on hover); up to 400 rows around the current one are shown | Table | 🔴 open |

### Resolved
| # | Gap | From | Fixed in |
|---|---|---|---|
| R1 | `ListNode`/`TreeNode` inputs not supported | POC | ✅ P5 / P6 |
| R2 | Maps, sets, 2D grids shown only as text | POC | ✅ P2 / P3 |
| R3 | Out-of-bounds index drawn red even at a normal loop exit | P3 | ✅ P3 (red only on the crash step) |
| R4 | `int n = arr.size()` drawn as a stray pointer past the end | P4 | ✅ P4 |
| R5 | Deep recursion repeated the whole grid in every frame | P3 | ✅ P6 (collapsible outer frames + call-stack breadcrumb) |
| R6 | Panel's starter example stayed on an old phase, so a new phase looked unloaded | P3 | ✅ starter example updated every phase (checklist item 3) |
| R7 | Binary search showed only `mid` (not `lo`/`hi`) | P1 | ✅ P3 (pointers linked via `arr.size()` + window pairs) |
| R8 | A pointer to a deleted node could crash the visualizer | P5 | ✅ P5 (no-op `delete` + readable-pointer check) |
| R9 | No step showed a function's return value (was G24) | POC | ✅ P7 (`viz::ret` return steps, `↩ returns` badge, return values in the recursion tree) |
| R10 | Recursion tree hard to read in Harsh's theme: labels cut off (one fixed box width capped at 190px, char width guessed as 7.8px) and edges/borders at 30–55% opacity nearly invisible on dark-blue themes | P7 (Harsh's test) | ✅ P7: each box sized to its full label, text measured with the real editor font (canvas `measureText`, used for all cell sizing), subtree-width layout so boxes never overlap, solid theme colours instead of low opacity |
| R11 | Map lookups weren't highlighted (was G4) | P2 | ✅ P8: looked-up keys outlined; misses shown as `not found` rows |
| R12 | No real read tracking, "cells read" approximated by cursors (was G5) | P3 | ✅ P8: `viz::ix/ixr/jx` access log, read outlines, dependency arrows |
| R13 | Memo hits looked like ordinary calls in the recursion tree (was G30) | P7 | ✅ P8: `memo hit` mark |
| R14 | `text2[j - 1]` drew the pointer at `j` (one past) instead of `j - 1` | P1 | ✅ P8: `name ± k` index pointers labelled `j-1` |
| R15 | With animation off, the cell written in a step wasn't marked at all | P8 | ✅ P8: a solid outline on changed cells for the whole step |
| R16 | `priority_queue` was drawn as its flat heap array (was G13) | P4 | ✅ P9: tree + array view with sift animation |
| R17 | Arrays/grids holding node pointers were outlined as "changed" on every step (pointer cells are objects; compared by identity) | P9 | ✅ P9: cells compared by value |
| R18 | Comparator lambdas / `operator()` produced a step and a frame for every comparison during `sort` / heap operations | P0 | ✅ P9: comparators not traced (see G39) |
| R19 | Graphs weren't drawn at all, including `Node*` with `neighbors` (part of G20) | P5 | ✅ P10: graph section for adjacency lists / matrices / edge lists / `Node*` graphs |
| R20 | `T x(name);` (e.g. `vector<vector<int>> adj(numCourses);`) was never watched: C++'s "most vexing parse" makes it look like a function declaration. Present since P0 | P0 | ✅ P10: a local "declaration" whose parameters are bare names is treated as a construction |
| R21 | Returned node pointers showed as addresses (`→@ec00`) in the recursion tree and as raw JSON in the `↩ returns` badge | P7 | ✅ P10: resolved to the node's value through the heap |
| R22 | `Node` with `random` / `child` pointers (Copy List with Random Pointer, Flatten a Multilevel List) wasn't drawn or accepted as input (was G20) | P5 | ✅ P11: `random` arcs, `child` links, `prev` arrows; LeetCode's input formats and output for both |
| R23 | The method to call was the first public one, so a public helper written first (`find` before `findRedundantConnection`) was called instead | P0 | ✅ P11: a public method no other method calls |
| R24 | Design problems: with an overloaded method (a private recursive `update(node, l, r, …)` and the public `update(i, val)`), an operation could call the private one | P4 | ✅ P11: public overloads win |
| R25 | Array cells were a fixed 44px wide, so longer values (words in a `vector<string>`, struct cells) spilled out of their cell | P1 | ✅ P11: cells as wide as the widest value (up to 140px) |
| R26 | Pointer labels and highlights used the theme's `focusBorder` colour, which some themes (Harsh's dark blue) make dark navy, so labels like `root, node` nearly vanished | P1 (Harsh's test) | ✅ P11: the accent is the theme's link colour (always readable on the background), with a background halo behind struct-node labels |

## 19. Phase 7 status (2026-12-08)

**Built:** recursion trees, return values, and backtracking paths.

- **Runtime:** every call gets a unique id (written in each step's stack), and `return expr;` is instrumented as `return viz::ret(L, (expr));`, which writes a step with `"ret": value`. Braced returns (`return {a, b};`) only get the step before them.
- **Recursion tree** (shown when a function appears inside itself on the stack): built from the call ids over the whole test case, so positions are fixed. Leaves are ordered left to right with parents centred. Nodes show arguments at entry. Recursive calls show **only the arguments that changed** from their parent (`(start=2, path=[1,2])`), and arguments passed by reference that are shared state (`nums`, `result`) are hidden. A call with no arguments (a lambda recursing through captures) shows the backtracking path instead. **Return values appear under a call once it returns.** The current path is highlighted, finished calls are greyed, immediate returns (base cases / pruned branches) are dashed, and the current node scrolls into view. **Non-recursive helper calls** (N-Queens' `safe`) are left out. Above 400 calls, only the current path and its direct calls are shown.
- **Return badge:** the active frame shows `↩ returns X` on its return step.
- **Backtracking path:** a stack-like vector/string pushed and popped inside a recursive function (or a generic lambda recursing through `self`) is kind `path`, drawn as a horizontal lane that grows and shrinks. Override: `// @viz path(x)`.
- **Boards:** a `vector<string>` with equal-length rows is drawn as a character grid, so N-Queens' `board[row][col]` gets a cursor.
- **Call summaries:** short arrays in full (`path=[1,2]`), long ones as a length (`board=[4]`). A generic lambda's `self` is hidden.
- **Dev fix:** `dev/preview.html?speed=off` now waits for React's first render.
- **Acceptance:** naive Fibonacci, Subsets, Permutations (generic lambda + `self`), Combination Sum, N-Queens. All 47 samples pass, and the panel was checked in headless Chrome.
- **Starter example:** Subsets.
- **Backlog:** G24 resolved (now R9); new gaps G27–G31 added to §18.
- **After Harsh's test:** the recursion tree was hard to read in his theme (cut-off labels, faint edges). Fixed as R10: per-box widths, real font measurement, subtree layout, solid colours. Checked in a dark-blue theme with Courier New.

## 20. Phase 8 status (2026-12-09)

**Built:** dynamic programming views: read tracking, dependency arrows, lookups, memo hits.

- **Runtime read log:** the instrumenter wraps `arr[i]` as `arr[viz::ix("arr", i)]`, `grid[i][j]` as `grid[viz::ixr(i)][viz::jx("grid", j)]` (C++17 evaluates `a` before `b` in `a[b]`, so the row is known when the column arrives), and the argument of `m.count/find/at(k)` as `viz::ix("m", k)`. Each wrapper logs the index/key and returns it unchanged; the log is written with the next step as `"acc"`. Braced keys and `for` initializers (which are moved) are skipped. Keys are serialized with `open_memstream`.
- **UI:**
  - **Reads:** a cell or key read since the previous step is outlined in green.
  - **Writes:** a changed cell gets a solid outline for the whole step, as well as the flash.
  - **Dependency arrows:** when exactly one cell of an array/grid changed, arrows go to it from the other cells of the same variable that were read. They arc above arrays and run straight inside grids.
  - **Lookups:** a map/set lookup that misses shows as a dashed `not found` row.
  - Reads are shown for the innermost frame only.
- **Memo hits:** a recursion-tree call that returned within 3 steps after reading a memo/dp/cache variable is marked `memo hit`.
- **Offset pointers:** `text2[j - 1]` gives a pointer `j-1` at the right cell, instead of an arrow at `j`.
- **Acceptance:** House Robber, Coin Change, Longest Common Subsequence, Edit Distance, Unique Paths, memoized Climbing Stairs. All 53 samples pass (read tracking wraps every subscript in every older sample too), and the panel was checked in headless Chrome with a dark-blue theme.
- **Starter example:** Longest Common Subsequence.
- **Backlog:** G4, G5, G30 resolved (R11–R13), plus R14 and R15. New gaps G32–G37.

## 21. Phase 9 status (2026-12-09)

**Built:** heaps / priority queues.

- **Heap view** for `{"$heap": […]}` (any `priority_queue`, any comparator): the complete binary tree (root labelled `top`; edges to slots that were just emptied are dashed) above the array with indexes.
- **Sift animation:** elements are matched with the previous step by value (the same value nearest to each slot). A pushed element starts from the slot `push_back` put it in (the end); a popped one stays one step as a ghost lifting off. Each element slides from its previous slot to its new one in both the tree and the array (`heap-move` keyframes with per-element `--dx/--dy`), and moved elements are outlined.
- **Node pointers in heaps** (Merge k Sorted Lists) show node values (`→2`) through the heap context, next to the linked-list view.
- **Inputs:** `vector<ListNode*>` / `vector<TreeNode*>` parameters (`lists = [[1,4,5],[1,3,4],[2,6]]`) build real lists / trees per element.
- **Comparators not traced:** a two-parameter lambda whose body is a single `return`, and `operator()` definitions, get no frame and no steps. Before this, `sort` / heap operations produced a step per comparison.
- **Fix:** cells holding pointer objects were "changed" every step (identity comparison); now compared by value.
- **Acceptance:** Kth Largest Element (min-heap with `greater<int>`), Top K Frequent Elements (heap of pairs), Merge k Sorted Lists (comparator struct + node pointers), Last Stone Weight (max-heap), plus Merge Intervals (sort with a comparator lambda). All 58 samples pass, and the panel was checked in headless Chrome with a dark-blue theme.
- **Starter example:** Last Stone Weight.
- **Backlog:** G13 resolved (R16), plus R17 and R18. New gaps G38–G41.

## 22. Phase 10 status (2026-12-09)

**Built:** graphs.

- **Detection** (in the webview, from the traced values; new module `webview/graph.tsx`):
  - an adjacency list (`vector<vector<int>>`, weighted `vector<vector<pair<int,int>>>`, or `unordered_map<int, vector<int>>`) in a variable named like `adj` / `graph` / `g` / `neighbors`
  - an adjacency matrix (square, 0/1) named like `isConnected` / `matrix`
  - an edge list (rows of 2 or 3) named like `edges` / `prerequisites` / `times` / `connections`
  - **`Node*` graphs** (structs with `val` + `neighbors`) through the heap model

  Priority: adjacency list > matrix > edge list. The graph is read from the step where that variable had the most edges. Undirected graphs (every edge has its reverse) are drawn without arrows. An unused node 0 in a 1-indexed graph is dropped.
- **Layout:** deterministic force-directed (Fruchterman–Reingold from a circle), once per test case, so nodes never move while stepping.
- **Per-step state:**
  - **current node:** `node` / `u` / `cur` / `course` / `city` …, or the node parameter of a recursive DFS
  - **neighbor:** `v` / `next` / `nei` …, with the edge from the current node highlighted
  - **frontier:** nodes in any queue / stack / deque / heap; pairs read as `(dist, node)` in heaps and `(node, …)` otherwise
  - **visited:** `visited` / `seen` arrays and sets; `state` / `color` arrays as in-progress vs done; for `Node*` graphs, the keys of a map like Clone Graph's `copies`
  - **badges:** up to two node-indexed arrays like `dist` / `indegree` / `parent`, with `∞` for `INT_MAX`

  A legend line says which variable drives what.
- **Grid BFS:** cells currently in a queue / stack of `(row, col)` pairs get a frontier ring (Rotting Oranges).
- **Runtime / harness:** graph nodes in the heap model; `Node` is defined only when the code uses it without defining it (`VIZ_DEFINE_GRAPH_NODE`); a `Node*` parameter is built from `adjList` (1-indexed values; LeetCode's `adjList =` label is accepted for a parameter named `node`); a returned `Node*` prints LeetCode's adjacency list.
- **Fixes:**
  - R20: `T x(name);` was never watched ("most vexing parse"), since P0.
  - R21: returned node pointers now show the node's value in the recursion tree and the `↩ returns` badge.
- **Acceptance:** Course Schedule (Kahn's BFS), Number of Provinces (matrix + DFS), Clone Graph (`Node*` + memo map), Network Delay Time (weighted adjacency + Dijkstra), Rotting Oranges (grid BFS). All 63 samples pass, and the panel was checked in headless Chrome with a dark-blue theme.
- **Starter example:** Course Schedule.
- **Backlog:** R19–R21 added; G20 narrowed to `random` / `child` pointers (Phase 11). New gaps G42–G46.
---

## 23. Phase 11 status (2026-12-10)

**Built:** custom structs, tries, union-find, segment trees, Fenwick trees, and the last linked-list variants. This completes the visualization track (§9.1).

- **Struct printing:** C++17 has no reflection, so the instrumenter adds `public: void viz_fields(viz::Fields& s) const { s.type("Edge"); s("cost", cost); … }` to every struct/class in the pasted code (except `Solution`), on the closing brace's line. `viz.hpp` uses it:
  - a struct value is written as `{"$struct": "Edge", "f": {…}}`
  - a pointer to one joins the heap model like a list node
  - static members and bit-fields are skipped; a struct with no fields (a comparator) gets nothing
- **Struct values:** simple ones inline (`{cost: 3, a: 0, b: 1}`); otherwise field by field, each through the normal views (so a `DSU`'s `.parent` gets its forest). A vector of structs is a row of `(3,0,1)` cells with the field names above it. Cells now widen to fit their values (R25).
- **Struct nodes (tries):** a section with every struct node reached through a pointer.
  - **Trie look** (after Harsh's test: empty pills with letters on the links were hard to read): when every link comes from one children array / map, each node shows the letter leading to it, and a node ending a word (a true flag or a non-empty string field) is ringed green with the word spelled from the root under it (`apple`). Links are plain lines.
  - **Other struct nodes:** pills with their simple fields; links are labelled by field name, slot, or map key.
  - **Layout:** a tree layout per step when it is a tree, so inserted nodes slide in; otherwise force-directed.
  - **Nodes** show their simple fields (true flags by name, non-empty strings, numbers); a node with a true flag (`isEnd`) is ringed.
  - **Pointer variables** are labels. The innermost call's non-member pointers are "current" and outer calls' pointers are dashed, so Word Search II's DFS shows its path down the trie.
- **Union-find:** an int array compared as `p[x] == x` / `x != p[x]` in a find-like function (or on a parent-like name) is kind `forest`.
  - **Forest:** drawn under the array, with each index pointing to its parent and roots on top. It is laid out per step, so `union` and path compression animate.
  - **Highlights:** `find`'s `x` is current, and the outer calls of a recursive `find` are dashed (the compression path). A `rank` / `size` array of the same length is shown as badges.
  - **Detected through** members (`find` as a method), lambdas, and a `DSU` struct's `.parent`.
- **Segment tree:** an array subscripted both as `t[2*i]` (or `i << 1`) and `t[2*i+1]` / `t[2*i+2]` is kind `segtree`.
  - **Drawing:** a tree above the array. Only nodes the run reads or changes (over the whole case) are drawn, and the root is 1 or 0, whichever is used.
  - **Ranges:** each node gets its `[l..r]`, taken from any frame holding the node index next to an `l, r`-like pair.
  - **Highlights:** reads are outlined, writes flash, and `node` is filled.
- **Fenwick tree:** an index that moves by `i & -i` (`i += i & -i`, `i -= i & -i`) makes the arrays it subscripts kind `fenwick`. A bar per index shows the positions it covers (a lane per lowbit), and the bars of indexes touched this step light up.
- **Linked lists (R22):**
  - **Links:** `prev` (a fainter arrow below `next`), `random` (dashed arcs over the row), and `child` (a dashed arrow down to the child list, which starts under its parent).
  - **Layout:** the step that places the nodes is the first one, then the last, then the rest. Nodes created during the run (the copies in Copy List with Random Pointer) are placed as the finished lists.
  - **`Node` variants:** the one defined is chosen by the links the code uses (`->random`, `->child`, else Clone Graph's).
  - **Input builders:** `[[val, random_index], …]` and LeetCode's multilevel format.
  - **Output:** a random list prints as `[[7,null],[13,0],…]`.
- **Harness fixes:** R23 (the method to call is a public one no other method calls) and R24 (public overloads win in design problems).
- **Overrides:** `// @viz forest(x)`, `// @viz segtree(x)`, `// @viz fenwick(x)`.
- **Acceptance:**
  - Redundant Connection (DSU members + rank)
  - Implement Trie (design + `TrieNode* children[26]`)
  - Word Search II (trie + grid DFS)
  - Range Sum Query – Mutable as a segment tree and as a Fenwick tree
  - Copy List with Random Pointer
  - Flatten a Multilevel Doubly Linked List
  - Min Cost to Connect All Points (`vector<Edge>` + a `DSU` struct)

  All 71 samples pass, and the panel was checked in headless Chrome, including a dark-blue theme with Courier New.
- **Starter example:** Implement Trie (two cases: LeetCode's `apple`/`app`, and a branching `cat`/`car`/`dog`).
- **Backlog:** G20 resolved (R22), plus R23–R26. New gaps G47–G56.

## 24. AI-0 status (2026-12-10)

**Built:** the Claude plumbing (§9.2 AI-0).

- **Key:** the command "LeetCode Visualizer: Set Anthropic API Key" asks for the key (hidden input) and stores it in VS Code's SecretStorage (the OS keychain); "Remove Anthropic API Key" deletes it. The webview only ever learns *whether* a key is set. An `ANTHROPIC_API_KEY` in VS Code's environment also works.
- **Settings:**
  - `leetcodeViz.ai.model`: Claude Opus 5.5 (default), Sonnet 5.5, Haiku 5.5 or Fable 5.2, with prices in the dropdown.
  - `leetcodeViz.ai.maxTokens`: the per-request cap, thinking included. The default is 8000, at most $0.16 with Opus 5.5.
- **Client** (`src/ai.ts`, official `@anthropic-ai/sdk` 1.19): one streamed request per question.
  - **Refusal fallbacks:** server-side fallbacks are on (`fallbacks: "default"`), so a request a safety classifier declines is re-run on a fallback model in the same call.
  - **Thinking:** adaptive, the model's default.
  - **Errors:** each failure gets a plain message (rejected key, model not allowed or not found, rate limit, overload, billing, no connection). A rejected key offers "Set API key" again.
- **Panel:** an "Ask Claude" box in the footer, collapsed by default.
  - It sends the question with the code (line-numbered), the current test input and the current line.
  - The reply streams in, with "Claude is thinking…" until the first text arrives, and a Stop button.
  - After the reply comes a line with the estimated cost, tokens in and out, the model, how many code blocks were hidden, and why it stopped (the token cap, a refusal, or stopped).
- **Spoiler guard** (`src/spoilerGuard.ts`): every reply streams through it in the extension host, so code never reaches the panel.
  - **What it removes:** fenced blocks, plus lines that are C++ statements. Each run of removed lines becomes one "code hidden" note.
  - **Prose streams live.** A line whose start looks like code is held until it ends, then judged as a whole.
  - **The tutor prompt** also tells Claude never to write code and to refer to the student's own lines instead.
- **Checks:** `npm run guard-check` feeds 7 planted replies through the guard whole, one character at a time, and in random chunks. It covers fenced, unfenced, unterminated, calls and member calls, prose with values that must survive, and markdown. All pass. `dev/preview.html?…&ask=…` streams a canned reply to check the panel without an API call; screenshots were taken in a dark-blue theme with and without a key.
- **Done-when (§9.2):**
  - "The key never shows up in settings or the webview": done by design.
  - "The spoiler guard removes a planted code block": `npm run guard-check`.
  - "A streamed reply works": verified by Harsh with a real key. Running the model costs money, so it wasn't called during development.
- **Starter example:** unchanged (Implement Trie). AI-0 adds no view.
- **Backlog:** G1 narrowed. New gaps G57–G61.

## 25. AI-1 status (2026-12-10)

**Built:** the dry-run narrator and the error explainer (§7.2 features 1 and 2), on the first version of the trace slicer (§7.3).

- **Trace slicer** (`src/slicer.ts`, pure TypeScript: the extension builds prompts with it, the panel uses it to show scope ranges):
  - **Scopes:**
    - **this step**
    - **this call:** every step while that call is on the stack, its own calls included.
    - **this iteration:** from the header hit of the innermost loop around the current line to just before the next hit or the loop's exit, in the same call. Loop lines come from the parser (`RunResult.loops`).
  - **Prompt:** the code with line numbers, the input, expected vs actual output, the call stack and every variable at the scope's first step, then **one log line per step**.
  - **A log line** gives the step's line and what running it changed: `i: 1 → 2`, `dp[3]: 0 → 5`, `seen[11] = 2 (added)`, `node(3).next: node(4) → node(2)`. It also shows what the line read, with the values from before it ran (`nums[2] = 3`, `seen[7] (missing)`), plus calls (`calls dfs(r=1, c=0)`) and returns (`returns 3`).
  - **Formatting:** containers are cut at 20 items with `…(+N more)`, pointers show the node they point to (`node(5)`, `TrieNode{isEnd: true}`), and `INT_MAX` / `INT_MIN` are spelled out.
  - **Long scopes:** over 80 steps keep the first 45 and last 30, plus each simple variable's timeline (`i: 0 → 1 → … → 9`).
  - **Phase 1 sizes:** the prompts are 600–900 tokens.
- **Narrator:** "Narrate: this step / this iteration / this call" buttons next to "Ask Claude". Each button's tooltip shows its step range, and "this iteration" is disabled outside a loop. Claude narrates like a dry run on paper, one line per step or run of steps, starting with `[step N] line L:`, using only values from the trace. It ends with one sentence on what the scope did.
- **Error explainer:** compile errors, crashes and timeouts get an "Explain with Claude" button.
  - **Compile errors:** the prompt carries the clang output, with a note on the instrumentation and the harness.
  - **Crashes and timeouts:** it carries the last 15 steps and the state at the last step.
- **Step links:** every `[step N]` / `[steps N–M]` in a reply is a link that jumps to that step (and to its test case).
- **Ask Claude** now gets the run too, when the panel shows one for the same code: the state at the current step and the 5 steps before it (G58 narrowed).
- **Refactor:** `src/claude.ts` does one streamed request through the spoiler guard with no VS Code imports, so scripts can use it. `src/prompts.ts` holds the prompts. `src/ai.ts` is the VS Code glue and remembers the last run, so the panel only sends "case k, step n". The AI panel moved to `webview/ai.tsx`.
- **Checks:** `npm run narrate-check` builds the narration prompts for the Phase 1 samples (reverse string, move zeroes, binary search, two sum II, container with most water) at a step inside a loop, for each scope, and prints their ranges and sizes. With `-- --live` (needs `ANTHROPIC_API_KEY`), it also asks Claude and checks every citation: each `[step N]` must be inside the scope, and `[step N] line L` must name the line step N really is on. The panel was checked in the browser preview with canned replies (narration with links, crash explanation).
- **Done-when (§9.2):** "Narrations on the Phase 1 problems cite valid steps and lines and match the real trace": the citation check is `npm run narrate-check -- --live`. It bills the API, so Harsh runs it with his key. "Match the real trace" is ensured by the prompt carrying the exact values; the check covers step and line numbers.
- **Starter example:** unchanged (Implement Trie).
- **Backlog:** G1 and G58 narrowed. New gaps G62–G65.
- **Also built: the dry-run table** (§6.4, decision #25), after Harsh answered the §11 questions (decisions #25–#28). A **Visual | Dry-run table** switch over the right pane.
  - **Columns:** one per variable of the current call. Variables that never change across the rows move to one "unchanged" line. Short arrays (up to 16 cells) that change get a column per changing cell (`dp[3]`), and simple variables come first, as on paper.
  - **Rows:** every step of the call, or one per pass of a loop (the state each time its header is reached). The default is passes of the loop around the current line.
  - **Highlights:** values that changed since the row above are highlighted, the current row is marked and kept in view, and clicking a row jumps to its step. New gap G66.

## 26. AI-2 status (2026-12-10)

**Built:** Find my bug, tiered (§7.2 feature 3, decision #16), with a bisecting slicer and the buggy-solution eval set (§9.2).

- **Button:** 🐞 **Find my bug** next to the narrate buttons, when the current case fails: wrong output against the expected one, a crash, a timeout, or the step cap.
- **Answer:** one structured answer (`output_config.format` JSON schema `{step, line, variable, why, hint}`: no field for code), revealed **one click at a time**:
  - **📍 Location:** step, line and variable. The timeline jumps to the step as soon as it arrives.
  - **Why?** The state at that point vs what it should be, with step links.
  - **Hint toward the fix:** a nudge in words.
- **Checked against the trace:** the step must be on the line it names; otherwise it's moved to the nearest step on that line, or dropped when the line never ran. The why, hint and variable go through the spoiler guard.
- **Bisecting** (`src/bugFinder.ts`):
  - **Short runs** (up to 150 steps): one request with the whole step log.
  - **Long runs:** request 1 sees 40 evenly spaced checkpoints (the line, the call chain and the variables at each, plus each simple variable's values over the run) and picks a range of up to 60 steps. Request 2 gets that range step by step, plus the final state.
  - **Progress lines** show what it's doing ("Zooming in on steps 120–170: …").
  - **Cost:** the panel's cost line sums both requests, and each stays under the per-request cap.
- **Slicer additions:** `checkpoints()`, and `stepLog` takes its own length limit.
- **Eval set** (`eval/bugs/`, 12 deliberately buggy solutions; `manifest.json` has each one's bug lines and a description, kept out of the code Claude sees):
  - **Crashes:** sum off by one; Number of Islands bounds.
  - **Infinite loop** (step cap): binary search with `lo = mid`.
  - **Wrong answers:**
    - Two Sum, inserting before the lookup
    - Longest Substring, the window start moving back
    - Climbing Stairs, wrong base case
    - Reverse List, losing `next`
    - Max Subarray, `best = 0`
    - Valid Parentheses, ignoring a non-empty stack
    - Merge Two Lists, a leftover typo
    - Stock Profit, overwriting the best
    - House Robber, base case

  Two of them have long runs, so they take the bisecting path.
- **`npm run bug-eval`:** without an API call, it shows each bug's failure, its path and prompt sizes (about 700–1,600 tokens). With `-- --live` it asks Claude, scores a **hit** when the reported line is one of the bug's lines (target **70%**, decision #27), prints each why / hint to read, counts any code the guard removed, and sums the cost. `VIZ_MODEL=` compares models (G61).
- **Panel** checked in the browser preview with a canned report (location, then why, then hint; the jump on arrival).
- **Not run yet:** the live eval, because it bills the API. That's the accuracy number for decision #27.
- **Backlog:** G1, G61 and G63 updated. New gaps G67–G69.

## 27. Distribution status (2026-12-11)

**Built:** a shareable `.vsix` (§9.3 Distribution).

- **`npm run package`:** builds minified, with no source maps (`node esbuild.mjs --production`), then runs `vsce package` (`@vscode/vsce` is now a dev dependency, so packaging works offline). The result is `leetcode-visualizer-0.1.0.vsix`: 634 KB, 11 files (the bundled extension, the webview, the tree-sitter wasm files, `cpp/viz.hpp` and the `bits/stdc++.h` shim, the README). The version went from 0.0.1 to 0.1.0 for the first shared build.
- **Friends without a compiler:** when `clang++` is missing (macOS without Apple's command line tools has a stub that only prints "invalid active developer path"), Run now says **"Setup needed: No C++ compiler found. Install Apple's command line tools once: run `xcode-select --install`…"** instead of a confusing compile error. It's a new error kind, `setup`, and was tested by running with an empty `PATH`.
- **README:** a new **Install it** section for friends (compiler, the `.vsix`, Open, the optional API key, updating), and **Build it from source** for development.
- **Checks:**
  - **Minified build:** all 71 samples pass, and the panel renders in the browser preview.
  - **Install:** the `.vsix` installs into a throwaway VS Code profile (`code --user-data-dir … --extensions-dir … --install-extension`), listed as `local.leetcode-visualizer@0.1.0`.
  - **Not done:** running the installed extension in VS Code. That's Harsh's check.
- **Backlog:** new gaps G70 (macOS only) and G71 (no Marketplace or auto-update, no LICENSE).

## 28. Marketplace prep (2026-12-11)

**Ready to publish** (decisions in chat: publisher `kumarharsh2210` (`kumar-harsh` was taken on the Marketplace; Harsh created `kumarharsh2210`), display name "C++ Dry Run Visualizer", MIT, keep the test suites).

- **Identity:** `name` is `cpp-dry-run-visualizer` (the extension ID `kumarharsh2210.cpp-dry-run-visualizer` is permanent once published, and avoids the LeetCode trademark), `displayName` is "C++ Dry Run Visualizer", and the description mentions LeetCode-style problems and macOS. There are keywords for search, the categories Debuggers / Visualization / Education, and the commands use the category "C++ Dry Run Visualizer" ("…: Open", "…: Set Anthropic API Key"). The setting and command IDs stay `leetcodeViz.*`: users don't see them.
- **New files:**
  - `LICENSE` (MIT, Kumar Harsh), so `npm run package` no longer skips the licence.
  - `CHANGELOG.md` with 0.1.0.
  - `images/icon.png`: 256×256 RGBA, three array cells with the written one highlighted and an `i` pointer, made from an SVG in headless Chrome.
- **Docs:** `README.md` is now the Marketplace page, written for users: what it is, macOS only, install (Marketplace or `.vsix`), using it, MIT. Build, commands, how it works and a **publishing checklist** moved to the new `DEVELOPMENT.md`, which isn't shipped.
- **On Linux / Windows:** Run says "Only macOS is supported for now" instead of failing to compile (G70).
- **Cleanup:**
  - **Old packages:** `leetcode-visualizer-0.0.1.vsix` and `-0.1.0.vsix` deleted (git-ignored build output).
  - **Unused code:** `tsc --noUnusedLocals --noUnusedParameters` is clean (one unused parameter fixed).
  - **Nothing else to remove:** no stray `console.log`s.
  - **Kept:** `samples/` and `eval/` (the test suites; never shipped).
- **Checks:** type-check, all 71 samples and the spoiler-guard check pass. `npm run package` gives `cpp-dry-run-visualizer-0.1.0.vsix` (645 KB, 14 files: LICENSE, CHANGELOG and icon included), which installs into a throwaway VS Code profile as `kumarharsh2210.cpp-dry-run-visualizer@0.1.0`.
- **Left for Harsh:** the publisher `kumarharsh2210` exists (created 2026-12-11); upload the `.vsix` (DEVELOPMENT.md has the steps). Uninstall the earlier `local.leetcode-visualizer` build first: it's a different ID, so both would show up.
- **README for GitHub (same day):** rewritten in detail for GitHub, where it's also the Marketplace page.
  - **Sections:** features, install, a quick start with an example, input formats and the parameter types it can build, a tour of the panel with keyboard shortcuts, what gets drawn, finding bugs without AI, the Claude tutor (setup, cost), overrides, settings, how it works, limitations, privacy.
  - **Screenshots:** 7 in `images/screenshots/` (sliding window, DP dependency arrow, linked list, recursion + tree, graph, trie, dry-run table), made with the browser preview.
  - **Packaging:** the screenshots use relative paths, so `npm run package` needs `"repository"` in `package.json` (vsce rewrites the paths to GitHub). The repository is now set: https://github.com/cenacrharsh/leetcode-visualizer, with `homepage` and `bugs` (issues). The Marketplace page loads the screenshots from its default branch.
- **Cleanup:** 10 helpers that were exported but only used in their own file aren't exported anymore. Checked for leftovers: no unused CSS classes, every dependency used, `tsc --noUnusedLocals --noUnusedParameters` clean. New gap G72 (`long long` shown rounded), found while taking screenshots.

## Q&A notes

### Round 1 (2026-12-07)
- **Language:** C++ only, for now. That makes the tracer the hardest part of the project (see §5).
- **Goal:** both debugging and understanding, equally.
- **Input:** pastes code into the tool, so a dedicated panel with a code box and an input box.
- **Audience:** Harsh + friends. Sharing the repo or a `.vsix` is enough; Marketplace publishing is optional.

### Round 2 (2026-12-07)
- **Tracer:** instrument + compile.
- **Machines:** everyone is on macOS with Apple clang, so we target libc++ and ship a `bits/stdc++.h` shim.
- **Patterns:** instead of picking some, Harsh wants a **step-by-step plan from basic to complex data structures**, which became the roadmap in §9.1.
- **Test input:** both. Manual paste for the MVP, LeetCode URL fetch later.

### Round 3 (2026-12-08)
- **AI:** "we'll be running some AI as well, with self hosted keys." That added the AI assistant (§7) and the AI track (§9.2).

### Round 4 (2026-12-08)
- **Keys:** "self hosted keys" means **each user brings their own key** (not local models, not a shared server).
- **Provider:** Anthropic (Claude) only.
- **AI features:** "debugging is more important, more like a dry run so that we can visualize what is happening in the code." That put the narrator and error explanation first.
- **AI code:** "if AI shows me the correct code then how will I learn". So the **AI never shows solution code**, the divergence finder is dropped, and the AI explains and points but never fixes.
- **Bug reveal:** tiered, user-chosen (📍 → Why? → Hint).
- **Narrator:** on demand (buttons), not automatic.
- **Hidden reference:** OK for computing expected outputs, as long as the code is never shown.
- **Cost:** per-request cap only.
- **Detection:** auto + `// @viz` comment overrides. **Animation:** animated from the start. **UI:** React + SVG. **Canvas:** all variables + pin/hide.
- **C++:** C++17. **Step cap:** 10k, adjustable. **AI client:** official Anthropic SDK.
