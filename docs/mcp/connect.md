# Connect an AI client to wboost

wboost exposes an MCP server at **`https://wboost.cz/_mcp`**. Connecting an AI
client to it lets the assistant see your projects and brand assets, fill a
template variant's placeholders, hand you the exported PNG, add pictures to a
project gallery and author a variant's design — without you opening the app.

There are two ways to authenticate, and **OAuth is the one to use**:

| | OAuth 2.1 + PKCE | Personal access token (PAT) |
|---|---|---|
| who can set it up | **you**, in a browser | an operator with shell access |
| what you paste | nothing | a `wb_mcp_…` secret |
| where the credential lives | the client's own credential store | wherever you pasted it |
| you can revoke it yourself | **yes**, at [`/user-profile/connected-apps`](https://wboost.cz/user-profile/connected-apps) | ask an operator |
| good for | people | CI, scripts, headless agents |

Both behave identically once inside — same account, same scopes, same tools. The
server accepts either on the same endpoint.

wboost runs its own authorization server with **dynamic client registration**
(RFC 7591) enabled in production, so a client registers itself, sends you to a
consent screen naming the application and the permissions it wants, and gets its
own credentials. Nothing has to be registered by hand any more.

---

## 1. Install the plugin (recommended)

One line, from anywhere:

```bash
claude plugin marketplace add TheDevs-cz/wboost && claude plugin install wboost@wboost
```

**No token, no prompt.** Restart Claude Code (or start a new session) and the
first time the `wboost` server is used, Claude Code discovers wboost's
authorization server, registers itself, and opens your browser. You sign in to
wboost, read what the connector is asking for, and approve — after that the
session is connected.

If the browser step does not happen on its own, trigger it:

```bash
claude mcp login wboost
```

What you get:

- the MCP server `wboost` with its tools ([list below](#what-the-tools-can-and-cannot-do));
- the **wboost skill**, which teaches the assistant to use them well — it fires
  automatically when a conversation is about wboost templates, documents or
  desk calendars, or on `/wboost:wboost`;
- `/wboost:projects` — what does this account hold;
- `/wboost:export` — brief → template → fill → preview → PNG / print PDF;
- `/wboost:calendar` — brief → desk calendar created / designed / filled → page renders.

The marketplace lives in this same repository (`.claude-plugin/marketplace.json`
at the root, pointing at `plugin/wboost/`), which is public, so the command above
works for anyone.

On a slow connection you can limit what git checks out:

```bash
claude plugin marketplace add TheDevs-cz/wboost --sparse .claude-plugin plugin
```

### Updating

The MCP tools update with every wboost deploy; the plugin (skill + commands) is
a copy on your machine and updates only when you pull it. Claude Code does
**not** auto-update third-party marketplaces by default, and it keys an update
on the plugin's `version` — so a new skill reaches you as a new version:

```bash
claude plugin marketplace update wboost && claude plugin update wboost@wboost
```

then restart Claude Code (inside a running session: `/plugin marketplace update
wboost`, update wboost under `/plugin` → Installed, then `/reload-plugins`).

**Let it update itself:** `/plugin` → Marketplaces → wboost → *Enable
auto-update*. Claude Code then refreshes the marketplace at startup and tells
you to `/reload-plugins` when a new version arrived. (An organization can set
`"autoUpdate": true` for the marketplace under `extraKnownMarketplaces` in its
managed settings.)

**You are told when you are behind.** The skill sends its version
(`skillVersion`) on its first call; `get_context` / `list_calendars` answer
with a `skill` object, and when your copy is older Claude mentions — once per
session, after doing what you asked — what is new and the commands above. A
client with no skill at all is told how to get it.

**claude.ai / Claude Desktop (plugin, recommended):** Customize → Plugins →
Add → Add marketplace → `TheDevs-cz/wboost`, then install *wboost*. Under Add →
Manage marketplaces turn on *Sync automatically*, or use *Check for updates*.
(Steps from Anthropic's docs, claude.com/docs/plugins/overview, checked
2026-12-15; not yet clicked through with this repository.)

**claude.ai / Claude Desktop (uploaded skill):** an uploaded skill never
updates itself. Download the latest
<https://github.com/TheDevs-cz/wboost/releases/latest/download/wboost-skill.zip>,
delete the old *wboost* skill under Customize → Skills and upload the new zip
(Add → Upload skill). What changed: [`plugin/wboost/CHANGELOG.md`](../../plugin/wboost/CHANGELOG.md).
How releases are made: [`skill-maintenance.md`](skill-maintenance.md).

### Why the plugin does not ask for a token

It used to, and that was the wrong default: only an operator can mint a PAT, so
"one command to install" was not true for anybody else. The plugin's `.mcp.json`
now declares the server with **no `Authorization` header at all**, which is
precisely what makes the client fall back to OAuth discovery.

This is not a cosmetic difference — an `Authorization` header suppresses the
OAuth path entirely, because the client believes it is already authenticating.
So there is deliberately no "optional token" setting on the plugin: an unset one
would send an empty `Authorization: Bearer` header, and you would get a bare 401
with no browser flow and nothing explaining why. If you want to use a PAT, use
the manual connection below instead of the plugin.

---

## 2. Manual connection (no plugin)

Tools only — no skill, no slash commands.

**With OAuth** (nothing to paste):

```bash
claude mcp add --transport http wboost https://wboost.cz/_mcp
claude mcp login wboost      # if the browser does not open by itself
```

**With a personal access token:**

```bash
claude mcp add --transport http wboost https://wboost.cz/_mcp \
  --header "Authorization: Bearer wb_mcp_…"
```

Add `--scope user` to either to make it available in every project instead of
only the current directory.

⚠️ The token form writes the secret in **plaintext** into your Claude Code
config. Prefer the OAuth form unless you are scripting something headless.

Without the skill the assistant has to work the tool descriptions out on its own.
They are written for that, but the skill is what encodes the judgement — render
before export, ids not names, what a container overflow means, and what
`acknowledgeLosses` really does.

---

## 3. Get a personal access token (only if you need one)

A PAT is for the cases OAuth does not fit: CI, a scripted setup, a headless agent
with no browser. It acts as you, and its scopes can only *narrow* what your own
account may reach, never widen it. Only an operator with shell access to the
production box can mint one:

```bash
# on the wboost box, inside the web container
bin/console app:mcp:token:create you@example.com \
  --name="Claude Code" \
  --scopes=templates:read,templates:export
```

The secret is printed **once** and looks like `wb_mcp_…`. Only its SHA-256 is
stored, so a lost token is replaced (create a new one, revoke the old), never
recovered.

```bash
bin/console app:mcp:token:list          # every token ever issued, with its status
bin/console app:mcp:token:revoke <id>   # kill one; idempotent
```

---

## Scopes

The same six scopes apply to both credential types, and **an admin decides
which ones each person can get**:

- **PAT** — the comma-separated `--scopes` the operator passes when minting it.
- **OAuth** — capped by the user's **"Oprávnění AI aplikací"** setting in
  *Administrace → Uživatelé → Upravit* (`user.mcp_scopes`, default
  `templates:read` + `templates:export`). The `/_mcp` 401 asks every client for
  all six scopes, the consent screen then offers only what is inside that
  setting, the issued token is capped to it, and every MCP request is capped
  again — so **narrowing it applies on the next call**, not when the token
  expires. A scope above the setting falls back to what it implies (design →
  read); a request that leaves nothing (e.g. `gallery:write` alone for a
  default user) is refused with `access_denied`. PATs are not affected by it.
  **Widening it** does not reach an existing connection — the token holds the
  scopes the user approved — unless the user agreed that the app follows their
  permissions: the checkbox "Povolit i oprávnění, která mi správce přidá
  později" on the consent screen, or the switch "Přidávat nová oprávnění
  automaticky" at `/user-profile/connected-apps` (works for an app that is
  already connected, no reconnect). Such an app has every scope the setting
  allows at that moment (`oauth_client_approval.follows_permissions`, off by
  default, set only by the user). Start a new chat so the client reloads the
  tool list. Otherwise: disconnect and connect again.

Pick the narrowest that does the job.

| scope | what it unlocks | notes |
|---|---|---|
| `templates:read` | `get_context`, `find_templates`, `describe_variant`, `list_gallery`, `render_variant` | the default when `--scopes` is omitted |
| `templates:export` | `export_variant` — the full-size lossless PNG | **implies** `templates:read`; exports are counted in the usage report |
| `templates:design` | `preview_design`, `set_design` — author a variant's design; `create_template` — a new empty template + variant to design on; `upload_font` — add a font file (a variable font is expanded into its cuts) | **implies** `templates:read`; also needs you to OWN the project and, for designing and `create_template`, the designer role (`upload_font`: to be able to edit it) |
| `gallery:write` | `upload_image` — add a picture to a project's gallery | implies **nothing**: grant it alongside another scope if the agent should also browse |
| `ai:scan` | `scan_design` — AI scan: a picture of a finished design becomes a proposal and, on `apply`, a template; a picture of a desk-calendar page becomes the layout of a 7-day calendar (`kind: "calendar"`, undone with `restore`) | implies **nothing**; works only where AI scan is switched on for the project, the user must have agreed to the consent text in the web, and every delivered scan counts against the project's monthly limit |
| `calendars:read` | `list_calendars`, `get_calendar`, `render_calendar_page` — desk calendars (module Kalendáře): settings, layout and styles, pages, content, uploaded files, history, a rendered picture of any page | implies **nothing**, and no template scope implies it — a calendar-only agent needs no `get_context` |
| `calendars:write` | `manage_calendar` (create, configure, finish, client link, import a layout, export the calendar as a PDF), `set_calendar_layout` (preset, boxes, order, styles), `upload_calendar_asset`, `update_calendar_content` | **implies** `calendars:read`; the design needs the *designer* role (may edit the project) — a member the project is only shared with stays a calendar *client* (content of the client collections + photos); nothing deletes a calendar |

A tool the credential lacks the scope for is **not listed** to the client at all,
and is refused (403 `insufficient_scope`) if called anyway.

A read-only agent is `templates:read`. An agent that hands the user a finished
file is `templates:export` — no need to list `templates:read` alongside it. An
agent that designs is `templates:design`, usually with `gallery:write` so it can
add the pictures its designs reference.

Two things worth knowing about `templates:design`:

- **Scope is not permission.** Effective access is scope ∩ what the account can
  already do, and designing requires *owning* the project. A project merely
  shared with you grants viewing, rendering and exporting; `set_design` refuses
  with a message that says exactly that.
- **Grouped variants are refused.** A variant belonging to a synchronized
  template group shares one design across its dimensions, so it is authored only
  in the wboost group editor. `preview_design` still works on them.

---

## Check it works

In a Claude Code session:

```
/mcp
```

You should see a `wboost` server, connected, listing exactly the tools your
scopes allow — five for `templates:read`, six with `templates:export`, and up to
nine with `templates:design` and `gallery:write` as well. A server shown as
needing authentication is the OAuth flow waiting for you; `claude mcp login
wboost` starts it.

Then ask for something real:

```
Vypiš mi moje wboost projekty.
```

The assistant should call `get_context` and come back with your projects, their
brand fonts and their brand colours. More prompts to try:
[`prompts.md`](prompts.md).

You can also confirm the server itself is up without any client:

```bash
curl -s https://wboost.cz/.well-known/oauth-protected-resource
# {"resource":"https://wboost.cz/_mcp","authorization_servers":["https://wboost.cz"],
#  "scopes_supported":["templates:read","templates:export","templates:design","gallery:write"],
#  "bearer_methods_supported":["header"]}

curl -s https://wboost.cz/.well-known/oauth-authorization-server
# … "registration_endpoint":"https://wboost.cz/api/register" ⇒ self-registration is live
```

There is also a Czech in-app guide at **`https://wboost.cz/ai`** that describes
this server's capabilities from the running code, and
**`/user-profile/connected-apps`** lists every application you have connected,
with a button to revoke each one.

---

## Troubleshooting

**`/mcp` shows the server as "needs authentication".**
That is the OAuth flow waiting for a browser. Run `claude mcp login wboost`. If
the browser cannot open (a remote shell, a container), use a PAT and the manual
connection instead.

**`/mcp` shows the server as failed, or every call answers 401.**
With a PAT: it is wrong, revoked, expired, or belongs to a deactivated user —
check `app:mcp:token:list`. With OAuth: the authorization may have been revoked
at `/user-profile/connected-apps`; `claude mcp login wboost` re-authorizes.
A 401 carries a `WWW-Authenticate: Bearer resource_metadata="…"` header even when
nothing was sent, so its presence only proves you reached the right endpoint, not
that a credential was read.

**Claude Desktop / claude.ai: "Couldn't register with Wboost's sign-in service".**
Fixed 2026-10-29: registration used to refuse a client that asked for a
`client_secret_*` auth method (which our metadata advertises for the REST API),
and Claude's custom connector does not retry. It is now registered as a public
client (`none`, PKCE) instead. In the *Add custom connector* dialog leave the
OAuth fields empty, or choose **Register automatically** — not "Use Claude's
published identity", which wboost does not support. The skill can be uploaded
separately: the release zip
<https://github.com/TheDevs-cz/wboost/releases/latest/download/wboost-skill.zip>
under Customize → Skills (Add → Upload skill).

**401 and the browser flow never starts.**
Something is sending an `Authorization` header. A client that thinks it is
authenticating will not fall back to OAuth, so an empty or stale header is a dead
end rather than a retry. Remove the header (or drop and re-add the server with no
`--header`) and the discovery runs.

**A tool the docs mention is missing from `/mcp`'s list.**
Your credential lacks that tool's scope. `export_variant` needs
`templates:export`; `preview_design` / `set_design` need `templates:design`;
`upload_image` needs `gallery:write`. With OAuth, ask an admin to widen your
"Oprávnění AI aplikací" setting; then either turn on "Přidávat nová oprávnění
automaticky" for the app at `/user-profile/connected-apps` and start a new
chat, or re-authorize and approve the new permission. With a PAT, mint a new one — scopes cannot be edited on an
existing token.

**The tool list is empty but the server is connected.**
Same cause, taken to its conclusion: a credential whose scopes parse to nothing.
An unknown scope string is refused at creation time, so for a PAT this usually
means the token was hand-edited in the database.

**`Project X was not found, or this account cannot access it.`**
Exactly what it says, and it is the *same* message for "no such project" and "not
yours" — deliberately, so the API cannot be used to discover other accounts'
projects. Call `get_context` and use an id from there.

**`Template variant X can be read by this account but not designed on.`**
Not a scope problem. Designing requires the designer role and owning the
project (or an admin account); a client account — even the project's owner —
and sharing grant filling and exporting only. Ask a designer of the project to
make the change.

**Everything works but the assistant fills nothing** — the picture comes back
looking like the untouched design.
The fill was keyed by input *names* instead of ids. The tools report this in
`warnings[]` rather than failing. Ids come from `describe_variant`; the skill
covers this at length.

**`export_variant` refuses with a container overflow.**
Not a connection problem: the filled text is taller than the height the designer
allowed. Shorten a text, hide a `hidable` input, or have the designer raise the
container's `maxHeight`. `render_variant` will show you the overflow while you
work.

**`set_design` refuses with `overwrite` issues.**
Also not a connection problem, and **not something to retry with
`acknowledgeLosses: true` reflexively.** It means the design being replaced
contains something this DSL cannot express — most often a background uploaded
through the variant form rather than the gallery — and saving would destroy it.
Read the list, prefer the repair the message names (re-upload that picture with
`upload_image` and reference it by id), and only acknowledge if losing the listed
things is genuinely intended.

**`The image renderer is busy and did not answer in time.`**
Transient — the shared render service was saturated. Nothing was changed; repeat
the call.

**A plugin change does not show up.**
Restart the session. If it still does not, the plugin cache at
`~/.claude/plugins/cache` may be stale — `claude plugin marketplace update wboost`
refreshes it.

---

## What the tools can and cannot do

Twenty-three tools (the calendar ones are listed last):

| tool | scope | what it does |
|---|---|---|
| `get_context` | `templates:read` | the account, its scopes, and every project's brand fonts, colours and dimensions; with `skillVersion`, whether the client's wboost skill is current (`skill`) |
| `find_templates` | `templates:read` | one project's templates and variant summaries |
| `describe_variant` | `templates:read` | one variant's fillable surface — input ids, their rules, image slots, containers |
| `list_gallery` | `templates:read` | one level of a project's picture library |
| `render_variant` | `templates:read` | a cheap downscaled WebP preview of a filled variant |
| `export_variant` | `templates:export` | the deliverable — full-size lossless PNG (or `format: "pdf"`: the print PDF, print formats only), recorded as an export |
| `upload_image` | `gallery:write` | add a picture to a project's gallery and get its id back |
| `create_template` | `templates:design` | a new, empty standalone template with its first variant — px / mm / cm (with bleed + crop marks) or a `4:5` / `9:16` preset, optionally in a category; answers the `variantId` and canvas size for `set_design`. Needs the right to edit the project and the designer role |
| `scan_design` | `ai:scan` | AI scan ("Šablona z obrázku"): `start` a scan of a gallery picture or inline bytes, poll `status`, read the proposal with `result`, `apply` fixes and pictures and create the template; `list`, `cancel`, `retry`, `continue`. With `kind: "calendar"` + `calendarId` ("Naskenovat design"): a picture of a calendar page → the layout of a 7-day calendar; `apply` (`features[]`) saves it, `restore` (`confirm`) puts the previous layout back. Refusals start with a code (`not_enabled`, `consent_required`, `limit_reached`, `layout_changed`, …) |
| `preview_design` | `templates:design` | compile and draw a design document without saving anything |
| `set_design` | `templates:design` | replace a variant's design, guarded against destroying what it cannot express |
| `upload_font` | `templates:design` | add a TTF/OTF/WOFF font to a project; a variable font becomes one face per named instance (Inter → 18 cuts); the reply lists the exact font strings to design with |
| `list_calendars` | `calendars:read` | the desk calendars of one project, or of every project the account can reach; takes the same `skillVersion` check as `get_context` |
| `get_calendar` | `calendars:read` | one calendar as the browser sees it: settings, the layout with every style, the page list (page keys), all content collections, uploaded files, the project's fonts and colours, history lines (never the client link) |
| `render_calendar_page` | `calendars:read` | a WebP picture of one page (cover, any week, a special page, back) drawn by the calendar's own renderer in headless Chromium — optionally with bleed / crop marks; saves nothing |
| `manage_calendar` | `calendars:write` | `create` a calendar, `configure` it (name, year, type, feature switches, print), `finish` it, `client_link` (get / regenerate), `import_layout` from a sibling calendar — designer only, no delete |
| `set_calendar_layout` | `calendars:write` | apply a preset (`photoLeft` / `photoRight` / `twoSided`) and patch boxes (mm), stacking order and styles; unknown keys are refused by name — designer only |
| `upload_calendar_asset` | `calendars:write` | store a photo / logo / icon / QR / picture / special-page graphic with the calendar (base64, the web's upload rules) and get its asset id; a client may upload photos |
| `update_calendar_content` | `calendars:write` | item-wise content changes through the web's own save (same validation, merge and history) — events, waste, photos, captions… and the texts of the cover, intro, contacts and back pages (`pageContent`, `pageGroups`; shapes in the tool description) |

**Nothing here deletes anything** — not a template, not a variant, not a picture, not a font.
Gallery pictures can be added but never removed, moved or renamed from a client;
that stays a human job in wboost.

**Backgrounds.** A design document should always carry exactly one `background`
element — a colour (`"fill"`) or a gallery picture (`"asset"`). It compiles to
the editor's locked "Pozadí" layer (an `isBackground` object, full-bleed incl.
the print bleed), never to Fabric's canvas-level colour. `preview_design` /
`set_design` warn (`missing_background`, `background_drawn_as_element`,
`canvas_color_under_background`) when a design has none or draws it by hand, and
the server's connect instructions say the same.

Two capabilities are deliberately absent: there is **no tool that reads a design
back** as a document (so `set_design` authors designs rather than edits them),
and there is **no tool for group design** (a synchronized group's shared design
is authored in the wboost group editor).
