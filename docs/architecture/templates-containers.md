# Templates — containers (smart text areas)

**Containers — smart text areas (document-like vertical reflow)**

A container groups members into a vertical flow: at render time a filled text
that wraps to more lines pushes the flow items below it down, hidden items
collapse (take no space), and the flow of a TOP-LEVEL container is bounded by
a designer-set `maxHeight` (from the first item's designed top downward). Each
member stays an ordinary independent input. Since the 2026-08 nesting rework:

- **Members** are texts, DECORATIVE images, shapes, FILLABLE IMAGE SLOTS
  (since 2026-11, plan P2a — see "Image slots as members" below) and CHILD
  CONTAINERS. A non-text member (never the background layer) that vertically
  overlaps a text/child item becomes its ATTACHMENT — fixed offset, rides
  along, force-hidden when the item collapses (checklist icon ↔ its line,
  club logo ↔ its row); a non-overlapping one flows standalone (separator,
  photo). Texts/children are each their own flow item — designed gaps
  between items are preserved (negative ones included: overlapping texts
  keep their designed overlap).
- **Nesting**: `memberContainerIds` on the parent (one parent per child, no
  cycles — enforced at save + defensively in the engine). A child is laid out
  first (bottom-up) and flows in the parent as ONE item; a nested container's
  own maxHeight is NOT a bound (it grows with content) — only the ROOT's
  maxHeight gates overflow, and the overflow 400 always reports the root id.
- **`gap`** (nullable px, per container): non-null replaces every designed
  inter-item gap of THAT container with a uniform spacing — member vertical
  positions then only determine flow ORDER, and the editor NORMALIZES the
  design to those positions after every change (Notion-like: drag to
  reorder). Null (default + all pre-rework rows) = designed gaps.
- **Sibling collision-push** (2026-08-05, the Pokojný malíř follow-up):
  TOP-LEVEL containers never overlap — walked in designed-top order, a root
  whose content would run into a lower, HORIZONTALLY-overlapping root pushes
  it (whole tree, chained) down by the excess. Whitespace absorbs growth
  first, no pull-up; side-by-side columns (disjoint x-ranges) never interact.
  This is what makes two independent section containers interact WITHOUT
  explicit nesting.
- **"Navázat pod" — `follows`** (2026-11-24, Jan's "Výsledky turnaje"
  report): a TOP-LEVEL container attached below another top-level one — it
  starts `gap` px below the target's ACTUAL content bottom, pulled up AND
  pushed down. See the section "Navázat pod" below.
- **`minHeight`** (nullable px, per container, 2026-11-24): a VISIBLE
  container's flow takes at least that much from its anchor even with fewer
  / shorter items, so what follows it (the parent's next item, a pushed or
  attached root) starts no higher — Jan: „Sestava" attached under the rows
  must clear the club logo with 1–2 rows. Never a bound (`maxHeight` is); a
  fully collapsed container still takes no space. Engine: `measureNode`
  floors `_contentBottom` and keeps the raw `_flowBottom` (root results carry
  `flowBottom` when set — the editor's row fit grows from it, not from the
  floor); PHP twin `DesignedContainerFlow::measure` ≡. ⚙ „Minimální výška";
  MCP DSL `minHeight` on a container (non-negative number, 0 / null = none,
  compiled only when > 0, rounded to 0.1); the linter's flow estimate applies
  the floor (`flowOf` → `height` floored, `rawHeight` what rows grow;
  `repeat_max_overflows` checks the floored bottom fits too) and WARNS
  `min_height_exceeds_max` on a root; `ApplyFixes::scaled` scales it;
  group sync / projector scale it like `spaceAfter`; REST + describe_variant
  `containers[].minHeight`. Tests: `ContainerFollowsLayoutTest::
  testMinHeightKeepsTheAttachedFooterBelowTheFloor` (+ the editor-fit case).
- **`spaceAfter`** (nullable px, per container): guaranteed clearance BELOW —
  the landing distance when pushing (enforced as a minimum even at designed
  positions), the floor of the following gap when nested, and the page-bottom
  margin: with the canvas height known (`opts.canvasHeight` — passed by the
  render template, the editor and the fill overlay), root content ending
  below `canvasHeight − spaceAfter` counts as overflowPx → strict export
  400s on the container that fell off the page.

- **Data model**: persisted as a top-level `containers` key INSIDE the canvas
  JSONB — `[{id, maxHeight, memberInputIds, memberContainerIds, gap}]`,
  memberInputIds in flow order (the editor re-derives the order from member
  tops on every save; sanitization also validates child refs / cycles /
  one-parent and drops degenerate containers to a fixpoint —
  `canvas_payload.js sanitizedContainers`). No DB column/migration; PHP parses
  it via the defensive `CanvasContainer` VO (`src/Value/CanvasContainer.php`)
  — inert definitions (missing members, non-positive height, <2 members
  counting children) are dropped, never crash a render.
- **Shared algorithm**: `assets/editor/container_layout.js`
  (`window.WBoostContainerLayout`) is the single source of truth, deliberately
  a dependency-free CLASSIC script: inlined verbatim into the headless render
  template by the renderer, loaded via `<script src>` by the editor page and
  the fill component. Designed geometry is snapshotted BEFORE overrides
  (phase A, `prepareFabricContainers` — builds the container FOREST), reflow
  runs AFTER them (phase B, `applyFabricLayout`) on the re-wrapped heights;
  the two-phase API accepts live Fabric objects OR plain geometry POJOs (the
  fill overlay feeds POJOs). Root results carry `textFlow` (deep text member
  tops in flow order, null = hidden) and only roots can report overflowPx.
  The Textbox break-word patch lives next to it
  (`assets/editor/fabric_break_word.js`) and is applied on ALL THREE surfaces
  — measurement parity is what reflow correctness rests on.
- **Overflow contract**: API export renders STRICT
  (`renderer->render(..., strictContainerOverflow: true)`): the render template
  throws an uncaught `Error("CONTAINER_OVERFLOW:{json}")`, Gotenberg
  (failOnConsoleExceptions) fails with the exception text in its 409 body
  (reachable only via the wrapped HttpClient exception's response — the bundle
  swallows it otherwise), `TemplateVariantImageRenderer` parses it into
  `ContainerOverflow`, and the API `ExportProcessor` answers **400**
  `{error, code: "container_overflow", containerId, overflowPx}` (a documented
  public contract — OpenAPI + consumer-prompt.md). Web fill preview/download
  render LENIENT (overflow shown, fill page blocks the Export button instead).
- **Editor UX** (`canvas_container_controller.js`): "Vytvořit kontejner" on the
  multi-select bar reads the selection through the pure
  `container_membership.js` (2026-12-22; `ContainerMembershipTest`): 2+ FREE
  elements of any kind = `create` (images / shapes only is fine — two icons
  make a container that can be nested or attached with "Navázat pod"); free
  elements + members of ONE root = `add`: they join the LOWEST container
  holding every selected member; members of 2+ roots = `nest`. The bar's "+"
  menu and the "Přidat do kontejneru" select in every free element's popover
  (`_container_free_section.html.twig`) add to a picked container, nested ones
  included. Adding grows the root's `maxHeight` by what the content grew
  (otherwise an element below the bound blocks the export at once). The rest
  of the nesting story: 2+ texts/images (decorative or fillable slots)/shapes — and selected objects
  that ALREADY belong to a container bring their whole ROOT container in as a
  nested child (that is how nesting is authored: build sections, select them,
  group). Dashed DOM zones in the unscaled stage layer (never on the canvas
  bitmap): top-level zones have a bottom handle for maxHeight + overflow
  warning; NESTED zones (`--nested`, dotted) hug their content with no height
  handle. Both have LEFT/RIGHT side handles that resize the container width
  (textbox lefts + wrap widths rescale proportionally, non-text members only
  follow with their left edge), two bottom CORNER handles that scale the whole
  container, content included, by one ratio (2026-12-22, `container_scale.js`:
  fontSize + wrap width, picture / shape scale, strokes, shadows, text
  background, list spacing, inner gaps, `maxHeight` / `minHeight`; NOT the
  block's own `spaceAfter`, `follows` gap or `userMove` limits, which are page
  distances; anchored at the opposite top corner; font sizes round DOWN so no
  line re-wraps; in a parent the elements below shift with the height), a ⧉ duplicate button (clones the whole tree —
  objects incl. design-hidden members + definitions with fresh ids, spacing
  copied, nested originals join the same parent as a sibling; the +20/+20
  offset copy settles below the original via the normalize pass), a ⚙ button
  opening the per-zone settings popover (gap, spaceAfter, "Vnořit do
  kontejneru" parent select — the discoverable nesting control; maxHeight on
  top-level; "Zrušit kontejner"; 340 px wide, draggable by its title grip
  via the shared `popover_drag.js` — a dragged popover stops re-anchoring
  to its zone and keeps its place across a same-container rebuild
  (`_openSettings(c, { keepPlace: true })`) until it closes; a „Uložit"
  button next to × only closes it — fields apply on change, the button is
  there so the user sees the edits are kept), and an × button that drops the
  definition — members of a nested container are PROMOTED to the parent so
  the flow survives (top-level × frees the members; both undoable). Members
  are dragged INDIVIDUALLY (plain Fabric drag); the whole container (deep)
  moves by dragging the zone's label — snapped through the shared snapping
  machine's DOM-gesture API (`canvas.wboostSnapping`:
  beginGesture/snapGestureRect/endGesture on `canvas_snapping_controller`,
  same guides/hysteresis/⌘-bypass as Fabric drags; ROOT container zone boxes
  — member union, bottom extended to maxHeight — are snap TARGETS for every
  drag too). A plain CLICK on the label (≤3px slop) SELECTS the container's
  visible members as an ActiveSelection; Shift+click ADDS them to the current
  selection — label-click A + shift-label-click B is how two containers are
  selected for nesting via "Vytvořit kontejner". Typing — and a font size / line height change (`wboost:text-resized`) — reflows live through
  the whole tree. After every design change the controller re-derives flow order and
  NORMALIZES positions through the shared engine (identity unless a gap is
  set / a child shifted); normalization is deferred while an ActiveSelection
  is live (its members carry relative coords) and runs when it clears.
  Containers live on the Fabric instance as `canvas.wboostContainers`;
  `submitForm` writes the sanitized list into the canvas JSON, history
  snapshots carry a deep copy, `loadCanvasWithoutHistory` restores them and
  dispatches `canvas-editor:canvas:loaded`. NOTE: controller state MUST be
  initialized in Stimulus `initialize()` — outlet callbacks can fire before
  `connect()`.
