# Siyagah Architect handover — 15 Dec 2026 (from session 44L)

Saved verbatim by the new Master Architect (session 01PL2xbM3835JQZDKEwh8nhX) so it is not lost.
Read the repo `CLAUDE.md` first, then the Project Control File section `p/siy`.

- **Standing rule until 7 Jan 2027:** message the coordinator session `session_01PL2xbM3Usi9RiZSdZT646j` in one line when you
  finish and go idle, wait on the Owner (say what), release a version (give the number), or hand over (give the successor's
  session id). **Pass this rule to any successor.** Merge as before.
- **Version:** `main` is v06.20. It was v06.18 at the last Architect merge. v06.19 (PR #362) fixed the device-copy sync so the
  manifest never points at a missing piece; it was reviewed and merged by others (ABR). Check `main`'s version before bumping.
  Record v06.19 and v06.20 in `CLAUDE.md` and the Project Control File if not already there.
- **Full check owed:** the whole-app check found 8 older failing blocks (mostly Zab and layout) that fail the same way on `main`;
  the list is in a comment on PR #362 (44a/45a, 60, 78a-1, 93a, 94a, 104, 112a; 157f is a timing check). Run the full check on the
  next release.
- **Next jobs:** (1) open a job for block 60, where `#gs-results` covers "▸ more" and which fails on `main`; (2) Calendar round 2
  (several calendars, Zab tasks, time zones); (3) Calendar round 3 (optional Google link, off by default).
- **Waiting on the Owner:** reload the Chrome with the yellow bar so it rebuilds its copy; older questions on J98 j98q-r4b, J03,
  J04, J05, J50, J02, J110 j110n4, J158, J175 and J176.
- **Not done:** the leftover branch `ci/full-check-362` (one temporary test commit, no PR) still exists; delete it.
  (ABR's review also names a temporary branch `abr/fullcheck-362`.)

## What the new Architect did with it (15 Dec 2026)
- v06.19 line added to `CLAUDE.md`'s five most recent rounds (v06.20 was already there).
- Job (1), block 60: PCF job J205, issue #365; built by the builder and merged as v06.21 (PR #366, 17 Dec 2026).
