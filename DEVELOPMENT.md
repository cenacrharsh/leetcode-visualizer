# Development

How to build, test and publish C++ Dry Run Visualizer. The user-facing guide is README.md (it is also the Marketplace page); how every part is implemented is in KB.md; the design, decisions and known gaps are in BRAINSTORM.md.

## Build and run from source

Needs Node.js 18+.

```bash
npm install
npm run build      # then open this folder in VS Code and press F5: a second window opens with the extension
npm run package    # makes cpp-dry-run-visualizer-<version>.vsix (minified) to share
```

`npm run package` leaves `dist/` minified; F5 rebuilds it normally.

## Screenshots

The README's screenshots come from the browser preview: `node dist/try.js --dump <sample>` then `dev/preview.html?autorun&step=N&speed=off` in headless Chrome at 1400×820 (`&table` for the dry-run table), saved to `images/screenshots/`.

## Commands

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

## How it works

```
pasted code ──tree-sitter──▶ instrumented code (+ generated main) ──clang++──▶ run ──▶ trace.jsonl ──▶ webview
```

- `src/instrument.ts` inserts `viz::step(line)` before each statement, plus `viz::Watch` for every variable as it's declared and `viz::Frame` in every function and lambda. Insertions never add lines, so line numbers stay the same as yours.
- `cpp/viz.hpp` keeps the live call stack and writes one JSON line per step (flushed, so a crash keeps everything up to the crash). C++17 has no reflection, so the instrumenter also adds a `viz_fields()` method to each of your structs (on the closing brace's line) that lists its fields for printing.
- `src/runner.ts` compiles with `-std=c++17` and libc++ hardening (out-of-bounds `[]` becomes a clear error), runs with a step cap and a timeout, and reads the trace.
- `webview/index.tsx` is the React + SVG panel.
- `src/slicer.ts` turns the recorded trace into a short prompt (a step scope, the state at its start, one line per step with what changed and what was read); `src/prompts.ts` has what Claude is asked; `src/claude.ts` streams a reply with the official `@anthropic-ai/sdk` through `src/spoilerGuard.ts`, which filters code out before it reaches the panel; `src/bugFinder.ts` is Find my bug (bisecting, structured answers checked against the trace); `src/ai.ts` is the VS Code side (the key in SecretStorage, the last run).

## Publishing to the VS Code Marketplace

The publisher is `kumarharsh2210`, so the extension ID is `kumarharsh2210.cpp-dry-run-visualizer`. Azure DevOps personal access tokens (the old `vsce login`) were retired on 2026-12-01, so publishing is either a manual upload or GitHub Actions with Trusted Publishing.

**Once:**
- The publisher `kumarharsh2210` exists on marketplace.visualstudio.com/manage (sign in with the Microsoft account that created it). A publisher ID can't be changed.
- The repository is https://github.com/cenacrharsh/leetcode-visualizer (`repository` in `package.json`). The README's screenshots and links are relative paths (right on GitHub); `vsce` rewrites them to `raw.githubusercontent.com/cenacrharsh/leetcode-visualizer/HEAD/…` for the Marketplace page, so they show there once the code is pushed to the default branch. (Without `repository`, `npm run package` refuses to build, so a listing can't go out with broken images.)

**Each release:**
1. Raise `version` in `package.json` and add a section to `CHANGELOG.md`.
2. `npm run package` → `cpp-dry-run-visualizer-<version>.vsix` (minified; also checks the manifest). The screenshots in `images/screenshots/` aren't in the package: the Marketplace page loads them from GitHub, so push before you upload.
3. On the manage page: the first time, **New extension → Visual Studio Code** and upload the `.vsix`; after that, the extension's **…** menu → **Update** with the new `.vsix`.
4. Commit and tag the release (`git tag v<version>`).

**Later, automatic:** allow the repo on the publisher's **Trusted Publishing** tab, and publish from a GitHub Actions job with `permissions: id-token: write` running `npx @vscode/vsce publish --oidc`.

**Notes:** unpublishing is permanent and reserves the name for good. Cursor and VSCodium use the separate Open VSX registry (open-vsx.org), which needs its own account and upload. The extension is universal (one package); on Linux / Windows it shows "Only macOS is supported for now" when you press Run.
