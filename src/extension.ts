import * as vscode from 'vscode';
import { runSolution } from './runner';
import type { ToExtension, ToWebview } from './types';

let panel: vscode.WebviewPanel | undefined;

export function activate(context: vscode.ExtensionContext) {
  context.subscriptions.push(
    vscode.commands.registerCommand('leetcodeViz.open', () => {
      if (panel) return panel.reveal();
      panel = vscode.window.createWebviewPanel('leetcodeViz', 'LeetCode Visualizer', vscode.ViewColumn.Active, {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'dist')],
      });
      panel.webview.html = html(panel.webview, context.extensionUri);
      panel.onDidDispose(() => (panel = undefined), null, context.subscriptions);
      panel.webview.onDidReceiveMessage((msg: ToExtension) => onMessage(msg, context), null, context.subscriptions);
    }),
  );
}

async function onMessage(msg: ToExtension, context: vscode.ExtensionContext) {
  if (msg.type !== 'run' || !panel) return;
  const post = (m: ToWebview) => panel?.webview.postMessage(m);
  post({ type: 'running' });
  const config = vscode.workspace.getConfiguration('leetcodeViz');
  const result = await runSolution(msg.code, msg.input, {
    wasmDir: vscode.Uri.joinPath(context.extensionUri, 'dist').fsPath,
    cppDir: vscode.Uri.joinPath(context.extensionUri, 'cpp').fsPath,
    stepCap: config.get<number>('stepCap', 10000),
    timeoutMs: config.get<number>('timeoutMs', 5000),
  }).catch((e) => ({
    steps: [],
    hasResult: false,
    truncated: false,
    stdout: '',
    pointers: {},
    error: { kind: 'internal' as const, message: String(e) },
  }));
  post({ type: 'runResult', result });
}

function html(webview: vscode.Webview, root: vscode.Uri): string {
  const asset = (f: string) => webview.asWebviewUri(vscode.Uri.joinPath(root, 'dist', f));
  const nonce = Array.from({ length: 32 }, () => Math.floor(Math.random() * 36).toString(36)).join('');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="stylesheet" href="${asset('webview.css')}">
  <title>LeetCode Visualizer</title>
</head>
<body>
  <div id="root"></div>
  <script nonce="${nonce}" src="${asset('webview.js')}"></script>
</body>
</html>`;
}

export function deactivate() {}
