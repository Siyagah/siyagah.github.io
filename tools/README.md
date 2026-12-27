# How Siyagah is verified

There is no test suite in this repo and never has been. This folder is the
substitute: it drives the **real** app in a **real** browser and measures it.
It exists because the owner is a non-coder — anything a check can prove must
never be left to "please test this", because that step may never happen.

Playwright and Chromium are already installed in the Claude Code sandbox and
`harness.mjs` finds them on its own. Nothing to install, no server to start.

```bash
node tools/ship-check.mjs     # ~1s, no browser. Run before EVERY push.
node tools/app-check.mjs      # ~4.5min, real browser. Run before every push too.
node tools/app-check.mjs --only 15   # runs only registered blocks whose id starts with 15
node tools/only-check.mjs     # ~1s, no browser — tests the --only mechanism itself
node tools/probe.mjs --views  # not a test — dumps what the app really renders
node tools/shot.mjs           # screenshots at phone / tablet / desktop
```

Both check files exit non-zero when anything fails, so `node tools/ship-check.mjs
&& node tools/app-check.mjs` is the whole gate.

### `--only` — for iterating on ONE check, never for the number on a PR

`app-check.mjs` runs its checks in two phases (v04.49): every `r.block(id,
fn)` call **registers** a block, and only at the very end does `r.run()`
actually execute what got registered, all of it and in file order, unless
`--only` narrows that set. `--only 15` (or `--only=15`, or comma-separated
`--only 6h,15b`) runs every registered block whose id matches one of the
given values via `blockIdMatches()` in `harness.mjs` — the whole id, or the
id continuing past the value with a letter or hyphen (a **named sub-block**
of the same number: `15a-…`/`15b-…`/`15c-…`/`15d-…` are all `15`), never
with another **digit** (`10-delete`/`11-theme-perkey` are not `1`). A value
matching nothing throws — a clear error naming the value and exits non-zero
— rather than silently reporting "0/0 passed".

**A filtered run's own console output says so, plainly**: `finish()` prints
`N/M blocks run (--only=…) — this is NOT the full suite` whenever a filter
was used, and prints nothing extra, and the same `N/N passed` line it
always has, on an unfiltered run.

**This is for iterating while writing a check.** Since v04.43, an
unpatched-code comparison happens once, by the Architect, in review — it is
never something a round needs to run twice locally — so `--only` is not
about avoiding a doubled run. What it IS for: `app-check.mjs` now takes
about 4.5 minutes end to end (v04.48 gave every block its own browser
session, which is correct but not free), and re-running all of it just to
see whether the one new block you are writing passes is real, paid time.
`--only` runs just that block, or its whole numbered group, in a few
seconds instead. **The number that belongs on a PR — here, or quoted by the
Architect in review — must always come from a full, unfiltered run.** A
`--only` run's total is a subset by construction and must never be reported
as if it were the whole suite.

**Known limitation, not fixed**: three numeric prefixes — `11`, `12`, `13`
— are each reused by two unrelated original sections, because the file does
not run in numeric order (v04.46 gave the colliding ids distinguishing full
names rather than renumbering the banner comments they sit under). `--only
11` therefore runs BOTH `11-theme-perkey` and `11-layout-three-sizes` (and
likewise for 12 and 13) — there is no way to select only one of them by
number alone. Match the fuller id instead, e.g. `--only 11-theme-perkey`,
to get just one.

`tools/only-check.mjs` tests this mechanism directly — `blockIdMatches()`
and a small fake suite run through the real `report()`/`block()`/`run()` —
with no browser, because it is testing the harness, not the app.

## Speed limits and the host factor (v05.24, hs520)

