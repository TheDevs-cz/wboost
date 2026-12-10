# Kalendáře — designers' feedback 2026-12 (plan, not built)

Source: `wboost poznamky.pdf` (2 pages, 16 bullets, screenshots) from the graphic
designers, received 2026-12-10. Research: code read item by item (file:line below),
the step-3 hit test and icon-zone code read again by hand, and the designers' test
calendar on prod read (read-only): `01a2307c-bf6e-711a-93bc-a93c46fcd3b5`
„Testovací Kalendář“ (14 days, from a scan, updated 2026-12-09) — `cal.iconGrid '4'`,
`icons.order [waste, moon]`, `iconSize 3`, `iconCellW 2`, `offsets.moon {x 1.1, y −1.2}`,
`iconCells['2x2']` with stored settings (so they did try „2×2“), lines on, 2 shift
columns. Its layout was run through the real `render/week-layout.js` in node with
3 bins + moon on one day (K25 numbers below). **Nothing was reproduced in a browser.**

Proposed IDs continue `docs/calendar/FEEDBACK.md` (last K21). Nothing is added there
until the plan is approved.

**Fingerprint** = the export fingerprint (`CalendarExportFingerprintTest`), moved by
any change under `assets/calendar/{model,generate,render,editor,headless}`; `ui/` and
`state/` do not move it. **Skill** = a new/changed MCP parameter or skill reference
→ skill release (plugin now 0.18.0).

## 1. The 16 bullets → plan items

| # | PDF bullet (short) | Item |
|---|---|---|
| 1 | Šichtovnice: the last column can't be deleted (no trash icon with one column) | K22 bug |
| 2 | Vrstva › Čára: tapered ends (Illustrator width profiles); the scan can't do it either | K23 |
| 3 | Linky mezi dny: drop the line under Sunday | K24 |
| 4 | Moon phase into the waste-icon layout, no empty gap kept for it | K25 icon zone |
| 5 | Icons are the only part that can't be moved closer / further | K26 |
| 6 | Paste an image into „Galerie“ with Ctrl+V | K27 |
| 7 | Change the icon layout for one day only | K28 |
| 8 | Height / vertical position of the icon field (top / bottom), today centred | K25 icon zone |
| 9 | Small icons can't be moved closer to each other | K25 icon zone |
| 10 | Lock layers in step 3 | K29 |
| 11 | Drag along an axis (Shift) | K30 |
| 12 | Step 5: page with the mouse wheel / arrow keys | K31 |
| 13 | Add a photo by clicking the „FOTOGRAFIE“ box | K32 |
| 14 | Photo captions up to ~500 characters (today 80) | K33 |
| 15 | Hide bleed and crop marks in the preview | K34 |
| 16 | „Důležité kontakty“: Excel vzor + import like Odpady / Akce | K35 |

## 2. Items

### K22 — Šichtovnice: the last column can be removed (bug) · S · no fingerprint

*„Jakmile se přidá alespoň jeden sloupec šichtovnice, nelze následovně smazat…“*

- **Today:** step 3 › Kalendárium › Šichtovnice › Sloupce builds the trash button only
  for `list.length > 1` (`assets/calendar/ui/editor/props-kal.js:814`) — copied from the
  prototype (`docs/calendar/prototype/wboost-prototyp.html:5763`), where columns lived in
  the design. Nothing else needs a column: the server allows an empty `shiftOps`
  (`CalendarContentRules.php:213,341-375`), step 4's tool already removes the last one
  (`ui/tools/shifts.js:59-67`), zero columns render as a zero-width zone
  (`render/week-layout.js:196-198`). An e2e test pins the bug
  (`tests/e2e/calendar/kalendarium.e2e.cjs:1110-1111`).
- **Change:** drop the condition, keep the existing confirm, show „Zatím žádný sloupec.“
  like step 4; rewrite the e2e case (remove to zero → the zone collapses → add again).
  No server / MCP change.

### K23 — Tapered line („Profil čáry“) · M · fingerprint · skill · scan prompt

