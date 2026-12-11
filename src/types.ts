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
  kind: 'parse' | 'input' | 'compile' | 'runtime' | 'timeout' | 'internal' | 'setup';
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

/** A loop of the pasted code: `header` is the line its steps are recorded on (the condition line of a do-while). */
export interface LoopInfo {
  header: number;
  start: number;
  end: number;
}

export interface RunResult {
  cases: CaseResult[];
  error?: RunError; // parse / input / compile / internal: affects every case
  hints: VizHints;
  loops?: LoopInfo[]; // for "narrate this loop iteration"
}

/** What a narration covers: the current step, the loop iteration it's in, or the call it's in. */
export type Scope = 'step' | 'iteration' | 'call';

/**
 * An AI action. Steps are 0-based indexes into the case's steps; the extension builds the prompt from its last run.
 * `expected` is that case's expected output, if the user gave one.
 */
export type AiRequest =
  | { kind: 'ask'; question: string; code: string; input?: string; caseIdx?: number; step?: number; expected?: string }
  | { kind: 'narrate'; scope: Scope; caseIdx: number; step: number; expected?: string }
  | { kind: 'explain'; caseIdx: number; expected?: string }
  | { kind: 'bug'; caseIdx: number; expected?: string };

/**
 * "Find my bug" (§7.2 feature 3), revealed one level at a time: the location (step, line, variable), why, a hint.
 * `step` is 1-based, as the panel shows it; null when no step of the run is on `line`.
 */
export interface BugReport {
  step: number | null;
  line: number;
  variable: string;
  why: string;
  hint: string;
}

export type ToExtension =
  | { type: 'run'; code: string; input: string }
  | { type: 'aiRequest'; id: number; req: AiRequest }
  | { type: 'aiCancel'; id: number }
  | { type: 'aiSetKey' }
  | { type: 'aiStatus' };
export type ToWebview =
  | { type: 'runResult'; result: RunResult }
  | { type: 'running' }
  | { type: 'aiStatus'; hasKey: boolean; model: string } // never the key itself
  | { type: 'aiDelta'; id: number; text: string } // reply text that passed the spoiler guard
  | { type: 'aiProgress'; id: number; text: string } // what a multi-step request is doing ("Zooming in on steps 120–170…")
  | { type: 'aiBug'; id: number; report: BugReport }
  | { type: 'aiDone'; id: number; model: string; inputTokens?: number; outputTokens?: number; cost?: number; stop?: string; hidden: number }
  | { type: 'aiError'; id: number; message: string; needsKey?: boolean };
