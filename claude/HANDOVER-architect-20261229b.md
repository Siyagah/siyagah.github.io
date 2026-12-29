# Handover: Siyagah Master Architect, 29 Dec 2026 (4:20pm Sydney)

From session_01PL2xbKqhRZS7gbmcfRg9rJ. Replaces `HANDOVER-architect-20261229.md` (its "Practical" section still holds).

## STANDING RULE (the owner's, 19 Dec 2026)
**Every Architect session hands over to a fresh session by itself when its context reaches about 35%.** Pause safely, write
`claude/HANDOVER-architect-<date>.md`, commit and push, `create_session` on the same repo (tell it to read the handover first),
record it in `p/siy.monitor`, tell the owner in one line, and pass this rule on.

## Read first
1. `CLAUDE.md` BY SECTION (grep its headings), then this file.
2. The PCF (slug `b7d0ad33-1642-4633-af03-b61d6f0cb56c`), LEAN PMS rule. Your session link goes in `meta/sessions` (row `siy`; send the whole
   `rows` list) and `p/siy.sessionUrl`. A write refused for its version names the live one (use that; do not read `p/siy` whole).

## Live now: v07.07 (PR #403), merged and deployed 29 Dec 05:19 UTC
- J07 charts: 📊 Chart in a table (column, bar, line, pie). Block 193. Not seen on the owner's devices.
- Full check on af8dc16: 11,968/11,998. Misses: 77e and 149h/167d/170c (noembed.com refused here), known; blocks 84, 85, 90, 101, 124, 148,
  151, 163 failed beside other lanes and all passed alone. 148 needs full git history (`git fetch --unshallow`) before the check.

## The owner has been told the open list (29 Dec, about 1:55pm). Do not ask again for what is answered; read the job first
1. **J229 (high):** asked, no answer yet: type one MyWorkflow-Data folder's name in the PC search box and send a screenshot. Change nothing of
   the owner's data; no repair that moves folders before the cause is shown.
2. **J208 (high):** R2 only after the owner's three-device answer (same counts on all three; phone opens without "Aw, Snap!").
3. **J07: next is .xlsx files** (import and export; free, no outside library loaded at boot). Small gaps: tapping a cell on another sheet while
   typing a formula; `CHOOSE({1,2},…)` as a VLOOKUP table gives `#REF!`; no User Manual line for cross-sheet formulas or charts.
4. Checks: **J220** (91f speed limit) and **J227** (load-only failures) open.
5. **J146** export notes as text, one folder. **J161** OneNote names show ^J. **J195** Calendar rounds 2 and 3. **J110** Notion and other notebooks.
Parked: J04, J09, J10, J152, J159.

## Waiting on the owner (besides J229, J208)
J201 j201n9 (delete branches `ci/full-check-362`, `abr/fullcheck-362`? not without a yes) · J206 j206n2 (tablet data must NOT be cleared;
only the owner decides on duplicates) · J02 qnc7g7 · J03 i00019 · J05 i0001c · J04 i0001b · J98 j98q-r4b · J50 j50n4 · J110 j110n4 ·
J144 j144q3 · J158 j158q1 · old unticked lines on finished jobs (J01 lixwt3s, J132 j132n1, J175 j175q1, J176 j176q1, J224 j224n1).

## Practical
- D7 (merge green rounds) and D8 (a round the Architect built: the full check on the exact commit before merging).
- Full check: detached worktree of the commit, three lanes of `tools/check-lane.sh` started with the Bash tool's `run_in_background`
  (timeout 7200000; `nohup` lanes died at a worker restart), about 80 min:
  `1:30 31:45 67:77 78:80 81:82` · `46:57 58:66 83:87 88:104` · `105:122 123:140 141:160 161:172 173:193`.
- Mark a draft PR ready with `gh api -X POST repos/{o}/{r}/pulls/{n}/ccr/ready_for_review` before merging.
- Commit trailer and PR footer: the attribution lines of your own session. No model id elsewhere in pushed text.
