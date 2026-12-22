# Templates — user fill pages + client-side text echo

**User-fill flow — Live Component (Stage 5)**

`Template:VariantFiller` (`src/Twig/Components/Template/VariantFiller.php`, the
only subclass of `AbstractVariantFiller` — see the merge-history section)
replaces the old client-side Fabric runtime on the user-fill page. The preview
image is rendered by the same Gotenberg path the API uses; the server resolves
overrides via `ResolveTextOverrides`; download is a regular controller action.

**ONE fill UX on both fill pages (2026-09-03).** The group fill page
(`template_group_fill.html.twig`) used to be a different product: a bare
side panel of single-line `<input>`s (no WYSIWYG, no checklist, no font
select — the "no rich text on synchronized templates" report), while the
single page had the click-into-preview overlay. Both pages now render the
SAME editing surface from shared partials — `_fill_overlay_toggles.html.twig`
(the two switches + the "Všechna pole" + "Náhled" buttons), `_fill_overlay_boxes.html.twig`
(the boxes of ONE surface), `_fill_text_popover.html.twig` (one input's
popover: textarea / WYSIWYG / checklist / font select) — built server-side by ONE builder, `Services/SocialNetwork/FillTextPlaceholders`
(`placeholders()` / `layoutData()` / `fontOptions()` /
`richTextToolbar()`; `AbstractVariantFiller` delegates, `GroupFillPlaceholders`
unifies over the member dimensions first-wins by inputId). The fill pages'
"Vrstvy" layers panel was REMOVED on 2026-10-21 (user request: noise on the
export pages); every placeholder stays reachable from its box and from

**A THIRD fill surface exists (2026-10-30): the multi-page document fill page**
(`template_document_fill.html.twig`, copied from the group page — see
`templates-documents.md` "Fill page"). It mounts the same `group-fill` +
`variant-fill-overlay` pair and the same partials, one surface per document
PAGE, everything in FILL-KEY space (a page's inputIds re-keyed so colliding
pages stay independent). `group_fill_controller` gained a `lazy` mode
(render on scroll-into-view) and per-variant `keys` (re-render only the pages
carrying the edited key) — both inert on the group page. A change to the
shared partials, the overlay or `group_fill_controller` is now a THREE-way
contract: check the document page too.

"Všechna pole", and hiding lives on the box eye / popover. The admin editor's
Vrstvy panel and the API `layerIndex` are unaffected. Contracts:

- **Surfaces.** `variant_fill_overlay_controller` draws over N `surface`
  targets, each carrying `data-canvas-width` + `data-layout`
  (= `layoutData()` of THAT dimension) and containing its preview + its
  `.fill-overlay` boxes; the single page has one (the zoomable `.fill-stage`,
  target `"stage surface"`), the group page one per dimension (`.fill-surface`
  wrapping the preview frame). Boxes scale per surface, container reflow runs
  per surface with its own measurement boxes, the worst overflow of any
  dimension gates the export button(s).
- **Popovers are per INPUT, not per box**: the pencil on any dimension opens
  the one popover of that input, anchored to the clicked box (`_anchorBox`;
  a pencil of the same input on another dimension RE-ANCHORS instead of
  toggling closed). The group page therefore has the single page's mirror
  structure: one hidden `textValues[…]` / `fontValues[…]` /
  `hiddenValues[…]` field per input carrying `data-text-mirror` /
  `data-font-mirror` / `data-hide-mirror` (+ `data-input-id` for the echo)
  and `data-action="input|change->group-fill#changed"` — the popovers, the
  WYSIWYG and the checklist editor write those (they look the mirror up by
  `[data-text-mirror]` globally), and every dimension re-renders. Image
  slots: the group's `images[<id>][hide]` checkbox carries `data-image-hide`,
  its Bootstrap picker modal `data-image-modal="<id>"` — `openImageModal`
  falls back to `bootstrap.Modal` when no `.fill-modal` target matches.
- **"Všechna pole" panel** (`togglePanel` → `fill-panel-open` on the form):
  the `.fill-popovers` container (target `panel`) docks into a centred modal
  listing every text popover + one `.fill-popover--image` card per slot
  (thumb + picker button + eye) — the SAME editor instances, no second copy of any field, floating
  chrome (`.fill-popover__chrome`: grip / Uložit / ×) hidden, the panel-only
  `.fill-popover__eye` shown. z-order 1041: above the page, below the
  pickers (`.fill-modal` 1300, Bootstrap 1055). The single page's card thumb
  follows `variant-image-fill:picked` ({inputId, url}, also fired on a
  version restore).