*„Přidat vrstvu -> Čára -> … ztenčení na koncích čáry, při skenování stránky to neumí.“*
Screenshot: Illustrator's width profiles (Rovnoměrně, lens, wedge, …) and a header line
running from thick to a point.

- **Today:** an own-layer line is a box with `stroke {color, width 0.1–20 pt, style
  solid|dash|dot, cap butt|round}` (`model/layers.js:32,51,62,132-140`), horizontal or
  vertical only, drawn as one SVG `<line>` (`render/layers.js:58-66`) on every surface
  incl. the print / CMYK PDF.
- **Change:** `stroke.profile`: `uniform` (today, byte-identical markup) · `both` (lens,
  thin at both ends) · `start` · `end` (wedge thinning towards the start / end; start =
  left / top). A taper is drawn as ONE filled `<path>` around the centre line (fill =
  the stroke colour). Filled paths keep exact palette CMYK and stay vector in the PDF
  (same pass as the waste-bin shapes, `render/icons.js:14,58`) — no filter / mask.
- **Touches:** `model/layers.js`, `render/layers.js`, panel `ui/editor/props-layer.js:264-276`
  (segmented „Profil“ with small pictograms), `CalendarLayerRules.php:51` (+ its own
  `case` in `group()` — the `default:` branch at `:229-230` validates as `cap`!),
  JS↔PHP contract test, `resources/calendar/model.mjs` `checkLayer` enum check,
  `SetCalendarLayoutTool` docblock + skill release, scan prompt
  `resources/ai-scan/definition/system.calendar.md:39,50` + `tools.json:475,530`
  (app deploy only, no scanner image), CMYK Gotenberg test (a tapered palette line read
  back), node suite `layers`, e2e `user-layers`.
- **Decision D2** (taper with dash / dot and round cap).

### K24 — No line under the last day · S · fingerprint

*„Linky mezi dny -> Možnost odebrat spodní linku pod nedělí…“*

- **Today:** every row incl. the last gets a line (`render/week-layout.js:381-395`);
  `styles.lines {on, width, style, color}` (`model/layouts.js:88`), panel
  `props-kal.js:709-728`. A frame always holds 7 days (`generate/pages.js:113`), so the
  last row is Sunday in both 14-day columns too.
- **Change:** `lines.last` (default `true` = today) → switch „Linka pod posledním dnem“
  in Linky. Name it in the MCP docblock (no tool-shape change → no skill release, the
  K5c precedent) and in the scan prompt: the scanner adapter already understands a
  ladder without the last rule (`scanner/src/adapters/calendar.mjs:367`) but the
  calendar could not draw it — now `6 rules → lines.last: false`.
- Not asked, cheap to add later: `lines.first` (a line above Monday).

### K25 — Icon zone: moon in the shared grid, tighter gaps, top / bottom anchoring · L · fingerprint · scan prompt

Bullets 4, 8 and 9 have one root: how the icon zone is sized
(`render/week-layout.js:208-213` + `gridCells` `:125-147`).

- **What the code does:** each day's icons (waste kinds collected that day, then the
  moon on a phase day — `generate/day.js:91-119`, order `icons.order`) fill the grid
  cells one by one, starting at the cell next to the shift columns
  (`week-layout.js:406-429`). The moon has no column of its own; a lone moon takes the
  first cell (in the test calendar +1.1 mm by its stored offset, which is why it looks
  set apart in the screenshot). The space comes from the grid: `iconGrid '4'` (the 7-day
  default and the test calendar) reserves **4 cells = 16.8 mm on every row**
  (`cellW = max(iconCellW, iconSize + 1.2)`, `:209`), whatever the day holds.
