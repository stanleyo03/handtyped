import { THEMES } from '../core/themes.ts';

export type PageOptions = { script: string; style: string; cspSource: string; nonce: string };

function page(title: string, body: string, { script, style, cspSource, nonce }: PageOptions): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource}; script-src 'nonce-${nonce}'">
<link rel="stylesheet" href="${style}">
<title>${title}</title>
</head>
<body>
${body}
<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
}

const themeOptions = [{ id: 'vscode', label: 'Match VS Code' }, ...THEMES]
  .map(({ id, label }) => `<option value="${id}">${label}</option>`)
  .join('');

export const pageHtml = (options: PageOptions): string => page('Handtyped', `<header id="header" hidden>
  <div class="title"><h1 id="path"></h1><span id="notes"></span>
    <div class="controls">
      <span id="comment-status" role="status"></span>
      <button id="retry-comments" class="quiet" hidden>Try again</button>
      <label>Comments <select id="comments">
        <option value="none">None</option>
        <option value="default">Default</option>
        <option value="verbose">Verbose</option>
      </select></label>
      <label>Theme <select id="theme">${themeOptions}</select></label>
      <button id="snooze" class="quiet">Snooze</button>
      <button id="settings" class="quiet">Settings</button>
    </div>
  </div>
  <div id="progress" role="progressbar" aria-label="Typed so far" aria-valuemin="0" aria-valuemax="100"><div id="bar"></div></div>
</header>
<section id="briefing" aria-label="Briefing" hidden>
  <details id="brief">
    <summary><strong id="brief-title">Why this change:</strong> <span id="brief-why" role="status"></span></summary>
    <dl id="brief-facts"></dl>
  </details>
  <button id="retry-briefing" class="quiet" hidden>Try again</button>
  <button id="open-overview" class="quiet">Project overview</button>
</section>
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
  <p id="empty-note">When Claude Code proposes a code change in this project, it appears here for you to type.</p>
  <button id="open-progress" class="quiet">Show my progress</button>
</section>
<section id="check" aria-labelledby="check-title" hidden>
  <h2 id="check-title">Quick check</h2>
  <p id="question"></p>
  <div id="options"></div>
  <div role="status"><strong id="verdict"></strong> <span id="why"></span></div>
  <button id="leave" class="secondary"></button>
</section>`, options);

export const progressHtml = (options: PageOptions): string => page('Handtyped Progress', `<main id="progress-page">
  <h1>Your progress</h1>
  <p id="no-history" hidden>Finish typing a change, and your speed, accuracy and streak will show up here.</p>
  <div id="history" hidden>
    <dl id="tiles"></dl>
    <div id="charts"></div>
    <h2>By language</h2>
    <div id="by-language"></div>
    <details><summary>Last 30 days as a table</summary><div id="by-day"></div></details>
    <p id="storage">Stored only on this computer, without code or file names. <button id="clear" class="quiet">Clear history</button></p>
  </div>
</main>`, options);

export const overviewHtml = (options: PageOptions): string => page('Project Overview', `<main id="overview-page">
  <h1 id="project-name"></h1>
  <p id="overview-status" role="status"></p>
  <div id="overview" hidden>
    <p id="what"></p>
    <h2>Main parts</h2>
    <div id="parts"></div>
    <section id="flow-section"><h2>How it works, step by step</h2><ol id="flow"></ol></section>
    <section id="start-section"><h2>Where to start reading</h2><ul id="start"></ul></section>
  </div>
  <p id="written-by"><span id="written"></span> <button id="rewrite" class="quiet" hidden>Rewrite</button></p>
</main>`, options);
