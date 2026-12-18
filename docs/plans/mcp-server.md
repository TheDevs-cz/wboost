# Implementation Plan — wboost MCP Server (per-user authenticated agent gateway)

> **Audience:** the implementing Claude Code agent (orchestrator + subagents). Self-contained hand-off.
> **Repo:** `/Users/janmikes/www/brand-manuals` — Symfony 8, FrankenPHP, PostgreSQL 16, namespace `WBoost\Web`.
> **UI language:** Czech (user-facing strings). Code, docs and MCP tool descriptions: **English**.
> **Quality gates:** `docker compose exec web composer phpstan` (level max) + `docker compose exec web vendor/bin/phpunit` must stay green after **every** task.
> **Status:** approved. Scope = "spine + create from scratch", auth = "PAT now, OAuth-shaped".
> **This file is the single source of truth for progress.** See §2 for the protocol.

---

## 0. Locked product decisions — do NOT relitigate

1. **Goal.** A remote MCP server at `/_mcp` that lets a user drive wboost from Claude Code / claude.ai / ChatGPT: discover projects and templates, render and export filled variants, and **author new template variants from a described design**.
2. **The reference image never reaches the server.** The user drops it into their chat; the host model sees it natively. The server supplies *vocabulary* (fonts, brand colours, dimensions, DSL grammar), not vision.
3. **The public interface is a semantic DSL, never raw Fabric JSON.** Agents author a compact document; the server compiles it to a Fabric canvas and owns every invariant (§4). Rationale: ~50 keys/object of Fabric boilerplate, plus invariants no JSON schema can express.
4. **Full-document semantics.** `set_design` always replaces the whole design. No patch operations — patch sequences accumulate drift and are not reproducible. Element identity is carried by agent-chosen **slug ids** mapped to server-owned UUIDs.
5. **Accuracy > everything.** Every design call runs deterministic lint + server-side text measurement *before* spending a render. The Gotenberg render remains the arbiter.
6. **Drafts, never destruction.** v1 exposes **no** delete tool. Writes create or replace drafts. Every write returns a rendered preview **and** an `editorUrl` — never a bare "OK".
7. **Synchronous by default.** Single render ≈ 1.0–1.5 s, group of 3 ≈ 5 s — all well inside a chat client's ~25 s tool ceiling. Only user-scaled work (bulk export) gets a job handle. **Stage 7, optional.**
8. **Buffered responses only. No SSE.** Under FrankenPHP a flushing `StreamedResponse` corrupts the *next* request — already the reason `TemplateVariantImageRenderer::render()` buffers. See §6 R1.
9. **Auth: personal access tokens now, shaped so OAuth 2.1 drops in later.** Scopes, audience semantics, `WWW-Authenticate` challenges and `/.well-known/oauth-protected-resource` exist from day one. Full OAuth is Stage 8 (backlog).
10. **Authorisation reuses the existing voters.** The authenticator resolves a real `User`; `isGranted()` then behaves exactly as on the web. **No parallel permission model.** Scopes are a *second, narrowing* axis: effective permission = role ∩ scope.
11. **Tool budget: ~25 tools, soft (raised from a hard 15 on 2026-10-30).** Every tool's description + schema rides in the host model's context each turn, and overlapping tools cause wrong picks — so the real rule is *distinctness*: a new tool must not plausibly compete with an existing one for the same request. Past ~25, review the surface (merge, or rely on host-side tool search) before adding more. **Extend vs new:** extend an existing tool when it is the same subject with the same parameter shape plus an optional field; add a new tool when the subject or the parameter shape differs (a merged tool would need either-or parameters — the main cause of wrong calls).

---

## 1. House style (verified — match exactly)

The general conventions are documented in `docs/plans/admin-user-management.md` §1 and still hold. MCP-relevant subset + deltas:

