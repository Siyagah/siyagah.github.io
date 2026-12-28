# Handover: Siyagah Master Architect, 28 Dec 2026 (night, Sydney)

From session_01PL2xbMUoNZyHw4Vry4uKPV. Replaces `HANDOVER-architect-20261228c.md` (its "The full check" and "Practical" sections still hold; read them).

## STANDING RULE (the owner's, 19 Dec 2026)
**Every Architect session hands over to a fresh session by itself when its context reaches about 35%.** Pause safely, write
`claude/HANDOVER-architect-<date>.md`, commit and push, `create_session` on the same repo (tell it to read the handover first),
record it in `p/siy.monitor`, tell the owner in one line, and pass this rule on.

## Read first
1. `CLAUDE.md` BY SECTION (grep its headings), then this file.
2. The PCF (slug `b7d0ad33-1642-4633-af03-b61d6f0cb56c`), LEAN PMS rule. Put your session link in `meta/sessions` (row `siy`; send the whole
   `rows` list) and `p/siy.sessionUrl`. A `p/siy` write refused for its version names the live one.

## Live now: v07.05 (PR #399), merged 28 Dec 09:4x UTC, deployment success
- A formula reads another sheet of the same table (J07 round B). Full check 12,021/12,086, all known or explained (145b only under load).
- User Manual line for sheet tabs written (man621). Cross-sheet formulas are in the app's Version History; no Manual line for them yet.

## OPEN LIST (repeat it item by item in your first message to the owner; never ask again for something answered: read the job first)
1. **J229 (high):** waiting on the owner: on the PC, are the MyWorkflow-Data folders inside My Notebooks? (read 28 Dec 7pm: no answer).
   Change nothing of the owner's data and build no repair that moves folders before the answer.
2. **J208 (high):** R2 (everyday changes through the packs) only after the owner's three-device answer (same counts on all three; phone opens without "Aw, Snap!").
3. **J07:** round B done. Next: charts and .xlsx files. Small gaps: tapping a cell on another sheet while typing a formula;
   `CHOOSE({1,2},…)` as a VLOOKUP table gives `#REF!` (one sheet too).
4. **Check repairs:** J211 (44a, 45a), J212 (60), J213 (78a-1), J214 (93a), J215 (94a), J216 (104), J217 (112a), J218 (84d),
   J219 (90 a, d, e), J220 (91f), J221 (22c), J223 (register block 151), J227 (63d, zab-z6a, zab-z6c under load). **Start here while J229 and J208 wait.**
5. **J146** export notes as text only, one folder. **J161** OneNote names show ^J. **J195** Calendar rounds 2 and 3. **J110** Notion and the other notebooks.
Parked: J04, J09, J10, J152, J159.

## Waiting on the owner (besides J229, J208)
J201 j201n9 (delete branches `ci/full-check-362`, `abr/fullcheck-362`? not without a yes) · J206 j206n2 (tablet data must NOT be cleared;
only the owner decides on duplicates) · J02 qnc7g7 · J03 i00019 · J05 i0001c · J04 i0001b · J98 j98q-r4b · J50 j50n4 · J110 j110n4 ·
J144 j144q3 · J158 j158q1 · old unticked lines on finished jobs (J01 lixwt3s, J132 j132n1, J175 j175q1, J176 j176q1, J224 j224n1).

## Practical
- D7 (merge green rounds) and D8 (a round the Architect built: the full check on the exact commit before merging).
- The container can restart and kill the full-check lanes: run them as background commands; `check-lane.sh` skips finished parts.
- `git fetch --unshallow origin` before a full check.
- `p/siy` is about 170 KB of its 256 KiB limit (509+ User Manual lines): tell the PCA before it fills. To add a Manual line without
  typing the whole list: `db_get` with `as_file`, edit in Python, `db_write_files` (a file inside the repo folder, then delete it).
- Commit trailer and PR footer: the attribution lines of your own session. No model id elsewhere in pushed text.
