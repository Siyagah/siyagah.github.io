# Handover: Siyagah Master Architect, 27 Dec 2026 (evening, Sydney)

From session_01PL2xbJY8i6DBxUNRZK8Frk. Replaces `HANDOVER-architect-20261227.md`.

## STANDING RULE (the owner's, 19 Dec 2026)
**Every Architect session hands over to a fresh session by itself when its context reaches about 35%.**
Pause safely, write `claude/HANDOVER-architect-<date>.md`, commit and push, `create_session` on the same repo (tell it to read the
handover first), record it in `p/siy.monitor`, tell the owner in one line, and pass this rule on.
`create_session` chains stop at depth 8; the session this file starts is depth 7, so it can start ONE more. After that the owner starts
the next by hand: tell the owner so in good time, in one line.

## Read first
1. `CLAUDE.md` BY SECTION (grep its headings), then this file.
2. The PCF (https://claude.ai/artifact/PhW1KKX28qrqj9dE7Ha8dZ), section `p/siy`, with the `claude-artifacts` tools (`db_get`, `db_query`,
   `db_write_files`; load them with ToolSearch). Read with `as_file: true`, never into the chat. Pin every write (`ifVersion`).
   Files for `db_write_files` must lie inside the repo folder (use `.pcf-tmp/`, then delete it). Read the clock in its own step before a write.
   No new owner marks were found on 27 Dec. Release notes go in the app's Version History (`_VH`), NOT in the PCF; User Manual entries do.
3. `git fetch --unshallow origin` before a full app-check if the clone is shallow.

## Live now: v06.31 (PR #387, merged 27 Dec, deployment confirmed)
- v06.29: the memory of the last merged whole-notebook copy moved out of localStorage.
- v06.30 (J07, the owner's request "Enable all the standard functions of MS excel in the note pane"): 485 functions in the note's table.
- v06.31: J208 R1c, a whole read from the packs, **switched OFF** (`_pkOn()`); the phone repair for typing in a pop-up note's title.
- Full check on v06.31: 11,671/11,738; ship-check 17/17. No open pull requests except this handover's. J226 is closed.

## NEXT, in this order
1. **J225** (a new device's first read needs about 276 MB at 4,000 notes): `node claude/j224/mem-cycle.mjs 4000 6000`, then heap snapshots
   at the peak. No code change before the cause is seen. Not while a full check runs.
2. **J208, v07.00 = the packs switched on.** Its own round, after measuring three devices together and a 30,000-record notebook (a whole
   read in at most 300 reads). First update `claude/SYNC-PACKS-PLAN.md`: R1c came out narrower than the plan (packs serve the WHOLE read;
   the everyday pack listener/writer is R2). Read `CHANGELOG.md` v06.26, v06.27, v06.31. `recs` stays while an older build is active.
3. **J07, the rest:** several sheets, CSV and whole-column references (`A:A`), then charts and .xlsx files.
4. Check repairs: J211–J221, J223, J227 (63d). Then J146, J161, J195 rounds 2–3, J110.

## Waiting on the owner
- Does the phone open without "Aw, Snap!"? Do the three devices show the same section and Zab counts? (Asked 27 Dec.)
- Duplicates (🧹 Find duplicate notes) only after the counts match, and only the owner decides.
- **J206:** the tablet's data must NOT be cleared.
- **J201 j201n9:** may branches `ci/full-check-362` and `abr/fullcheck-362` be deleted? Not without a yes.
- **J224:** a 🩺 Diagnostics screenshot from the computer. Checks still open: J207, J209, J210. Also J02, J03, J05, J98, J158.

## The full check
- `tools/check-lane.sh` (new) runs parts into logs and carries on after a restart. Three lanes side by side took about 75 minutes on
  27 Dec: `1:30 31:45 67:77 78:80 81:82` · `46:57 58:66 83:87 88:104` · `105:122 123:140 141:160 161:172 173:185`.
  A background command is stopped after two hours, so never put more than that in one lane.
- Known failures: 22c, 44a, 45a, 77e, 78a-1, 84d, 90 (a, d, e), 91f, 93a, 94a, 104, 112a; blocked host 149h, 167d, 170c.
  44a and 45a are only the "multi" blocks: **44d must pass**. Under load only: 160a, 157f, 58g, 60, 72, 80h, 86, 135c, 63d.
- **Compare the failure LINES with the last release's, not the block numbers.** 27 Dec: 44d was a real new fault behind the known 44a.
  Before calling a failure "only under load", run both builds side by side under the same load.

## Practical
- Merging: D7 (green rounds) and D8 (a round the Architect built, or whose app code the Architect changed: the full check on the exact commit).
- Commit trailer and PR footer: the attribution lines given in your own session. No model id elsewhere in pushed text.
- This machine cannot reach siyagah.github.io; confirm a release from `sw.js` on `main` and the deployment's status.
- The builder often pushes without a PR: open it from its `claude/issue-…` branch.
