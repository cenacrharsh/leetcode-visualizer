import * as vscode from 'vscode';
import { cancel, clearApiKey, handleAiRequest, hasCredentials, modelSetting, rememberRun, setApiKey } from './ai';
import { runSolution } from './runner';
import type { ToExtension, ToWebview } from './types';

let panel: vscode.WebviewPanel | undefined;

const post = (m: ToWebview) => panel?.webview.postMessage(m);
const postAiStatus = async (secrets: vscode.SecretStorage) => post({ type: 'aiStatus', hasKey: await hasCredentials(secrets), model: modelSetting() });

export function activate(context: vscode.ExtensionContext) {
  context.subscriptions.push(
    vscode.commands.registerCommand('leetcodeViz.open', () => {
      if (panel) return panel.reveal();
      panel = vscode.window.createWebviewPanel('leetcodeViz', 'C++ Dry Run Visualizer', vscode.ViewColumn.Active, {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'dist')],
      });
      panel.webview.html = html(panel.webview, context.extensionUri);
      panel.onDidDispose(() => (panel = undefined), null, context.subscriptions);
      panel.webview.onDidReceiveMessage((msg: ToExtension) => onMessage(msg, context), null, context.subscriptions);
    }),
    vscode.commands.registerCommand('leetcodeViz.setApiKey', async () => {
      await setApiKey(context.secrets);
      await postAiStatus(context.secrets);
    }),
    vscode.commands.registerCommand('leetcodeViz.clearApiKey', async () => {
      await clearApiKey(context.secrets);
      await postAiStatus(context.secrets);
    }),
    vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration('leetcodeViz.ai') && postAiStatus(context.secrets)),
  );
}

async function onMessage(msg: ToExtension, context: vscode.ExtensionContext) {
  if (!panel) return;
  switch (msg.type) {
    case 'aiStatus':
      return postAiStatus(context.secrets);
    case 'aiSetKey':
      return vscode.commands.executeCommand('leetcodeViz.setApiKey');
    case 'aiCancel':
      return cancel(msg.id);
    case 'aiRequest':
      return handleAiRequest(msg.id, msg.req, context.secrets, post);
  }
  post({ type: 'running' });
  const config = vscode.workspace.getConfiguration('leetcodeViz');
  const result = await runSolution(msg.code, msg.input, {
    wasmDir: vscode.Uri.joinPath(context.extensionUri, 'dist').fsPath,
    cppDir: vscode.Uri.joinPath(context.extensionUri, 'cpp').fsPath,
    stepCap: config.get<number>('stepCap', 10000),
    timeoutMs: config.get<number>('timeoutMs', 5000),
  }).catch((e) => ({ cases: [], hints: { pointers: {}, cursors: {}, windows: {}, kinds: {}, stores: {} }, error: { kind: 'internal' as const, message: String(e) } }));
  rememberRun(msg.code, result);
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
  <title>C++ Dry Run Visualizer</title>
</head>
<body>
  <div id="root"></div>
  <script nonce="${nonce}" src="${asset('webview.js')}"></script>
</body>
</html>`;
}

export function deactivate() {}
