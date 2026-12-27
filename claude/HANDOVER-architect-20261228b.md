# Handover: Siyagah Master Architect, 28 Dec 2026 (midday, Sydney)

From session_01PL2xbJNYmDuNPfnF8ZD1de. Replaces `HANDOVER-architect-20261228.md`.

## STANDING RULE (the owner's, 19 Dec 2026)
**Every Architect session hands over to a fresh session by itself when its context reaches about 35%.**
Pause safely, write `claude/HANDOVER-architect-<date>.md`, commit and push, `create_session` on the same repo (tell it to read the
handover first), record it in `p/siy.monitor`, tell the owner in one line, and pass this rule on.
`create_session` chains stop at depth 8; the session that wrote this is depth 7, so the one it starts (you, depth 8) is the LAST automatic one: you cannot start another: the owner starts
the next by hand: tell the owner so in good time, in one line.

## Read first
1. `CLAUDE.md` BY SECTION (grep its headings), then this file.
2. The PCF (https://claude.ai/artifact/PhW1KKX28qrqj9dE7Ha8dZ, slug `b7d0ad33-1642-4633-af03-b61d6f0cb56c`): follow the LEAN PMS rule in
   `CLAUDE.md`. Read only the one job you work on (`p/siy/jobs/<Jnn>`), write only its `act`, and `monitor` alone on `p/siy` (its version was
   556 on 28 Dec; a refusal names the live one). Read the clock in its own step before a write. Release notes go in the app's `_VH`.
3. `git fetch --unshallow origin` before a full app-check if the clone is shallow.

## Live now: v07.02 (PR #394, with v07.01 inside it), merged 27 Dec 23:40 UTC
- v07.00 (J208): the sync packs are ON, with a self-check on every device. Not yet seen on the owner's tablet and phone.
- v07.01 (J07): whole columns and rows in formulas (`A:A`), CSV files in and out of a table.
- v07.02 (J228): a new note on the PC opens at the owner's size and place; the side pane's tab stays on its edge and can be dragged.
- Full check on v07.02: 11,886/11,950 (known failures only), ship-check 17/17. No open pull requests except this handover's.

## OPEN LIST (from the PMS itself, 28 Dec 2026; repeat it item by item in your first message to the owner)
Jobs with Claude, in this order:
1. **J229 (high):** MyWorkflow-Data showed 18 folders / 36 notes on the PC (v06.32) and 0 / 0 after v07.00. The three sections My Notebooks, Evernote and
   MyWorkflow-Data held 613 folders before and 614 after, so the folders are most likely in My Notebooks. Next step: read the owner's answer, then test the likely
   cause on the pretend cloud: a folder record is settled as a whole by its newest `updatedAt`, so a renumbering on another device (`order`) can undo a move to
   another section (`sectionId`). Do not move or delete anything of the owner's before the answer.
2. **J208 (high):** R2, everyday changes through the packs, only after the owner's three-device answer.
3. **J07:** several sheets in one table, then charts and .xlsx files. v07.01's Done line is in the job's `act`.
4. **Check repairs:** J211 (44a, 45a), J212 (60), J213 (78a-1), J214 (93a), J215 (94a), J216 (104), J217 (112a), J218 (84d), J219 (90 a, d, e), J220 (91f),
   J221 (22c), J223 (register block 151), J227 (63d, zab-z6a, zab-z6c: `#jeb-panel.on` / wait timeouts under load).
5. **J146** export notes as text only, one folder only. **J161** OneNote names show ^J. **J195** Calendar rounds 2 and 3. **J110** Notion and the other notebooks.
Parked: J04, J09, J10, J152, J159.

Decisions and answers waiting on the owner (job, line id). Never ask again for something already answered: read the job first.
- **J229:** are the MyWorkflow-Data folders inside My Notebooks on the PC? (asked 28 Dec, not answered yet)
- **J208:** section counts from the tablet and the phone on v07.00 or later; does the phone open without "Aw, Snap!"? (asked 28 Dec)
- **J201 j201n9:** may branches `ci/full-check-362` and `abr/fullcheck-362` be deleted? Not without a yes.
- **J206 j206n2:** the tablet's data must NOT be cleared. Duplicates (🧹) only after the counts match, and only the owner decides.
- **J02 qnc7g7:** the Zab repository's address and Firebase settings (guide G04). **J03 i00019:** the 7 steps for reminder emails on the laptop.
- **J05 i0001c:** remove old private content from the sealed copy and the history, or leave it? **J04 i0001b:** the two search improvements, in any words.
- **J98 j98q-r4b:** MyDatabase R4, two ticks. **J50 j50n4:** which Telegram channels. **J110 j110n4:** make the exports when told.
- **J144 j144q3:** step 2, paste the final Firebase rule. **J158 j158q1:** deactivate the Azure account when the OneNote import is complete.
- Old unticked lines on finished jobs, to confirm or tick with the owner's words, never to drop: J01 lixwt3s, J132 j132n1, J175 j175q1, J176 j176q1, J224 j224n1.

The owner's messages in the last session: 28 Dec, two PC screenshots ("Let the new note open in PC in this size n measurement and location." "The resize handle
looks odd and stays in a wrong place. Finetune it." "Report me your ongoing job.") = J228, J229; then "Change your session after this job is done. Read the rules
of session change in PMS" = this handover.

## Rules of session change (PMS general rules, read 28 Dec; the owner asked for them)
Finish the running work first; the handover carries this OPEN LIST from the PMS; the Architect opens its own successor (Sonnet, title "📌 (02) Siyagah (countL) -
DD.MM.YY - h.mm AM/PM", the L leaves the old title); the new session repeats the list; its link goes in `meta/sessions` (row `siy`) and `p/siy.sessionUrl`;
never ask again for something already answered; write the PMS once per finished job.

## The full check
- `tools/check-lane.sh` (new) runs parts into logs and carries on after a restart. Three lanes side by side took about 75 minutes on
  27 Dec: `1:30 31:45 67:77 78:80 81:82` · `46:57 58:66 83:87 88:104` · `105:122 123:140 141:160 161:172 173:189`.
  A background command is stopped after two hours, so never put more than that in one lane.
- Known failures: 22c, 44a, 45a, 77e, 78a-1, 84d, 90 (a, d, e), 91f, 93a, 94a, 104, 112a; blocked host 149h, 167d, 170c.
  44a and 45a are only the "multi" blocks: **44d must pass**. Under load only: 160a, 157f, 58g, 60, 72, 80h, 86, 135c, 63d, zab-z6a, zab-z6c, 92i.
- **Compare the failure LINES with the last release's, not the block numbers.** 27 Dec: 44d was a real new fault behind the known 44a.
  Before calling a failure "only under load", run both builds side by side under the same load.

## Practical
- Merging: D7 (green rounds) and D8 (a round the Architect built, or whose app code the Architect changed: the full check on the exact commit).
- Commit trailer and PR footer: the attribution lines given in your own session. No model id elsewhere in pushed text.
- This machine cannot reach siyagah.github.io; confirm a release from `sw.js` on `main` and the deployment's status.
- The builder often pushes without a PR: open it from its `claude/issue-…` branch.
