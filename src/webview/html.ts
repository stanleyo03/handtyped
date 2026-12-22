export type PageOptions = { script: string; style: string; cspSource: string; nonce: string };

export function pageHtml({ script, style, cspSource, nonce }: PageOptions): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource}; script-src 'nonce-${nonce}'">
<link rel="stylesheet" href="${style}">
<title>TypeCode</title>
</head>
<body>
<header id="header" hidden>
  <div class="title"><h1 id="path"></h1><span id="notes"></span>
    <div class="controls">
      <span id="comment-status" role="status"></span>
      <button id="retry-comments" class="quiet" hidden>Try again</button>
      <label>Comments <select id="comments">
        <option value="none">None</option>
        <option value="default">Default</option>
        <option value="verbose">Verbose</option>
      </select></label>
      <button id="settings" class="quiet">Settings</button>
    </div>
  </div>
  <div id="progress" role="progressbar" aria-label="Typed so far" aria-valuemin="0" aria-valuemax="100"><div id="bar"></div></div>
</header>
<p id="result" role="status" hidden></p>
<div id="work" hidden>
  <main id="code" tabindex="-1">
    <textarea id="input" aria-label="Type the highlighted code" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"></textarea>
    <div id="lines"></div>
  </main>
  <aside id="explanation" aria-labelledby="explanation-title" hidden>
    <div class="aside-head"><h2 id="explanation-title">Explanation</h2><button id="close-explanation" class="quiet">Close</button></div>
    <pre id="explained"></pre>
    <p id="hover"></p>
    <p id="answer" aria-live="polite"></p>
  </aside>
</div>
<p id="notice" role="alert" hidden></p>
<footer id="footer" hidden>
  <div id="stats"><span id="wpm"></span><span id="accuracy"></span></div>
  <div class="actions">
    <button id="apply" hidden>Apply change</button>
    <button id="explain" class="secondary" title="Explains the code you select, or the current line">Explain this</button>
    <button id="restart" class="secondary">Start over</button>
    <button id="skip" class="secondary" title="Lets Claude Code apply these files itself, now and in future"></button>
    <button id="reject" class="secondary">Reject</button>
  </div>
  <form id="reject-form" hidden>
    <label for="reason">What should Claude do instead? (optional)</label>
    <input id="reason" autocomplete="off">
    <button type="submit">Reject change</button>
    <button type="button" id="cancel-reject" class="secondary">Cancel</button>
  </form>
</footer>
<section id="empty">
  <h1>Nothing to type yet</h1>
  <p>When Claude Code proposes a code change in this project, it appears here for you to type.</p>
</section>
<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
}
