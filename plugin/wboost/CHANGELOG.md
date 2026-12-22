# Changelog — wboost plugin and skill

The skill is a copy on your machine; the MCP tools update on the server with
every deploy. When the server is newer than your skill, Claude tells you once
per session how to update (see the README). Versions follow `x.y.z`: a new or
changed tool or parameter is at least a minor bump.

## 0.24.0 — 2026-12-22

**Movable elements may leave the canvas.**

Changed parameters
- `set_design` / `preview_design` `userMove` takes `offCanvas` (default `true`):
  the user may move the element over the canvas edge, completely off if they
  want. `false` keeps it on the artwork.

Changed behaviour
- A `null` limit in `userMove` now reaches past the canvas edge, for existing
  templates too. A container the user moved below the bottom edge is no
  `container_overflow` any more.
- `describe_variant` lists `movableElements[].offCanvas`.

## 0.23.1 — 2026-12-21

**Publishing to Instagram and Facebook.**

Skill
- Every account can now publish a filled template to the project's Instagram
  account or Facebook Page. It happens on the web fill page; there is no MCP
  tool, so Claude gives the user the link instead of trying.

## 0.23.0 — 2026-12-15

**Overlapping bars behind a text.**

Changed parameters
- `set_design` text `background.gap` may be negative (canvas px): the bars
  overlap and the lines move closer together. The bars are painted under all
  the glyphs, so an overlap never covers text.

## 0.22.1 — 2026-12-10

**Clients only fill and export.**

Changed behaviour
- A client account (no role, even as the project's owner) no longer uploads
  fonts (`upload_font`), creates calendars (`manage_calendar` create) or runs an
  AI scan (`scan_design`) — like designing templates, these need the designer
  role and owning the project (or an admin). A client still fills, exports and
  uploads pictures; in a calendar it gets the client role (content + export).

## 0.22.0 — 2026-12-10

**Locked elements and tapered lines in calendars.**

Changed parameters
- `set_calendar_layout` `boxes`: a new field `locked` (`true` / `false`) — the
  designer's padlock from step 3 (any element or own layer, first frame
  only). The editor's canvas ignores a locked element; print and the tools are
  not affected. Keep a lock the designer set.
- Own `line` layers: `stroke.profile` `uniform` (default) | `both` | `start` |
  `end` — a solid line that tapers to a point over its full length (start =
  left / top), `width` its thickest part. Dashed / dotted lines draw even.

Reference
- `references/calendars.md` now also lists `lines.last`, `cal.numBg` and the
  icon-zone keys `cal.iconGap`, `iconPack`, `iconValign`, `iconFit`
  (`iconCellW` `null` = automatic).

## 0.21.0 — 2026-12-10

**Recolourable gradient shapes.**

Changed behaviour
- A `shape` with a `userColor` block and a GRADIENT `fill` is now offered in
  `describe_variant` `shapeInputs[]` (before, its fill dropped out). A
  `shapeColors` pick replaces the colour of every gradient stop and each stop
  keeps its own opacity, so a colour → transparent fade stays a fade in the
  new colour; a gradient of several visible colours becomes one colour.
  `defaultColor` is the gradient's most opaque stop.

Reference
- `references/design.md` and `references/filling.md` say so.

## 0.20.0 — 2026-12-10

**Long photo captions in calendars.**

Changed parameters and behaviour
- `update_calendar_content` `pageCaptions` `text`: up to **500** characters
  (was 80); a `\n` is a line break and prints as one.
- A caption too long for its box is drawn smaller (down to 62 % of its type
  size), and what still does not fit ends with „…“ — it never runs onto the
  photo. The page then carries the new warning `caption` („Popisek se do
  rámečku nevejde“) in `render_calendar_page` / `get_calendar` warnings.
- New layout style `cap.hug` (`false` by default): `true` shrinks the caption's
  background plate to its text, at the aligned edge of the box.

## 0.19.0 — 2026-12-10

**A background behind a text („Pozadí textu“).**

