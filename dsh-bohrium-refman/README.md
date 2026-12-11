# dsh-bohrium-refman

A reference manager agent for DSH — and, unchanged, for the Bohrium host.

It does the work a reference workflow needs:

1. **Verify** a work against authoritative sources. Give a DOI, PubMed id,
   arXiv id, or a title; Crossref, OpenAlex, doi.org, PubMed and arXiv are
   queried and their answers are merged field by field. Disagreements are
   reported instead of silently resolved.
2. **Parse** a reference list — pasted from an AI-written draft or a
   manuscript's own reference section, or filled straight in from a saved
   collection — into individual entries, then check each
   one against those same sources. A printed DOI that resolves nowhere is kept
   verbatim and flagged as a dead DOI rather than silently swapped for a real
   paper; an entry with no DOI but a matching title gains the DOI and the
   source's fields, with the match score reported.
3. **Read** a local library directly. EndNote is read through its own SQLite
   store, Zotero through its local HTTP API — no export file needed, and both
   are read-only. RIS, BibTeX, EndNote XML and CSL-JSON files are understood
   too, and every DOI-bearing record can be re-resolved and corrected.
4. **Reformat** the whole list in one call. Vancouver, APA, IEEE, Nature,
   Chicago, Harvard, MLA and GB/T 7714-2015 are built in, plus a custom
   `template` for a journal's house format. Any of the ~10,000 CSL styles in the
   official repository works as `csl:<slug>`, and the EndNote `.ens` styles
   installed on this machine are offered by journal name and mapped onto their
   CSL counterparts — a style with no counterpart is labelled, never faked.
5. **Export** a metadata-only pack that Zotero and EndNote each open directly:
   CSL-JSON, RIS, BibTeX, EndNote XML, CSV and a rendered bibliography, a
   manifest, a README, and a ZIP of the folder. No PDFs, by design. The folder
   is yours to choose.
6. **Write back** to Zotero through its local API: authorise once, then read
   records or push records into the library. EndNote takes them through the
   exported pack, since it exposes no write API at all.
7. **Keep** named collections under `~/.dsh/bohrium-refman`, so a list resolved
   once can be formatted and exported by name later.

## Layout

A full feature write-up (every module, what it does, and the measured
optimisation history) is in [OVERVIEW.md](OVERVIEW.md).

```
index.js        DSH adapter: registers the eight agent tools, renders results
client.js       browser half: sidebar entry, panel, and its RPC client
lib/model.js    CSL-JSON normalization, identifier detection, name handling
lib/sources.js  Crossref / OpenAlex / doi.org / PubMed / arXiv clients
lib/verify.js   per-field source priority, merge and conflict reporting
lib/parse.js    split a reference list into entries (offline, no network)
lib/check.js    check parsed entries against the sources, verdict per entry
lib/styles.js   citation styles and template rendering
lib/stylelib.js CSL style library: index, `.ens`→CSL matching, style download
lib/citeproc.js wrapper around the vendored citeproc engine
lib/ens.js      EndNote `.ens` metadata reader
lib/formats.js  RIS / BibTeX / EndNote XML / CSL-JSON / CSV read and write
lib/enl.js      EndNote `.enl` reader (falls back to the live shadow DB)
lib/zotero.js   Zotero local-API reader
lib/zotero-write.js  Zotero local-API authorization and write-back
lib/pack.js     pack contents, manifest and README
lib/service.js  the `/bohrium-refman` RPC channel the panel talks to
lib/store.js    named collections under ~/.dsh/bohrium-refman
lib/zip.js      small stored-entry ZIP writer (no dependencies)
vendor/citeproc.mjs        citeproc-js 2.4.63 (CPAL-1.0 / AGPL-3.0), vendored ESM
vendor/locales-en-US.xml   the en-US CSL locale it needs
smoke.mjs       end-to-end suite; `--offline` skips the network
panel-harness.mjs  a minimal React runtime that drives client.js in Node (test only)
OVERVIEW.md     the full feature write-up: modules, capabilities, optimisations
```

`lib/` is plain Node with no platform imports, so the Bohrium integration
reuses it as-is. Only `index.js` knows about DSH, and `client.js` only knows
about the browser.

## The AI-draft and manuscript workflow

The same chain serves both cases: paste the reference list into the Check a list
tab (or call `ref_parse` then `ref_check`), and every entry is split out and
checked. Then save the checked list as a collection, reformat it in the Format
tab, and write a pack in the Export tab.

