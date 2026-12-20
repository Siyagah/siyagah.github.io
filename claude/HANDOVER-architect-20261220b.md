# Handover: Siyagah Master Architect, 20 Dec 2026, 02:40Z (1:40pm Sydney)

From session_01PL2xbHu3nXxALsEbvrBcJ2, which reached about 35% of its context, under the standing rule below.

## STANDING RULE (the owner's, 19 Dec 2026)
**Every Architect session hands over to a fresh session by itself when its context reaches about 35%.**
1. Pause safely and write `claude/HANDOVER-architect-<date>.md`.
2. Commit and push it.
3. Call `create_session` with the same repo and branch, telling the new session to read the handover first.
4. Record the handover in `p/siy.monitor` and tell the owner in one line.
5. Pass this rule on in every handover.

## Read first
1. `CLAUDE.md` BY SECTION (it is large; grep its headings). Then this file. Then `ARCHITECT.md` and `claude/SYNC-PACKS-PLAN.md` only as far as the job needs.
2. The PCF (https://claude.ai/artifact/PhW1KKX28qrqj9dE7Ha8dZ): `p/siy` is at version 534, J224 at version 2.
   - Get `at` from `date -u +%Y-%m-%dT%H:%M:%SZ`. Read the clock in its own step before any write that carries a time.
   - Pin every write with `if_version`.
   - For large docs, use ArtifactData `get` with `out_dir` into `.pcf-tmp/`, edit with python, then write with `file_path`. Add `.pcf-tmp/` to `.git/info/exclude` first, or the stop hook complains about untracked files.
3. **This container's clone is shallow.** Run `git fetch --unshallow origin` before any full app-check. Blocks 51, 52, 54, 56 and 59 read old builds from git history and fail without it.

## 1. URGENT, do first: J224, the phone crashes ("Aw, Snap!") and is slow to load
- **The owner, 1:21pm 20 Dec (Sydney), phone screenshot:** "In Mob: The app takes ages for loading. And crashes when doing this n that." Live version: v06.24.
- **Measured on v06.24** (`claude/j224/mem-sync.mjs`, phone 390 px with touch, fake cloud, recs only, 5,000 notes of 6 KB each = 30 MB of JSON):

  | What | Memory |
  |---|---|
  | At rest | 184 MB (about 6× the notebook) |
  | Peak while starting | about 300 MB (about 10×) |
  | Peak while receiving | 234–258 MB |
  | At rest without the replica's note text | 125 MB |

  - The replica's `rec` text alone is 59 MB: a second full copy, two bytes per character because the text holds Bangla.
  - Dropping `_cardC`, `_hMap` or `_listWin` freed nothing.
  - Without sync (`claude/j224/mem-probe.mjs`, 20,000 notes = 62 MB): 134 MB at rest, a 258 MB spike while adding, start-up 0.8 s.
- **Cause:** the owner's phone holds more than 21,000 notes, many of them long Evernote notes, so its notebook is several times larger than the test one. The phone runs out of memory.
- **Plan** (already written in J224 j224d3):
  - **A.** The replica (`_s1Rep.map`, key → `{c,sig,o,at,gone,rec}`) keeps the `rec` text only while it differs from this device's own record.
    - When the sigs are equal, drop `rec`. When a full-replica merge needs the text, take it from the device's own record.
    - Mind I1/I2: the replica is a belief about the cloud. An equal sig means equal content, so the merge result is the same by construction. Prove it with an oracle that compares the old assembly with the new one.
    - Check every place that reads `.rec`: `grep -n "\.rec\b" index.html`.
  - **B.** At start, skip the whole-replica merge when nothing arrived since the last merge. Measure first whether this is the start-up peak; take a heap snapshot or drop things one at a time, as the probe does.
  - **Targets**, measured at 20,000 notes on the phone profile:
    - Memory at rest ≤ 2.5× the notebook; peak ≤ 3.5×.
    - Every sync block (51–59, 104, 106, 157–160, 175, 176) still passes.
  - **Release:** v06.26 if PR #374 merges first as v06.25. Then R1b becomes v06.27 (renumber the draft).
- **Waiting on the owner** (tick boxes in J224 j224n1): a 🩺 Diagnostics screenshot from the computer, for the real notebook size. Meanwhile, avoid big jobs on the phone.
- After J224 merges, update What's New and the manual (rules in CLAUDE.md), and tell the owner the one thing to check: the phone opens and doesn't crash.

## 2. J208 R1a, PR #374 (v06.25, packs format only, switch OFF): reviewed, full check 4 of 6 parts done
- **Review: OK.** The only edits outside the new block are two one-line counters and one 🩺 row.
  - Known flaw, handed to R1b: `_pkFit` stores the text length in `n` on a spilled entry, while in `recs` `n` means the number of pieces. The R1b draft fixes this.
- ship-check 17/17. The PR's CI ship-check is green; no review comments. I subscribed to the PR, so the new session must call `subscribe_pr_activity` again.
- **Full app-check on head e1289119ef1ca15d3b9986d5a44eba066576d3a6:**

  | Part | Result | Failures |
  |---|---|---|
  | 1–45 | 1392/1399 | 22c, 44a/45a (known on main) |
  | 46–62 | 1145/1156 | all the shallow-clone fault |
  | Rerun of 51, 52, 54, 56, 59 after unshallow | 409/411 | 52d "the kill trials ran to the end (0 before · 2 after so far)", ran beside part 63–87 |
  | 63–87 | 4810/4824 | 77e, 78a-1, 84d (known on main) |
  | 88–140 | **not run** | |
  | 141–179 | **not run** | |

  - 52d is on a data path. Rerun `--only 52` ALONE before merging, and never file it as noise.
- **Still to do:** rerun 52 alone, run parts 88–140 and 141–179 (at most 2 at a time), merge (D7/D8), then file R1b.
  - Merge: `gh api -X POST .../pulls/374/ccr/ready_for_review` only if it is a draft, then `gh api -X PUT repos/siyagah/siyagah.github.io/pulls/374/merge -f merge_method=merge -f sha=e1289119ef1ca15d3b9986d5a44eba066576d3a6`.
  - R1b: the draft is `claude/J208-R1b-issue-draft.md`. File it as a NEW issue starting with `@claude`, after J224 is in, and renumber the version.
- **Order:** finishing #374's check is cheap, so do it, but J224 comes before R1b.

## Known failures on main in this container (not caused by a round)
- 22c, 44a/45a, 77e, 78a-1, 84d, 90 (a/d/e), 91f, 93a, 94a, 104, 112a, 123k@390.
- 149h/167d/170c: a blocked network host.
- Timing only: 157f, 58g, 160a.
- Only under parallel load: 72, 75e, 80h, 86, 135c.
- Jobs are now recorded: J211–J222, one per failing block, plus J223 (register block 151).

## Carried forward
- **J206 (j206n2), still open:** the tablet's data must NOT be cleared. Ask whether the tablet's Zabs now show on the phone and the computer.
- **J201 j201n9 (tick box):** may branches `ci/full-check-362` and `abr/fullcheck-362` be deleted? Not without a yes.
- **Calendar J195** rounds 2 and 3, after the sync work.
- **Owner checks still open:** J207, J209, J210.
- Keep working, never idle.

## Practical
- **Commit trailer:** `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, then `Claude-Session: <your session link>`. Never put a model id in commits or PRs.
- **PR body** ends with "🤖 Generated with [Claude Code](https://claude.com/claude-code)" and the session link.
- **App-check parts:** `tools/app-check.mjs --only $(seq -s, A B)`, run in the background with output redirected to a log; it prints only at the end. Write the command into a small script file, because a shell function inside `$(...)` did not work here.
- This machine cannot reach siyagah.github.io (the proxy returns 403).
- This handover arrives on main through a small docs-only PR from branch `claude/awesome-maxwell-e9am3y`. Merge it; it is docs only.
