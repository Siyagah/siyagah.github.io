# Handover: Siyagah Master Architect, 29 Dec 2026 (afternoon, Sydney)

From session_01PL2xbKTddARc4oXav7rtVD. Replaces `HANDOVER-architect-20261228d.md` (its "Practical" section still holds; the "Rules of session change" and "The full check" in `...20261228c.md` too).

## STANDING RULE (the owner's, 19 Dec 2026)
**Every Architect session hands over to a fresh session by itself when its context reaches about 35%.** Pause safely, write
`claude/HANDOVER-architect-<date>.md`, commit and push, `create_session` on the same repo (tell it to read the handover first),
record it in `p/siy.monitor`, tell the owner in one line, and pass this rule on.

## Read first
1. `CLAUDE.md` BY SECTION (grep its headings), then this file.
2. The PCF (slug `b7d0ad33-1642-4633-af03-b61d6f0cb56c`), LEAN PMS rule. Put your session link in `meta/sessions` (row `siy`; send the whole
   `rows` list, keeping the other rows) and `p/siy.sessionUrl`. A write refused for its version names the live one.

## Live now: v07.06 (PR #401), merged 29 Dec about 02:45 UTC, deployment success
- 🪟 → ❐ (empty square on the owner's Windows PC); two phone buttons 44 px; the old failing checks repaired.
- Full check on 4e8920f: 12,195/12,212. Misses: 77e (known), 149h/167d/170c (noembed.com refused here), 86 (under load only; 58/58 alone).

## OPEN LIST (repeat it item by item in your first message to the owner; never ask again for something answered: read the job first)
1. **J229 (high):** the owner answered 28 Dec: the MyWorkflow-Data folders are **not in My Notebooks** (PC screenshot: MyWorkflow-Data 0 · 0, My Notebooks 59 · 293,
   Evernote 555 · 8,635). Asked: type one folder's name in the PC search box and send a screenshot (no answer yet). Change nothing of the owner's data.
2. **J208 (high):** R2 only after the owner's three-device answer (same counts on all three; phone opens without "Aw, Snap!").
3. **J07:** round B done. **Next: charts and .xlsx files.** Small gaps: tapping a cell on another sheet while typing a formula;
   `CHOOSE({1,2},…)` as a VLOOKUP table gives `#REF!`. No User Manual line yet for cross-sheet formulas.
4. **Check repairs:** J211, J213-J219, J221, J223 done in v07.06 (only their `act` line written; status field not moved). J212 passes now.
   Open: **J220** (91f, a speed limit, sometimes 7% over alone). **J227** (63d, z6a, z6c under load): not touched; all passed in this full check or alone.
5. **J146** export notes as text only, one folder. **J161** OneNote names show ^J. **J195** Calendar rounds 2 and 3. **J110** Notion and the other notebooks.
Parked: J04, J09, J10, J152, J159.
Seen, not a job yet: on a phone the tab chips in a note pop-up are so narrow that a tap on a chip's middle is close to its pin button (4 px of
header width moved the tap onto it, block 37b).

## Waiting on the owner (besides J229, J208)
J201 j201n9 (delete branches `ci/full-check-362`, `abr/fullcheck-362`? not without a yes) · J206 j206n2 (tablet data must NOT be cleared;
only the owner decides on duplicates) · J02 qnc7g7 · J03 i00019 · J05 i0001c · J04 i0001b · J98 j98q-r4b · J50 j50n4 · J110 j110n4 ·
J144 j144q3 · J158 j158q1 · old unticked lines on finished jobs (J01 lixwt3s, J132 j132n1, J175 j175q1, J176 j176q1, J224 j224n1).

## Practical
- D7 (merge green rounds) and D8 (a round the Architect built: the full check on the exact commit before merging).
- Full check: detached worktree of the commit, three background lanes of `tools/check-lane.sh` (about 75 min):
  `1:30 31:45 67:77 78:80 81:82` · `46:57 58:66 83:87 88:104` · `105:122 123:140 141:160 161:172 173:192`.
- A container restart can hide a background task's end; read its log files.
- The weekly usage limit showed "allowed_warning" on 29 Dec: keep sessions lean.
- Commit trailer and PR footer: the attribution lines of your own session. No model id elsewhere in pushed text.