- **Group image placement opens FROM THE PICTURE (2026-10-11)**, not from
  the panel: each dimension's `.fill-surface` carries one hidden
  `.group-fill-placement-toolbar` (target `placementToolbar`) per adjustable
  slot whose frame exists in THAT dimension (`GroupFillPlaceholders::imageFrames()`
  skips a slot the layers-panel eye hid in that dimension — no box, toolbar
  or client-drawn picture there, while sizes that show it keep the slot;
  2026-11-24 fix) — zoom / rotation ranges (only
  what the slot allows), "Vycentrovat", ×. Selecting the picture's stand-in
  (`.group-fill-ghost`, pointerdown or focus) opens that one toolbar,
  anchored under the frame (flips above) by `_positionToolbars`, which every `renderGhosts` re-runs; a press
  outside ghost + toolbar, Escape or × closes it, and it hides while the
  picture is dragged. Since 2026-11-08 the toolbar body is the shared
  `_fill_image_adjust.html.twig` (zoom slider, W/H/X/Y in the dimension's
  unit, rotation, Vyplnit — see
  templates-image-placeholders.md "Image adjust"), and it is positioned
  against the WINDOW (below the visible frame, else above), free to hang
  outside the card. Stand-ins exist only for PICKED pictures, so the
  designed picture never gets one (`ResolveImageOverrides` 400s a transform
  without `imageId`). The `imagePlacements[<variantId>][<inputId>][…]`
  hidden fields sit with the text mirrors at the top of the form, one per
  variant × adjustable slot × allowed field. History: rows on the cards
  (c175859) → beside the picture in the old side panel (5de549a) → buried
  behind "Všechna pole" by the 2026-09-03 unification (users stopped finding
  them) → an always-visible strip under each preview (260f9cd, rejected:
  a pick button there made no sense) → this toolbar.
- **Panel field order is admin-arranged (2026-10-11).** Both panels render
  text popovers and image cards as ONE sequence (`panel_fields` /
  `panelFields` → `arrange_fill_fields` Twig filter → `FillFieldOrder`) in the
  order stored on `Template::$fillFieldOrder` (JSONB list of inputIds; the
  group reads its 1:1 template via `GetTemplateGroupMembers::template()`).
  Unlisted ids (fields added later) follow in natural order, stale ids are
  ignored — nothing is ever dropped. ROLE_ADMIN viewers get
  `fill_field_order_controller.js` on the `.fill-popovers` container (SortableJS,
  `forceFallback` + `fallbackOnBody` — the panel is `transform`ed) and a
  `[data-fill-field-order-handle]` per card (panel mode only); a drop POSTs
  `{order}` to `template_fill_field_order` (`ArrangeTemplateFillFields`).
  Nothing may look popovers up by DOM position — only by `data-inputid`.
- **Text semantics are unified to the single page's**: the group fields
  start pre-filled with the sample text and an EMPTY field blanks the text
  in every dimension (`GroupFillRenderer` no longer drops empty strings,
  `ExportFillValues::fromGroupWebForm` keeps them, the seeder re-loads
  them). Untouched sample-less inputs export blank — the single page's
  behaviour since day one; the group's old "empty = designed text" is gone.

**One pencil per container — the container sheet (2026-11-09)**

Container-rows plan P1 (decided by Jan the same day): a TOP-LEVEL container
holding ≥ 2 editable fields (unlocked text, fillable image slot, recolourable
shape — anywhere in its tree) gets ONE box + ONE pencil on all three fill
pages instead of a pencil per member. Contracts:

- **Who gets a sheet** — `Services/SocialNetwork/FillContainerSheets`
  (`forVariants(variants, hiddenValues)`, first-wins by container id like the
  popovers; per page on the document page, in fill-key space). The pencil
  LEVEL is ONE constant, `FillContainerSheets::PENCIL_LEVEL` (`LEVEL_TOP`
  today; `LEVEL_ROW` = one pencil per container that directly holds editable
  fields, e.g. per result row). The JS and Twig only follow the rows it
  builds (`id`, `memberIds` for the outline, ordered `fieldIds` + `entries`
  = fields and nested-container `section`s with their depth / label / eye),
  so switching the level touches nothing else. Single-field containers and
  non-container inputs keep their per-field pencil.
- **Boxes** (`_fill_overlay_boxes.html.twig`, param `container_sheets` = THIS
  surface's sheets): a `fill-box--container` box (`data-sheet-box`,
  `data-sheet-members`) after the member boxes, with the pencil
  (`openSheet`) and — when hidable — the container's eye. It has no designed
  frame: `reposition` places it at the union of its members' LIVE frames on
  that surface (`_sheetFrame`: reflowed text frames, tracked picture frames,
  shape boxes), so it follows the reflow and collapses with a hidden
  container; it goes red when a member overflows. Member boxes render
  WITHOUT tools (`fill-box--sheet-member`, `data-sheet-member`), and — only
  while "Zobrazit oblasti" is on and "Náhled" is off — are clickable: the
  click opens the sheet scrolled to that field and focuses it
  (`_fill_sheet_member_attrs.html.twig`). The container box itself never
  takes pointer events (a picture under it stays draggable) — and neither
  does an IMAGE-slot member box (`.fill-box--image.fill-box--sheet-member`,
  2026-11-09 with plan P2a, when slots became container members: the box
  lies over the picture, which owns the pointer for drag / the adjust panel
  / the group ghost; the sheet is reached through the container pencil).
- **Image slots in a container move with the flow** (plan P2a): the overlay
  lays them out with the texts (`decorations[*].slot`) and hands every
  surface's `{dy, collapsed}` to the picture owner (`slotsLaidOut` on
  `variant-image-fill` / `group-fill`); the box follows the live frame,
  collapses to a zero-height line when hidden. Contract in
  templates-containers.md "Image slots as members".