A list that was produced **inside** the application does not have to be pasted at
all. A document's references arrive as a saved collection (`ref_check` with
`into`), and the Check page reads the most recently saved collection on open,
writes one numbered line per record — DOI included, so each entry verifies by
identifier rather than by title — and puts it in the box. The fill names its
source, can be switched to any other collection, can be cleared, and never
overwrites text that was typed. One press of **Verify in one click** then does
the work.

The verdicts are kept apart on purpose:

| Verdict | Meaning |
| --- | --- |
| `verified` | The printed DOI resolved against a source. |
| `matched` | No DOI printed, but a title match was found; the DOI and the source's fields are added, and the score is reported. |
| `dead-doi` | A DOI was printed but resolves nowhere. Kept exactly as printed and flagged — this is the signature of a fabricated citation, and replacing it with a real paper would hide the problem. |
| `unmatched` | No DOI and no title match. Kept as printed; nothing is guessed. |

No entry is ever dropped. Title matching is capped (25 by default, reported when
it bites) so a long list cannot silently spend an unbounded number of requests.

## The panel

The bundle also adds a **sidebar entry** and the **panel** it opens (keyed
`bohrium-refman` under `main`). The panel is **seven pages, one module each**:
the rail across the top selects a page, and exactly one page is on screen at a
time. A page owns the full width and its own scrolling, so nothing sits beside
anything else and nothing has to be dismissed first.

Only the selected page's module is mounted, so a module that fails to load
cannot take the other pages with it. The open page is remembered in
`localStorage`, and reopening the panel comes back to the page last used.

Every page is also its own **window**, with two controls in its bar at the top
right, the same place they have always been:

| Control | Behaviour |
| --- | --- |
| `−` `100%` `+` | Scales that page alone through 75 / 85 / 100 / 115 / 130 % of the panel width; the middle button reads the current scale and snaps back to 100 %. Both ends of the ladder disable rather than wrap. |
| `▾` / `▸` | Folds and unfolds that page. The body fades on `transform`/`opacity`, then leaves the layout entirely, so a folded page holding a 500-row library stops costing anything. |

Scale and fold are remembered per page, so a page comes back the way it was
left. Scaling changes only `max-width` and folding animates only
`transform`/`opacity`, so neither reflows the panel mid-gesture; `prefers-reduced-
motion` drops the transition.

A page body scrolls on its own (`overflow-y:auto` under a `max-height`), so the
wheel reaches every row of a long list instead of stopping at a clipped edge.

**Blocks fold too.** Where a page holds two things worth seeing apart — the
Library's collection list, and the detail a collection opens into — each is a
foldable block with its own `−` `%` `+` and caret, its own remembered state
(`dsh-bohrium-refman/block-zoom`, `.../block-fold`) and its own scroll area.
Folding the list cannot fold the page, or the detail the list opened.

**Every surface comes from the theme.** The panel names each surface once in
`--brm-*`, each with a dark literal behind the application's own token
(`--dsw-alias-bg-overlay`, `--dsw-alias-label-primary`, …). The root carries the
app's `color-scheme` and a matching `data-scheme`, read from the client `theme`
service and kept current from `theme/change`. Dropdowns are the panel's own
popup, not a native `<select>` — a native popup belongs to the browser and comes
back white on a dark theme, which was the white-on-light-text bug. The popup
paints the overlay surface, blurs, and inverts onto the accent colour when
selected.

Selected rows use `--brm-accent-strong`, the brand accent mixed toward near-black.
White on the brand accent as shipped (`#3b82f6`) is only 3.68:1, under the 4.5:1
the brief asks for; the mixed colour clears AA in both schemes (5.2:1 dark, 6.3:1
light), and the suite recomputes both ratios rather than trusting the comment.
Hover is a translucent lift, disabled dims to a still-legible `--brm-muted`.

Every overlay in the panel is listed here, so the same white-popup bug cannot
return unnoticed:

| Overlay | Where | Painted by |
| --- | --- | --- |
| Option list | Library **Save to collection**, Format collection, Zotero read/write target, EndNote library, Export collection | `.brm-pop` inside `Select` |
| Searchable style list | Format **Citation style**, Export **Bibliography style** | `.brm-picker-list` |
| Native `<select>` fallback | reserved — no `<select>` is rendered today | `.brm-root select` / `option` / `option:checked` rules |
| Button tooltips | the `−` `%` `+` and `▾` controls, via `title` | the browser — text only, no surface the panel can paint |

