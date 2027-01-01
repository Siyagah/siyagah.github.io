# Handover: Siyagah Master Architect, 1 Jan 2027 (Sydney)

From session_01PL2xbJurBuf8vGbL91LGUj. Replaces `HANDOVER-architect-20261229b.md` (its "Practical" section still holds).

## STANDING RULE (the owner's, 19 Dec 2026)
**Every Architect session hands over to a fresh session by itself when its context reaches about 35%.** Pause safely, write
`claude/HANDOVER-architect-<date>.md`, commit and push, `create_session` on the same repo (tell it to read the handover first),
record it in `p/siy.monitor`, tell the owner in one line, and pass this rule on.

## Read first
`CLAUDE.md` BY SECTION, then this file. PCF slug `b7d0ad33-1642-4633-af03-b61d6f0cb56c`, LEAN PMS rule. Your session link goes in
`meta/sessions` (row `siy`; send the whole `rows` list) and `p/siy.sessionUrl`.

## Live now: v07.08 (PR #405, merge 061f54c), deployed
- J07 Excel files: a table opens and saves `.xlsx` (sheets and formulas). Block 194. Not seen on the owner's devices.
- Full check on 512cd16: only load misses (Z6c, 151, 160a pass alone), noembed.com (77e, 149h, 167d, 170c) and 168g (date only,
  fails on main too at a month's end; fixed on branch `claude/check-168g-month-end`).

## Open PR
`claude/check-168g-month-end` (draft): the 168g check fix and this file. No app change, no version bump: take it into the next
round's branch (cherry-pick), then close the draft.

## Open list, in order. The owner has been told it; do not ask again for what is answered
1. **J229 (high):** waiting on the owner: type one MyWorkflow-Data folder's name in the PC search box, send a screenshot. Change nothing
   of the owner's data; no repair that moves folders before the cause is shown.
2. **J208 (high):** R2 only after the owner's three-device check.
3. **J07 small gaps:** tapping a cell on another sheet while typing a formula; `CHOOSE({1,2},…)` as a VLOOKUP table gives `#REF!`;
   no User Manual line for cross-sheet formulas, charts or Excel files (`p/siy.manual`, small write).
4. Checks: **J220** (91f speed limit), **J227** (load-only failures).
5. **J146** export notes as text, one folder. **J161** OneNote names show ^J. **J195** Calendar rounds 2 and 3. **J110** Notion and others.
Parked: J04, J09, J10, J152, J159.

## Waiting on the owner (besides J229, J208)
J201 j201n9 (branches `ci/full-check-362`, `abr/fullcheck-362` are not deleted without a yes) · J206 j206n2 (tablet data is never
cleared; only the owner decides on duplicates) · J02 qnc7g7 · J03 i00019 · J05 i0001c · J04 i0001b · J98 j98q-r4b · J50 j50n4 ·
J110 j110n4 · J144 j144q3 · J158 j158q1 · J01 lixwt3s · J132 j132n1 · J175 j175q1 · J176 j176q1 · J224 j224n1.

## Practical
- D7 (merge green rounds) and D8 (a round the Architect built: the full check on the exact commit before merging).
- Full check: detached worktree of the commit, `git fetch --unshallow` once (block 148), three lanes of `tools/check-lane.sh` with the
  Bash tool's `run_in_background`, about 90 min: `1:30 31:45 67:77 78:80 81:82` · `46:57 58:66 83:87 88:104` ·
  `105:122 123:140 141:160 161:172 173:194`.
- `siyagah.github.io` is blocked from the container; confirm a deploy by the `deploy` check run on the merge commit.
