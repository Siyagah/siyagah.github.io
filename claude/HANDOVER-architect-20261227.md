# Handover: Siyagah Master Architect, 27 Dec 2026 (11:30am, Sydney)

From session_01PL2xbMFE4PaiPngejUNLBY. The owner asked for a fresh session ("Fresh session"), at about 30% context.

## STANDING RULE (the owner's, 19 Dec 2026)
**Every Architect session hands over to a fresh session by itself when its context reaches about 35%.**
Pause safely, write `claude/HANDOVER-architect-<date>.md`, commit and push, `create_session` on the same repo and branch (tell it to
read the handover first), record it in `p/siy.monitor`, tell the owner in one line, and pass this rule on.
`create_session` chains stop at depth 8; the session this file starts is depth 6. At the limit, the owner starts the next by hand.

## Read first
1. `CLAUDE.md` BY SECTION (grep its headings), then this file, then `claude/HANDOVER-sync-20261226.md` (v06.28, short).
2. The PCF (https://claude.ai/artifact/PhW1KKX28qrqj9dE7Ha8dZ), section `p/siy`.
   - The old Artifact/ArtifactData tools may be gone; the `claude-artifacts` server's `db_get` / `db_write` / `db_str_replace` do the same.
     `p/siy` is about 210 KB: read it with `as_file: true`, never into the chat. Pin every write (`ifVersion`).
   - Read the clock (`date -u +%Y-%m-%dT%H:%M:%SZ`) in its own step before any write that carries a time.
   - Release notes go in the app's 🏠 Home > Version History (`_VH`), NOT in the PCF (the owner, 25 Dec 2026).
   - This session did not check for new owner marks after 21 Dec: check them first.
3. The clone is shallow: `git fetch --unshallow origin` before a full app-check.
4. App-check parts, in the background, at most 2 at a time: 1–45, 46–62, 63–87, 88–140, 141–183 (the two middle ones take about 70 min each).

## Live now
- **v06.28** (PR #382, merged 26 Dec): the sync loop fix, built by the owner's main chat, not by the Architect. This Architect has NOT
  reviewed it. Its PR says selected blocks passed (366/366, 437/437, 96/96) and that the full check was left to ABR; whether that ran is not known here.
- v06.27 (PR #380, 21 Dec): J208 R1b, the pack writer, switch OFF. Full app-check on it: only known failures.
- No open pull requests except this handover's.

## NEXT, in this order
1. Merge this handover's PR (docs + one check file; no app change, so no version bump).
2. **Read the v06.28 diff** (`git diff 36ae9c2..2d35828 -- index.html`) and run the full app-check once on `main`. Anything found = a job.
3. **J208 R1c**: the packs reader, seeding, both-mode, switch on. Design: `claude/SYNC-PACKS-PLAN.md`; R1a/R1b: `CHANGELOG.md` v06.26, v06.27;
   parent issue #372. File it as a builder issue (`@claude`), in the style of #378. Points to settle in the spec:
   - It must fit v06.28's blob rules (`_blobSkip`, `_blobWait`, `_blobClear`) and the new shares (`_BIG_READS` 12,000, `_BIG_WRITES` 5,000).
   - A pack is never "known" until read back once; a partial notebook never seeds; `recs` stays while an older build is active.
   - `_pkWrite` also writes a key that the recs loop skipped as already known (harmless, one redundant entry).
   - A 30,000-record notebook must read whole in at most 300 reads (fake cloud counts them).
4. **J226:** 123@390 is fixed in this branch (`tools/win-j103.mjs`: v06.20's writing room hides 💾 Save while the caret is in the text, so
   the check leaves the text first; 51/51). 168g passed on 21 Dec; close J226 if it passes again in the full check.
5. **J225:** measured on v06.27 only: `node claude/j224/mem-cycle.mjs 4000 6000` = peak 276 MB (11.6×), at rest 2.2×. Merging every page
   (`_FR_MERGE_PAGES=1`) gave 275 MB. That trial does NOT rule merging out (the probe's device may not count as `fresh`, and only `fresh`
   devices merge per page). v06.28 added per-page compaction in `_s1OnSnap`: measure again first, then take heap snapshots at the peak.

## Waiting on the owner
- **v06.28:** open the computer first and leave it a few minutes, then the tablet, then the phone. Does the phone open without
  "Aw, Snap!"? Do the three devices show the same section and Zab counts? Asked 27 Dec, not answered yet.
- Duplicates (🧹 Find duplicate notes) only after the counts match, and only the owner decides.
- **J206 (j206n2):** the tablet's data must NOT be cleared.
- **J201 j201n9:** may branches `ci/full-check-362` and `abr/fullcheck-362` be deleted? Not without a yes.
- **J224 j224n1/j224x1:** a 🩺 Diagnostics screenshot from the computer.
- Owner checks still open: J207, J209, J210. Calendar J195 rounds 2 and 3 come after the sync work.

## Known failures on main in this container (as of v06.27)
- 22c, 44a/45a, 77e, 78a-1, 84d, 90 (a/d/e), 91f, 93a, 94a, 104, 112a; 123@390 until this branch is merged.
- 149h/167d/170c: a blocked network host. Timing only: 157f, 58g, 160a.
- Only under parallel load: 60, 72, 75e, 80h, 86, 135c. Jobs J211–J223 cover them.

## Practical
- Commit trailer and PR footer: the attribution lines given in your own session. Never a model id in commit text of your own.
- The repo is `Siyagah/siyagah.github.io`. This machine cannot reach siyagah.github.io (the proxy returns 403).
- The builder often pushes without a PR: open it from its `claude/issue-…` branch.
