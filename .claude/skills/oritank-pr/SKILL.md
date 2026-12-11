---
name: oritank-pr
description: Open the pull request for an oritank issue branch. Rebase onto main, keep a single Alembic head and the next Dexie version, run every gate, scan the diff for private data, then write the body and create the PR. Use when a build issue is finished, or when an open PR must be rebased after another merge.
---

# Open an oritank PR

oritank is a **public** repo. One branch per issue (`feat/<n>-<slug>`), and the PR closes that issue. Other issue branches are often built in parallel, so main moves under you; this skill makes the branch land cleanly on top of it.

The user merges, so a PR ends opened and linked, never merged.

## 1. Rebase onto main

```sh
git fetch origin && git rebase origin/main
```

Resolve conflicts by keeping both sides' behaviour. They are usually in the i18n json files, `App.tsx`, `db/local.ts`, `main.py` and `migrations/env.py`.

**Migrations:** run `cd backend && uv run alembic heads`. If it shows two heads, re-point this branch's migration `down_revision` at main's newest revision and rename the file and rev id to the next number.

**Dexie:** in `frontend/src/db/local.ts`, this branch's `version(n)` must be exactly one above main's highest version, and `SCHEMA_VERSION` must match it. Never edit a `version(n)` block that is already on main.

If this branch builds on another issue that has already merged, also wire in what the other PR said must be wired, for example `SchemaSlot` → `SchemaThumb` or `personal.history_ids`. The merged PR's body says what.

*Done when:* the rebase is complete, `alembic heads` prints one head, and the Dexie versions are contiguous.

## 2. Run every gate

Prepend `/c/Users/shini/AppData/Local/Programs/node-v22.23.5-win-x64` to PATH in bash. There is no Docker; the tests start their own embedded Postgres via pgserver.

| Where | Command | Passes when |
| --- | --- | --- |
| `backend/` | `uv run ruff check src tests migrations && uv run ruff format --check src tests migrations` | clean |
| `backend/` | `uv run pytest -q --cov=oritank --cov-report=term-missing` | all green; about 99% coverage, and new modules at or near 100% |
| `frontend/` | `npx tsc -b && npx eslint .` | clean |
| `frontend/` | `npx vitest run --coverage` | all green; new files at 97%+ branches, and the overall branch figure no lower than main's |
| `frontend/` | `npx playwright test` | all specs pass, including the full-stack ones |

The full-stack specs skip silently without a backend, and a skipped spec is not a pass. When the branch touches the frontend, run them against a real backend: [e2e-backend.md](e2e-backend.md).

A branch that changes nothing under `backend/` or `frontend/`, such as docs or `.claude/`, skips this step; say so under Checks.

Fix every failure in code or tests, commit, and run the gates again. Write down the real numbers (test counts, coverage) for the PR body.

*Done when:* every row passes on the rebased head, with nothing skipped.

## 3. Scan the diff for private data

```sh
git diff origin/main...HEAD
```

Read the whole diff. A public repo keeps only invented or openly licensed content.
- **Emails:** only `example.com` addresses.
- **Training data:** numbers in fixtures are invented. No real maxes, bodyweights or training logs.
- **Files that never belong:** rulebook PDFs, the athlete's spreadsheets, Hevy data, Lift Videos, `.env`, `settings.local.json`.
- **Media:** only CC BY-SA, CC0 or public-domain items, each credited. Never Gym visual media or the exercises-dataset images or GIFs.

*Done when:* every changed file has been read and each item above holds.

## 4. Write the body

Use this skeleton, in this order:

```markdown
Closes #<n>

## What
<the behaviour added, one bullet per area: backend, API, phone, docs>

## Decisions
<the hard-to-reverse choices the user accepted, by their plan ids>

## Worth reviewing
<anything beyond the issue's scope, changes to existing tests or config, and a test expectation corrected instead of the code>

## Parallel work
<what a branch merging after this one must wire in, and the migration and Dexie numbers this PR takes>

## Checks
<the real numbers from step 2>

## Security pass
<the cross-athlete 404 tests, input validation, allow-lists>

<the session's PR attribution line>
```

Leave out a section that would be empty, except Checks.

## 5. Create and link

Push with `git push -u origin <branch>`, or `git push --force-with-lease` after a rebase.

Create the PR with the host's `pull_request_create` tool when it is available; it links the PR too. Otherwise use REST. `gh pr create` goes through GraphQL, which drops connections on this machine.

```sh
gh api repos/orianecorral/oritank/pulls -f title="<issue title>" -f head="<branch>" -f base=main -F body=@<body file>
```

Then link the PR with `link_pull_request` when that tool exists. Read CI with `gh api repos/orianecorral/oritank/commits/<sha>/check-runs`.

*Done when:* the PR is open and linked. Report `PR <url>, head <sha>, checks <state>`.
