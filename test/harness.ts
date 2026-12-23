// Serves the typing panel outside VS Code for checking it in a browser: node test/harness.ts
// ?theme=dark|light|hc picks the colours. In the page, `sent` lists messages to the extension
// and `receive(message)` delivers one from it.
import http from 'node:http';
import * as esbuild from 'esbuild';
import { overviewHtml, pageHtml, progressHtml } from '../src/webview/html.ts';

const themes: Record<string, Record<string, string>> = {
  dark: {
    'editor-foreground': '#cccccc', 'editor-background': '#1f1f1f', descriptionForeground: '#9d9d9d', errorForeground: '#f85149',
    'panel-border': '#2b2b2b', focusBorder: '#0078d4', 'progressBar-background': '#0078d4', 'editorLineNumber-foreground': '#6e7681',
    'diffEditor-insertedLineBackground': '#23863633', 'diffEditor-removedLineBackground': '#da363333',
    'inputValidation-warningBackground': '#352a05', 'input-background': '#313131', 'input-foreground': '#cccccc',
    'button-background': '#0078d4', 'button-foreground': '#ffffff', 'button-hoverBackground': '#026ec1',
    'button-secondaryBackground': '#313131', 'button-secondaryForeground': '#cccccc', 'button-secondaryHoverBackground': '#3c3c3c',
    'textCodeBlock-background': '#2b2b2b', 'textLink-foreground': '#4daafc',
  },
  light: {
    'editor-foreground': '#3b3b3b', 'editor-background': '#ffffff', descriptionForeground: '#3b3b3b', errorForeground: '#c72e0f',
    'panel-border': '#e5e5e5', focusBorder: '#005fb8', 'progressBar-background': '#005fb8', 'editorLineNumber-foreground': '#6e7681',
    'diffEditor-insertedLineBackground': '#9bb95533', 'diffEditor-removedLineBackground': '#ff000033',
    'inputValidation-warningBackground': '#f6f5d2', 'input-background': '#ffffff', 'input-foreground': '#3b3b3b',
    'button-background': '#005fb8', 'button-foreground': '#ffffff', 'button-hoverBackground': '#0258a8',
    'button-secondaryBackground': '#e5e5e5', 'button-secondaryForeground': '#3b3b3b', 'button-secondaryHoverBackground': '#cccccc',
    'textCodeBlock-background': '#f8f8f8', 'textLink-foreground': '#005fb8',
  },
  hc: {
    'editor-foreground': '#ffffff', 'editor-background': '#000000', descriptionForeground: '#ffffff', errorForeground: '#f48771',
    contrastBorder: '#6fc3df', focusBorder: '#f38518', 'progressBar-background': '#6fc3df', 'editorLineNumber-foreground': '#ffffff',
    'input-background': '#000000', 'input-foreground': '#ffffff', 'button-foreground': '#ffffff',
    'button-secondaryForeground': '#ffffff', 'textLink-foreground': '#21a6ff',
  },
};

const built = await esbuild.build({ entryPoints: ['src/webview/main.ts', 'src/webview/progress.ts', 'src/webview/overview.ts'], bundle: true, write: false, outdir: 'out', format: 'iife' });
const css = await import('node:fs').then((fs) => fs.readFileSync('src/webview/style.css', 'utf8'));
const stub = `window.sent = []; window.receive = (m) => window.postMessage(m, '*');
window.acquireVsCodeApi = () => ({ postMessage: (m) => window.sent.push(m) });`;

http
  .createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const send = (type: string, body: string) => res.writeHead(200, { 'content-type': type }).end(body);
    const script = ['/main.js', '/progress.js', '/overview.js'].indexOf(url.pathname);
    if (script >= 0) return send('text/javascript', `${stub}\n${built.outputFiles[script]!.text}`);
    if (url.pathname === '/style.css') {
      const theme = themes[url.searchParams.get('theme') ?? ''] ?? themes.dark!;
      const vars = Object.entries(theme).map(([k, v]) => `--vscode-${k}: ${v};`);
      return send('text/css', `:root { ${vars.join(' ')} --vscode-editor-font-family: Consolas, monospace; --vscode-font-family: 'Segoe UI', sans-serif; }\n${css}`);
    }
    const theme = url.searchParams.get('theme') ?? 'dark';
    const [html, page] = url.pathname === '/progress' ? [progressHtml, '/progress.js'] : url.pathname === '/overview' ? [overviewHtml, '/overview.js'] : [pageHtml, '/main.js'];
    send('text/html', html({ script: page, style: `/style.css?theme=${theme}`, cspSource: "'self'", nonce: 'test' }));
  })
  .listen(Number(process.env.PORT ?? 4178), '127.0.0.1', () => console.log('Ready'));
