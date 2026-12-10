// Shared between the extension host and the webview.

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

export interface TraceVar {
  n: string; // name
  t: string; // declared type (source text)
  v: Json; // value
}

export interface TraceFrame {
  fn: string;
  id?: number; // unique per call (builds the recursion tree)
  vars: TraceVar[];
}

/** A pointer to a linked node: its address, a key into TraceStep.heap. `bad`: not safe to follow. */
export interface PtrJson {
  $ptr: string;
  bad?: true;
}

/**
 * A node in the heap model: a list node (`val` + `next`, maybe `prev` / `random` / `child`), a tree node
 * (`val` + `left` + `right`), a graph node (`val` + `neighbors`), LeetCode's or the user's own; or any other
 * struct of the pasted code reached through a pointer (`$struct` + its fields `f`: trie nodes, custom nodes).
 */
export interface HeapNode {
  val?: Json;
  next?: Json; // PtrJson or null
  left?: Json;
  right?: Json;
  prev?: Json;
  random?: Json;
  child?: Json;
  $struct?: string;
  f?: { [field: string]: Json };
}

export interface TraceStep {
  line: number; // 1-based line in the user's pasted code
  stack: TraceFrame[]; // outermost first
  heap?: Record<string, HeapNode>; // nodes reachable from the variables, by address
  ret?: Json; // present when the innermost call returns this value at this step
  acc?: [string, Json][]; // cells / keys read since the previous step: [variable, index | [row, col] | key]
}

export interface RunError {
  kind: 'parse' | 'input' | 'compile' | 'runtime' | 'timeout' | 'internal';
  message: string;
  line?: number;
}

/** One test case: its own process run and trace. */
export interface CaseResult {
  input: string; // the case's input text, as typed
  steps: TraceStep[];
  result?: Json; // the method's return value (or the in-place argument for void methods)
  hasResult: boolean;
  truncated: boolean;
  stdout: string;
  error?: RunError; // runtime / timeout
}

/** What the code says about how to draw its variables (from the AST and `// @viz` comments). */
export interface VizHints {
  pointers: Record<string, string[]>; // array -> index variables drawn as arrows on it
  cursors: Record<string, [string, string][]>; // 2D grid -> (row var, col var) pairs drawn as cell cursors
  windows: Record<string, [string, string]>; // array -> window bounds from `// @viz window(arr: a, b)`
  kinds: Record<string, 'stack' | 'queue' | 'path' | 'array' | 'forest' | 'segtree' | 'fenwick'>; // plain vectors/strings to draw as a stack, queue or backtracking path (or force array); int arrays that are trees: union-find, segment tree, Fenwick
  stores: Record<string, string[]>; // container -> arrays its elements are indexes into (`temps[st.top()]`)
}

export interface RunResult {
  cases: CaseResult[];
  error?: RunError; // parse / input / compile / internal: affects every case
  hints: VizHints;
}

/** A question for Claude, with what the panel shows right now (the code, the test case, the current line). */
export interface AiAsk {
  id: number;
  question: string;
  code: string;
  input?: string;
  line?: number;
}

export type ToExtension =
  | { type: 'run'; code: string; input: string }
  | ({ type: 'aiAsk' } & AiAsk)
  | { type: 'aiCancel'; id: number }
  | { type: 'aiSetKey' }
  | { type: 'aiStatus' };
export type ToWebview =
  | { type: 'runResult'; result: RunResult }
  | { type: 'running' }
  | { type: 'aiStatus'; hasKey: boolean; model: string } // never the key itself
  | { type: 'aiDelta'; id: number; text: string } // reply text that passed the spoiler guard
  | { type: 'aiDone'; id: number; model: string; inputTokens?: number; outputTokens?: number; cost?: number; stop?: string; hidden: number }
  | { type: 'aiError'; id: number; message: string; needsKey?: boolean };
