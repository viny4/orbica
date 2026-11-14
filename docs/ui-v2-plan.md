# Orbica UI v2: "Mission Control" architecture plan

Status: proposal for review (2026-11-14). Nothing here is built yet.

## 1. The problem

Today the site waits for the visitor to do the work.

- **/track** opens to an empty panel ("0/6 tracked, search a satellite"), plus about 20 controls: colour mode, filters, mesh, orbit/sky/ride, time offset, location and search. Until someone knows what to click, nothing happens.
- **/intel, /iss, the satellite and rocket pages** show correct data as static lists and numbers. They never say what matters *right now*.
- The data to tell stories already exists: close passes, reentries about to happen, new launch batches, where the ISS is, space weather and passes over the visitor. The UI just doesn't use it.

## 2. The idea

Make the site behave like a mission-control screen in a film. **It talks first, and the visitor can take over at any moment.**

- On arrival, a short **briefing** runs: the camera flies to something real and current, a caption explains it in one or two plain sentences, numbers count up, and a target "locks on".
- Then it moves on to the next real event, like a news ticker in 3D.
- When the visitor touches anything, the autopilot steps aside immediately. After about 45 seconds idle, a small "Resume briefing" button appears. It never takes control back on its own.
- Every sentence comes from live data. Estimates are labelled as estimates. Nothing is invented for drama.

The visual style is a generic sci-fi interface (thin frames, corner brackets, scan lines, lock-on reticles, ticking readouts), drawn with the existing navy/cream/coral palette and Sora + DM Mono. It's our own design and doesn't copy any particular film.

## 2a. Benchmark: watched.earth (reviewed 2026-11-14)

A single-purpose site: enter a place, and see every satellite that passed over it in the last 7 days, plus the real images they took. What it does well, and what we take from it as principles (not copied features):

| What it does | Principle for Orbica |
|---|---|
| One question, one search box, presets + "surprise me" | Every v2 page opens with **one obvious first action** and a no-typing option |
| Answers with a sentence before the data ("In the last 7 days, 266 satellites watched …") | **Lead with a headline sentence**, then numbers, then lists |
| Real imagery from public archives (Sentinel/Landsat via Planetary Computer, NASA GIBS, EUMETSAT) | Show **evidence**, not just numbers, wherever a public source exists |
| A frame on every screen: corner brackets, UTC clock, sub-solar point, GMST, "16,896 objects · CelesTrak · fetched 3 h ago" | A site-wide **provenance bar**: what the data is, where it's from, and how old it is |
| 7-day timeline strip with typed markers | A shared **Scrubber/Timeline** component |
| Results live in the URL (`?q=lat,lng&n=name`) | Scene and selection state in the URL, as planned |

**Where Orbica goes further.** It has a much bigger dataset: launches since 1957, rockets, agencies, reentries, close approaches, 3D models and the live tracker. So instead of one question, Orbica answers **"what is happening in space right now, and what does it mean for me?"** across every page, using the Director's live storylines (§3). A location-based view ("Your sky") is one storyline among many, not the whole product. We don't reuse their name, taglines, layout or pass categories.

## 3. Architecture

```
            ┌──────────────────────────────────────────────┐
 Supabase   │  api_briefing()  → today's "storylines"       │  (new RPC)
 (data)     │  existing RPCs: tle, intel, launches, iss ... │
            └───────────────┬──────────────────────────────┘
                            │
            ┌───────────────▼──────────────────────────────┐
 Story      │  Storyline → Scenes (data-driven, no prose     │  lib/director/
 layer      │  hard-coded in components)                     │
            │  - templates turn data into captions           │
            │  - priority + freshness decide the order       │
            └───────────────┬──────────────────────────────┘
                            │
            ┌───────────────▼──────────────────────────────┐
 Director   │  Director: plays scenes, owns the timeline,   │  lib/director/
            │  autopilot ↔ manual, pause, reduced motion,   │
            │  deep links (?scene=…&focus=…)                │
            └──────┬─────────────────────────┬──────────────┘
                   │                         │
 ┌─────────────────▼─────┐     ┌─────────────▼──────────────────┐
 │ CameraDirector (3D)    │     │ HUD kit (2D overlay)           │
 │ flyTo / orbit / lockOn │     │ Caption, Callout, Readout,     │
 │ shared by every globe  │     │ Reticle, Frame, Ticker, Alert, │
 │ and model viewer       │     │ BootSequence, Scrubber, Dossier│
 └────────────────────────┘     └────────────────────────────────┘
```

