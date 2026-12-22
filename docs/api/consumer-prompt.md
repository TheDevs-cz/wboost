# Build an "Export templates" feature against the WBoost Brand-Manuals API

> Paste this whole file as the brief for the consuming application. It describes the
> API contract **and** the user-facing feature to build. Credentials below are a
> **local dev** client and are safe to use on localhost only.

## What you're building

A self-contained **"Export" feature** in our app. The project is fixed/pre-provided
(one project id, see Constants). Flow:

1. User clicks an **"Export"** button → opens a dedicated page/route.
2. The page lists the project's **templates** — ONE merged list covering social
   formats, print formats and free-form dimensions (cards: name, category,
   thumbnail). User **picks a template**.
3. The template has one or more **variants** (different dimensions, e.g. the
   social preset `1:1` 1080×1080 or a print size `210 × 297 mm`). User **picks
   a variant**.
4. For the chosen variant the page renders a **form of inputs**, one field per
   placeholder, **respecting the rules the API returns** (label, help text, max
   length, uppercase, locked, hidable — see "Rendering the input form").
5. As the user fills the inputs, show a **live preview** of the rendered image
   (debounced) — or a **"Preview"** button. Preview and the final image are the
   **same render**.
6. A **"Download"** button saves the rendered PNG.

The core is **three API endpoints** — the listing, the live **preview** and the
final **export** — plus an OAuth2 token call (and an optional **project fonts
endpoint** if you want pixel-accurate live placeholder boxes — see "Containers →
Full mirror"). Templates that are **groups** (one design in several dimensions)
are filled once and exported as a ZIP or per dimension — see "Template groups".
Every export lands in a shared, re-loadable **export history** — see "Export
history".

---

## Constants (local dev)

```
# API base — see "Networking" for which host to use where
API_BASE        = http://host.docker.internal:8099   # from a backend container
                = http://localhost:8099              # from the host / the user's browser

OAUTH_CLIENT_ID     = da89105352d907220051561d2721ed21
OAUTH_CLIENT_SECRET = dd1ec42232fa9a41fef876dd1490f129ea9af9ffe5bf2bc1dcac75cdbbb25983

PROJECT_ID      = 01915ca9-07be-70e9-bf1b-3c84dbedde40
```

---

## Networking (Docker)

**All API calls are made server-to-server from your Node.js backend** (never from the
browser). The API runs in Docker on the host, published on port **8099**. Pick the
host by where your Node process runs:

- **Node running in its own container** → `http://host.docker.internal:8099`.
  - Docker Desktop (macOS/Windows): resolves out of the box.
  - Linux: add `extra_hosts: ["host.docker.internal:host-gateway"]` to your service.
- **Node running directly on the host** → `http://localhost:8099`.

> ⚠️ **Absolute URLs in responses point at `localhost`.** `variants[].exportUrl` →
> `http://localhost:8099/...`, `variants[].backgroundImageUrl` /
> `previewImageUrl` → `http://localhost:19000/...` (the S3/Minio store), built from
> the *server's* config.
> - **Don't POST to `exportUrl` verbatim** — rebuild it from `API_BASE` + variant id
>   (its `localhost` host won't resolve from your container).
> - **Thumbnails** (`backgroundImageUrl`/`previewImageUrl`): if your **Node backend**
>   fetches them, rewrite the host to your `API_BASE` host on port **19000** (e.g.
>   `http://host.docker.internal:19000/...`). If you instead pass these URLs to a
>   browser running on the host, `localhost:19000` works there as-is.
> - **`thumbnailUrl`** is served by the **API itself** (not the store): rebuild it
>   as `{API_BASE}/api/template-variants/{variantId}/thumbnail` and send the
>   bearer token like any other API call.

---

## Architecture — you are the Node.js backend

Your Node backend is the API consumer. It **holds `OAUTH_CLIENT_SECRET`**, obtains
and caches the bearer token, and makes all calls server-side. **Never expose the
secret or the bearer token to your frontend.** Your frontend talks to *your* Node
endpoints; Node talks to the Brand-Manuals API:

```
Your frontend  ──>  Your Node backend (holds secret + token)  ──>  Brand-Manuals API
                      • GET  /templates  (calls endpoint 1, returns JSON)
                      • POST /preview|/download (calls endpoint 2, returns the PNG)
```

How Node surfaces the rendered PNG to your own UI is your choice — stream the bytes
through, return a base64 data URI, or save to a temp/static path and return its URL.
(CORS on the Brand-Manuals API is open, but it's irrelevant here since the browser
never calls it.)

---

## Step 1 — OAuth2 token (`client_credentials`)

`POST {API_BASE}/api/token`, **form-encoded** (not JSON):

```bash
curl -sX POST $API_BASE/api/token \
  -d 'grant_type=client_credentials' \
  -d 'client_id=da89105352d907220051561d2721ed21' \
  -d 'client_secret=dd1ec42232fa9a41fef876dd1490f129ea9af9ffe5bf2bc1dcac75cdbbb25983'
```

Response:

```json
{ "token_type": "Bearer", "expires_in": 3600, "access_token": "eyJ0eXAi...JWT..." }
```

- Treat `access_token` as an opaque bearer string. Valid **1 hour**.
- **No refresh tokens.** Cache the token in memory; refresh when it nears expiry
  (~90% of `expires_in`) or on the first `401`, then retry once. Don't fetch a new
  token per request.
- Send it on every API call: `Authorization: Bearer <access_token>`.
- Wrong/unknown/revoked client → `401 {"error":"invalid_client"}`.

---

## Step 2 — List templates (endpoint 1)

```
GET {API_BASE}/api/projects/{PROJECT_ID}/templates
Authorization: Bearer <token>
Accept: application/json
```

Returns **ALL of the project's templates in one merged list** — social formats,
print formats and free-form dimensions alike. A variant is a **social format**
exactly when its `preset` is non-null (`"1:1" | "4:5" | "9:16"`); print and
free-form variants carry `preset: null` and their designed size in
`unit`/`unitWidth`/`unitHeight`.

> **Removed legacy aliases (API v2, 2026-09).** The old module paths
> (`…/social-network-templates`, `…/custom-templates`,
> `…/social-network-template-variants/…`, `…/custom-template-variants/…`) are
> GONE and answer 404. Use only the canonical `/templates` +
> `/template-variants/…` paths used throughout this document.

Returns a **plain JSON array** (no pagination; null fields are kept on purpose):

```jsonc
[
  {
    "id": "01919974-6ccb-70a8-911e-396002730eb3",
    "name": "asdf",
    "position": 0,                                   // sort ascending for display order
    "categoryId": "01923322-9f8f-71b5-bfda-ed9374b09a0b",  // nullable
    "categoryName": "Kat 1",                          // nullable — group templates by this
    "createdAt": "2024-08-28T14:47:09+00:00",
    "group": null,                                    // nullable — { "id", "name" } when the template is a GROUP (see "Template groups")
    "variants": [
      {
        "id": "0191f2be-74be-72e3-95a2-5e5df08897da", // variant id → used for preview/export
        "dimension": "1:1",                            // display label for the variant chooser — the ratio ("1:1") for social presets, "210 × 297 mm" style otherwise
        "preset": "1:1",                               // nullable — "1:1" | "4:5" | "9:16" when this variant is a SOCIAL format; null for print/free-form dimensions
        "unit": "px",                                  // px | mm | cm — the unit the designer chose
        "unitWidth": 1080,                             // designed size in `unit` (float — e.g. 210.0 for A4 mm)
        "unitHeight": 1080,
        "width": 1080,                                 // canvas PIXELS (mm/cm rasterize at 300 DPI) — the coordinate space of frames/offsets
        "height": 1080,                                // use width/height for the preview box aspect ratio
        "printFormat": false,                          // true for mm / cm variants — they ALSO export a print PDF (`format: "pdf"`, see Step 3)
        "bleedMm": 5,                                  // print bleed per side in mm (0–10, 0 = none; always 0 for px) — drawn PAST the canvas edges, see "Background slots"
        "cropMarks": false,                            // the print PDF carries crop marks
        "previewImageUrl": null,                        // nullable — cached DEFAULT render (zero user input), store URL
        "backgroundImageUrl": "http://localhost:19000/.../background-....png",  // store URL, nullable (layer-mode variants may have none)
        "thumbnailUrl": "http://localhost:8099/api/template-variants/0191f2be-.../thumbnail",  // ALWAYS present — API-served thumbnail (bearer token required; 404s when the variant has neither preview nor background)
        "exportUrl": "http://localhost:8099/api/template-variants/0191f2be-.../export",
        "inputs": [
          {
            "id": "95b025f2-9ea9-40ed-a1e9-737e23a4a953", // inputId UUID → the KEY you send to export
            "name": "Názevxyza",                       // nullable; NOT unique — never bind by name
            "maxLength": null,                          // nullable int; enforce in the field if set
            "locked": false,                            // true → not user-editable (renders its default)
            "uppercase": false,                         // true → value is uppercased on render
            "description": "Popissss",                  // nullable; use as help text / placeholder
            "hidable": false,                           // true → offer a "hide this element" toggle
            "frame": { "x": 80, "y": 60, "width": 520, "height": 90 }, // DESIGNED text box in canvas px (top-left, axis-aligned), nullable
            "containerId": null,                        // nullable; set → this input reflows inside variants[].containers[]
            "textStyle": {                              // nullable; Fabric metrics to re-measure wrapped text height
              "fontFamily": "Rubik (Rubik Bold)",
              "fontSize": 24, "lineHeight": 1.4, "charSpacing": 0,
              "textAlign": "left"                       // left|center|right|justify — e.g. to anchor a name tag on the box
            },
            "richText": false,                          // true → offer the WYSIWYG; export accepts { runs } for this input
            "fontOptions": null,                        // nullable; non-null → the user may SWITCH the font (see "Font choice")
            "layerIndex": 2                             // stacking order (0 = backmost); one index space with imageInputs[].layerIndex, nullable
          }
        ],
        "richTextOptions": {                             // present ONLY when some input has richText: true
          "fonts": [                                     // the font whitelist for rich runs (see "Rich text")
            { "family": "Rubik (Rubik Regular)",         // exact string a run's fontFamily must carry
              "fontName": "Rubik", "faceName": "Rubik Regular", // group faces by fontName in the UI
              "weight": 400, "style": "normal",          // best-effort metadata for B/I button mapping
              "url": "http://localhost:19000/.../rubik-regular.ttf" }, // font file → @font-face preview
            { "family": "Rubik (Rubik Bold)",
              "fontName": "Rubik", "faceName": "Rubik Bold",
              "weight": 700, "style": "normal",
              "url": "http://localhost:19000/.../rubik-bold.ttf" }
          ],
          "colors": ["#c8102e", "#004e7c"]               // the project palette, palette order — SUGGESTIONS only
        },
        "containers": [                                  // "smart text areas" (may be empty)
          {
            "id": "0192f...",                            // referenced by inputs[].containerId
            "maxHeight": 420,                            // px budget for the whole flow, from y downward (TOP-LEVEL containers only)
            "y": 60,                                     // container top (canvas px) = highest designed member in its tree
            "memberInputIds": ["95b0...", "a1c3..."],    // fillable member inputs in flow order (top → bottom)
            "memberContainerIds": ["0193a..."],          // NESTED child containers flowing inside this one (usually [])
            "gap": null,                                 // non-null → uniform px spacing between flow items (designed gaps otherwise)
            "spaceAfter": null,                          // guaranteed clearance below (push landing distance + canvas-bottom margin); null = 0
            "nested": false,                             // true → this container flows inside a parent; its own maxHeight is NOT enforced
            "hidable": true,                             // true → offer ONE toggle that hides the WHOLE container (send inputs[<this id>] = { "hide": true })
            "name": "Bublina s citací",                  // label for that toggle; absent/null = unnamed (fall back to "Skupina prvků N")
            "memberImageInputIds": [],                   // fillable IMAGE slots flowing in it
            "repeat": null,                              // non-null { "max": 8, "min": 1, "default": 2 } → a REPEATABLE ROW (see "Repeatable rows")
            "fitsRows": null,                            // repeatable rows only: how many rows fit by designed geometry (within min…max)
            "follows": null,                             // non-null { "containerId": "…", "gap": 20 } → ATTACHED below that container (see "Attached containers")
            "minHeight": null                            // non-null px → the flow takes at least this much from y (what follows starts no higher)
          }
        ],
        "repeatableRows": [                              // rows the user may REPEAT (may be empty) — see "Repeatable rows"
          {
            "containerId": "7a221de8-…",                 // the row container → the KEY you send in `rows`
            "parentContainerId": "de5f8b49-…",           // the container the rows flow in (its maxHeight bounds them)
            "name": "Zápas",                             // nullable designer name
            "repeat": { "max": 5, "min": 1, "default": 2 }, // user may show min…max rows; `default` on a fresh fill
            "fitsRows": 5,                               // designed estimate of how many fit (real texts may wrap)
            "members": [                                 // the TEMPLATE row's fillable members → the keys of one row object
              { "id": "7a221de8-…", "kind": "container", "name": "Zápas" },  // a hidable container of the row (the row itself) → { "hide": true }
              { "id": "5a191f3b-…", "kind": "text",      "name": "Skóre" },  // also in inputs[] (same id) — read its limits there
              { "id": "aa3dc632-…", "kind": "text",      "name": "Soupeř" },
              { "id": "0193a0c5-…", "kind": "image",     "name": "Erb" }     // also in imageInputs[]; "shape" → in shapeInputs[]
            ],
            "slots": [                                   // every row up to max: the id each member carries in that row
              { "index": 0, "containerId": "7a221de8-…", "ids": { "7a221de8-…": "7a221de8-…", "aa3dc632-…": "aa3dc632-…", … } },
              { "index": 1, "containerId": "3c0f…",      "ids": { "7a221de8-…": "3c0f…",      "aa3dc632-…": "9e41…",      … } }
            ]
          }
        ],
        "imageInputs": [                                 // fillable IMAGE slots (may be empty)
          {
            "id": "a1b2c3d4-...",                        // imageInputId UUID → the KEY you send in `images`
            "name": "Photo",                             // nullable label
            "description": "Your photo",                 // nullable help text
            "allowMove": true,                            // user may pan the picture in the frame
            "allowResize": true,                          // user may zoom (uniform)
            "allowRotate": false,                         // user may rotate
            "hidable": true,                              // offer a "hide" toggle
            "allowedDirectoryIds": ["0192..."],          // raw designer allow-list ([] = unrestricted)
            "directories": [                              // RESOLVED upload/pick folders with names —
              { "id": "0192...", "name": "Photos" },      //   an allowed folder brings its WHOLE sub-tree
              { "id": "0193...", "name": "Portraits" }    //   (here "Photos/Portraits"), in gallery tree order
            ],
            "includesRoot": false,                        // unrestricted slots also use the gallery root
            "frame": { "x": 100, "y": 120, "width": 400, "height": 300 }, // designer's fixed frame (canvas px), nullable
            "defaultImageUrl": "http://.../standin.png", // stand-in shown if left empty, nullable
            "layerIndex": 0,                             // stacking order (0 = backmost); one index space with inputs[].layerIndex, nullable
            "isBackground": false                        // true = the variant's BACKGROUND layer (cover-fit top-left fill, no transform; frame = full canvas)
          }
        ],
        "shapeInputs": [                                 // shapes the user may RECOLOUR (may be empty) — see "Recolourable shapes"
          {
            "id": "5f1c…",                               // shape inputId UUID → the KEY you send in `shapeColors`
            "name": "Pruh",                              // nullable label (the designer's layer name)
            "target": "fill",                            // what ONE colour repaints: "fill" | "stroke" | "both" | "background" (a TEXT's background, id = "<textInputId>:bg")
            "defaultColor": "#112233",                   // the designed colour = colorOptions[0]
            "colorOptions": ["#112233", "#c8102e"],      // swatches to offer, lowercase #rrggbb
            "freeColor": false,                          // true = any hex accepted (offer a picker too)
            "frame": { "x": 10, "y": 20, "width": 100, "height": 40 }, // bounding box in canvas px, nullable
            "layerIndex": 3                              // stacking order — same index space as inputs[] / imageInputs[]
          }
        ],
        "movableElements": [                             // elements the user may MOVE (may be empty) — see "Movable elements"
          {
            "id": "a1249eae-…",                          // element id → the KEY you send in `offsets`
            "kind": "text",                              // "text" | "shape" | "image" | "container" (a whole top-level container)
            "name": "Nadpis",                            // nullable designer name
            "frame": { "x": 80, "y": 120, "width": 920, "height": 140 }, // DESIGNED bounding box, canvas px
            "vertical": false, "horizontal": true,       // allowed axes
            "limits": { "up": null, "down": null, "left": 50, "right": 50 }, // designer's max per direction (px); null = no limit, 0 = not that way
            "offCanvas": true,                                               // may leave the canvas completely; false = stays on the artwork
            "range": { "minX": -50, "maxX": 50, "minY": 0, "maxY": 0 },      // EFFECTIVE offset range — clamp to this
            "memberIds": []                              // a container's member ids (move their boxes along)
          }
        ],
        "groupMember": false                             // true = a member dimension of the template's group (fill it through the group endpoints)
      }
    ]
  }
]
```

UI use:
- Group templates by `categoryName`; order by `position`.
- Variant chooser: show `dimension` (add `width`×`height` px if useful); badge a
  variant as a social format when `preset !== null`.
- Thumbnails: prefer `thumbnailUrl` — always present and served by the API host
  with the bearer token (rebuild from `API_BASE`, see Networking). It can
  **404** when the variant has neither a preview nor a background, so keep your
  own placeholder as a fallback. `backgroundImageUrl` / `previewImageUrl` are
  the raw store URLs and **both nullable** — newer (layer-mode) variants may
  have no background at all.
- **Bind inputs by `id` (UUID), never by `name`** — names are not unique.

---

## Step 3 — Render: `preview` (live) and `export` (download)

```
POST {API_BASE}/api/template-variants/{variantId}/preview   → WebP, NOT recorded
POST {API_BASE}/api/template-variants/{variantId}/export    → PNG, recorded as an export
Authorization: Bearer <token>
Content-Type: application/json
```

Both take the SAME body and apply the SAME strict validation (identical 400s),
so what previews fine exports fine. The difference is what they ARE:

- **`/preview`** is for the screen — a WebP (a fraction of the PNG's bytes) and
  **not an export**: no usage event, no history version. Send every debounced
  live preview here.
- **`/export`** is the user's download — a lossless PNG that counts in usage
  and is snapshotted into the variant's **export history** (see "Export
  history"). Call it only when the user actually downloads.
- **`/export` with `"format": "pdf"`** (2026-10-30) returns the **print PDF**
  instead (`application/pdf`): PDF/X-1a:2001, CMYK Coated FOGRA39, with the
  variant's bleed (`bleedMm`) and crop marks (`cropMarks`). Each crop mark starts
  a fixed 3 mm from the trim and is a fixed 5 mm long, so the PDF page =
  trim + 2 × max(`bleedMm`, 8 mm) when `cropMarks` is on and trim + 2 ×
  `bleedMm` when it is off (100 × 100 mm with 5 mm + marks → 116 × 116 mm,
  with 10 mm + marks → 120 × 120 mm, with 5 mm and no marks → 110 × 110 mm).
  Same body, same
  strict validation, same usage/history recording. Only for print formats
  (`printFormat: true`, i.e. mm / cm); a px variant answers 400
  `pdf_not_available`, any other `format` value 400 `invalid_format`. Offer
  a "PDF pro tisk" download next to the PNG only where `printFormat` is true.
  The group export (`/api/template-groups/{id}/export[/{variantId}]`) takes
  the same `format`; its PDF ZIP (`{group} - PDF.zip`) holds the print-format
  members only.
- **Unfilled pictures — `allowUnfilled`** (all three export endpoints: variant,
  group ZIP / single dimension, document; never the previews). A template made
  from an **AI scan** may still show a grey stand-in picture where a picture
  was never supplied: a decorative image nobody replaced in the editor (no
  request can fill it), or a full-page background **your request sends no
  picture for** (`images[<its imageInputId>]` absent — a picked image or
  `{hide: true}` both count as supplied). Such an export is refused, nothing
  rendered or recorded:

  ```json
  { "error": "The export would show 2 grey stand-in pictures left by an AI scan. …",
    "code": "unfilled_pictures", "count": 2,
    "variantId": "<first affected variant>", "editorUrl": "https://…/template-variant/<id>/editor" }
  ```

  `count` is summed over everything the request exports (a group's
  dimensions, a document's pages). Show the user
  `Šablona má 1 nedoplněný obrázek · {n} nedoplněné obrázky · {n} nedoplněných obrázků.
  V exportu bude · budou na jejich místě šedé zástupné obrázky.` and offer
  **„Exportovat přesto“**, which resends the SAME body plus
  `"allowUnfilled": true` (optional boolean, default `false`) — the export
  then goes through with the grey stand-ins. Ordinary templates never answer
  this code.
- **`PATCH /api/template-variants/{id}/print-setup`** (2026-11-09) sets the
  bleed and crop marks of a **standalone** print variant — the web's
  "Nastavení tisku". Body `{bleedMm?, cropMarks?}` (`application/json` or
  `application/merge-patch+json`; `bleedMm` 0–10, 0 = none; an absent key keeps
  its value). Answers 200 `{id, unit, printFormat, bleedMm, bleedPx, cropMarks}`
  (`bleedPx` = the bleed in canvas px at 300 DPI); the templates listing reports
  the same values on `variants[]`. Needs edit rights on the template (owner /
  admin; 403 otherwise). Structured `400 {error, code}`: `invalid_bleed`, `invalid_crop_marks`,
  `missing_print_setup` (empty body), `print_setup_not_available` (px / social
  variant), `document_page` + `documentId` (a page of a multi-page document
  follows its document — `PATCH /api/template-documents/{id}` instead). A
  grouped variant is accepted and only that dimension changes (groups have no
  shared print setup, as on the web).

> Build this URL from `API_BASE` + the variant `id`. Don't reuse the response's
> `exportUrl` string from a container (its host is `localhost`).

**Body** — a single `inputs` object **keyed by inputId UUID**:

```jsonc
{
  "inputs": {
    "95b025f2-9ea9-40ed-a1e9-737e23a4a953": "Hello world",          // plain string sets the text
    "db3a6588-d604-4c1b-9440-8412d8624bab": { "value": "Line two" },// object form
    "0a0de75d-57bc-4e35-a2cc-33c8dc5ecd4d": { "hide": true },       // hide (only if hidable)
    "3f9c2b10-6d4e-4a7b-9c1d-5e8f7a6b4c2d": { "value": "Sale", "fontFamily": "Rubik (Rubik Bold)" }, // FONT CHOICE — only inputs with fontOptions
    "7c1e42aa-91b3-4f6e-9d3f-2b8f0c11aa55": { "runs": [             // RICH value — only for inputs with richText: true
      { "text": "Hello " },                                          // unstyled run = inherits the designed style
      { "text": "world", "fontFamily": "Rubik (Rubik Bold)",         // styled run: font face + color + underline
        "color": "#c8102e", "underline": true }
    ] }
  },
  "shapeColors": {                                                    // optional — recolourable shapes (variant.shapeInputs)
    "5f1c…": "#c8102e"                                               // "" or omitted = the designed colour
  },
  "offsets": {                                                        // optional — moved elements (variant.movableElements)
    "a1249eae-…": { "x": -24, "y": 0 }                               // canvas px from the designed position, +x right, +y down
  },
  "rows": {                                                           // optional — repeatable rows (variant.repeatableRows)
    "7a221de8-…": [                                                   // ONE object per row, in order; the list length IS the row count
      { "5a191f3b-…": "4 - 4", "aa3dc632-…": "TJ Kelč" },             // keyed by the TEMPLATE row's member ids
      { "aa3dc632-…": { "value": "FK Nový Jičín" }, "0193a0c5-…": "<galleryImageId>" },
      {}                                                              // a row left at the template row's sample
    ]
  }
}
```

Server rules (mirror these in the UI):
- Each value is a **string** *or* `{ "value": "...", "hide": true|false }` — or,
  **only when that input has `richText: true`**, `{ "runs": [...], "hide": ... }`
  (see "Rich text (WYSIWYG) inputs" below). `runs` and `value` are mutually
  exclusive (`400 invalid_rich_text` if both are sent).
- `hide` honored only if that input is `hidable: true`; ignored otherwise.
- `fontFamily` (next to `value` OR `runs`) switches the WHOLE textbox to one of
  that input's `fontOptions[].family` — a `400 font_not_allowed` otherwise, and
  always where `fontOptions` is `null` (see "Font choice").
- `maxLength` enforced → over-length value returns **`400`** (for rich values it
  counts the **concatenation** of all run texts).
- `uppercase: true` inputs are uppercased automatically (rich runs keep their
  styling; the transform is per run).
- **Locked inputs cannot be addressed** (always render their canvas default).
- **Unknown input ids are silently ignored.** Omitted inputs keep the default text.
- `{ "inputs": {} }` (or omitting fields) renders the variant with all defaults.

**Images** — fill IMAGE slots with an optional `images` object, keyed by
`imageInputId` (from `variants[].imageInputs[].id`); combine it with `inputs` in the
same request:

```jsonc
{
  "images": {
    "a1b2c3d4-...": "f0e1d2c3-...",                  // shorthand: gallery image id → centered, object-contain
    "b2c3d4e5-...": { "imageId": "f0e1d2c3-...",     // object form with placement:
                      "scale": 1.4,                  //   × the contain-fit (1 = contain)
                      "offsetX": 20, "offsetY": -10, //   pan from the frame centre, canvas px
                      "rotation": 8 },               //   degrees
    "d4e5f6a7-...": { "imageId": "f0e1d2c3-...",     // portable pan (see below):
                      "offsetXRatio": -0.12,         //   × frame.width
                      "offsetYRatio": 0.05 },        //   × frame.height
    "c3d4e5f6-...": { "hide": true }                 // blank a hidable slot
  }
}
```

- `imageId` must be an image from one of that slot's `directories` — the
  `allowedDirectoryIds` folders **or any of their sub-folders, at any depth**
  (allowing a folder allows its sub-tree; list the pickable images via the gallery
  endpoint below) — otherwise **`400`**. Never filter by `allowedDirectoryIds`
  yourself: it is the raw designer list and does not name the sub-folders.
- A `scale`/`offset`/`rotation` the slot doesn't permit (`allowResize`/`allowMove`/
  `allowRotate: false`) returns **`400`** — in either pan form.
- Send a pan as `offsetX`/`offsetY` **or** `offsetXRatio`/`offsetYRatio`, never both
  for the same axis (**`400`**).
- Omit a slot → its designer stand-in renders.

**Background slots** (`imageInputs[].isBackground: true`) — newer variants store
their background as a fillable layer. The fill is deterministic: **cover-fit
over the whole canvas** (least scale that covers it), **anchored top-left**
(overflow crops away bottom-right). No transform is accepted — the limit flags
are always `false`; send the shorthand string or `{ "imageId": "..." }` only
(`{ "hide": true }` works when `hidable`). `frame` is the full canvas rect —
**plus the print bleed on every side for a print variant**
(then `frame.x`/`frame.y` are NEGATIVE, e.g. -35 for 3 mm, and width/height
exceed the canvas), so your preview overlay can treat it like any other slot;
just draw the fill with
`scale = max(frame.width / naturalWidth, frame.height / naturalHeight)` from the
frame's top-left corner instead of the contain math, and clip to the canvas. A variant may have **no
background at all**: `backgroundImageUrl` is then `null` and the export PNG has
real alpha where nothing is drawn.

**Response:** raw image bytes — `image/png` from `/export`, `image/webp` from
`/preview`. **Don't JSON-parse it.**
- **Download:** save the bytes under the name WBoost sends (see "Download
  file names" below) — never a name of your own.

**Download file names (2026-11-09).** Every export response carries a
`Content-Disposition` with a human name, UTF-8 in `filename*` (RFC 6266 /
5987, Czech diacritics kept) plus an ASCII fallback in `filename`:

```
inline; filename="Uvodni strana - 9x16.png"; filename*=utf-8''%C3%9Avodn%C3%AD%20strana%20-%209x16.png
```

`filename*` is present only when the name is not plain ASCII, and `filename`
is quoted only when it needs to be — parse both forms and PREFER `filename*`.
The scheme is `<template>[ - <size>][ - <page>][ - <version>].<ext>`:

| Export | Name |
|---|---|
| `/api/template-variants/{id}/export` (`inline`) | `<template>.png`, plus ` - <size>` when the template has several variants; a document page: `<document> - <page>.png` |
| group dimension | `<group> - <size>.png` / `.pdf` (`1:1` → `1x1`) |
| group ZIP | `<group>.zip` / `<group> - PDF.zip`, entries named like the dimension downloads |
| document | `<document>.pdf` / `<document>.zip`, entries `<document> - 01 - <page>.png` |

` - <version name>` is appended when the export landed on an export version
the user NAMED (same fill as that version). Names are OS-safe (no
`/\:*?"<>|`, no control characters) and at most 120 characters. When you
proxy the file, forward both `filename` and `filename*` — a raw UTF-8 header
value is not allowed in HTTP headers.
- **Preview:** display the same bytes (see "Live preview").

**Status codes:** `200` image · `400` structured error (see the code table
below) · `401` bad token · `403` variant not visible to this client's user ·
`404` variant not found · `413` request body over 256 MB (binary; JSON
`{status: "error", code: "request_too_large", message, maxBytes}` from the
app, or a plain-text 413 from the edge — treat both as "too large", don't
retry) · `503` `render_unavailable` (renderer overloaded — retry) · `500`
render backend failure.

**Every 400 is structured** — `{ "error": "<human message>", "code": "<code>",
...context }` — and value errors name the offending field (`inputId` or
`imageInputId`), so point the user at that field:

| `code` | Meaning | Context |
|---|---|---|
| `value_too_long` | A text exceeds the input's `maxLength`. | `inputId`, `maxLength` |
| `invalid_value` | A text value of the wrong type / shape. | `inputId` |
| `invalid_value` (unstorable character) | A string or key anywhere in `inputs` / `images` / `shapeColors` / `rows` holds the character U+0000 (`"\u0000"`), which cannot be stored. Checked first, on previews too; `error` names the path (`inputs.<id>.runs[0].text`). Strip the character and resend. Other control characters (a pasted vertical tab, …) are accepted. | — |
| `invalid_image_value` | An image value of the wrong type / shape (a transform without `imageId`, px + ratio pan on one axis, non-numeric transform). | `imageInputId` |
| `image_transform_not_allowed` | A move / resize / rotate the slot forbids. | `imageInputId`, `transform` (`scale` / `offset` / `rotation`) |
| `image_not_allowed` | The image does not exist, is trashed, belongs to another project or sits outside the slot's folders. | `imageInputId` |
| `image_unreadable` | The picked file is not a readable raster image. | `imageInputId` |
| `container_overflow` | See below. | `containerId`, `overflowPx` |
| `container_not_hidable` | `{ "hide": true }` keyed by a container id whose container has `hidable: false`. | `containerId` |
| `unknown_element` | An `offsets` key that is no element of the variant. | `elementId` |
| `move_not_allowed` | An `offsets` entry on an element (or along an axis) the user may not move. `reason`: `not_allowed` (no allowance / axis off), `in_container` (a container member — move the container), `hidden` (design-hidden). | `elementId`, `reason`, `axis` (`x` / `y`, when only that axis is refused) |
| `offset_out_of_range` | An offset outside the element's `range`. | `elementId`, `axis`, `min`, `max`, `value` (canvas px) |
| `invalid_value` (offsets) | An `offsets` entry that is not `{x: number, y: number}`. | `elementId` |
| `not_repeatable` | A `rows` key that is no repeatable row of the variant (a group: of any member). | `containerId` |
| `too_many_rows` / `too_few_rows` | A `rows` list longer than the row's `repeat.max` / shorter than `repeat.min`. | `containerId`, `count`, `min`, `max` |
| `unknown_row_input` | A key in a row object that is no `repeatableRows[].members[].id` of that row. | `containerId`, `rowIndex`, `inputId` |
| `ambiguous_row_value` | A member of a row you send in `rows` is ALSO addressed in `inputs` / `images` / `shapeColors` — by its template id (row 1) or a row's slot id. Send row values in `rows` only. | `containerId`, `rowIndex`, `inputId` |
| `invalid_value` (rows) | `rows` is not an object of lists, or a row entry is not an object. | `containerId`, `rowIndex` (when known) |
| any value code inside `rows` | A row's VALUE refused with its usual code (`value_too_long`, `image_not_allowed`, …): the id field holds the template member id you sent. | + `rowContainerId`, `rowIndex` (0-based) |
| rich-text codes | See "Rich-text 400s" below. | `inputId` (+ `allowedFonts` / `allowedColors`) |
| `unfilled_pictures` | Exports only: the file would show grey stand-in pictures an AI scan left behind. Resend with `"allowUnfilled": true` to export anyway (see `/export` above). | `count`, `variantId`, `editorUrl` |

Group renders (see "Template groups") add the `variantId` of the dimension
that failed.

**A body that is not JSON** is refused before any of the above, with the
framework's generic `400` problem body (`{title, detail, status, type}` — no
`code`): besides a syntax error that is an unpaired surrogate escape
(`"\ud800"` — what `JSON.stringify` emits for a lone surrogate, e.g. half of
an emoji cut by `slice()`), a raw control character inside a string, or bytes
that are not UTF-8. Send well-formed text (`String.prototype.toWellFormed()`).

**Container overflow 400.** When the filled texts of a container (see
"Containers" below) cannot fit its `maxHeight` even after reflow, the export
responds `400` with a **structured JSON body**:

```json
{ "error": "Container content overflows its max height. Shorten the texts of its inputs.",
  "code": "container_overflow", "containerId": "0192f...", "overflowPx": 37.5 }
```

Match on `code === "container_overflow"`, look the container up in
`variants[].containers[]` and point the user at its member inputs
(`memberInputIds` / `inputs[].containerId`) — e.g. "shorten these fields by
~`overflowPx` px worth of lines".

**Rich-text 400s.** A rich value that violates the contract answers a
structured `400` `{ "error": "...", "code": "...", "inputId": "..." }` with one
of these codes:

| `code` | Meaning / UI reaction |
|---|---|
| `rich_text_not_allowed` | You sent `{ runs }` for an input whose `richText` is `false`. Send a plain string instead. |
| `invalid_rich_text` | Malformed runs (non-object run, missing/non-string `text`, unknown run key, `runs` + `value` together, > 200 runs, > 10 000 chars total). |
| `font_not_allowed` | A run's `fontFamily` — or the value-level `fontFamily` (font choice) — is not in THAT input's `fontOptions[].family`. The body includes `allowedFonts` (the input's valid family list; empty when the input offers no choice at all). |
| `invalid_color` | A run's `color` isn't a hex color. Use `#rrggbb` (or `#rgb`); **no alpha**. |
| `color_not_allowed` | A run's `color` is outside that input's `colorOptions` (or the input has `colorOptions: []` and cannot change colour at all). The body includes `allowedColors`. Inputs with `colorOptions: null` accept any hex — `richTextOptions.colors` are then suggested brand swatches, NOT a whitelist. |
| `lists_not_allowed` | You sent `lines` list types (`ul`/`ol`/`cb`/`cbx`) for an input whose `lists` is `false`. Drop the `lines` key or send only `"p"` entries. |
| `checkbox_lists_not_allowed` | You sent checkbox line types (`cb`/`cbx`) for an input whose `listCheckboxes` is `false`. Use `ul`/`ol` items instead. |

**Shape-colour 400s** carry `shapeInputId` instead of `inputId`:

| `code` | Meaning / UI reaction |
|---|---|
| `invalid_shape_color` | A `shapeColors` value is not a hex colour. Send `#rrggbb` (or `#rgb`); **no alpha**. |
| `shape_color_not_allowed` | The colour is outside that shape's `colorOptions` and the shape has `freeColor: false`. The body includes `allowedColors` (= `colorOptions`). |

---

## Rendering the input form (per selected variant)

For each entry in `variant.inputs`:

| Field | UI behavior |
|---|---|
| `name` | Field label. If `null`, fall back to `description`, else a generic "Text N". |
| `description` | Help text / placeholder under the label. |
| `maxLength` | If set, set the input's `maxlength` and show a counter; block sending over-length (server returns `400` otherwise). |
| `uppercase` | Optional: visually uppercase the field (server uppercases anyway). A hint like "shown in UPPERCASE" is nice. |
| `locked` | **Don't render an editable field.** Either omit it, or show it read-only/disabled with the description — its value can't be overridden. |
| `hidable` | Render a checkbox/toggle "Hide this element". When on, send `{ "hide": true }` for that id (you may still include `value`). |
| `frame` | Optional `{x,y,width,height}` in canvas px (top-left origin, axis-aligned; `null` when the textbox can't be located). Use it to draw a highlight border over the rendered preview and anchor an inline editing affordance at the right spot — same coordinate space as `imageInputs[].frame` and the variant's `width`/`height`. **For container members this is the DESIGNED position** — the render may shift the box down/up per the fill (see "Containers"). |
| `containerId` | Nullable. When set, this input is a member of `variants[].containers[]` entry with that id and reflows at render time. |
| `textStyle` | Nullable `{fontFamily, fontSize, lineHeight, charSpacing, textAlign, background}` — the Fabric text metrics of the box (wrap width = `frame.width`, minus the background's horizontal padding). `background` (nullable) = „Pozadí textu“, a coloured background behind the lines: `{padding: {top, right, bottom, left}, gap, fixedHeight}`. The box (and `frame`) HOLDS the background, so with one every line measures `top + fontSize × 1.13 × lineHeight + bottom`, lines are `gap` apart (`gap` may be NEGATIVE — the bars overlap; a line still advances by at least 1 px), and a non-null `fixedHeight` is the exact height (overflow is clipped); `text_measure.js` applies all of it. Only needed if you want to re-measure wrapped text height client-side to mirror the reflow, or to anchor a name tag by `textAlign` (`left`\|`center`\|`right`\|`justify`). |
| `richText` | When `true`, render a **simple WYSIWYG** instead of a plain field (see "Rich text (WYSIWYG) inputs") and send the value as `{ runs: [...] }`. A plain string is still accepted (renders unstyled). |
| `fontOptions` | Nullable list of font faces (same shape as `richTextOptions.fonts[]`, designed font FIRST). Non-null → the user may switch this input's font: render a font select (plain inputs) or use it as the WYSIWYG's face menu (rich inputs) and send the pick as the value's `fontFamily` (see "Font choice"). `null` → no choice, render in the designed font only. A rich input may list exactly ONE face — then there is nothing to switch; hide the face menu and the B/I buttons. |
| `colorOptions` | Rich inputs only (null for plain). `null` → any hex colour: offer `richTextOptions.colors` as swatches plus a free picker. An EMPTY list → the colour is locked: offer no colour UI at all. A list → only these `#rrggbb` swatches (no free picker). A run colour outside the list is a `400 color_not_allowed`. |
| `lists` / `listStyle` | When `lists` is `true`, offer bullet/numbered-list buttons in the WYSIWYG and send per-line types via the envelope's `lines` key (see "Lists inside rich text"). `listStyle` carries the RESOLVED bullet + spacing geometry for local preview mirroring. |
| `listCheckboxes` | When `true` (implies `lists`), additionally offer a CHECKBOX-list button and per-item check toggles — `lines` may then carry `"cb"` (unchecked) / `"cbx"` (checked) item types (see "Checkbox lists"). |
| `checklist` | Nullable object. Non-null → this input is a DEDICATED checklist component: render a fixed per-item editor instead of a WYSIWYG (see "Checklist components"). |
| `sampleValue` | Nullable. The admin's default fill ("Vzorový text") the render uses when you OMIT the input entirely. Same wire format the export accepts: a plain string, or the `{"runs":[...],"lines":[...]}` envelope (a JSON string starting with `{"runs"`). Prefill your form with it so an untouched export matches the preview; sending an explicit `""` suppresses it (renders empty). |
| `layerIndex` | Nullable int — the object's stacking position on the variant canvas (0 = backmost, higher = painted on top). Shares ONE index space with `imageInputs[].layerIndex`: merge both arrays and sort by `layerIndex` **descending** to build a Photoshop-style layers list (topmost first). Values may have gaps (decorative design objects occupy positions too); only the relative order is meaningful. Purely informational for display/navigation — the export accepts no z-order overrides. |

Build the `inputs` payload as `{ <inputId>: <string|{value,hide,fontFamily}|{runs,hide,fontFamily}> }`,
including only the inputs the user actually edited/toggled (omitted = default).

### Font choice (`inputs[].fontOptions` non-null)

The designer can let the end user SWITCH an input's font ("Uživatel může
přepínat písmo"). `fontOptions` lists the faces that input may be filled in —
the designed one first (`textStyle.fontFamily`), then what the designer opened
up — as `{ family, fontName, faceName, weight, style, url }` entries (the
`richTextOptions.fonts[]` shape; `@font-face` the `url`s to preview them).

- **Plain input with `fontOptions`**: render a font select above/next to the
  field (group by `fontName`, label the first entry as the default) and send
  the pick as `{ "value": "…", "fontFamily": "<family>" }`. No pick / the
  default = omit `fontFamily`.
- **Rich input**: `fontOptions` IS the per-input whitelist for the runs'
  `fontFamily` — use it as the WYSIWYG's face menu instead of the variant-wide
  `richTextOptions.fonts` (which is only the UNION over the rich inputs, kept
  for `@font-face` loading). A value-level `fontFamily` is also accepted there
  (switches the base font; runs still override per segment).
- `fontFamily` outside the input's `fontOptions` — or on an input whose
  `fontOptions` is `null` — is a `400 font_not_allowed` with `allowedFonts`.
- The switch is a whole-text override applied BEFORE the text, so wrapping and
  container reflow follow the picked face; the server render stays
  authoritative.

### Rich text (WYSIWYG) inputs (`inputs[].richText: true`)

The designer can allow end users to FORMAT parts of their text: switch the font
face, pick a color, toggle underline. The value is a list of **runs** — ordered
segments whose concatenation is the plain text:

```jsonc
{ "runs": [
  { "text": "Hello " },                                  // null/omitted style = inherit the designed style
  { "text": "world", "fontFamily": "Rubik (Rubik Bold)", // must be one of richTextOptions.fonts[].family
    "color": "#c8102e",                                  // any hex color (swatches are suggestions)
    "underline": true }
] }
```

Contract details:
- Run keys: `text` (required string; newlines allowed — `\n` renders as a hard
  line break, CRLF/CR are canonicalized to `\n`), `fontFamily`
  (nullable string), `color` (nullable hex), `underline` (bool). No other keys.
- **The face menu is per input.** Offer `inputs[].fontOptions` (the designed
  family's faces plus what the designer opened up for THAT input) — a face
  from another input's list is a `400 font_not_allowed` here.
- **Bold/italic are font faces, not flags.** The app stores each uploaded face
  as its own family (`"Rubik (Rubik Bold)"`). Build a B/I toggle by grouping
  the input's `fontOptions` by `fontName` and switching a run's `fontFamily` to
  the sibling face with `weight >= 600` (bold) / `style === "italic"` (italic);
  the metadata is best-effort — disable the button when no candidate face
  exists. A face dropdown is the reliable fallback.
- Load `richTextOptions.fonts[].url` via `@font-face` to preview faces in your
  editor/dropdown (proxy the font through your backend if the store host lacks
  CORS headers for fonts).
- Show the input's `colorOptions` as swatches when it carries a list (and no
  free picker), nothing when it is `[]`; with `colorOptions: null` show
  `richTextOptions.colors` (the project palette, palette order) plus a free color
  picker — the server then accepts any well-formed hex.
- `maxLength` counts the concatenated plain text; `uppercase` inputs uppercase
  each run server-side (styling survives).
- The rendered PNG is authoritative: styled wrapping (a bold face is wider!)
  and container reflow are computed server-side, so keep using the debounced
  full render as the preview.

### Lists inside rich text (`inputs[].lists: true`)

A rich input the designer flagged with `lists: true` additionally accepts
per-LINE list types in the envelope — the user can mix paragraphs, bulleted
and numbered lists in ONE input:

```jsonc
{ "runs": [ { "text": "Intro\nFirst step\nSecond step\nOutro" } ],
  "lines": ["p", "ul", "ul", "p"] }   // one entry per \n-separated line
```

- `lines[i]` ∈ `"p"` (plain paragraph line) | `"ul"` (bulleted item) | `"ol"`
  (numbered item), one entry per line of the CONCATENATED runs text (split on
  `\n`). Omit `lines` entirely for a value without lists.
- Rendering: consecutive `p` lines form one paragraph (exactly the pre-lists
  rendering); consecutive `ul`/`ol` lines form a list whose items wrap
  individually at `frame.width − listStyle.indent` with a hanging indent, a
  bullet at the line start (image bullets: `listStyle.bulletImageUrl`; `ol`
  always renders the ordinal "1."), `listStyle.itemSpacing` px between items
  and `listStyle.blockSpacing` px between blocks. All `listStyle` values are
  RESOLVED px — never re-derive defaults.
- Sending list lines to an input with `lists: false` → **400
  `lists_not_allowed`**; malformed `lines` (bad value, wrong count) → **400
  `invalid_rich_text`**.
- **If you mirror the layout locally**: each block/item is measured as its own
  text box, and a text engine typically drops the LAST line's leading from a
  box's height (Fabric certainly does: a one-line box is `fontSize × 1.13`
  tall at any line height). Re-insert
  `fontSize × 1.13 × (textStyle.lineHeight − 1)` px BETWEEN elements — never
  after the last one — or your preview will collapse to line height 1 while
  the server render keeps the designed spacing.
- Runs styling (face/color/underline) works inside list items unchanged;
  `maxLength` still counts the concatenated plain text (bullets don't count).
- The stack's total height feeds container reflow like any other text, so
  keep treating the server render as authoritative for overflow.

### Checkbox lists (`inputs[].listCheckboxes: true`)

An input that also allows CHECKBOX lists accepts two more `lines` entries:
`"cb"` (unchecked item) and `"cbx"` (checked item). Consecutive `cb`/`cbx`
lines form ONE checklist — mixing states is the point:

```jsonc
{ "runs": [ { "text": "Opravy stěn\nTmelení lišt\nBroušení oprav" } ],
  "lines": ["cb", "cbx", "cbx"] }
```

- Layout is identical to `ul` items (same indent / spacing); the line-start
  marker is the checkbox. UI-wise: render each item with a clickable checkbox
  that flips its line type between `cb` and `cbx`.
- Marker art: `listStyle.checkboxImageUrl` (unchecked) /
  `listStyle.checkboxCheckedImageUrl` (checked) — admin-picked gallery
  images. A null URL means that state renders the DEFAULT drawn checkbox: a
  rounded square filled with the item's text color, the checked one with a
  white check mark.
- `cb`/`cbx` on an input with `listCheckboxes: false` → **400
  `checkbox_lists_not_allowed`**.

### Checklist components (`inputs[].checklist` non-null)

A designer can add an input that IS one checkbox list (the dedicated
"Zaškrtávací seznam" component). Such inputs carry a non-null `checklist`
object with four capability flags:

```jsonc
"checklist": { "toggle": true, "editText": true, "addItems": true, "removeItems": false }
```

- UI: do NOT render the free WYSIWYG. Render one row per item — checkbox
  (disabled unless `toggle`) + text field (read-only unless `editText`) +
  remove button (only with `removeItems`) — plus an "add item" button (only
  with `addItems`). Seed the rows from `sampleValue` (its envelope's lines
  are the items; `cbx` = pre-checked).
- Value: the ordinary checkbox-list envelope — unstyled runs whose lines are
  all `cb`/`cbx`, e.g.
  `{ "runs": [{"text":"First\nSecond"}], "lines": ["cbx","cb"] }`.
- The flags are a **UI contract** (the server accepts any valid checkbox-list
  value) with one exception: when ALL FOUR are false the input is read-only —
  provided overrides are ignored and the sample renders.

### Containers (`variant.containers`) — smart text areas

A container groups members into a document-like vertical flow. At render time
the server reflows them: a filled text that wraps to more lines pushes the
flow items below it down, a hidden (`hide: true`) member collapses (takes no
space), and the whole flow of a TOP-LEVEL container must fit within
`maxHeight` px measured from the container's `y` downward — otherwise the
export fails with the structured `container_overflow` 400 above
(`containerId` is always the top-level container).

Containers NEST: `memberContainerIds` lists child containers that flow inside
this one — a child is laid out first and shifted as one block, and a
`nested: true` container grows freely (its own `maxHeight` is NOT enforced;
only the outermost bound is). A non-null `gap` replaces the designed spacing
between consecutive flow items of that container with a uniform value
(each container has its own gap — a section can be tight while the page flow
between sections is loose).

TOP-LEVEL containers additionally COLLISION-PUSH each other: walked in
designed-top order, a container whose content would run into a lower,
HORIZONTALLY-overlapping container pushes it (and everything under it,
chained) down by the excess. Designed whitespace absorbs growth first and
there is no pull-up — side-by-side columns (disjoint x-ranges) never
interact. `spaceAfter` (canvas px, null = 0) is the container's guaranteed
clearance below: the landing distance it keeps when pushing (also enforced as
a minimum at designed positions), the floor of the gap after it when nested,
and its margin against the canvas bottom — content that would end below
`variant.height − spaceAfter` fails the export with the same
`container_overflow` 400 (reported on the container that fell off).

**Minimum height (`minHeight`, 2026-11).** A visible container's flow takes at
least `minHeight` px from its `y` even with fewer or shorter items, so what
follows it (the parent's next item, a pushed or attached container) starts no
higher. It is never a bound (`maxHeight` is) and a fully hidden container
still collapses.

**Attached containers (`follows`, 2026-11).** A top-level container with
`follows: {containerId, gap}` is attached below another top-level container:
it always starts `gap` px below that container's ACTUAL content bottom —
pulled UP when the content above shrinks (rows removed, members hidden) and
pushed down when it grows; a fully hidden target hands over its own `y`.
Chains are possible (C attached below B below A). The link binds regardless
of horizontal overlap; the target's `spaceAfter` does not apply between the
two (the link's `gap` does), but collision-push from other containers drawn
above still does. Its `y` / member `frame`s stay the DESIGNED position —
the server preview shows where it really lands.

Containers may also hold DECORATIVE images (checklist icons, separators) the
designer added: an icon overlapping a text rides along with it and disappears
when that text is hidden; an image between items flows as its own item. These
images are not fillable and are NOT listed in `memberInputIds`, so a
client-side mirror cannot account for them exactly — the rendered PNG is the
authoritative preview (it is the server render).

**Image slots in containers (2026-11).** A FILLABLE image slot can flow in a
container too (e.g. a club logo per result row). Such a slot is listed in the
container's `memberImageInputIds` (NOT in `memberInputIds`, which stays
text-only) and its `imageInputs[]` entry carries `containerId`. It behaves
like the decorative images above: a FIXED box (its `frame`) that moves down
when a text above it wraps, rides along with a text it overlaps, and closes
its gap when hidden (`images[<id>] = {"hide": true}` on a hidable slot — or
when its container / the text it rides with is hidden). Nothing about filling
it changes: `scale` / `offsetX|Y` / `rotation` are relative to the frame, so
the picture keeps its place INSIDE the moved frame. `frame` in the listing
stays the DESIGNED box — draw the slot from your preview render if you need
its final position. `y` of a container counts slot frames too; a container
holding only slots is a normal flow item of its parent. Both new fields are
additive: older containers report `memberImageInputIds: []` and free-standing
slots `containerId: null`.

**Hiding a whole container (`hidable: true`).** The designer can let the user
hide a container as ONE unit — e.g. a quote text together with its speech
bubble. Render a toggle per hidable container (label = `name`, fallback
"Skupina prvků N") and, when it is on, send `{ "hide": true }` keyed by the
CONTAINER id in the same `inputs` map you send texts in:

```json
{ "inputs": {
    "95b0...": "Text that stays",
    "0192f...": { "hide": true }
} }
```

Semantics:

- The container and EVERY member of its tree disappear — its texts, the
  decorative images/shapes it carries (not listed in `memberInputIds`, the
  server still hides them) and every nested container. In the flow they
  collapse exactly like hidden members: a hidden nested container takes no
  space in its parent, a hidden top-level container takes none either.
- The container hide WINS over the members' own state, and does not touch
  it: a member's own `{hide}` / text is kept and applies again as soon as the
  container is shown. Keep sending the members' values as usual.
- A container entry accepts ONLY `hide` (a `value`, `runs` or `fontFamily`
  is a `400 invalid_value` with `containerId`); `hide: true` on a container
  with `hidable: false` is a `400 container_not_hidable`. An id that is
  neither an input nor a container of the variant keeps the "unknown ids are
  ignored" rule (a group passes one map to every dimension).
- Group exports share container ids across dimensions (one toggle hides it
  everywhere); multi-page documents address containers per page
  (`pages[].inputs`). Export versions record the hide and hand it back in
  `fill.inputs[<containerId>] = { "hide": true }`.
- If you mirror the reflow client-side: treat every input in the hidden
  container's tree (its `memberInputIds` plus those of each
  `memberContainerIds` child, recursively) as hidden.
- A hidable container may hold NO fillable text at all (only decorative
  images / shapes — e.g. a badge you may drop). It is still listed so you can
  render its toggle: `memberInputIds: []`, `y` = its highest decorative
  member, and it is NOT referenced from its parent's `memberContainerIds`
  (the parent's reflow tree stays as it was). Treat such an entry as a toggle
  only — it has nothing to reflow on your side.

Note: a layer the DESIGNER hid in the admin editor (per-layer eye toggle) is
not part of the template's fillable surface at all — it never appears in
`inputs[]`, `imageInputs[]` or `containers[].memberInputIds`, and the render
treats it exactly like a deleted element (it does not anchor a container and
contributes no gap). You will simply never see such elements in the listing.

Minimal consumer support (recommended): draw the container zone
(`y` → `y + maxHeight` for top-level containers, spanning its members'
frames) as a visual hint that these fields move together, keep anchoring the
per-input affordances at their designed `frame`s (the rendered PNG is always
correct — it IS the server render), and handle the 400 by highlighting the
fields of the whole container TREE (the reported id's `memberInputIds` plus
those of every container reachable through `memberContainerIds`).

Full mirror (optional, recommended for a first-class UX): live placeholder
boxes that grow/reflow while the user types, plus an overflow pre-check that
disables the export button BEFORE the render 400s. Three ingredients, all
owned by this repo (they are contract companions — a change to any of them is
an API contract change):

1. **Fonts.** Wrap points depend on real glyph widths, so measure only with
   the project's actual fonts:
   ```
   GET {API_BASE}/api/projects/{PROJECT_ID}/fonts
   Authorization: Bearer <token>
   ```
   → `[{ "family", "fontName", "faceName", "weight", "style", "url" }]` — one
   row per uploaded face; `family` is the exact Fabric string that
   `inputs[].textStyle.fontFamily` (and rich runs' `fontFamily`) carry. Load
   each via the browser's `FontFace` API (`new FontFace(family, 'url(...)')`,
   `document.fonts.add`, await) and re-measure once loaded. Fonts are
   CORS-restricted: proxy the bytes through your backend if the store host
   doesn't send CORS headers. Measure with a fallback face first if you want
   instant boxes — then snap after the fonts land.

2. **Measurement** — `assets/editor/text_measure.js`
   (`WBoostTextMeasure.measureWrappedHeight(value, frame.width, textStyle)`):
   a dependency-free canvas-2D mirror of the render's Fabric wrap (greedy
   word wrap, break-word chunking, charSpacing = 1/1000 em per grapheme, line
   height `fontSize × 1.13 × lineHeight` with the last line un-multiplied).
   `value` is the string the render would draw — apply `maxLength` truncation
   and `uppercase` first; a value the export omits (empty / locked input)
   keeps rendering the designed text, so keep the designed `frame` for it.
   Rich values pass as segments `[{ text, fontFamily|null }]` (a bold face
   wraps wider). Vendor the file into your app.

3. **Reflow** — `assets/editor/container_layout.js`
   (`WBoostContainerLayout`): vendor the file into your app. For a FLAT,
   texts-only container the algorithm is: designed gaps
   `gap[i] = frame[i].y − (frame[i−1].y + frame[i−1].height)` (members in
   `memberInputIds` order) — or the container's uniform `gap` for every slot
   when it is non-null; the first visible member anchors at `y`; each next
   visible member sits at `previousBottom + its own gap`; hidden members are
   skipped; overflow = `lastVisibleBottom − (y + maxHeight)` when positive —
   the same number the render's `container_overflow` 400 reports
   (`computeGaps` + `computeLayout` implement exactly this). For NESTED
   containers use the module's two-phase API (`prepareFabricContainers` +
   `applyFabricLayout`) over geometry POJOs `{type, inputId, top, left,
   width, height, visible}` — it lays children out bottom-up, flows each
   child as one item in its parent and reports overflow only on top-level
   containers (root results carry `textFlow`: deep member tops in flow
   order, null = hidden). Remember decorative image members are absent from
   the listing, so a mirror of a container that uses them will drift — rely
   on the server preview there.

**Drawing placeholder boxes over the preview.** Both `inputs[].frame` and
`imageInputs[].frame` are in the variant's canvas pixel space, and the export PNG is
rendered at the variant's `width`×`height`. If you display the preview object-contained
in a box of that aspect ratio there is no letterboxing, so a single scale factor
`scale = renderedPreviewWidth / variant.width` maps a frame to screen px:
`left = frame.x*scale`, `top = frame.y*scale`, `width = frame.width*scale`,
`height = frame.height*scale`. This lets you build a "click the placeholder on the
preview → edit in a floating panel" UX instead of a disconnected form.

**Layers list (navigation aid).** Merge `inputs[]`, `imageInputs[]` and `shapeInputs[]` into one
list and sort it by `layerIndex` descending (topmost first) to show a
Photoshop-style layers panel next to the preview: hovering a row highlights the
matching `frame` box, clicking it opens the same editing affordance as clicking
the box itself. Entries with a `null` `layerIndex` (object not locatable on the
canvas) belong at the end of the list. The stack is fixed by the designer —
there is no z-order override on export.

### Recolourable shapes (`variant.shapeInputs`)

A designer can open a vector shape (a band, a badge, a frame line) up for
recolouring. Each `shapeInputs[]` entry is ONE colour field:

- Label it with `name` (fallback "Barva tvaru"); draw its `frame` on the
  preview like the other placeholders (it is a bounding box — a circle's frame
  is its square).
- Offer `colorOptions` as swatches — `colorOptions[0]` is `defaultColor`, the
  designed colour, i.e. the "reset" swatch. When `freeColor` is `true` also
  offer a colour picker; any hex is then accepted and the swatches are only
  suggestions.
- `target` tells the user what changes: `fill`, `stroke` (the border) or
  `both` (fill and border in the SAME colour). It is informational — you
  always send one colour per shape.
- Send `shapeColors: { "<id>": "#rrggbb" }` on `/preview` and `/export`
  (`""` or omitting the id = designed colour). Unknown ids are ignored.
- There is no client-side echo: a colour change needs a new `/preview`.
- In a group, member dimensions share a shape's id, so one pick recolours the
  shape in every dimension (each validates against its own options).
- **`target: "background"` = a text's background** („Pozadí textu“ — the
  designer put a coloured background behind a text's lines and let the user
  recolour it). Its `id` is `<textInputId>:bg` (the text's own input id plus
  `:bg`), its `frame` is the text's frame, and the pick repaints ONLY the
  background (a gradient keeps its stops, each in the new colour). Label it
  "Barva pozadí"; don't draw a second box over an editable text's box —
  offer it from the text's own tools or the side panel instead.

### Movable elements (`variant.movableElements`)

The designer can let the user MOVE an element — a text (locked ones too), a
shape, a decorative image, or a whole top-level container (moved as one block
with all its members) — vertically and/or horizontally, each direction with its
own optional limit. Typical use: a long headline needs room, so the user nudges
the block below it down.

- Offer a move affordance per row: a drag handle on the preview (✥ for both
  axes, ↕ / ↔ for one) constrained to the allowed axes, and/or exact
  "Poloha" number inputs per allowed axis with a "Vrátit" (reset to 0).
- **Clamp every offset to `range`** (`minX ≤ x ≤ maxX`, `minY ≤ y ≤ maxY`,
  canvas px relative to the designed position; a disabled axis is `0…0`).
  `range` is the server's own bound — derived from `limits` and, for an
  unlimited direction (`null`), from where the element is completely off the
  canvas (with `offCanvas: false`: from where its box would leave the artwork,
  the trim box for print) — so a clamped value is never refused. Keep the
  handle of an element that is off the canvas reachable at the nearest edge.
  `limits` is informational ("nahoru až 15 px · dolů bez omezení").
- `frame` is the DESIGNED box; draw the moved box at `frame.x + x`,
  `frame.y + y`. A container's members (`memberIds` — text inputs, image
  slots, decorations) move with it.
- Send `offsets: { "<id>": { "x": …, "y": … } }` on `/preview` and `/export`.
  Omit unmoved elements (`{0, 0}` is accepted too). Values are rounded to
  1/100 px. Errors: `unknown_element`, `move_not_allowed`,
  `offset_out_of_range`, `invalid_value` (see the 400 table).
- A moved top-level container takes part in the container reflow: moved down
  it may push the containers below it, and content running past the canvas bottom
  is a `400 container_overflow` — but the distance the user moved the
  container down does not count while its `offCanvas` is true (a predictor
  subtracts it, also for the containers attached below it via `follows`).
- There is no client-side echo: a move needs a new `/preview` (show the
  outline at the new place meanwhile).
- **Groups:** offsets are PER DIMENSION (`offsets: { "<variantId>": { "<id>":
  {x, y} } }`, see "Template groups") — each size has its own
  `movableElements[].range` (the designer's limits scale with the format).
- **Documents:** per page, inside `pages[<pageId>].offsets` (never shared).

### Repeatable rows (`variant.repeatableRows`)

A designer can draw ONE row of a list — "Skóre + Soupeř", a scorer line, a
row with an opponent's crest — and let the user repeat it: between
`repeat.min` and `repeat.max` rows, `repeat.default` on a fresh fill, each new
row flowing below the previous one inside `parentContainerId`.

- Render the row group as a list: one block per row with the TEMPLATE row's
  fields (`members` — `text` ids are also in `inputs[]`, `image` ids in
  `imageInputs[]`, `shape` ids in `shapeInputs[]`, so read labels / limits /
  options there), a "+ Přidat řádek" button (disabled at `max`) and a remove
  ✕ per row (disabled at `min`). A `container` member is a hidable container
  of the row (usually the row itself) — offer its eye per row.
- Send `rows: { "<containerId>": [ {…row 1…}, {…row 2…}, … ] }` on `/preview`
  and `/export`. The LIST LENGTH IS THE COUNT. Each row object is keyed by
  the template row's member ids — never by slot ids — with the value shapes
  of `inputs` (texts, `{hide: true}` for a container), `images` (pictures:
  `imageId`, `{imageId, scale, …}`, `{hide: true}`) and `shapeColors`
  (`"#rrggbb"`). A member you leave out shows the template row's SAMPLE
  (exactly like a fresh row on the WBoost fill page); `{}` is a whole sample
  row. Removing row 2 of 4 = send the list without it (later rows shift up).
- **Without `rows`** every row shows its `default` count and row 1 keeps
  taking its values from `inputs` / `images` like before (backward
  compatible). Exception: a value addressed to a LATER row by its slot id —
  typically a row merged from hand-numbered copies, whose old ids
  ("Střelec 3") you may still send — shows at least that many rows (the
  export history records that count too). Once you send `rows` for a row, send ALL of that row's values
  there: the same member also in `inputs` / `images` / `shapeColors` is a
  `400 ambiguous_row_value`.
- **Height.** `max` is the hard cap; the rows must also FIT the parent
  container's `maxHeight`. `fitsRows` is the designed-geometry estimate
  (sample texts) — use it to warn ("vejde se ~5 řádků"), not as a hard
  limit: real texts may wrap. A body whose rows do not fit answers the usual
  `400 container_overflow` (on the ROOT container). Gate "+ Přidat řádek"
  on the last preview's success if you want the WBoost page's behaviour.
- Errors: `not_repeatable`, `too_many_rows`, `too_few_rows`,
  `unknown_row_input`, `ambiguous_row_value`, `invalid_value` (see the 400
  table); a refused value inside a row carries `rowContainerId` + `rowIndex`.
- `slots` lists the id every member has in every row (index 0 = the
  template row's own ids; a row merged from hand-numbered copies keeps their
  OLD ids). You do not need them for `rows`; use them for a group
  dimension's `placements` of a row's picture, and to draw per-row boxes if
  you mirror the layout. There are no per-row `frame`s — a row k sits below
  row k−1; the server-rendered preview is authoritative.
- Prefill by name (`inputs[].name`) still only reaches the TEMPLATE row (row
  1); fill further rows through `rows`.
- **Groups:** ONE shared count for every dimension (the same `rows` goes to
  every member). `template.group.repeatableRows[]` lists the group's rows with
  the SMALLEST member's `fitsRows` — the smallest size decides whether
  another row fits; a too-tall row list answers `container_overflow` with
  that dimension's `variantId`.
- **Documents:** per page, inside `pages[<pageId>].rows` (never shared; a
  row member can never be bound to a shared field).
- **History:** a version's `fill.rows` comes back in exactly this shape
  (and those values are NOT repeated in `fill.inputs` / `images` /
  `shapeColors`), so a loaded fill posts back as-is.

### Image placeholders (`variant.imageInputs`)

For each image slot, let the user pick a picture (and, if allowed, position it):

1. **List pickable images** for the slot (its allowed folders; for an
   unrestricted slot — `includesRoot: true` — the whole gallery, where root
   images carry a null/absent `directoryId`/`directoryName`):
   ```
   GET {API_BASE}/api/template-variants/{variantId}/placeholders/{imageInputId}/images
   ```
   → `[{ "id", "url", "directoryId", "directoryName", "uploadedAt" }]`. Show a
   thumbnail picker; the chosen `id` is the `imageId` you send in `images`.

2. **(Optional) upload a new one** — the target folder is the USER'S choice:
   ```
   POST {API_BASE}/api/template-variants/{variantId}/placeholders/{imageInputId}/images
   Content-Type: multipart/form-data    (field `file`; field `directoryId` — see below)
   ```
   → `{ "id", "url", "directoryId" }` (null `directoryId` = gallery root). Use
   the returned `id` as the `imageId`.

   **Max file size: 10 MB** (10 000 000 bytes). A larger upload is rejected with
   **`400`** — check the size client-side before posting so the user gets a
   useful message instead of a bare 400.

   **Format:** PNG / JPEG / GIF / WebP are stored as sent; anything else raster
   (**HEIC/HEIF above all — the default iPhone camera format**) is transcoded to
   JPEG on upload, so the returned `url` may carry a different extension than the
   file you posted. Accept `image/*` in your picker and let the server sort it
   out; don't reject HEIC client-side.

   `directoryId` rules — render the slot's `directories` (+ a "Galerie" root
   option when `includesRoot`) as a folder select next to the upload control:
   - restricted slot whose `directories` span several sub-trees →
     `directoryId` **required**, otherwise **`400`**;
   - restricted slot whose `directories` are ONE folder and its sub-folders
     (`allowedDirectoryIds` names a single folder) → optional, omitted = that
     top folder; any of its sub-folders may be chosen;
   - `includesRoot: true` (unrestricted) → optional; omitted = gallery root;
   - a folder outside `directories` → **`403`**.

3. **Placement** defaults to centered + object-contain inside `frame`. Expose `scale`
   (zoom), the pan and `rotation` (deg) only for the `allow*` flags the slot sets, and
   send them in `images`. `frame` + the variant's `width`/`height` give you the
   geometry for a positioning UI. Leave a slot empty to keep its `defaultImageUrl`
   stand-in.

   **Store the pan as a fraction of the frame, not in pixels.** The same placeholder
   has a DIFFERENT `frame` in every variant of a template, so a pixel pan carries a
   crop from a 1080×1080 into a 1080×1920 wrongly, while the fraction keeps the
   intent. Send it as `offsetXRatio` / `offsetYRatio`:

   ```
   offsetXRatio = panPixels / frame.width          // what you send
   offsetX      = offsetXRatio * frame.width       // what the render resolves it to
   ```

   This is exactly how our own template-group fill page fans ONE placement out over
   every dimension.

   **Drag-to-place UI.** The export is a server render (~1–2 s), so let the user drag
   a local stand-in and let the render catch up. Draw the picture inside a
   frame-sized, `overflow: hidden` box using the render's own math — mirror it
   exactly or the picture visibly jumps when the render lands:

   ```
   contain    = min(frame.width / naturalWidth, frame.height / naturalHeight)
   finalScale = contain * scale                     // drawn size = natural * finalScale
   centre     = frame centre + (offsetXRatio * frame.width, offsetYRatio * frame.height)
   rotation   = degrees, clockwise, about that centre
   ```

   A drag of `Δpx` on screen is `Δpx / (frame.width * displayScale)` of pan — dividing
   by the ON-SCREEN frame size makes the preview's own zoom cancel out. Reveal the
   stand-in on the first gesture and drop it when the next render arrives, so the
   authoritative PNG is what the user sees at rest.

---

## Live preview — supported, but it's a full render

Preview uses the **`/preview` endpoint** — the same render pipeline as the
export (headless Chromium via Gotenberg, ~1–2 s, **uncached**, heavy) but
answered as WebP and never recorded. Implement it as:

- **Initial state:** show `variant.previewImageUrl` if non-null (the cached default
  render). If null, do one render with `{ "inputs": {} }`.
- **On edit:** **debounce ~600–800 ms** after the user stops typing, then POST to
  `preview` with the current inputs and swap the preview image. Show a small spinner
  while rendering. (This mirrors how our own user-fill page debounces at 600 ms.)
- **Or** skip auto-preview and provide an explicit **"Preview"** button — preferred
  if you want to minimize render load. A "Download" button always does a final
  render through `export` (never download the preview bytes — they are WebP and
  the download would not be recorded).
- **Don't** render on every keystroke — each call is a full PNG.
- **Validate before sending** (respect `maxLength`) so you don't trigger `400`s
  during live preview.

### Rendering the PNG in Node (preview or download)

The render call returns raw PNG **binary** — read it as an `ArrayBuffer`/`Buffer`,
not JSON. Node 18+ has global `fetch`:

```js
async function renderVariant(variantId, inputs) {
  const token = await tokenManager.getToken();
  const res = await fetch(
    `${API_BASE}/api/template-variants/${variantId}/export`,
    {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ inputs }),
    },
  );
  if (!res.ok) throw new Error(`export failed: ${res.status}`); // 400/401/403/404/500
  return Buffer.from(await res.arrayBuffer());                  // PNG bytes
}
```

Surface it to your frontend however you prefer — e.g. stream it back from your own
route:

```js
// GET/POST /preview on YOUR backend
const png = await renderVariant(variantId, inputs);
res.set('Content-Type', 'image/png').send(png);
// download: res.set('Content-Disposition', 'attachment; filename="export.png"').send(png);
// or return JSON: { dataUri: `data:image/png;base64,${png.toString('base64')}` }
```

Your frontend's `<img>` then points at *your* `/preview` route (no token needed
client-side). The debounced live-preview logic lives in your frontend; the actual
render always happens here in Node.

---

## End-to-end smoke test (host shell)

```bash
API_BASE=http://localhost:8099
PROJECT_ID=01915ca9-07be-70e9-bf1b-3c84dbedde40

TOKEN=$(curl -sX POST $API_BASE/api/token \
  -d 'grant_type=client_credentials' \
  -d 'client_id=da89105352d907220051561d2721ed21' \
  -d 'client_secret=dd1ec42232fa9a41fef876dd1490f129ea9af9ffe5bf2bc1dcac75cdbbb25983' \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["access_token"])')

# 1. list templates → discover variant ids + input ids
curl -s $API_BASE/api/projects/$PROJECT_ID/templates \
  -H "Authorization: Bearer $TOKEN" -H 'Accept: application/json' | python3 -m json.tool | head -60

# 2. render a variant to PNG (preview == download)
curl -s -X POST $API_BASE/api/template-variants/0191f2be-74be-72e3-95a2-5e5df08897da/export \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"inputs":{"95b025f2-9ea9-40ed-a1e9-737e23a4a953":"Hello world"}}' \
  --output out.png
file out.png   # -> PNG image data, 1080 x 1080
```

---

## Suggested module layout (consuming app)

1. **TokenManager** — `getToken()` returns a cached bearer; refreshes at ~90% TTL or on 401.
2. **`listTemplates(projectId)`** — GET endpoint 1 → parsed array.
3. **`previewVariant(variantId, body)`** / **`exportVariant(variantId, body)`** — `/preview` (WebP) for the screen, `/export` (PNG) for the download.
4. **Groups** — `previewGroupVariant`, `exportGroup` (ZIP), `exportGroupVariant` (PNG) for templates with a non-null `group`.
5. **History** — `listVersions(subject)`, `getVersion(id)`, `updateVersion(id, {name?, pinned?})`.
6. **UI**: Export button → template grid (grouped by `categoryName`) → a GROUP opens its group fill (all dimensions at once), any other template → variant chooser → input form (rules table above) → debounced live preview + Download, with a "Historie exportů" menu.

---

## Template groups (`template.group` non-null)

A **group** is ONE design in several dimensions (e.g. 1:1 + 9:16) that the
user fills **once** — the WBoost web page "Vyplnit a exportovat". A template
whose `group` is non-null is a group; its variants with `groupMember: true`
are the member dimensions. (A variant added by hand to a grouped template has
`groupMember: false` — treat it as an ordinary single variant.)

**Member dimensions share their input ids.** The same text input / image
slot carries the same UUID in every member, so ONE `inputs` / `images` map
fills every dimension. Build the form from the UNION of the members' inputs,
first dimension wins for labels / limits. A dimension that lacks an input
simply ignores it (skipped server-side — same as unknown ids). Each member
still has its own `frame`s, `containers` and canvas size — draw each
dimension's overlay from its own variant.

**Placement is per dimension.** The picture of an image slot is picked once
for the group, but how it sits in the frame differs per dimension (a crop that
works in 1:1 rarely works in 9:16). Send it in `placements`:

```jsonc
POST {API_BASE}/api/template-groups/{groupId}/export
{
  "inputs":  { "<inputId>": "Letní kampaň" },                  // shared, exactly as the variant export
  "images":  { "<imageInputId>": "<galleryImageId>" },         // shared pick (or { "hide": true })
  "placements": {                                              // per dimension
    "<variantId 1:1>":  { "<imageInputId>": { "scale": 1.4, "offsetXRatio": -0.1, "offsetYRatio": 0.05 } },
    "<variantId 9:16>": { "<imageInputId>": { "scale": 1.0, "offsetXRatio": 0,    "offsetYRatio": 0.2 } }
  },
  "shapeColors": { "<shapeInputId>": "#c8102e" },             // shared, exactly as the variant export
  "offsets": {                                                 // per dimension — moved elements (see "Movable elements")
    "<variantId 9:16>": { "<elementId>": { "x": 0, "y": 40 } }
  },
  "rows": {                                                    // shared — ONE row count for every dimension (see "Repeatable rows")
    "<rowContainerId>": [ { "<memberId>": "Domácí" }, { "<memberId>": "Hosté" } ]
  }
}
```

**Rows are shared.** `rows` (see "Repeatable rows") is one list for the whole
group — every dimension renders the same rows; `template.group.repeatableRows[]`
carries the smallest dimension's `fitsRows`. A dimension's `placements` may
address a row's picture by its slot id (`variants[].repeatableRows[].slots[].ids`).

**Moves are per dimension too.** `offsets` is keyed by variantId like
`placements`; each dimension's moves are validated against ITS
`movableElements[].range` (the designer's limits scale per format). Every
member's entry is validated — also on a single-dimension export, because the
recorded version keeps the whole group's fill — and keys that are no member
are ignored.

A dimension's placement REPLACES the shared pick's transform for that slot
(never merged); a dimension without an entry renders the pick centred +
contain. Placements for a slot without a picture are ignored. Transforms obey
each slot's `allow*` flags like the variant export (400 otherwise). Store the
pan as ratios — see "Store the pan as a fraction of the frame".

| Endpoint | Returns | Recorded |
|---|---|---|
| `POST /api/template-groups/{groupId}/preview/{variantId}` | WebP of ONE member dimension | no |
| `POST /api/template-groups/{groupId}/export` | `application/zip` `{group}.zip` with one `{group} - {dimension}.png` per member | yes — one GROUP version |
| `POST /api/template-groups/{groupId}/export/{variantId}` | `image/png` `{group} - {dimension}.png` | yes — the same GROUP version |

- Use the response's `Content-Disposition` filename for the download.
- A `variantId` that is not a member → `404`.
- Validation is strict like the variant export; a failing dimension answers
  its structured 400 with `variantId` (and nothing is recorded). Pre-check
  overflow per dimension if you mirror containers.
- The ZIP renders every dimension in one request (one render each, ~1–2 s
  per dimension) — give the call a generous timeout.
- Image uploads use the per-variant placeholder endpoints of any member that
  carries the slot (the gallery is project-wide, the slot id is shared).

---

## Export history

Every successful `export` (variant or group, from the API or the WBoost web
UI) is snapshotted as a **version** — the fill values only (texts, hides,
fonts, picture picks, placements), never pixels. Identical fills deduplicate
(the version's `exportCount` / `lastExportedAt` move). The history belongs to
the **fill surface**: a GROUP for synchronized templates (one list for all its
dimensions), the VARIANT otherwise — and it is SHARED with everyone who can
fill that surface (the WBoost web UI shows the same list). Unpinned versions
are capped at the 100 most recent per surface; pinned ones are kept forever.

```
GET   {API_BASE}/api/template-groups/{groupId}/export-versions
GET   {API_BASE}/api/template-variants/{variantId}/export-versions
GET   {API_BASE}/api/export-versions/{versionId}
PATCH {API_BASE}/api/export-versions/{versionId}      Content-Type: application/json
```

List rows (pinned first — most recently pinned on top — then freshest first):

```jsonc
{ "id": "…", "subject": "group", "groupId": "…", "variantId": null,
  "name": null,                    // user label (≤ 120 chars); null → list it by lastExportedAt
  "pinned": false, "pinnedAt": null,
  "createdAt": "…", "lastExportedAt": "…", "exportCount": 2,
  "channel": "api",               // channel of the latest export: web | api | mcp | facebook | instagram
  "summary": { "texts": [ { "label": "Nadpis", "value": "Letní kampaň" } ], "pictures": 1, "hidden": 0 } }
```

`GET /api/export-versions/{id}` adds `fill` — **in the export request's own
shape**, ready to put back into your form and send again:

```jsonc
"fill": {
  "inputs": { "<inputId>": "text" | { "value"|"runs"+"lines", "hide", "fontFamily" } },
  "images": { "<imageInputId>": { "imageId": "…", "url": "<public store url>", "scale": 1.4, "offsetXRatio": 0.1 } | { "hide": true } },
  "placements": { "<variantId>": { "<imageInputId>": { … } } },  // group versions only; {} otherwise
  "shapeColors": { "<shapeInputId>": "#c8102e" },                 // {} when no shape was recoloured
  "offsets": { "<elementId>": { "x": 0, "y": 40 } },              // moved elements; a group version: { "<variantId>": { "<elementId>": {…} } }; {} when nothing moved
  "rows": { "<rowContainerId>": [ { "<memberId>": "4 - 4" }, {} ] } // repeatable rows as the bodies send them (one object per shown row); {} for a design without rows
}
```

Repeatable rows come back in `rows` (every row of the design, at its stored
count — the default for a version recorded before the row existed); their
values are NOT also in `inputs` / `images` / `shapeColors`, so the fill posts
back without `ambiguous_row_value`. A group version's `placements` of a row's
picture stay keyed by its slot id.

The fill is seeded **leniently against the current design**: inputs that no
longer exist or got locked are dropped, a rich value on a now-plain input
degrades to its text, a font / picture / transform the slot no longer
allows is dropped, and a move is re-clamped to the element's current `range`
(dropped when the element may no longer move) — a loaded version always
exports again.

`PATCH` curates the shared list: `{ "name": "Finální" }` renames (trimmed; a
blank or `null` name clears it), `{ "pinned": true|false }` pins / unpins;
absent keys are left alone. It answers the updated version (with `fill`).

## Multi-page documents (`template.document` non-null)

A **document** binds ordinary templates into ONE ordered, exportable unit —
e.g. a 4-page price offer. One page size per document; each page is a
template + its variant of that size. Pages are listed in
`GET /api/projects/{projectId}/templates` as usual, with
`document: {id, name, position, pageId}` (null for ordinary templates) —
hide them from a "templates" list and present the document instead.

- `GET /api/projects/{projectId}/template-documents` / `GET /api/template-documents/{id}`
  → `{id, name, position, categoryId, categoryName, createdAt, dimension,
  preset, unit, unitWidth, unitHeight, width, height, printFormat, bleedMm,
  cropMarks, pages[], fields[]}`.
  - `pages[]`: `{id (pageId), position, templateId, templateName, variant}`, where
    `variant` has exactly the `variants[]` shape of the templates listing
    (inputs, frames, imageInputs, shapeInputs …).
  - `fields[]` (**shared fields**): `{id, name, kind: "text"|"image"|"shape",
    bindings: [{pageId, templateId, inputId, valid}], maxLength, richText,
    textMode, hidable, allowedDirectoryIds}`. One value fills the bound input
    on every page. `valid: false` = the input was deleted from the page; ignore it.
    - `textMode` (text): the richest value EVERY valid bound input accepts —
      `"plain"` (string / `{value}`), `"rich"` (`{runs}`), `"list"` (`{runs,
      lines}` with list blocks), `"checklist"` (a checklist value; a
      checklist binds only to checklists). Send that shape as the field value.
    - `kind: "shape"`: a recolourable shape on each bound page; the value is
      `"#rrggbb"` (`""` = each page's designed colour). Offer only colours
      every bound shape allows (`pages[].variant.shapeInputs`).
    - `richText` (text): EVERY valid bound input is `richText` → the field
      may carry a rich value (`{runs}`); otherwise send a string / `{value}`.
      Font choices stay per input — intersect the bound inputs'
      `pages[].variant.inputs[].fontOptions` if you offer one for the field.
    - `hidable`: every valid bound input / slot is hidable → `{hide: true}`
      as the field value hides it on every page.
    - `allowedDirectoryIds` (image): the gallery folders a pick may come
      from — the INTERSECTION of the bound slots' EFFECTIVE folders (each
      slot's allowed folders plus all their sub-folders), so the list
      already names every usable sub-folder: filter picks by plain
      membership. `null` = any folder; `[]` = the slots share no folder (no
      pick passes every page).
      Always `null` for text.
- **Pages never share values implicitly.** Two pages may carry the SAME
  inputId (a duplicated template); their values are still per page. Only a
  shared field joins them.
- **Preview one page**: `POST /api/template-documents/{id}/preview/{pageId}` →
  WebP, recorded nowhere.
- **Export the whole document**: `POST /api/template-documents/{id}/export` →
  ONE file.

  Body:

  ```json
  {
    "format": "pdf-screen",
    "fields": { "<fieldId>": "Lucie Svobodová" },
    "pages": {
      "<pageId>": { "inputs": { "<inputId>": "…" }, "images": { … }, "shapeColors": { … }, "offsets": { "<elementId>": { "x": 0, "y": 40 } }, "rows": { "<rowContainerId>": [ { … }, { … } ] } }
    }
  }
  ```

  - `format`:
    - `"pdf-screen"` (default): sRGB, ~150 ppi, for sending.
    - `"pdf"`: multi-page PDF/X-1a with bleed + crop marks. Print documents
      only (`printFormat: true`); otherwise 400 `pdf_not_available`.
    - `"png"`: a ZIP of `{document} - {nn} - {page}.png`, in page order.
  - Each `pages` entry is the single-variant export body of that page's
    variant. A shared field's value WINS over the page's own value for its
    bound input — but only its TEXT: a page's own `hide` / `fontFamily` for
    that input are kept unless the field value sets them (e.g.
    `pages[p].inputs[i] = {hide: true}` hides a shared subtitle on page `p`
    only). For a shared image field, a page may send only a transform
    (`images[inputId] = {scale, …}`); the shared pick supplies the `imageId`.
    `offsets` (the page's moved elements, keyed by its variant's
    `movableElements[].id`) is page-only — never shared, never a field.
    So is `rows` (the page's repeatable rows, see "Repeatable rows" — a
    row member is never bindable to a shared field).
  - Strict like every API render: every page is resolved before any renders.
    400 bodies are the usual `{error, code, …}` plus `pageId` (and
    `variantId`).
  - `invalid_format` / `pdf_not_available` / `document_empty` are
    document-level codes.
  - `"allowUnfilled": true` (top level, optional) exports even though pages
    still show grey stand-in pictures left by an AI scan; without it such an
    export answers 400 `unfilled_pictures` (`count` summed over the pages,
    `variantId` of the first such page, `editorUrl`) — see the variant
    `/export` above.
- **Writes** (designer + project owner; others get 403). Each answers the
  document as it is afterwards:
  - `POST /api/projects/{projectId}/template-documents`
    `{name, categoryId?, dimension {unit, unitWidth, unitHeight, preset?, bleedMm?, cropMarks?}, templateIds?}` → 201.
    `preset` accepts `"4:5"` / `"9:16"` only — `"1:1"` is retired for new
    formats (400; send `px` 1080 × 1080 instead). Existing variants still
    report `preset: "1:1"`.
    **Print setup (mm / cm only, 2026-11-10):** `bleedMm` = bleed per side,
    0–10 mm (0 = none), **omitted → 5**. `cropMarks` = boolean (each mark starts
    3 mm from the trim and is 5 mm long); **omitted → no crop marks**, so send
    `cropMarks: true` for the usual print setup. Refusals are structured
    `400 {error, code}`: `invalid_bleed` (out of range or not a number),
    `invalid_crop_marks` (not a boolean), `print_setup_not_available` (a bleed
    above 0 or `cropMarks: true` on a px / preset document).
  - `PATCH /api/template-documents/{id}` `{name?, categoryId?, bleedMm?, cropMarks?}`
    — an absent key is left untouched; `categoryId: null` removes the
    category. `bleedMm` / `cropMarks` apply to the document AND every page, validated
    like on create (same 400 codes; `null` = off); a refused value
    changes nothing, not even the name in the same body.
  - `PUT /api/template-documents/{id}/pages` `{templateIds: [...]}` — the WHOLE
    ordered list: attach, detach and reorder in one call. A detached template
    returns to the listing.
  - `POST /api/template-documents/{id}/pages` `{name, position?}` — a blank
    page in the document size.
  - `PUT /api/template-documents/{id}/fields` `{fields: [{id?, name, kind: "text"|"image"|"shape", bindings: [{pageId, inputId}]}]}` —
    the WHOLE list. Keep `id` to keep a field. At most one binding per page.
  - `DELETE /api/template-documents/{id}` — dissolves the document only (the
    pages return to the listing) → 204.
  - Refusals → 400 `{error, code, templateId?}`:
    - `template_grouped`: synchronized templates can't be pages.
    - `template_not_found`: other project or unknown id.
    - `no_matching_variant`: no variant of the document size.
    - `template_in_other_document`
    - `duplicate_page`
    - `too_many_pages`: 30 max.
    - `invalid_binding`
- **Export history** — every document export (web, API, MCP) and every
  saved draft ("Uložit rozpracované" on the web) is a version; the same
  shared list the web document fill page shows. Same semantics as the
  variant history: deduplicated by content, pinned first (most recently
  pinned on top), then freshest; unpinned versions beyond 100 are pruned.

  ```
  GET   {API_BASE}/api/template-documents/{documentId}/export-versions
  GET   {API_BASE}/api/template-document-export-versions/{versionId}
  PATCH {API_BASE}/api/template-document-export-versions/{versionId}   Content-Type: application/json
  ```

  List rows: `{id, documentId, name, pinned, pinnedAt, draft, createdAt,
  lastExportedAt, exportCount, channel, summary: {texts: [{label, value}],
  pictures, hidden}}` (`draft: true` = saved work, never exported).

  The detail adds `fill` in the **document export body's own shape**, ready
  to load into your form and send back to `/export`:

  ```jsonc
  "fill": {
    "fields": { "<fieldId>": "Lucie Svobodová" },          // text: string | {value|runs, …}; image: {imageId, url} | {hide: true}
    "pages": {
      "<pageId>": { "inputs": { … }, "images": { … }, "shapeColors": { … }, "offsets": { … }, "rows": { … } }
    }
  }
  ```

  `pages` is complete — shared values are already fanned out into every
  bound input; `fields` re-collects each shared field's value (from its
  first bound page) for a form that shows the field once. Seeded leniently
  against the CURRENT design exactly like a variant version (removed /
  locked inputs dropped, disallowed fonts / pictures / transforms dropped);
  a page added since is absent (it exports as designed).

  `PATCH` `{name?: string|null, pinned?: bool}` renames / pins; absent keys
  are left alone; `{}` → 400. Answers the updated detail. Anyone who may
  export the document may read and curate its history.