- **Fill page**: `textLayoutData()` on the filler ships per-input designed
  frames + text metrics + containers + `decorations` (designed frames of
  decorative image members); the overlay measures wrapped heights with
  offscreen Fabric Textboxes (same committed bundle, project fonts explicitly
  loaded) and reruns the shared two-phase layout over geometry POJOs so
  boxes/pencils track the server render pixel-exactly (nesting, gaps and
  icon attachments included); overflow shows an inline alert and disables
  Export. Coalesced via setTimeout, NOT requestAnimationFrame (rAF never
  fires in hidden tabs).
- **One pencil per container (2026-11-09)**: on the fill pages a top-level
  container with ≥ 2 editable fields in its tree is ONE box + pencil opening
  a "container sheet" (its fields, nested containers as sections, the
  container + member hide eyes) — `FillContainerSheets`, full contract in
  templates-fill.md "One pencil per container". The pencil level (top-level
  vs per row) is the single constant `FillContainerSheets::PENCIL_LEVEL`.
- **Safety net for repeatable rows (2026-11-09, plan P0)**: the two prod
  fixtures (`tests/Fixtures/containers/`: "Výsledky turnaje" — a root of
  five nested 2-field rows; "Výsledek" — two columns of four single
  scorers) are pinned by `tests/Golden/ContainerFixtureLayoutTest`
  (`layoutData()` + box frames byte-for-byte, and the REAL engine run in
  node through `layout-harness.cjs`: designed / wrapped / hidden / overflow
  scenarios; regenerate with `UPDATE_GOLDEN=1`) and the invariant rows will
  rest on — a HIDDEN row lays out (engine) and renders (Gotenberg,
  `ContainerFixtureRenderTest`, group `gotenberg`) exactly like the same
  design WITHOUT that row.
- **API listing**: `variants[].containers[]` `{id, maxHeight, y,
  memberInputIds, memberContainerIds, gap, nested}` + per-input `containerId`
  and `textStyle {fontFamily, fontSize, lineHeight, charSpacing}` so
  consumers can mirror the reflow (`y` = highest designed member in the
  container's tree; decorative members are deliberately NOT exposed — the
  server preview is authoritative for them); `frame` stays the DESIGNED
  position. The mfkfm backoffice consumes this (zones + structured-400
  highlighting, no client reflow — its preview IS the server render).

**"Navázat pod" — attached containers (`follows`, 2026-11-24)** — the
explicit document flow BETWEEN top-level containers, without nesting them
(Jan: "connecting/joining" sections; the footer under repeatable rows must
start right after the last row and move with it both ways — plain
collision-push never pulls up, nesting made the root's maxHeight bound the
footer too).