New in the design DSL
- `text.background: {fill, padding?, width?, gap?, height?, userColor?}` — a
  coloured background behind the text's lines that grows with the text:
  `width` `"line"` (each line its own bar), `"longest"` (all as wide as the
  longest line; with `gap: 0` one block) or `"box"` (the element's width);
  `padding` per side or one number, `gap` between the bars, `height` a fixed
  height (overflow clipped), `fill` a colour or a gradient. `userColor`
  lets the user recolour it: it appears as a colour field with id
  `<textInputId>:bg` and `target: "background"` (fill values `shapeColors`).

## 0.18.1 — 2026-12-10

**Templates are designed by designers only.**

Changed behaviour
- Creating and designing a template (`create_template`, `set_design`,
  `preview_design`, `set_print_setup`) needs the designer role and owning the
  project, or an admin account. A client account — no role, even when it is
  the project's owner — fills and exports only.
- `create_template` refuses such an account with the new code
  `designer_only`.

## 0.18.0 — 2026-11-24

**„Minimální výška“ in the design DSL (templates).**

New parameters and behaviour
- A `container` element takes `minHeight` (px, 0 / null = none): a visible
  container takes at least that much from its first item's top, so what
  follows it — the parent's next item, a container attached below — starts
  no higher (e.g. a block under few repeatable rows stays clear of a logo).
  Never a bound; a hidden container takes no space.
- New lint warning `min_height_exceeds_max`; the overflow and
  `repeat_max_overflows` estimates apply the floor.
- `describe_variant` `containers[].minHeight`.

## 0.17.1 — 2026-11-24

**The calendar AI scan builds own layers.**

Changed behaviour (no new parameter)
- `scan_design` on a calendar proposes the page's stripes, frames, dividing
  lines, circles and extra picture places (a second logo, a partner strip) as
  own layers with ids `scan_<name>` in `layout.layers`.
- `result.pictures[]` may hold a slot `scan_<name>`: an empty picture layer.
  After `apply`, upload the picture with `upload_calendar_asset` (kind
  `image`) and set it with `set_calendar_layout`
  `layers: {"scan_<name>": {"asset": id}}`.
- `apply` keeps every own layer the calendar already has and replaces the
  `scan_…` layers an earlier scan added.

## 0.17.0 — 2026-11-24

**„Navázat pod“ in the design DSL (templates).**

New parameters and behaviour
- A top-level `container` element takes `follows: {"container": "<id>",
  "gap": 20}`: it starts `gap` px below that top-level container's ACTUAL
  content bottom and moves up and down with it — a footer right after
  repeatable rows. `gap` is optional (the target's uniform `gap`, else 20);
  either end of a link may hold a single member.
- New lint errors `follows_unknown_container`, `follows_nested`,
  `follows_cycle`; `repeat_max_overflows` counts containers attached below
  the rows' root.
- `describe_variant` `containers[].follows` (`{containerId, gap}` or null).

## 0.16.0 — 2026-11-24

**Own layers on chosen pages, „Prázdná strana“ (desk calendars).**

New parameters and behaviour
- `set_calendar_layout` `layers[id].pages`: `"weeks"` (default, every week
  page), `"all"` (also the cover, the special pages and the back) or a list
  of page keys (`"cover"`, `"w23"`, `"sp:<id>"`, `"back"`…; a key without a
  page this year is kept with a note); `except`: page keys that hide a
  `"weeks"` / `"all"` layer. On the cover, back and special pages a layer
  below every built-in element in `order` is drawn under the page's content,
  the others above it.
- `update_calendar_content` `specialPages` takes kind `"blank"` — a page with
  no content of its own, for own layers.
- `manage_calendar` `import_layout` drops the source's `sp:<id>` page keys
  that are not special pages of the target.

## 0.15.0 — 2026-11-24

**Own layers in desk calendars (Vlastní vrstvy).**

New parameters and behaviour
- `set_calendar_layout` takes `layers`: `{"<id>": item | null}` — a new id
  adds a rectangle (`radius` > 0 = rounded), an ellipse, a line or a picture
  (an `image` upload) on top of the stack, an existing id changes it (`fill` /
  `stroke` merge), `null` removes it. Own layers are drawn on every week page,
  placed by `boxes["u:<id>"]` (also `hidden`) and stacked with the built-ins
  in `order` as `u:<id>`; strokes sit inside the box, a palette colour prints
  with its exact CMYK. New refusals `invalid_layer`, `unknown_layer`,
  `too_many_layers`. `get_calendar` returns them in `layout.layers`; a preset
  `reset` keeps them, `import_layout` takes the source's.

## 0.14.0 — 2026-11-24

**Photo adjustments in designs (Styl vrstvy › Úpravy obrázku).**

New parameters and behaviour
- `set_design` `image` elements and picture `background` elements take
  `adjust: {brightness, contrast, saturation, hue, grayscale, blur}` — whole
  numbers in Photoshop-like units (−100…100, hue −180…180°, blur 0…100,
  grayscale a flag). A fillable slot applies them to the user's picture too.
  `get_design` reads them back (other Fabric filters are still reported as a
  loss).

## 0.13.0 — 2026-11-24

**Rounded corners and a border for images (Styl vrstvy).**

New parameters and behaviour
- `set_design` `image` elements take `cornerRadius` (canvas px) and
  `border: {color, width}` (an inside border, canvas px). Both follow the
  image's visible frame — for a fillable placeholder that is the slot's
  frame, so they stay as designed whatever picture the user puts in.
  `get_design` reads them back; the group editor scales them with each size.

## 0.12.0 — 2026-11-24

**Shadows and glows in designs (Styl vrstvy).**

New parameters and behaviour
- `set_design` `text`, `image` and `shape` elements take `shadow`:
  `{kind: dropShadow|outerGlow, color, opacity, angle, distance, size}` —
  Photoshop's Vržený stín (light angle in degrees, distance and size in canvas
  px, opacity a fraction) or Vnější záře (no angle / distance). One per
  element. A filled placeholder keeps it for the user's picture; the group
  editor scales it with each size. `get_design` reads it back (it used to be
  reported as a loss).
- `blend` on a `background` is documented as a no-op (the background is
  always the bottom layer).

## 0.11.0 — 2026-11-24

**Blend modes in designs (Styl vrstvy).**

New parameters and behaviour
- `set_design` `text`, `image`, `shape` and `background` elements take `blend`:
  Photoshop's Režim prolnutí as a CSS `mix-blend-mode` name — `normal`,
  `darken`, `multiply`, `color-burn`, `lighten`, `screen`, `color-dodge`,
  `overlay`, `soft-light`, `hard-light`, `difference`, `exclusion`, `hue`,
  `saturation`, `color`, `luminosity`. A filled placeholder keeps it for the
  user's picture. `get_design` reads it back.
- The `background` element takes `opacity` (a fraction 0…1), like the others.

## 0.10.0 — 2026-11-24

**Turned and mirrored calendar photos** (no new tool or parameter; the crop of a
photo changed).

New parameters and behaviour
- `update_calendar_content`: the crop of a photo (`pagePhotos`, and `photo` of
  `pageContent` cover / `sp:intro` / `sp:contacts`) is `{asset, zoom 1–5, px,
  py, rotate?, flip?}` — `zoom` now up to 5 (was 3), optional `rotate`
  −180…180° (the photo is drawn larger so it still covers its frame) and
  `flip: true` (mirrored horizontally). Omit both when 0 / not mirrored;
  `flip: false` is refused. Items without them read as before.

## 0.9.0 — 2026-11-24

**Multilingual calendars.**

New parameters and behaviour
- `manage_calendar` `create` / `configure` take `languages`: the extra languages
  of the printed month / weekday / week-number names — any of `sk`, `pl`, `de`,
  `en`; Czech is always printed first; `[]` = Czech only. Printed in the fixed
  order cs, sk, pl, de, en („LEDEN / STYCZEŃ / JANUARY 2027“); a week across two
  months gets a two-line month header. `get_calendar` and every
  `manage_calendar` answer return `languages`. Reason code `unknown_language`.
- `set_calendar_layout` `styles.cal.dayFormat` takes `auto` (the default of new
  layouts): full weekday names where they fit the row, else short ones.
- New page warnings `dayNames` (the weekday names do not fit the row) and
  `month` (a multilingual month header needs more room than its frame).

## 0.8.0 — 2026-11-24

**Inner shadow and glows for calendar pictures** (no new tool or parameter).

New parameters and behaviour
- The effect lists of the calendar pictures (`set_calendar_layout` styles
  `photo / logo / head.bg / bg / specialPhoto .effects`, content `pageEffects`)
  take three more kinds: `innerShadow` (Vnitřní stín — the keys of a
  `dropShadow`, inside the picture, `spread` = choke), `outerGlow` (Vnější
  záře) and `innerGlow` (Vnitřní záře) — `{on, blend, opacity, color, spread,
  size}`. Stacking bottom → top: drop shadows, outer glows, the picture,
  gradients, inner glows, inner shadows.

## 0.7.0 — 2026-11-24

**A page's own layer effects** (no new tool; a new content collection).

New parameters and behaviour
- `update_calendar_content` collection `pageEffects` (designer only, id = page
  key): `{photo, logo, head, bg}`, each `null` (the picture follows the
  layout's effect list) or a full effect list that REPLACES the style's list on
  that page (`[]` = no effects there). `photo` is the week photo, on the cover /
  intro / contacts page that page's photo. Listed in „Upraveno“ and removed by
  „Vrátit na styl“ like the other page overrides.

## 0.6.0 — 2026-11-24

**Layer effects on calendar pictures** (no new tool or parameter; the calendar
layout styles changed).

New parameters and behaviour
- `set_calendar_layout` `styles`: every picture of a calendar takes a list of
  Photoshop-like layer effects — `photo.effects` (the week photo),
  `logo.effects` (the logo, also on the cover and back), `head.bg.effects` /
  `bg.effects` (the header / background picture, a page's own one too) and
  `specialPhoto.effects` (the photos of the cover, intro and contacts pages).
  Kinds: `dropShadow` (Vržený stín: blend, opacity, color, light angle,
  distance, spread, size) and `gradient` (Překrytí přechodem, several per
  picture: blend, opacity, type linear / radial / reflected, angle, scale,
  centre x / y, stops). 16 blend modes — the ones a PDF keeps; a wrong kind,
  key or blend is refused with `invalid_effect`.
- `styles.photo.shadow` is gone: a stored shadow became the first drop shadow
  of `photo.effects`; sending `photo.shadow` is refused with a pointer to the
  new key.

## 0.5.4 — 2026-11-14

**Control characters are refused** (no new tool or parameter).

New parameters and behaviour
- `preview_design` / `set_design`: no string or key of a design document may
  hold a control character other than a line break or a tab (U+0000–U+001F,
  U+007F–U+009F). The call answers `rendered` / `saved: false` with issues of
  `stage: "parse"`, `code: "invalid_value"` naming the path and the character
  (e.g. `U+000B`, the vertical tab of text pasted from an office document).
  Such a design used to fail on save.
- `render_variant` / `export_variant` / `export_document` (and
  `document_history` "save_draft"): a fill value or key holding U+0000 is
  refused with `invalid_value`, naming the path — before, the export was
  delivered but missing from the export history. Other control characters in
  a fill are still accepted.

Skill
- `references/design.md` (the DSL in brief) and `references/filling.md` (text
  values, the refusal table) document both rules.

## 0.5.3 — 2026-11-13

**AI scan of a calendar page — smaller pictures, restore order** (`scan_design`;
no new tool or parameter).
- A calendar page must be at least **640 × 280 px** (longer × shorter side;
  the rule was "shorter side ≥ 300 px" and refused a 640 × 299 px page by one
  pixel). Templates stay at 600 px on the shorter side.
- Several scans applied to one calendar are restored in reverse order: only
  the scan applied last can be restored — `result` says so in
  `applied.restorable` / `applied.superseded`, an earlier scan answers
  `wrong_state`. Restoring the last one brings back the earlier scan's layout,
  and that scan's own `restore` works again.

## 0.5.2 — 2026-11-13

**AI scan — 14-day calendars** (`scan_design`; no new tool or parameter).
- `kind: "calendar"` takes a 14-day calendar (`type: "fortnight"`) too: the
  proposal is its two-sided layout — a week column on each side of the photo
  (the skill said 14-day calendars cannot be scanned).
- Scan a two-week page for a 14-day calendar and a one-week page for a 7-day
  one. When they disagree the result's `notes` say so
  (`fortnight_left_half`, `week_page_on_fortnight`) and only one week of the
  picture is used.

## 0.5.1 — 2026-11-13

**AI scan — corrected limits** (`scan_design`; no new tool or parameter).
- The shorter side of the picture must be at least 600 px for a template and
  at least **300 px for a calendar page** (the skill said 600 px for both).
- A PDF is accepted as the picture: its first page is scanned.
- A repeated `apply` of a calendar scan (`created: false`) reports in
  `unfilledPictures` how many of the scan's picture places are empty in the
  calendar now — it used to answer 0.

## 0.5.0 — 2026-11-13

**Letter spacing in the design DSL.**
- A `text` element takes `letterSpacing`: tracking in thousandths of an em,
  added after every character (`50` = 0.05 em; −200 … 1000; default 0). It is
  em-relative, so it survives a change of `size`.
- `get_design` returns it for a text that has it (no more `style_dropped`
  loss for letter spacing), the linter counts it when it estimates wrapped
  lines, and the AI scan's "refit" keeps it.

## 0.4.0 — 2026-11-13

**AI scan for desk calendars** (`scan_design`, scope `ai:scan`).
- `start` takes `kind: "calendar"` + `calendarId` (a 7-day calendar of the
  project): a picture of one calendar page becomes a proposed **layout** —
  where the photo, the day rows, the header, the month and the logo sit,
  colours, fonts chosen from the project. A project font is not required.
- `result` of a calendar scan: `layout`, `preset`, `recognised[]`,
  `featuresOffered[]`, `pictures[]`, `fonts[]`, `notExpressible[]`, `notes[]`.
- `apply` takes `features[]` (switches to turn on) and saves the layout into
  the calendar at once; the previous layout is kept until `restoreUntil`.
- `restore` (new behaviour, parameter `confirm`) puts the previous layout,
  layout choice and switches back; `layout_changed` without `confirm: true`
  when the layout was edited since.
- `status` / `list` rows carry `calendarId`.

## 0.3.0 — 2026-11-12

Everything the server learned since 0.2.0 (2026-08-07), now taught by the skill.

**New tools**
- Desk calendars (Kalendáře), scopes `calendars:read` / `calendars:write`:
  `list_calendars`, `get_calendar`, `render_calendar_page`, `manage_calendar`
  (create, configure, finish, client link, import a layout, PDF export
  `print` / `print_cmyk` / `approval` + `export_status`),
  `set_calendar_layout`, `upload_calendar_asset`, `update_calendar_content`.
- Multi-page documents: `export_document` (screen PDF, print PDF, PNG ZIP),
  `document_history` (list, reload, rename, pin, save a draft),
  `manage_document` (create, rename, set pages, add / duplicate a page, shared
  fields, print setup).
- `upload_font` — TTF / OTF / WOFF; a variable font becomes one face per cut.
- `set_print_setup` — bleed (0–10 mm) and crop marks of a standalone print variant.
- `create_template` — a new, empty standalone template with its first variant.
- `scan_design` (scope `ai:scan`, a paid per-project feature) — a picture of a
  finished design becomes an editable template proposal, then a template.

**New parameters and behaviour**
- `export_variant` `format: "pdf"` — the PDF/X-1a CMYK print PDF of an mm / cm variant.
- `render_variant` / `export_variant`: `shapeColors` (recolourable shapes),
  `rows` (repeatable rows), `offsets` (elements the designer lets the user move);
  hiding a whole container with `{"hide": true}`.
- `export_variant` / `export_document`: `allowUnfilled` — grey stand-in pictures
  left by an AI scan refuse the export unless the user wants them.
- `get_context` / `list_calendars`: `skillVersion` — the version check; the
  answer's `skill` says whether this skill is current and how to update.
- Design DSL: vector shapes with multi-stop gradients, `userColor`
  (recolourable shapes), `opacity` on texts and images, `mirror`,
  `userMove`, repeatable rows (`repeat`), image slots inside containers,
  `allowedFonts` / `fontChoice` / `allowedColors`, the `background` element
  (the "Pozadí" layer), dotted / dashed lines.

**Skill**
- Restructured: a short `SKILL.md` with the rules that make runs succeed, and
  references for filling, design, documents and print, calendars and every
  tool's fields; `references/tools.json` is generated from the server.
- Corrected: the print bleed is 0–10 mm (5 mm by default on a new print
  document) and crop marks sit 3 mm from the trim; every visible text is a
  fillable input (lock fixed copy); moving elements is live; calendars export
  CMYK too.
- New command `/wboost:calendar`; `/wboost:projects` lists calendars and
  documents; `/wboost:export` exports print PDFs.
- `name`/`description`/`license`/`metadata` frontmatter only, so the same
  folder uploads to claude.ai.

## 0.2.0 — 2026-08-07

OAuth sign-in (no token to paste) and the design tools: `upload_image`,
`preview_design`, `set_design`, the design DSL and the `acknowledgeLosses`
overwrite guard, next to the read and export tools `get_context`,
`find_templates`, `describe_variant`, `list_gallery`, `render_variant`,
`export_variant`.
