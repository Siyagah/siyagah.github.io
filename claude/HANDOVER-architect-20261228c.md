# Handover: Siyagah Master Architect, 28 Dec 2026 (evening, Sydney)

From session_01PL2xbN1Ak3GPKyNCVrgpLs. Replaces `HANDOVER-architect-20261228b.md`.

## STANDING RULE (the owner's, 19 Dec 2026)
**Every Architect session hands over to a fresh session by itself when its context reaches about 35%.**
Pause safely, write `claude/HANDOVER-architect-<date>.md`, commit and push, `create_session` on the same repo (tell it to read the
handover first), record it in `p/siy.monitor`, tell the owner in one line, and pass this rule on.
`create_session` chains stop at depth 8. The session that wrote this was depth 8, so **the owner opens the next one by hand**;
that new session starts its own chain and hands over by itself again.

## Read first
1. `CLAUDE.md` BY SECTION (grep its headings), then this file.
2. The PCF (https://claude.ai/artifact/PhW1KKX28qrqj9dE7Ha8dZ, slug `b7d0ad33-1642-4633-af03-b61d6f0cb56c`): follow the LEAN PMS rule in
   `CLAUDE.md`. Read only the one job you work on (`p/siy/jobs/<Jnn>`), write only its `act`, and `monitor` alone on `p/siy` (a refusal names its live version). Read the clock in its own step before a write. Release notes go in the app's `_VH`.
3. `git fetch --unshallow origin` before a full app-check if the clone is shallow.

## Live now: v07.04 (PR #397), merged 28 Dec 07:5x UTC, deployment success
- v07.03 (J229, PR #396): a folder moved to another section or parent stays moved (`placedAt`). Nothing of the owner's was moved.
- v07.04 (J07 round A, PR #397): several sheets in one table (tabs, ＋, ⋯ rename / move / delete).
- Full check on v07.04's commit: 11,951/12,017 (known failures, plus 58g's two timing checks), ship-check 17/17.
- Not done: the User Manual line for sheet tabs in `p/siy.manual` (one heading: What it does · Benefit · How to use). Write it
  as one small field write, without reading the whole page if the tool allows it.

## OPEN LIST (from the last PMS read, 28 Dec 2026; repeat it item by item in your first message to the owner)
Jobs with Claude, in this order:
1. **J229 (high):** cause reproduced on the pretend cloud and fixed (v07.03 live). Still open: the owner's answer whether the
   MyWorkflow-Data folders are inside My Notebooks on the PC. Do not move or delete anything of the owner's before it.
2. **J208 (high):** R2, everyday changes through the packs, only after the owner's three-device answer.
3. **J07:** next is round B, formulas that read another sheet (`claude/J07-SHEETS-PLAN.md`; `SGE.evaluate` needs all sheets,
   rename / delete / insert rewrite references in every sheet, reference values from an independent engine); then charts and .xlsx.
4. **Check repairs:** J211 (44a, 45a), J212 (60), J213 (78a-1), J214 (93a), J215 (94a), J216 (104), J217 (112a), J218 (84d), J219 (90 a, d, e), J220 (91f),
   J221 (22c), J223 (register block 151), J227 (63d, zab-z6a, zab-z6c: `#jeb-panel.on` / wait timeouts under load).
5. **J146** export notes as text only, one folder only. **J161** OneNote names show ^J. **J195** Calendar rounds 2 and 3. **J110** Notion and the other notebooks.
Parked: J04, J09, J10, J152, J159.

Decisions and answers waiting on the owner (job, line id). Never ask again for something already answered: read the job first.
- **J229:** are the MyWorkflow-Data folders inside My Notebooks on the PC? (asked twice on 28 Dec, not answered yet)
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
  27 Dec: `1:30 31:45 67:77 78:80 81:82` · `46:57 58:66 83:87 88:104` · `105:122 123:140 141:160 161:172 173:191`.
  A background command is stopped after two hours, so never put more than that in one lane.
- Run the full check in a detached `git worktree` of the exact commit, so work can go on beside it.
- Known failures: 22c, 44a, 45a, 77e, 78a-1, 84d, 90 (a, d, e), 91f, 93a, 94a, 104, 112a; blocked host 149h, 167d, 170c.
  44a and 45a are only the "multi" blocks: **44d must pass**. Under load only: 160a, 157f, 58g, 60, 72, 80h, 86, 135c, 63d, zab-z6a, zab-z6c, 92i.
- **Compare the failure LINES with the last release's, not the block numbers.** 27 Dec: 44d was a real new fault behind the known 44a.
  Before calling a failure "only under load", run both builds side by side under the same load.

## Practical
- Merging: D7 (green rounds) and D8 (a round the Architect built, or whose app code the Architect changed: the full check on the exact commit).
- Commit trailer and PR footer: the attribution lines given in your own session. No model id elsewhere in pushed text.
- This machine cannot reach siyagah.github.io; confirm a release from `sw.js` on `main` and the deployment's status.
- The builder often pushes without a PR: open it from its `claude/issue-…` branch.
