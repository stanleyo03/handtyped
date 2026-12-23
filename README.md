# Handtyped

Type the code your AI agent proposes before it lands, and learn it as you go.

When Claude Code wants to change a file, Handtyped opens the change in VS Code and Claude waits. You type the new code over grey text, like a typing test, and the change is applied once you finish with at least 90% accuracy. Your typos never reach your files: Claude applies its own version.

## Set up

You need VS Code 1.100 or later, Claude Code 2.1.295 or later, and [Node.js](https://nodejs.org) 18 or later on your PATH.

1. Install the extension and open your project in VS Code.
2. Run **Handtyped: Enable for This Workspace** from the Command Palette.
3. Ask Claude Code for a change, in any terminal.

Enabling adds hooks to `.claude/settings.local.json`. That file holds a path from your computer, so keep it out of version control. **Handtyped: Disable for This Workspace** removes them again. If you uninstall the extension without doing that, each project cleans itself up the next time Claude Code is used there.

## Typing a change

- Indentation, blank lines, comments, imports, boilerplate (such as the head of an HTML page) and special characters are filled in for you.
- A **briefing** above the code says why the change is made, what the file is for and what uses it, so you can work in code you did not write. It opens in full the first time you meet a file. **Used by** comes from searching your code, so it can miss unusual imports. Claude writes the rest, which counts towards your usage.
- **Project overview** (or **Handtyped: Show Project Overview**) opens a two-minute guide to the project: its main parts, how they work together and where to start reading. Claude writes it once, for projects with at least five code files. It is kept in VS Code's storage, not in your project.
- Mistakes turn red and the cursor moves on. Backspace to fix them.
- **Tab** finishes the word you are typing, or fills in the next one if you haven't started it. Set `handtyped.tabCompletion` to `line` to fill in the rest of the line instead. What it fills in does not count towards your speed or accuracy.
- Pasting is off. To reach the buttons from the keyboard, press Esc and then Tab.
- Your speed counts only while you type. Pauses longer than five seconds are left out.
- **Explain this** explains the code you select, or the current line. It shows what VS Code knows about a name, then asks Claude. This uses your Claude Code login and counts towards your usage.
- **Comments** above the code explain it as you type. **Default** covers complicated logic, **Verbose** explains nearly every line for a language you are new to, and **None** turns them off. Claude writes them for each change, which counts towards your usage. They are never saved to your files.
- Code has the syntax colours of your VS Code theme. They are faded until you type them.
- **Theme** changes the colours of the tab. **Match VS Code** is the default.
- After a change of three lines or more, a **quick check** may ask one question about it. The change is already applied, and you can skip the question with Esc. Claude writes it, which counts towards your usage.
- **Snooze** pauses Handtyped for this window. Until it ends, Claude Code applies changes itself. Click the status bar to resume.
- **Handtyped: Show Progress** shows your speed, accuracy and streak. The history stays on your computer and never includes code or file names.
- **Skip .css files** (or whatever the file is) lets Claude Code apply that kind of file itself, now and in future. **Handtyped: Choose Files to Type** shows the full list.
- **Reject** sends the change back to Claude with your reason.
- You can close the tab and come back through the status bar. What you typed is kept until VS Code closes.

## Settings

| Setting | Default | |
|---|---|---|
| `handtyped.minAccuracy` | `90` | Accuracy needed to apply a change |
| `handtyped.comments` | `default` | Comments while you type: `none`, `default` or `verbose` |
| `handtyped.fillIn` | imports, comments, boilerplate | What is filled in for you. You can add semicolons, commas, brackets and quotes |
| `handtyped.maxLines` | `0` | Most lines you type per change; the rest is filled in. `0` means no limit |
| `handtyped.onMistake` | `continue` | `continue` marks a wrong key red and moves on, `wait` holds the cursor until you press the right one |
| `handtyped.theme` | `vscode` | Colours of the typing tab and the progress page |
| `handtyped.syntaxHighlighting` | `true` | Colour code by its syntax |
| `handtyped.briefing` | `true` | Explain what each change and its file are for, and write a project overview once |
| `handtyped.quickCheck` | `true` | Ask one question after a change |
| `handtyped.tabCompletion` | `word` | How much Tab fills in: a `word`, the rest of the `line`, or nothing (`off`) |
| `handtyped.exclude` | `*.md`, `*.json`, `*.lock`, `*.yml`, `*.yaml`, `*.txt` | Files you do not have to type |
| `handtyped.claudePath` | `claude` | Claude Code program used for comments, questions and explanations |
| `handtyped.explainModel` | `haiku` | Model used for comments, questions and explanations |

## Privacy

- Handtyped has no telemetry. Your typing history stays on your computer.
- Handtyped asks Claude through your own Claude Code login. This is what it sends:

  | For | Sent |
  |---|---|
  | Comments, quick checks and explanations | The change you are typing and the lines around it. Explanations also include what the briefing says |
  | Briefings | The changed file, lines from up to five files that import it, your last three requests to Claude Code in that session, and the project overview |
  | Project overview | The README, the names of your files, the project's manifest such as `package.json`, and the start of up to 12 central files |

- Briefings and the overview leave out files that git ignores, links that lead out of the project, and files whose names suggest secrets, such as `.env`, keys and credentials. A secret written into ordinary code is not recognised. If a project uses git but git can't be run, there are no briefings.
- Your requests to Claude Code are kept in memory only, until VS Code closes.
- To send nothing unless you ask, set `handtyped.comments` to `none`, and `handtyped.quickCheck` and `handtyped.briefing` to `false`.
- Claude Code reaches the extension through a small server that only your own computer can connect to.

## Limits

- Claude is told to change code only with its edit tools, and shell commands that write code into the project are blocked. Handtyped recognises them by reading the command, so an unusual one, such as a script that changes files it does not name, can still get through.
- Notebook edits are not caught.
- If VS Code is closed, edits in an enabled project are blocked, including files you excluded.
- Only Claude Code is supported.
- Syntax colours come from the grammar and theme alone, so a few names may be coloured differently from your editor. Files over 5,000 lines are shown without them.

## Development

```
npm install
npm run verify            # typecheck, lint, build and test
node test/harness.ts      # the typing tab in a browser, without VS Code
```

Press F5 in VS Code to try the extension in a new window.

## Licence

[MIT](LICENSE). The open-source software it includes is listed in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt).

Handtyped is an independent project, not affiliated with or endorsed by Anthropic.
