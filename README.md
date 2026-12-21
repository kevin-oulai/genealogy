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
- **Find records** searches free, open sources of different kinds in parallel: **Open Archives** (indexed civil and church records naming parents, mainly NL/BE), the **French INSEE death file** (every death registered in France since 1970, via matchID), **French public open data** (the Archives nationales' Léonore base of 381,000 Legion of Honour files, Great War “Morts pour la France” memorials that often name the soldier's parents and wife, the state teachers' Livre d'or and volunteer register transcriptions, all from data.gouv.fr), the **BnF authority records** (over two million people with exact dates, places and a biographical note, often naming parents), **Wikidata** (notable people and nobility), **WikiTree** (collaborative tree) and **US historic newspapers** (Library of Congress, full-text OCR, 1770–1963). Sources that cannot hold the person (INSEE for someone who died in 1890, US newspapers for a family with no US places…) are skipped, and the reason is shown.
- Every hit is **scored by probabilistic record linkage**, with the evidence shown (“Why this score?”). Places are **geocoded** so “Lille” vs “Roubaix (12 km)” counts for, and “Lille” vs “Lyon (560 km)” against. Hits that are **biologically impossible** against your tree (born after a child, died before a child's conception…) are pushed down.
- **Cross-validation**: hits from different sources that describe the same individual are **clustered** and corroborate each other (“Also found in”). A **“What the sources say”** table fuses their facts, weighted by source reliability (a civil record outranks a user-contributed tree), and marks each as *confirms your tree*, *more precise*, *not in your tree* or *conflict*; new facts can be added in one click, with citations.
- **Newspaper mining**: OCR pages are cleaned, the person's name is spotted in its period forms (“Thos.”, “Wm.”, initials, “Hartigan, John”, “Mrs. John Hartigan”) and the surrounding text is scored for relatives' names, places, event words (died, married, funeral…) and age consistency. Snippets are highlighted and can be saved as sources.
- **Read a French civil act (état civil)**: for each life event the assistant names the département archives that hold the register, the years to browse and the decennial tables to start with. Type or paste the act you found and a rule-based reader picks out the people and their roles (person, parents, spouse, declarants, witnesses, registrar), ages, occupations, residences and marginal notes. It reads dates in words (“l’an mil huit cent quatre-vingt-dix”), parish abbreviations (“7bre”), relative dates (“né hier”) and the Republican calendar. The act is then scored against the person, compared fact by fact with the tree, and the facts and relatives you tick are added in one undoable step, citing the act with its transcription. No AI and no network are involved.
- **See the documents themselves, not just links.** A Léonore hit has a **View the Legion of Honour file** button. It opens the whole digitised dossier in the app, which often includes a copy of the birth act, with a zoomable, rotatable page viewer (wheel or pinch zoom at the cursor, drag, keyboard, a thumbnail strip) and the notice's facts beside it. **Save with the sources** keeps the page images with the person's source citation, so they open again from the person panel. In the act reader you can also show the image next to the transcription. Paste an image link or a **IIIF manifest** (the open standard used by Gallica, many libraries and some archives), or add photos and screenshots of the register page (from a file, the camera on a phone, or the clipboard). For a whole register, the **page finder** jumps to the page likely to hold the act's date, then narrows down as you tell it the dates you read on the pages you visit. Photos stay in your browser. Linked images export to GEDCOM as `OBJE` records.
- **Where to look next**: a knowledge base of record types per country (FR, BE, NL, LU, DE, AT, PL, CH, IT, ES, PT, GB, Scotland, IE, US, CA, SN, DZ) computes which ones should name the person given their dates: the censuses they appear in **with their expected age**, their military conscription class, civil and parish registers, with links to the FamilySearch research guide.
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

The linkage weights are calibrated against real false positives: surnames are compared without particles (so *De Grave* is not *de Gaulle*), short phonetic keys only count as "similar", agreement on very common given names (Jean, Marie, John…) is worth less, and date weights depend on **precision** (two exact days agreeing is strong evidence; two decades overlapping is weak).

**Geography** (`geo.ts`). Places are geocoded with Nominatim (1 request/s, serialised, persistent cache in `localStorage`), seeded for free with coordinates that sources already return (INSEE commune coordinates, Wikidata P625). Unknown places fall back to their broader part (“Saint-X, Nord, France” → “Nord, France”), marked approximate and weighted less. Results are re-scored progressively as coordinates arrive. Country detection works offline from multilingual country words and US states.

**Cross-checking** (`crosscheck.ts`). *Timeline fit* tests a candidate's dates against the tree's relatives with the same biological constraints as the date estimator. *Identity clustering* links hits pairwise with a strict same-individual test (high score, evidence beyond the name, no strong contradiction) and merges them with union-find; each extra independent source adds a capped corroboration bonus. *Fact fusion* groups compatible values (re-anchored on the most precise one, so "1875" cannot bridge "12 Mar 1875" and "1876") and picks the best by reliability × precision.

**French open data** (`providers/frdata.ts`, `providers/databnf.ts`). data.gouv.fr turns every published CSV into a filterable JSON API, so nominative datasets need no server of ours. The provider is a declarative catalogue: each dataset names its resource, the columns to filter (`nom__contains`), who can be in it (birth and death years, sex, départements) and how a row becomes a candidate. Only the datasets that can hold the person are queried, in parallel, and one failing does not stop the others. Row parsers read the archives' conventions: upper-case surnames (“Fanie Marie VACHER”, rewritten “Vacher”, “DE GAULLE” → “de Gaulle”), Léonore's “Département, Commune” places, and memorial family situations (“Fils de X et de Y, marié le … à … avec Z”) for parents, wife and marriage, without mistaking the given name Marie for “marié”. The BnF query searches every way the library files a surname (“de Gaulle” is under “Gaulle”, given name “Charles de”), and its notes (“Fils de Julien-Philippe de Gaulle (1801-1883) et de …”) yield parents with life years. Adding a newly published list is one entry in `DATASETS`.

**État civil reader** (`etatcivil/`). French acts follow a legal formula, so they are read deterministically. `numbers.ts` parses French number words, all date styles and converts Republican dates (with the real year starts, 22–24 September). `acte.ts` finds capitalised name runs, recognises places by what precedes them, and gives each name a role from the formula words between it and the previous name (“fils de”, “et de”, “époux de”, “en présence de”, “a comparu”, “prénoms de”, “déclaré que”…) with a small state machine per act type. It then reads the words after each name for age, occupation, residence, birth, “feu”/deceased and relationship (“fils du défunt”). Dates are attached to what they date: the registration, the event, or a person's own birth. `compare.ts` turns the act into a record-linkage candidate (ages become birth-year windows, “feu” becomes a death before the act), and `departments.ts` maps places to the 101 départements and their archives (websites from Wikidata).

**Documents** (`documents.ts`, `ui/DocViewer.tsx`). An `<img>` needs no CORS, so page images are shown straight from the archives. Only the page *lists* need to be fetched. The Archives nationales' Léonore API returns a notice with its image paths but no CORS header, so it goes through the relay. IIIF Presentation manifests, v2 (`sequences/canvases`) and v3 (`items/annotations`), are read for each page's image service and asked for at a bounded size (`full/!2400,2400`, thumbnails `!240,240`). Registers are roughly chronological, so the page finder interpolates linearly between the register's covered years, skipping the front matter. Each date the user reads on a page becomes an anchor, and the next guess interpolates between the two anchors that bracket the target. A few looks usually land on the right page of a 300-page register. Local photos are downscaled to 2400 px JPEGs and stored in IndexedDB as `media:<id>` references. Departmental archive viewers have no public API and FranceArchives blocks automated access, so their images can only be added as photos or screenshots.

**Newspapers** (`newspapers.ts`) and **record availability** (`records.ts`) are described above. A newspaper hit's probability comes from the context score, not the name alone.

**Providers** (`providers/`) share a small interface (`search`, optional `expand`, a `sourceType` used for reliability, and `relevance()` to skip a source that cannot hold the person). Open Archives, Wikidata, the Library of Congress and Nominatim send `Access-Control-Allow-Origin: *` and are called straight from the browser. So do **data.gouv.fr's tabular API** and **data.bnf.fr's SPARQL endpoint**. **WikiTree** and **matchID** (INSEE) do not, so from GitHub Pages they go through a relay. Until one is configured their chips show "needs proxy".

**Connection proxy.** `supabase/functions/cors-proxy` is a small Edge Function that relays GET/POST requests to an allowlist of hosts (`api.wikitree.com`, `deces.matchid.io`, the Léonore API) and adds CORS headers. It can optionally be locked to your origins with the `ALLOWED_ORIGINS` secret.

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
src/research  date estimation, record linkage, geocoding, cross-checking, newspaper mining,
              record-availability KB, pedigree import, research plan, providers
src/i18n      translations (en/fr/es/de) and per-language kinship terms
src/layout    layout engine, PAV solver, focus/lineage views
src/io        GEDCOM import/export, SVG/PNG export
src/store     zustand store (undo/redo, autosave), IndexedDB repository
src/ui        canvas, panels, dialogs, command palette
```