### 3.1 Storylines (data layer)

A new `api_briefing()` RPC returns a ranked list of what's interesting now. It's computed from tables we already fill:

| Storyline | Source | Example caption |
|---|---|---|
| Close approach | `conjunctions` | "Two satellites will pass 680 m apart at 15 km/s in 3 h." |
| Reentry about to happen | `reentries`, `reentry_predictions` | "HYPSO-1 is 147 km up and falling, about 3 days left (estimate)." |
| New launch batch | `satellites` (created < 72 h) | "9 new Chinese internet satellites reached orbit on Nov 8." |
| Next launch | `launch_events` | "Falcon 9 lifts off in 14 h 22 m from Vandenberg." |
| ISS now | latest TLE (client-side) | "The ISS is over the Indian Ocean, in daylight, 418 km up." |
| Over you | pass predictions (with location) | "A satellite crosses your sky in 6 minutes, look north-west." |
| Space weather | `space_weather` | "Geomagnetic storm G1: more drag on low satellites tonight." |

Captions are **templates filled with numbers**: deterministic, fast, and checkable. An AI-written narration layer could be added later, but it isn't needed and would add cost and risk.

### 3.2 Scenes and the Director

```ts
type Scene = {
  id: string;                 // "conjunction:61642-55487"
  camera: CameraShot;         // { kind: "flyTo" | "orbit" | "lockOn", target, distance, durationMs }
  highlight?: number[];       // NORAD ids to light up (coral) — everything else dims
  caption: Caption;           // { eyebrow, text, numbers: [{label, value, unit, countUp}] }
  callouts?: Callout[];       // leader lines from a 3D point to a HUD label
  holdMs: number;             // how long before the next scene
  cta?: { label: string; href: string };  // "Open dossier →"
};
```

- **The Director** is one small React context plus a reducer, with no new library. It plays scenes in order, pauses on interaction, and writes the current scene to the URL. That makes every moment a shareable link (`/track?scene=conjunction:61642-55487`).
- **Reduced motion:** with `prefers-reduced-motion`, scenes become a static, readable briefing list with no camera flights.
- **Captions are real text in the DOM:** readable by screen readers, indexable, and kept in an `aria-live="polite"` region at a sensible pace.

### 3.3 CameraDirector (3D)

There's one camera controller for every three.js view: tracker, ISS, constellation globe and satellite/rocket model viewers. It provides `flyTo(target)`, `orbit(target)`, `lockOn(norad)` and `release()`, with the eased motion the site already uses. Today each 3D component handles its own camera, so this also removes duplicated code.

### 3.4 HUD kit (design system extension)

These are new components in `components/hud/`, built only with CSS and the existing tokens:

| Component | What it does |
|---|---|
| `Frame` | Panel with corner brackets and a hairline border, replacing plain cards in HUD contexts |
| `Caption` | Eyebrow + one or two sentences, revealed word by word (not character by character, which is slow to read) |
| `Readout` | Label + number that counts up, in mono with tabular digits; units always shown |
| `Callout` | Leader line from a projected 3D point to a label; follows the object |
| `Reticle` | Lock-on ring that snaps onto the target, coral when locked |
| `Ticker` | One-line live feed along the bottom (latest events) |
| `Alert` | Short banner for urgent items (storm, very close pass) |
| `BootSequence` | 1–1.5 s staggered entrance on the first visit per session only; skippable |
| `Scrubber` | Time control (now → +24 h) for "replay / fast-forward" |
| `Dossier` | "Subject file" layout for satellite/rocket/agency pages: header strip, spec grid, timeline |