- **The sheet is the `panel` element in a THIRD presentation**
  (`fill-sheet-open` on the form, after floating popovers and the docked
  "Všechna pole"): `_fill_container_sheets.html.twig` renders, inside
  `.fill-popovers`, one hidden head per sheet (title, field count, the
  container's eye, Uložit, ×; `data-sheet-entries` JSON) + one heading per
  section (nested container; label = its name / its "Všechna pole" toggle
  label when hidable, plus its eye). `openSheet` marks the head, the
  sections and the field CARDS (`data-inputid`, the existing text / shape
  popovers and image cards) `.is-in-sheet` and orders them with inline
  `order` — NOTHING moves in the DOM (moving a `data-controller` element
  reconnects its Stimulus controller and would reseed a WYSIWYG from its
  server value). Same editor instances, same mirrors: history, the settle
  hash, drafts and POSTs see nothing new. Members' own eyes are the cards'
  `.fill-popover__eye` (shown in sheet mode); picture placement stays on the
  picture (single-page Fabric selection + adjust panel, group/document
  ghost toolbar).
- **Placement / closing**: fixed, beside the container box (right, else
  left, top-aligned), else below/above, always clamped on-screen;
  re-anchored with the popovers (`_reanchorOpenPopover`). Phones (≤ 700 px):
  docked to the bottom edge. z 1045 — above the page, below the gallery
  pickers, so a pick from an image card opens over it. Closes on ×, Uložit,
  Ctrl/⌘+Enter, Escape and a click outside (the image pickers, Bootstrap
  modals and the colour picker pop-up count as inside). Opening a popover,
  the panel or "Náhled" closes it; a pencil on another dimension's box
  re-anchors it.
- **"Všechna pole"** keeps no container grouping (the admin field order
  still applies there) — except a repeatable row's fields, which stay
  together row by row (P4). The sheet ignores the arranged order — it lists the
  container's fields in DESIGNED flow order (top to bottom), sections
  included.

**Repeatable rows on the fill pages (2026-11-09, container-rows plan P4)**

All three pages: the container sheet's "Řádek n" blocks (`fill_row_sheet.js`,
2026-11-10: head + cards framed as one block by classes — the cards stay flat
— collapsible, only each row's first slot starts expanded, drag the grip or its ↑ / ↓ keys to reorder, red Odstranit),
"+ Přidat řádek" (max + a probe-layout height gate, the reason shown under
it), a "+ Řádek" chip under the last active row on the preview, only the
active rows' boxes / cards / toggles shown, ONE undo step per action
(`FillHistory#transact`), row-grouped "Všechna pole". Full contract in
templates-containers.md "Repeatable rows — the fill UI". Code:
`fill_rows.js` (pure permutations), the overlay's "Repeatable rows" block
(`_connectRows`, `_syncRows`, `_rowFits`, `_rowAction`), payload
`FillRepeatableRows` → `data-fill-rows`. M3 note honoured: nothing lives in
`fill_element_move.js`; rows are nested (never movable) and a count change
re-lays out a moved root through `_scheduleRecompute`.

**Move tool — user-moved elements on the single fill page (2026-11-09, axis-move plan M3)**

The designer's "Uživatel může posunout" allowance (templates-data-model.md
`userMove`; server pipeline M2) gets its UI — single page (M3), group and
document pages (M4, below). Contracts:

