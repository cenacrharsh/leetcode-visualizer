# C++ Dry Run Visualizer

<img src="images/icon.png" width="96" align="right" alt="icon">

**Dry-run your C++ solutions to LeetCode-style problems, step by step, inside VS Code.**

Paste a solution and its test cases and press **Run & Record**. Your code is compiled and run for real, every step is recorded, and you can then move back and forth through what actually happened: the line being run, the call stack, and every variable. Arrays, maps, stacks, queues, heaps, linked lists, trees, graphs, tries, DP tables and recursion are drawn and animated as they change. When something goes wrong (a wrong answer, an index out of bounds, a crash, an infinite loop) you see it on your own line numbers.

An optional **Claude tutor** (with your own Anthropic API key) narrates the run in words, explains errors, and finds where your run first goes wrong. It never writes the code for you: the point is to learn by fixing it yourself.

**macOS only** for now (it compiles your code with Apple clang).

![A sliding window: the l and r pointers on the string, the window shaded, the set of characters in it](images/screenshots/sliding-window.png)

## Contents

- [Features](#features)
- [Install](#install)
- [Quick start](#quick-start)
- [Writing the input](#writing-the-input)
- [The panel](#the-panel)
- [What gets drawn](#what-gets-drawn)
- [Finding bugs without AI](#finding-bugs-without-ai)
- [The Claude tutor (optional)](#the-claude-tutor-optional)
- [Overrides](#overrides)
- [Settings](#settings)
- [How it works](#how-it-works)
- [Limitations](#limitations)
- [Privacy](#privacy)
- [Development](#development)
- [License](#license)

## Features

- **Real runs, not simulations.** Your code is instrumented, compiled with clang (C++17) and run; the visualizer replays what it recorded, up to 10,000 steps per test case.
- **Step anywhere:** forward, back, jump to the first or last step, drag the timeline, or play it at your pace. Animations show *how* a value changed: pointers slide, cells flash, list arrows move, heap elements sift.
- **Data structures drawn automatically**, from the types and from how your code uses them (an index variable used as `nums[i]` becomes an arrow on `nums`).
- **Several test cases at once**, each marked ✅ / ❌ against your expected output; the first failing one opens.
- **A dry-run table:** the paper dry run, one column per variable, one row per step or loop pass.
- **Errors on your lines:** compile errors, out-of-bounds indexes, crashes, timeouts and infinite loops point at the line in your code.
- **Optional Claude tutor:** narrate a step, loop iteration or call; explain an error; ask a question; or *Find my bug* (where, then why, then a hint). Never code.

## Install

**You need:** a Mac, VS Code 1.85 or newer, and Apple's C++ compiler.

1. **The compiler**, once: open Terminal and run `xcode-select --install`. (If `clang++ --version` prints a version, you already have it.)
2. **The extension:** in VS Code's Extensions view (⇧⌘X), search for **C++ Dry Run Visualizer** and click **Install**.
   From a `.vsix` file instead: Extensions view → `…` menu (top right) → **Install from VSIX…**, or in Terminal `code --install-extension cpp-dry-run-visualizer-0.1.0.vsix`.
3. **Open it:** Command Palette (⇧⌘P) → **C++ Dry Run Visualizer: Open**.

If pressing **Run** says *"No C++ compiler found"*, step 1 is missing.

## Quick start

The panel opens with an example (Implement Trie) already filled in.

1. Press **▶ Run & Record** (top right).
2. Step with **← →** (or the ◀ ▶ buttons). The current line is highlighted on the left; the right side shows the variables at that moment.
3. Switch between **Case 1 / Case 2** at the bottom; each has its own recorded run.
4. Press **✎ Edit** (above the code) to paste your own solution, input and expected output, then **Run & Record** again.

Try it with your own code, for example:

```cpp
class Solution {
public:
    int search(vector<int>& nums, int target) {
        int lo = 0, hi = nums.size() - 1;
        while (lo <= hi) {
            int mid = lo + (hi - lo) / 2;
            if (nums[mid] == target) return mid;
            if (nums[mid] < target) lo = mid + 1;
            else hi = mid - 1;
        }
        return -1;
    }
};
```

Input: `nums = [-1,0,3,5,9,12], target = 9` · Expected output: `4`

## Writing the input

**The code.** Paste the whole `class Solution { ... };`, as on LeetCode. `#include <bits/stdc++.h>` and `using namespace std;` are optional. The method that gets called is the public one that no other method calls (so helpers like a public `find` written first are fine). For **design problems** (Min Stack, LRU Cache, Implement Trie, …) paste the class itself, e.g. `class MinStack { ... };`. Your own `struct`s and helper classes can be in the paste too.

**The input**, one test case per line, the way LeetCode shows it:

```
nums = [2,7,11,15], target = 9
nums = [3,2,4], target = 6
```

- LeetCode's testcase format (one value per line, no names) works too.
- A leading `Input:` copied from a problem statement is ignored.
- **Design problems** take LeetCode's two lines per case, the operations and their arguments:
  ```
  ["MinStack","push","push","getMin"]
  [[],[-2],[0],[]]
  ```
  The output is LeetCode's `[null,null,null,-2]`.

**The expected output** (optional), one line per test case, e.g. `[0,1]`. With it, each case gets ✅ or ❌, and *Find my bug* knows what was expected.

**Parameter types it can build from the input:**

| Type | Input |
|---|---|
| `int`, `long long`, `bool`, `double`, `char`, `string` | `5`, `true`, `2.5`, `"a"`, `"abc"` |
| `vector<…>`, nested vectors, `vector<string>`, `vector<vector<char>>` | `[1,2,3]`, `[[1,2],[3]]`, `[["1","0"],["0","1"]]` |
| `ListNode*` | `head = [1,2,3]`; LeetCode's `pos = 1` makes the tail link back (cycle problems) |
| `TreeNode*` | level order: `root = [3,9,20,null,null,15,7]`; for LCA-style problems `p = 5` means the node with value 5 |
| `vector<ListNode*>`, `vector<TreeNode*>` | `lists = [[1,4,5],[1,3,4]]` |
| Clone Graph's `Node*` | `adjList = [[2,4],[1,3],[2,4],[1,3]]` (printed back the same way) |
| Copy List with Random Pointer's `Node*` | `head = [[7,null],[13,0],[11,4]]` |
| Flatten a Multilevel Doubly Linked List's `Node*` | `head = [1,2,3,null,4]` (LeetCode's level format) |

Which `Node` a problem means is read from your code: `->random`, `->child`, or else a graph. Results are printed the way LeetCode prints them: a returned list as `[1,2,3]`, a tree in level order.

## The panel

| Area | What it shows |
|---|---|
| **Left** | Your code, with the line about to run highlighted (red on the line where it crashed). **✎ Edit** goes back to the editor. |
| **Right: Visual** | The call stack (for recursion), then each data structure's drawing, then the variables of the current call. Outer calls are collapsed; click one in the call stack to open it. Pin 📌 a variable to keep it on top, or hide it ✕. |
| **Right: Dry-run table** | The same run as a table: one column per variable of the current call, one row per step or per pass of a loop (the loop around the current line by default). Changed values are highlighted; small arrays that change get a column per changing cell (`dp[3]`); click a row to jump there. |
| **Bottom** | The test cases (✅ / ❌), the step controls and timeline, the output vs expected, and **Ask Claude**. |
| **Top** | **Animation** speed (slow, normal, fast, off) and **▶ Run & Record**. |

**Keyboard:** `←` / `→` previous / next step · `Home` / `End` first / last step · `Space` play / pause.

## What gets drawn

Everything in your solution is recorded. These get a picture:

| Structure | View |
|---|---|
| `vector`, C arrays, `string` | Cells with index pointers (`i`, `l`, `r`, `mid`, also `j-1` for `text2[j - 1]`). A shaded **window** spans paired pointers (`l`/`r`, `left`/`right`, `lo`/`hi`, `start`/`end`). An index past the end is grey, and red on the step where it crashed. |
| `vector<vector<T>>`, `vector<string>` boards | A grid with row and column numbers; every `grid[r][c]` pair in the code is a cursor box. Cells in a BFS queue of `(row, col)` pairs get a frontier ring. |
| `map`, `unordered_map`, `set`, `unordered_set` (and multi-) | Key → value tables and rows of cells. Entries flash when added or changed, are crossed out when erased; a lookup that missed shows as a dashed *not found* row. |
| `stack`, `queue`, `deque` (and a `vector` used with `push_back` + `pop_back`) | A vertical stack with `top`, or a lane with `front` / `back`. Pushes drop in, pops lift out. A stack of **indexes** (`temps[st.top()]`) also marks those cells on the array (monotonic stacks). |
| `priority_queue` (any comparator) | The heap as a binary tree plus its array; after a push or pop, elements slide from their old slot (sift up / down). |
| Linked lists (`ListNode*` or any struct with `val` + `next`) | Nodes and arrows, each node in a fixed spot, so relinking shows as arrows moving. Pointer variables (`prev`, `curr`, `slow`, `fast`) are labels; cycles are an arrow back; `prev`, `random` and `child` links are drawn too. |
| Binary trees (`TreeNode*`) | A tidy tree, laid out again each step; the current node is ringed, the recursion path dashed, visited nodes tinted. |
| Recursion | A **recursion tree** of every call: arguments (only what changed), **return values** under each call, the current path highlighted, base cases dashed, `memo hit` on calls answered from a memo. A backtracking path (`push_back` / `pop_back` inside the recursion) is drawn as a lane that grows and shrinks. |
| Dynamic programming | Cells read since the last step are outlined green; when one cell is written, **arrows go from the cells it was computed from** to it. |
| Graphs (adjacency lists, matrices, edge lists, `Node*` graphs) | A force-directed graph, directed and weighted where it applies, with the **current node**, the **edge being followed**, the **frontier** (queue / stack / Dijkstra heap), **visited** nodes, and badges from arrays like `dist` or `indegree`. |
| Your own `struct`s and classes | By value as `{cost: 3, a: 0}` (a vector of them as rows of `(3,0,1)` cells); through pointers as nodes. A `TrieNode` becomes a **trie** with letters in the nodes and the word under each node that ends one. |
| Union-find, segment trees, Fenwick trees | A `parent` array is also drawn as a **forest** (union and path compression animate); a segment tree array as its tree with each node's `[l..r]` range; a Fenwick tree with the range each index covers. |

| | |
|---|---|
| ![Longest Common Subsequence: the DP grid with a green arrow from the cell read to the cell just written](images/screenshots/dp-table.png) | ![Reverse Linked List: prev, curr and next labels on the nodes, arrows being relinked](images/screenshots/linked-list.png) |
| **DP:** reads outlined, a dependency arrow into the cell just written | **Linked list:** pointer labels, relinked arrows |
| ![Maximum Depth: the recursion tree with return values, the binary tree with the current path](images/screenshots/tree-recursion.png) | ![Course Schedule: the graph with the current course, the edge followed, the queue as frontier and indegree badges](images/screenshots/graph.png) |
| **Recursion + tree:** every call, return values, the current path | **Graph:** current node, edge followed, frontier, badges |
| ![Implement Trie: letters in the nodes, apple under the node that ends it](images/screenshots/trie.png) | ![Coin Change as a dry-run table: a column per dp cell, changed values highlighted](images/screenshots/dry-run-table.png) |
| **Trie:** your own struct, drawn as a trie | **Dry-run table:** one row per loop pass |

## Finding bugs without AI

- **Wrong answer:** each case is ✅ or ❌ against the expected output; the output and the expected one are shown side by side.
- **Index out of bounds:** the run stops right there (libc++ hardening) with a clear message, the line is red, and the out-of-range pointer is drawn past the end of the array.
- **Crash:** the last recorded step is the one before the crash, with every variable as it was.
- **Infinite loop:** the run stops at the step cap (or the time limit) and says so; step back to see the loop not making progress.
- **Compile error:** the message points at the line in your code.

## The Claude tutor (optional)

With your own Anthropic API key, the **Ask Claude** box at the bottom adds a tutor. It explains with your line numbers and the run's real values, and **never writes code for you**: any code in a reply is removed before it reaches the panel and replaced by a *code hidden* note.

- **Narrate: this step / this iteration / this call.** A dry run in words, one line per step, the way you'd do it on paper: *"[step 4] line 9: nums[2] is 3, less than the target, so lo moves past mid."* Hover a button to see which steps it covers.
- **Explain with Claude** (on a compile error, crash or time limit): what went wrong, on which of your lines, and how the run got there.
- **🐞 Find my bug** (on a failing case), one click at a time:
  1. **Location:** the step, line and variable where the run first goes wrong; the timeline jumps there.
  2. **Why?** What the state is at that point, what it should be, and why that leads to the failure.
  3. **Hint toward the fix,** in words.
- **Ask** anything about your code or the step you're on (*"why does `hi` never move?"*).

Every `[step N]` in an answer is a link: click it to jump there.

**Setup:** get a key at platform.claude.com → API keys, then Command Palette → **C++ Dry Run Visualizer: Set Anthropic API Key** (or the **Set API key** button in the panel). The key is kept in your OS keychain (VS Code SecretStorage), never in settings or files, and the panel itself never sees it. **Remove Anthropic API Key** deletes it.

**Cost:** requests are billed to your key. Under each answer you see the tokens used and the estimated cost. Each request is capped by `leetcodeViz.ai.maxTokens` (default 8,000 output tokens, at most about $0.16 with Claude Opus 5.5); a typical narration or bug search sends 1,000–2,000 tokens.

## Overrides

The visualizer guesses how to draw things from your code. If a guess is wrong, add a comment anywhere in the code:

| Comment | Effect |
|---|---|
| `// @viz pointers(nums: l, r)` | these variables are the arrows on `nums` |
| `// @viz window(nums: a, b)` | shade `nums[a..b]` |
| `// @viz stack(x)` · `queue(x)` · `path(x)` · `array(x)` | draw the vector / string `x` as a stack, a queue, a backtracking path, or plain cells |
| `// @viz forest(x)` · `segtree(x)` · `fenwick(x)` | draw the int array `x` as a union-find forest, a segment tree, or a Fenwick tree |

## Settings

| Setting | Default | What it does |
|---|---|---|
| `leetcodeViz.stepCap` | `10000` | Steps recorded per test case; longer runs stop with a warning. |
| `leetcodeViz.timeoutMs` | `5000` | Time limit for one test case's run, in milliseconds. |
| `leetcodeViz.ai.model` | `claude-opus-5-5` | The Claude model for the tutor: Opus 5.5, Sonnet 5.5 (cheaper), Haiku 5.5 (cheapest) or Fable 5.2 (most capable). |
| `leetcodeViz.ai.maxTokens` | `8000` | Cap on the tokens Claude may write per request, thinking included. |

## How it works

```
your code ──parse (tree-sitter)──▶ instrumented code + a generated main() ──clang++──▶ run ──▶ trace ──▶ the panel
```

1. **Instrument.** The pasted code is parsed with tree-sitter, and a recording call is inserted before every statement, plus watchers for every variable as it's declared and a frame for every function and lambda. Nothing is added on new lines, so line numbers stay exactly yours.
2. **Harness.** A `main()` is generated that builds your inputs (vectors, lists, trees, graphs, …) and calls your method, once per test case.
3. **Compile and run.** clang++ (C++17, libc++ hardening so out-of-bounds `[]` is caught) compiles it; each test case runs in its own process with a step cap and a time limit. A small C++ runtime writes one JSON line per step: the line, the call stack with every variable, and the linked nodes reachable from them.
4. **Draw.** The panel (React + SVG) replays the trace. Which drawing fits each variable is inferred from its type and from how the code uses it.

The source layout, build and test commands are in `DEVELOPMENT.md` in the repository.

## Limitations

- **macOS only** (Apple clang and macOS memory APIs). On Linux and Windows, Run says so.
- **C++17**, LeetCode-style code: a `class Solution` method or a design class. Input types are the ones in the table above.
- **Up to 10,000 steps** per test case by default (adjustable); big inputs are cut off with a warning.
- **Exact output comparison:** answers LeetCode accepts "in any order" (Group Anagrams, Subsets) can show ❌ while correct.
- **Design problems** record steps inside the methods only; nothing is shown between operations.
- **Guesses by name:** graphs and their state (visited, distances, frontier) are recognised partly by variable names (`adj`, `visited`, `dist`, …); unusual names may not be picked up. Use the overrides above.
- **`long long` values** beyond about 9·10¹⁵ are shown rounded (JavaScript numbers), e.g. `LLONG_MIN`.
- `switch` bodies with declarations, `goto` and macros are only lightly supported.

## Privacy

Your code is compiled and run **on your Mac**, in a temporary folder. Nothing is sent anywhere, except when you use the Claude tutor: then the code, the test case and the relevant part of the recorded run go to Anthropic's API with your own key.

## Development

Building from source, the test suites (`npm run try` runs 71 sample solutions through the whole pipeline), the browser preview and the publishing steps are described in `DEVELOPMENT.md`. The design notes, decisions and known gaps are in `BRAINSTORM.md`.

## License

MIT, see `LICENSE`.
