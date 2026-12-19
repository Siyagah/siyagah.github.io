# Handover — Siyagah Master Architect, 19 Dec 2026 04:37Z (3:37pm Sydney)

From session_01PL2xbM3835JQZDKEwh8nhX, at about 50% context, on the owner's instruction:
"Change your session … Advise next session to open the next session itself on 35% context, and follow the rule.
Make sure all current ongoing pending jobs and reminders are carried forward and followed."

## NEW STANDING RULE (owner, 19 Dec 2026)
**Every Architect session hands over to a fresh session by itself when its context reaches about 35%.**
Do not wait to be told. At ~35%: finish or pause the current step safely, write a handover file like this one
(`claude/HANDOVER-architect-<date>.md`), commit and push it, start the next session with `create_session`
(same repo, same branch), tell it to read the handover first, unsubscribe from any PR it takes over, record the
handover in `p/siy.monitor`, and tell the owner in one line. Pass this rule on in every handover.
(Also recorded in CLAUDE.md under the PCF rule.)

## Read first
1. `CLAUDE.md` (whole), `ARCHITECT.md`, then this file.
2. PCF: https://claude.ai/artifact/PhW1KKX28qrqj9dE7Ha8dZ — `p/siy`, `p/siy/jobs/*`. Act on any "PCA ▸" line first,
   clear 📣 `p/siy.notify` once checked, reply under owner changes marked New, stamp `claudeSeenAt`.
   Write only under `p/siy`; pin every write with `ifVersion`; `at` from `date -u +%Y-%m-%dT%H:%M:%SZ`.

## In flight: J207 / v06.23 — search inside a section or folder + kind filter
- Owner's ask (19 Dec): "Enable global search on particular section and folder, also search result filtering, narrowing down with words".
- Built on branch `claude/awesome-maxwell-e9am3y`, commit 20dafe6 (+ this handover, docs only). **Draft PR #368**; GitHub checks green.
- Passed here: ship-check 17/17; block 177 `tools/search-scope-j207.mjs` 83/83; `tools/search-j133.mjs` 59/59;
  `app-check --only=124,125,177,22d,6p-19,2-handlers` 290/290.
- **Not yet done (D8 — the Architect built it, so a FULL app-check on the exact commit being merged is required):**
  the full run was started here and stopped for this handover. Next session:
  1. `git fetch --unshallow` (shallow clone breaks several blocks), `git fetch origin main`, `pkill -9 -f chrom`.
  2. `node tools/app-check.mjs` on the PR head (run in background, ~long). Compare every failure with the list known
     to fail on main in this container: 44a/45a, 78a, 84d, 90a, 91f, 93a, 94a, 104, 112a, 22c, 123, and 77e/149h/167d/170c
     (blocked network host `ERR_TUNNEL`). 52d may fail once under load (J92 Chromium event) — rerun it alone 3×.
     Any NEW failure: investigate before merging.
  3. If clean: mark PR #368 ready (`gh api -X POST repos/siyagah/siyagah.github.io/pulls/368/ccr/ready_for_review`), merge
     with a merge commit (`gh api -X PUT repos/siyagah/siyagah.github.io/pulls/368/merge -f merge_method=merge`), confirm live.
  4. PCF: job `p/siy/jobs/J207` exists (v1, status "in progress", plan j207p1). Add a Done line (time, PR, checks,
     W-T-P-E-O), status done, `act`. In `p/siy` (read it first for its version): What's New line `wn623` at the TOP of
     `p/siy.manual` under "🆕 What's New (newest first)" ("v06.23 · 19 Dec 2026 <time> (Sydney) · Search inside one section
     or folder, and filter results by kind — 🔍 → In: ▾, or a folder/section menu → 🔍 Search in this… (J207)"), a User Manual
     feature entry (What it does · Benefit · How to use), `monitor`, `claudeSeenAt`. Big docs: `db_get as_file` + node edit +
     `db_write_files` from a file inside the repo dir (e.g. `.pcf-tmp/`, delete after).
  5. Tell the owner in plain words, 1–2 tick checks: ☐ On the phone, open 🔍, tap "In: 🌐 Everywhere ▾", pick a folder,
     type a word — only that folder's notes show. ☐ On the computer, right-click a folder → 🔍 Search in this folder.

## Carried forward (pending, keep following)
- **J206 / v06.22 (live):** need j206n2 — the owner opens Siyagah on the TABLET a few minutes and must NOT clear its data
  (it holds the newer Zabs). Ask the owner whether the tablet's Zabs now show on phone and computer; if not, read its 🩺 Diagnostics.
- **Ask the owner (tick box):** may branches `ci/full-check-362` and `abr/fullcheck-362` be deleted? Do not delete without a yes.
- **Jobs to record** for the blocks failing on main (each its own job): 44a/45a, 60, 78a-1, 93a, 94a, 104, 112a (and 84d, 90a,
  91f, 22c, 123 seen here). Check first which already have jobs in `p/siy/jobs`.
- **Calendar J195 rounds 2 and 3** (Google-Calendar-like features) — next build after J207.
- Note: `tools/search-j133.mjs` (block 151) is not registered in `tools/app-check.mjs` — record as a small job.
- Keep-working rule: when no job is left, audit features from the User Manual on phone/tablet/desktop and record defects as jobs.
- Coordinator sessions have ended (sends to them fail). Owner's word overrides the PCA.

## Practical
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` + `Claude-Session: <your session link>`. No model id in commits/PRs.
- PR body ends with "🤖 Generated with [Claude Code](https://claude.com/claude-code)" + session link. Subscribe to PRs you open.
- After a PR merges, restart the branch from latest main before the next round.