There is no context menu, toast, or modal in the panel.

The panel has no logic of its own — every module calls the same `lib/` functions
the tools call, over the plugin's `/bohrium-refman` RPC channel, so the two faces
cannot drift apart.

| Page | What it does |
| --- | --- |
| Check a list | The page fills itself from the most recently saved collection — the list a document written inside the app was saved as — so verifying it takes no pasting; a list from anywhere else is pasted, and the fill can be switched to another collection or cleared. Press **Verify in one click**: entries are split and checked against the sources in one pass, with a progress strip, one verdict per entry, and a per-entry re-check for any entry that printed a DOI. |
| Library | Resolve a single DOI/PMID/arXiv id into a collection, and open or delete any stored collection. |
| Format | Pick a stored collection and a style — search the built-ins, the machine's EndNote styles by journal name, and the CSL library — or write a custom template; the field legend above the box spells out every `{placeholder}`. |
| Zotero | Status, collection list, reading by collection or whole library, and **write-back**: authorise once, then push records into the library or a chosen collection. |
| EndNote | Library discovery with record/DOI counts, and reading by library or search (trashed entries optional). |
| Sync status | One button that reports what each source can actually do, read and write. |
| Export | Write the metadata-only pack: name, style, verify, ZIP — and choose the folder with a native picker. |

Every endpoint the channel exposes is reachable from exactly one control here —
the suite asserts that, so no capability is left without a face.

Zotero is **read and write** through its local API; the write path needs one
authorization, and choosing *Always Allow* in Zotero's dialog makes it
permanent. EndNote has no local API and no COM automation, so its library is
read directly from disk and it takes records through the exported pack. The
exported pack's language follows the records themselves — a Chinese bibliography
gets Chinese instructions — so there is no language switch to set.

The channel installs **two carriers at once**, because they serve different
clients and neither implies the other: the Host Connection channel (which
authenticates the browser for us) and a `webServer` prefix route on the same
path. The browser's Connection client resolves a channel it cannot reach over
`handle()` by POSTing to `<channel>/<endpoint>`, so a plugin that registers only
the Connection carrier leaves the panel talking to the static handler and every
tab fails with `HTTP 405`. The prefix route is the guaranteed carrier; the
Connection channel is the authenticated one.

## Citation styles

`lib/stylelib.js` builds the selectable catalog from three sources: the eight
built-ins, every `.ens` in the machine's EndNote directories (509 of them here),
and the official CSL repository index (10,869 styles). EndNote styles are matched
to CSL by journal name — abbreviations expanded per word, filler words dropped,
then a first-word gate that refuses wrong-journal matches rather than guessing.
An `.ens` with no counterpart is listed with *no CSL counterpart*; it is never
silently rendered as something else. Matching was tuned against a full pass over
the local library, and the suite pins the cases that matter, including the
near-misses that must be refused.

Every row carries one `value` field, and that field is the string to hand the
formatter: a built-in's own id, or `csl:<slug>`. A row whose `value` is empty is
a style nothing can render — the panel shows it but will not select it. The
panel and the model read the same field, so a style cannot be listed as usable
in one place and rejected in the other. A previously issued `ens:<slug>`
selector still resolves, because a browser may be running a panel built before
`value` existed.

Matching an EndNote library against the full CSL index asks about 1,350
candidate strings that fold to roughly 645 distinct names, and resolving one is
8–45 ms of gram scoring, so each resolved name is remembered and a repeat is
free. Measured over the 518 styles on this machine: a cold catalog is ~4.1 s,
a warm one ~1.2 s, and the coverage is unchanged (310 exact, 118 approximate,
26 weak, 64 unmatched).

Rendering goes through **citeproc-js**, vendored under `vendor/` so no install
is needed at run time and the engine travels with the bundle. CSL styles are
downloaded on demand and cached; a dependent style follows its
`independent-parent` automatically.

## Zotero write-back

`lib/zotero-write.js` implements the local API contract: reads need no
authorization, writes need a key from `POST /api/local/authorize`, where the user
picks *Allow* (single-use) or *Always Allow* (persistent). The plugin stores an
*Always Allow* key under `~/.dsh/bohrium-refman/zotero-key.json` and forgets it
the moment Zotero refuses it, so a revoked or single-use key surfaces as "authorise
again" rather than a silent failure. The local API caps a write at 50 objects, and
the writer checks that before sending.

