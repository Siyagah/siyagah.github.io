# Handover: Siyagah Master Architect, 21 Dec 2026 (afternoon, Sydney)

From session_01PL2xbLvVBP3qtCVhnTk51F, which reached about 35% of its context, under the standing rule below.

## STANDING RULE (the owner's, 19 Dec 2026)
**Every Architect session hands over to a fresh session by itself when its context reaches about 35%.**
1. Pause safely and write `claude/HANDOVER-architect-<date>.md`.
2. Commit and push it.
3. Call `create_session` with the same repo and branch, telling the new session to read the handover first.
4. Record the handover in `p/siy.monitor` and tell the owner in one line.
5. Pass this rule on in every handover.

## Read first
1. `CLAUDE.md` BY SECTION (grep its headings), then this file. Then `ARCHITECT.md` only as far as the job needs.
2. The PCF (https://claude.ai/artifact/PhW1KKX28qrqj9dE7Ha8dZ), section `p/siy` (now at version 541; J208 at 5).
   - Get `at` from `date -u +%Y-%m-%dT%H:%M:%SZ`, in its own step, before any write that carries a time.
   - Pin every write with `if_version`. Large docs: ArtifactData `get` with `out_dir` into `.pcf-tmp/` (add `.pcf-tmp/` to `.git/info/exclude`), edit with python, write with `file_path`.
   - No owner "New" marks or PCA lines were open at 21 Dec 2:20pm.
3. The clone is shallow: `git fetch --unshallow origin` before any full app-check (blocks 51, 52, 54, 56, 59 need history).
4. App-check parts: one script file per part (`node tools/app-check.mjs --only $(seq -s, A B) > log 2>&1`), run in the background with `timeout: 7200000`, at most 2 at a time: 1–45, 46–62, 63–87, 88–140, 141–180 (63–87 and 88–140 take about 70 min each).

## Done this session
- PR #377 (previous handover) merged.
- **v06.26 is live: PR #374 (J208 R1a, pack format, switch OFF)**, renumbered from v06.25, main merged in, merged 21 Dec 01:43Z at c26856f.
  - Block 52 alone: 93/93. Full app-check on c26856f: 1–45 7 fail (22c, 44a, 45a), 46–62 1175/1175, 63–87 19 fail (72 parallel-load, 77e, 78a-1, 80h, 84d), 88–140 34 fail (90a/d/e, 91f, 93a, 94a, 104, 112a, 123@390, 135c), 141–180 12 fail (149h, 167d, 170c blocked host). All on the known list. 168g did NOT fail this time.
  - CLAUDE.md: v06.26 added; v06.19–v06.21 moved to `claude/ROUNDS-HISTORY.md`, their rules added to the standing list (five rounds now kept).
  - PCF: J208 line j208d4, What's New `wn626`, monitor.
- **R1b filed as issue #378** (v06.27, the pack writer, switch OFF). Its check is **block 181** (180 is J224's). It warns the builder about `_S1Lazy` (read `r.json` as `add()` does, never re-stringify).

## NEXT
1. **Watch issue #378 / its PR** (the builder). Review: the writer only runs while `_pkOn()`; switch off = v06.26 behaviour; `--only 179,180,181,51,107,176`. Then the full check (D8 does not strictly apply to a builder round, but the habit is the full check before merge), merge, What's New line, J208 line. Then draft R1c (reader, seeding, switch on; design `claude/SYNC-PACKS-PLAN.md`).
2. **J226:** 123@390 (win-j103) fails on main; 168g did not fail this run (maybe timing). Diagnose 123@390.
3. **J225:** a new device's first full read peaks ~14×. In `_s1PagedRead` (index.html ~35464) a fresh device merges only when `_frMergeDue(pg)`; a non-fresh RE-read (`rr`) merges only at the end, so every page's `rec` text is held. Idea: compact (`_s1RepCompact`) each page's records that equal the local record straight away, and for a fresh device merge + compact per page. Target ≤ 4× at 20,000 notes (`claude/j224/mem-cycle.mjs` measures it). It is a sync change: full check + the sync blocks.

## Known failures on main in this container (not caused by a round)
- 22c, 44a/45a, 77e, 78a-1, 84d, 90 (a/d/e), 91f, 93a, 94a, 104, 112a, 123@390, 168g (J226; 168g passed on 21 Dec).
- Block 60 can time out under parallel load; it passes alone.
- 149h/167d/170c: a blocked network host.
- Timing only: 157f, 58g, 160a.
- Only under parallel load: 72, 75e, 80h, 86, 135c.
- Jobs J211–J223 cover them.

## Carried forward
- **J206 (j206n2):** the tablet's data must NOT be cleared. Ask whether the tablet's Zabs now show on the phone and the computer.
- **J201 j201n9 (tick box):** may branches `ci/full-check-362` and `abr/fullcheck-362` be deleted? Not without a yes.
- **J224 j224n1/j224x1:** still waiting on a 🩺 Diagnostics screenshot from the computer (the real notebook size).
- **Calendar J195** rounds 2 and 3, after the sync work.
- **Owner checks still open:** J207, J209, J210.
- Keep working, never idle.

## Practical
- **Commit trailer:** `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, then `Claude-Session: <your session link>`. Never put a model id in commits or PRs.
- **PR body** ends with "🤖 Generated with [Claude Code](https://claude.com/claude-code)" and the session link.
- The repo is `Siyagah/siyagah.github.io` (the lower-case name redirects).
- This machine cannot reach siyagah.github.io (the proxy returns 403).

## Update, 21 Dec 2026 5:50pm Sydney (second Architect session)
- **v06.27 is live** (J208 R1b, pack writer, switch OFF; issue #378, PR #380, merged d1686fa). Full app-check on the exact commit: only known failures (1–45: 7; 46–62: 0; 63–87: 20; 88–140: 32; 141–181: 12, all on the known list; 179–181 pass). PCF: What's New wn627, J208 line j208d5, monitor.
- **J226, part 1 fixed, NOT yet merged:** 123@390 failed because v06.20's writing room hides 💾 Save while the caret is in the text; the check typed then tapped Save. `tools/win-j103.mjs` now blurs first (51/51). On branch `claude/j226-j225` (commit 9f42c42); it has no version bump, so it ships with the next round (ship-check wants a bump). 168g passed again; leave J226 open for it.
- **J225 measured, not fixed:** `node claude/j224/mem-cycle.mjs 4000 6000` = PEAK receiving 276 MB (11.6x), at rest 2.2x. Merging every page instead of every 5 (`_FR_MERGE_PAGES=1`) changed NOTHING (275 MB), so the merge cadence is not the cause. Suspect the fake cloud's delivery / SDK snapshot copies / uncollected garbage (usedSize includes garbage), not the replica. Next: take heap snapshots at the peak (or force GC between pages) before changing code; do not ship a guess.
- NEXT: R1c (reader, seeding, switch on; `claude/SYNC-PACKS-PLAN.md`), then J225 attribution, then merge the J226 test fix with it.