A millisecond limit was set on the GitHub runner. On a slower computer (the Architect's cloud one is 2–3× slower) the same check misses
with nothing wrong in the app, and the miss is the same on `main`. `tools/harness.mjs` has **one** calibration: `hostFactor()` times a
short fixed CPU workload once per process (median of 5, after a warm-up) and divides it by `HOST_REF_MS` (23 ms, measured on the runner:
21.3–22.3), clamped to **[1, 4]**, so it is 1.0 on the runner and a limit is never tighter than the runner's. `hostLimit(ms)` gives
`{ms, raw, factor, text}`. The speed checks 57d, 58g, 70h, 71h, 76f, 78b, 80h and 82e multiply their limit by it and print both the raw
limit and the factor in their line (`≤ 150 ms × host 2.4`). **A new speed check does the same**; a fixed ms limit in a check is a defect.
Not scaled: counts, sizes, heap limits, and "before vs after" comparisons. 78b's open-note limit is back to the issue's 150 ms (it was 225
for the slower machine, which the factor now does).

**52d / 52d2 (z6af3).** The kill trials race the script, not the app, in two places, both fixed by waiting on a signal: (1) 52d2 killed
the browser the moment the `LJ_HOLD` log line arrived, which could land before the trial's own answer (the sig of what it had saved) was read,
so a checkpoint trial had nothing to compare with; the log line now only marks "held" and the kill waits until that answer is in (the
transaction is held for 2 s). (2) Both waited a fixed 300 ms after the kill and closed the old context without waiting, so the next launch on the
same profile could start while the old browser was still dying; `killAndWait()` now kills until `pgrep` finds no process of the profile, then
awaits the old context's close.

## What each one actually proves

**`ship-check.mjs`** — the things that make an update fail to *reach a device*,
or quietly lose the notebook, none of which need a browser:

- the version number is present and identical in all three places it has to
  live (meta tag, `.sb-logo` pre-boot paint, `sw.js`'s `VERSION` cache name);
- the version was bumped past `origin/main` if anything shippable changed;
- `<script id="nd">` is present and parses, with all four keys;
- every path in `sw.js`'s `CORE` exists — `addAll()` is all-or-nothing and a
  single 404 silently skips the entire precache;
- every manifest icon and screenshot exists and its declared `sizes` matches
  the **real** pixels read from the PNG header — Chrome drops a mismatched
  icon without saying so;
- `legacy/**` is byte-identical to `origin/main`.

**`app-check.mjs`** — 266 checks against a booted app, with Firebase blocked:

- boot is silent (no exception, no console error) and paints the version;
- **every inline `onclick`/`on*` handler in the file resolves to a real
  function** — 442 of them. This is the check that catches the app's most
  common silent defect: a button that looks fine and does nothing;
- all 11 Smart Views render, and every folder opens without throwing;
- a note opens, typing reaches it, `insertAtCaret()` lands, and `_edTouched()`
  commits both into `DB`;
- **Save File round-trips every folder and note id** through the exported
  `<script id="nd">`, the export is the whole app (not just data), and the
  live notebook is unchanged afterwards;
- **`mergeDB()` unions both devices** and keeps the newest edit whichever side
  it came from — this is the sync invariant, measured directly;
- a deleted note still leaves the list and still lands in Trash;
- **the caret can reach the top and the bottom of a note** — a click in the
  gutter above a leading heading and below the last block each open a real
  line to write on, a click beside a block opens nothing, and neither path
  dirties the note until something is actually typed (v04.07);
- **the read view's chrome stays folded into two rows** — no Home row, no type
  row, no section-tools row; Home, the type chips and the section tools all
  reachable from the Pane-3 toolbar and still doing their jobs; the version
  strip and the date line on one line; and the type chips still measurable at
  a **narrow Pane 3**, which is where a window-width test silently deleted
  them (v04.08);
- **the note toolbar is one row at five pane widths**, folds a group at a time
  as Pane 3 narrows, never overflows, clips nothing, keeps Edit out and every
  folded control reachable from a palette, and meets a 42px touch size on a
  phone — with the palettes measured doing the thing they name (v04.09);
- **the sidebar header reads on any sidebar colour, and fits its own pane** —
  real WCAG contrast for the version badge and the search box, each translucent
  layer blended over the colour behind it, on the Forest preset *and* on a
  custom one; nothing clipped at any width the sidebar can be dragged to
  (160–540px); one square and one icon size for every button; the `▾` measured
  on both of its dimensions; and a real mouse click on it that is looked at
  again 250ms later (v04.14);
- **every word in the sidebar reads on any sidebar colour** — not a list of
  elements but a sweep: every element in `#sb` carrying a word of its own,
  its translucent layers composited, scored against a 4.5:1 bar, in three
  states (all expanded, a folder selected, a live search) on five sidebars
  including a pale one and a mid grey, plus an empty notebook for the
  "nothing here yet" lines; and the ink is proved to flip on a pale sidebar
  (v04.15);
- **every word in panes 2 and 3 reads at every colour the pickers allow** —
  the same sweep pointed at `#p2`/`#p3`, in four states (landing, a folder
  open, a note read, the same note being edited), with the theme as it ships
  and with the pane-background and accent pickers at their least forgiving;
  plus the mechanism: a pane background too dark to write on is lightened and
  the inks re-derived from what it becomes, and white stops being the label
  colour on a pale accent (v04.16);
- **the folder pop-out reads and can be hit** — the same sweep pointed at
  `#mb`, in three states (tree closed, tree open, a live search) across four
  colour settings; plus its controls measured at a laptop and at a phone (it
  is full screen under 1200px and every control used to stay laptop-sized),
  the strip behind a group heading, and the section dropdown held to 142px as
  the window is dragged from 420px to 1000px (v04.17);
- **the Assign window reads and can be hit, and both pop-up windows count
  their notes** — its text under two colour settings, its tick box at a
  laptop and a phone, every folder row's badge compared against `cntOf()` in
  both windows, and the phone fold: the three row actions really folded into
  one ⋯, the whole folder name on screen, a real click opening all three and
  the menu still painted a tick later, and the laptop keeping its icons
  (v04.18);
- **a colour variable that is used is a colour that exists** — not a check for
  three names but a sweep: every `var()` written without a fallback anywhere in
  the stylesheet, asked whether it resolves to anything, on all five presets
  and two custom settings; plus every piece of text painted on `--hover`,
  `--paper2` or `--accent` scored at 4.5:1 (including rules that name their own
  ink, which need no element and so cover the modals and the calendar that no
  reachable state renders); plus a real mouse moved onto a real row, with the
  painted background read before and after (v04.19);
- **a Smart View carries the same second row a folder does, and it works** —
  all 11 views measured for the row, a **real mouse click** on a sibling chip
  landing on that view, the quick-add bar present in the six views a note can
  honestly go into and absent from the five it cannot, a title typed into
  Favourites coming back `favourite:true` in a real folder and **inside
  `getSmartArts('sf-favs')` and painted on screen**, a folder's own bar proved
  unchanged, Reminders opening `#rem-modal`, Expand/Collapse counted by the
  rows actually painted, a section's view saving inside that section, and the
  bar's touch size, placeholder fit and contrast on all five presets (v04.20);
- **the two header menus carry what they say, and fit the screen** — the five
  items that moved out of ⚙ Settings into 🧰 Tools identified by the FUNCTION
  they call rather than their label, the whole v04.20 action set still
  reachable with nothing lost, **every item closing the menu it is actually
  in** (a moved item still calling `closeSBMenu()` is the defect the move
  invites), no empty group heading, a real mouse click opening each menu
  wholly on screen at phone, tablet and a laptop with the sidebar at 160px
  and 540px, a scrolling menu carrying its cue, 44px rows on a phone, and all
  30 labels and headings at 4.5:1 on five presets (v04.21);
- **the phone's note editor is one bar, and a menu opens under its button** —
  the edit view measured for the rows it no longer has (no tab bar, no
  type/Attach/Save row, Save on the nav bar) and for the note starting in the
  top third of the screen; **nothing lost in the fold**, checked not against a
  written list but against the same app one pixel the other side of the 640px
  breakpoint; Save proved by reading the typed words back out of `DB` after a
  real click; one date on the versioning bar that a real click flips to
  Updated and back without rebuilding `#ed` or touching `updatedAt`; exactly
  one `#ed-col-wrap` at each size; and the geometry the round fixed — a real
  mouse click on every edit-bar group, looked at 250ms later, opening against
  its own button, wholly on screen, at all three sizes (v04.22);
- **and the three things the owner asked about it next** — the tag bar gone as
  a row but `🏷` on the bar carrying its count and really opening it on a
  click, `✕` stop-editing landing on the title row, the `⋯` **framed** and
  opening all three section tools (it was painted, hittable and working before,
  and still could not be found — "present" is not "findable"), the same three
  under `H` by the functions they call, and `🏠` proved still reachable through
  the sidebar logo rather than merely exempted from the nothing-lost
  comparison (v04.23); and, **with tabs actually seeded**, the editing tab bar
  **gone entirely** — the v04.22 check only ever ran with an empty bar, which
  is why it reported a clean fold over a duplication the owner hit on his
  first tab — plus the tabs proved still reachable the only way that counts:
  three rows under `+` all calling `tabSelect()`, a real click on one, and
  `ST.article` read back to confirm it really moved (v04.24/v04.25);
- **one glyph does one job, and every action in a menu is a word** — not a
  check on the two `≡` buttons that collided but a sweep: every visible
  glyph-only control in the phone's edit chrome, mapped to the function it
  calls, failing if one glyph has two; plus the `+` menu measured for named,
  non-empty groups and for any action still wearing a bare glyph (v04.26);
- **the phone's menus hold what they say and in the order asked for** — the
  tag editor really inside `+`, proved by typing a tag and reading it back out
  of `ST.etags` rather than out of the DOM; the four Attach rows identified by
  the FUNCTION each calls, with the `📎` opener proved gone and `📦` Archive
  proved absent from `+` and present in `≡`; and the `≡` menu's heading ORDER,
  so "undo first" cannot quietly drift back. Two exemptions in the
  nothing-lost sweep — `openAttachMenu` (nothing left to open) and
  `_ntiChipTap` (replaced by the 🏷 Note Type row) — each paid for by asserting
  what replaced it (v04.27);
- **the menu card's width, asserted BOTH ways** — edge to edge on a phone
  (6px gutter, nothing narrower) and *still narrow and anchored* on a tablet
  and a laptop. A rule that only says "wider is fine" passes a phone card that
  never widened, and misses the day a laptop's menu stretches across the
  screen. Plus the tag box proved to be the FIRST child of `+`, ahead of every
  heading (v04.28);
- **the menu actions are sized to their words, not stretched to a column** —
  asked as a question no pixel budget can answer and no stretched grid can
  pass: the button with the longest label must be wider than the one with the
  shortest, and the actions must show four or more distinct widths. Plus the
  outcome the packing is for — the whole `+` menu fitting a phone screen with
  no scrolling (v04.29);
- **the READ view's card, and both ways into it** — the 🏷 palette spreading
  all four Attach rows open with no 📎 middleman, `📎 Attach` itself landing on
  that same card, `📅 Calendar` / `＋ Add Tab` / the open tabs inside it, the
  card edge to edge with 44px rows, and a tablet proved to keep the bar and
  the old chip palette it always had — every row identified by the FUNCTION it
  calls, so a relabel cannot fake it (v04.30);
- **the read bar's three questions** (v04.31) — asked as questions, not as a
  list of buttons: nothing visible on the phone's read bar calls `goHome()`
  while Home is still reachable from the `⋯` card and the sidebar logo, with
  the tablet's 🏠 asserted still present so "this round is the phone's" cannot
  quietly stop being true; **no note-type value is painted anywhere without
  the word that says what it is** — a sweep over every visible chip in the
  three places a tablet paints them, so the next surface to render the chips
  cannot drop the label; and the `⋯` card measured for named non-empty
  headings, a word on every row, no row trailing off into an unnamed menu, the
  four spread-open actions identified by the FUNCTION each calls, 🗑 Delete
  proved still behind the full menu, 44px rows, four or more distinct widths
  (which a stretched column cannot show), no scrolling — and `⧉ Make a copy`
  counted through `DB.articles`;
- **the Attach rows pair up, and the full ⋯ menu stops hanging** (v04.32) —
  the Attach group asked the owner's own question at six phone widths
  (360→600): *is any row alone on its line?*, which is the one a single width
  cannot answer (three rows fit the first line from 410px and the fourth needs
  537px, so only the range shows the gap every real phone falls into), with a
  laptop proved NOT paired so the narrow card stays as it was; and the full ⋯
  menu opened **by a real mouse click and looked at again 250ms later** — the
  v04.12 question, which is what found `⋯ All actions` dead on arrival in
  v04.31 — then measured for named non-empty groups with no separator line
  left over, rows packing onto at most half as many lines as there are rows,
  four or more distinct widths, 44px, edge to edge, wholly on screen, no
  scrolling, a sub-panel re-placed rather than left hanging, `#ctx` handed
  back clean for the four other menus that borrow it, **no glyph doing two
  different jobs** (mapped glyph → the functions its rows call), and a tablet
  and a laptop keeping the anchored column;
- **the same two pop-up buttons in both modes, and a pop-up that opens ready
  to write** (v04.33) — not "are they rendered", which says yes about a
  control nobody can find (both were already on the edit bar): the two MODES
  are compared against *each other*, so the day the palette changes the
  comparison still holds and no hex has to be rewritten; the fold is asked at
  **ten widths** (2200 → 900), as *do they wear their word exactly where it
  costs no line?* — a single width cannot tell a measured fold from one that
  never folds or one that always does, and the edit bar WRAPS, so
  `scrollWidth > clientWidth` is always false on it and answers nothing; a
  **real mouse click** on the edit bar's Single button leaving `ST.editing`
  true with `#ed` on that note and the pane still shaped as a panel with its
  backdrop and grips; the typed words read back out of `DB` after the pop-up
  closes (I1); **one editor per note** on both routes into the hand-over,
  with the words proved to arrive in `DB` *and* in the pop-up; and at 820px
  and 390px neither mode offering a button with `openNotePopup()` proved to
  refuse — the two halves asserted together so neither can drift into
  offering what the app will not open;
- **the pop-ups on every platform, each in its own shape** (v04.34) — asserted
  BOTH ways, because a rule that only says "it opens" passes a tablet that
  quietly became a phone and one that only says "edge to edge" passes a laptop
  that did: the phone sheet measured for gutters, for being wholly on screen,
  for **zero** drag/resize affordances and a 44px way out carrying a word; the
  tablet measured for its five handles, a roomy frame, and a header a finger
  can hit. Plus a **real tap** on the Single sheet's ✕ Close handing the whole
  app back; two pop-ups giving a switcher whose chips are words the sheets
  clear, with a **real tap bringing the buried note forward**; both pop-ups
  reachable and really opening on the editor in four combinations (phone and
  tablet × read and edit), each identified by the FUNCTION its control calls
  and reporting which surface reached it; the sheet proved to be **all note**
  (no Contents panel, no Pinned Tabs sidepane, no pane-nav button that cannot
  work under a fixed panel, editor ≥85% of the sheet); and **no remembered
  frame written from a sheet** — 378×832 is the screen's size, not a choice,
  and restoring it on the laptop is how a measurement becomes a defect;
- at phone, tablet and desktop: no sideways scroll, no visible pane collapsed
  to zero, no exception, and no failed request other than the ones we blocked;
- Chromium's own `Page.getAppManifest` and `Page.getInstallabilityErrors` both
  come back empty.

**`probe.mjs`** is not a test. It prints what a pane really contains. Use it
before writing a check, and to answer "does this screen actually say what I
think it says" without asking the owner to look.

**`shot.mjs`** writes `tools/shots/*.png` (gitignored). Screenshots catch what
assertions miss.

## Traps in this harness — learned the hard way, round 1

- **(v05.88, J156) A bare `text=Word` against the ⚙ / 🧰 menus matches the first row that merely CONTAINS the word, and a fixed 3,000 ms wait runs out on a busy machine.** Open a menu row by its full label (`.sb-mi` + `hasText`); use the harness's `WAIT_MS` (20 s) for panels/selectors; a `_syncFsDb` stand-in must answer the push path (`get/set/…`) or an early app push logs "nb.get is not a function".

- **A check that compares with an older build must find that build — a shallow clone hides it, and then the check compares the build with
  itself.** `makeBase()` in a tool runs `git log --grep=…` for the old commit and `git show <sha>:index.html`; with no sha that is
  `git show :index.html`, the CURRENT file, so "byte-identical to the build before" passes whatever changed. 83c (zab-z8) and 90d (tap-t2) passed
  that way on v05.33 in a shallow clone while v05.33's note area really did change both. Since v05.34 both `makeBase()`s throw when the commit
  is missing (`git fetch --unshallow` fixes it). Any new `makeBase()` must do the same.
- **`DB`, `ST` and `SF` are NOT on `window`.** They are `let`/`const` at the top
  level of a classic script, so they live in the global *lexical* scope:
  `window.DB` is `undefined`, bare `DB` works. Functions declared with
  `function foo()` *are* on `window`. Every `page.evaluate` here depends on
  knowing which is which.
- **Never assert on an `id` or `class` you handed to `insertAtCaret()`.**
  Chromium's `execCommand('insertHTML')` sanitises what it inserts, and the
  editor's own chrome (fold arrows, drag grips) is stripped again on commit.
  Assert on **text**; it is the only thing that survives the whole path.
- **Measure each step where it happens.** `insertAtCaret()` restores the caret
  it captured *before* your keystrokes, so anything typed after that capture
  can be replaced by the insert. Asserting "did my typing land" *after* an
  insert measures the insert, and reads as a typing failure that isn't one.
- **The caret is real browser state.** `insertAtCaret()` calls `_restoreCaret()`
  first, and `_edRange` is only ever set by the app's own `selectionchange`
  handler — so a selection assembled inside `page.evaluate` is not what the
  editor is holding. Click and type with Playwright, like a person, then insert.
- **`execSync`'s default 1 MB buffer is smaller than `index.html`.**
  `git show origin/main:index.html` throws `ENOBUFS`, which looked exactly like
  "there is no origin/main" and silently skipped the version-bump check.
- **`origin/main` can be stale in a fresh session.** Run `git fetch origin main`
  before trusting any comparison against it.
- **Blocking Firebase produces `net::ERR_FAILED` console errors of our own
  making.** The harness matches them against the real failed-request URLs so
  they are not counted, while a genuine 404 (which reads "status of 404")
  still is.
- **A debounced autosave outlives the editor that armed it.** Typing arms a
  timer of up to `_ED_AUTOSAVE_MAX_MS` (2.5s); `renderP3C()` then builds a
  brand-new `#ed`, but the old timer still fires and commits whatever `#ed`
  holds *at that moment*. So a check that asserts "this action did NOT save"
  must first wait past that ceiling, or it measures the previous check's
  keystrokes and reads as a failure in code that is fine.
- **`window.innerWidth` is not the width of a pane.** Pane 3 is one column of a
  three-pane layout: on a 1215px screen it is about 485px wide. A check (or a
  layout rule) that reads the window width will call that "desktop, plenty of
  room". Measure the element you actually care about — `getBoundingClientRect()`
  on the pane — and set a viewport where the panes are squeezed, not only the
  three in `VIEWPORTS`, which are all single-pane or roomy.
- **A pane's width is not final when its markup is.** `renderP3H()` writes the
  toolbar while Pane 3 still measures 710px on a layout that settles to 485px,
  so anything that measures at render time measures a width the pane never
  has. Measure again after a `requestAnimationFrame` (and on resize) before
  trusting the number, or asserting on it.
- **Two full colour sweeps cost about a minute and a half.** `app-check` is
  no longer a 30-second run: sections 6i and 6j boot eleven browsers between
  them (six sidebar colours, five pane settings, four states each). It is
  still one command and still the whole gate — just do not expect it back
  instantly, and do not add a sweep colour without asking what it proves.
- **"Nothing was lost" is a comparison, not a list.** A fold that hides
  controls behind menus needs proof that every one of them is still reachable,
  and a hand-written list of the controls that existed goes stale the week
  after it is written. v04.22 asks the same app the same question one pixel
  either side of the breakpoint it folds at — every function reachable from
  the whole edit surface at 640px must still be reachable at 390px — so the
  check keeps working as controls come and go. Open every menu to collect
  them: a closed menu is `display:none` and contributes nothing — and the
  check paid for that rule itself in v04.23, collecting the phone's controls
  with the newly-foldable tag bar shut and duly reporting `rmTag` and the tag
  input as lost.
- **A check that has never opened a surface is not a check on that surface.**
  `app-check` reached 144 checks without ever opening the 🧰 or ⚙ dropdown,
  so every measurement of them — size, position, contrast, touch target —
  was zero. The v04.15 sidebar sweep even walks `#sb`, which the menus are
  inside, but a closed menu is `display:none` and contributes nothing, so it
  reported a clean sweep over a surface it could not see. When a round
  touches something that opens, open it in the check; and when a sweep says
  "every element in X", ask which of them existed in the state it ran in.
- **A surface that only appears when it has content must be SEEDED with
  content before it is measured.** The v04.22 check asked "is the tab bar a row
  while editing on a phone?" and got "no" — because `seedDB()` has no tabs, so
  the bar did not exist in the only state that check ever ran in. Two buttons
  were sitting on it, duplicated from the menu they had just been moved to, and
  the owner found them the first time he opened a tab. Seed the state. The
  same trap, one shape along, as:
- **A check is SCORED in order; the browser is not still open in order.** The
  v04.29 packing check measured with a second `page.evaluate()` placed after
  the block's own `await s.close()` — it read fine top to bottom and threw
  "Target page, context or browser has been closed" on its first run. Take
  every measurement a block needs inside the one evaluate that block runs,
  before it closes its session.
- **A pop-out has states, and its parts do not all exist in the same one.**
  The v04.17 geometry probe measured while a search was live, where the
  pop-out has no chevrons and no per-row action icons — so "every icon is
  28px+" passed against ZERO icons, and the group-heading check failed
  because headings only exist in the other state. Measure each thing in the
  state that renders it, and print the count you measured, or an empty set
  reads as a pass.
- **A contrast check that names elements only proves the elements you thought
  of.** `COLLECT()` in section 6i takes every element in `#sb` with a word of
  its own instead, and composites the background stack outward until it hits
  an opaque colour — an alpha colour scored against nothing is not a
  measurement. Skip elements whose own text is emoji only: their `color` says
  nothing about what is painted. And exercise the STATES — expanded, selected,
  searching, empty — a colour that only reads in the default state is not fixed.
- **A class toggled on a resize is not applied in the same frame.** The
  sidebar header's fold runs from a `ResizeObserver` on `#sb`, so a check that
  sets `#sb.style.width` and measures after two `requestAnimationFrame`s reads
  a *transient* — a 200px sidebar measured 122px tall mid-fold and 84px once it
  settled. Set the width, wait ~250ms, then measure. The same applies to
  anything `_p3FitToolbar()` folds.
- **`Math.min(width, height)` is not "how big is this button".** A 26×34px
  archive button reads as "26px" and looks like a broken CSS rule that is
  working perfectly. Assert on the dimension you actually mean — and on both,
  if what you care about is a touch target.
- **`offsetParent === null` does not mean "not on screen".** It is null for
  any `position:fixed` element, painted or not — so "is the reminder dialog
  open" measured against `#rem-modal.offsetParent` reads FAILED on a dialog
  that is fully visible. For a fixed element ask `getComputedStyle(el).display`
  and `getBoundingClientRect().height`. (The same trap bites the opposite way
  in the contrast sweeps, where `offsetParent === null` IS the right test —
  everything they walk is in normal flow.)
- **A colour emoji ignores `color`, and no check will tell you.** `➕`, `📄`,
  `⭐` and friends are emoji-presentation glyphs: they paint their own colours,
  so `color:var(--on-accent)` does nothing and the contrast sweeps skip them
  by design ("its own text is emoji only"). A glyph used as a themed ICON has
  to be a TEXT glyph — `✚`, `⬆`, `▤` — or it will not follow the theme. Only
  a screenshot catches this.
- **A placeholder is the only instruction an input carries, so measure that it
  FITS.** A clipped one is perfect in the DOM and arrives on a 390px phone as
  `…press En`. Measure it in the field's own font on a canvas
  (`ctx.measureText`) against the field's content width; the eye and the DOM
  both say it is fine.
- **A shorthand holding a `var()` reports NOTHING through its longhands.**
  Chromium expands `background: var(--hover)` into nine longhands and returns
  `''` for every one of them — a "pending substitution" — so a sweep that walks
  `rule.style[i]` and reads `getPropertyValue` sees no variable at all. The
  v04.19 check was written that way and passed happily with `--hover` deleted,
  i.e. it was blind to the exact 56 rules it existed to protect; it caught only
  `--accent`, which is written as `color:`, a real longhand. Read
  `rule.style.cssText` — the declaration block as authored, nested rules
  excluded — or ask for the shorthand by name.
- **Every style rule has a truthy `.cssRules` now that Chromium does CSS
  nesting.** It is an empty list on an ordinary rule, so
  `if (rule.cssRules) { walk(...); continue; }` recurses into nothing and then
  skips the declarations: that read 6 rules out of 1286 and reported zero
  variables in use. Handle the declarations first, and recurse only on
  `rule.cssRules.length`.
- **A custom property comes back AS AUTHORED, not as `rgb()`.**
  `getPropertyValue('--hover')` returns the literal `#E8E5DF`, and `px()` here
  parses with `/[\d.]+/g` — which turns that hex into `rgb(2, 7, 0)`, near
  black. Every dark text then scores about 2:1 and reads as a failure that is
  not there. Paint the value on a throwaway element and read
  `getComputedStyle(...).backgroundColor` back, which is always `rgb()`.
- **A rule that lights a row usually restyles its ink in the same breath.**
  `.tab-it:hover{background:var(--hover);color:var(--t1)}` flips a white tab to
  dark text, so scoring the element's un-hovered `color` against the hover
  background measures a pairing that never appears on screen — 1.2:1 on a tab
  that is perfectly readable. Where the rule declares its own `color`, that is
  the colour to score.
- **Scoring ink against a translucent background measures nothing.** A
  rule-level pass over "every rule that sets a background and a colour" put
  `.sb-act` at 1.00:1 — its background is `var(--sb-panel)`, an alpha layer, and
  the real backdrop is whatever is behind it. Restrict a rule-level check to
  backgrounds that come back as opaque `rgb(`, or composite the stack as
  `COLLECT()` does.
- **Firebase must be blocked, not just absent.** With no sync config in
  localStorage, `initAuth()` returns early and the login overlay stays hidden —
  which is why the app is fully drivable here with no sign-in.
- **`git diff` does not list untracked files.** A check asking "did anything
  change" with `git diff --name-only origin/main` alone is blind to exactly
  the rounds that ADD a file — a new doc, a new `tools/*.mjs`, a new icon —
  and reads "nothing to bump" on a round that shipped no new cache name.
  Union in `git ls-files --others --exclude-standard`, which — like `git
  diff` — already respects `.gitignore`, so `tools/shots/` and
  `node_modules/` stay invisible and don't force a bump on every screenshot
  or `npm install`. Found in `ship-check.mjs`'s version-bump check, v04.38.
- **A check that THROWS used to abort every other check; a check that FAILS
  never did.** `app-check` was sequential top-level code with no per-check
  isolation, so one uncaught exception ended the run with **no report at
  all** — not a failing line, not a total. v04.44's new checks read
  `getComputedStyle(document.getElementById('save-warn-dot'))` and clicked
  `#save-warn-dot` directly; run against a build without that badge — which
  is exactly what the "do these new checks actually fail on unpatched code"
  verification does — `getComputedStyle(null)` threw at the first one and
  all 322 checks reported nothing. The verification could not be produced
  at all. v04.45 fixed §14 alone, by hand, with the same catch copied five
  times; **v04.46 made it the general shape of the file**: every check now
  runs inside `r.block(id, fn)` (`harness.mjs`), which isolates a throw to
  that one block, records it as a single failed row naming how many of the
  block's own checks had already run, and lets the rest of the suite carry
  on. Any check written for an element or function **the same round
  introduces** should still prefer `tapIfPresent()` / `awaitIfPresent()` /
  `awaitFnOrFalse()` over a bare `click()`/`waitForSelector()` — those two
  default to a **30 second** timeout, so an unguarded wait on an absent
  element does not fail fast, it hangs first, and a hung block still costs
  wall-clock time even though it no longer costs the other 300-odd checks.
  Do NOT use them for an element that predates the round under test — there
  a missing element is a genuine error and should be loud. Found in v04.45,
  paid for in v04.44; generalised in v04.46.
- **Isolating a block's FAILURE is not the same as isolating its STATE.**
  `r.block()` (v04.46) guarantees that a throw inside one block cannot
  silence the other checks in the file — that is all it guarantees. A block
  that shares its `page` with a sibling can still leave that page in a
  shape the sibling never expected, turning the sibling's failure into a
  suspect rather than an independent finding. v04.46 left exactly this gap
  open in `§1`–`§6c` and the first `§7`–`§13`, which all drove one shared
  `app`/`page` opened once near the top of the file. **v04.48 closed it**:
  every one of those blocks now opens its own `openApp()` and closes it
  before the next block starts, the same pattern `§6d` onward already used
  — so every block in `app-check.mjs` now owns its whole session, state
  included, not just its own failure. `6-outline` had no setup of its own
  (it read `#ed` left open by `5-open-and-edit`), so it was folded into
  `5-open-and-edit`'s block rather than given a redundant three-line setup
  of its own; its check still runs, unchanged. Every block in the file now
  opens and closes its own session — there is currently no block in
  `app-check.mjs` that deliberately shares one. The general principle still
  stands for any block written after this one: a shared session is only
  safe between sub-checks that are read-only with respect to each other AND
  never abort partway through leaving state a later one depends on — which
  is rare enough that a new block should default to its own `openApp()`,
  and fold a genuinely dependent check into its setup block's session (as
  `6-outline` was, here) rather than build it a redundant setup of its own.
- **A "prefix match" that requires a hyphen breaks the file's own most common
  id shape.** The first version of `blockIdMatches()` (v04.49, for `--only`)
  required whatever followed the matched prefix to be non-alphanumeric — a
  hyphen — modelled on the wrong half of v04.46's own disambiguation. Most
  sub-block ids in this file are `<number><letter>-<words>`
  (`15a-sections-collapsed-on-boot`, `15b-…`, `6h-1-…`), so `--only 15`
  under that rule matched NOTHING: `15a-…` continues past `15` with the
  letter `a`, which the hyphen-only rule rejected. `only-check.mjs` — a
  small browser-free script built for exactly this — caught it before it
  ever reached `app-check.mjs`. The rule that actually matches the file's
  own ids: a prefix match is broken only by another DIGIT continuing the
  number (`10-delete` is not `1`, because `0` continues `1` into a longer
  number); a letter or a hyphen continuing it means the number is already
  complete and what follows is a named sub-block of it. Test disambiguation
  rules against the file's real ids, not against the abstract description of
  the rule that motivated them — a v04.46 sentence about hyphens described
  ONE example (`1` vs `10`/`11`), not the general shape.
- **A return value that resolves at REGISTRATION time is not the same as one
  that resolves after the block actually ran.** v04.49 turned `r.block()`
  from "run `fn` now" into "record `fn` for later, resolve immediately" — so
  the one call site that used to read a block's outcome off `await
  r.block(...)`'s return value (the block-isolation self-check) silently
  stopped proving anything the moment `block()` ran, since that value now
  carries no information about execution that hasn't happened yet. Fixed by
  exposing `results` (a `Map`, filled in by `run()` as each block actually
  executes, in the same file order) on the report object, and reading a
  PRIOR block's outcome from a later, separately-registered block instead of
  from a local variable. Any future mechanism check that inspects "what did
  block X do" has to read it off `results` after `run()`, never off
  `block()`'s own return.
- **An unwrapped check costs nothing until something starts DEFERRING the
  wrapped ones.** Two checks in `app-check.mjs` — the note-toolbar click
  sweep and the ⋯-menu-stays-open check — sat in a bare top-level `{ }`
  between `6f-consolidated-actions` and `6g-type-chip-badge`, never inside
  an `r.block()` at all, the one gap in v04.46's "every check runs inside
  `r.block()`". It was invisible for two whole rounds (v04.46, v04.48)
  because `block()` used to run `fn` the instant it was called — wrapped or
  not, code ran at the exact file position it sat in, so an orphan looked
  identical to a wrapped block in every measurement anyone took. v04.49's
  collect-then-run changed that: a registered block's execution is deferred
  to `r.run()` at the file's end, but unregistered code has nothing to
  defer — it runs immediately as the file loads, during the "collect" pass,
  ahead of EVERY registered block including `1-boot`. The first `--only 15`
  run made this concrete, not theoretical: its own output printed those two
  unrelated checks at the top, before any `15*` check, because they had
  already run by the time `r.run(['15'])` was even reached. Found this way —
  by actually running the new flag and reading its output for something
  that looked wrong — not by auditing the file first. A full-file scan
  afterward (every `r.check`/`r.pass`/`r.fail` call site, checked against
  whether any currently-open brace frame was an `r.block()`'s own arrow-
  function body) confirmed it was the only one; every other bare top-level
  `{ }` in the file is a scoping wrapper with no direct checks of its own,
  used only to share a local `const` helper (`COLLECT()`, `PANE_COLLECT()`,
  `POP_COLLECT()`, `openAssign()`) across several already-wrapped
  `r.block()` calls, which is harmless under the new model since plain
  block-scoping doesn't change when `r.block()` itself registers. **Any
  future mechanism that changes WHEN wrapped code runs relative to
  unwrapped code needs this same check repeated**: grep isn't enough on its
  own (a naive scan through a template-literal id's own `${...}`
  interpolation braces produces false positives — confirmed while building
  this one), actually running a filtered subset and reading its output for
  anything that shouldn't be there is what caught the real gap.

- **`window.__appBooted` means "settled", not "render() returned" (v04.50).**
  Boot became async when `loadDB()` started awaiting IndexedDB, and the
  flag was first set straight after `render()`, before fonts loaded and the
  post-render fit passes ran. The fixed 300 ms settle in `openApp()` then
  landed at a variable point, and the suite stopped being deterministic:
  9 failures, then 12 in a *different* set when the settle was raised to
  1500 ms. Waiting longer only moves which checks lose the race. The flag
  is now set after `document.fonts.ready` and two frames. A future change
  to boot must keep that meaning, or the suite goes back to depending on
  the clock.
- **A check that must act DURING boot uses `openApp({ initScript })`.**
  `openApp()` returns only once boot has finished, so anything that has to
  happen inside the async window (a `pagehide` while IndexedDB is still
  opening, as `16h` does) goes in an init script. Read the result back from
  a `window.__…` value the init script wrote *at that moment*. Reading the
  store after `openApp()` returns sees what boot legitimately wrote later.
- **A contrast sweep only measures what is on screen at the moment it
  looks.** `6j-1` passed on `main` for sixteen rounds while "Multi" and
  "Single" were painted at ~3:1 (1.04:1 on a pale accent over a dark
  pane), because the toolbar had folded those words away whenever the
  sweep ran. It began failing intermittently the round a timing change
  delayed the fold. When a surface can hide its own text (fold classes,
  palettes, collapsed menus), a sweep says nothing about the hidden text.
  Force it into view and measure it, as `16j` does.
- **A fallback inside an assertion can make it pass on nothing.** The first
  54j (v04.94) asserted `content.includes(sha || 'x')`. The sha was never
  found, because the app's gate had rightly inlined the picture, so the check
  tested "does the note contain the letter x" and passed. Assert that the
  thing you are about to follow exists (`check(!!sha, …)`) before testing
  what happened to it, and never give a missing value a default that
  matches.

## `sync-audit.mjs` (v04.68)

`node tools/sync-audit.mjs [--vp 1440,900] [--only N0,F1] [--root dir] [--json out]`

This boots the real app and simulates two devices in one page. For each of
114 operations, device A makes the change through the function the UI calls,
and device B holds a stale copy or makes its own concurrent change. Then
`mergeDB` runs in both directions, and a second merge must agree and stay
unchanged. Each row prints PASS, FAIL, BY-DESIGN (record-level newest-wins),
KNOWN (undo stays local), NOTRUN (the operation changed nothing, meaning the
test is broken) or ERROR. It exits non-zero on FAIL, ERROR or NOTRUN, and
takes about 6s. App-check block 32 runs it.

**When you add a new kind of change the owner can make, add a row.** Also:
any function that edits a record must go through `_save()`/`persist()`,
because the record sweep there is what stamps it.


## `sync-e2e.mjs` (v04.73)

Three real devices on one cloud: phone (390, touch), tablet (820, touch) and
laptop (1440). Each runs in its own browser context, with its own storage.
The gstatic Firebase scripts are answered with a fake SDK (inside the file)
that forwards every read, write and listener to one store held in Node. So
the app's real `initAuth()`/`initSync()`/listener/push path runs unchanged.
The run takes about 90s, and `node tools/sync-e2e.mjs` runs it alone.
App-check block 38 runs it and turns each printed line into one check.

Traps:
- **The fake must behave like Firestore, not like a mock.** An offline
  `commit()` WAITS until reconnect, as the real SDK's does; it must not fail.
  A fake that rejected it would test a code path real phones never take.
  An offline `get({source:'server'})` fails with `unavailable`.
- **Snapshots are delivered with 40–200ms random latency**, from the store
  as it is when the delivery is scheduled. This is what makes the
  superseded-version and same-moment races happen at all. Take it out and
  the check gets quieter and proves less.
- **The same-millisecond case is forced by overriding `Date.now`** on two
  pages for one push. The natural race only hits it about two runs in three,
  and a check that fails a third of the time is noise.
- **Converged means the owner's view matches, not the stamps.** `FP()`
  compares note words, titles, tags, folders and flags; folder names and
  places; sections; Trash; and the preset. It checks twice, 1.5s apart,
  so a push still in flight cannot pass for convergence.
- **The 9 MB note overflows localStorage (5 MB).** `_save()` logs that as a
  console error by design, because IndexedDB is authoritative (v04.50). The
  page-error check filters exactly that message, nothing broader.


## `sync-s1d.mjs` (v04.91)

The local hot path at 9,000 notes. Two modes:

- `node tools/sync-s1d.mjs --checks` — checks 52b–52e (merge equivalence,
  undo/redo exactness and byte budget, kill-inside-a-save, localStorage full).
  Must finish in about 12 minutes. App-check block `52-s1d-local-hot-path`
  runs this and turns each printed line into one check. `--only=52d,52e` runs
  a subset.
- `node tools/sync-s1d.mjs --profile` — **on demand, not in app-check.** Seeds
  9,000 notes and three devices on the fake Firestore (`s1-fake.mjs`) and
  prints main-thread time for typing one character, receiving one edit, one
  undo, and the heap after 30 edits, on a laptop and on a phone throttled ×4
  (52a, with pass/fail targets). Extras: `--base=<git rev>` measures an older
  build, `--cpuprofile`, `--stacks`, `--json`, `--notes=N`.

Trap: main-thread time is the CDP `TaskDuration` delta, so the ×4 throttle is
in it; per-step timings wrap the app's own globals and are inclusive.

`--trace` (v05.08) adds a Chromium trace of the phone's receive step: main-thread
events summed by name, which JS function forced each style/layout pass, and every
change to `<html>`/`<body>` attributes, `<body>`'s children, `<head>` and focus
during the window. That is what named the v05.08 cause, which a CPU profile shows
only as "(program)". Trap: three devices share one browser, so the trace has three
renderer main threads; the busiest one in the window is the page's (the first
cut picked the first one and reported a near-empty trace). A step measured on a
device that typed before it can include a keyboard-down from that typing.

## `jebh-p1.mjs` (v05.08)

Block `69-keyboard-restyle`. Sweeps every stylesheet rule that uses
`var(--jeb-h)` by its text (69a; a planted unlisted rule must be caught), checks
`<html>` holds no changing value (69b), times the keyboard flip at 9,000 notes on a
×4 phone (69c, ≤ 100 ms of style), and the real 💾 Save flow at 390/820 (69d).
Trap: read the bar's height from `#p2`, never `<html>`, which always says 0px
since v05.08.

## `s4-save-measure.mjs` (v05.08, on demand, not in app-check)

What a save costs at ~45 MB of note text: one edit, the 30 s checkpoint, a 500-note
import batch, the pre-journal whole-notebook path and a reload, on a laptop and a
×4 phone. Numbers only.

## `sync-s2.mjs` (v04.93)

The cloud copy of pictures (checks 54a–54h) on the fake Firestore. App-check
block `54-s2b-picture-cloud-copy` runs `node tools/sync-s2.mjs` and turns each
printed line into one check; `--only=54a,54c` runs a subset (~1 minute in all).

- **The pictures are made in Node** (`solid()`, `noisePng()`, `randomBytes`), so a
  note in a device's seed can reference a sha whose bytes that device does not
  hold. Real PNGs where the check paints them (54b, 54c, 54d); random bytes
  where only the bytes matter (54a, 54h).
- **The fake grew Bytes (v04.93).** `firebase.firestore.Blob` with
  `fromUint8Array` / `toUint8Array`, carried across the binding as
  `{__bytes: base64}`; the 1 MiB document limit counts them as raw bytes (as
  Firestore does). Also `docRef.set()`, and `cloud.reads` (every `get`, by device).
  The change is in `s1-fake.mjs` **and the copy inside `sync-s1.mjs` — keep the
  two in step.** A check can: list what was written and in what order
  (`cloud.log`), refuse a path (`cloud.refuse.push('/pics/')` — note `/pics/`
  and `/picparts/` are different prefixes), and drop or corrupt a part by
  editing `cloud.store` directly.
- Traps: `page.waitForFunction` does **not** await a promise its predicate
  returns (a Promise is truthy, so it passes at once) — poll from Node
  (`waitStored`). A phone's pane slides in, so geometry is read until two
  readings agree (`geo`). After a reload `_s1OlderActive()` is true until the
  main doc has been seen, so 54g moves the clock before the reload.
- 54h prints its numbers as `P54h …` lines; they are measured against the
  fake (no network), so they show the number of operations and bytes, not real
  upload times.

## `enx-dups.mjs` (v05.67, block 127)

J111 (📂 Move to folder… in the folder menu) and J112 (the duplicate Evernote tree). Writes its own .enex fixtures; the dialog is driven through the real 🧰 menu. `--unpatched` serves origin/main (fetch it first): 127b must FAIL there (10/6 → 20/12), which proves it sees the bug. `--only=127a,127d`. 127d builds the second tree by cloning imported notes the way the old stack path did (`CLONE`), then edits some copies to prove they are kept. After a folder move the app may show its own numbering offer; the check looks for the picker, not for #ov closed.

## `mmj-write.mjs` (v05.68, block 128)

J27 R2: requests from other apps (`notebooks/{nb}/mmjin`) and the owner's new D6. Runs on the fake cloud; `s1-fake.mjs` now has `runTransaction` (version-checked commit, retries), `where(f,'==',v)` queries with `get()`, `limit()` and
`onSnapshot`. A request is made with `cloud.apply([{t:'set',p:…/mmjin/<id>,d:{…,at:{__sts:1}}}], null)`. 128d wraps `_miApply` in the page to count applications per request. `--unpatched` serves origin/main (fetch it first): 128a/128f must FAIL.
Trap: a first `persist()` stamps `themeAt` once, so a "DB is byte-identical" baseline is taken after one save. `mkFolder` auto-numbers when any folder name starts with "(001)" - use its returned id, not the name.

## `mmj-pub.mjs` (v05.69, block 129)

The visitors' copy `notebooks/{nb}/pub`, on the mock cloud. `node tools/mmj-pub.mjs [--only=129a,…] [--notes=9000] [--mmj=600] [--vis=50]`. s1-fake has no Firestore rules engine, so 129l is a stand-in model built from the rule text in `MMJ-SHARE.md` (the real rule cannot be tested here; the owner pastes it). Pictures are put in the device store with `_picPut`; 129d writes bytes straight into `siyagah-pics-v1` to make a wrong or a small copy.

## `calendar-j195.mjs` (v06.10, block 168)

The Calendar like Google Calendar. `node tools/calendar-j195.mjs [--shots=<dir>]` (saves month/week/day/schedule/year screenshots at 390 / 820 / 1440). 168a is pure expander checks in the page (and a 5,000-event timing, also at 4× CPU); 168b opens the calendar by a real click on the side pane's My Calendar row; 168c uses real mouse drags and, for touch, CDP `Input.dispatchTouchEvent` (press-and-hold = a 650 ms wait before the first move). Trap: `slot()` scrolls the grid, so take every pixel position AFTER the last scroll (a block's rect read before it is stale). Trap: the clock — reminder checks set `window.__calRemNow`. Trap: a 30-minute-snap drag range depends on where inside the slot the press lands (+6 px ≈ 7 min).

## The real Firestore (v07.00)

`node tools/real-firestore.mjs` runs the app with the real Firebase library against Google's Firestore emulator (Java; the library and the 63 MB jar are fetched once into
`~/.cache/siyagah-emu`, or `SIY_EMU_DIR`). Where they cannot be had it prints `NOT RUN`, and that is not a pass. Every other sync check uses the stand-in cloud (`s1-fake.mjs`),
which knows only what we wrote into it: it once offered a `count()` the real library lacks, and a whole feature passed 36 checks without being able to work.

`node tools/sheet-csv-j07.mjs` (block 188, v07.01) checks whole-column and whole-row formulas and CSV files in a table, with a real file chooser and real downloads.

`node tools/window-handle-j228.mjs` (block 189, v07.02) checks where a new note's window opens and that the side pane's tab stays on its edge, with a real mouse.