Motion vocabulary: **boot** (stagger in), **scan** (a line passes once), **lock-on** (reticle snaps), **count-up**, **reveal**. Five movements, used the same way everywhere.

## 4. Page by page

| Page | Today | v2 |
|---|---|---|
| **/track** (flagship) | Empty panel, ~20 controls | Opens on a **live briefing loop**: ISS → closest pass → falling object → newest batch → "over you" (if location is shared). The manual controls move into a **"Manual" drawer**, all still available. Picking a satellite turns into **lock-on + dossier strip**. |
| **/iss** | Live stats + passes | **Live commentary**: which country it's over, day/night, crew, your next pass with a compass direction, and a countdown that turns into "look up now". |
| **/intel** | Lists and meters | **Situation room**: an alert board ranked by urgency. Each item opens a short animated explainer (reentry ladder falls, approach chart plays). |
| **/satellites/[id]** | Spec page + 3D model | **Dossier**: subject header, auto-tour of the 3D model with callouts on its parts, where it is now, next pass, history. |
| **/rockets/[id]** | Specs + launch animation | **Dossier + launch playback** with stage-by-stage captions (MECO, separation) from `launchProfile.ts`. |
| **/upcoming, /launches/[id]** | Countdown cards | **Mission console**: T-minus clock, weather/pad strip, planned event timeline. |
| **Home** | Hero + sections | **Today's briefing**: 3–4 headline storylines over the Earth, then the existing sections. |
| **/timeline, /on-this-day** | Lists | **History playback**: autoplay through the years, with the histogram as the scrubber. |
| **/constellations, /agencies** | Grids | Globe sweeps each constellation's shells; agency pages become dossiers. |

## 5. Rules (lessons from this month)

1. **Data first, honest always.** Every caption is generated from a row we can point to, and estimates say "estimate".
2. **Interruptible.** User input always wins straight away, and autopilot never takes control back unasked.
3. **Server-safe on Cloudflare.** No `next/dynamic(..., { ssr: false })` in edge pages (this caused the homepage 500). Load 3D with a plain `import()` after mount. Add every new route to the E2E status check.
4. **Performance budget.** HUD is CSS only. three.js loads after idle, as today. Target: Largest Contentful Paint (when the main content appears) under 2.5 s on a mid-range phone, and no extra JS on pages without 3D.
5. **Accessible.** Reduced-motion version, captions as real text, a pause button, keyboard access to the Manual drawer, contrast still WCAG AA.
6. **Mobile-first layout.** Captions sit in a bottom sheet on phones and the Manual drawer is full-screen.
7. **Shareable.** Scene state lives in the URL, and every storyline has an Open Graph preview image (the picture link previews show).

## 6. Phases

| Phase | Deliverable | Size |
|---|---|---|
| **0. Foundations** | HUD kit, Director, CameraDirector, `api_briefing()` RPC, `?ui=v2` flag to compare old and new side by side | ~1 week |
| **1. Tracker** | Briefing loop, Manual drawer, lock-on + dossier strip, deep links | ~1 week |
| **2. ISS + Intel** | Live commentary, situation room | ~4 days |
| **3. Dossiers** | Satellite, rocket, launch, agency pages | ~1 week |
| **4. Home + history** | Today's briefing, timeline playback, constellations | ~4 days |
| **5. Polish** | Optional UI sound (off by default), OG images, E2E for every scene type, remove the flag | ~3 days |

Each phase ships behind `?ui=v2` first, so you can compare it with the current page before switching over. Each phase is several small commits.

## 7. Decisions for you

1. **Autopilot on by default on /track and Home?** (recommended: yes on /track and Home, off on detail pages)
2. **Sound?** (recommended: off by default, with a toggle)
3. **How much text?** (recommended: one or two short sentences per scene, with numbers doing the heavy lifting)
4. **Template captions only, or add AI narration later?** (recommended: templates now)
5. **Which page first?** (recommended: /track, the clearest before/after)