- **Config files are PHP**, not YAML: `config/packages/<name>.php` returning `App::config([...])` (see `security.php`, `messenger.php`, `league_oauth2_server.php`). Route files: `config/routes/<name>.php`.
- **Commands** (`src/Message/<Domain>/`): `readonly final class`, constructor-promoted **public** props, no attributes. Nullable = `null|string`, never `?string`.
- **Handlers** (`src/MessageHandler/<Domain>/`): `#[AsMessageHandler] readonly final class`, single `__invoke(): void`. Create-handlers persist via repo `add()`; edit-handlers just mutate (the `command_bus` `doctrine_transaction` middleware flushes — **never call `flush()`**).
- **Read models:** `src/Query/Get<X>.php`, `readonly final`, injected directly (not via bus).
- **Identity/time:** `WBoost\Web\Services\ProvideIdentity::next()` (UUID v7), `Psr\Clock\ClockInterface::now()`.
- **Voters** (`src/Services/Security/`): `final class XVoter extends Voter`, inject `Security`, ADMIN god-mode short-circuit first.
- **DTOs are not services.** Only `*Provider.php` / `*Processor.php` are autowired under `src/Api/`. For `src/Mcp/` the autowire rule is set in Stage 0 — **tool classes are services, DTOs are not**.
- **Doctrine entities are NEVER the transport shape.** Same rule as `src/Api/` — MCP tools return dedicated response DTOs.
- **PHPStan level max:** narrow every `mixed`. `json_decode(...)` results need `assert(is_array(...))` + shape docblocks.
- **Tests:** `tests/Mcp/` mirroring `tests/Api/`. Reuse `tests/DataFixtures/TestDataFixture.php` and the `Fakes/FakeTemplateVariantImageRenderer` (it emits **format-matching** bytes — a PNG magic-byte assertion cannot pass when WebP was requested).
- **Console commands are THIN WRAPPERS — test the logic, never the command** (user instruction, 2026-08-06). A command reads input, delegates, renders. No loops that decide, no business predicates in `execute()`. Anything worth asserting lives in an ordinary class with a plain-`TestCase` unit test; integration coverage drives the **message bus**, not `CommandTester`. Scraping `getDisplay()` for behaviour is the anti-pattern this rule exists to stop. (Also: Symfony 8's `KernelTestCase::runCommand()` cannot run a command that prints a table — its `TestOutput` throws on `section()` — so command-level testing is a dead end anyway.)

---

## 2. Idempotency protocol — READ THIS FIRST

Any agent, at any time, in a fresh session:

1. **Read this file top to bottom.** §0 and §4 are non-negotiable context.
2. **Determine actual state from the repo, not from the checkboxes.** Each task has a **`Done when`** line containing a command or a file assertion. Run it. The checkbox is a hint; the repo is the truth. If `Done when` passes but the box is unchecked, check it and move on.
3. **Pick the lowest-numbered task whose `Depends` are all satisfied and whose `Done when` fails.**
4. **Implement exactly that task.** Do not bundle tasks. Do not start the next one.
5. **Run both quality gates.** `docker compose exec web composer phpstan` and `docker compose exec web vendor/bin/phpunit`. Both green, no exceptions.
6. **Update this file**: tick the box, append one line to §9 Progress log (`YYYY-MM-DD — S<n>-T<n> — <one line what landed>`).
7. **Commit and push to `main`** (repo convention: commit + push per delivered task). Message: `feat(mcp): <task title>` / `test(mcp): …` / `chore(mcp): …`.
8. If a task turns out to be wrong or blocked: **do not silently redesign.** Append a note to §7 Open questions and stop, or pick the next independent task.

**Never mark a task done that you did not verify.** A false checkbox costs the next agent more than an unfinished task.

---

## 3. Architecture

### 3.1 What we reuse (do not rebuild)

| Concern | Existing code |
|---|---|
| Render to image | `src/Services/Editor/TemplateVariantImageRenderer.php` — `render()` / `renderToBytes()`, `RenderImageFormat::Png|Webp`, strict container overflow, Gotenberg + inlined Fabric v7 |
| Text override resolution | `src/Services/SocialNetwork/ResolveTextOverrides.php` (+ `ResolveRichTextOptions`, `RichText`) |
| Image override resolution | `src/Services/SocialNetwork/ResolveImageOverrides.php`, `ImagePlacement` |
| Text ↔ input binding | `src/Services/SocialNetwork/TextInputObjectBinder.php` (**positional contract**, §4.1) |
| Placeholder geometry | `src/Services/SocialNetwork/CanvasPlaceholderGeometry.php` |
| Server-side canvas construction (precedent) | `src/Services/Editor/BackgroundLayer.php`, `src/Services/TemplateGroup/CanvasDesignProjector.php` |
| Canvas persistence | `EditTemplateVariantCanvasEditor` → `EditTemplateVariantCanvasHandler` |
| Template/variant/group creation | `src/Message/Template/*`, `src/Message/TemplateGroup/*` |
| Fonts | `src/Query/GetFonts.php`, `Font::$faces`, `FontLib\Font` (already used in `AddFontHandler`) |
| Brand colours | `GetManuals::allForProject` via `ResolveRichTextOptions` |
| Gallery | `src/Entity/FileUpload.php`, `FileDirectory`, `PlaceholderAllowedDirectories`, `PlaceholderImageUploader` |
| Authorisation | `ProjectVoter`, `TemplateVoter`, `TemplateVariantVoter`, `TemplateGroupVoter`, `TemplateCategoryVoter` |
| Usage tracking | `src/Services/Usage/RecordExportUsage.php`, `ExportChannel` |
| Async infra | `config/packages/messenger.php` — `async` doctrine transport + prod `messenger-consumer` |
| PSR-7 | `nyholm/psr7` already installed (`config/packages/nyholm_psr7.yaml`) — required by the MCP HTTP transport |

### 3.2 What we build

```
src/Mcp/
  Tool/                       one invokable class per tool, #[McpTool]
  Response/                   response DTOs (readonly final, scalars/VOs only)
  Design/
    Dsl/DesignDocument.php    parsed DSL value object (+ Element VOs)
    DesignCompiler.php        DSL → Fabric canvas JSON + EditorTextInput[] + EditorImageInput[]
    DesignDecompiler.php      Fabric canvas JSON → DSL (round-trip)
    Geometry/GridResolver.php semantic anchors/grid → canvas px
    Lint/DesignLinter.php     deterministic warnings
    Measure/TextMeasurer.php  php-font-lib advance-width wrap estimate
    Archetype/                layout skeletons (JSON + loader)
  Security/
    McpTokenAuthenticator.php
    McpScope.php              enum
    McpScopeChecker.php       tool gating + tools/list filtering
  Exception/
src/Entity/McpAccessToken.php
src/Message/Mcp/ + src/MessageHandler/Mcp/
config/packages/mcp.php
config/routes/mcp.php
docs/mcp/                     connect guide + recommended prompts (public docs)
skills/wboost-design/         the Skill shipped alongside the connector
tests/Mcp/
```

### 3.3 The tool surface (the public interface — soft budget ~25, see §0.11)

| # | Tool | Scope | Voter gate | Returns |
|---|---|---|---|---|
| 1 | `get_context` | `templates:read` | — (user's own) | user, role, projects[{id,name,fonts[],colors[],dimensions[],counts}] |
| 2 | `find_templates` | `templates:read` | `ProjectVoter::VIEW` | templates + variant summaries |
| 3 | `describe_variant` | `templates:read` | `TemplateVariantVoter::VIEW` | dimension, inputs[], imageInputs[], containers[], design (DSL) |
| 4 | `list_gallery` | `templates:read` | `ProjectVoter::VIEW` | directories + images |
| 5 | `render_variant` | `templates:read` | `TemplateVariantVoter::VIEW` | **image** (WebP, downscaled) |
| 6 | `export_variant` | `templates:export` | `TemplateVariantVoter::VIEW` | **image** (PNG, full size) |
| 7 | `list_archetypes` | `templates:design` | — | archetype catalogue |
| 8 | `preview_design` | `templates:design` | `TemplateVariantVoter::EDIT` | **image** + warnings[] — **does not persist** |
| 9 | `set_design` | `templates:design` | `TemplateVariantVoter::EDIT` | image + editorUrl + warnings[] |
| 10 | `get_design` | `templates:design` | `TemplateVariantVoter::EDIT` | DSL |
| 11 | `create_template` | `templates:design` | `TemplateVoter::ADD` + `ROLE_DESIGNER` | templateId + editorUrl |
| 12 | `add_variant` | `templates:design` | `TemplateVariantVoter::ADD` | variantId + editorUrl |
| 13 | `create_group` | `templates:design` | `ROLE_DESIGNER` + `ProjectVoter::EDIT` | groupId + variantIds |
| 14 | `upload_image` | `gallery:write` | `ProjectVoter::VIEW` | imageId + url |
| 15 | *(reserved)* | | | Stage 7 `bulk_export` / `get_job` |
| 16 | `manage_document` | `templates:design` | `TemplateDocumentVoter::EDIT` | document summary + editorUrl/fillUrl — see `multipage-documents.md` §8 |
| 17 | `export_document` | `templates:export` | `TemplateDocumentVoter::VIEW` | PDF / ZIP — see `multipage-documents.md` §8 |
| 18 | `document_history` | `templates:export` | `TemplateDocumentVoter::VIEW` | versions list / one with fill (list, get, rename, pin, unpin, save_draft) — see `templates-documents.md` |

`tools/list` MUST be filtered by the token's scopes ∩ the user's roles — a read-only token must not learn the design tools exist.

### 3.4 The DSL (v1 grammar)

```jsonc
{
  "canvas": { "width": 1080, "height": 1080, "background": { "image": "<assetId>", "fill": "#111111" } },
  "elements": [
    { "kind": "text", "id": "headline",           // slug, stable across set_design calls
      "text": "SLEVA 50 %",                       // designed stand-in / sample
      "at": { "area": "top", "col": [1, 12], "marginX": 80, "offsetY": 40 },  // semantic (preferred)
      "x": 80, "y": 120, "width": 920,            // absolute px (escape hatch; wins if present)
      "font": "Hero New (Hero New ExtraBold)",    // MUST be a face from get_context
      "size": 96, "color": "#ffffff", "align": "left", "lineHeight": 1.16,
      "input": { "name": "Nadpis", "maxLength": 24, "uppercase": true,
                 "hidable": false, "locked": false, "richText": false,
                 "sampleValue": "SLEVA 50 %" } },

    { "kind": "image", "id": "photo",
      "at": { "area": "bottom", "col": [1, 12] }, "height": 480,
      "asset": "<assetId>",                       // stand-in picture (optional)
      "input": { "name": "Foto", "placeholder": true, "allowMove": true,
                 "allowResize": true, "allowRotate": false, "hidable": true,
                 "allowedDirectories": [] } },
    // "mirror": true flips a DECORATIVE image horizontally (editor "Zrcadlit
    // vodorovně", Fabric flipX); rejected on a fillable placeholder.

    { "kind": "shape", "id": "panel",             // vector block; always decorative
      "shape": "rectangle",                       // rectangle|square|circle|ellipse|triangle|line|star
      "at": { "area": "middle", "col": [2, 11] }, "height": 300,
      "fill": { "type": "linear", "angle": 45, "from": "#ff0000", "to": "#0000ff" },  // or "#c8102e"
      "stroke": "#00aa00", "strokeWidth": 4, "strokeStyle": "dashed",  // solid|dashed|dotted
      "cornerRadius": 18,                         // Rect-backed kinds only
      "opacity": 0.6, "name": "Panel", "locked": false },

    { "kind": "background", "id": "bg", "asset": "<assetId>", "fillable": false },

    { "kind": "container", "id": "body",
      "members": ["headline", "subhead"], "children": [],
      "maxHeight": 400, "gap": 24, "spaceAfter": 60 }
  ]
}
```

Rules:
- `id` is an agent-chosen slug, unique per document, stable across replacements. The compiler maps slug → the existing `inputId` UUID when the slug already exists on the variant, and mints a fresh UUID otherwise. **This is what makes editing safe.**
- Missing optional keys take documented defaults (see §4.2). The DSL is deliberately small; anything not expressible in it is a Stage-6+ extension, not an ad-hoc Fabric escape.
- `kind: "background"` is at most one per document and always compiles to stack index 0.
- `kind: "shape"` (added 2026-08-12) is decorative by definition: no input block, never in `inputs[]` / `imageInputs[]`, so the fill and export contracts are untouched. It still carries an `inputId` — the container / group-sync join key — and may therefore be a container member, like a decorative image. Gradients are two-stop and compile in `gradientUnits: "percentage"`, so they survive every rescale (designer resize, cross-dimension projection, print-resolution export).
- Element order in `elements[]` is the **stack order** (bottom → top).

---

## 4. Compiler invariants — the correctness core

**Every one of these is a test in `tests/Mcp/Design/`.** A compiler that violates any of them produces a variant that renders wrong, exports wrong, or breaks the fill page.

### 4.1 Binding & identity

1. **Positional textbox↔input contract.** `TextInputObjectBinder` binds the *i-th VISIBLE Textbox object* to `inputs[i]`. Therefore: the emitted `inputs[]` array order MUST equal the order of visible Textbox objects in `canvas.objects[]`. Non-textbox objects never appear in `inputs[]`.
2. `inputId` (UUID v4 string) is stamped on the canvas object **and** mirrored on the `EditorTextInput` / `EditorImageInput` entry.
3. Objects with `visible: false` are excluded from `inputs[]` and `imageInputs[]` (design-hidden layers are not fillable).
   *(S4-T4 note: **vacuous in DSL v1** — there is no `visible` key in any parser key set, so the compiler cannot emit a hidden object. Both halves are tested anyway (the DSL has no such key; no compiled object carries `visible`) so a future DSL extension cannot quietly break it.)*
4. `imageInputs[]` contains only image objects with `imagePlaceholder: true` and `visible !== false`; they bind by their own `inputId` (reliable), not positionally.

### 4.2 Fabric object shape

5. `originX: 'left'`, `originY: 'top'` on every object. Fabric v7 defaults to `center` — omitting these misplaces everything relative to legacy data and the renderer.
6. Textboxes carry `width` (the wrap width). Height is Fabric-computed; never author it.
7. Custom properties must be exactly the set in `assets/controllers/canvas_custom_properties.js` → `CANVAS_CUSTOM_PROPERTIES`. **That JS file is the source of truth**; the compiler mirrors it and a test asserts the two lists agree.
8. Editor-only interaction flags (`lockScalingX`, `hasControls`, `selectable`, `evented`) are NOT serialized by Fabric and MUST NOT be authored — the editor re-derives them on load (`applyTextboxDefaults` / `applyEditorLock`).
   ⚠️ **CORRECTED 2026-08-06 (S4-T4): `editorLocked` does NOT belong in that list.** It IS a `CANVAS_CUSTOM_PROPERTY`, it IS persisted, and it is the **input** to `applyEditorLock()`, not its output. `BackgroundLayer::buildObject()` seeds it `true` — and invariant 12 mandates using that builder — so a compiler that refused to author it would fight the very helper it is told to call. Rule: author it **only** where `BackgroundLayer` puts it (the background layer), never elsewhere.
9. Image objects need `src` (the public URL via `UploaderHelper::getPublicPath`) **and** `assetPath` (+ `assetId` where known), or `AssetInliner` cannot inline them for headless Chromium.
10. `fontFamily` must be an exact face string from the project's fonts (e.g. `"Hero New (Hero New ExtraBold)"`). Unknown family → hard error naming the allowed list (mirror the `font_not_allowed` pattern).

### 4.3 Background

11. At most ONE object with `isBackground: true`, at stack index 0.
12. New variants are `BackgroundMode::Layer`. Build the object via `BackgroundLayer::buildObject()` — never hand-roll the cover transform (`scale = max(cw/iw, ch/ih)`, anchored top-left).
13. After save, `template_variant.background_image` is the denormalized pointer to the layer's `assetPath`. `EditTemplateVariantCanvasHandler` already syncs this — route all canvas writes through `EditTemplateVariantCanvasEditor` so it cannot drift.
14. A layer-mode variant with no background renders a transparent PNG. That is legal, not an error.

### 4.4 Containers

15. Containers live as a top-level `containers` key **inside** the canvas JSON, shape `[{id, maxHeight, memberInputIds, memberContainerIds, gap?, spaceAfter?}]`.
16. `memberInputIds` is in **flow order** = ascending designed `top`. The compiler re-derives it; it does not trust DSL order.
17. Sanitization must match `sanitizedContainers()` in `assets/controllers/canvas_payload.js` — to a fixpoint: ≥2 members counting children, no self-reference, no cycles, one parent per child, existing ids only, `gap`/`spaceAfter` finite ≥ 0 or absent. Degenerate containers are dropped, never left inert.
18. Fillable image placeholders and the background layer are **never** container members. Decorative images may be.
19. `CanvasContainer` (`src/Value/CanvasContainer.php`) parses defensively and must never throw on compiler output — a test round-trips compiler → `CanvasContainer` for every fixture.

### 4.5 Persistence

> **Added by S4-T4 — decisions §4 did not specify, now binding:**
> - **Slug naming is `src/Mcp/Design/DesignSlug.php`** (ASCII-transliterate → lowercase → `-` → dedupe `-2`/`-3`, capped 64). Persisted inputs carry **no** slug and `CANVAS_CUSTOM_PROPERTIES` is closed, so a slug cannot be stashed on the object — it must be re-derived identically on both sides. **S4-T5's decompiler MUST name slugs through `DesignSlug`**, or a `get_design` → `set_design` round trip re-mints every inputId and breaks §4.1's whole point. `DesignIdentity::fromMap()` exists so S5-T3 can supply an authoritative mapping instead.
> - **`inputId` is UUID v4** — verified against production: all 79 `inputs[]`/`image_inputs[]` entries carry version nibble `4`, zero v7. `ProvideIdentity::next()` (v7) is for **entity** ids only.
> - **A `background` element with `fillable: true` and no `asset` is a compile error.** The Phase-B contract is that an unfilled background renders the *designed* picture; with no asset there is no object to carry the flag, so compiling it would silently drop `fillable`. Everything else about a missing background stays legal (invariant 14).
> - **Fit rules:** a fillable placeholder fills its rect **exactly** (the rect *is* the API/fill-page frame); a decorative image is **contain-fitted and centred**, never distorted. Both round-trip losslessly.


20. All canvas writes go through `EditTemplateVariantCanvasEditor`. **No direct `$variant->editCanvas()` from MCP code.**
21. `previewImageDataUri` is browser-produced and unavailable here. Pass `''` (the handler then keeps the existing thumbnail) and render + store the thumbnail server-side in the same task — see S5-T3.
22. Group-created variants (`variant->group !== null`) MUST be rejected by `set_design` with an error pointing at the group tools, mirroring `TemplateVariantEditorController`'s redirect.
   *(S4-T4 note: **not enforceable in the compiler** and deliberately not enforced there — `preview_design` legitimately compiles for variants it never writes. This belongs at **S5-T3's write boundary**. The compiler test pins the reason: no `TemplateVariant` appears in its signature or imports.)*

---

## 5. Stages & tasks

> **⚠️ SEQUENCING CHANGED 2026-08-06, at the user's explicit request.** After Milestone A shipped
> and went live on prod, the user asked for *"one command installation for claude code/chatgpt"*
> with the token *"generated automatically for anyone"*. That reorders the remaining work:
>
> 1. **Stage 6 packaging (S6-T3/T4/T5) pulled forward**, scoped to the SIX shipped tools only —
>    plugin + marketplace in this (public) repo, a Skill teaching the read/render/export loop, and
>    `docs/mcp/`. The Skill is written so a "Designing new templates" section slots in later.
> 2. **Stage 8 (OAuth 2.1) pulled forward**, because it is the ONLY thing that satisfies the actual
>    request: claude.ai and ChatGPT connectors do not support custom headers, so a PAT cannot reach
>    them at all. OAuth is added ALONGSIDE PATs, never replacing them (§0.9 was built for exactly
>    this). The deciding sub-task is **S8-T4 (Dynamic Client Registration)** — without it, "zero
>    config" is not reachable for those clients.
> 3. **Stages 4 and 5 (the DSL compiler and the design tools) are DEFERRED** behind the above. They
>    remain the largest and most accuracy-critical part of the plan; nothing about them changes.
>
> Milestone B ("create from scratch") therefore now comes after packaging + OAuth.


Legend: `[ ]` todo · `[x]` done · **Done when** = the verification an agent runs to decide.

### Stage 0 — Foundations & transport

- [x] **S0-T1 — Install the MCP SDK + bundle.**
  **How:** `docker compose exec web composer require mcp/sdk symfony/mcp-bundle`. Pin exact versions in `composer.json` (the bundle is experimental — floating constraints will break a later build). Register the bundle in `config/bundles.php` if Flex does not.
  **Done when:** `docker compose exec web composer show -D | grep -E 'mcp/sdk|symfony/mcp-bundle'` lists both AND `grep -q McpBundle config/bundles.php`.
  **Depends:** —
  **Landed:** `mcp/sdk` **0.7.0** + `symfony/mcp-bundle` **0.12.0**, both pinned exact (sdk bumped to **0.7.1** on 2026-12-18 for a security advisory — still exact; see the progress log). Bundle FQCN is `Symfony\AI\McpBundle\McpBundle` (the package name says `symfony/mcp-bundle`, the namespace still says `Symfony\AI`). The transitive `php-http/discovery` recipe dropped a `config/packages/http_discovery.yaml` aliasing the six PSR-17 factory interfaces — deleted, because `config/packages/nyholm_psr7.yaml` already aliases exactly those six and two files fighting over them is a latent trap.
  **Config keys available to S0-T2:** `app`, `version`, `description`, `icons`, `website_url`, `pagination_limit`, `instructions`, `client_transports {stdio, http}` (**both default `false`** — the `/_mcp` route does not exist until one is enabled), `apps.enabled`, `http {path, allowed_hosts, session {store: file|memory|cache|framework, directory, cache_pool, prefix, ttl}}`.

- [x] **S0-T2 — Configure the server (buffered, Redis sessions, host allow-list).**
  **How:** create `config/packages/mcp.php` in the `App::config([...])` style. Path `/_mcp`. Session store = the `cache` driver over a PSR-16 wrapper of a Redis pool (**not** the default file store — blue/green deploy + worker mode). `allowed_hosts: ['wboost.cz', 'localhost']`. Add `config/routes/mcp.php`.
  Set the server `instructions` string (short: what wboost is, that the DSL is the design interface, that `get_context` comes first).
  **Done when:** `docker compose exec web bin/console debug:router | grep _mcp` shows the route AND `POST /_mcp` answers without a 404/500. ⚠️ **The original Done-when said 401 — that half moved to S1-T3**, where the firewall lands: with only `main` in play an unauthenticated POST redirects to `/login` (302), which is correct-for-now.
  **Depends:** S0-T1
  **Landed:** route `_mcp_endpoint  GET|POST|DELETE|OPTIONS  /_mcp`. Session store = new Redis pool `cache.mcp_session` (`config/packages/cache.php`, next to `cache.gotenberg_preview`) wrapped by an explicit `Psr16Cache` service `mcp.session.psr16` — the bundle's `cache` store is `Mcp\Server\Session\Psr16SessionStore`, whose first arg is a **PSR-16** `Psr\SimpleCache\CacheInterface`, not a Symfony PSR-6 pool; it only auto-wraps for its own default id `cache.mcp.sessions` over `cache.app`. Required adding `psr/simple-cache: ^3.0` to `require` — `mcp/sdk` declares it only in `require-dev`, so the interface was missing and the first POST 500'd.
  **`framework` store deliberately rejected:** it binds to `session.handler` = `PdoSessionHandler`, the Postgres row-locking handler behind the Sentry WEB-2B cascade.
  **This answers infra task I-T2: stateless is NOT available.** `McpBundle::configureSessionStore()` runs unconditionally for any enabled transport, and `StreamableHttpTransport::handleRequest()` always mints/returns an `Mcp-Session-Id`. There is no flag and no alternative transport class. A shared store is mandatory; Redis is the right one.

- [x] **S0-T3 — Force buffered responses (FrankenPHP guard).** ⚠️ See §6 R1.
  **How:** ensure the MCP controller never returns a flushing `StreamedResponse`. Prefer configuration/negotiation (do not advertise `text/event-stream`); if the bundle streams unconditionally, wrap its controller with a decorator that buffers the body into a plain `Response`.
  **Recon from S0-T2 — there is NO configuration switch, so a decorator it is:** `McpController::handle()` hard-codes `new StreamableHttpTransport(...)` and returns `$this->httpFoundationFactory->createResponse($psrResponse, $streamed)` with `$streamed = ('text/event-stream' === Content-Type)`. Only decorating `mcp.server.controller` can change that. The good news: `StreamableHttpTransport::handlePostRequest()` emits SSE **only** when `null !== $this->sessionFiber` — i.e. a handler suspended a Fiber for a server→client request (sampling / elicitation / progress). Plain tool handlers always answer `application/json`, verified live (`initialize` came back as a plain `Response`). There is also no GET SSE stream: the transport's `handleRequest()` `match` has no `GET` arm and answers 405. So the guard is narrow — buffer (or refuse) an `text/event-stream` PSR response — but it must exist, because S6-T2 wants per-dimension progress notifications, which is exactly the Fiber-suspending case.
  Also note `StreamableHttpTransport::DEFAULT_MAX_BODY_BYTES` = 4 MiB and the bundle does not expose it — relevant to `upload_image` (S5-T6).
  **Done when:** a test in `tests/Mcp/TransportTest.php` asserts the `/_mcp` response is **not** an instance of `StreamedResponse` for `initialize` and for a `tools/call`.
  **Depends:** S0-T2
  **Landed:** `src/Mcp/Transport/BufferedMcpController.php` (decorates `mcp.server.controller`, registered by hand in `config/packages/mcp.php` — `Transport/` is deliberately outside S0-T4's autowire glob) + `src/Mcp/Transport/BufferStreamedResponse.php` (the buffering, split out so it unit-tests without a container). Strategy is **buffer, not refuse**: refusing would turn S6-T2's progress-notification `create_group` into a hard error, whereas buffering keeps it working and only gives up incrementality — which §0.8 already gives up. Tests are real HTTP round-trips (`initialize` → `Mcp-Session-Id` → `notifications/initialized` → `tools/call`) against a test-env-only `#[McpTool]` probe in `tests/Mcp/Fixtures/`, logged in via `TestingLogin` because `/_mcp` still sits under `main` until S1-T3 (swap to token auth then — noted in the test docblock).
  ⚠️ **THE DOUBLE OUTPUT BUFFER IS LOAD-BEARING — do not "simplify" it to one `ob_start()`.** `StreamableHttpTransport` writes SSE as `echo` + `@ob_flush(); flush();`. Under a single buffer the `ob_flush()` pushes bytes **past** the guard to the SAPI — committing output early, i.e. the exact corruption being guarded against. Proven in-container: with one buffer, `echo "A"; ob_flush(); flush(); echo "B"` captures only `"B"` and `"A"` reaches the wire. Two nested buffers contain it (the inner `ob_flush()` lands in the outer level, `flush()` no-ops), and captures concatenate flushed-first. A third test asserts nothing leaks and buffer levels stay balanced — without it the Done-when would only be asserting a path that is trivially true today.

- [x] **S0-T4 — Service wiring for `src/Mcp/`.**
  **How:** in `config/services.php` (mirroring the `src/Api/` convention) autowire `src/Mcp/Tool/`, `src/Mcp/Design/`, `src/Mcp/Security/`; **exclude** `src/Mcp/Response/`, `src/Mcp/Design/Dsl/`, `src/Mcp/Exception/`.
  **Done when:** `docker compose exec web bin/console lint:container` passes AND `debug:container --tag=mcp.tool` (or the bundle's equivalent) lists nothing yet without erroring.
  **Depends:** S0-T1
  **Landed:** one `load('WBoost\Web\Mcp\', 'src/Mcp/{Tool,Design,Security}/**/*.php')` + `exclude([Response, Design/Dsl, Exception])` block in `config/services.php`, right after the `src/Api/` one. The six directories exist with tracked `.gitkeep` files — `src/Mcp/` itself **must** exist (`FileLoader::findClasses()` globs the resource pattern with `$ignoreErrors: false`, so a missing prefix throws; sub-dirs and excludes are tolerated), and git does not track empty dirs, so a bare `mkdir` would not survive a clone. `Transport/` is intentionally NOT in the glob — S0-T3 registers its decorator by hand.
  **Exclusion verified empirically, not assumed** (throwaway probes, then deleted): classes in `Tool/` and `Design/` (incl. depth-1 `Design/Geometry/`) register; `Response/`, `Design/Dsl/` and `Exception/` come back `container.excluded (source: in "config/services.php")` and are removed at compile. Symfony's glob matches **zero** directories for `**/`, so files sitting directly in `Tool/` are picked up.
  **Stage 1 note:** a backed enum inside a loaded dir is auto-excluded by Symfony itself (`container.excluded … because it's an enum`) — `src/Mcp/Security/McpScope.php` needs no special-casing.
  **Stage 2 inputs — the real attribute and tag:** attribute `Mcp\Capability\Attribute\McpTool` (from `mcp/sdk`); tag `mcp.tool` with a `method` attribute. `McpBundle::registerMcpAttributes()` also maps `McpPrompt`→`mcp.prompt`, `McpResource`→`mcp.resource`, `McpResourceTemplate`→`mcp.resource_template`. Two gotchas: a **class-level** `#[McpTool]` requires an `__invoke()` or the bundle throws `LogicException` at compile time; and the tool's input schema is generated at **compile time** from reflection + docblock, so a schema failure surfaces as a container build error, not a runtime one.

### Stage 1 — Auth & scope (PAT, OAuth-shaped)

- [x] **S1-T1 — `McpAccessToken` entity + migration.**
  **How:** `src/Entity/McpAccessToken.php` — `id` (UUID v7), `user` (ManyToOne, `ON DELETE CASCADE`), `name`, `scopes` (JSON `list<string>`), `tokenHash` (sha256 of the secret; **never store the secret**), `createdAt`, `lastUsedAt` (nullable), `expiresAt` (nullable), `revokedAt` (nullable). Repository with `findActiveByHash()`.
  Token wire format: `wb_mcp_<32 bytes base64url>`; the lookup is by hash of the whole string.
  **Done when:** `docker compose exec web bin/console doctrine:migrations:migrate -n` applies AND `bin/console doctrine:schema:validate` reports the mapping in sync.
  **Depends:** S0-T4
  **Landed:** `src/Entity/McpAccessToken.php` (shaped after `PasswordResetToken` / `SocialAccount`), `src/Repository/McpAccessTokenRepository.php`, `migrations/Version20260805220000.php` (hand-edited from `diff` output, keeps Doctrine's generated index names so schema-validate stays in sync, has a `down()`).
  **The format lives in `src/Mcp/Security/McpTokenGenerator.php`** — the single source both S1-T3 and S1-T5 consume: `TOKEN_PREFIX = 'wb_mcp_'`, `generate()` (plaintext `wb_mcp_<32 bytes base64url unpadded>`), `hash()` (sha256 hex of the WHOLE wire string, prefix included), `looksLikeToken()` (prefix check, so a foreign bearer token never costs a DB round-trip). The entity has no plaintext field, setter or getter at all — storing a secret is structurally impossible.
  **`findActiveByHash(string $tokenHash, DateTimeImmutable $now)`**: `revokedAt IS NULL AND (expiresAt IS NULL OR expiresAt > :now)`, `getOneOrNullResult()`. `$now` is a **parameter**, not an injected clock, so one instant covers both the lookup and S1-T3's `markUsed()`. The OR is explicitly parenthesized — `andWhere()` does not wrap a raw string, so without them the OR would swallow the preceding conditions. `McpAccessToken::isActive($now)` mirrors the predicate for callers already holding the entity.
  **Note:** the PHPUnit bootstrap drops+recreates `wboost_test` from the mapping each run, so a new migration needs no manual test-DB rebuild.

- [x] **S1-T2 — `McpScope` enum + scope checker.**
  **How:** `src/Mcp/Security/McpScope.php` — cases `TemplatesRead = 'templates:read'`, `TemplatesExport = 'templates:export'`, `TemplatesDesign = 'templates:design'`, `GalleryWrite = 'gallery:write'`. `templates:design` implies `templates:read`; `templates:export` implies `templates:read` (encode the implication in the enum, one method).
  `McpScopeChecker` answers `granted(McpScope): bool` from the current token.
  **Done when:** `tests/Mcp/Security/McpScopeTest.php` covers the implication matrix and passes.
  **Depends:** S1-T1
  **Landed:** `src/Mcp/Security/McpScope.php` + `McpScopeChecker.php`, `tests/Mcp/Security/McpScopeTest.php` (30 tests — the full 4×4 grid via data provider plus a coverage guard that fails loudly if a case is added).
  **`McpScope::grants(): list<self>`** — "every scope a token holding this one carries", self first. Written as an **expansion, not pairwise comparisons** (pairwise is what rots when a case is added): a work-queue walks the closure, so it is **transitive** — a future scope implying `TemplatesDesign` automatically grants `TemplatesRead` with no extra code — and the already-expanded guard makes a declared cycle terminate rather than hang. The inner `match` is exhaustive with no `default`, so **adding a case fails PHPStan until its implications are stated**. Also `McpScope::fromStrings(list<string>): list<self>` — pure parse, drops unknown values instead of throwing, because a scope string a later release removed must degrade to "not granted", never 500 an otherwise valid request.
  **⚠️ SEAM CONTRACT FOR S1-T3 — the authenticator MUST do exactly this:**
  `$token->setAttribute(McpScopeChecker::TOKEN_ATTRIBUTE, $accessToken->scopes);`
  Constant `WBoost\Web\Mcp\Security\McpScopeChecker::TOKEN_ATTRIBUTE` = `'mcp_scopes'`. Value shape is **`list<string>`** — the raw wire strings copied verbatim off `McpAccessToken::$scopes`, *not* `McpScope` instances, so the security token stays trivially serializable and the checker owns all parsing.
  **Checker surface:** `granted(McpScope): bool` and `grantedScopes(): list<McpScope>` (implication-expanded + deduped — for `tools/list` filtering in S1-T6 and the `WWW-Authenticate … scope="…"` challenge). Both **fail closed**: no security token, no `mcp_scopes` attribute (a web-session or OAuth-API request), or a non-array attribute all yield "no scopes", never "all scopes".

- [x] **S1-T3 — Authenticator + firewall.**
  **How:** `src/Mcp/Security/McpTokenAuthenticator.php` (custom authenticator): read `Authorization: Bearer`, hash, look up an active token, resolve its `User`, stash the granted scopes in the token attributes, touch `lastUsedAt` (throttled — at most once per minute per token, to avoid a write per tool call).
  In `config/packages/security.php` add a firewall **above** `main`:
  ```
  'mcp' => ['pattern' => '^/_mcp', 'stateless' => true, 'provider' => 'api_user_provider',
            'custom_authenticators' => [McpTokenAuthenticator::class]],
  ```
  plus an `access_control` entry for `^/_mcp` (IS_AUTHENTICATED_FULLY) and a PUBLIC one for `^/\.well-known/oauth-protected-resource`.
  **On failure return 401 with** `WWW-Authenticate: Bearer resource_metadata="<abs url>", scope="templates:read"` — this is the OAuth-shaped part and costs nothing now.
  **Done when:** `tests/Mcp/AuthTest.php` proves: no header → 401 with the `resource_metadata` challenge; bad token → 401; revoked/expired → 401; valid → 200 and the resolved user is correct.
  **Depends:** S1-T2
  **Landed:** `src/Mcp/Security/McpTokenAuthenticator.php`; `mcp` firewall above `main` (stateless, `api_user_provider`, `entry_point` = the authenticator itself, so failures 401 instead of `main`'s form_login 302); access_control gained `^/\.well-known/oauth-protected-resource` PUBLIC **and** `^/_mcp` IS_AUTHENTICATED_FULLY, both above the `^/` catch-all. Tests: `tests/Mcp/AuthTest.php` (9 tests) + `tests/Mcp/TestingMcpClient.php` (shared JSON-RPC/handshake driver — on a stateless firewall the header must ride on EVERY request, so sharing it stops that being re-derived per test) + 4 `McpAccessToken` fixtures in `TestDataFixture` (active / revoked / expired / unconfirmed-user), hashed through the real `McpTokenGenerator`.
  **`lastUsedAt` throttle — a DQL `UPDATE`, deliberately NOT `flush()`.** The authenticator runs on `kernel.request`, before the request has decided what it wants to persist; flushing there would commit the whole unit of work as a side effect of *authenticating*, so a request failing halfway could leave partial writes. One statement in its own implicit transaction cannot, and a later `doctrine_transaction` rollback in a handler has no effect on it. The touch sits in `createToken()`, not `authenticate()`, because `CheckPassportEvent` (→ `UserChecker::checkPreAuth`) runs in between — **a blocked user never records a use.** Proven by reading the column via raw DBAL across three requests (NULL→written, `now-10s`→unchanged, `now-5min`→refreshed) and mutation-tested both ways: stubbing the UPDATE fails the first assertion, removing the guard fails the second.
  **Challenge:** `Bearer resource_metadata="<scheme+host>/.well-known/oauth-protected-resource", scope="templates:read"`, with `error="invalid_token"` added only when a `wb_mcp_` token failed to resolve (RFC 6750 §3.1 — omitted when nothing was presented). Built from `$request->getSchemeAndHttpHost()`, **not** `getUriForPath()`: a `.well-known` URI is host-root-relative (RFC 8615) and must not inherit a base path. `RESOURCE_METADATA_PATH` is public for S1-T4 to reuse.
  **`UserChecker` IS attached** to the MCP firewall: it blocks `confirmed === false`, so a token minted before deactivation cannot keep an MCP door open that the web login has already closed. Deleted users need nothing extra — the token row cascades.

- [x] **S1-T4 — `/.well-known/oauth-protected-resource`.**
  **How:** a tiny invokable controller returning RFC 9728 JSON: `resource` (canonical `https://wboost.cz/_mcp`), `authorization_servers` (`["https://wboost.cz"]` — points at ourselves, correct once Stage 8 lands), `scopes_supported`, `bearer_methods_supported: ["header"]`. Public route.
  **Done when:** `curl -s localhost:8080/.well-known/oauth-protected-resource | jq -e '.resource and .scopes_supported'` succeeds.
  **Depends:** S1-T3
  **Landed:** `src/Controller/Mcp/McpProtectedResourceMetadataController.php` + `tests/Mcp/ProtectedResourceMetadataTest.php` (5 tests). **No route file** — `config/routes.php` imports `src/Controller` as `attribute` and every neighbouring controller uses `#[Route]`; route name `mcp_protected_resource_metadata`, GET only. No `#[IsGranted]`: the PUBLIC access_control rule from S1-T3 is what makes it public, and a test asserts it answers 200 with no `Authorization` header (an access_control regression here would otherwise be invisible).
  **Nothing in the document is a literal.** The `#[Route(path:)]` argument *is* `McpTokenAuthenticator::RESOURCE_METADATA_PATH`, so the URL the 401 challenge advertises and the URL that answers cannot drift. `resource` = `generateUrl('_mcp_endpoint', ABSOLUTE_URL)` — from the **router**, so a change to `mcp.http.path` propagates (the route name is the one unavoidable literal — the bundle's `RouteLoader` hard-codes it with no constant — so it is a documented private const the test would fail on). `authorization_servers` = `[$request->getSchemeAndHttpHost()]`, the same derivation the authenticator uses. `scopes_supported` = `array_map(…, McpScope::cases())`, with the test deriving its expectation from the same enum so a new scope cannot leave the endpoint stale.
  ⚠️ **`setPublic()` on this response does not survive.** This path is under the stateful `main` firewall, and `AbstractSessionListener` rewrites cache headers on any response that touched the session — **zeroing `max-age` specifically when it sees a `public` directive**. Private caching passes through untouched, so the controller sets only `setMaxAge()` (served: `max-age=3600, must-revalidate, private`). Forcing shared caching would mean suppressing the listener on a response that can carry `Set-Cookie`. Reasoning is in the const docblock so nobody re-adds `setPublic()`.

- [x] **S1-T5 — CLI token management.**
  **How:** `app:mcp:token:create <email> --name= --scopes=` (prints the secret **once**), `app:mcp:token:list`, `app:mcp:token:revoke <id>`. Mirror `app:oauth-client:create`'s ergonomics.
  **Done when:** create → list shows it → revoke → a request with that token 401s (asserted in `tests/Mcp/AuthTest.php` or a command test).
  **Depends:** S1-T3
  **Landed:** `src/ConsoleCommands/Mcp/{Create,List,Revoke}McpAccessToken*.php`, `src/Message/Mcp/` + `src/MessageHandler/Mcp/` (Create + Revoke), `src/Exceptions/McpAccessTokenNotFound.php`. Repository gained `get(UuidInterface)` (throws — the repo-wide `get` convention) and `listAll()` (all users, `createdAt DESC, id ASC` for determinism; revoked/expired included — the listing is the record of what was ever handed out).
  **⚠️ REWORKED after user feedback (2026-08-06) — "a command should be just a wrapper for a logic; test the logic, not the command."** The first cut buried ~35 lines of scope parsing inside `execute()` and a lifecycle-state derivation inside the list command, so the only way to test any of it was `CommandTester` + scraping rendered terminal output. All of it moved out:
  • **`src/Mcp/Security/McpScopeSelection.php`** — `parse()` (trim / skip empty segments / dedupe / order-preserving) + `DEFAULT_SCOPES`, throwing the typed `src/Exceptions/InvalidMcpScopes.php`. **It is strict where `McpScope::fromStrings()` is lenient, and that is the whole point — do not "unify" them:** `fromStrings()` reads STORED rows and must degrade a removed scope to "not granted"; this reads a person at a terminal, where a typo silently issuing a weaker token surfaces days later as an agent that mysteriously cannot export.
  • **`src/Value/McpAccessTokenStatus.php`** (`Active`/`Revoked`/`Expired`) + `McpAccessToken::status()` / `statusChangedAt()` / `isRevoked()`; `isActive()` is now a thin read of `status()`, so there is one predicate rather than two that can disagree. **Revoked beats expired** — either state denies access identically, so the choice is purely what the operator is told, and "expired" would hide that someone deliberately killed it.
  • `McpScope::values()` — one source for the CLI help text and the exception message.
  **Tests are now at the right level:** `tests/Mcp/Security/McpScopeSelectionTest.php` (15, plain `TestCase`), `tests/Value/McpAccessTokenStatusTest.php` (12, plain `TestCase` — incl. the exact-instant expiry boundary matching `findActiveByHash()`'s `expiresAt > :now`, and a provider asserting `isActive()` never disagrees with `status()`), and `tests/Mcp/AccessTokenLifecycleTest.php` (3) which keeps the load-bearing round trip but drives it by **dispatching the messages through the bus**, not by running commands. `tests/Mcp/TokenCommandsTest.php` is deleted; there is deliberately no command smoke test.
  Mirrors `app:oauth-client:*` for ergonomics and `app:user:register` for the write path: **both mutating commands dispatch through the bus**; the plaintext rides in the message and the **handler** hashes it via `McpTokenGenerator::hash()` (the `RegisterUser`/plain-password precedent), so the wire format stays the generator's secret. Revoke looks the token up first, so a typo gets a clean error instead of a `HandlerFailedException`. Revoke is idempotent and says so.
  **`--scopes`** is comma-separated, trimmed, deduped, and **strict**: an unknown value errors listing the valid scopes and mints nothing (a human-facing input surface must not silently drop, unlike `fromStrings()` tolerating a stale *stored* value). Omitted → `templates:read`. Scopes are stored literally, never pre-expanded — implication stays a check-time concern. `--expires` deliberately skipped (not asked for; the column stays reachable).
  ⚠️ **Symfony 8's `KernelTestCase::runCommand()` cannot test any command that prints a table** — it renders into a `TestOutput` that throws on `section()`, and `SymfonyStyle::table()`/`definitionList()` always request one. Use the legacy `CommandTester::execute()`. Also note `runCommand` is now a parent-class name, so a local helper needs a different one.
  **Verified end-to-end by the orchestrator** (not just by the subagent): `create` → live `initialize` **200** → `revoke` → same token **401**. That round-trip is what proves the CLI's hashing and the authenticator's hashing agree.

- [x] **S1-T6 — Tool gating + `tools/list` filtering.**
  **How:** a `#[McpToolScope(McpScope::…)]` attribute (or a small registry) consumed by the bundle's tool collection so (a) a call without the scope returns **403** with `WWW-Authenticate: Bearer error="insufficient_scope", scope="…"`, and (b) `tools/list` omits tools the token cannot call.
  **Done when:** `tests/Mcp/ScopeFilteringTest.php` proves a `templates:read`-only token sees exactly the read tools in `tools/list` and gets 403 (with the header) on a design tool.
  **Depends:** S1-T2, S1-T3
  **Landed:** `#[McpToolScope]` attribute, `McpToolScopePass` (compiler pass — the first in this repo; registered in `SymfonyApplicationKernel::build()`), `McpToolGate` (the single decision service), `ScopeFilteredToolRegistry`, `ScopeGuardedMcpController`, `McpChallenge` (challenge builder extracted out of the authenticator, which now delegates to it — exactly one implementation of the header grammar). 8 tests in `ScopeFilteringTest`, mutation-checked: forcing `allows()` to return true fails 5 of 8.
  **⚠️ TWO SEAMS, because one cannot do both jobs.** `Mcp\Capability\RegistryInterface` (service `mcp.registry`) is the one object both halves consult — `ListToolsHandler::handle()` calls `getTools()`, `CallToolHandler::handle()` calls `getTool()` — so decorating that id reaches every tool read. But **a real HTTP 403 is impossible from inside the SDK**: `Mcp\Server\Protocol::handleRequest()` runs every handler in a Fiber inside `catch (\Throwable)` and turns anything thrown into a JSON-RPC *internal error at HTTP 200*, and no handler can set a status code. Hence `ScopeGuardedMcpController` inspects the POST body for `tools/call` **before** delegating. `tools/call` is therefore covered TWICE — the HTTP guard (reads the compiled map directly, never consults the listing) and the registry backstop (survives a transport that bypasses the guard). Filtering alone is not security; a test proves an unlisted tool still 403s.
  **Decorator order is load-bearing:** `ScopeGuardedMcpController` (priority **-10**, outermost) → `BufferedMcpController` (0) → the bundle's controller. Lower `AsDecorator` priority = further from the original, so the negative priority is what puts the gate outside — a forbidden call never opens a Fiber, never touches a tool service, and the guard never has to handle a `StreamedResponse`. The `$inner: BufferedMcpController` type-hint pins it (slipping a decorator between fails loudly). Both use `#[AsDecorator]` rather than `config/packages/mcp.php`, because these classes are inside the autowired `src/Mcp/Security/` allow-list and hand-wiring would additionally need `#[Exclude]` — `config/services.php`'s directory load runs *after* `config/packages/` and would silently replace the definition.
  **Fail-closed rests on a THREE-state map** (`wboost.mcp.tool_scopes`, tool name → scope value | null): key **absent** = not a tool → passed through, so a hallucinated name gets the SDK's honest "method not found" instead of a confusing 403; value **null** = registered but declares no scope → denied to *everyone*, including an all-scopes token; value **a scope** → `McpScopeChecker::granted()`. There is no default to forget to override — a missing attribute means "works for nobody", which surfaces the first time it is tried. Tool names are derived exactly as `ReflectedElementLoader` derives them, and that derivation drifts **closed** if the SDK changes.
  **Deliberately NOT filtered: `hasTools()`** — it feeds `detectCapabilities()` at `Server` build time (once per FrankenPHP worker), so making that cached boolean token-dependent would be wrong and non-deterministic. It advertises "this server has tools", never which. **Pagination is re-implemented** in the decorator, not delegated: the inner registry paginates the *unfiltered* set, so filtering a page afterwards would produce holes and a `nextCursor` counting invisible tools.
  ⚠️ **Stage 2 consequence:** `bin/console debug:mcp` will list NOTHING once real tools exist — there is no security token on the CLI and the gate fails closed. Use `debug:container --tag=mcp.tool` as the CLI-side inventory.

### Stage 2 — Read tools

> Every tool: one invokable class in `src/Mcp/Tool/`, an English description written *for an agent* (say when to use it and what it returns), a dedicated response DTO, and a test in `tests/Mcp/Tool/`.

- [x] **S2-T1 — `get_context`.**
  **How:** returns the authenticated user (name, email, role), granted scopes, and every project they can VIEW, each with: id, name, template count, distinct variant dimensions, **fonts** (exact face strings from `GetFonts::allForProject`) and **brand colours** (via `ResolveRichTextOptions`' manual-colour logic, extracted to a reusable query if needed). Cache per user for 60 s in `cache.app`.
  **Done when:** `tests/Mcp/Tool/GetContextTest.php` asserts a shared user sees the shared project, a foreign project is absent, and the font strings match `GetFonts`.
  **Depends:** S1-T6
  **Landed:** `src/Mcp/Tool/GetContextTool.php` (`#[McpToolScope(McpScope::TemplatesRead)]`), DTOs `GetContext/ContextUser/ContextProject/ContextDimension Response`, read model `src/Query/GetProjectTemplateStats.php` (+ 2 VOs), `tests/Mcp/Tool/GetContextTest.php` (13 tests). Fixtures gained `SHARED_USER` (confirmed, role-less, owns nothing, PROJECT_1 shared to it) + `MCP_TOKEN_SHARED_USER` + `MCP_TOKEN_ADMIN`.
  **Shape:** `{user{id,email,name,role}, scopes[], projects[{id,name,templateCount,variantCount,fonts[],colors[],dimensions[{label,preset,unit,unitWidth,unitHeight,width,height,variantCount}]}]}` — dimensions are the project's DISTINCT variant dimensions, most-used first; `role` is the highest held.
  **Colours reused, fonts extracted.** `ResolveRichTextOptions::computeColors()` was already a pure public static, so the tool calls it — one implementation, no drift. The `"Name (Face)"` face string existed as **five** separate `sprintf('%s (%s)', …)`; it is now `Font::faceFamily()` with all four pre-existing sites pointed at it (`ResolveRichTextOptions`, `TemplateVariantImageRenderer`, `AbstractVariantFiller`, `ProjectFontsProvider`). **This touched the guarded `src/Services/{Editor,SocialNetwork}` — explicitly approved by the user on 2026-08-06** after review: output is byte-identical, and S4-T4 makes an unknown family a hard error, so a fifth copy drifting by one space would be a real bug. It is a WIRE value, not a label — canvas objects store it verbatim and the render template registers `@font-face` under it.
  **Cache:** `mcp_context.v1.<userId>` in `cache.app`, 60 s, **projects only**. User identity and `scopes` are recomputed every call — scopes belong to the TOKEN, not the user, and two tokens of one user can differ, so caching them under a per-user key would cross-serve them. `CACHE_SHAPE_VERSION` in the key so a deploy changing the DTO shape cannot hit a 60 s window of entries unserializing with uninitialized typed properties. Per R11 the tests assert the **computed result** plus a unit-tested public `cacheKey()`, never "the second call was cached" (which would pass vacuously with no Redis).
  ⚠️ **`ScopeFilteringTest::READ_TOOLS` is an EXACT set and must be extended by every new `templates:read` tool** — now `['auth_probe','get_context','scope_read_probe','transport_probe']`. Its exactness is the point; do not loosen it to a "contains" check.
  **Wire detail:** whole `unitWidth`/`unitHeight` floats serialize as `210`, not `210.0` (PHP drops the zero fraction; the SDK owns the encode flags).

- [x] **S2-T2 — `find_templates(projectId, query?)`.**
  **How:** templates in the project with categories, group membership, and per-variant `{id, dimension label, preset, width, height, thumbnailUrl, inputCount}`. `ProjectVoter::VIEW`, 404 (not 403) for foreign projects — mirror `TemplatesProvider`.
  **Done when:** test covers visible/shared/foreign and that grouped templates are marked.
  **Depends:** S2-T1
  **Landed:** `src/Mcp/Tool/FindTemplatesTool.php` + DTOs `FindTemplates/TemplateSummary/TemplateVariantSummary/VariantDimension Response`, `tests/Mcp/Tool/FindTemplatesTest.php` (15 tests). `VariantDimensionResponse` is field-for-field `ContextDimensionResponse` minus `variantCount`, so a size reads with the same keys in both tools.
  **⚠️ `grouped` is on BOTH the template and the variant, deliberately** — a grouped template also holds hand-added variants that stay individually editable, so **Stage 5 must check the flag on the VARIANT, not the template**. Said explicitly in the tool description too.
  **404-not-403 via `Mcp\Exception\ToolCallException`** — `CallToolHandler` catches exactly that class and returns an HTTP-200 JSON-RPC *result* with `isError: true` and the message as text (the MCP contract for a tool error the model can self-correct from). **Any other exception degrades to `Error::forInternalError('Error while executing tool')` and the message is LOST** — that is why this specific class matters for every later tool. `ProjectNotFound` and a failed `ProjectVoter::VIEW` route through one private `notFound()` factory so the wording cannot drift, and the test asserts the two messages are **identical after masking the echoed id** (the weak version — "both are errors" — would pass while one leaked). A malformed id is deliberately not folded in: it cannot be any project's id, so it leaks nothing.
  **`inputCount` is proven against the REST API, not asserted by comment:** `testInputCountAgreesWithTheRestApiListing` drives `/api/token` + `GET /api/projects/{id}/templates` over the same `KernelBrowser` and compares every variant. It is `count($variant->inputs)` — locked included, design-hidden excluded (an invisible layer never becomes an input at save time).
  **Ordering is explicit because `position` is not a total order** (fresh templates all sit at 0): templates `[position, name, id]`, variants `[createdAt, id]` — a payload an agent diffs across turns must not wobble.
  `thumbnailUrl` = `previewImagePath ?? backgroundImage` through `UploaderHelper`, null when neither exists (the web listing's fallback minus its grey placeholder). Fixtures gained the first-ever `TemplateCategory` (`TEMPLATE_CATEGORY_1`, name sharing no word with any template so the category-match test cannot pass via the name).

- [x] **S2-T3 — `describe_variant(variantId)`.**
  **How:** the fat orientation call. Dimension (+px), inputs[] (`id, name, description, maxLength, uppercase, locked, hidable, richText, lists, checklist, sampleValue, frame`), imageInputs[] (+ `frame`, `isBackground`, allowed directories, `includesRoot`), containers[], richTextOptions when relevant. Reuse `TextInputObjectBinder` + `CanvasPlaceholderGeometry` — **do not** reimplement geometry.
  **Done when:** test asserts input ids and frames equal what `GET /api/projects/{id}/templates` reports for the same variant (the two must never disagree).
  **Depends:** S2-T2
  **Landed:** `src/Mcp/Tool/DescribeVariantTool.php` + 8 DTOs (`VariantTextInput/Checklist/ImageInput/ImageDirectory/InputFrame/Container/RichTextOptions Response`, reusing S2-T2's `VariantDimensionResponse`), `src/Value/ResolvedCanvasContainer.php`, `tests/Mcp/Tool/DescribeVariantTest.php`. Reused unchanged: `TextInputObjectBinder::framesByInputId`, `CanvasPlaceholderGeometry`, `PlaceholderAllowedDirectories`, `CanvasContainer::collectionFromCanvas`, `ResolveRichTextOptions::forVariant`, `TemplateVariantVoter::VIEW`. **Nothing under `src/Services/{SocialNetwork,Editor}` was modified.**
  **One extraction (approved shape, not a guarded dir):** `TemplatesProvider::buildContainers()`'s ~60 lines of anchor resolution (cycle guard, tree `min(y)`, dropping unresolvable containers *and* their parents' references to them, narrowing members to listed inputs) moved verbatim to `ResolvedCanvasContainer::collection()`; both surfaces call it. **Container agreement between REST and MCP is now true by construction rather than by test.** 97 API tests green.
  **Cross-check test compares VALUES, not counts:** one `KernelBrowser` drives `/api/token` + `GET /api/projects/{id}/templates` and `/_mcp`, then for **every** variant of PROJECT_1 compares `[inputId => frame]` in list order for `inputs[]` and `imageInputs[]` — ids, order and all four numbers — plus the whole `containers[]` payload. ⚠️ **Numbers must be normalized to float first: API Platform preserves a float's zero fraction (`80.0`), the MCP SDK drops it (`80`).** Same value, different encoder.
  **Deliberately omitted** (reasons in the DTO docblocks): resolved `listStyle`, `textStyle`, `layerIndex` — they exist in REST for consumers that RE-DRAW the layout (mfkfm); here the server render is authoritative, so they are per-input token cost an agent cannot act on. **The design itself (elements/geometry) is the documented seam for `get_design` (S5-T4) — `describe_variant` deliberately does NOT carry the DSL.**
  Mirrored exactly rather than "improved": background frame = the canvas rect; `richTextOptions` emitted only for a **non-locked** rich input; `containerId` looked up in the RAW definitions so a member of an unpublishable container still names it.
  **Fixture "Orientation Template"** added to PROJECT_1 (1:1 layer-mode): fillable background layer restricted to "Photos" with a designed box larger than the canvas, an unrestricted image slot, a plain input with `sampleValue`, a rich+lists+checkboxes input, a checklist component with `addItems:false`, a **design-hidden textbox between two inputs** (proves it does not shift the positional binding), and a nested container pair. Existing variants/inputs left byte-identical on purpose — the API/export suites assert their positional indexes.

- [x] **S2-T4 — `list_gallery(projectId, directoryId?)`.**
  **How:** directories (tree level) + images `{id, name, url, width, height}`. Trash is excluded (`deletedAt IS NULL` is already enforced in `FileUploadRepository`). No delete/move from MCP.
  **Done when:** test asserts trashed files are absent and a foreign project 404s.
  **Depends:** S2-T1
  **Landed:** `src/Mcp/Tool/ListGalleryTool.php` + `ListGallery/GalleryDirectory/GalleryImage Response`, `tests/Mcp/Tool/ListGalleryTest.php` (15 tests). Returns ONE tree level: `{projectId, projectName, directoryId, directoryName, parentDirectoryId, path[breadcrumb], directories[], images[{id,name,url,width,height}]}`. Ordering imposed (`directories[name,id]`, `images[fileName,id]`) — the repository's newest-first would wobble across turns.
  **Trash exclusion goes through `FileUploadRepository::listByProjectSourceAndDirectory`** (the same `deletedAt IS NULL` listing the web gallery uses); the tool writes no DQL, and the bin is not a `FileDirectory` row so it cannot appear in `directories` either. **The ROOT case is the load-bearing one** — a trashed file is DETACHED from its directory, so it would otherwise surface as a root file. The test first asserts the fixture really is in that detached shape (`isTrashed() === true` AND `directory === null`) and only then asserts absence; without that guard "not in the list" would pass against a fixture that simply did not exist.
  **SVG reports `width: null, height: null`** — it is stored untouched and stays vector, `getimagesizefromstring()` returns `false` for it, and a rasterized guess would mis-size every placement made from it. Same nulls when the bytes cannot be read. Dimensions are **read, not stored** (nothing in the DB records them), so `readHeader()` streams a bounded **256 KiB** prefix and closes the stream — otherwise a listing would transfer every picture in full. (PNG/GIF/WebP declare size in the first bytes; JPEG's SOF sits after the APPn/EXIF/ICC block.)
  Fixtures: a nested folder (so a per-level listing is distinguishable from a whole-tree one), a trashed file built via the real `moveToTrash()` transition rather than hand-set flags, and a real foreign-project folder. Per-case rows (width/height, SVG, unreadable bytes) are created in-test and rolled back by DAMA, with Minio writes deleted in `tearDown` — Minio is not transactional.

### Stage 3 — Render & export

- [x] **S3-T1 — `ExportChannel::Mcp`.**
  **How:** add the case + label. Check `/admin/usage` renders the new column (the report derives columns from data, so this should be free — verify).
  **Done when:** `grep -q "Mcp" src/Value/ExportChannel.php` and the usage page still renders in a controller test.
  **Depends:** —
  **Landed:** `case Mcp = 'mcp'` between `Api` and `Facebook` (grouped with the other machine-to-machine channel) + its `label()` arm. **One file touched, no migration** — `export_event.channel` is a plain `VARCHAR(255)` (`Version20260629100000`), mapped `type: 'string', enumType:`, with no CHECK constraint and no Postgres enum types anywhere in the schema.
  **⚠️ THE PLAN WAS WRONG about `/admin/usage`.** It does not derive *channel* columns from data — it does not break out by channel **at all**. `GetUsageOverview` groups by `owner_id / project_id / date_trunc('month')`; `channel` is in neither the SELECT nor the GROUP BY, and no Twig template references it. The "columns derived from data" property is about **month** columns (and storage categories in the Úložiště section). So the new case is genuinely free here, but for a different reason than assumed: MCP exports will be **counted into the same download totals as every other channel and not distinguishable in the report**. If per-channel reporting is ever wanted, that is new work, not a free consequence.
  Also: `ExportChannel::label()` currently has **no callers** in `src/` or `templates/` — the `'MCP'` label is not yet visible in any UI. The enum's own `label()` is the only `match` over the type in the codebase and has **no `default`**, so PHPStan max would have caught an unhandled case; every other site is a pass-through or a hard-coded per-chokepoint constant.

- [x] **S3-T2 — `render_variant(variantId, inputs?, images?)` → image.**
  **How:** resolve overrides with `ResolveTextOverrides` / `ResolveImageOverrides`, render **WebP** at a downscaled size (target ≤ 1200 px on the long edge — pass through the existing render path; downscale with Imagick after render if the renderer cannot target a size). Return MCP image content (base64 + mime). **Lenient** container overflow (report it as a warning, don't fail).
  **Done when:** `tests/Mcp/Tool/RenderVariantTest.php` (with `FakeTemplateVariantImageRenderer`) asserts WebP was requested and the payload is image content, plus one real-render smoke test marked `@group gotenberg`.
  **Depends:** S2-T3
  **Landed:** `src/Mcp/Tool/RenderVariantTool.php`, `RenderVariantResponse`, **`src/Services/Image/DownscaleImage.php`** (sibling of `NormalizeImageFormat`), tests for both, and the `gotenberg` group. Nothing under `src/Services/{SocialNetwork,Editor}` modified; no usage recorded (a preview is not an export).

  **★ SDK IMAGE CONTENT — REUSE THIS IN S3-T3 ★**
  - `Mcp\Schema\Content\Content` (abstract) → `TextContent` / `ImageContent` / `AudioContent` / `EmbeddedResource`. `ImageContent` is `{data: base64, mimeType}` with **`ImageContent::fromString(string $rawBytes, string $mimeType)`** (also `fromFile()`).
  - **Return `Mcp\Schema\Result\CallToolResult` directly** — `CallToolHandler::handle()` does `if (!$result instanceof CallToolResult)` and otherwise uses it verbatim. It is the only shape that cleanly mixes an image block with a text block.
  - A bare `ImageContent` also works but leaves nowhere for metadata. **NEVER return `array<Content>`** — `extractStructuredContent()` sees `is_array()` and emits the whole list as `structuredContent`, which must be an object per spec.
  - `outputSchema` is emitted **only** when passed explicitly to `#[McpTool(outputSchema: …)]`; the PHP return type is never reflected, so returning `CallToolResult` costs nothing.

  **★★ PARAMETER SCHEMA GOTCHA — WOULD HAVE BROKEN EVERY REAL CALL ★★**
  A PHP `array` parameter docblocked `array<string, mixed>` is advertised as JSON **`type: "array"`**, and the SDK validates the request with opis/json-schema, which converts an assoc argument to a `stdClass` → **every real `{uuid: value}` call is rejected before the tool body runs.** Fix: `#[Mcp\Capability\Attribute\Schema(type: 'object', additionalProperties: true)]` **on the parameter** (parameter-level `Schema` beats the inferred type). A test asserts `inputs`/`images` advertise as `object`. **Any tool taking a keyed map needs this.**

  **Overflow detection is INVERTED — the tool probes STRICT first.** There is no server-visible overflow channel on the lenient path: the render template only throws `CONTAINER_OVERFLOW:` when `strict_container_overflow` is on, and the fill page computes its alert **client-side in JS**. So the tool renders strict; on `ContainerOverflow` it re-renders lenient for the picture and attaches a warning naming the container and the px. **Happy path = ONE render**; only an already-broken fill pays for two. Any other strict failure also falls back to lenient (strict adds `failOnConsoleExceptions`, which fails renders the fill page deliberately tolerates). Documented at length in the class docblock, because `strict: true` in the fake's recorded calls otherwise reads as a bug.

  **Downscaling:** `TemplateVariantImageRenderer` **cannot** target an output size (it hard-wires `width()`/`height()` from `TemplateDimension` + `clip(true)`), so `DownscaleImage::toLongEdge()` post-processes with Imagick — reads the header first and returns bytes **untouched, with no decode at all**, when the long edge already fits; otherwise Lanczos → `stripImage()` → quality 82 (a real knob, unlike Gotenberg's WebP). Every failure path returns the original. Alpha survives (tested — layer-mode variants render transparent). Measured at 1200 px: flat 1:1 ≈ 13 KB raw / 17 KB base64; flat A4 ≈ 10 KB; **photo-heavy A4 ≈ 374 KB / 499 KB base64** — vs up to 3 MB unscaled.
  **Beyond the REST contract:** input ids that address nothing, and locked ids, come back as **warnings** rather than being silently ignored — silence is how an agent's mistyped fill vanishes without a trace.
  **`@group gotenberg` established here** (no group convention existed): `phpunit.xml.dist` excludes it, so it does NOT run in the default suite — `vendor/bin/phpunit --group gotenberg` runs it (~1 s). The smoke test asserts the real render is exactly **848×1200 WebP**, deliberately not "≤ 1200", which a 1×1 stand-in would also satisfy.

- [x] **S3-T3 — `export_variant(variantId, inputs?, images?)` → PNG.**
  **How:** full-size **PNG**, `strictContainerOverflow: true`. Translate `ContainerOverflow` and `InvalidRichTextValue` into **actionable tool errors** (`"'Popis' overflows its container by 12 px — shorten it to ~90 characters or raise maxHeight"`), not raw 400 bodies. Record usage with `ExportChannel::Mcp`.
  **Done when:** test asserts PNG format, that an overflowing fill produces the actionable message containing the input name and the px, and that an `ExportEvent` row is written.
  **Depends:** S3-T1, S3-T2
  **Landed:** `src/Mcp/Tool/ExportVariantTool.php` (scope **`TemplatesExport`** — the first non-read tool), `ExportVariantResponse`, and **`src/Mcp/Fill/VariantFill.php`** — ~180 lines extracted out of `RenderVariantTool` (which shrank by 276) because the overlap was not incidental: variant lookup + anti-enumeration wording, text/image resolution at `truncateOverflow: false`, error translation, unaddressed-id/locked warnings. **The pair's whole selling point is that a fill which previews must export** — two copies of those rules is exactly the drift to avoid. `config/services.php` now loads `src/Mcp/{Tool,Fill,Design,Security}/`. Fixture `MCP_TOKEN_EXPORT_ONLY` added. No template/variant/input fixtures changed, so nothing other suites count or index positionally moved.
  **⚠️ The plan's example message promised "shorten it to ~90 characters" — DELIBERATELY DROPPED, and the reasoning stands for any future error text.** That number is not derivable server-side: overflow is measured in pixels of *wrapped* text, and only Fabric-in-Chromium knows the line count to divide by. A fabricated figure is worse than none — an agent would trust it, cut to it, and be refused again. What is reported instead is exact: the overflow px **and** the container's budget.
  **containerId → human, in three honesty tiers.** Overflow is always reported on the **ROOT** container, whose members may be levels down, so the tool walks `memberContainerIds` recursively collecting `memberInputIds` (cycle-guarded — a hand-edited canvas must not hang a refusal), then narrows to the variant's LISTED inputs (`memberInputIds` also carries decorative images and design-hidden texts). One fillable member → name it. Several → list them all **and state explicitly that which one is at fault cannot be told apart, because they share one vertical flow**. None locatable → say so and point at `describe_variant`. The message also tells the agent to use `render_variant` to *see* the overflow while shortening.
  **Usage is recorded LAST, after a successful `renderToBytes()`** (matching `ExportProcessor` + `TemplateVariantDownloadController`), proven two ways: an armed `ContainerOverflow` and an over-`maxLength` refusal each write **zero** `ExportEvent` rows. The success test asserts channel `Mcp`, type, owner, project and `triggeredByUserId`.
  **★ PAYLOAD SIZE — real numbers, and a genuine input to Stage 7 ★** measured through real Gotenberg at A4@300dpi (2480×3508): near-blank ≈ 0.04 MiB base64; one filled photo slot ≈ 0.33 MiB; **full-bleed photographic ≈ 6 MiB raw / ~8 MiB base64**; incompressible noise 18 MiB. So inline is right for the common case (text-led print and every social preset land in tens-to-hundreds of KB) and **not viable as the only mechanism** — 8 MiB of base64 in one reply is 2× the transport's own 4 MiB body cap and past what chat clients will hold. **Stage 7 should gate on `sizeBytes` (already in the summary) and return a URL above a threshold — as an ADDITION, not a replacement**; making an agent do a second fetch for a 40 KB poster would be the worse tool.
  **Scope machinery proven on a real tool for the first time:** a `templates:read` token neither sees `export_variant` in `tools/list` nor may call it by name (403 + `error="insufficient_scope", scope="templates:export"`, zero `ExportEvent` rows), while `MCP_TOKEN_EXPORT_ONLY` sees and calls it **and** also sees `describe_variant` — proving the `grants()` implication closure, which the all-scopes token could never isolate.
  **Known follow-up:** `DescribeVariantTool` still carries its own copy of the variant *lookup* (not the fill resolution). Left alone deliberately rather than widening the blast radius of the milestone-closing task — a ~40-line dedup worth doing later.

> **Milestone A (the spine).** After S3-T3: `claude mcp add --transport http wboost http://localhost:8080/_mcp --header "Authorization: Bearer wb_mcp_…"`, then *"what projects do I have?"* and *"export the … post with headline X"* both work. **Demo this before starting Stage 4.**

### Stage 4 — Design DSL core (pure PHP, no agent in the loop)

> This is where accuracy is won. Everything here is unit-testable without Gotenberg and without an LLM. Over-invest.

- [x] **S4-T1 — DSL value objects + strict parser.**
  **How:** `src/Mcp/Design/Dsl/` — `DesignDocument`, `CanvasSpec`, `TextElement`, `ImageElement`, `BackgroundElement`, `ContainerElement`, `Placement` (semantic `at` + absolute). Strict parse with precise errors (`"elements[2].font is required"`). Slug uniqueness enforced. Unknown keys rejected (agents hallucinate keys — silent acceptance produces silently wrong designs).
  **Done when:** `tests/Mcp/Design/DslParserTest.php` covers every element kind, every required-field error, unknown-key rejection, duplicate slugs.
  **Depends:** S0-T4

- [x] **S4-T2 — `GridResolver`.**
  **How:** resolve `at: {area, col, row, marginX, marginY, offsetX, offsetY}` to px on a 12-column grid over the canvas. Areas: `top | upper | middle | lower | bottom | full` (thirds/halves — document the exact math in the class docblock, it is a public contract). Absolute `x/y/width` always wins when present.
  **Done when:** `tests/Mcp/Design/GridResolverTest.php` pins the px output for a 1080×1080 and a 2480×3508 (A4@300dpi) canvas.
  **Depends:** S4-T1

- [x] **S4-T3 — `TextMeasurer` (php-font-lib).**
  **How:** load the project's face file from Minio (memoize per path, like `TemplateVariantImageRenderer::$inlinedFonts`), read `hmtx` advance widths + `head.unitsPerEm` via `FontLib\Font`, and estimate wrapped line count for a given text/width/fontSize. Apply a per-face calibration factor (default 1.0) stored in a small config map.
  Expose `estimateLines()` and `estimateHeight()` — clearly documented as **approximate**; Chromium remains the arbiter.
  **Done when:** `tests/Mcp/Design/TextMeasurerTest.php` asserts, for at least 3 fixture strings against a real fixture font, that the estimate is within ±1 line of a recorded Gotenberg render.
  **Depends:** S4-T1

- [x] **S4-T4 — `DesignCompiler` (DSL → canvas + inputs).**
  **How:** the heart. Emit Fabric objects in stack order, enforcing **every invariant in §4**. Slug→UUID mapping takes the existing variant's inputs as input so ids are preserved across `set_design`. Reuse `BackgroundLayer::buildObject()` for backgrounds. Emit `containers` with flow-ordered members, sanitized to the same fixpoint as `sanitizedContainers()`.
  **Done when:** `tests/Mcp/Design/DesignCompilerTest.php` has one explicit test per numbered invariant in §4 (20+ tests), all passing.
  **Depends:** S4-T2

- [x] **S4-T5 — `DesignDecompiler` (canvas → DSL) + round-trip.**
  **How:** the inverse, so `get_design` / `describe_variant` can show an existing design and the agent can edit it. Names slugs from input names (slugified, deduped) and remembers the mapping via `inputId`.
  **Done when:** a round-trip test over **every canvas in `tests/DataFixtures`** plus ≥3 real exported canvases: `decompile → compile` produces a canvas that renders identically (compare normalized JSON ignoring key order and float noise ≤ 0.01).
  **Depends:** S4-T4

- [x] **S4-T6 — `DesignLinter`.**
  **How:** deterministic warnings, each with `code`, human message, and the offending slug: out of canvas bounds; unintended overlap of two text elements not in the same container; font not in project (**error**, not warning); colour not in the brand palette (warning); font size below a legibility floor (relative to canvas height); predicted container overflow (from `TextMeasurer`); container with <2 members; image element with no asset and no placeholder flag; text element with `maxLength` shorter than its own stand-in text.
  **Done when:** `tests/Mcp/Design/DesignLinterTest.php` has a fixture triggering each code exactly once.
  **Depends:** S4-T3, S4-T4

### Stage 5 — Design tools

- [ ] **S5-T1 — Renderer seam: render a candidate canvas without persisting.**
  **How:** add a narrowly-scoped capability to `TemplateVariantImageRenderer` (or a thin `CandidateRenderer` in `src/Mcp/`) that renders a supplied canvas JSON + inputs against a variant's dimension/project **without touching the DB, the thumbnail or the cache**. Do not disturb the existing signatures or the `RenderImageFormat::Png` default.
  **Done when:** a test renders a candidate canvas and asserts the variant row's `canvas`, `preview_image_path` and `updated` state are unchanged, and no `cache.gotenberg_preview` entry was written.
  **Depends:** S4-T4

- [ ] **S5-T2 — `preview_design(variantId, design)` → image + warnings.**
  **How:** parse → lint → compile → candidate-render (WebP, downscaled). Returns lint warnings **and** the picture. Never persists. This is the loop the agent iterates on; make its errors instructive.
  **Done when:** test asserts nothing persisted, warnings surface, and a font error blocks before any render is attempted (assert the renderer was never called).
  **Depends:** S5-T1, S4-T6

- [ ] **S5-T3 — `set_design(variantId, design)` → commit.**
  🚨 **DATA-LOSS HAZARD FOUND BY S4-T5 — `set_design` MUST REFUSE, not warn.** A background uploaded through the add/edit-variant form is stored under `custom-templates/{variantId}/background-*.png` with **no `file_upload` row at all**. The DSL can only name gallery assets, so such a background is *unnameable*: decompiling reports `asset_unresolved`, and compiling that document back produces a variant with **no background**. This is common in production — it hit 1 of 5 real canvases sampled. A warning is not enough here, because the agent's whole job is to write the document back. **Refuse the write** when a destructive loss would blank a background the user never asked to remove, or require an explicit acknowledgement.
  Second finding: real stored canvases carry `isBackground` at stack index ≠ 0, and stale object-level mirrors of `allowMove`/`allowResize`. **§4.3-11 and the object mirror are invariants of what the COMPILER emits, not of what is stored** — do not assume them when reading.
  **How:** parse → lint → compile → dispatch `EditTemplateVariantCanvasEditor` (with `previewImageDataUri: ''`) → render the thumbnail server-side (PNG) and store it at `custom-templates/preview/<variantId>.png`, then persist the path. Reject `variant->group !== null` (§4.22). Return image + `editorUrl` + warnings.
  Implement thumbnail persistence as its own message/handler so it is reusable and testable.
  **Done when:** test asserts the canvas round-trips through `describe_variant`, the thumbnail path is set, a grouped variant is refused with the group-tool message, and inputs keep their UUIDs across two `set_design` calls with the same slugs.
  **Depends:** S5-T2

- [ ] **S5-T4 — `get_design(variantId)`.**
  **How:** decompiler output + the canvas dimension + the project's fonts/colours inline (so the agent can edit without a second call).
  **Done when:** test asserts `get_design` → `set_design` with no modification is a no-op on the stored canvas (normalized compare).
  **Depends:** S4-T5, S5-T3

- [ ] **S5-T5 — `create_template` + `add_variant`.**
  **How:** dispatch `AddTemplate` / `AddTemplateVariant`. `create_template(projectId, name, categoryId?)`; `add_variant(templateId, dimension)` where dimension is `{preset}` **or** `{unit, width, height}` → build `TemplateDimension` (presets via `TemplateDimension::fromPreset()`). No background upload in v1 (layer mode allows none). Both return ids + `editorUrl`.
  **Done when:** test creates a template + a 1:1 variant + an A4 variant and asserts the persisted `TemplateDimension` px values.
  **Depends:** S5-T3

- [ ] **S5-T6 — `upload_image(projectId, base64|url, filename, directoryId?)`.**
  **How:** route through `UploadFileHandler` so `NormalizeImageFormat` runs (HEIC etc.). Enforce the **10 MB decimal** cap (10 000 000 bytes) — the same number as `PlaceholderImageUploader::MAX_FILE_SIZE_BYTES`. Return `{imageId, url, width, height}`.
  **Done when:** test asserts an oversized payload is refused with the byte cap in the message and a normal upload is retrievable via `list_gallery`.
  **Depends:** S2-T4

> **Milestone B (create from scratch).** After S5-T6: *"here's a reference image — build an ACME 1:1 promo template"* produces a reviewable draft. **Demo before Stage 6.**

### Stage 6 — Accuracy scaffolding & packaging

- [ ] **S6-T1 — Archetypes + `list_archetypes`.**
  **How:** `src/Mcp/Design/Archetype/*.json` — start with 5: `hero-top`, `split-horizontal`, `centered-badge`, `lower-third`, `quote-card`. Each is a parameterized DSL skeleton (slots + semantic placement, no hard px). `list_archetypes` returns id, description, slot list, and a preview thumbnail if one is committed.
  **Done when:** every archetype compiles + renders for 1:1, 4:5 and 9:16 in a test; `list_archetypes` returns them all.
  **Depends:** S5-T5

- [ ] **S6-T2 — `create_group(projectId, name, dimensions[], fromVariantId?)`.**
  **How:** dispatch `CreateTemplateGroup` with `GroupVariantSelection[]`; when `fromVariantId` is set the existing projection seeds every dimension (`CanvasDesignProjector` already does the hard part). Emit progress notifications per dimension. Return groupId + variantIds + one preview per dimension.
  **Done when:** test creates a 3-dimension group from an existing variant and asserts every variant carries the source's `inputId`s (the group join key) and its own cover-fitted background.
  **Depends:** S6-T1

- [ ] **S6-T3 — The Skill.**
  **How:** `skills/wboost-design/SKILL.md` + `references/` — the design judgment: the DSL grammar, the archetype catalogue, the font/colour discipline, the "always `preview_design` before `set_design`" loop, three worked examples (brief → DSL → render), and the ten mistakes to avoid. Generate the DSL reference **from the parser** where possible so it cannot drift.
  **Done when:** the file exists, and a test asserts the DSL grammar section lists exactly the element kinds and required fields the parser accepts (drift guard).
  **Depends:** S6-T1

- [ ] **S6-T4 — Public docs: connect guide + recommended prompts.**
  **How:** `docs/mcp/connect.md` (Claude Code one-liner, claude.ai connector, ChatGPT, token creation, scope meanings, troubleshooting) and `docs/mcp/prompts.md` (10 copy-paste prompts covering the real jobs). Write these **from the working prototype**, not from this plan.
  **Done when:** a fresh `claude mcp add` following only `docs/mcp/connect.md` succeeds against local, verified by a human.
  **Depends:** S6-T3

- [ ] **S6-T5 — Plugin packaging.**
  **How:** the manifest bundling the MCP server entry + `skills/wboost-design/` + slash commands (`/wboost:new-template`, `/wboost:export`) so install is one command. Add MCP `prompts` mirroring the slash commands for clients without skills (claude.ai, ChatGPT).
  **Done when:** installing the plugin in a clean Claude Code session exposes the commands and the tools.
  **Depends:** S6-T4

### Stage 7 — Bulk async (optional; ship after Milestone B)

> **Stage 7 input from S3-T3 (measured, not guessed):** a full-bleed photographic A4 export is ~6 MiB raw / **~8 MiB base64** — 2× the transport's 4 MiB body cap and past what a chat client will hold. But a text-led print or social export is tens-to-hundreds of KB. So the job/URL path should **gate on `sizeBytes`** (already reported in `ExportVariantResponse`) and hand back a URL only above a threshold — an ADDITION to inline bytes, never a replacement.

- [ ] **S7-T1 — `McpJob` entity + migration** (id, user, type, status, progress, request JSON, result JSON, error, timestamps).
- [ ] **S7-T2 — `BulkExportRequested` message routed to the existing `async` transport**; handler renders N variants, writes results to Minio, updates progress. Cap N; log what was dropped.
- [ ] **S7-T3 — `bulk_export` + `get_job` tools** (slot #15).

### Stage 8 — OAuth 2.1 (backlog; needed only for claude.ai / ChatGPT connectors)

- [ ] **S8-T1 — Enable `enable_auth_code_grant` + `require_code_challenge_for_public_clients`** in `config/packages/league_oauth2_server.php`; wire the `/api/authorize` consent screen to the `main` firewall login.
- [ ] **S8-T2 — `/.well-known/oauth-authorization-server`** (RFC 8414) including `code_challenge_methods_supported: ["S256"]` and `client_id_metadata_document_supported`.
- [ ] **S8-T3 — Resource indicators** (RFC 8707): accept `resource`, bind the `aud` claim, and validate audience in the MCP authenticator.
- [ ] **S8-T4 — Client registration**: Client ID Metadata Documents (SHOULD) and/or RFC 7591 DCR (MAY), with SSRF protections on metadata fetches.
- [ ] **S8-T5 — Consent screen** listing scopes in Czech, plus a "connected apps" management page.
- [ ] **S8-T6 — Swap the authenticator**: OAuth bearer alongside PAT. The token model, scopes and tool gating must not change.

---

## 6. Risk register — read before touching the related task

- **R1 — FrankenPHP + `StreamedResponse` (S0-T3).** ✅ *Guarded as of 2026-08-05 — see S0-T3's note on the load-bearing double output buffer. Still verify it survives on the real worker in I-T4.* A flushing streamed response under resident PHP commits output early and the *next* request dies with "headers already sent (`Response.php:393`)". This is why `TemplateVariantImageRenderer::render()` buffers deliberately. The MCP bundle's controller streams for `text/event-stream`. **Buffer unconditionally and assert it in a test.**
- **R2 — Gotenberg capacity.** Synchronous dependency, capped at `timeout: 20` / `max_duration: 25` (`config/packages/sensiolabs_gotenberg.yaml`); overload raises `TemplateRenderUnavailable` (503). A design loop adds real load on top of the fill page. Mitigations: `preview_design` renders downscaled WebP, a per-session render cap surfaced to the agent, and no thumbnail write during iteration. Watch for the 2 GiB cgroup OOM signature (Sentry WEB-2B).
- **R3 — The slice cache does not help here.** `cache.gotenberg_preview` keys on a canvas hash, which changes every iteration by construction. Do not "optimize" by loosening the key — the override-independence proof in `sliceIsOverrideIndependent()` is what makes that cache safe.
- **R4 — MCP session store.** The bundle defaults to files in `kernel.cache_dir`; blue/green deploy + FrankenPHP worker make that wrong. Redis pool (S0-T2), or stateless only.
- **R11 — THE TEST SUITE HAS NO REDIS, and only MCP notices.** CI (`.github/workflows`) runs exactly one service: `postgres`. Every other pool tolerates a missing Redis silently — a Symfony cache adapter that cannot reach its backend logs it and answers "miss" — so the ~670 non-MCP tests pass either way. **MCP sessions cannot**: `initialize` stores a session and the next request must read it back, so a store that forgets makes the transport answer **202 with no `Mcp-Session-Id`** and every handshake fails. That is what went red on 2026-08-06 (13 tests, all green locally, because docker compose *does* run Redis). Fixed by `config/packages/test/cache.php` overriding `cache.mcp_session` to `cache.adapter.filesystem` — **filesystem, not `array`**: `KernelBrowser` reboots the kernel between requests, so an in-memory pool is wiped between `initialize` and the call after it. Production is unaffected (the blue/green + worker-mode reasons for Redis do not exist in a single-process test run; both are ordinary PSR-6 pools storing the same serialized session).
  ⚠️ **Consequence for S2-T1 and anything else that caches:** `cache.app` is Redis and therefore a **permanent cache miss under test**. A tool that caches (S2-T1 plans "cache per user for 60 s in `cache.app`") will silently never hit in CI, so a test asserting cache behaviour would pass vacuously — assert the *computed result*, or override that pool in the test env too.
  **Reproduce any suspected Redis dependency locally** with `docker compose exec -e REDIS_CACHE_DSN='redis://127.0.0.1:6399' web vendor/bin/phpunit`. Also note PHPStan needs `var/cache/dev` warmed (`bin/console cache:warmup --env=dev`) — CI does this explicitly; deleting the dev cache breaks `composer phpstan` with "Container … .xml does not exist", which is not a code error.
- **R5 — DNS-rebinding `allowed_hosts` defaults to localhost only.** Forgetting it means every production request 400s.
- **R6 — Positional textbox↔input contract (§4.1).** The most dangerous invariant: violating it silently mis-binds inputs, so exports substitute the wrong text and the fill overlay draws boxes in the wrong places. Test it explicitly, not incidentally.
- **R7 — `CANVAS_CUSTOM_PROPERTIES` drift.** The authoritative list is in JS (`assets/controllers/canvas_custom_properties.js`). A compiler that emits a stale set loses designer metadata on the next editor save. S4-T4 must include the drift-guard test.
- **R8 — Tool bloat.** Overlapping tools degrade selection accuracy and every tool costs context. The ~25 budget is a review point, not a target; distinctness is the actual rule.
- **R9 — `sampleValue` / `maxLength` interaction.** A stand-in longer than its own `maxLength` renders fine in the editor but 400s an API consumer who omits the input. The linter must catch it (S4-T6).
- **R10 — Group-created variants.** `set_design` on one is clobbered by the next group save. Reject explicitly (§4.22).

---

## 7. Open questions (append; do not silently decide)

- Should `render_variant` accept an explicit `width` so the agent can trade latency for detail? *(Leaning yes, capped at the variant's native size.)*
- Per-face calibration factors for `TextMeasurer` — measured once and committed, or computed lazily and cached? *(Leaning: committed constants, with a `bin/console app:mcp:calibrate-fonts` to regenerate.)*
- Do we expose `template_variant_publish` (FB/IG) via MCP? *(Deferred — outward-facing side effect, wants explicit confirmation UX.)*

---

## 8. Production / infrastructure

**Infra repo: `~/www/lily.srv`** (IaC + ops record for `lily.srv.thedevs.cz`). Read its `CLAUDE.md`
first — deploy semantics are non-obvious. Relevant facts:

- The wboost stack lives at `apps/wboost/` (`compose.yaml`, `deploy.sh`, `cron.d/wboost`), rsynced to
  `/srv/wboost/`. Services: `web` (FrankenPHP, blue/green), `messenger-consumer`, `db` (pg16),
  `redis`, `minio`, `gotenberg`, `adminer`, `traefik`.
- **A change under `apps/wboost/` is DELIVERED but NOT ACTIVATED** by the D36 pull reconciler
  (class D, `apply=app-config`): a push to the infra repo's `main` rsyncs the tree and reports
  **NEEDS-WINDOW**; it takes effect on the app's **next D23 deploy**. Plan for that lag — never
  assume a compose change is live.
  **Exception:** `apps/wboost/cron.d/wboost` is class C and applies itself.
- Secrets come from **Infisical** (`docs/secrets.md`), not from files in the repo.
- Any manual action on the box gets an entry in `~/www/lily.srv/docs/journal.md` (append-only,
  newest first).

### Infra tasks

- [x] **I-T1 — Gotenberg headroom (do before Milestone B).** ✅ *Verified 2026-08-07 — ALREADY DONE, no change needed.*
  **Evidence:** `apps/wboost/compose.yaml` already carries `mem_limit: 5g` / `mem_reservation: 1g` (raised from 512m during the 2026-08-05 OOM fix, with the reasoning written into the file), plus a 1 GiB `/tmp` tmpfs to keep per-conversion Chromium profiles out of the RAID. `docker stats` on the box: **334 MiB / 5 GiB = 6.5 %** against a ~1.8 GB working set for 6 concurrent Chromium instances. That is ~15× headroom over today's load.
  **Deliberately NOT set:** `--chromium-max-queue-size` — the 2026-08-05 failures were memory stalls, not queue depth (peak ~69 req/h against ~3.5 req/s capacity), so a cap would only add a new way to fail. It remains the documented lever if real load ever approaches capacity, which the design loop could eventually do.
  The design loop adds renders on top of the fill page's 2–3 per keystroke. Gotenberg already
  OOM-killed Chromium inside its 2 GiB cgroup once (Sentry WEB-2B). Before shipping design tools,
  review `apps/wboost/compose.yaml`'s `gotenberg` limits and either raise the memory ceiling or
  bound Chromium concurrency, and record the reasoning in `docs/journal.md`.
  **Done when:** the limit change is pushed to the infra repo and confirmed active after the next
  wboost deploy (`docker stats` on the box shows the new ceiling).

- [x] **I-T2 — MCP session storage decision.** *(Resolved in S0-T2; no infra change needed.)*
  If S0-T2 ends up needing a session store, point it at the existing Redis (`REDIS_CACHE_DSN`,
  `redis://redis:6379/1`) via a **distinct cache pool namespace** — do not add a second Redis.
  Note that `maxmemory` (512 MB, `allkeys-lru`) is **server-wide**, so a separate logical DB buys
  isolation of keys, not of capacity. Prefer stateless if the bundle allows it.
  **Outcome:** stateless is **not available** — `McpBundle::configureSessionStore()` runs
  unconditionally and `StreamableHttpTransport` always issues an `Mcp-Session-Id`. So: the new
  `cache.mcp_session` pool sits on the **existing** Redis (`cache.adapter.redis`, its own
  namespace, `default_lifetime` 3600 = the session TTL). No second Redis, no compose change,
  nothing to deploy. Capacity caveat stands — these keys share the server-wide 512 MB
  `allkeys-lru` budget with the preview blobs; sessions are small, but if `/_mcp` ever sees heavy
  concurrent use, revisit alongside R3.

- [ ] **I-T3 — Edge rate limiting for `/_mcp`.**
  An agent loop can hammer the endpoint. Add a Traefik rate-limit middleware scoped to the `/_mcp`
  path (a token is a real user, so limits should be generous but finite). Coordinate with the
  per-session render cap in S5-T2 so the two do not fight.
  **Done when:** the middleware is in the infra repo and a burst test gets 429s at the expected rate.

- [x] **I-T4 — Production smoke.** *(Done 2026-08-06 — journal entry pushed to `~/www/lily.srv`.)*
  **Result:** `/.well-known/oauth-protected-resource` serves `resource: https://wboost.cz/_mcp` (**https** — `x-forwarded-proto` trusted correctly through traefik); no-token `POST /_mcp` → 401 with the `resource_metadata` challenge; full handshake with a real token → 6 tools, `get_context` right user + 25 projects, `export_variant` a real 1080×1080 PNG (65 599 B) through the box's gotenberg with an `export_event` row at `channel = mcp`. **R1 holds on the real worker** — an unrelated request straight after an MCP call succeeded. Two PATs issued (ids in the journal); nothing else on the box changed.

  After the first deploy carrying `/_mcp`: create a token for one real user, connect from Claude
  Code against `https://wboost.cz/_mcp`, run `get_context` + `export_variant`, and log the result in
  `docs/journal.md`. Verify the `allowed_hosts` list (R5) and that responses are buffered (R1) in
  the real FrankenPHP worker, not just locally.
  **Done when:** the journal entry exists and a subsequent unrelated request on the same worker
  succeeds (proving R1 has not regressed).
  **Also assert the SCHEME:** both the 401 challenge URL and `/.well-known/oauth-protected-resource`
  are derived from `$request->getSchemeAndHttpHost()`, so behind Traefik they depend on
  `x-forwarded-proto` being trusted. That is configured (`framework.php` `trusted_headers` +
  `TRUSTED_PROXIES=PRIVATE_SUBNETS`), but verify the served document actually says
  `https://wboost.cz/_mcp` and not `http://` — a wrong scheme means clients are handed the wrong
  RFC 9728 resource identifier.

- [ ] **I-T5 (Stage 8 only) — OAuth endpoints at the edge.**
  Full OAuth adds `/api/authorize`, `/.well-known/oauth-authorization-server` and possibly a
  registration endpoint. Confirm Traefik routes them and that none are accidentally VPN-gated
  (see `docs/admin-services.md`).

---

## 9. Progress log (append one line per completed task)

<!-- YYYY-MM-DD — S<n>-T<n> / I-T<n> — what landed -->
- 2026-08-05 — plan created.
- 2026-08-05 — S0-T1 — installed `mcp/sdk` 0.7.0 + `symfony/mcp-bundle` 0.12.0 (exact pins), registered `Symfony\AI\McpBundle\McpBundle`; dropped the stray `http_discovery.yaml` recipe file (nyholm already owns those aliases).
- 2026-08-05 — S0-T2 / I-T2 — `/_mcp` route live via `config/packages/mcp.php` + `config/routes/mcp.php`; sessions on a new Redis pool `cache.mcp_session` behind a `Psr16Cache` wrapper (stateless is not offered by the SDK); `allowed_hosts` covers wboost.cz + localhost; added `psr/simple-cache` (mcp/sdk ships it as require-dev only).
- 2026-08-05 — S0-T3 — `BufferedMcpController` decorates `mcp.server.controller` so `/_mcp` can never return a flushing `StreamedResponse` (R1 guarded); the nested double output buffer is required — a single one lets the SDK's `ob_flush()` escape to the SAPI.
- 2026-08-05 — S0-T4 — `src/Mcp/{Tool,Design,Security}` autowired in `config/services.php`, `Response/`+`Design/Dsl/`+`Exception/` excluded (verified with throwaway probes); tool attribute is `Mcp\Capability\Attribute\McpTool` → tag `mcp.tool`. **Stage 0 complete.**
- 2026-08-05 — S1-T1 — `McpAccessToken` entity + repo + migration; wire format centralised in `McpTokenGenerator` (`wb_mcp_` prefix, sha256 of the whole string, secret never stored).
- 2026-08-06 — S1-T2 — `McpScope` enum (transitive `grants()` expansion, exhaustive match so a new case cannot ship with undefined implications) + fail-closed `McpScopeChecker`; seam to S1-T3 is `McpScopeChecker::TOKEN_ATTRIBUTE`.
- 2026-08-06 — S1-T3 — `McpTokenAuthenticator` + stateless `mcp` firewall above `main`; `POST /_mcp` now 401s with the RFC 9728 `resource_metadata` challenge instead of 302-ing to /login. `lastUsedAt` throttled via DQL UPDATE (never `flush()` from an authenticator); `UserChecker` attached.
- 2026-08-06 — S1-T4 — `/.well-known/oauth-protected-resource` (RFC 9728); every field derived — path from the authenticator constant, `resource` from the router, `scopes_supported` from `McpScope::cases()`. `setPublic()` cannot be used: `AbstractSessionListener` zeroes `max-age` on public responses that touched the session.
- 2026-08-06 — S1-T5 — `app:mcp:token:create|list|revoke`; writes via the bus, handler hashes the plaintext, strict `--scopes` validation. Orchestrator-verified round-trip: create → 200 → revoke → 401.
- 2026-08-06 — S1-T6 — `#[McpToolScope]` + compiler pass + `McpToolGate`; `tools/list` filtered via a `mcp.registry` decorator and `tools/call` gated at the HTTP layer (real 403 — the SDK swallows handler throwables into a 200 JSON-RPC error). Undeclared scope = denied to everyone. **Stage 1 complete.**
- 2026-08-06 — S1-T5 rework — commands reduced to thin wrappers per user feedback: scope parsing → `McpScopeSelection` (+ typed `InvalidMcpScopes`), lifecycle state → `McpAccessTokenStatus` on the entity. `TokenCommandsTest` (CommandTester + display scraping) deleted, replaced by 2 pure unit tests + a bus-driven lifecycle test.
- 2026-08-06 — CI fix — `config/packages/test/cache.php` puts MCP sessions on the filesystem adapter; CI has no Redis, which made every `/_mcp` handshake answer 202 (13 tests red on CI, green locally). See R11.
- 2026-08-06 — S2-T1 — `get_context`, the first real tool: user + granted scopes + every visible project with its fonts, brand colours, distinct dimensions and counts. Face string extracted to `Font::faceFamily()` (user-approved touch of the guarded render/rich-text files). 60s per-user cache of the projects half only.
- 2026-08-06 — S2-T2 — `find_templates(projectId, query?)`: templates + per-variant summaries, grouped flag on both levels, 404-not-403 via `ToolCallException` with foreign/unknown proven indistinguishable, `inputCount` proven equal to the REST listing.
- 2026-08-06 — S2-T3 + S2-T4 — `describe_variant` (inputs/imageInputs/containers/richTextOptions, cross-checked value-for-value against the REST listing; container resolution now shared with `TemplatesProvider` via `ResolvedCanvasContainer`) and `list_gallery` (one tree level, trash excluded on the load-bearing root path, SVG reports null size). **Stage 2 complete — 4 read tools.**
- 2026-08-06 — S3-T1 — `ExportChannel::Mcp` added (no migration; the column is a plain varchar). Corrected a plan assumption: `/admin/usage` does not break out by channel at all, so MCP exports fold into the same totals.
- 2026-08-06 — S3-T2 — `render_variant`: WebP downscaled to a 1200px long edge via the new `Services/Image/DownscaleImage`, lenient overflow surfaced as a warning by probing strict first, `inputs`/`images` accepting byte-identical shapes to the REST `ExportRequest`. Established the `gotenberg` test group (excluded by default).
- 2026-08-06 — S3-T3 — `export_variant` (full-size strict PNG, `templates:export` scope, usage recorded last on success only); fill resolution extracted into `Mcp/Fill/VariantFill` shared with `render_variant`. Overflow errors name the container's fillable inputs and admit when they cannot tell which is at fault. **Stage 3 complete — MILESTONE A.**
- 2026-08-06 — I-T4 — production smoke green on https://wboost.cz (401 challenge, 6 tools, real PNG export, R1 holds on the real worker); PATs issued for j.mikes@me.com + lukasrejda@lukasrejda.cz; journal entry in ~/www/lily.srv.
- 2026-08-06 — S4-T1…T4 — the DSL core: strict parser (85 tests, all violations at once), `GridResolver` (edges rounded not widths — no 1px seams), `TextMeasurer` (validated against real Chromium, error strictly one-sided), and `DesignCompiler` with one named test per §4 invariant + a live drift guard against the JS `CANVAS_CUSTOM_PROPERTIES`. Corrected §4.2-8 (`editorLocked` IS persisted), noted §4.1-3 vacuous in v1 and §4.5-22 unenforceable in the compiler.
- 2026-08-06 — S4-T5 + S4-T6 — decompiler (lossy-but-reporting, idempotent to a lossless fixed point, 13 canvases incl. 5 anonymized production ones) and linter (9 codes, thresholds sanity-checked against real templates). **Stage 4 complete.** Found a data-loss hazard for S5-T3: form-uploaded backgrounds have no gallery row and would be blanked by a naive `set_design`.
- 2026-08-07 — I-T1 — verified already satisfied: Gotenberg is on `mem_limit: 5g` (raised in the 2026-08-05 OOM fix), running at 334 MiB / 6.5%. No infra change needed before the design tools.
- 2026-12-18 — security — `mcp/sdk` exact pin 0.7.0 → **0.7.1** (advisory: client `HttpTransport` SSE buffer grows unbounded, affects >=0.5.0 <0.7.1 — the client side, which wboost does not use, but `composer audit` flags the package). Patch release inside the bundle's `^0.7`; `symfony/mcp-bundle` stays **0.12.0** — 0.13+ requires `mcp/sdk ^0.8.1`, an API migration with no security reason behind it yet.
