# Handover: Siyagah Master Architect, 28 Dec 2026 (morning, Sydney)

From session_01PL2xbJNYmDuNPfnF8ZD1de. Replaces `HANDOVER-architect-20261227b.md`.

## STANDING RULE (the owner's, 19 Dec 2026)
**Every Architect session hands over to a fresh session by itself when its context reaches about 35%.**
Pause safely, write `claude/HANDOVER-architect-<date>.md`, commit and push, `create_session` on the same repo (tell it to read the
handover first), record it in `p/siy.monitor`, tell the owner in one line, and pass this rule on.
`create_session` chains stop at depth 8; the session that wrote this is depth 7, so the one it starts is the LAST automatic one: the owner starts
the next by hand: tell the owner so in good time, in one line.

## Read first
1. `CLAUDE.md` BY SECTION (grep its headings), then this file.
2. The PCF (https://claude.ai/artifact/PhW1KKX28qrqj9dE7Ha8dZ, slug `b7d0ad33-1642-4633-af03-b61d6f0cb56c`): follow the LEAN PMS rule in
   `CLAUDE.md`. Read only the one job you work on (`p/siy/jobs/<Jnn>`), write only its `act`, and `monitor` alone on `p/siy` (its version was
   554 on 27 Dec; a refusal names the live one). Read the clock in its own step before a write. Release notes go in the app's `_VH`.
3. `git fetch --unshallow origin` before a full app-check if the clone is shallow.

## Live now: v07.00 (PR #390, merged 27 Dec 21:17 UTC, deployment confirmed)
- v06.32 (J225, done): a new device reads the head first; probe `claude/j224/mem-peak.mjs`.
- v07.00 (J208): the packs are ON (`_pkOn()`), with a self-check on every device. Checks 186 and 187; 187 runs the REAL Firebase library
  against Google's Firestore emulator (`tools/real-firestore.mjs`, kept in `~/.cache/siyagah-emu`; prints NOT RUN when it cannot be fetched).
- Full check on v07.00: 11,794/11,863 before two faulty checks (163f, 186e) were corrected; ship-check 17/17.

## NEXT, in this order
1. **J07, the rest:** whole-column references (`A:A`) and CSV, then several sheets, then charts and .xlsx files.
2. Check repairs: J211-J221, J223, J227 (63d and zab-z6a: a `#jeb-panel.on` timeout under load, seen on v06.31 too).
3. **J208 R2** (everyday changes through the packs) only after the owner's three-device answer. `recs` stays while an older build is active.
4. J146, J161, J195 rounds 2-3, J110.

## Waiting on the owner
- After v07.00: computer first for a few minutes, then tablet, then phone. Same section and Zab counts? Does the phone open without "Aw, Snap!"? (Asked 28 Dec, J208.)
- Duplicates (🧹 Find duplicate notes) only after the counts match, and only the owner decides.
- **J206:** the tablet's data must NOT be cleared.
- **J201 j201n9:** may branches `ci/full-check-362` and `abr/fullcheck-362` be deleted? Not without a yes.
- **J224:** a 🩺 Diagnostics screenshot from the computer. Checks still open: J207, J209, J210. Also J02, J03, J05, J98, J158.

## The full check
- `tools/check-lane.sh` (new) runs parts into logs and carries on after a restart. Three lanes side by side took about 75 minutes on
  27 Dec: `1:30 31:45 67:77 78:80 81:82` · `46:57 58:66 83:87 88:104` · `105:122 123:140 141:160 161:172 173:187`.
  A background command is stopped after two hours, so never put more than that in one lane.
- Known failures: 22c, 44a, 45a, 77e, 78a-1, 84d, 90 (a, d, e), 91f, 93a, 94a, 104, 112a; blocked host 149h, 167d, 170c.
  44a and 45a are only the "multi" blocks: **44d must pass**. Under load only: 160a, 157f, 58g, 60, 72, 80h, 86, 135c, 63d, zab-z6a, 92i.
- **Compare the failure LINES with the last release's, not the block numbers.** 27 Dec: 44d was a real new fault behind the known 44a.
  Before calling a failure "only under load", run both builds side by side under the same load.

## Practical
- Merging: D7 (green rounds) and D8 (a round the Architect built, or whose app code the Architect changed: the full check on the exact commit).
- Commit trailer and PR footer: the attribution lines given in your own session. No model id elsewhere in pushed text.
- This machine cannot reach siyagah.github.io; confirm a release from `sw.js` on `main` and the deployment's status.
- The builder often pushes without a PR: open it from its `claude/issue-…` branch.
