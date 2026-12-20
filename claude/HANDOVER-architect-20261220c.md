# Handover: Siyagah Master Architect, 20 Dec 2026 (evening, Sydney)

From session_01PL2xbKreidJgWW7QvGoDgG, which reached about 35% of its context, under the standing rule below.

## STANDING RULE (the owner's, 19 Dec 2026)
**Every Architect session hands over to a fresh session by itself when its context reaches about 35%.**
1. Pause safely and write `claude/HANDOVER-architect-<date>.md`.
2. Commit and push it.
3. Call `create_session` with the same repo and branch, telling the new session to read the handover first.
4. Record the handover in `p/siy.monitor` and tell the owner in one line.
5. Pass this rule on in every handover.

## Read first
1. `CLAUDE.md` BY SECTION (grep its headings), then this file. Then `ARCHITECT.md` only as far as the job needs.
2. The PCF (https://claude.ai/artifact/PhW1KKX28qrqj9dE7Ha8dZ), section `p/siy`.
   - Get `at` from `date -u +%Y-%m-%dT%H:%M:%SZ`, in its own step, before any write that carries a time.
   - Pin every write with `if_version`.
   - Large docs: ArtifactData `get` with `out_dir` into `.pcf-tmp/` (already in `.git/info/exclude` here; add it in a new clone), edit with python, write with `file_path`.
3. The clone is shallow: run `git fetch --unshallow origin` before any full app-check (blocks 51, 52, 54, 56 and 59 need history).
4. App-check parts: write the command into a script file and run it in the background with `timeout: 7200000`. The default 30-minute limit kills a part before it reports. Run at most 2 parts at a time: 1–45, 46–62, 63–87, 88–140, 141–180. Parts 63–87 and 88–140 take about 70 min each.

## 1. J224: DONE. v06.25 is live (PR #376, merged 20 Dec 11:00Z after the full check on head 5f94db7)
- **What changed:** the replica holds a note this device holds the same without a second text copy (`lz`/`eq`, `_s1RepCompact`, `_s1RepFill`, `_S1Lazy`, `_rcJsonW`). See v06.25 in CLAUDE.md and CHANGELOG.md.
- **Measured** at 20,000 notes on a phone profile:
  - At rest: 730 → 253 MB.
  - Start-up peak: 1,055 → 454 MB (3.8×; the target was 3.5×; the rest is loading the notebook itself).
  - Plan B (skip the start-up merge) gave no gain, so it was not built.
- **Checks:**
  - Full app-check: every failure is on the known list.
  - Block 60 passes when run alone.
  - 123@390 and 168g fail the same on main: job **J226**.
- **PCF:** J224 has its Done line, and What's New `wn625` is added. The owner is asked to check the phone (j224x1).
- **Note:** the manual's What's New has no lines for v06.21–v06.24 (top is wn620). Add them if the owner wants them.
- **Follow-ups:**
  - **J225:** a new device's first full read peaks at ~14×. Merge as the pages arrive; target ≤ 4×.
  - **J226:** the two failures above.

## 2. NEXT: PR #374 (J208 R1a, packs format, switch OFF): renumber to v06.26, then check and merge
- It was built as v06.25. J224 took v06.25, so #374 must become **v06.26** on its branch. Change these:
  - The meta tag.
  - The `app-version-tag` placeholder.
  - `sw.js` VERSION `'v06.26.01'`.
  - CLAUDE.md "Current version" and its five-rounds entry (then the oldest round, v06.19, moves to `claude/ROUNDS-HISTORY.md`, with its bold rule added to the standing list).
  - CHANGELOG.md.
  - Merge main into it first (conflicts expected in these files).
- Then:
  - Rerun block 52 ALONE: 52d was flagged in the last session. In this session block 52 passed inside 51–55 on the J224 branch.
  - Run the full app-check on the final head (D8).
  - Merge: `gh api -X PUT repos/Siyagah/siyagah.github.io/pulls/374/merge -f merge_method=merge -f sha=<head>`.
- Then file R1b from `claude/J208-R1b-issue-draft.md` as a NEW issue starting with `@claude`, renumbered to v06.27.

## Known failures on main in this container (not caused by a round)
- 22c, 44a/45a, 77e, 78a-1, 84d, 90 (a/d/e), 91f, 93a, 94a, 104, 112a, 123@390, 168g (J226).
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