Both the authorization request and every write carry `Zotero-Server-ID`, read off
a normal read response first. Zotero answers a request without it with HTTP 428
and never shows the dialog, so the header is what makes the one-click
authorization reach the person at all.

A real write-back was verified against Zotero 10.0.8 on this machine: one record
written through `zoteroWrite`, then read back from `/api/users/0/items/<key>` to
confirm the stored fields — `itemType: journalArticle`, all three creators with
first and last names, `publicationTitle: Nature`, `volume 500`, `issue 7460`,
`pages 54-58`, `date 2013`, `DOI`, `url`, `language`, `abstractNote` — and the
probe item then deleted. That check caught a real defect: the mapper read CSL's
`page` but wrote Zotero's `pages`, so every page range was silently dropped. The
field name is fixed and the mapping is now asserted in group 7j.

## Tools

| Tool | Purpose |
| --- | --- |
| `ref_lookup` | Resolve one work to verified metadata, or find candidates for a title |
| `ref_parse` | Split a pasted reference list into CSL-JSON entries, offline |
| `ref_check` | Check those entries against the sources: verified / matched / dead-doi / unmatched |
| `ref_import` | Read RIS / BibTeX / EndNote XML / CSL-JSON, optionally re-verify |
| `ref_library` | Report, list or read local Zotero and EndNote libraries |
| `ref_format` | Rewrite the whole list in a target style, or list the styles |
| `ref_export` | Write the metadata-only pack and its ZIP |
| `ref_collections` | List, load or delete saved collections |

## Reading local libraries

- **EndNote**: reads the `.enl` file directly, read-only and safe while EndNote
  runs. When EndNote holds the library open the `.enl` is locked, so the reader
  transparently uses the live `<library>.Data/sdb/sdb.eni` shadow database
  instead, choosing whichever of the two is newer.
- **Zotero**: needs *Settings → Advanced → "Allow other applications on this
  computer to communicate with Zotero"*. `DSH_ZOTERO_API_URL` points it at a
  non-default address.
- Blank placeholder rows (an item created but never filled in) carry no citation
  data and are skipped rather than exported as empty references.

## Data

Collections are JSON files under `~/.dsh/bohrium-refman/collections/`, one per
name, readable and editable without the plugin. `DSH_BOHRIUM_REFMAN_DIR`
redirects the whole store.

## Test

```
node smoke.mjs            # includes live API calls
node smoke.mjs --offline  # no network
```

Group 7h drives `client.js` under `panel-harness.mjs`, a minimal React runtime
whose `useCallback` memoizes by deps exactly as React does. That is what lets it
catch the failure a shallow test misses: a button whose handler was memoized on
mount keeps the first render's closure, so it submits an empty textarea or the
default style while the panel still looks correct. The group asserts that clicks
send what the user typed, not what the form held at mount.

Group 7h also locates each module by its **page**, so the same label appearing in
two modules cannot make a test pass against the wrong one. It walks the rail once
per page and asserts that the page selected is the page shown and the *only* page
shown — one module on screen, never two — that the rail marks the selection, that
the choice reaches `localStorage`, and that a freshly created panel comes back on
the page last used. It then exercises the window controls of every page: that
each page carries its own `−` `%` `+` and fold buttons, that scaling moves only
that page through the ladder and stops at both ends, that folding veils then
collapses the body and unfolding restores it, that folding one page leaves the
others alone, and that a remount restores both the scale and the folded state.
It then presses the one-click verify and a single-entry
re-check, opens the style picker and checks the catalog rows and the *no CSL
counterpart* label, reads the Zotero library before asserting write-back appears,
chooses an export folder, and drives the Library resolve / open / two-step delete
controls. It also checks the button surface rule that fixes white-on-white
buttons, that every page declares its own one-line description, and that the
English and Chinese dictionaries declare the same keys with no empty values — a
key that exists in only one language renders as its own name.

Group 7i loads the vendored engine, renders with an inline CSL style, and pins
the matcher's behaviour on both hits and near-misses that must be refused.

To drive the real panel against a running host, point a copy of the live-UI
driver at it: it uses the same `client.js` with an HTTP transport, so a passing
run means every control on every module answered for real.
