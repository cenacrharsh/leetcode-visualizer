// The spoiler guard: Claude's replies stream through it before they reach the panel, and code never gets out.
// The tutor is asked not to write code; this makes sure of it. Removed:
// - fenced blocks (``` or ~~~), up to the closing fence (or the end of the reply)
// - lines that are C++ statements: `best = max(best, cur);`, `for (int i = 0; i < n; i++) {`, `}`, `#include ...`
// Each run of removed lines becomes one marker. Prose (including `dp[3] = 5 at step 12.` and inline `code` spans)
// passes through.
//
// Prose streams live. A line whose start looks like code (indentation, a fence, a C++ keyword, `name = ...`,
// `name(`, `name.`) is held until it ends, then judged as a whole; so are very short line starts (< 8 chars),
// which can't be judged yet.

export const HIDDEN_MARKER = '‹code hidden: the tutor explains, you write the code›';

const CODE_START =
  /^(?:\s{4,}|\t)\S|^\s*(?:```|~~~|#include\b|[{}]|(?:for|while|if|else|return|switch|case|do|class|struct|template|using|auto|int|long|bool|char|double|float|string|vector|unordered_\w+|map|set|queue|stack|priority_queue|pair|void|const|static|ListNode|TreeNode|Node|break|continue)\b|[a-z_]\w*\s*(?:\[[^\]]*\]\s*)*(?:[+\-*/%&|^]?=[^=]|\+\+|--|\(|\.|->))/;
const FENCE = /^\s*(```|~~~)/;

/** A complete line that is a C++ statement / block line, not prose. */
export function looksLikeCode(line: string): boolean {
  const t = line.trim();
  if (!t) return false;
  if (/^#include\b/.test(t)) return true;
  if (/^[{}]+;?$/.test(t) || /^}\s*else\b/.test(t)) return true;
  if (/^(for|while|if|else if|switch)\s*\(.*\)\s*\{?$/.test(t) || /^else\s*\{?$/.test(t) || /^do\s*\{$/.test(t)) return true;
  if (/^(class|struct)\s+\w+.*\{$/.test(t)) return true;
  // a statement: ends with `;` or `{` (maybe a // comment after it) and has an operator, call, subscript or keyword
  return /[;{]\s*(\/\/.*)?$/.test(t) && /[=()[\]]|\breturn\b|\bbreak\b|\bcontinue\b/.test(t);
}

export class SpoilerGuard {
  private line = ''; // the current line, held (not emitted yet)
  private live = false; // the current line is prose and is being streamed as it arrives
  private fence: string | null = null; // inside a fenced block: its fence
  private afterHidden = false; // the last thing out was a marker (blank lines after it wait)
  private blanks = 0;
  hiddenBlocks = 0;

  /** Feeds a chunk of the reply; returns what is safe to show now. */
  push(text: string): string {
    let out = '';
    const parts = text.split('\n');
    parts.forEach((part, i) => {
      const ended = i < parts.length - 1;
      if (this.live) {
        out += part;
        if (ended) {
          out += '\n';
          this.live = false;
        }
        return;
      }
      this.line += part;
      if (ended) out += this.endLine();
      else if (!this.fence && this.isProse()) {
        out += this.emit(this.line);
        this.line = '';
        this.live = true;
      }
    });
    return out;
  }

  /** The end of the reply: judges whatever is still held. */
  flush(): string {
    if (this.live || this.fence) return ''; // an unterminated fence is dropped
    return this.line ? this.endLine().replace(/\n$/, '') : '';
  }

  private isProse(): boolean {
    if (this.line.length > 400) return true; // no code line is this long
    return this.line.trimStart().length >= 8 && !CODE_START.test(this.line);
  }

  private endLine(): string {
    const line = this.line;
    this.line = '';
    if (this.fence) {
      if (line.trim().startsWith(this.fence)) this.fence = null;
      return '';
    }
    const fence = FENCE.exec(line);
    if (fence) {
      this.fence = fence[1];
      return this.hide();
    }
    if (looksLikeCode(line)) return this.hide();
    if (!line.trim() && this.afterHidden) {
      this.blanks++; // maybe more code follows: one marker for the whole run
      return '';
    }
    return this.emit(line + '\n');
  }

  private hide(): string {
    this.blanks = 0;
    if (this.afterHidden) return '';
    this.afterHidden = true;
    this.hiddenBlocks++;
    return HIDDEN_MARKER + '\n';
  }

  private emit(text: string): string {
    const before = '\n'.repeat(this.blanks);
    this.blanks = 0;
    this.afterHidden = false;
    return before + text;
  }
}