- **Rendered with the test calendar's layout, 3 bins + moon on one day:**
  - `'4'`, `[waste, moon]`: one row of 4 — bins in cells 1–3 from the shifts, the moon
    in the 4th cell on the text side.
  - `'2x2'`, `[moon, waste]`: moon top (next to the shifts), bin top, two bins below —
    **the shape of the designers' mock already exists today** (Vrstvy › Kalendárium ›
    Ikony › Rozložení 2×2 + order „Fáze měsíce“ first). Catch: on a day without the
    moon the bins move up into the moon's cell (cells fill in order, nothing is kept
    per kind).
  - What is wrong with 2×2: its two cell rows split the full row height (cells
    4.2 × 6.8 mm in a 14.7 mm row), every icon is centred in its half, so 3 mm bins sit
    6.7 mm apart vertically; the horizontal gap is the fixed `K.ICON_GAP` 1.2 mm
    (`model/defaults.js:56`). That is the bullet-9 screenshot (yellow + black on top,
    blue far below). Icons are always vertically centred in their cell (`valign =
    'middle'` hard-coded, `:414,425`); only the moon has `moon.valign`.
- **So bullet 4 is mostly discoverability + packing:** the layout exists, nobody finds
  it, and it looks loose.
- **Change (one coherent set, defaults reproduce today byte for byte):**
  1. `cal.iconGap` — the gap between icons (mm, both directions; default 1.2 = today),
     replacing the constant in the cell width.
  2. `cal.iconPack` (on / off, default off): the cell rows are sized from the icon
     (`iconSize × 1.15` + gap) instead of splitting the row height — the 2-row grids
     become a compact block.
  3. `cal.iconValign` top | middle | bottom (default middle): where that block — and in
     `'4'` the icons — sit in the day cell. The moon keeps `moon.valign` only as a
     fine-tune inside its cell (or follows — **D5**).
  4. `cal.iconFit` „Šířka zóny: pevná / podle nejplnějšího dne“ (default fixed): the
     zone keeps only the columns the fullest day of the page needs (row mode does this
     already, `:254-261`), so a page with at most 2 icons per day gets its text room back.
  5. Ikony panel: Rozložení (the four grids, existing diagram `props-kal.js:74-82`) +
     Mezera + Svislé zarovnání + Šířka + a cell-width field (today only the stage bars
     change `iconCellW`); and a hint in Fáze měsíce: „Fáze měsíce se řadí do mřížky ikon
     — rozložení a pořadí v Kalendárium › Ikony.“
  6. Optional (**Q2**): „Pevné místo pro fázi měsíce“ — keep the moon's cell empty on
     days without a phase so the bins never jump between days.
- **Touches:** `week-layout.js` (`gridCells`, zone width, row mode), `normalize.js`
  (clamps / enums), `model.mjs` `ENUMS` (`valign` reused), `flipRowStyles`
  (`layouts.js:215-221`, mirrored pages), `editor/parts.js` (`resizeIconCell` minimum),
  parts overlay (cells come from `row.iconCells`), warnings (icons not fitting), docs
  `calendars.md` § Editor algorithms + `docs/calendar/architecture.md` §E.6.8 (the
  "zone reserves all cols cells" contract changes), MCP docblock, scan prompt (read the
  gap / anchoring), node `week-layout` + `normalize` + `layouts`, e2e `kalendarium`
  (~815-982).

### K26 — Icons can be moved with Ikony selected · S–M · no fingerprint (stage only)

*„Ikonky jako jediné jsou nepohyblivé… i s vypnutou možností propojit prvky“*

- **Today (read in code, `ui/editor/stage.js:355-362`; not reproduced):** a part drag starts only when
  the pressed part equals the selected part. With Vrstvy › Kalendárium › **Ikony**
  selected, a press on a bin hit-tests as part `waste` (moon → `moon`,
  `week-layout.js:405`), so the whole Kalendárium moves instead. Bins / moon can be moved
  only by clicking a bin first (selects Odpady / Fáze měsíce) and then dragging — not
  discoverable. „Propojit prvky“ is unrelated: it resizes neighbouring element boxes
  (`editor/link.js`), never parts. And an icon offset is only a visual shift: the
  reserved zone and the text column do not change, so pulling icons towards the text
  frees no room (K25 point 4 does).
