// Shared between the extension host and the webview.

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

export interface TraceVar {
  n: string; // name
  t: string; // declared type (source text)
  v: Json; // value
}

export interface TraceFrame {
  fn: string;
  vars: TraceVar[];
}

export interface TraceStep {
  line: number; // 1-based line in the user's pasted code
  stack: TraceFrame[]; // outermost first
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

export interface RunResult {
  cases: CaseResult[];
  error?: RunError; // parse / input / compile / internal: affects every case
  pointers: Record<string, string[]>; // array variable -> index variables drawn as arrows on it
}

export type ToExtension = { type: 'run'; code: string; input: string };
export type ToWebview = { type: 'runResult'; result: RunResult } | { type: 'running' };
