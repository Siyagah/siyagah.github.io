# Handover: Siyagah Master Architect, 2 Jan 2027 (Sydney)

From session_01PL2xbJ4X3tMKWtTzi7Soua (40% context). Replaces `HANDOVER-architect-20270101.md` (its "Practical" section still holds).

## STANDING RULE (the owner's, 19 Dec 2026)
**Every Architect session hands over to a fresh session by itself when its context reaches about 35%** (check `get_session` context_usage). Pause safely, write
`claude/HANDOVER-architect-<date>.md`, commit and push, `create_session` on the same repo (tell it to read it first), record it in `p/siy.monitor`,
tell the owner in one line, and pass this rule on.

## Read first
`CLAUDE.md` BY SECTION, then this file. PCF slug `b7d0ad33-1642-4633-af03-b61d6f0cb56c`, LEAN PMS rule: never print `p/siy` (read with `as_file`, write big
fields with `db_write_files`). Your session link goes in `meta/sessions` (row `siy`; send the whole `rows` list) and `p/siy.sessionUrl`.

## In flight: v07.10, draft PR #409, branch `claude/sync-check-j208`
The check before sending now carries on after the app is closed (`m.ask`). ship-check 17/17, blocks 196 (10) and 197 (6) pass. **NEXT: full check on the
branch head** (three lanes; lane 3 ends `173:197`), then ready_for_review (`gh api -X POST …/pulls/409/ccr/ready_for_review`), merge commit, confirm the
`deploy` check, User Manual needs nothing new. Known full-check misses: noembed.com (77e, 149h, 167d, 170c), 91f (J220), 151f@820 (alone), 182j (intermittent, J227).

## Open list, in order
1. **J208 = THE TOP JOB** (owner, 1 Jan: solve merging of the whole notebook including Zabs; "MOST IMPORTANT"). Diagnostics 2 Jan 3:20pm: same project and
   notebook on all three. PC 46,593 records, 54 Zabs/121 items; tablet 46,992, 55/124, **last successful sync 5 days**, was checking 1,913 records before
   sending (1,640 done); phone 55/124, up to date. **Asked: leave the tablet open 10 minutes, send its Diagnostics again.** Then compare record counts
   (399 apart). Still open: sending waits for the whole check; the whole-cloud form of the check still starts over.
2. **J230 (new, high, after J208):** a title box above the new Jot entry; tags for a Jot. (Zab work: CLAUDE.md "Jeb" sections.)
3. **J229 on hold** (owner's word). Change nothing. Trash entries are duplicates per the owner.
4. J220, J227; J146, J161, J195 rounds 2-3, J110. Parked: J04, J09, J10, J152, J159.

## Waiting on the owner
J208 (tablet Diagnostics) · J201 j201n9 (branches `ci/full-check-362`, `abr/fullcheck-362` not deleted without a yes) · J206 j206n2 (tablet data never
cleared; only the owner decides on duplicates) · J02 · J03 · J05 · J04 · J98 · J50 · J110 · J144 · J158 · J01 · J132 · J175 · J176 · J224.