- **Change:** with Ikony selected, a press on any icon / cell drags `offsets.icon`
  (everything in the zone; `FOLLOWS_ICON` keeps waste / moon starting from it); the
  dashed cells get a grab cursor; the Ikony panel gets X / Y offset fields + „Vrátit na
  původní místo“. Odpady / Fáze měsíce keep their own offsets. e2e in `editor-parts`
  (no drag test for icon parts exists today).
- **Verify first in the browser:** the test calendar stores offsets for `moon`, `time`
  and `shift` but none for `waste` / `icon` — confirm that a bin dragged with Odpady
  selected writes `offsets.waste`. If not, this is a bug, not discoverability.

### K27 — Paste a picture with Ctrl+V · S–M · no fingerprint

*„Možnost nahrání obrázku do „Galerie“ skrze Schránku (Ctrl+V)“*

- **Today:** no paste handling anywhere. „Galerie“ = the project gallery
  `Project:ImageGallery` (in the calendar the modal behind „Z galerie“,
  `templates/calendar/workspace.html.twig:35-43`, and the standalone gallery page);
  uploads go through `assets/controllers/gallery_uploader_controller.js:85-105`
  (`addFiles`, image/* + 10 MB decimal) → `project_upload_file` (HEIC normalised).
- **Change:** a `paste` listener in `gallery_uploader` that hands
  `clipboardData.files` to `addFiles`, active only in the visible instance (open modal or
  the standalone page — the template editor owns Ctrl+V on its canvas), a hint in the
  dropzone („…nebo vložte Ctrl+V“). Pasted files get a timestamped name
  (`Vlozeny-obrazek-2026-12-10-1432.png`), not `image.png`.
- **Option (D1):** paste straight onto the shown page too (step 5 week photo / a focused
  photo tile → `uploadAsset` + `setPagePhoto`). Then `captionFromFileName` must skip the
  pasted name (`model/photo-caption.js:15-20` → fingerprint), else the caption becomes
  „image“.

### K28 — Icon layout for one day · L · fingerprint · skill · last

*„Možnost změnit rozvržení ikonek pro konkrétní dny…“* (screenshot: day 17, three bins,
the text „ababababa“ under them)

- **Today:** no per-day layout override exists (per-page ones do: `pageEffects`, layer
  page sets). Events normally sit in the event box after the icon zone; text under the
  icons means a stored `ev.box` / `offsets.ev` — and on a 3-bin day in a 2-row grid it
  collides. No warning detects an icon / event overlap (`render/warnings.js:73-83`).
- **Change:** a dated, designer-only content collection `dayLayouts`
  (`{date, iconGrid?, iconOffset?, evOffset?}`), modelled on `moonEdits` (dated,
  designer-only, own history line); applied in the row loop via the day context
  (`generate/day.js:33-63` → `week-layout.js:331`). UI: step 3 on a real week page
  (`?krok=3&strana=wNN`) — right-click / menu on a day row „Upravit jen tento den“ — and
  a step-4 entry; the overlap becomes a K12-style warning whose fix opens it.
- **Ask first (Q1):** is „ababababa“ the collision (today) or the wanted result for that
  day? Much of K25 (packing, anchoring, auto width) may remove the need — build K28
  after K25 ships and the designers retry.
- **D4:** year change — clear the overrides like `moonEdits` (recommended) or shift them.

### K29 — Lock layers in step 3 · M · fingerprint · skill

*„Možnost uzamykání vrstev v 3. bodě „Úpravy prvků“.“*

- **Today:** no lock. Vrstvy (`ui/editor/layers.js`) has an eye on own layers and on
  `cap logo month wk qr`; Pozadí shows a fixed lock icon. K20 P3 planned a lock for own
  layers only (`custom-layers-plan.md:454`). The template editor's `editorLocked` is the
  model: click-through and immovable on the canvas, still selectable and unlockable in
  the panel.
- **Change:** `boxes[key].locked` (mirrors `hidden`, design data, undoable) for built-in
  elements and own layers; a padlock on every Vrstvy row. Locked = not hit on the stage
  (click falls through), no handles, no drag / nudge / Delete key (the panel's typed
  X / Y / Š / V still work — D3), never a follower of „Propojit prvky“, still a snap target. Explicit actions
  (preset change, layout import, scan accept) ignore it.
- **Touches:** every validator drops unknown box fields today — `normalize.js:113-123`,
  `CalendarDesignRules::box` (`:376-379`), MCP boxes patch (`model.mjs:366-380`);
  `editor/geometry.js` hit test (fingerprint), `stage.js`, `keys.js`, `overlay.js`,
  `controls/position.js`; MCP docblock + skill; node `normalize` / `geometry`, e2e
  `editor-layers` / `user-layers`. **D3:** does a locked Kalendárium lock its parts too?

### K30 — Shift = drag along one axis · S · no fingerprint

*„Možnost tahat prvky po ose (případně při podržení klávesy shift).“*

- **Today:** Alt = no snapping; Shift is used only by arrow keys (×10). No multi-select,
  so Shift is free.
- **Change (in `ui/editor/stage.js` only):** while Shift is held, the move keeps the axis
  of the larger movement; the locked axis gets no snap targets (else it would jump to a
  guide); pressing / releasing Shift mid-drag re-applies from the last pointer position.
  Same for part drags and the event-box move. Hint „Shift = jen vodorovně / svisle ·
  Alt = bez přichytávání“. e2e helper `dragMm` learns `shift`, a case in
  `editor-move.e2e.cjs`. No data, server, MCP.

### K31 — Step 5: wheel and arrow keys page through · S · no fingerprint

*„V 5. bodě „Náhled“ zavést projíždění stránek … kolečka myši či šipkami.“*

- **Today:** one page at a time, prev / next buttons + thumbnails (`ui/step5.js:66-71,
  231-237`); the address follows `previewPage` automatically (`?strana=`).
- **Change:** ← / → / PageUp / PageDown / Home / End and the wheel over the stage
  (desktop only — at ≤ 960 px the page scrolls with the document). Ignore input while a
  popover or the photo editor is open (paging closes them and would drop a draft); one
  page per wheel gesture (accumulate + ~250 ms cooldown — trackpads fire many events).
  Designer and client. Optionally the same in step 4. e2e `preview` + `address`.

### K32 — Click on the empty „FOTOGRAFIE“ box adds a photo · S–M · no fingerprint

*„Možnost přidat fotku na stránku skrze kliknutí na pole FOTOGRAFIE.“*

- **Today:** step 5 already lays a drag surface over the empty photo frame, but its
  `pointerdown` returns when there is no photo (`ui/step5-overlay.js:255-259`); upload
  is a header button. Step 4's page is a static drawing; special pages (intro,
  contacts, cover) have no overlay in step 5.
- **Change:** steps 4 and 5 (not step 3 — there a click selects the style element):
  a click on the empty box opens the file picker (designer: a two-item choice „Nahrát
  z počítače / Z galerie“); also on special-page photo boxes; drop a file onto it too.
  Follows the same role rule as the button beside it (`photo.source === 'client'` —
  step 4 hides the upload, step 5 does not; align them, **D6**). Button semantics for
  accessibility.

### K33 — Captions up to 500 characters · M · fingerprint · skill

*„Navýšit počet znaků v popisku fotek, některé kalendáře mají i 500 znaků…“*

- **Today:** 80 in nine places: step 5 popover (`step5-overlay.js:64`, one-line input),
  `tools/photos.js:43`, step 4 panel (`pagepanel.js:6`), `model/photo-caption.js:24`,
  server `CalendarContentRules.php:232-233` (422 above), backfill command, MCP docblock
  (`UpdateCalendarContentTool.php:133`), skill reference. The caption wraps to its box
  width (`render/week.js:132-155`) but nothing shrinks, grows or warns — 500 chars ≈ 10
  lines in the default 93 × 5.5 mm box and would spill over the photo and Kalendárium,
  in the PDF too. Typed line breaks print as spaces (`measure.js:74-94`).
- **Change:** one shared constant 500 (JS + PHP); textareas in step 5 / step 4 /
  Fotky a popisky (Ctrl+Enter confirms); honour `\n`; an overflow rule (**D7**) + a
  warning „Popisek se do rámečku nevejde“ (K12 style, fix: shorten / smaller font /
  bigger box). Scan prompt: multi-line caption plates.

### K34 — Preview without bleed and crop marks · S · no fingerprint

*„Možnost skrytí spadávky a ořezových linek při náhledu“*

- **Today:** step 5 shows the designer the print view from `design.print` (bleed +
  marks, set in step 1 — and it defines the „Pro tisk“ PDF); the client always sees
  the trimmed page; no toggle.
- **Change:** a view-only switch in the step-5 header „Spadávka a ořezové značky“
  (remembered in `localStorage`, never written to `design.print`, the PDF unchanged).
  Designer only. Optionally the same for step 3's bleed ring.

### K35 — „Důležité kontakty“ from Excel · M · no fingerprint

*„…stejnou Excel tabulku „vzor“ a automatické vyplnění jako Akce/Popelnice…“*

- **Today:** contacts = `pageGroups` items on `sp:contacts` (`{heading ≤80, lines
  [{label ≤40, value ≤200}] ≤30, highlight}`, max 60 groups shared with `sp:waste`),
  typed one by one in `pagecontent.js` `groupsEditor` (`:391-579`). The K10b import is
  kind-agnostic at the parse step (`CalendarTableReader`) but `waste|events` are
  hard-coded in the template / route / review (`CalendarImportController.php:23`,
  `CalendarImportTemplate.php:25-44`, `ui/tools/import.js:309-312`).
- **Change:** kind `contacts`: „Stáhnout vzor“ (columns Skupina · Popisek · Hodnota ·
  Zvýraznit, current group names offered, the value column formatted as TEXT so phone
  numbers keep spaces / leading zeros — the reader formats numeric cells by number
  format, `CalendarTableReader.php:247-258`), „Nahrát z Excelu“ in the contacts editor
  (step 4 panel + step 5 popover; mount the review outside the rebuilt sections),
  `state/import.js` detect / read / plan → preview „N skupin, M řádků“, replace or add
  (**D8**), caps enforced. Both roles (clients may write contacts). PHPUnit for the
  template, import fixtures, node `import`, e2e `content-pages` + `client-tools`.

## 3. Decisions — recommended, with the reasoning

Decided here = can be settled from the code, the existing calendar rules and the
designers' own words. **Open** = needs an answer from the designers (section 4);
nothing that depends on it is built before the answer.

### D1 — Ctrl+V target → **into the gallery (decided); onto the page stays open (Q4)**

- The bullet names the target itself: „do Galerie“. The gallery uploader
  (`gallery_uploader_controller.js`) is one controller behind every gallery modal and
  the gallery page, so one change helps the calendar („Z galerie“), the templates
  editor and the manual alike, and the server path (10 MB, HEIC) is reused unchanged.
- Pasting straight onto a page is a different feature with real traps: Ctrl+V in step 5
  also lands in caption fields (text paste must win), a week page has one photo but
  special pages have several slots (which one?), and a pasted `image.png` would start
  the caption „image“ (`photo-caption.js`). Built only if the designers ask for it.
- Pasted pictures are named `Vlozeny-obrazek-<date-time>.png` (a gallery tile shows the
  name, K-tile metadata) — never `image.png`. Low-resolution pastes (screenshots) are
  caught by the existing dpi warnings when used on a page; no extra check.

### D2 — tapered line → **full-length profiles, solid lines only; a round cap rounds a thick end (decided)**

- Profiles: Rovnoměrně · Zúžení na obou koncích · Zúžení k začátku · Zúžení ke konci —
  full length, no extra „taper %“. That is how Illustrator's presets work (the
  screenshot is Illustrator's width-profile menu) and how the header line in their
  screenshot looks (one long wedge). A length parameter can be added later without
  touching stored data.
- Solid only: a taper is one filled vector path; dashes would each need their own
  shape — real work for a case nobody asked for. The panel hides „Profil“ for dashed /
  dotted lines (and the style switch to dash resets nothing: the profile is kept and
  simply not drawn, so switching back restores it).
- Cap: a tapered end is a point, so the cap only matters on a thick end (the wedge's
  wide end) — „Zaoblené“ rounds it, as Illustrator does.
- The scan prompt learns the profiles in the same change (the bullet says „při
  skenování stránky to neumí“).

### D3 — lock → **every layer, built-in or own; Figma behaviour (decided)**

- Scope: built-in elements (Fotka, Hlavička, Kalendárium, Měsíc, Logo…) and own layers.
  The bullet says „uzamykání vrstev“ without a limit, and the main use is exactly a
  built-in one: own layers sit over the photo / header, and the click keeps picking the
  big element underneath (or above). K20 P3 planned own layers only — that falls short
  of the request.
- Behaviour (Figma, which matches the templates editor's `editorLocked` in
  `canvas_custom_properties.js:80-110`): on the stage a locked layer is click-through
  (a click goes to what lies under it), shows no handles, cannot be dragged, nudged or
  deleted with the Delete key; in Vrstvy it can still be selected, and then its
  properties panel works normally (typed X / Y / size included — a typed value is
  deliberate, the lock is against accidental mouse moves). Unlock = the padlock in the
  row.
- A locked Kalendárium locks its parts on the stage too (they are reached only through
  the block); parts stay editable from Vrstvy › Kalendárium. One simple rule: „the
  stage ignores it, the panel still works“.
- Stored in the design (`boxes[key].locked`, like `hidden`): survives a reload, travels
  with layout files, one undo step; the client never sees step 3.
- „Propojit prvky“ never moves a locked layer; it stays a snap target. Explicit bulk
  actions (preset change, layout import, scan accept) are not blocked by it.

### D4 — per-day icon layout on a year change → **cleared, with the toast (decided, applies only if K28 is built)**

- An override exists to fix one day's clash with that day's content (its bins, its
  event text). After a year change every date moves to another weekday, the waste
  rhythm (ISO week parity) and the events land elsewhere — a shifted override would
  sit on a day that no longer has the problem, and a cleared one costs a re-check.
- Same as `moonEdits`, which are cleared for the same reason
  (`calendars.md:1242`); the year-change toast already lists what was dropped.
- K28 itself stays open (Q1) — K25 may make it unnecessary.

### D5 — moon vs. the new icon anchoring → **the moon moves with the icon block; `moon.valign` stays as a fine-tune inside its cell (decided)**

- The designers' mock shows the moon aligned with the bins in one block. If the moon
  kept its own vertical rule, anchoring the block at the top would leave the moon
  behind in the middle.
- Keeping `moon.valign` inside the moon's own cell means every stored calendar renders
  exactly as today (new keys default to today's output) — no migration, no surprise.

### D6 — who may upload a photo marked „Doplní klient“ → **both, everywhere (decided)**

- „Kdo doplní fotky“ (`photo.source`) defaults to „Doplní klient“
  (`model/layouts.js:57`), so most calendars have it. Today it hides the designer's
  upload only in the step-4 page panel (`pagepanel.js:87,226`) while „Fotky a popisky“
  (multi-upload) and step 5 let the designer upload anyway — an inconsistency, not a
  rule. Designers do fill photos for clients (prod calendar of K18).
- So the setting keeps its real meaning — the empty-box text „FOTKU DOPLNÍ KLIENT“ and
  the client's to-do — and blocks nobody. The client link stays as it is (the client
  can always upload on step 5).
- The new click-to-add on the empty box (K32) follows the same rule.

### D7 — long captions → **the designer's box is the limit; text shrinks, then warns; the plate can hug the text (decided)**

- Today nothing stops a long caption: it wraps and runs over the photo and the
  Kalendárium, in the PDF too (`render/week.js:132-155`).
- Rule, the same as special pages (`calendars.md:293-305` — „auto-fit, then a warning,
  never a silent cut“): the text fills the caption box the designer drew in step 3;
  if it does not fit, the font steps down (to 62 % at most); what still does not fit
  ends with „…“ and the page gets the warning „Popisek se do rámečku nevejde“ (K12
  style, fixes: zkrátit text / zvětšit rámeček v kroku 3 / menší písmo). Never spills
  onto the Kalendárium.
- New switch „Podklad podle textu“ on the caption (default off = today): the plate
  shrinks to the text at its alignment edge, so a 30-character caption gets a small
  plate and a 500-character one the whole box — the look of the client's printed
  calendars (`docs/calendar/reference/chotebuz-7d-week-06.png`). Without it the
  designer would have to choose between empty plates and cut text.
- Not chosen: growing the box automatically beyond what the designer drew (it would
  cover the photo or the Kalendárium on some weeks unpredictably).
- Typed line breaks are kept (today they print as spaces).

### D8 — contacts import → **the mechanism decided; the table shape OPEN (Q3)**

- Decided: the same flow as Odpady / Akce — „Stáhnout vzor“, „Nahrát z Excelu“,
  a preview before anything is written, both roles (clients may edit contacts), phone
  numbers read as text (spaces and leading zeros kept); the preview offers „Nahradit
  kontakty“ (default, the usual case is the first fill) or „Přidat k současným“.
- Open: the columns. The page today holds groups of „popisek — hodnota“ lines
  (`pageGroups`, ≤ 30 lines, ≤ 60 groups) and cannot show a table with more columns.
  Whether their source table is one row per line (Skupina · Popisek · Hodnota) or one
  row per institution (Název · Telefon · E-mail · Adresa…, which we would turn into
  several lines) decides the vzor — only a real sample answers that.

### Still open (need the designers)

- **K28 / Q1** — whether a per-day icon layout is needed at all after K25.
- **K25 option 6 / Q2** — a fixed cell for the moon.
- **D1 page paste / Q4**, **D8 columns / Q3**.

## 4. Questions for the designers

- **Q1** (K28): is „ababababa“ under the bins the problem or the wanted result? Which
  calendar / day?
- **Q2** (K25): „2×2“ with „Fáze měsíce“ first already gives their mock (they tried
  2×2, their calendar is back on „4“). Is that plus tight packing and top / bottom
  anchoring enough, or must the moon keep a fixed cell so the bins never move on
  moon-less days?
- **Q3** (K35): a sample of their contacts table (what columns do they keep —
  phone, e-mail, address in one row?).
- **Q4** (K27): Ctrl+V into the gallery, or straight onto the page / photo?

## 5. Order of work

1. **K22** bug (alone, today).
2. UI-only, no fingerprint, parallel: **K30** Shift drag, **K31** step-5 paging,
   **K34** bleed toggle, **K32** click-to-add, **K27** paste (gallery), **K26** icon drag.
3. Fingerprint batch (one fingerprint update per commit, as before): **K24** last line,
   **K25** icon zone, **K33** captions, **K23** tapered line, **K29** lock. K23 + K29 +
   K33 need skill releases — bundle into one or two versions.
4. **K35** contacts import (after Q3).
5. **K28** per-day icon layout — after K25 is live and Q1 is answered.

Each item: e2e at 1440 / 390 in both themes where it has UI, the PDF / CMYK read back
where it changes print, `docs/architecture/calendars.md` updated in the same commit.

## 6. Side findings (not in scope, noted)

- Step 5 and the special-page photo field refuse HEIC in the browser
  (`step5-overlay.js:67,182`, `pagecontent.js:45`) although the server converts it.
- `docs/architecture/calendars.md` § Known gaps still says "Gallery as a photo source —
  uploads are from disk only" (outdated since K14 P2).
- The skill reference table (`plugin/wboost/skills/wboost/references/calendars.md`)
  and the recorded scanner contract (`scanner/test/contract/scanner-api.v1.json`) lack
  `numBg` (K5).
- `FEEDBACK.md` still lists K20 P3 (effects, gradient, crop, dpi, **lock**) as open —
  K29 covers the lock.
