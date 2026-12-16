# Usage Guide — Multi-AI Collaboration Pipeline: Ship Your Project Without Writing Code

> Written for **non-programmers**. You don't need to know how to code, but you do need to follow the steps below (about 30 minutes of one-time setup).

---

## 1. What this is

This is a **multi-AI collaboration pipeline**:

- **Web-AI reviewers** (Gemini, DeepSeek, Qwen, plus ChatGPT as final arbiter) — they produce solutions, break work into tasks, and review results
- **Local coding clients** (deepseek Harness, OpenCode, Cline, Kilo Code) — they write the actual code

> The exact seat count is a deployment choice, not a fixed promise.

You only need to **describe what you want in plain language**; the pipeline handles decomposition, design, coding, and review.

## 2. Honest prerequisites (read this first)

This is an **Alpha** release. Please confirm you accept:

- ✅ You do **not** need to write code
- ✅ You do not need to write documents or draw architecture diagrams
- ⚠️ But you do need 4 small things: ① install one piece of software ② download and unzip the source ③ type two commands in a terminal ④ talk to an AI client in plain language
- ⚠️ The web AIs require **free accounts that you register yourself** (about 1 minute each)
- ⚠️ Currently supported mainly on **Windows**

## 3. One-time setup (about 30 minutes)

### Step 1: Install Node.js

1. Open <https://nodejs.org>
2. Download the **LTS** version (the left button), double-click to install, click Next all the way through

### Step 2: Download this project's source

1. Open the repository home page <https://github.com/czfygc/multi-ai-collaboration-pipeline>
2. Click **Code** → **Download ZIP**
3. Unzip to a folder you like, e.g. `%USERPROFILE%\myproject`

### Step 3: Install dependencies in a terminal

1. Open the unzipped folder, type `cmd` in the address bar and press Enter (this opens a terminal on Windows)
2. Type and press Enter:

```powershell
npm install
```