- **Data model**: `"follows": {"containerId": "<target>", "gap": 20}` on the
  FOLLOWER's definition, emitted only when set (`ContainerFollow` VO,
  `CanvasContainer::$follows`; JS `normalizeFollows` / `followLinks` /
  `applyFollowRules` in `canvas_payload.js`). Valid only between two
  TOP-LEVEL containers that exist; a chain that loops back loses the link
  closing the loop (walked in list order — `CanvasContainer::
  validFollowLinks` ≡ `followLinks` ≡ the engine's cut). Invalid links are
  dropped, never crash. Several followers may share one target; chains are
  fine. Either END of a valid link may hold a SINGLE member (a lone text
  attached under the rows) — the 2-member rule's third exception after
  rows and list roots, settled per collection to a fixpoint
  (`collectionFromCanvas`, `sanitizedContainers`, editor `_dropDegenerate`).
- **Engine** (`applyFabricLayout`): roots are placed in designed-top order,
  a follower right after its target; the follower's delta = target's pushed
  content bottom + gap − its own designed top (NEGATIVE = pulled up); a fully
  collapsed target hands over its own top (no gap). Collision-push still
  applies on top: a follower is pushed below every x-overlapping root
  designed above it EXCEPT its target (the link's gap replaces the target's
  `spaceAfter`), and a pushed follower pushes the roots below it. A follower
  drawn above its target never pushes the target. Link binds regardless of
  x-overlap. Root results carry `follows: <targetId>` (only on a follower).
  PHP twin: `DesignedContainerFlow::overflowByRoot` (same order, a separate
  visiting set — parity pinned).
- **Capacity**: rows fit only while neither the root NOR any container
  attached below it (transitively) overflows — `RepeatableRows::
  designedCapacity` checks the whole chain; the editor's `rowCapacity`
  (`container_rows.js`) caps the root by each follower's page margin
  (`limitKind: 'follower'`, red line "Navázaný kontejner by vyjel z
  plátna"). The fill page's "+ Řádek" probe already takes the worst
  overflow of every root on the surface.
- **Everything else**: group projector + `GroupSync._syncFollows` (link =
  shared topology on EVERY size like `repeat`, gap scaled by the height
  ratio; the target keeps its own gap until the active canvas changes it);
  `DocumentPageView` re-keys `follows.containerId`; the text echo
  (`EchoCapableTextInputs`) judges linked trees as ONE unit (the echo engine
  must see the target to place the follower); user moves (`userMove`) are
  baked BEFORE layout, so a vertical move of a follower snaps back (inert —
  the ⚙ says so), moving the target moves its followers; ⧉ duplicate never
  copies `follows`. API listing + MCP `describe_variant`: `containers[].
  follows` (only a link to a listed container).
- **Editor** (`canvas_container_controller.js` + the pure plans in
  `container_follow.js`, run by the PHP suite through
  `container-follow-harness.cjs`):
  - ⚙ of a top-level container: "Navázat pod kontejner" select (targets =
    `followTargets`: other roots whose chain does not lead back) + "Mezera
    pod ním (px)"; a follower with a vertical `userMove` gets the "inert"
    hint.
  - Multi-select bar ⛓ "Navázat pod sebe" (`planLink`): a member stands for
    its whole ROOT, a free element is wrapped into a single-element
    container; the blocks chain top to bottom, gap = the target's uniform
    `gap` else 20 (`defaultFollowGap`), a link that would close a loop is
    removed first. ONE-BLOCK TOGGLE (Jan, 2026-11-25 — what a designer
    actually selects is one container: a zone-label click or any of its
    elements; multi-selecting containers is a shift-click few find), one
    `_linkAction` drives both the multi bar ⛓ and the single-element mini
    toolbar ⛓ (`linkToggleButton`, shown for an element of a container,
    hidden for a free element — its popover links):
    `unlink` = the selection lies in ONE root (`selectionRootId`) that
    follows another → `.active` + `aria-pressed`, the tooltip names the
    target, a click detaches (`planUnlink`); `attach` = one unlinked root →
    a click attaches it below the „Navázat pod řádky" pill's target when
    the pill shows, else the nearest x-overlapping root above
    (`pickTargetAbove` — the pill uses the same picker); `chain` = several
    blocks → `planLink`; `none` = dimmed with a reason pointing at ⚙. After
    a click the selection is restored (`_reselect`), so the toolbar stays
    and shows the flipped state.
  - Multi-select bar ↻ "Dynamické řádky" (`planDynamicRows`; the free text's
    popover button + "Opakovat jako řádek" on a free element call it too):
    free elements → a new row (`repeat`) inside a new list root (gap 20,
    maxHeight to the page bottom); the members of ONE flat top-level
    container → converted IN PLACE (it becomes the row, the new root takes
    over spaceAfter / userMove / follows / hidable / name, links to it are
    re-targeted). Max prefilled with what fits, the row's ⚙ opens. Refused
    with a toast reason otherwise (mixed, nested, two containers, holding
    children).
  - Zone chrome: a linked zone is labelled "Navázaný kontejner" with a
    bottom-left chip "⛓ pod <Kontejner N> · 20 px ×" (× detaches); an
    UNLINKED root below a rows root (x-overlap, nearest above) shows the
    pill "⛓ Navázat pod řádky" (`_linkSuggestions`) — one click links it.
    The pill sits centred BELOW the zone (clear of the bottom handle), never
    on the top edge — there it covered a small container's label/⧉/⚙/×;
    the top-edge chrome also carries `z-index: 2` over any chip.
    Panel rows get a ⛓ badge. The free text's popover offers "Navázat pod
    kontejner" (wraps it into a single-element follower).
  - Row-count preview (Jan, 2026-11-24: "not clear the container slides
    with the rows"): a stepper „Náhled: ‹ N řádků ›" under the last
    previewed row (starts at the row's `default`, 1…max, display only,
    `_rowPreview`, never saved); ghost outlines are drawn for rows 2…N only;
    every container attached below that root (transitively) gets a dashed
    ghost where it lands with N rows (shift = max(flowBottom + (N−1)·pitch,
    contentBottom) − contentBottom, so a min-height floor absorbs the first
    rows), a dotted track + arrow from its drawn copy, a veil over the drawn
    copy and its zone chrome faded (`container-zone--previewed`) —
    `_buildFollowPreviews` / `_positionFollowPreviews`.
  - Structure upkeep: `_dropDegenerate` runs `applyFollowRules` to a
    fixpoint (single-member ends allowed while linked); dissolving a target
    re-attaches its followers to the target's own target (or frees them);
    the link set is cached per `renderZones` (`_links`) because
    `_minItems` runs on every render frame. Browser-verified 2026-11-24 on
    the prod design (headless Chrome, in-memory, nothing saved); the group
    editor is not browser-verified.
- **MCP design DSL** (2026-11-24): `"follows": {"container": "<slug>",
  "gap": 20}` on a container element (parser `FOLLOWS_KEYS`, strict types,
  shape only — `Dsl/ContainerFollowSpec`); `gap` optional = the target's
  uniform `gap`, else 20 (≡ `defaultFollowGap`), resolved and rounded by the
  compiler (`DesignCompiler::followLinks` / `applyFollowRules` ≡ the JS,
  re-run inside the degenerate fixpoint like `sanitizedContainers`). The
  container id IS its slug, so the link maps 1:1; the decompiler maps the
  target through the same slug remap as `children` and always writes the
  gap explicitly (round trip stable). A 1-item container is accepted when it
  is an end of a declared link (parser, linter, compiler, decompiler — four
  copies of the rule). Lint ERRORS `follows_unknown_container`,
  `follows_nested`, `follows_cycle` (reported on the container whose link is
  cut; a self-reference counts); `repeat_max_overflows` adds each follower
  (transitively) below the root: room ≥ page − its spaceAfter − (root bottom
  + Σ gap + flow height). AI-scan `ApplyFixes::scaled` scales `follows.gap`.
- Tests: `ContainerFollowsLayoutTest` (prod fixture `turnaj-follows.json`:
  footer 20 px under the last row at 1…7 rows, hidden target, PHP ≡ engine
  overflow at 1…8 rows on a 950 px page, editor fits ≡ server capacity),
  `ContainerFollowsEngineEdgeTest` (unlinked root between, follower drawn
  above its target, chains, cycle, no x-overlap), `ContainerFollowsRenderTest`
  (Gotenberg: linked ≡ hand-placed footer at 1 and 3 rows),
  `CanvasContainerTest` (validation), `ContainerFollowActionsTest` (the
  editor plans through node, every result fed to the server's rules).

**Image slots as members (2026-11-09, container-rows plan P2a)** — a fillable
image placeholder can join a container (Jan: a club logo per result row, the
prerequisite of repeatable rows). It flows exactly like a decorative image:
a FIXED box (the designer's frame), attachment of the text it overlaps or a
standalone item, collapsing when hidden. The ONLY engine change is the type
filter (`isImageSlotObject` joins `isDecorationObject` → `isMemberCandidate`;
the background slot stays out). No stored design had a slot member (checked
local + prod: before P2a the editor sanitizer and the MCP compiler stripped
them), so every existing layout is unchanged — the P0 goldens did not move.
Per surface:

- **Render** (`template_variant_render.html.twig`): a FILLED slot's object is
  the picture (ImagePlacement: centre origin, the user's zoom/pan/rotation)
  with the frame as an `absolutePositioned` clipPath. The engine is handed a
  **frame proxy** instead (`slotFrameProxy`: geometry = the clip rect; a top
  write translates picture AND clip by the same delta — the placement is
  frame-relative, so the picture stays where the user put it inside the
  moved frame; `visible` reads/writes the picture). Stand-ins need nothing.
- **Hidden member slot = fill-time collapse.** A pre-load `visible: false`
  reads as DESIGN-hidden to the engine (no anchor, no gap = "absent"), which
  differs from a hidden text under designed gaps. So for a slot that is a
  container member `applyImagePlaceholders` keeps the designed box with a
  transparent stub src and the renderer adds it to `hidden_overrides`
  (`hiddenMemberSlots`) — hidden after phase A, like a text. Non-member slots
  keep the old `visible: false`.
- **Overlay / echo / harness** get the slot through `layoutData().decorations`
  with `slot: true` (only on slot entries — designs without slot members ship
  byte-identical data). The overlay feeds them as POJOs, reads back the final
  top / visibility and publishes per surface `{dx, dy, collapsed}` to the
  page's picture owner (`slotsLaidOut()`; `dx` ≠ 0 only when the user moved
  the slot's root sideways — axis-move M3; the group page reads `dy` only
  until M4): the single page's
  `variant_image_fill_controller` translates the live picture + its clip and
  places everything against the LIVE frame (`_frame()`); the group / document
  page's `group_fill_controller` shifts its ghost + toolbar frame
  (`_frame(variantId, inputId)`; a collapsed slot has no ghost). Stored
  placement fields are frame-relative and never rewritten by a move.
- **Single-page backdrop**: the slices hide every placeholder by opacity
  anyway; a FLOWING slot is no longer `hidden` there (that collapsed the
  texts around it), unless the user hid it — mirrored into Live by an
  UNNAMED `hiddenValues[<slotId>]` checkbox (`data-slot-hide-mirror`,
  `flowingSlotHideIds()`; the POST still carries `images[<id>][hide]`, so
  ExportFillValues / version hashes see nothing new; toggleHide and undo/redo
  flip it with the picture checkbox).
- **Echo**: a tree holding a slot is not "clean" (`EchoCapableTextInputs`
  container guard — the slot is not an echo-capable text), so its texts stay
  settle-rendered; no echo change.
- **Editor**: automatic via `isMemberCandidate` — "Vytvořit kontejner" accepts
  slots (no text required since 2026-12-22), the image popover shows the "Kontejner"
  section, `sanitizedContainers` keeps them, group sync / ⧉ duplicate /
  nesting / normalize treat them like decorative images.
- **API / MCP**: `containers[].memberImageInputIds` (direct slot members;
  `memberInputIds` stays text-only), slot frames count for `y`, a slot-only
  tree is a publishable flow item; `imageInputs[].containerId`. DSL:
  `members` may name a placeholder image (parser, compiler, decompiler,
  linter all mirror the engine filter).
- Tests: `ContainerImageSlotLayoutTest` (engine via `layout-harness.cjs`
  `reportObjects`), `ContainerImageSlotRenderTest` (Gotenberg: moved filled
  slot keeps its picture window, stand-in moves, hidden ≡ absent under a
  uniform gap and ≡ a hidden text under designed gaps), API
  `TemplateContainerImageSlotTest`, `ResolvedCanvasContainerTest`.

**Whole-container hide (2026-11-09)** — opt-in per container, the
"bubble + its text" request: the designer ticks "Schovatelnost"
(+ a label) in the ⚙ popover → `hidable: true` / `name` on the definition
(emitted only when set — `sanitizedContainers`, `CanvasContainer::toArray`,
the MCP compiler all omit them otherwise, so untouched JSON stays
byte-identical). Group sync copies both as METADATA (absolute, every
dimension); the server projector keeps unknown keys; the ⧉ duplicate copies
them. Contract, in order of the pipeline:

- **The toggle IS an input hide.** Fill pages render one
  `hiddenValues[<containerId>]` checkbox (`data-hide-mirror` +
  `data-container-hide`) per hidable container (`FillContainerHides`) and a
  "Všechna pole" row (`_fill_container_hide_card.html.twig`, eye →
  `variant-fill-overlay#toggleHide`). Riding the existing `hiddenValues`
  family means the Live prop, the state hash (PHP + `fill_state_hash.js`),
  the download/draft POSTs, `ExportFillValues.hidden` (dedup hash) and the
  version seed (`ExportVersionSeeder` re-seeds it while the container is
  still hidable) all carry it with no new field. The API/MCP use the same
  `inputs` map (`{"<containerId>": {"hide": true}}`, strict validation in
  `ValidateContainerHides`).
- **Resolution:** `ResolveTextOverrides` collects every truthy hide addressed
  to a NON-input id into `ResolvedInputOverrides::$hiddenContainerIds`
  (unvalidated). The renderer keeps only HIDABLE containers of the rendered
  variant and expands them deep (`CanvasContainer::hiddenMemberInputIds` —
  own members + every nested container's) into the per-object
  `hidden_overrides` (`ResolvedInputOverrides::effectiveHidden`). Hence NO
  render-template and NO `container_layout.js` change: the template's
  existing hide loop sets `visible:false` on texts, decorative images and
  shapes alike (all carry an inputId) AFTER phase A, and the engine's
  existing rules collapse them — a nested container whose items are all
  hidden collapses in its parent, a root whose items are all hidden takes no
  flow space (it still anchors at its designed top, so its `spaceAfter`
  clearance behaves exactly like a root whose members were hidden one by
  one). Overflow is recomputed on the collapsed flow (hiding can FIX an
  overflow).
- **Precedence (decided 2026-11-09):** the container hide WINS; the members'
  own hide/text state is untouched, so showing the container restores it.
  A hidden container hides even non-hidable / locked members (the designer
  opted the container in, not each member).
- **Client mirrors:** `layoutData()` and both echo payloads ship
  `containerHides` (hidable container id → deep member ids, the server's
  expansion); the overlay reflow, the single-page echo and the group echo
  treat those members as hidden while the container mirror is checked. A
  container toggle is NOT an echo edit (it also hides decorative pixels the
  echo cannot draw): the single page just repaints an already-active echo,
  the group page invalidates its echo bases like a picture change.
- **Documents:** a hidable container is a per-page FILL KEY
  (`DocumentFillKeys::pageInputIds`, `DocumentPageView` re-keys container
  `id` + `memberContainerIds`), never a shared field.
- **Decoration-only hidable containers** (only images / shapes, no fillable
  text) are published by `ResolvedCanvasContainer::collection()` (REST
  listing + MCP describe_variant) for their toggle: anchored at the highest
  decorative member (`FillTextPlaceholders::decorativeMemberTops`), empty
  `memberInputIds`, and NOT added to the parent's `memberContainerIds` — so
  every non-hidable container and every parent tree publishes exactly what it
  did before. A container with no locatable member at all stays omitted.

**Repeatable rows — the server-side row model (2026-11-09, container-rows plan P2)**
— a NESTED container can be marked as a row the end user repeats ("Skóre +
Soupeř" × N, a column of scorers). P2 is the model only: the editor control
+ MCP DSL `repeat` came with P3 (below), no fill +/− UI (P4), no API/MCP
`rows` (P5), no merge action (P6). With
no container marked, everything is byte/pixel-identical (all P0/P2a goldens
unchanged).

- **Data model.** `"repeat": {"max": 8, "min": 1, "default": 1}` on the ROW's
  definition, emitted only when set (`ContainerRepeat` VO, `CanvasContainer
  ::$repeat`, JS twin `normalizeRepeat` in `canvas_payload.js` — an editor
  save keeps it). Rules: integers `1 ≤ min ≤ default ≤ max ≤ 30` (min
  defaults to 1, default to min; anything else = not repeatable); the row
  must be NESTED (its parent is the flow and the bound), at most ONE
  repeatable child per parent (the first in member order wins), never inside
  another repeatable tree (v1). `CanvasContainer::collectionFromCanvas` and
  `sanitizedContainers` both enforce them by DROPPING `repeat`. A repeatable
  row may be a SINGLE text (the Výsledek columns), and a parent may hold
  nothing but its repeatable row (a list root) — every other container still
  needs 2+ members (a lone child container counts only when it is a valid
  repeatable row).
- **Expansion** (`Services/Template/RepeatableRows::expand()`, pure,
  idempotent, returns the SAME instance for every design without rows): a
  CLONE of the variant with `max` materialised rows — the
  documents' clone-first rule, never persisted (the fill page flushes
  mid-request). Steps: stamp textbox inputIds from the positional binding;
  per row clone its deep member objects (texts, decorations, image slots,
  shapes, nested children) for slots 1…max−1, translated by `k × pitch`
  (`pitch` = row extent + parent `gap` ?? the designed gap to the next item
  below ?? 0) and inserted right after the row's last member; every item
  below the row in its parent — and below the branch in each ancestor —
  moves down `(max−1) × pitch` (designed order + the footer's designed gap
  to the LAST row are kept: the engine measures a gap against the designed
  predecessor, hidden or not); slot definitions get derived ids +
  `repeatSlotOf: <rowId>`, join the parent's `memberContainerIds` after the
  row; the row gets `repeatSlots: [rowId, slot1Id, …]` (the idempotency
  marker and the hide lookup); `inputs[]` is REBUILT in textbox object order
  (the i-th visible textbox ↔ `inputs[i]` invariant holds by construction);
  cloned text / image inputs carry the template row's settings and SAMPLE —
  a new row starts from the template row's sample text (Jan).
- **Derived ids** (`RepeatableRows::slotId`): slot 0 keeps the ORIGINAL ids;
  slot k ≥ 1 = `uuid5(RepeatableRows::SLOT_ID_NAMESPACE, "<rowId>#<k>#<originalId>")`
  for member inputIds, image slots (their `images[<id>]` / placement keys
  follow), shapes, decorations and container ids. Computed only in PHP (the
  markup carries them). The namespace is a fill-state key space — never
  change it (stored versions). A MERGED row (P6, below) overrides them per
  slot with its old rows' ids (`repeat.slots`) — always read a row's real
  ids off the EXPANDED design, never re-derive them.
- **Unused rows = hidden rows.** `ResolvedInputOverrides::$rowCounts`
  (`withRowCounts()`) → `effectiveHidden()` adds the deep members of every
  slot ≥ count (`CanvasContainer::inactiveRowMemberIds`; count clamped to
  `[min, max]`, the default when absent — so an API / MCP render without
  counts shows `default` rows). An unused row wins over everything. No
  render-template or engine change: the existing hide loop + collapse rules
  (P0: hidden row ≡ absent row) do it; the canvas is the same for every
  count.
- **Where expansion happens.** Design-time readers never expand (editor, API
  listing, MCP describe/decompile, group projector, font usage). Every
  fill / render / resolve entry point does — the filler's `variantEntity()`
  (memoised; `fillInputs()` feeds the mirror loop), download / publish /
  draft controllers (resolve + render the clone, RECORD against the managed
  entity), `ApiExportRenderer`, `GroupFillRenderer`, the group fill /
  preview / upload controllers, `DocumentPageView::rekeyed` (expands FIRST,
  re-keys `repeatSlots` / `repeatSlotOf` too), `DocumentFillKeys::pageInputIds`,
  `VariantFill` (MCP), `CandidateRenderer`, `PrintPdfRenderer::renderPage`,
  `PlaceholderImageUploader`, the seeders and `ExportVersionApiView` — plus
  the BELT in `TemplateVariantImageRenderer::renderToBytes` (and the test
  fake). `RepeatableRowsEntryPointsTest` scans `src/` for every renderer /
  resolver call site: it expands, or it is listed with the chokepoint it
  delegates to — a new call site fails until reviewed.
- **Fill state.** `rowCounts[<rowId>]` next to the value maps: a writable
  Live prop on the single page (seeded with the defaults, normalised —
  clamped ints, unknown ids dropped — in `PostHydrate`), plain hidden fields
  on the group / document pages (`data-row-count-mirror`,
  `input->group-fill#changed`), parsed by `FillFormRequestParser::parseRowCounts`
  / `RepeatableRows::normalizeCounts`. Row values live in the EXISTING maps
  under the derived ids. State hash: an `R:<rowId>=<count>` group after
  `S:` in BOTH `fillStateHash()` and `fill_state_hash.js`, present only for
  designs with rows (every existing hash unchanged). Overlay:
  `layoutData().repeatRows` (row id → `{min, max, default, slots: [deep
  member ids per slot]}`, only when present) + the mirror →
  `_containerHiddenIds` hides the unused slots like the render. Echo: a tree
  holding a repeatable row is never "clean" (`EchoCapableTextInputs`) — its
  texts settle-render until P4 teaches the painters the row hides.
- **Versions.** `ExportFillValues::$rows` (`withRows()`), emitted only when
  non-empty — existing canonical forms and dedup hashes unchanged (pinned in
  `ExportFillValuesTest`). The seeders expand and return `rowCounts`
  clamped to the CURRENT limits (defaults for a version without counts).
- **Groups:** ONE shared count per row for every dimension (shared ids —
  group sync keeps `repeat` identical). "Can add a row":
  `RepeatableRows::canAddRow($members, $rowId, $count)` — below `max` AND
  within every member's `designedCapacity()` (the SMALLEST dimension
  decides). Capacity is the largest count whose root neither exceeds its
  `maxHeight` nor runs past the page bottom on DESIGNED geometry
  (`DesignedContainerFlow`, a PHP twin of the engine without text growth,
  parity-pinned against the node harness) — the server's estimate for P4's
  gate and P3's "fits N" prefill; the fill page measures real wraps.
- **Documents:** rows are PER PAGE — the row container id and every derived
  id are fill keys (`pageInputIds`), `valuesForPage` translates `rowCounts`;
  a repeatable row's members are never bindable to a shared field
  (`TemplateDocumentRules::isBindable`, the field picker filters them).
- **User-movable offsets (M2, shipped):** expansion happens BEFORE anything
  in `buildCanvasJson`, so the offset bake there sees the materialised rows;
  rows are nested (never movable themselves), a moved top-level parent
  carries every slot (`ElementOffsetsEntryPointsTest`). The bake runs before
  the template's layout, so a moved root anchors phase A at its new place,
  collision-pushes the lower x-overlapping roots and can overflow like any
  designed position (`ElementOffsetsRenderTest`). Hash order: `T H F S R O`.
  Full contract: templates-data-model.md "User-moved elements".
- **P4 (shipped 2026-11-09):** the fill pages still render every
  materialised slot, but show only the active rows and give them controls —
  see "Repeatable rows — the fill UI" below. The echo guard is gone.
- **Echo (P4):** a tree holding a row is judged like any other tree
  (`EchoCapableTextInputs` no longer poisons it); both echo payloads carry
  `repeatRows` (only for designs with rows) and the painters hide the slots
  beyond the `rowCounts` mirror (`fill_rows.js unusedRowMemberIds`) — the
  render's hide set, so hidden row ≡ absent row holds on the echo too.
- Tests: `RepeatableRowsTest` (expansion, ids, inputs order with a
  design-hidden textbox + rows mid-`objects[]`, hides, validation),
  `ContainerRowsLayoutTest` (node engine: 1…max rows ≡ the hand-numbered
  designs; designed-flow parity; capacity + the group gate),
  `ContainerRowsRenderTest` (Gotenberg: 5 / 3 repeated Turnaj rows ≡ the prod
  hand design; scorers ≡ hand columns), `RepeatableRowsFillTest` (single /
  group / document pages, hash parity, versions, stored design untouched),
  `RepeatableRowsEntryPointsTest`.

**Repeatable rows — the fill UI (2026-11-09, plan P4)** — single, group and
document pages; API / MCP / mfkfm `rows` are P5, the merge action P6.

- **Payload** — `Services/SocialNetwork/FillRepeatableRows::forVariants()`
  → `data-fill-rows` on the `.fill-popovers` panel (only with rows): per row
  `{min, max, default, count, capacity, slots, roles, pristine}`. `roles` =
  for every id of the designed row's TREE (row container, nested containers,
  members) its id in each slot, matched POSITIONALLY over the slot trees'
  walk (container, own members, children) — so it is right in fill-key space
  on the document page (the caller passes the re-keyed clone) and nothing is
  derived in JS. `pristine` = the template row's sample per text role.
  `capacity` = `designedCapacity`, the SMALLEST member on a group.
  `slotIndex()` (id → row / role / slot) feeds the panel order + labels.
- **Row action = slot permutation** (`assets/controllers/fill_rows.js`,
  pure): `plan(row, count, action, slot)` → new count + target ← source
  slot (null = pristine); `applyPlan` rewrites the fill-history state
  `{fields, images}` GENERICALLY: every named field whose bracket segment is
  a slot id takes the same role's value from the source slot (texts, fonts,
  member / container hides, shape colours …), every picture-state entry
  keyed by a slot id moves too (single page per-slot fields, group pictures
  + per-dimension placements). Remove row i = rows i+1… shift up, the freed
  last slot resets to pristine (sample text, designed font, shown, no
  picture, neutral placement — `pristineField` / `pristineImageState`); ↑ /
  ↓ = swap; add = count + 1 only (the slot is pristine because removing
  always resets it). Applied by `FillHistory#transact` through the restore
  path (each field gets its `input` / `change`, editors re-sync) = ONE undo
  step. Pinned by `FillRowActionsTest` (node harness
  `tests/Fixtures/containers/fill-rows-harness.cjs` on the real payload).
- **Limits**: "−" disabled at `min`, ↑ / ↓ at the ends; "+" disabled
  (`aria-disabled` + title + an inline reason under it) at `max` ("Víc
  řádků šablona nedovoluje") or when one more row would overflow: the
  overlay re-runs `_layoutSurface(…, probe)` with count + 1 on EVERY surface
  carrying the row (real measured heights; the group's smallest size
  decides; a document row lives on one page) and blocks when the overflow
  grows by > 0.5 px over the current one. The designed `capacity` is only
  the fallback when nothing can be measured. The server still clamps every
  posted count to `[min, max]`.
- **Only active rows show**: `_syncRows` (after every layout pass) puts
  `is-row-inactive` on every panel child whose `data-inputid` /
  `data-section-id` is an inactive slot id (cards, hide toggles, sheet
  sections — CSS `display: none !important` beats every presentation),
  reposition hides inactive boxes, `_sheetFrame` ignores them, a popover of
  a row that just went inactive closes, the sheet head counts the active
  fields.
- **Sheet** (`FillContainerSheets`, expanded variant): a slot section
  carries `row` + `slot` (rendered "Řádek n" with ↑ / ↓ / −), a `rowAdd`
  entry follows the row's last slot ("+ Přidat řádek"), `rows` lists the
  sheet's rows. Hidable row toggles are named per row ("Zápas · řádek 2",
  `FillContainerHides`). Focus after an action: the new row's first field /
  the moved row's same button / the add button.
- **Canvas chip** — one "+ Řádek" pill per row per surface
  (`data-row-chip`, after the container box), placed under the LAST ACTIVE
  slot's union frame, shown only while "+" is allowed (and with the areas
  on, not in Náhled); a click adds the row and opens the sheet at it. No
  canvas "−": which row to remove is a sheet decision (reorder / remove sit
  next to the values).
- **"Všechna pole"**: `arrange_fill_fields(order, rows)` keeps a row's
  fields together row by row where the row's earliest field ranks, each
  slot in its designed row's order (`FillFieldOrder::apply` `$rowSlots`);
  cards get a "Řádek n" badge (JS, hidden in the sheet).
- **Versions**: labels name the row ("Soupeř · řádek 2",
  `SummarizeExportVersion::textLabels` on the EXPANDED variants) and texts
  of unused rows (slot ≥ the stored count) are left out (`rowSlots`).
  Counts round-trip through the seeders (P2).

**Repeatable rows — the admin editor + MCP DSL (2026-11-09, plan P3)** —
how a designer marks a row; the fill +/− UI is P4, API `rows` P5, the merge
action P6.

- **Authoring** (`canvas_container_controller.js`): the NESTED container's ⚙
  popover has "Opakovatelný řádek" + Max. řádků / Výchozí počet / Min. počet.
  Ticking prefills max with how many rows FIT (the smallest size in a group,
  capped at 30), min = default = 1. Invalid numbers (not `1 ≤ min ≤ default ≤
  max ≤ 30`) show an inline error and are NOT written; each field `change` is
  one undo step (containers ride history). On a container that may not be a
  row the box is disabled with the reason (`repeatBlockReason` in
  `canvas_payload.js`: top-level / a second row in the parent / inside a row /
  holding a row). A SINGLE-text row is authored from the text's element
  popover: "Opakovat jako řádek" (`makeActiveRow`) wraps the member into a new
  nested 1-item container marked `repeat` inside its current container (the
  Výsledek scorer columns; "Vytvořit kontejner" needs 2+ items). Unticking a
  1-item row dissolves it (its text goes back into the parent's flow).
- **Canvas chrome** (DOM in the zone layer, never on the bitmap): the row zone
  says "Řádek ×max · výchozí N" (red "· vejde se jen K" when max does not fit);
  dashed ghost outlines of rows 2…max at the PITCH (stronger below `default`,
  red with "nevejde se" past what fits); a red line at the bound the rows run
  into (root top + maxHeight, or the page bottom − spaceAfter); the
  Kontejnery panel row gets "↻ ×max". The zones / panel / 1-item rows honour
  the same minimum as the sanitizer (`_minItems`: 1 for a row or a parent
  holding a row).
- **Pitch + fit** (`assets/controllers/container_rows.js`, pure, run on POJOs
  so it never moves live objects): gap after the row = parent's uniform `gap`,
  else the DESIGNED gap from the row's extent to the nearest item below it in
  the parent, else 0; pitch = the row's FLOW height (the engine ends a flow at
  its last item — Turnaj "Soupeř" ends above the taller "Skóre": 44.64, not the
  50.85 extent) + that gap; fits = largest n with `contentBottom + extra +
  (n−1)·pitch ≤ limit` (`extra` = the root's other rows at their default).
  Pinned against `RepeatableRows::designedCapacity` by
  `tests/Golden/ContainerRowsEditorGeometryTest` (node harness
  `rows-editor-harness.cjs`: both fixtures, uniform / designed gaps, a footer,
  a short page).
- **Structure rules live** — `applyRepeatRules` (`canvas_payload.js`, shared
  with `sanitizedContainers`) runs in `_dropDegenerate` after every structural
  edit, so dissolving a parent / re-parenting a row to top-level / nesting a
  second row drops `repeat` at once (undo restores it). ⧉ duplicate: the
  duplicated container itself never keeps `repeat` (its copy is a sibling in
  the same parent); rows INSIDE a duplicated tree keep theirs; a duplicated
  1-item row's copy joins the parent as a plain item. × dissolve of a row
  promotes its members (and drops the row).
- **Group editor**: `repeat` is METADATA copied absolutely to every size —
  in `_syncContainers` (multi-edit targets, with hidable/name) AND by
  `GroupSync._syncRepeat` to EVERY size carrying that container regardless of
  the multi-edit switches (Jan: ONE shared row count). The ⚙ popover lists
  "vejde se" per size through `canvas.wboostGroupSurfaces()` (published by
  `group_editor_controller`, shadows measured with the same POJO run) and
  warns with the sizes that cannot fit max; the smallest decides.
- **MCP DSL**: `repeat: {max, min?, default?}` on a container (parser
  `REPEAT_KEYS`, strict numbers; a 1-item container is accepted only with
  `repeat`, a parent holding only its row too), compiled / decompiled
  verbatim (`DesignCompiler::applyRepeatRules` ≡ the JS, then the relaxed
  fixpoint). Lint ERRORS `repeat_not_nested`, `repeat_multiple_in_parent`,
  `repeat_inside_repeat` (set_design would silently lose the `repeat`);
  WARNING `repeat_max_overflows` (the linter's flow estimate: root flow +
  (max−1) × (row flow + gap) vs maxHeight / page, message says how many fit).
  `describe_variant` containers gain `repeat` + `fitsRows`
  (`designedCapacity`, within [min, max]); the REST listing has them too
  since P5 (see api-templates.md "Repeatable rows over the API").
- **P5–P6 notes**: the editor never materialises slots, so no clone can leak into
  a save; the editor's `fits` is unclamped (prefill), the server's
  `designedCapacity` is clamped to [min, max].

**Repeatable rows — "Sloučit do opakovaného řádku" (2026-11-09, plan P6)** —
converts EXISTING hand-numbered copies of a row into one repeatable row,
ONLY by this explicit editor action (Jan's decision 8: nothing automatic),
keeping the old rows' ids alive so saved exports, drafts, API callers, mfkfm
and documents keep working. The real cases: "Výsledky turnaje" (five nested
"Skóre N + Soupeř N" rows) and the "Výsledek" group (single "D/H - Střelec
1–4" texts per column, two sizes, versions in use).

- **Legacy-id contract** (`repeat.slots`, `ContainerRepeat::$slots`, JS
  `normalizeRepeatSlots`): `slots[k−1]` maps every id of the TEMPLATE row's
  tree (member inputIds AND container ids — the row container itself in the
  `containers` shape) to the id row k+1 had before the merge:
  `"repeat": {"max": 6, "min": 1, "default": 4, "slots": [{"<skóre1>":
  "<skóre2>", "<soupeř1>": "<soupeř2>", "<row1>": "<row2>"}, …]}`.
  `RepeatableRows::expandCanvas` gives slot k those ids instead of the uuid5
  (objects, slot container ids + member lists, cloned inputs) — only ids of
  the row's own tree, never an id the design already uses, never one id for
  two slots (`legacyIdMaps`: a collision falls back to the derived id), and
  slots ≥ `max` are not materialised (their old values are then ignored —
  the ⚙ popover warns when max < merged rows). An entry may be partial (the
  rest of that slot derives). Everything downstream reads ids off the
  expanded design (fill pages, resolvers, seeders, documents' fill keys,
  P5's `ApiRepeatableRows::describe`), so nothing else knows about `slots`.
  Emitted only when set: `ContainerRepeat::toArray()` stays the LIMITS view
  (layoutData, describe_variant, API); `toStoredArray()` adds `slots` for
  writers of the design (MCP compiler, decompiled DSL). Kept verbatim through
  every editor save (`normalizeRepeat`), number edits in ⚙, group sync
  (`repeat` copied whole) and the projector (unknown keys kept); ⧉ duplicate
  strips it from the copy (the copy's members have new ids).
- **Row-count inference** (`RepeatableRows::inferredCounts` /
  `inferredCountsFor`): a fill WITHOUT a count for a row — a pre-merge export
  version, an API / MCP body without `rows` — that addresses slot k ≥ 1 (any
  deep member id or the slot container id) shows `max(default, k+1)` rows,
  clamped. Applied by `ExportVersionSeeder` (single + group; documents and
  the export-history API go through it), `ApiRepeatableRows::apply` (render
  AND the recorded count agree; a body's explicit `rows` win), MCP
  `VariantFill::texts`. NEVER on web fill posts (they carry every slot's
  mirror and always the count). So an old version restores all its rows even
  after the designer lowered `default`.
- **The action** (`assets/controllers/container_row_merge.js`, pure +
  dependency-free: the editor, every group shadow and the PHP suite's node
  harness run the same code): multi-select ONE element per row (or the
  single texts of a column) → the "Sloučit do opakovaného řádku" button in
  the multi-select bar (`mergeSelectionIntoRow`; never `disabled` — dimmed,
  and a click on a non-mergeable selection toasts the reason). Two shapes:
  `containers` (sibling nested rows of one parent; row 1's container becomes
  the row) and `texts` (direct members of one container; row 1's element is
  wrapped in a NEW nested 1-item row, its id minted once and shared by every
  size). Row 1 = the topmost; it keeps its ids, settings, sample and z-order;
  rows 2…N leave the design (objects, inputs, definitions); everything
  designed below the rows in the parent and in each ancestor moves UP by the
  removed height, so the server's expansion (which pushes it down again)
  reproduces the drawn geometry. `repeat = {max: max(N, what fits — the
  smallest size), min 1, default N, slots}`, then the row's ⚙ opens.
- **Refused, with the reason**: < 2 rows; elements of ONE row; rows in
  different containers; a mix of rows and single elements; rows not
  consecutive in the parent's flow; a parent WITHOUT a uniform `gap`
  (designed gaps would not give the drawn pitch — set the gap first); a parent
  that already has a repeatable row; rows inside / holding a repeatable row;
  structural difference (member count / kinds / order, nested groups) or a
  HARD property difference — anything that changes pixels or value semantics
  (font, size, colour, align, line height, rich vs plain, lists, uppercase,
  hidable, locked, picture source, slot permissions, container gap / hide).
  SOFT differences are listed in a confirm and row 1's wins: geometry (left /
  relative top / box size beyond 0.5 px — Turnaj "Skóre 3" is 41.77 px
  narrower, Výsledek H-Střelec 2–4 sit 1.85 px right), max length, font /
  colour allowlists, gallery folders, user-move allowance. Names, samples and
  descriptions are expected to differ and are not compared (the merged rows
  show row 1's sample — Jan's decision 6). Z-order: the expansion paints the
  rows right above row 1, not where the copies sat (identical unless a copy
  overlapped another element).
- **One undo step**: the removals run under `canvas.wboostHistoryBatch`
  (`canvas_history_controller` skips its per-event snapshot); the closing
  `object:modified` snapshots once. Group editor: the SAME plan (validated
  per size — same mode, count, slots, else refused naming the size) is
  applied to every shadow regardless of the multi-edit switches, then
  `canvas.wboostGroupShadowsChanged(ids)` rebaselines GroupSync (so the edit
  pass does not move the shadows a second time), marks the sizes dirty and
  pushes ONE group history point; `wboostGroupSurfaces().hydrated` gates it
  (all sizes or none).
- **Hash / dedup**: see templates-export-versioning.md "Merged rows".
- Tests: `RepeatableRowsLegacySlotsTest` (expansion, collisions, inference,
  VO), `ContainerRowMergeTest` (the REAL module via
  `tests/Fixtures/containers/row-merge-harness.cjs` + `RowMergeFixtures`:
  structure, old ids after expansion, engine parity at N and cut to 3,
  version restore single + group incl. a lowered default, the hash contract,
  MCP, refusals), `ContainerRowMergeRenderTest` (Gotenberg: merged ≡ hand
  design with the old fill, Turnaj 5 / 3 rows, Výsledek with a hidden
  scorer), MCP `DslParserTest` / `DesignCompilerTest` /
  `DesignDecompilerTest` (slots round-trip).