- **Data from the server, never recomputed.** `AbstractVariantFiller::movableElements()`
  → `Services/SocialNetwork/FillMovableElements` (rows of
  `ResolveElementOffsets::movableElementsOf`, the single eligibility source):
  per element `frame` (the server's designed frame on the EXPANDED canvas),
  `allowance`, `bounds` (the lenient resolver's clamp range), `members`
  (container deep inputIds), `echo` (repaintable by the text echo), `hints`
  (Czech limit captions in the unit). Shipped as the stage's `data-movable`
  + `data-unit` — only when non-empty, every other design renders nothing new.
- **Off the canvas (2026-12-22).** An element may be moved completely off;
  `_separateIcons` then keeps the icon cluster of a MOVABLE box inside the
  preview at the nearest edge, so it can be dragged back.
- **Markup** (all behaviour-free, wired by delegation):
  `_fill_move_tool.html.twig` — the ✥ dot (↕ / ↔ glyph `i-move-v` / `i-move-h`
  for one axis) after the pencil in the element's box (unlocked text,
  recolourable shape, one-pencil container box); everything else (locked
  text, decorative image, plain shape, container without a sheet) gets a
  move-only `fill-box--move` box (`data-move-box`, the server frame; a
  container's grows with its reflowed members, `data-move-members`).
  `_fill_move_position.html.twig` — the "Poloha" row (per allowed axis:
  − / value in the unit / +, the limit hint, "Vrátit"), rendered in the text
  / shape popover, the container sheet head, the container hide card, a
  `_fill_move_card.html.twig` "Všechna pole" card for elements without a
  popover, and the move-mode chip (`_fill_move_chips.html.twig`, fixed,
  outside the zoomed stage, bottom-docked ≤ 700 px). No `name`s anywhere —
  the two `offsetValues[<id>][x|y]` mirrors stay the only form fields.
- **Gestures — `assets/controllers/fill_element_move.js`** (`FillElementMove`,
  owned by `variant-fill-overlay` through a small `host` hook object, so the
  overlay stays the geometry owner and M4 / P4 can sit beside it):
  press-and-drag the tool (≤ 3 px = a click) moves along the ALLOWED axes,
  clamped to `bounds`, magnetic to 0 within 6 screen px; a hatched range
  band (asymmetric per direction) + the dashed home outline + a readout pill
  show while dragging, the band flashes rose at a limit. Click / Enter on
  the tool = MOVE MODE: the box takes the pointer (`.is-moving`), arrows
  nudge 1 canvas px (Shift 10) on allowed axes, the chip shows "Poloha"; Esc
  / Hotovo / a press elsewhere / "Náhled" leaves it. The ± steppers step one
  unit (1 px / 1 mm / 0.1 cm), long-press repeats. Enter in a "Poloha" field
  is swallowed (it would submit = download).
- **Mirrors written once.** A drag keeps its position in `draft` (read by
  `offsets()` = mirrors + draft) and writes the mirrors on RELEASE; typed
  values, nudges and steppers write per action, and the mirrors'
  `data-model` debounces 400 ms so a nudge burst is one render. History: a
  drag is one step (no step while a pointer is down), a nudge burst one
  step (the 900 ms coalescing); restore re-syncs the "Poloha" fields
  (`_syncFieldUi` → `sync({force})`). The settle hash is untouched (`O:`
  lines from the same mirrors, M2).
- **Geometry follows the move live.** `_layoutSurface` bakes
  `WBoostElementMove.deltas(containers, offsets)` into the text and
  decoration POJOs BEFORE phase A (the render's bake order), so a moved
  root's members reflow, collision-push the roots below and hit the
  page-bottom overflow gate exactly like the render; static frames (shapes,
  decorative images) add their delta in `_frameOf`; image SLOTS in a moved
  root get `{dx, dy}` (`slotsLaidOut`) and `variant-image-fill` translates
  the picture + its clip both ways. A drag frame lays out synchronously.
- **Live feedback.** `echo` rows (an echo-capable text, or a container whose
  every member is one) repaint through the text echo: the overlay emits
  `fill-move:draft` ({offsets|null, id, echo}); `fill_text_echo.js`'s
  `update(values, offsets)` puts every box at designed + delta and
  re-prepares phase A over the pristine design when the offsets change (no
  offsets = the exact old path — the golden harness calls `update(values)`).
  Everything else gets a see-through GHOST (a crop of the current preview
  pixels lifted at the pre-drag place, 70 %) that stays at the drop until
  the settle whose hash matches lands (`_settleRendered` → `clearGhosts()`;
  20 s safety net; dropped at once when the drop changed nothing).
- **Interplay.** Box bodies stay pointer-inert outside move mode (a picture
  under a title stays draggable, click-to-edit unchanged); the move tool
  and an `.is-moving` box count as content for the touch-pan rule; while an
  element is selected the viewport leaves the arrows to it. A hidden element
  (eye / container hide) loses its tool and its "Poloha" rows disable.
- Known v1 gaps: the echo z-guard (`EchoCapableTextInputs`) is computed on
  DESIGNED positions — an echoed text dragged under other content is drawn
  above it until the settle; the move-only container box grows with its
  reflowed members but never shrinks below the moved server frame.
- **Group and document pages (M4, 2026-11-09).** A move belongs to ONE size
  / page (Jan: per-size offsets, the admin max scaled per format — the
  group sync projects it, M1). Contracts:
  - Each `.fill-surface` carries ITS rows (`TemplateGroupFillController` /
    `DocumentFillPage` → `FillMovableElements::forVariant()` of that member
    / of the page's re-keyed clone, echo ids from
    `GroupFillPlaceholders::echoCapableIds()`) as `data-movable` + `data-unit`
    (a group may mix px and mm members); the boxes partial gets `movable` +
    `move_variant`.
  - The mover runs SCOPED (`scoped` = the mirrors carry `data-variant-id`):
    every element is (scope = the surface's variantId, id). Mirrors,
    `offsets(scope)`, the draft, the selection, ghosts and every piece of
    chrome (`data-move-variant` on the tool, chip, "Poloha" row, steppers,
    inputs, reset) are per scope; the unit is the scope's. Unscoped (the
    single page) is the M3 behaviour unchanged.
  - "Poloha" lives in the per-surface move-mode CHIP only (one chip set per
    size / page, `_fill_move_chips` with `move_variant` + `scope_label` —
    "Jen v rozměru …" / "Jen na straně n"); the shared popovers, the
    container sheet and "Všechna pole" have no per-size row. On phones the
    chip docks to the bottom with the 44 px steppers.
  - The overlay bakes each surface's own offsets (`_offsets(surface)`) into
    that surface's POJOs, boxes and move-only container boxes.
  - Mirrors fire `input->group-fill#offsetChanged`: only THAT dimension /
    page re-renders. Moving an element the dimension's echo paints (an echo
    text / clean container) keeps the echo base and repaints it at the new
    place; any other move invalidates that dimension's base only.
  - Live feedback: an echo row repaints live only when that dimension's echo
    is READY (`group-fill#echoReady`: painter built + base fetched — the
    base is lazy on these pages); otherwise the drag lifts a ghost. The
    decision is taken once per drag (`host.echoLive`) and travels as
    `fill-move:draft` `{offsets, id, echo, variantId}`; group-fill keeps
    the draft per variant and passes `painter.update(values, offsets)`.
  - A settle that reflects the current edit state (the echo-rest rule)
    dispatches `group-fill:settled` `{variantId}` after the image decodes;
    the overlay drops that scope's ghosts (`clearGhosts(scope)`).
  - Image slots in a container moved sideways: `group-fill#_frame()` adds
    the flow's `dx` (placement ghost + toolbar follow).
  - Undo: the mirrors are named form fields — a drag = one step, a nudge
    burst = one step; restore re-renders via the same `offsetChanged`.
  - Tests: `ElementMoveToolGroupFillTest` (per-surface rows + tools +
    chips, fill keys on documents, per-size re-render action, nothing
    without movable elements).
    Browser-verified 2026-11-09 (puppeteer, local dev, 1440 / 390): a drag
    on the 4:5 size of a 2-size group moves only it (9:16 mirrors stay 0,
    only the 4:5 preview POSTs), ghost lifted + cleared on settle, band +
    readout, move mode + arrows (locked axis swallowed), undo / redo of a
    nudge burst, per-size PNG download ≡ preview (MSE 0.00007 / 0.00013),
    the chip docked at the bottom on a phone, a document page moved in
    fill keys re-rendering that page only (+ its echo base).
- Tests: `ElementMoveToolFillTest` (rows, one tool per element, glyphs,
  chips / "Poloha" rows, debounce, nothing without movable elements, unit
  captions). Browser-verified 2026-11-09 (puppeteer, local dev, 1440 / 390,
  dark / light): axes + per-direction limits, band, ghost cleared on settle,
  arrows + Shift, locked axis swallowed, reset, typed px value, undo / redo
  of a nudge burst, container move, download PNG ≡ preview (crop MSE
  0.00017 vs 0.0020 for the unmoved control), "Náhled" hides the tools.

**Click-into-preview overlay (`variant_fill_overlay_controller.js`).** Editing
happens ON the preview: every text + image placeholder shows an always-visible
icon cluster — **pencil** (text → floating popover with the replace input; image
→ a gallery **modal** with thumbnails + folder select + upload) and an **eye**
(hide, only when `hidable`). Two independent toggles gate the chrome, mirroring
the admin editor's pair and both OFF by default (2026-12-10): "Oblasti k
vyplnění" (`#fill-highlight-toggle` → `fill-highlight-on`) controls ONLY the
dashed border — the icon clusters (and the "+ Řádek" row chips) stay visible
either way — and "Popisky prvků" (`#fill-captions-toggle` → `fill-captions-on`)
the `.fill-box__name` field tags. The form markup carries neither class and the
checkboxes are unchecked; the two must stay in step (a class stamped in Twig
with an unchecked switch would show chrome the switch says is off). An OVERFLOWING box keeps its red border and its tag
regardless of either toggle: that is a validation signal, not a hint. The
third control, **"Náhled"** (`#fill-preview-toggle` → `fill-preview-on`,
`togglePreview`, Esc leaves when no popover is open), is a clean-preview MODE
that hides ALL chrome — overflow border/tag and layer-hover included — without
touching the two switches, so leaving it restores the editing state exactly;
the overflow signal survives off-artwork (the alert, the disabled export, and
on the group page a per-dimension `[data-fill-overflow-badge]` in the card
header toggled by `_recomputeLayout`). Box
positions come from the designer frame scaled to the displayed preview
(`scale = previewWidth / variant.dimension.width()`). **Box chrome (tag + pencil/eye
cluster) anchors to the ON-CANVAS part of the box** (`_placeChrome`, 2026-11-08):
a frame may run past the artwork (a photo bled over the top edge → box top < 0)
and everything past the canvas is clipped by the viewport, so the controller
writes the clipped insets as `--fill-vis-top/left/right` (fill.css offsets the
tag + cluster by them) and takes the flip-left / tuck-inside decisions against
the visible rect with an ~18 screen-px margin. **No icon may cover another**
(`_separateIcons` + the pure `fill_icon_layout.js`, 2026-12-15; a full-canvas
photo under a recolourable gradient hid the photo's icon completely): after
every box and "+ Řádek" chip has its place, the clusters of one surface are
measured and the colliding ones separated — the element with the smaller
DESIGNED frame keeps its corner, the larger one's cluster slides to the nearest
free spot inside the artwork (along the edge before down, over its own element
when possible), as `--fill-shift-x/y` (`translate` on `.fill-box__tools`,
unscaled stage px). A cluster that collides with nothing never moves. Frozen
during an element drag; a ResizeObserver on the clusters re-runs it when a tool
appears later (adjust, ✥) or "Náhled" ends. Hovering / focusing an icon outlines
its element and shows its name whatever the two switches say. Only a preview too
small to hold all icons (single page zoomed far out) still overlaps, as little
as it can. Tests: `FillIconLayoutTest` (node harness). The overlay, popovers and
modals all live in `data-live-ignore` subtrees so a Live re-render never wipes
open state or the picker's chosen folder — but the **text popovers sit in their
own `.fill-popovers` wrapper OUTSIDE the zoom-scaled `.fill-stage` / panning
`.fill-viewport`** (still inside the controller root) and are `position: fixed`,
positioned in viewport coords with an unconditional final clamp fully on-screen
(below the box → flip above → clamp), so no ancestor overflow/transform can ever
clip them at any zoom. The ONLY Live-bound fields
are **visually-hidden mirror inputs** (`data-text-mirror` / `data-hide-mirror`,
with the form `name`): the popover text input writes into the mirror and
dispatches `input` (`syncText`); the eye flips the mirror / a `data-image-hide`
checkbox and dispatches `change` (`toggleHide`) so the debounced backdrop
re-render fires and the form POST carries the values. **Every fill text field is
MULTI-LINE** (2026-11-08): plain Enter inserts a newline in the textarea, a new
line / list item in the WYSIWYG and a new item in the checklist; **Ctrl/Cmd+Enter
= "Uložit"** (closes the open popover — one handler in the overlay's document
`keydown`; the rich + checklist editors ignore modified Enter). Enter never
submits: a textarea can't, `blockEnter` stops a single-line `<input>`, and only
the Export button downloads; the preview updates live via the debounce. The
single page's text mirror is a hidden **`<textarea>`** — an `<input type="text">`
strips literal `"\n"` the moment `.value` is set (the group/document pages use
`type="hidden"`, which keeps it); form POSTs then send CRLF, which
`ResolveTextOverrides` canonicalizes to `"\n"` before the maxLength check. Progressive enhancement: without
`.fill-js` (added on connect) the popovers are a plain stacked editable list. The
text-only branch drives its ignored preview `<img>` from a Live-updated
`previewSource` span via MutationObserver (the image branch keeps the existing
`variant-image-fill` Fabric canvas underneath).

Per-placeholder geometry comes from `AbstractVariantFiller::textPlaceholders()`
(mirrors `imagePlaceholders()`), which derives a per-input `frame {x,y,width,height}`
(canvas px, axis-aligned) via `TextInputObjectBinder`. The binder owns the
**positional textbox↔input contract** (i-th Textbox = inputs[i]) — the single
source of truth also used by the renderer's `alignTextboxInputIds`, so a box a
consumer draws and the text the export substitutes can never disagree (textbox
`inputId` props are unreliable post-v7-migration; image placeholders still key by
their own reliable `inputId`).

**Zpět / Znovu — fill-state undo / redo (2026-11-09)**

All three fill pages (the buttons live in `_fill_overlay_toggles.html.twig`,
driven by `variant-fill-overlay` → `assets/controllers/fill_history.js`).
The fill page NEVER had this before (git history: undo/redo only ever existed
in the admin editor, since 2024-08); per page session, nothing persists.
- **State = the whole fill form, generically**: every NAMED control of the
  fill form (`_historyFields`; minus `_…` tokens, `draftVersionId`,
  `format`) + the picture controller's `historyState()` —
  `variant-image-fill` (per slot: the six `images[…]` fields + the picked
  URL) or `group-fill` (pictures id/URL/hide + the raw per-dimension
  `placement`); `images[` / `imagePlacements[` fields are left to them. A
  NEW fill field type (e.g. a container hide) is in the history the day it
  gets a `name` — nothing to register. Steps compare as JSON strings.
- **Coalescing**: `input` / `change` on the form, `variant-image-fill:*`
  and `fill-history:touch` (group-fill's `changed()` / `changedFor()` —
  ghost drags, wheel zoom, toolbar) re-arm a 900 ms idle timer; no step
  while a pointer is down (drag / handle / slider = one step on release);
  focusout and Zpět / Znovu commit a pending step first.
- **Restore = the user-edit path**: each differing field is written and
  gets `input` (`change` for checkboxes) — Live model, group renderer, text
  echo and the settle hash see an ordinary edit — and its editor UI is
  re-synced (`_syncFieldUi`: textarea + counter, `loadMirrorValue()` on the
  WYSIWYG / checklist controllers, font select, eye via `_reflectHide`,
  shape swatches). The editors remember their INITIAL mirror value + model:
  restoring that value restores the pristine model (a plain sample under a
  styled design). `loadMirrorValue` never `_sync()`s — a re-serialization
  could differ byte-wise and create a phantom step. Pictures:
  `applyHistoryState()` (reload only a DIFFERENT picture, fields written
  verbatim; the group path re-renders via `changed` / `changedFor`). The
  baseline after a restore is the state READ BACK, never the stored one.
  The spinner is skipped when the settle already on screen carries the
  restored state's hash (undo+redo inside one debounce — no render would
  come to take it down). `fill-history:restored` bubbles afterwards for
  controllers with extra UI.
- **Shortcuts** ⌘/Ctrl+Z, ⌘/Ctrl+Shift+Z, Ctrl+Y — ignored while focus is
  in a text input / textarea / select / contenteditable (native text undo,
  the WYSIWYG's own runs stack) or a Bootstrap modal is open.

**Pan / zoom viewport — no native scrolling (2026-11-09)**

Single page only (`stage` target; the group / document pages do not zoom).
`.fill-viewport.fill-viewport--pan` is `overflow: clip` (hidden fallback) and
NEVER scrolls; `assets/controllers/fill_viewport.js` (`FillViewport`, created by
`variant-fill-overlay#_connectViewport`) places the out-of-flow `.fill-stage`
with ONE `translate(x, y) scale(z)` transform. Root cause it removes (prod
report 2026-11-06, "scrolls into nowhere"): with `overflow: auto`, ANY layer in
the stage widened the scroll range — the echo canvas sits at full design size
(2480 px) until its painter boots, so a stalled / failed painter doubled the
range in both axes at "100 %"; a frame bleeding off the canvas added a phantom
scrollbar at fit. Contracts:
- **Clamp** (`axisRange`): an axis where the scaled canvas fits is centred and
  does not move (at fit nothing pans); otherwise the canvas edge may come at
  most 24 px (`PAN_MARGIN`) inside the viewport edge. The selected picture's
  axis-aligned box (`variant-image-fill#activePictureBounds`, rotation
  included) WIDENS the range (convex hull) so its handles stay reachable —
  selecting/dragging never moves the view; `selection:cleared` /
  `object:modified` dispatch `variant-image-fill:view-bounds` →
  `viewBoundsChanged` → `clamp(true)` eases back (220 ms) instead of jumping.
- **Inputs**: wheel / trackpad pans and calls `preventDefault` ONLY when that
  axis can still move that way (else the page scrolls); ctrl/⌘+wheel (= Chrome /
  Firefox pinch) and Safari `gesture*` zoom around the pointer (clamped per
  event: a mouse notch ≈ 25 %); Space+drag / middle-drag pan (capture-phase
  pointerdown, never reaches Fabric); plain left-drag NEVER pans (pictures own
  it); touch: one finger pans only when pannable and not on a picture / tool
  (`hitsPicture`, `_pressBelongsToContent`), two fingers pinch + pan;
  `touch-action: pan-x pan-y` at fit (page keeps scrolling), `none` while
  `.is-pannable`. Focused viewport: arrows pan (unless a picture is selected —
  its arrows nudge it), `+`/`-` zoom, `0` fits.
- **Height**: the stage is out of flow, so `_sizeViewport` sets it. Wide:
  `min(visible band, artwork × max(zoom, fit))` — the band is window height −
  viewport top − `_chromeBelow` (ancestor bottom padding/border/margin summed
  from styles; never from `document.scrollHeight`, which spirals). Narrow
  (< 768 px): the artwork's FIT height at any zoom — zooming pans inside, the
  page never grows.
- **Followers**: no scroll event fires on a pan, so every view change calls
  `_reanchorOpenPopover` and dispatches `fill-viewport:change` (the image
  adjust panel only CLAMPS itself into the window on it — it is anchored once
  per selection and never follows the picture, see
  templates-image-placeholders.md "Image adjust"); `image_adjust_handles.js` follows by its own
  per-frame read. Thin position bars (`.fill-viewport__bar`) fade in only while
  panning an axis that can pan.
- Belt: the echo canvas stays `display: none` until the painter has fitted it
  to the preview (`variant_text_echo_controller#_fitToPreview`), and for good
  if the painter never boots.

**Client-side text echo — instant typing, server truth at rest (2026-09-01)**

Typing on the fill surfaces no longer waits for Gotenberg: the ECHO-CAPABLE
text inputs are drawn locally on a transparent Fabric canvas layered over a
text-transparent BASE render, and the lazily debounced server render (the
"settle") remains the displayed truth at rest and the only exported pixels.
The WYSIWYG contract is therefore untouched — the API and every export path
never see any of this.

- **`EchoCapableTextInputs`** (Services/Editor) is the single source of the
  set that is BOTH drawn client-side and rendered transparent in the base:
  non-locked, non-lists (a block stack cannot be blanked by opacity — its
  replacement children are fresh objects), positionally locatable, not
  blended, without a user-recolourable „Pozadí textu“ (the echo would paint
  the designed bar colour, not the pick — a plain background IS echoed, the
  patch paints it; parity pinned in `FillEchoParityGoldenTest`), minus a
  z-guard (visible non-echo content stacked above and overlapping, rotated
  AABBs, conservative) and a container guard (a tree with any baked member —
  a decorative icon, a settle-only text — stays settle-rendered whole). Rules
  run to a fixpoint; eligibility is PER DIMENSION on groups.
- **Base renders** = the same render with `transparentTextInputIds` (opacity
  0, layout influence kept — the sliceCanvas convention; applied in
  `buildCanvasJson` after `alignTextboxInputIds`). The override-independence
  proof generalizes (`renderIsOverrideIndependent`): a bound TEXT in the
  transparent set cannot leak an override into the pixels, so base renders —
  the full previewSources() render included — are Redis cache hits whenever
  every bound object in range is a transparent text. Slices/backdrops whose
  range holds no echoed text reuse the settle bytes outright.
- **The painter** is `assets/editor/fill_text_echo.js` — a CLASSIC script
  (the container_layout.js pattern) sharing the render template's exact
  override pipeline: clear-styles-before-text, rich runs via
  WBoostRichTextRuns, two-phase container reflow prepared ONCE over the
  pristine designed state and re-applied per update (the snapshot anchors on
  designed geometry, so repeated applies cannot drift). Value resolution
  mirrors ResolveTextOverrides (code-point truncation via Array.from ≙
  mb_substr, then locale-independent uppercase); `{designed: true}` restores
  the pristine text + per-char styles (the group page's "empty keeps the
  designed text" semantics, sample first).
- **Single page** (`variant_text_echo_controller.js`): mirrors' edits flip
  `fill-echo-active` (settle img hides under base img + echo canvas; on the
  image branch `variant_image_fill` swaps its backdrop/overlay sources to
  their `data-base-src` variants via the `variant-text-echo:mode` event).
  Echo-capable mirrors debounce 2500ms, the rest keep 600ms. A settle whose
  `data-state-hash` equals the client hash of the mirrors AS THEY ARE NOW
  rests the echo; a stale settle keeps it up (Live guarantees a final
  re-render). The hash is djb2 over the canonical UTF-8 fill state — PHP
  (`AbstractVariantFiller::fillStateHash`) and JS
  (`assets/controllers/fill_state_hash.js`, shared with the overlay) are
  pinned byte-identical by test (Czech diacritics covered).
- **The hash is only as good as the mirrors' BROWSER-visible values
  (2026-11-08).** Prod report "jumping text on hiding an element": the text
  mirror was an `<input type="text">`, whose value sanitization strips every
  `"\n"` at parse time, while the server kept them → the client hash NEVER
  matched. The eye toggle (a pure checkbox flip) entered echo mode, the echo
  repainted EVERY echo-capable text from the stripped mirrors (multi-line
  texts snapped onto one line — the jump), and no settle could ever rest it.
  Fixed by the `<textarea>` mirror; `fillStateHash()` also canonicalizes
  CRLF/CR → `"\n"` (a seeded version/draft can carry CRLF from a textarea
  POST; the browser only ever shows `"\n"`). Pinned by
  `FillMirrorStateHashTest`, which hashes the rendered mirrors as a browser
  reads them and compares with the server's `data-state-hash` — any future
  mirror markup that loses bytes fails it.
- **"A settle landed" = Live's `render:finished` hook (2026-09-08)**, wired
  through `assets/controllers/live_component.js` in BOTH the echo controller
  and `variant_fill_overlay_controller` (the render veil); the
  MutationObservers on the source span stay as the belt. A `data-src`
  mutation alone is NOT a settle signal: on the image branch the typed text
  usually sits in an overlay slice, so the backdrop's bytes come back
  identical and the morph touches no attribute — the veil then sat until its
  20 s safety net (the "stuck on the spinner" prod report; same for a text
  typed and deleted again). The veil is gated on the SAME hash rule as the
  echo's rest (`_settleRendered`): a stale settle keeps it, `response:error`
  drops it. Two CSS traps found with it: the transparent-wrapper
  checkerboard must exclude `.fill-echo-canvas` (a StaticCanvas carries
  `lower-canvas` too and is a direct child of the same wrapper — with the
  checkerboard it was an opaque sheet over the whole preview while typing),
  and `.fill-echo-active .fill-spinner` needs `.is-active` to outrank the
  later, equal-specificity `.fill-spinner.is-active`.
- **Group page** (`group_fill_controller.js`): per-dimension activation (an
  edit lights up dimensions where the input is capable), base fetched LAZILY
  on first edit via `?base=1` on the fill-preview endpoint (page load stays at
  one settle per dimension; image picks/placements invalidate cached bases),
  rest via an edit-sequence check against the settle's POST snapshot. Settle
  debounce relaxes to 1500ms when anything is echo-capable.
- **The golden proof**: `tests/Golden/FillEchoParityGoldenTest.php` (group
  `gotenberg`, real renderer — `vendor/bin/phpunit --group gotenberg --filter
  FillEchoParity`) screenshots the echo composite through the REAL inlined
  painter+resolver in Gotenberg's Chromium and asserts MSE < 1e-4 against the
  full server render — truncate+uppercase, rich runs, container push and hide
  in one scene, with a positive control (base ≠ full). What it cannot prove —
  a non-Chromium glyph rasterizer — is exactly why the settle stays the
  displayed truth at rest.
- **Morph-inert scripts landmine**: the fill component mounts with
  `loading="defer"`, and `<script>` elements inserted by a Live morph NEVER
  execute — the classic scripts + @font-face block load from the PAGE
  template (`template_variant_export.html.twig`), not the component. Anything
  new the component needs as a window global must go there too.
- **Recolourable shapes (2026-10-20)** — the third field kind next to text
  and image. `Services/SocialNetwork/FillShapePlaceholders` (shared by both
  pages) builds one row per `ShapeColorInput` (de-duplicated by inputId over
  a group's members) + per-dimension `frames()`; each row gets an amber
  `fill-box--shape` box (palette button → `openPopover`) and a
  `_fill_shape_popover.html.twig` card (also a "Všechna pole" row, ordered by
  `fillFieldOrder` like the rest): the designed colour first (writes "" = no
  override), then the admin's list, plus a free `<input type=color>` when the
  shape allows any colour. `variant-fill-overlay#pickShapeColor` writes the
  `[data-shape-color-mirror]` field — Live-bound `shapeColorValues[…]`
  (debounce 400) on the single page, a plain field with
  `input->group-fill#changed` on the group page — and marks the swatch. No
  client echo: a colour is a server render (spinner). State hash: `S:<id>=`
  lines after the fonts in BOTH `fillStateHash()` and `fill_state_hash.js`.
  Repeatable rows (2026-11-09) append `R:<rowId>=<count>` lines after `S:`
  (only for designs with rows), from the `rowCounts[…]` mirrors — see
  templates-containers.md "Repeatable rows". User-moved elements (M2) append
  `O:<id>=<x>,<y>` lines after `R:`, one per MOVED element, from the
  `offsetValues[<id>][x|y]` mirrors (`data-offset-mirror` /
  `data-offset-axis`) — see templates-data-model.md "User-moved elements".
  Known v1 gap: a recolourable shape that is a CONTAINER member keeps its box
  at the designed position (the overlay reflow moves texts only).
- **Whole-container hide (2026-11-09)** — a hidable container is one more
  `hiddenValues[<containerId>]` checkbox (`data-container-hide`) + a
  "Všechna pole" row on all three fill pages; full contract in
  templates-containers.md "Whole-container hide". Same v1 gap as above: a
  recolourable shape / image box inside a hidden container keeps its overlay
  box (the render is authoritative).