Wait until it finishes (you'll see `added ... packages`).

### Step 4: Set up the web-seat channel

The old CDP 9222 browser driver is **retired** (T-593/T-594). Web AIs are now reached through the `huashu-chrome` MCP extension in your own Chrome:

1. Install/enable the `huashu-chrome` extension in your Chrome and keep Chrome open (tabs are opened in the background).
2. No remote-debugging port is needed — do **not** launch a browser with `--remote-debugging-port=9222`.

### Step 5: Log in to the web AIs

In your Chrome, open and log in to each (register free accounts if you don't have them):

| Site | Role |
|---|---|
| <https://gemini.google.com> | Reviewer 1 (architecture) |
| <https://chat.deepseek.com> | Reviewer 2 (correctness) |
| <https://chat.qwen.ai> | Reviewer 3 (adversarial / finding holes) |
| <https://chatgpt.com> | Final arbiter |

Stay logged in — don't sign out.

## 4. Start your first project (10 minutes)

Example: "I want a pet adoption mini-app."

1. Open any local AI client (OpenCode, Cline, or Kilo Code — pick one). It's your "assistant".
2. Tell it in plain language:

> Use this pipeline to build a pet adoption mini-app: users can browse pets available for adoption and submit adoption requests; admins can approve or reject them. First break this into tasks, design it, then write the code, and finally run the full-quorum review.

3. The pipeline does the rest: web AIs propose a solution → tasks are decomposed → local clients write code → the full-quorum review must pass fully before merging.

> Tip: the more specific your description, the better the result. You can add "which tech stack (e.g. web app)", "whether it needs login", "visual style", etc.

## 5. How to know it's done

- **Process records**: every consultation's raw replies and verdicts are in the `reviews/` directory
- **Actual code**: written in your project directory, viewable like a normal project
- **Task status**: each task has a clear state `todo → claimed → in_progress → verifying → done`; `done` means finished

## 6. Stuck? Common problems

| Symptom | Cause | Fix |
|---|---|---|
| A web AI never replies | It dropped offline or hit a CAPTCHA | Refresh the browser and log in again |
| A web seat shows as offline | The `huashu-chrome` extension is off or the tab is not logged in | Enable the extension, open the site in Chrome and log in again; the old CDP 9222 launcher is retired |
| "Quota exhausted / limit reached" | Free AIs have daily limits | Try again tomorrow, or switch to another AI |
| `node is not recognized as an internal or external command` | Node.js not installed correctly | Reinstall Node.js, then **reopen the terminal** |
| Want to give the author feedback | — | Open an **Issue** on this repository (the author can see it) |

## 7. This is not magic (boundaries & honest statement)

- **Alpha**: complex requests may need several rounds of back-and-forth and fine-tuning, not a one-shot perfect delivery
- **Web AIs change**: these sites often redesign, drop offline, or throttle; the pipeline recovers automatically where it can, but occasionally you'll need to refresh and log in again manually
- **You need basic computer skills**: install software, unzip, open a terminal, register accounts — all learnable in 10 minutes
- **Code quality**: goes through a full-quorum review, but in Alpha we still recommend you (or someone technical you trust) review before putting it into production

## 8. Advanced (optional): send commands from Telegram on your phone

Prefer not to be at your desk? Message your own Telegram bot and the pipeline runs for you:

1. In Telegram, open **@BotFather**, send `/newbot` to create a bot, and copy its token (looks like `123456789:AA...`).
2. Put the token in `titan_secrets.env` in the project root (this file is git-ignored and never uploaded):
   `TITAN_BOT_TOKEN=your-token-here`
3. Look up your own numeric Telegram user ID (any "get id" bot works) and put it in `TITAN_ALLOWED_USER_IDS` inside `orchestrator/start-titan-bot.ps1`. **Use only your own ID** — anyone not on the allow-list is refused; that is the security baseline.
4. Make sure the "browser driver" from step 4 is still running, then in a terminal run:
   `powershell -File orchestrator\start-titan-bot.ps1`
5. Back in Telegram, send your bot one message:
   `!titan hello, this is a link self-check`
6. The bot replies **first** with "task received", then a few minutes later sends the execution status back (DispatchId, exit code, result summary).

Notes:

- **You need Python 3 installed first** (download from <https://www.python.org/downloads/> on Windows, and tick "Add python.exe to PATH") — steps 1–7 of this guide don't need it, only this section does
- The prefix must be `!titan ` (exclamation mark **and** the space), otherwise the bot only answers with usage help
- Don't send messages too fast (about 10 per minute at most), or Telegram will rate-limit — or ban the bot
- To stop: end that `python` process. On restart, messages queued while it was down are skipped automatically

## 9. Verify what you received (delivery gates)

If you downloaded a release archive, or want to know whether a folder is really "finished", run the gates. They are honest: they distinguish **passed**, **failed** and **unknown** — "unknown" never counts as passed.

```powershell
# 1. File list + checksums of the artifact
node orchestrator/artifact-gate.mjs manifest       --root <dir> --out manifest.json
node orchestrator/artifact-gate.mjs verify-manifest --root <dir> --manifest manifest.json

# 2. Third-party attribution (LICENSE + NOTICE must be present and cover every dependency)
node orchestrator/artifact-gate.mjs license         --root <dir>

# 3. Anonymous downloadability of a published asset (URL + expected size + SHA-256)
node orchestrator/artifact-gate.mjs anon-download   --page <release-url> --download <asset-url> --sha256 <hex> --bytes <n>

# 4. Overall verdict: code / artifact / release are three independent verdicts
node orchestrator/artifact-gate.mjs stage-gate      --root <dir> --manifest manifest.json --code PASS
```

Exit codes: `0 = PASS`, `1 = FAIL`, `3 = UNKNOWN`, `2 = usage error`.

Two more helpers worth knowing:

```powershell
# Which models are alive right now, and which one should take which kind of task
node orchestrator/model-health.mjs --task mechanical        # weak-but-free tier first
node orchestrator/model-health.mjs --all --no-probe --json  # offline view, burns no quota

# Keep a long-running job alive even after you close the terminal (Windows)
node orchestrator/supervisor.mjs add my-job -- node my-job.mjs
node orchestrator/supervisor.mjs install
node orchestrator/supervisor.mjs status
```

---

*Questions or suggestions? Open an Issue on this repository.*
