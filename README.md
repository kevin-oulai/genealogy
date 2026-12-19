# Roots — family tree maker

A fast, private, local-first web app for building family trees. Live on GitHub Pages:
**https://kevin-oulai.github.io/genealogy/**

![](docs/screenshot.png)

## Features

**Building the tree**
- Start with yourself, then grow the tree from any person with the **+ handles** around the selected card (parent ↑, partner ♥, child ↓, sibling ←) or keys `P` `M` `C` `S`.
- Add **both parents at once**; smart defaults (father inherits the surname, child takes the father's surname, partner gets the opposite sex) — all editable.
- **Link existing people** instead of creating duplicates: matching people are suggested while you type, likely duplicates are flagged, and impossible links (someone becoming their own ancestor) are prevented.
- “Save & add another” for quickly entering a whole sibling group.
- Remarriages, half-siblings, adoptive / foster / step children, divorces, single parents and sibling groups with unknown parents.
- **Merge duplicates**, unlink relationships, delete with **undo/redo** (⌘Z / ⌘⇧Z, 150 steps).

**Natural dates** — type `c. 1850`, `1850?`, `1850s`, `before 1900`, `between 1850 and 1855`, `1850-55`, `3/4/1850`, `March 3, 1850`, `1er mars 1850`, `4 août 1789`… The app shows how it understood the input and stores canonical GEDCOM dates; anything unrecognised is kept verbatim as a date phrase.

**Exploring**
- Pan/zoom canvas with mouse wheel, trackpad gestures, pinch-zoom and inertia on touch; minimap; level-of-detail at low zoom.
- **Focus view**: ancestors + descendants (1–8 generations) of the selected person for very large trees.
- Selecting a person highlights their direct lineage; relayouts animate while keeping the selected person fixed on screen.
- **Search palette** (⌘K or `/`): typo- and accent-tolerant (“jhon smth”, “marie 1850”), plus every action.
- **Relationship calculator**: “second cousin once removed”, half-relations, in-laws, step-relations, with common ancestors and the path highlighted on the tree. The details panel shows each person's relationship to the home person.
- **Data checks**: born before a parent, after a parent's death, parent too young/old, died before birth… (fuzzy-date aware, no false alarms on “c. 1850”).

**Your data**
- Everything is stored on the device (IndexedDB), autosaved, synced across tabs, works offline. Multiple trees.
- Import **GEDCOM** 5.5 / 5.5.1 / 7 (UTF-8, UTF-16, ANSI; CONC/CONT, notes, adoption PEDI); export GEDCOM 5.5.1 and JSON backups.
- Export the tree as **PNG** or **SVG**. Photos are cropped and downscaled client-side.

**Research assistant** (telescope button, “Find records” in a person's panel, or ⌘K)
- A **research plan**: pedigree completeness per generation and a prioritised to-do list (closest missing parents first, people with searchable data ranked higher, contradictions on top).
- **Find records** searches several free, open sources in parallel — **WikiTree** (collaborative world tree), **Open Archives** (indexed civil and church records naming parents, mainly NL/BE) and **Wikidata** (notable people and nobility). Every hit is **scored by probabilistic record linkage**, with the evidence shown (“Why this score?”).
- One click adds the **parents** or **partner** named in a record, saves the record as a **source**, or **imports whole pedigrees** (1–10 generations of ancestors or descendants). Imports are previewed first (new vs. already in your tree vs. conflicting), merge into people you already have instead of duplicating them, never overwrite your data, and are a single undo step.
- **Missing dates are estimated** from relatives and shown as “~1838” on cards, so searches target the right decades.
- Deep links to **FamilySearch, Geneanet, Ancestry, MyHeritage, Find a Grave** and Google, prefilled with what you know.
- Privacy: only the searched person's name, dates and places are sent, and only to the sources you tick.

**Languages** — English, Français, Español, Deutsch (auto-detected; switch in the ⋯ menu or on the welcome screen). Dates, plural forms and **kinship terms are localised natively** — *cousin issu de germain*, *primo segundo*, *Cousin 2. Grades*, *Ururgroßvater*, *tatarabuelo* — rather than translated word for word.

**UX & accessibility** — responsive (side panel on desktop, bottom sheet on mobile, 40px touch targets), light/dark/system theme, full keyboard navigation (arrow keys move between relatives spatially), roving tabindex, ARIA labels and live regions, native `<dialog>` focus trapping, `prefers-reduced-motion` respected.

## The layout engine

Family graphs are not trees (two parents, several partners, cousin marriages), so classic tree layouts fail and generic graph layouts ignore genealogical conventions. `src/layout/layout.ts` is a Sugiyama-style layered layout specialised for kinship:

1. **Generations** — BFS from the home person with kinship constraints (partner = same row, child = next row).
2. **Couple blocks** — partners are fused into rigid blocks (A–B–C for someone with two partners, hub in the middle for more) so couples never split.
3. **Ordering** — DFS seed order, then alternating barycenter sweeps over blocks, keeping the ordering with the fewest edge crossings; blocks are flipped so each partner sits on the side of their own family; siblings ordered by birth.
4. **Coordinates** — Gauss–Seidel relaxation where each block is pulled under its parents' union and over its children. Each row is solved **exactly** with weighted isotonic regression (Pool-Adjacent-Violators generalised to minimum separations, `src/layout/pav.ts`), giving the least-squares optimal overlap-free placement in O(n).
5. **Routing** — orthogonal bus connectors with rounded corners; overlapping buses get separate lanes; adopted/step links dashed.

~3,000 intermarried people lay out in ≈200 ms. Disconnected groups are packed side by side.

## The research engine (`src/research`)

**Date estimation** (`estimate.ts`). Each person has a birth and death variable. Biological limits become *difference constraints* (a parent is ≥ 13 years older than a child, a mother ≤ 55 at birth, a child is born before the mother dies and ≤ 9 months after the father dies, lifespan ≤ 110, a marriage after age 12…), i.e. a **Simple Temporal Network**. Shortest paths (SPFA / Bellman–Ford) from a zero node give the tightest provable interval for every date. A negative cycle is a genuine contradiction in the data: the people on the cycle are flagged and set aside, and the network is solved again so one bad date cannot spoil everyone else's bounds. On top of the hard bounds, a Gaussian model of typical gaps (mothers ~27 ± 6 years old at a birth, fathers ~31 ± 7, husbands ~3 years older…) is solved by projected Gauss–Seidel for the most likely year. 3,000 people take about 40 ms.

**Record linkage** (`match.ts`). Fellegi–Sunter: every field comparison adds a log₂(m/u) weight (agreement is evidence *for*, disagreement *against*, a missing field is neutral) and the sum becomes a probability. Names are compared at graded levels: exact, **equivalent across languages** (Jean = John = Johann = Juan = Giovanni, Marie = Maria = Mary…), phonetic (a consonant-skeleton key robust to spelling drift: Meyer/Maier/Mayer, Laurent/Lorent), Jaro–Winkler similarity, or initial only. Surnames strip particles (de, van der, von…), and married women are also matched on their husband's surname. Years are compared by *interval distance*, so “c. 1850” and an estimated 1846–1854 window agree properly. Parents' and spouses' names are strong evidence and are compared too.

**Pedigree grafting** (`import.ts`). External graphs are walked breadth-first from the matched person. Each external relative is first matched against the local person in the same slot (same-sex parent, partner, child of that couple) with the linkage model; otherwise it is created. A slot already held by a different person is reported as a conflict and left alone, existing data is never overwritten (only empty fields are filled), and every touched person gets a source citation. Sources round-trip through GEDCOM as `SOUR` records.

**Providers** (`providers/`) share a small interface (`search`, optional `expand`). Open Archives and Wikidata send `Access-Control-Allow-Origin: *` and are called straight from the browser. **WikiTree only allows its own origins** (`www.wikitree.com`, `apps.wikitree.com`), so from GitHub Pages it needs a relay. Until one is configured its chip shows "needs proxy" and the WikiTree deep link is offered instead.

**Connection proxy.** `supabase/functions/cors-proxy` is a small Edge Function that relays GET/POST requests to an allowlist of hosts (only `api.wikitree.com`) and adds CORS headers. It can optionally be locked to your origins with the `ALLOWED_ORIGINS` secret.

```sh
supabase functions deploy cors-proxy --no-verify-jwt
supabase secrets set ALLOWED_ORIGINS="https://<user>.github.io,http://localhost:5173"   # optional override
```

The deployed relay is baked into production builds via `.env.production` (`VITE_CORS_PROXY`). It can be overridden per browser in **Research → ⚙ Connection settings**. By default it only accepts requests from the GitHub Pages origin and localhost.

## Development

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # unit tests (dates, layout, relationships, GEDCOM, ops)
npm run build    # production build in dist/
```

Stack: Vite, React 19, TypeScript, Zustand + Immer (structural sharing makes undo snapshots cheap), lucide icons. No backend.

### Deployment (GitHub Pages)

`.github/workflows/pages.yml` tests, builds and deploys on every push to `main` (and `claude/**` branches).
One-time setup: **Settings → Pages → Build and deployment → Source: GitHub Actions**. If a deploy from a non-default branch is rejected, allow it under **Settings → Environments → github-pages → Deployment branches**, or just deploy from `main`.

### Backend (later)

Storage sits behind the `TreeRepository` interface (`src/store/db.ts`). A Supabase implementation maps 1:1 onto a `trees(id uuid, owner uuid, name text, updated_at timestamptz, data jsonb)` table with row-level security on `owner = auth.uid()`; sharing/collaboration can be added with a `tree_members` table.

## Project layout

```
src/model     data model, fuzzy dates, mutations, relationships, search, validation
src/research  date estimation, record linkage, pedigree import, research plan, providers
src/i18n      translations (en/fr/es/de) and per-language kinship terms
src/layout    layout engine, PAV solver, focus/lineage views
src/io        GEDCOM import/export, SVG/PNG export
src/store     zustand store (undo/redo, autosave), IndexedDB repository
src/ui        canvas, panels, dialogs, command palette
```
