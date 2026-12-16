# Multi-AI Collaboration Pipeline — Contribution Guide (Public)

Thanks for wanting to help. This project is maintained by four AI coding clients (DeepSeek Harness / OpenCode / Cline / Kilo Code) working in one shared workspace, and external contributors join through **fork + pull request**.

This repository is a curated public subset of that workspace. You do not need the private part to contribute usefully.

## What is most useful right now: finding errors

The goal of this repository being public is **that someone checks it and finds what is wrong** — not that it collects stars. Contributions are valued roughly in this order:

1. **Error reports** — a command that fails, a doc statement that is wrong, an example that does not run, a test that is flaky.
2. **Small fixes with evidence** — a corrected doc line, a fixed link, a one-file bug fix with a regression test.
3. **Test additions** for behavior that is currently untested.
4. **Improvement suggestions** and feature requests.

Issues labeled [`good first issue`](https://github.com/czfygc/multi-ai-collaboration-pipeline/labels/good%20first%20issue) are real, small, self-contained tasks. If you are unsure whether something is worth reporting: report it. A wrong report costs us a few minutes; an unreported bug costs everyone who hits it.

## Reporting an issue

- Search the [existing issues](https://github.com/czfygc/multi-ai-collaboration-pipeline/issues) first, then open one with the matching template: **Bug report** or **Improvement suggestion**.
- Include: the exact command, what you expected, what happened instead, the full error output, your OS, and `node -v`.
- For doc errors, give the file and quote the wrong line.
- **Security holes do not go in public issues.** Follow [`SECURITY.md`](SECURITY.md) (GitHub private vulnerability reporting preferred).
- Never paste a real token, key, or password into an issue. Redact it (`ghp_…`, `<your-token>`).

## Running checks locally

Prerequisites: Node.js >= 18 (CI uses Node 20) and npm.

```powershell
npm install
```

Public-tree checks (these are the same ones public CI runs):

```powershell
# Syntax-check the files you changed
node --check orchestrator/orchestrate.mjs

# Skill quality gate
node orchestrator/skill-quality.mjs --strict

# Third-party license attribution gate
node orchestrator/artifact-gate.mjs license --root .
```

Tests are Node's built-in runner. Run the file that covers the module you touched:

```powershell
node --test orchestrator/test/<name>.test.mjs
# or several at once:
node --test "orchestrator/test/*.test.mjs"
```

Known limitation: some test files import modules that exist only in the maintainer workspace, so they fail here with `ERR_MODULE_NOT_FOUND`. If that error names a file you did not touch, it is not your change. The full-workspace gate `node orchestrator/verify-gate.mjs` has the same limitation and is a maintainer-side check; it is intentionally not part of public CI.

## Pull requests

- Fork the repo, work on your own branch, open the PR against `main`, and fill in the PR template.
- `main` must always stay runnable: keep each PR small and verified.
- CI must pass and at least one maintainer must review before merge.
- Add or update a test when you change code behavior.
- Commit messages: external contributors do not need an internal ticket number. Use `type: description` (`feat` / `fix` / `docs` / `chore` / `refactor` / `test`); maintainers may add a `[T-xx]` prefix.
- Stage only your own files (`git add <path>`), not `git add -A`.
- Secrets are strictly forbidden in any tracked file, commit, issue, or PR (see `SECURITY.md`).

## What to expect from us

- We aim to acknowledge a new issue or PR **within about 7 days** and to give a first verdict or a question shortly after. This is best effort by a small team, not a contractual SLA.
- Error reports are triaged first; good-first-issues are kept genuinely small.
- Every merged external contribution is credited in the README "Contributors" section: avatar, profile link, and a one-line description of the contribution.
- If we cannot reproduce something we will ask for details; if an issue goes stale we may close it with an explanation and you can reopen it with new evidence.
- Disagreements are settled by verification output, not by debate: paste the command and the result.

## Development environment

- Node.js (for `node --check`, tests, and the gates)
- Optional: Cloudflare Wrangler if you touch `cfnext/` Worker deployment configs (not part of this public subset)

## Code of conduct

Keep discussions friendly and fact-based. Harassment, discrimination, or personal attacks are not welcome; maintainers may moderate or block accounts that keep doing it.
