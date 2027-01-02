# Handover: Siyagah Master Architect, 1 Jan 2027 (Sydney)

From session_01PL2xbJ4X3tMKWtTzi7Soua. Replaces `HANDOVER-architect-20261229b.md` (its "Practical" section still holds).

## STANDING RULE (the owner's, 19 Dec 2026)
**Every Architect session hands over to a fresh session by itself when its context reaches about 35%.** Pause safely, write
`claude/HANDOVER-architect-<date>.md`, commit and push, `create_session` on the same repo (tell it to read the handover first),
record it in `p/siy.monitor`, tell the owner in one line, and pass this rule on.

## Read first
`CLAUDE.md` BY SECTION, then this file. PCF slug `b7d0ad33-1642-4633-af03-b61d6f0cb56c`, LEAN PMS rule. Your session link goes in
`meta/sessions` (row `siy`; send the whole `rows` list) and `p/siy.sessionUrl`.

## Live now: v07.09 (PR #407, merge 88e1b9f), deployed
J07 table gaps. User Manual lines for formulas across sheets, charts and Excel files are written.
Full check clean apart from: noembed.com blocks (77e, 149h, 167d, 170c), 91f (J220), 151f@820 (passes alone), 182j (failed before 00:00 UTC on 31 Dec on the
branch copy, then passed 3 of 3 on the same commit; cause not found, keep with J227).

## This branch: `claude/head-merge-test-j208` (no PR: a test/docs-only PR fails the version rule)
`tools/head-merge-j208.mjs`, 10/10 on v07.08. Take it and this file into the next app round; add it to `app-check` as block 196.

## Open list, in order
1. **J208 = THE TOP JOB** (the owner, 1 Jan: "Better you solve the merge prob. Merging of entire notebook including ZABS. This is the MOST IMPRTANT JO").
   Pretend-cloud tests with 2-3 devices (Zabs, items, deletes, moves, settings, offline) all merged right, so not yet reproduced.
   Waiting on: Cloud Sync → Diagnostics screenshot from PC, tablet, phone, and the section list from tablet and phone.
   Note: `jeb`/`jebPockets` still ride in `_head~0` (whole-doc write, healed by `_zhHeadBehind`); theme is not healed that way. Do not move Zabs to their
   own records while a device may run an older build (it writes `gone` for keys its snapshot lacks).
2. **J229 on hold** (the owner: "Keep on hold, will see later"). Seen: 65 top folders in Evernote, no MyWorkflow folders; Trash shows notes deleted
   28 Dec, which the owner says are duplicates. An old backup/Save File from before 28 Dec would show the folders. Change nothing.
3. Checks: **J220**, **J227**.
4. **J146**, **J161**, **J195** rounds 2 and 3, **J110**. Parked: J04, J09, J10, J152, J159.

## Waiting on the owner (besides J208)
J201 j201n9 (branches `ci/full-check-362`, `abr/fullcheck-362` are not deleted without a yes) · J206 j206n2 (tablet data is never
cleared; only the owner decides on duplicates) · J02 qnc7g7 · J03 i00019 · J05 i0001c · J04 i0001b · J98 j98q-r4b · J50 j50n4 ·
J110 j110n4 · J144 j144q3 · J158 j158q1 · J01 lixwt3s · J132 j132n1 · J175 j175q1 · J176 j176q1 · J224 j224n1.

## Practical
- D7 (merge green rounds) and D8 (a round the Architect built: the full check on the exact commit before merging).
- Full check: detached worktree of the commit, `git fetch --unshallow` once (block 148), three lanes of `tools/check-lane.sh` with the
  Bash tool's `run_in_background`, about 90 min: `1:30 31:45 67:77 78:80 81:82` · `46:57 58:66 83:87 88:104` ·
  `105:122 123:140 141:160 161:172 173:194`.
- `siyagah.github.io` is blocked from the container; confirm a deploy by the `deploy` check run on the merge commit.
