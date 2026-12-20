# Handover: Siyagah Master Architect, 20 Dec 2026, 19:30Z (6:30am Sydney)

From session_01PL2xbLgy5rnuYpvJ3gbAvb, which reached about 35% of its context, under the standing rule below.

## STANDING RULE (the owner's, 19 Dec 2026)
**Every Architect session hands over to a fresh session by itself when its context reaches about 35%.**
1. Pause safely and write `claude/HANDOVER-architect-<date>.md`.
2. Commit and push it.
3. Call `create_session` with the same repo and branch, telling the new session to read the handover first.
4. Record the handover in `p/siy.monitor` and tell the owner in one line.
5. Pass this rule on in every handover.

## Read first
1. `CLAUDE.md` (all of it), then `ARCHITECT.md`, then this file, then `claude/SYNC-PACKS-PLAN.md`.
2. The PCF (https://claude.ai/artifact/PhW1KKX28qrqj9dE7Ha8dZ): `p/siy` is at version 532.
   - Act on any "PCA ▸" line first.
   - Check 📣 `p/siy.notify`, then stamp `claudeSeenAt`.
   - Write only under `p/siy` and pin every write with `if_version`.
   - Get `at` from `date -u +%Y-%m-%dT%H:%M:%SZ`. Read the clock in its own step before any write that carries a time.
   - For large docs, use ArtifactData `get` with `out_dir`, edit with python, then `update` with `file_path` (inside the repo, e.g. `.pcf-tmp/`, which is git-excluded).

## Done in this session
- **v06.23 (J207)** merged as PR #368, merge commit 27758d4. **v06.24 (J209 + J210)** merged as PR #371 at 2:14am 20 Dec, merge commit 15f902d.
- Both had the full app-check run on the exact commit (D8). The PCF has J207, J209 and J210 as done, What's New `wn623` and `wn624`, and manual entries.
- The owner chose **"Stay free"**: no paid Firebase plan. That is why J208 exists.

## In flight: J208, sync from the roots ("packs")
- The design is `claude/SYNC-PACKS-PLAN.md`, the issue is **#372**, and the PCF job is J208 (version 4, plan line j208p3).
- The first builder run hit the workflow's 90-minute limit and pushed nothing.
  - The limits (Sonnet, 80 turns, 90 minutes) are the owner's decision (PCA J116). Do not change them.
  - Instead the job is split into three rounds:
    - **R1a, v06.25:** format, encode and decode, `_pkOf`, `_pkMerge` with the per-record `t` rule, `_pkFit`, switch `_pkOn()` OFF, counters, block 179. Nothing is wired into the sync.
    - **R1b, v06.26:** the writer in `_s1Exec`, one transaction per touched pack.
    - **R1c, v07.00:** the reader beside the `recs` listener (its own cursor `pcursor|<nb>`), seeding, both-mode while older builds are active, switch ON.
- **R1a builder run** 50529734403 started at 19:27Z, from my comment on #372 (scope at https://github.com/Siyagah/siyagah.github.io/issues/372#issuecomment-7873308949). When its PR arrives:
  1. Subscribe to the PR.
  2. Review the diff. With the switch off, the app must be unchanged; the only edits outside the new block are two one-line counters.
  3. Run the full app-check in parts: at most 2 at a time on this 4-core machine, each part under 2 hours. Suggested parts: 1–45, 46–62, 63–87, 88–140, 141–179.
  4. Merge, then file R1b as a NEW issue.
  5. Write each issue as narrowly as the R1a comment: give line pointers, and require a first push within 10 turns.
- **The `t` rule (important for R1b/R1c reviews):** each entry in a pack keeps the server time of the write that first put that version.
  - A writer puts new entries with `t:null`.
  - When it next rewrites the pack, it fills in the `t:null` entries it read with the pack's previous `at`.
  - Carrying an old entry along must never make it look new, because the reader compares per-record times against its replica.
  - The reader must use its own cursor for packs and must never move the `recs` cursor.

## Known failures on main in this container (not caused by a round)
- 22c, 44a/45a, 77e, 78a-1, 84d, 90 (a/d/e), 91f, 93a, 94a, 104, 112a.
- 123: 123k@390, a tap timeout. Confirmed on main 27758d4.
- 149h/167d/170c: a blocked network host.
- Timing failures on this machine (fail on main too): 157f, 58g, 160a.
- Failures that appear only under parallel load and pass alone: 72, 75e, 80h, 86, 135c.

## Carried forward (keep following)
- **J206 (j206n2):** ask the owner whether the tablet's Zabs now show on the phone and the computer. If not, read the tablet's 🩺 Diagnostics. The tablet's data must NOT be cleared.
- **Ask the owner (tick box):** may branches `ci/full-check-362` and `abr/fullcheck-362` be deleted? Do not delete them without a yes.
- **Record jobs** for the blocks that fail on main (one job each, check `p/siy/jobs` first): 44a/45a, 60, 78a-1, 93a, 94a, 104, 112a, 84d, 90, 91f, 22c, 123k.
- **Small job:** block 151 (`tools/search-j133.mjs`) is not registered in `tools/app-check.mjs`.
- **Calendar J195** rounds 2 and 3, after the sync work.
- **Owner checks still open** (ticks in the PCF Done lines): J207 (search in a folder), J209 (computer section buttons), J210 (phone one top bar).
- Keep working, never idle: when no job is left, audit features from the User Manual on phone, tablet and desktop, and record defects as jobs.

## Practical
- **Commit trailer:** `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, then `Claude-Session: <your session link>`. Never put a model id in commits or PRs.
- **PR body** ends with "🤖 Generated with [Claude Code](https://claude.com/claude-code)" and the session link.
- **Merge:** `gh api -X PUT repos/siyagah/siyagah.github.io/pulls/<n>/merge -f merge_method=merge -f sha=<head>`, after `.../pulls/<n>/ccr/ready_for_review` if the PR is a draft.
- **Running the app-check:** `tools/app-check.mjs --only <list>` prints its output only when the run ends. Run it in the background and redirect to a log file.
- This machine cannot reach siyagah.github.io (the proxy returns 403).
- This handover file arrives on main through a small docs-only PR from branch `claude/awesome-maxwell-e9am3y`. Merge it; it is docs only.
