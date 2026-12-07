# Clip type plugins — architecture

**Status: Accepted** (proposed in P64, accepted 2026-11-15; Phase 1 started in P65 and is **done** since P73; Phase 2
started in P74 after decision 5 was accepted, step table in [§7 Phase 2](#phase-2--deterministic-threejs-scene-clip);
steps 2.1 (P74), 2.2 (P75), 2.3 (P76), 2.4 (P77), 2.5 (P78) and 2.6 (P79) are done, so **Phase 2 is complete** since P79;
the table was renumbered in P76, see the note under it. Phase 3 started in P83 after decisions 10–17 were accepted
on 2026-11-19, step table in [§7 Phase 3](#phase-3--third-party-clip-types); steps 3.1 (P83), 3.2 (P84), 3.3 (P85), 3.4 (P86), 3.5 (P87) and 3.6 (P88) are done, so **Phase 3 is complete** since P88).
Written against `main` at `36c37b14` (after P63). Decisions: see [§0](#0-decisions). Progress: see
[§7 Phase 1](#phase-1--registry-with-zero-behaviour-change).

## 0. Decisions

Accepted by the owner on 2026-11-15 (the answers to the §9 open questions):

| # | Question | Decision |
|---|---|---|
| 1 | Scene rendering | The scene clip renders **inside the existing sandboxed HTML clip host** (`render/htmlClip.ts`); no in-process WebGL path. |
| 2 | Where scene data lives | An **asset version** (a JSON blob, versionable, works with storyboard slots and Replace), plus per-use overrides on the placement. |
| 3 | New type ids | As this doc proposes: the type id is stored in **`Placement.clipType`** (built-ins keep their ids; the `MediaKind` union stays for built-ins and a branded `PluginClipType` string is added for others); a new type's own data lives in the optional **`Placement.plugin`** field. Older builds treat the clip as an unknown type (§6). |
| 4 | Custom scene functions | **Declarative only** in Phase 2 (GLB animation, material, visibility, state tables); user JavaScript only with Phase 3 sandboxed plugins. |
| 5 | Storyboard `render: "scene"` / asset type `scene` (accepted 2026-11-15, recorded in P74) | **Yes, as recommended:** a storyboard may mark a shot `render: "scene"` and use a `scene` asset type. Both are **optional values within `dionysus/3.1`** (and `dionysus.storyboard/1`); **no version bump**. Older builds reject such a storyboard on import, as with any new optional value; storyboards without them are unchanged. Implemented in step **2.6** (renumbered in P76; it was 2.5). |
| 6 | Per-object sub-tracks | **Late in Phase 2**, after the scene clip, events and WebMCP tools work. *Updated in P76 (owner-confirmed UX):* the per-object tracks live in the scene clip's **own timeline editor** (step 2.3, P76: tracks with selection and forms; step 2.4, P77: drag and resize, done), not under the clip on the main timeline; they come before the WebMCP tools, which then reuse the editor's pure edit operations. |
| 7 | Third-party plugins | **Deferred to Phase 3**; trust and sources are decided then. *Decided 2026-11-19:* decisions 10–17 below. |
| 8 | Phase 1 size | The **eight small PRs** of §7, one at a time, each merged on green CI. |
| 9 | Placeholder (recorded in P70, 2026-11-15) | A placeholder is a **cross-type clip state**, not an `image` variant or plugin. Any clip type can be a placeholder: a slot with no asset yet that knows its intended type, so asset pickers can filter by it. The player, timeline and export check `placeholder` **first** and use one shared slate renderer before any plugin lookup; plugins never handle placeholders. `blank` stays a small plugin (`image` variant). No schema change. Implemented in **step 1.8** (P73), together with unknown-type handling (§6): `clipTypes/state.ts`, `render/placeholderSlate.ts`, `PLACEHOLDER_UI` in `ui/clipTypeUi.tsx`; `clipTypes/placeholder/` is gone. |

**Phase 3 decisions**, accepted by the owner on 2026-11-19 (recorded in P83; the recommendations of the Phase 3 plan;
they answer decision 7 and §9 question 7):

| # | Question | Decision |
|---|---|---|
| 10 | Plugin renderer | A **worker drawing on an `OffscreenCanvas`**, started by a host-written bootstrap page in the sandboxed, opaque-origin iframe with the clip CSP. The plugin has no DOM; the worker can be terminated, so a hung plugin can't freeze the editor or an export (the P82 lesson). Not the HTML clip page model. |
| 11 | Where packages live | **Embedded in the project** (a blob in the project's store, carried by project export) **plus a device library** in the browser for reuse across projects. The project references them with an optional `Project.plugins` lock (id, version, content hash) within `dionysus/3.1`. |
| 12 | Trust | **Per project, per package hash, per device.** Until the user allows a plugin for a project on this device, its clips show a "not enabled" slate and export black after a warning. A new version is a new hash and is asked again. |
| 13 | Sources and ids | **A file (zip) or an https URL** to a manifest; no signing, no allowlist, no marketplace in v1. Plugin **ids must start with `x-`** (built-in ids never do). The publisher is shown as unverified. |
| 14 | AI text from plugins | **Structured only:** `agent.description` and `agent.examples` (capped, checked against the params), given to agents as third-party text. **No free-form AI rule text.** |
| 15 | v1 scope | **Visual only:** video track, no sound, no source time, **no project media inputs** (no bindings, inputs, program frame). Later versions may add them behind a new `api`. |
| 16 | Storyboard | Storyboard plugin shots (`render: "plugin:<id>"`) **later**, not in Phase 3. |
| 17 | Agent tools | **Only generic host tools** (`list_clip_plugins`, `add_plugin_clip`, `set_plugin_clip_params`, `request_plugin_install`), validated by the host against the manifest. Plugins declare **no tools**; one host AI rule (contributed by the plugin host core, so built-in numbers don't move). |

## 1. Why

Dionysus has six clip types (`MediaKind` in `src/v2/domain/model.ts`: `video`, `image`, `audio`, `html`, `text`,
`effect`) plus two flavours of `image` clip (`placeholder`, `blank`). The behaviour of each type is spread over
`if (clipType === …)` checks in about 50 files: the player, export, timeline, inspector, storyboard Send/Sync, the
WebMCP tools and the AI guide. Adding a type (the next one planned is a deterministic three.js **scene** clip) means
editing all of them, and a new developer cannot find them without reading the whole codebase.

The presets already solved this for effects and transitions: one file per preset under `src/v2/presets/<kind>/`,
auto-discovered, validated, and picked up by every surface (`docs/v2/ADDING_EFFECTS.md`). `MODULE_DESIGN.md` §6 also
planned a `clipTypes` registry that was never built. This proposal does the same for clip types.

### Goals

- One folder per clip type, `src/v2/clipTypes/<type>/`: code, tests and a short README. Adding a type is mostly
  adding a folder.
- Every surface (preview, export, timeline, inspector, storyboard, WebMCP, AI guide, validation) asks the registry
  instead of switching on `clipType`.
- Preview and export call the same render code, which depends only on the timeline time `t` (deterministic, as the
  HTML clip runtime already is).
- Every type is AI-definable: it contributes its WebMCP tools, AI guide rules and storyboard mapping.
- Projects stay `dionysus/3.1`: only optional fields; old projects load unchanged; a type this build does not know
  keeps its data and renders a placeholder.
- Phase 1 changes no behaviour: same pixels, same audio, same generated AI files.

### Non-goals

- No change to the track model (`TrackKind`: video/audio/text/effect), effects, transitions, blend modes or presets.
  They stay in the preset registry.
- No GPU compositor rewrite. The player stays a 2D-canvas compositor; plugins draw into it.
- No server, no plugin marketplace. Third-party loading (Phase 3) is from a URL or a zip file the user picks.
- No schema 4.0, no renamed fields, no migrations.

## 2. Where clip types are decided today

The concrete switch points at `36c37b14`. Line numbers drift; search for the quoted code.

| Surface | File | What is hard-coded |
|---|---|---|
| Model | `src/v2/domain/model.ts` | `MediaKind` union; `trackKindFor()` (type → track kind); `isStill`, `canChromaKey`, `hasSound`; `validateComposition()` uses `trackKindFor` |
| Model flags | `src/v2/domain/model.ts` (`Placement.placeholder`, `Placement.blank`) | P35 placeholder and P36 blank are `clipType: "image"` with `TEXT_SOURCE` and a flag |
| Edit ops | `src/v2/domain/ops.ts` | `insertPlacement` caption handling for `text`; linked audio only on `video`; `groupOf` by track kind |
| Range rules | `src/v2/domain/clipRange.ts`, `slip.ts`, `chain.ts` | which types have source time (`video`/`audio`), `canSetRange`, `matchable` |
| Preview + export render | `src/v2/render/player.ts` `draw()` loop (≈ line 392–560) | `effect` skipped (applied by `render/effects.ts`); `text` → `drawTextClip` (`render/text.ts`); `placeholder` → slate (preview) / black (export); `blank` → solid fill; `html` → `HtmlClipHost` (`render/htmlClip.ts`) with params, inputs, manifests; `video`/`image`/`audio` → pooled media elements; `exportVideo` (WebCodecs) only for `video` |
| Media elements | `src/v2/render/player.ts` `element()` (≈ line 205) | `image` → `Image`, `video`/`audio` → media element |
| Preload | `src/v2/render/frame.ts` `upcomingMedia()` | only `audio`/`video` preload |
| Export audio | `src/v2/render/export/plan.ts` `audioPlan()` | skips `image`, `html`, muted linked audio, reverse, freeze |
| Export frames | `src/v2/render/export/encode.ts` | uses `Player` with `offline = true` + `renderAt(t)` (shared with preview) |
| Export warnings | `src/v2/render/export/plan.ts` `classifyPlaceholders`, `countsTowardExport` | placeholder handling |
| Timeline clip | `src/v2/ui/TimelineClip.tsx` | `needsThumb` (video/image/html), filmstrip only for `video`, waveform for audio/video |
| Timeline rows | `src/v2/ui/Timeline.tsx` (≈ line 463–488) | label per type (`effect` name, `text` content, asset name), icons |
| Thumbnails | `src/v2/ui/useThumbs.ts`, `src/v2/ui/useMedia.ts` | grab frame for video/image, render html page, skip audio; filmstrips/peaks |
| Inspector | `src/v2/ui/V2App.tsx` `inspectorTabs()` (≈ line 1143–1205) | `KIND_ICON`; tabs per `kind`: text → `TextPanel`, effect → `EffectPicker`, audio tab, html → Params + Edit code, blank → colour, image → transform/chroma, video → all |
| Mobile toolbar, menus | `src/v2/ui/V2App.tsx` (≈ line 880–1030, 1134, 1270–1290, 1450) | linked-audio actions and Freeze for `video`, Edit code for `html`, `clipName()` per type |
| Other UI | `MaskSheet.tsx`, `AdjustRange.tsx`, `MediaPicker.tsx`, `CleanupDialog.tsx` (`KIND_ICON`), `Transform.tsx`, `TextPanel.tsx` | per-type availability |
| Import | `src/v2/persistence/media.ts` `mediaKindOf()`, `mimeOf()`, `probeMedia()` | file type → kind; probe per kind; html role |
| Storyboard model | `src/v2/domain/storyboard.ts` `kindForSlot()`; `src/v2/domain/storyJson.ts` `STORY_ASSET_TYPES`, `SHOT_RENDERS` (`ai`/`html`/`still`) | storyboard asset type → kind |
| Storyboard Send | `src/v2/domain/storySend.ts` `shotClip()`, `shotClipSpan()`, `addLinked()`, `addAudio()` | length rules (html/still = planned `durationSec`, video = trim/media length, image = default), `htmlParams` for html |
| Storyboard Sync | `src/v2/domain/storySync.ts` | timeline clip type → storyboard layer type and asset type |
| WebMCP schemas | `src/v2/domain/timelineReview.ts` `TIMELINE_TOOLS`, `clipJson()`; `src/v2/domain/storyAgent.ts` `STORY_TOOLS` | 46 timeline tools + 30 storyboard tools; per-type fields in `clipJson` |
| WebMCP runtime | `src/v2/ui/agent/timelineTools.ts` `runTimelineTool()`, `src/v2/ui/agent/mediaTools.ts` | "is not a text clip", "only applies to effect clips", `html` checks |
| WebMCP registration | `src/v2/ui/agent/webMcp.ts` `ALL_AGENT_TOOLS`, `registerAgentTools()` | fixed list: `STORY_TOOLS` + `TIMELINE_TOOLS` |
| AI guide | `src/v2/domain/storyPrompt.ts` `RULE_LIST` (78 rules, append-only), generated by `npm run gen:ai` into `public/ai/*`, `public/llms.txt`, `docs/v2/WEB_MCP.md` tool blocks | rules mention types by name |
| HTML clip runtime | `src/v2/render/htmlClip.ts` (`HtmlClipHost`, `HTML_RUNTIME_JS`), `src/v2/render/htmlLibs.ts` (vendored three.js + GLTFLoader) | sandboxed iframe, virtual time, seeded `Math.random`, frame request/response |

## 3. The plugin interface (sketch)

A plugin is split by **layer**, because `src/v2/architecture.test.ts` forbids `domain` from importing `render` or `ui`
and forbids DOM globals in `domain`/`engine`. One type is therefore three small objects with the same `id`:

- **core** (pure, no DOM): data, rules, storyboard mapping, WebMCP tools, AI rules, validation. Used by domain,
  engine, export planning and the agent tools.
- **renderer** (render layer, may use the DOM/canvas): load, draw, thumbnail, dispose. Used by the player (preview and
  export) and thumbnails.
- **ui** (React, optional): inspector tabs, timeline label/icon/strip, toolbar actions.

```ts
// src/v2/clipTypes/types.ts (core part: imports only domain/registry types)
type JsonSchema = Record<string, unknown>;                   // a JSON Schema (draft 7) object; no new dependency
import type { Placement, Project, Track, TrackKind, MediaRef } from "../domain";
import type { StoryAssetType } from "../domain/storyJson";
// AgentToolDef (new, extracted from STORY_TOOLS / TIMELINE_TOOLS): { name, title, description, inputSchema, readOnly }

export interface ClipTypeCore<Data = unknown> {
  /** Stored in Placement.clipType. Never rename a shipped id. */
  id: string;
  /** Behaviour version (like presets). Bump when the look of existing data changes. */
  version: number;
  /** Which track kind holds it ("video" for visual clips). */
  trackKind: TrackKind;
  /** Capabilities replace the scattered predicates (isStill, hasSound, canChromaKey, needsThumb …). */
  caps: {
    sourceTime: boolean;      // has media time: trim/slip/speed/reverse (video, audio) — canSetRange
    still: boolean;           // holds one source frame; source in stays 0 (image, text, effect) — isStill
    sound: boolean;           // volume, audio fx, spatial, export audio mix — hasSound
    visual: boolean;          // drawn on the canvas (transform, blend, mask, chroma if `keyable`)
    keyable: boolean;         // chroma key applies — canChromaKey
    thumb: boolean;           // timeline thumbnail — needsThumb
    asset: "media" | "none";  // reads a project asset version (video/image/audio/html) or carries its own data (text/effect/scene)
  };
  /** JSON Schema of the type's own placement data (validated on load, import and agent edits). */
  dataSchema?: JsonSchema;
  /** Where that data lives on Placement (existing field for built-ins: "text", "effect", "htmlParams"; new types use `plugin`). */
  dataField?: keyof Placement | "plugin";
  /** File import: which files become this type (replaces mediaKindOf/mimeOf branches). */
  accepts?: { mime?: string[]; ext?: string[] };
  /** Length rules. */
  duration: {
    /** Length of a new clip from its asset (undefined = DEFAULT_IMAGE_TICKS). */
    natural?(media: MediaRef | undefined, data: Data | undefined): number | undefined;
    /** Max length (source end) or undefined = free (stills, html, text, scene). */
    max?(p: Placement, media: MediaRef | undefined): number | undefined;
    /** Storyboard Send length: "planned" (shot.durationSec) or "media" (take/trim length). */
    send: "planned" | "media";
  };
  /** Storyboard mapping. */
  story?: {
    /** Storyboard asset types that become this clip type (kindForSlot inverse), e.g. ["video"], ["html"], ["image", "frame", …]. */
    assetTypes?: StoryAssetType[];
    /** Shot `render` values that use it (today "html" | "still"; a scene clip would add "scene"). */
    shotRender?: string;
    /** Build placement fields for a shot or layer on Send (e.g. htmlParams from shot.params). */
    toPlacement?(input: { params?: Record<string, unknown>; data?: unknown }): Partial<Placement>;
    /** Sync back: the storyboard layer type for this clip (storySync). */
    layerType?: "video" | "image" | "html" | "text" | string;
  };
  /** Agent surface: extra tools (registered with WebMCP and listed by gen:ai) and AI guide rules (appended, numbered). */
  agent?: {
    tools?: AgentToolDef[];
    run?(name: string, input: Record<string, unknown>, api: AgentApi): Promise<AgentResult>;
    /** Fields this type adds to get_timeline's clipJson. */
    describe?(p: Placement, project: Project): Record<string, unknown>;
    rules?: { key: string; text: string }[];
  };
  /** Extra checks for storyboard import, agent edits and project load. */
  validate?(p: Placement, project: Project): { level: "error" | "warning"; message: string }[];
}

// Built in P67 (step 1.3a) for the stateless types: src/v2/render/clipRenderers.ts
//   interface ClipRenderer { id: string; draw?(host: ClipDrawHost): void; frame?(host: ClipFrameHost): void }
//   ClipDrawHost = { g, width, height, time, offline, track, placement, sourceTicks, mix, tfx, setBox, paint, blit }
// Built in P68 (step 1.3b) for html, video, image, audio and unknown: `frame(host)`, called every frame for a clip
// with an asset version on a visible track, with or without a canvas. ClipFrameHost adds { canvas, version,
// frame: { live, loads, stalled, missing, holding, run }, media: the Player's pools (url, element, gainFor,
// htmlHost, manifest, exportVideo, posters, …) }. The pools stay in the Player for now; the instance API below
// (load → { prepare, draw, dispose }) is still the target for third-party types and is introduced with Phase 2.
// src/v2/clipTypes/render.ts (render layer)
export interface ClipRenderer<Data = unknown> {
  id: string;
  /** Per-placement instance: load resources (media element, iframe, GLB, fonts). */
  load(p: Placement, env: RenderEnv): ClipInstance<Data>;
  /** Small still for the timeline/asset tile (optional; default = none). */
  thumbnail?(asset: AssetVersionRef, env: RenderEnv): Promise<string | undefined>;
}
export interface ClipInstance<Data = unknown> {
  /**
   * Get ready to draw source time `t` (seconds, clip-local, after speed/reverse/freeze mapping done by the host).
   * Preview calls it without waiting (draws the last ready frame); export awaits it for every frame.
   * Must depend only on (data, params, t): no wall clock, no unseeded random.
   */
  prepare(t: number, ctx: FrameContext): Promise<void> | void;
  /**
   * Draw the clip's picture centred at the origin in a `w`×`h` box (the host has already applied transform, opacity,
   * keyframes, transition look, blend, mask, chroma key and overlay-effect scope; see player `paint`/`blit`).
   */
  draw(g: CanvasRenderingContext2D, w: number, h: number, t: number): void;
  /** Source size for placeRect (undefined = frame size). */
  size?(): { width: number; height: number } | undefined;
  /** Media element for audio clocking/mixing (video/audio only); others are silent. */
  audio?(): HTMLMediaElement | undefined;
  /** Loading state for the P29 load badge. */
  load?(): { loading: boolean; progress?: number };
  /** Export problems (timeouts, invalid frames), as HtmlClipHost reports today. */
  issues?(): { t: number; issue: string; detail?: string }[];
  dispose(): void;
}

// src/v2/clipTypes/ui.tsx (ui layer, optional). Built as ui/clipTypeUi.tsx, declarative (Q4). Timeline fields (P69):
// name, icon, emptyName, titlePrefix, kindClass, body, background, thumbBackground, filmstrip, waveform, assetThumb,
// assetPreviews. Inspector/toolbar fields (P70): inspectorIcon, inspectorTitle, inspectorTabs, inspectorActions,
// toolbar, toolbarMain, extraTools, editor, speed, volume, timeTools, inOutFrames, linkedAudio, transformInAudioTab;
// they name host-owned tabs/tools/actions instead of the inspectorTabs()/toolbarActions() functions sketched below.
// P102: `workspace` ({ label, title?, icon?, load }) gives the type its own full editor (§10).
export interface ClipTypeUi {
  id: string;
  icon: string;                            // key into ui/Icon.tsx ICONS (monochrome lucide line icons)
  label(p: Placement, project: Project): string;          // timeline / inspector title (replaces clipName, KIND_ICON)
  inspectorTabs?(props: InspectorProps): InspectorTab[];  // extra tabs; common tabs (Basic, Transform, Chroma, Audio) come from caps
  toolbarActions?(props: InspectorProps): ToolbarAction[]; // mobile toolbar / context menu
  strip?: "filmstrip" | "waveform" | "thumb" | "none";    // timeline clip decoration
}
```

Notes on the sketch:

- **Shared host vs plugin.** The player keeps everything that is the same for all visual clips: track order,
  `activeAt`, transitions, `placeRect`, transform/keyframes, fades, blend, mask (`render/clipMask.ts`), chroma key,
  effect scopes, scene capture layers, the P27 buffer gate and the export frame checks. A plugin only answers
  "what is the picture of this clip at `t`". This is what keeps Phase 1 behaviour-identical.
- **Async frames.** `HtmlClipHost` answers a frame request later (`request(t)` → `onFrame`), and export waits with
  `settle()`. Video in export uses WebCodecs (`exportVideo`) or a frame callback. `prepare`/`draw` covers all three.
- **Determinism.** Export calls `prepare(t)` for each output frame in order but must also work for any order
  (seek, scrub, renders from `timelineTools` `contact_sheet`). The HTML runtime already guarantees this (virtual
  `performance.now`/`Date`/`requestAnimationFrame`, seeded `Math.random`).
- **Data.** Built-ins keep their existing fields (`text`, `effect`, `htmlParams`, `htmlInputs`, `placeholder`,
  `blank`) so nothing is migrated. New types store their data in one new optional field
  `Placement.plugin?: { data?: unknown; v?: number }` and/or in an asset version (a JSON blob, like the audio clip
  `specKey`), so it can have versions and a storyboard slot.

## 4. The registry

```ts
// src/v2/clipTypes/registry.ts
export const clipTypes = {
  core(id: string): ClipTypeCore | undefined,
  list(): ClipTypeCore[],
  register(core: ClipTypeCore): void,              // validates id, version, schema; rejects duplicates
};
// render/clipRenderers.ts and ui/clipTypeUi.ts hold the other two tables, keyed by the same id.
```

Built-ins are discovered like presets: `import.meta.glob("./*/core.ts", { eager: true })` in `clipTypes/index.ts`,
`./*/render.ts` in the render table, `./*/ui.tsx` in the UI table. Invalid modules are reported (like
`PRESET_PROBLEMS`) and fail tests and the build.

How each surface uses it:

| Surface | Today | With the registry |
|---|---|---|
| `trackKindFor`, `isStill`, `hasSound`, `canChromaKey`, `needsThumb`, `canSetRange` | type switches | read `core.trackKind` / `core.caps` (unknown id → placeholder caps) |
| Player `draw()` | `if text … if placeholder … if blank … if html … else media` | `renderer(id).load(p)` once per placement (pooled like media elements today), then `prepare` + `draw` inside the existing `paint` path |
| Export | `Player` offline + `audioPlan` switch | same `Player`; `audioPlan` uses `caps.sound`; frame issues from `instance.issues()` |
| Timeline | label/icon/strip switches | `ui(id).label`, `icon`, `strip` |
| Inspector | `inspectorTabs()` per `kind` | common tabs from `caps` + `ui(id).inspectorTabs()` |
| Import | `mediaKindOf` | first core whose `accepts` matches |
| Storyboard | `kindForSlot`, `shotClip` length rules, Sync layer type | `core.story` and `core.duration.send` |
| WebMCP | fixed `STORY_TOOLS` + `TIMELINE_TOOLS` | the same plus every `core.agent.tools`; `clipJson` adds `core.agent.describe`; `npm run gen:ai` lists them |
| AI guide | `RULE_LIST` | stays append-only and numbered; plugin rules are appended in registry order with stable keys (built-in rules keep their numbers 1–78) |

The architecture test gets a `clipTypes` layer: `core.ts` may import `domain`/`registry` (no DOM), `render.ts` may also
import `render`, `ui.tsx` may also import `ui`. Since P65 the layer exists with core files only: no DOM, and `domain`
only through `import type`, so `domain` can read the registry in step 1.2 without a runtime import cycle. `ui` keeps importing other layers through their `index.ts` barrels.

## 5. Built-ins as plugins

```
src/v2/clipTypes/
  index.ts            # discovery + registry (core)
  types.ts            # interfaces above
  README.md           # "adding a clip type" (like docs/v2/ADDING_EFFECTS.md)
  video/   core.ts render.ts ui.tsx video.test.ts README.md
  image/   …          # photo; also the frame/character/location/… storyboard stills
  audio/   …
  text/    …          # drawTextClip, captions, layer styles, word timings stay where they are and are called from here
  html/    …          # HtmlClipHost, params, inputs, libs, manifest lint
  effect/  …          # effect clips (no draw: they feed render/effects.ts; caps.visual = false)
  state.ts            # P73: the placeholder clip STATE (any type; decision 9): isPlaceholder, placeholderCore, placeholderAccepts
  blank/   …          # P36 solid colour; stays clipType "image" + `blank` flag
  unknown/ …          # fallback for ids this build doesn't know
```

`blank` is a **variant** of `image`, not a new `clipType` value, so saved projects do not change. The registry resolves
the effective plugin with `variantOf(p)`: `p.blank → "blank"` (on an image clip), else `p.clipType`.

**Placeholder (decision 9, done in step 1.8 / P73):** a placeholder is a clip **state** that any type can be in, not a
variant or plugin. `clipTypeOf(p)` returns the host's placeholder state core first (`clipTypes/state.ts`: no media, no
sound, a still; drawn and keyable when the intended type is; the intended type's `trackKind`). `clipRendererFor(p)`
returns the shared slate renderer (`render/placeholderSlate.ts`: the P35 slate in preview, black in export; nothing for
audio and effect placeholders) and `clipUi(p)` the host's `PLACEHOLDER_UI` (the hatched card, the Fill section) before
any plugin lookup; export classification and the P48 warning were already flag-based. The placeholder keeps its
intended `clipType`, so Fill filters assets by it (`placeholderAccepts`): the image placeholder Send to timeline makes
takes any picture (video, image, html) as since P35; a `video`, `audio` or `html` placeholder only its own kind; Fill is
not offered for types without assets (text, effect, unknown). Saved projects keep the same fields (`placeholder`,
`clipType`, `TEXT_SOURCE`); no schema change, and Send still writes image placeholders.

## 6. Unknown types

A project can contain a clip type this build does not know (a newer build, a third-party plugin that is not loaded).

- **Load:** `persistence/schema.ts` keeps the placement as is. Unknown fields (including `plugin`) are never dropped
  on save.
- **Track check:** `validateComposition` accepts an unknown type on any track kind instead of using the
  `trackKindFor` fallback (which today maps any unknown string to `video`).
- **Render:** the `unknown` renderer draws the placeholder slate with "Unknown clip type “<id>”" in preview and a dark
  frame in export, and export warns first (like P48 placeholders).
- **Edit:** move, trim, delete, copy and undo work; type-specific panels are hidden; the inspector says which plugin is
  missing.
- **Agent:** `get_timeline` reports `type: "<id>", unknown: true`; type-specific tools refuse with a clear message.
- **Audio:** the unknown core has `caps.sound: false`, so export does not mix it (before P73 an unknown clip with media
  was mixed).

Done in P73: `isKnownClipType` (`clipTypes/index.ts`); `validateComposition` skips the track check for unknown ids;
`clipTypes/unknown/render.ts` draws the shared slate ("Unknown clip type “<id>”", "NEEDS A NEWER VERSION") in preview,
black in export, nothing on an audio track; `exportUnknownTypeWarning` in the export dialog; `UNKNOWN_CLIP_UI` (an
amber card naming the type, one read-only inspector tab `unknown`, no speed / volume / type tools; move, trim, split,
delete, link and undo still work); `clipJson` adds `unknown: true`. Load and save already kept every field (the stores
write the placement object as is); `ui/clipTypeState.test.tsx` round-trips it through IndexedDB.
- **Schema:** stays `dionysus/3.1`. New optional fields only (`Placement.plugin`, and storyboard fields from §7 Phase 2).
  Older builds ignore them; that is the same rule as every P-feature so far.

## 7. Phased plan

### Phase 1 — registry with zero behaviour change

Each step is one PR with its own `tasks.json` entry, CI `build` green, and no change in output.

| Step | PR content | Proof of "no change" |
|---|---|---|
| 1.1 ✅ P65 | `src/v2/clipTypes/` skeleton: `types.ts`, `registry`, discovery, architecture-test layer rules, `README.md`; **core** modules for video, image, audio, text, html, effect, placeholder, blank, unknown with `trackKind` and `caps` only. Nothing calls them yet. | Parity test: for every built-in id, `caps`/`trackKind` equal today's `trackKindFor`, `isStill`, `hasSound`, `canChromaKey`, `needsThumb`, `canSetRange`. Done in P65: `clipTypes/parity.test.ts`; caps gained `still` and `thumb` so every predicate has a cap. |
| 1.2 ✅ P66 | Domain predicates delegate to the registry (`model.ts`, `clipRange.ts`, `ops.ts`, `slip.ts`, `chain.ts`); `audioPlan` uses `caps.sound`. | Full test suite; `audioPlan` tests; parity test stays. Done in P66: `trackKindFor`, `isStill`, `canChromaKey`, `hasSound`, `sourceSpan`/`canSetRange`, `slipKind`, `setVolumeKeys`, `pasteItemGroup` and `audioPlan` read the registry; `parity.test.ts` also compares them with the frozen pre-P66 code over 54 clip shapes. Left for later steps (behaviour of one type, not a capability): linked audio and Freeze (video), `matchable`/`sourceInMax` (video), caption insert (text), `replaceAsset` checks (1.7). Unknown ids keep today's audio path until 1.8. |
| 1.3a ✅ P67 | Renderer table `render/clipRenderers.ts` (glob of `clipTypes/*/render.ts`, `ClipDrawHost`, `clipRendererFor`); **text, placeholder and blank** draw through `clipTypes/<id>/render.ts`. The player keeps the host logic (layers, effects and scopes, transitions, scene capture, blend, boxes) and passes it in as `paint` / `blit`. | `render/renderParity.test.ts`: every 2D-canvas call for a fixture project (`src/v2/__fixtures__/renderParity.ts`), preview and export, 21 times each, hashed against a golden recorded on the pre-P67 code. In the PR: Chrome pixel comparison of the same fixture with real image, video and html files (42 frames), plus the real exporter's 450 encoder-input frames, main vs branch: all identical. |
| 1.3b ✅ P68 | The stateful renderers: **html** (`HtmlClipHost`, manifests, params, inputs), **video** (export WebCodecs frames, else the element path) and **image**, plus **audio** element sync, in `clipTypes/<id>/render.ts` as `frame(host)`; the shared element path (URL, pool, volume/fx/spatial, scrub/play/drift, export seeks, posters) is `render/mediaClip.ts`. An unregistered `clipType` gets `clipTypes/unknown/render.ts`, which keeps today's element path until 1.8. The pools stay in the Player behind `ClipMediaHost`; the `load → instance { prepare, draw, dispose }` part of §3 is left for Phase 2, where third-party types need it. | The fixture gained an audio clip, a reversed video overlay and a three.js clip with an embedded `.glb`; jsdom media elements are stubbed as loaded so the golden (re-recorded on the pre-P68 code) covers the image/video draw and element sync calls: identical after the move. In the PR: Chrome pixel comparison (46 frames incl. the GLB clip) and the real exporter's 488 encoder-input frames, pre-P68 vs branch: all identical. |
| 1.4 ✅ P69 | Timeline and thumbnails: `TimelineClip.tsx`, `Timeline.tsx`, `useThumbs.ts`, `useMedia.ts` use the UI table `ui/clipTypeUi.tsx` (glob of `clipTypes/*/ui.tsx`, `clipUi(p)` by variant, `assetUi(kind)`, `DEFAULT_CLIP_UI` for anything a type leaves out and for unknown ids). The `ClipTypeUi` fields are declarative (Q4): `name`, `icon`, `emptyName`, `titlePrefix`, `kindClass`, `body`, `background`, `thumbBackground`, `filmstrip`, `waveform`, `assetThumb`, `assetPreviews`; `needsThumb` reads `caps.thumb`. Architecture: `clipTypes/<id>/ui.tsx` is ui-layer code; `ui` may import the `clipTypes` barrel. The trim limit for image assets in `Timeline.tsx` is edit behaviour, not display, and stays for a later step. | `ui/timelineParity.test.tsx`: the timeline markup of a fixture with every type (thumbnails, filmstrips, waveforms, load bars) on desktop and phone (collapsed and each group expanded), hashed against a golden recorded before the move; `ui/clipTypeUi.test.tsx` compares every helper with frozen pre-P69 copies over 42 clip shapes and every asset kind. In the PR: 20 Chrome screenshots of the real app at 390 and 1440 wide (plus tall, scrolled and expanded/selected states), main vs branch: byte-identical. |
| 1.5 ✅ P70 | Inspector, toolbar and menus: `V2App.tsx` `inspectorTabs()`, `KIND_ICON`, `clipName`, mobile toolbar, context menu and sheets read `clipUi(p)`. Plugins list host-owned ids (tabs `basic`/`speed`/`audio`/`chroma`/`transition`/`text`/`effect`/`params`/`colour`, header actions, toolbar tools, with `ToolRef` arrays for "first that applies") plus flags (`editor`, `speed`, `volume`, `timeTools`, `inOutFrames`, `linkedAudio`, `transformInAudioTab`); the panels stay in `V2App.tsx`. Parity: `ui/inspectorParity.test.tsx` DOM golden for every clip type selected (desktop inspector tabs and context menu, phone toolbar and sheets), frozen-switch test in `ui/clipTypeUi.test.tsx`, 390/1440 screenshots. | `V2App.test.tsx`, inspector tests; screenshots. |
| 1.6 ✅ P71 | Storyboard: `kindForSlot`, `shotClip`/`shotClipSpan` length rules, `storySync` layer types, `persistence/media.ts` `mediaKindOf` → `core.story`, `core.duration`, `core.accepts`. Shipped as `core.story` (`assetTypes`, `slotFallback`, `slotType`, `layerType`, `layer`, `sendLength` "planned" / "still" / "media" (this is the sketch's `duration.send`), `takes`, `params`; `DEFAULT_CLIP_STORY` for types without it) and `core.accepts` (`mimePrefix`, `mime`, `ext`, `mimeByExt`), read through `clipTypes/story.ts` (`storyOf`, `kindForSlotType`, `kindForFile`, `mimeForFile`). Also moved: `mediaLayer` (which kinds can be layers), Update's placeholder fill and html params, Sync's video-take checks, `mimeOf`. Not moved: the storyboard JSON validator's asset-type rules, `cueVideo` and the audio-cue checks. Parity: `domain/storyMappingParity.test.ts` (frozen switches + Send/Update/Sync golden recorded before the move). | Storyboard tests (`storySend*`, `storySync`, `storyRelayout`, `storySendOrder`, …). |
| 1.7 ✅ P72 | WebMCP: `ALL_AGENT_TOOLS` and `clipJson` include plugin contributions; per-type checks in `timelineTools.ts` move to the plugins' `agent.run`. Built-ins add no new tools in this phase. Shipped as `core.agent` (`clipTypes/agent.ts`): `tools` + `run(name, input, api)` (appended to `TIMELINE_TOOLS`; `api.project()`, `api.edit(label, apply)` = one undo step), `rules` (appended after the built-in `RULE_LIST`), `describe` (extra `clipJson` fields), and the declarative per-type checks `clipTools` / `props` (Q4) instead of moving the built-in tool code into `run`; the sound-position check reads `caps.sound`. Built-ins contribute no tools, rules or fields. Parity: `ui/agent/agentParity.test.ts` (hash golden recorded before the move) and `gen:ai` byte-identical. | `npm run gen:ai` produces **no diff** in `public/ai/*`, `public/llms.txt`, `docs/v2/WEB_MCP.md`; agent tests. |
| 1.8 ✅ P73 | Unknown-type handling (§6) + `docs/v2/ADDING_CLIP_TYPES.md`. **Placeholder as a cross-type state** (decision 9): player, timeline and export check `placeholder` first and use one shared slate renderer (the unknown-type slate shares it) before plugin lookup; remove the `placeholder` variant from `variantOf` and retire `clipTypes/placeholder/` (its slate, timeline card, Fill tool and export classification move to shared host code); any `clipType` may carry `placeholder`, and Fill / Replace pickers filter assets by that type. `blank` stays an `image` variant plugin. No schema change. | New tests: load/save round trip keeps unknown data; render draws the slate; export warns; a placeholder of every type (video, image, audio, html, text, unknown) draws the shared slate in preview and black in export, shows the timeline card and filters the picker; existing image placeholders unchanged (render, timeline and inspector goldens). Done in P73: `ui/placeholderParity.test.tsx` (hash golden recorded on the pre-P73 code: predicates and caps, UI entry and card markup, canvas calls in preview and export, export length / classification / warning / audio plan, `get_timeline` JSON, `review_lint`, Fill with every asset kind, for 8 placeholder and blank shapes) unchanged; `render/renderParity.test.ts` unchanged; the timeline, inspector and agent goldens changed only for the fixture's unknown-type clip (intended, §6); `ui/clipTypeState.test.tsx` covers every type and the unknown round trip. **Phase 1 is complete.** |

Test strategy for the whole phase: the full suite must pass at every step; the parity test and the "gen:ai has no
diff" check are added in 1.1 and kept; snapshot/pixel tests for the player; screenshots of the timeline and
inspector at 390×844 and 1440×900 before and after 1.3–1.5.

Risks:
- **Hot path.** `draw()` runs every frame; the registry lookup is a `Map.get`, and instances are pooled per placement
  like media elements today. Measure on a phone (P27/P30 stability tests).
- **Stateful HTML host.** The player keeps manifests, param overrides, input signatures and capture layers per html
  clip. Moving them into an instance must keep the same lifetimes (dispose when the clip leaves the project, keep while
  it is live).
- **`MediaKind` union.** Widening it to `string` loses exhaustive checks. Keep the union for built-ins and add a
  branded `PluginClipType` for others.
- **`V2App.tsx` size.** Step 1.5 touches a large file; split it into two PRs if it gets over ~400 changed lines.
- **Generated docs drift.** The no-diff check catches it.

### Phase 2 — deterministic three.js scene clip

A new built-in type `scene`: a 3D world described by JSON, rendered from `t` only, so preview, export and any seek give
the same frame. It is the first type built on the registry.

**Data** (an asset version holding `dionysus.scene/1` JSON, so it has versions and a storyboard slot; per-use overrides
in `Placement.plugin.data`):

```json
{
  "format": "dionysus.scene/1",
  "world": { "background": "#101018", "camera": { "fov": 40, "position": [0, 1.6, 6], "lookAt": [0, 1, 0] },
             "lights": [{ "type": "hemisphere", "intensity": 1.2 }, { "type": "directional", "position": [3, 5, 2] }] },
  "objects": [
    { "id": "robot", "model": "robot.glb", "size": 1.6, "position": [0, 0, 0], "animation": "Idle",
      "functions": { "setState": { "params": { "state": { "type": "select", "options": ["idle", "wave", "walk"], "default": "idle" } },
                                   "states": { "param": "state", "table": { "idle": { "animation": "Idle" }, "wave": { "animation": "Wave" },
                                                                            "walk": { "animation": { "clip": "Walk", "speed": 1.2 } } } } } } },
    { "id": "sign", "box": [2, 1, 0.1], "color": "#ffcc00", "position": [2, 1, -1] }
  ],
  "events": [
    { "at": 0.0, "obj": "robot", "call": "setState", "args": { "state": "idle" } },
    { "at": 1.0, "obj": "robot", "call": "moveTo", "args": { "position": [1, 0, 0] }, "dur": 1.5, "ease": "inOutCubic" },
    { "at": 1.0, "obj": "robot", "call": "setState", "args": { "state": "walk" } },
    { "at": 2.5, "obj": "robot", "call": "lookAt", "args": { "target": "sign" }, "dur": 0.5 },
    { "at": 3.0, "obj": "sign", "call": "opacity", "args": { "value": 0 }, "dur": 0.8, "ease": "out" }
  ]
}
```

- **Base functions** on every object: `position`/`moveTo`, `rotation`, `scale`, `visible`, `opacity`, `lookAt`.
  With `dur` they tween with a named easing (`linear`, `in`, `out`, `inOut`, `inOutCubic`, …; built next to `ease`/`easeIO` in `src/v2/presets/_lib/math.ts`); without `dur`, they set the value.
- **Custom functions** are declared per object with typed params (the same `ParamSpec` types as presets and HTML clip
  params: number/color/string/select/boolean). Phase 2 supports declarative effects only: play a GLB animation
  clip, swap a material/colour, show/hide a child node. No user JavaScript (that is Phase 3).
- **Pure state from `t`.** `stateAt(scene, t)` sorts events by `at` (stable, array order breaks ties), and for each
  object property folds the events with `at <= t`. A tween starts from the value the property has at its own `at`
  (computed the same way) and ends at its target at `at + dur`. No state is carried from the previous frame, so any
  `t` in any order gives the same frame.
- **GLB animation** (done in P75). Each object with a model has one `AnimationMixer`. The active clip and its local time are derived
  from the latest `play` / `stop` / function-row event (`localT = (t - event.at) × speed + from`, looped, ping-ponged or
  clamped per clip) and applied with `mixer.setTime`, never with `mixer.update(delta)`: every action is reset, its time
  scale is set to its local time and the mixer is set to 1 s, so each clip lands on its own time. Cross-fades (`fade`,
  else the event's `dur`) are computed from `t` too: the clip before keeps playing with weight 1 − k. Model files live
  in the document's `files` map (data: URLs) and reach the page through its clip manifest, as attached files of code
  clips do (P55).
- **Conflict rule.** For the same object and property, the event that started last (largest `at`, then array order)
  wins from its start; an earlier tween still running is cut at that moment. Different properties never conflict.
  `moveTo` and `position` are the same property; `lookAt` and `rotation` are the same property.
- **Validation.** Unknown object ids, functions, params, overlapping tweens of one property (warning), negative times,
  missing models: errors and warnings with JSON paths, like the storyboard importer.
- **Rendering** (decision 1: the sandboxed HTML clip host). The options were: run the scene in the existing sandboxed HTML clip host
  with a built-in runtime page (three.js and GLTFLoader are already vendored in `render/htmlLibs.ts`, GLB files already
  resolve from the manifest after P55, determinism and export already work). The other option is an in-process
  WebGL canvas in the player.
- **Agent tools (P78)**, contributed through `core.agent` (the first clip type that adds tools and a rule):
  `create_scene_clip`, `get_scene`, `list_scene_objects` (objects with their base, model and custom calls and the
  arguments each takes, events by index), `add_scene_object` (shape, `.glb` file or an embedded model),
  `set_scene_object`, `remove_scene_object`, `add_scene_event`, `update_scene_event`, `retime_scene_event`,
  `remove_scene_event` and `set_scene_world` (name, length, background, camera start, lights). Pure operations in
  `domain/sceneAgent.ts`; an edit that would add a validation error is refused and changes nothing; errors list the
  valid objects, calls and arguments. Each edit is one undo step, saved as a scene version under the version-save
  rules (WebMCP `mode`: `new` or `replace`; since P79 an agent editing session updates one version in mode `new`,
  `apply_scene_edits` runs a list of edits as one step, and GLB models can come from a URL). Plus AI guide RULE 79 (`scene-clips`) on the model, the event timeline,
  base and custom functions, GLB play / stop and best practices.
- **Storyboard (P79).** A storyboard asset type `scene` and shot `render: "scene"` (optional values within schema 3.1,
  no version bump; decision 5, accepted). The shot's versions live on its `clip` asset, as for `html` / `still`
  shots; Send uses the planned `durationSec` and, while the scene has no version, a placeholder whose intended type
  is `scene` (`core.story.shotRender`). A scene asset may carry its scene inline (`"scene": { … }`), stored as a
  version by `import_storyboard` and the Import screen. Older builds reject the new values.
- **Editing (P76, P77, P80).** A scene clip has its own timeline editor: one track per object plus a scene/camera track,
  events as blocks labelled with their call; selecting one edits it in a side panel. Since P77 blocks are dragged to
  retime them and resized from their edges (see the split note below the table). Since P80 (owner feedback) the
  editor works on its own copy with its own undo / redo and an explicit **Save** (Replace current or Save as new
  version, one project undo step) / **Cancel** (asks before discarding); unsaved work is kept as a device draft and
  offered back; an outside change while editing shows a banner; on the phone the selection's actions are a bottom
  toolbar whose buttons open the form sections in sheets, like the main timeline.

Phase 2 is split into small PRs like Phase 1: one step per PR, its own `tasks.json` entry, CI `build` green, merged
before the next starts. Existing clip types must not change in any step (their parity goldens stay byte-identical).

| Step | PR content | Proof |
|---|---|---|
| 2.1 ✅ P74 | The **`scene` clip type** (`clipTypes/scene/` core, render, ui, following `ADDING_CLIP_TYPES.md`; `"scene"` added to `MediaKind`). **Document schema + validation** `domain/scene.ts` (`dionysus.scene/1`: world background / camera / lights; objects with primitive shapes and the base properties position, rotation, scale, visible, opacity, colour; declarative custom functions with typed params, `set` and `states`; events `{ at, obj, call, args, dur, ease }`; errors and warnings with JSON paths). **Pure evaluator** `stateAt(doc, t)` (stable sort, tween from the value at the event's start, last-started wins, lookAt, camera). **Rendering** in the sandboxed HTML clip host: the built-in page `render/scenePage.ts` (pinned three.js) gets `stateAt` for each frame as `ctx.inputs.scene` (`ClipMediaHost.sceneHost` / `sceneDoc`; export waits for the document). Code → **3D scene** adds a sample scene (`addSceneClip`, one undo step); read-only **Scene** inspector tab (objects, events, problems). Reference: [`SCENE_FORMAT.md`](SCENE_FORMAT.md). No WebMCP tools, AI rules or storyboard mapping yet (gen:ai unchanged). | `domain/scene.test.ts` (validation paths, set/tween/ease, conflict and tie rules, custom functions, lookAt, camera, invalid input skipped, seek in any order gives identical states, a `stateAt` golden of 151 frames); `ui/sceneClip.test.tsx` (caps, track check, save/load, renderer requests, loading and broken documents, page CSP and escaping, UI entry, scene placeholder, Scene tab, one undo step). Existing goldens (render, timeline, inspector, agent, placeholder, story mapping) unchanged. In the PR: Chrome check of the real Player: 50 frames rendered in export mode forward, in export mode shuffled, and in preview mode backwards are pixel-identical, and a real 720p MP4 export has no frame warnings. |
| 2.2 ✅ P75 | **GLB models and animation:** model files embedded in the scene asset (a `files` map like HTML clip packages; `model` names one, a number `size` fits it), the vendored GLTFLoader, one `AnimationMixer` per model driven by `mixer.setTime` from the latest `play` / `stop` / state event (repeat, once or pingpong, speed, start offset, cross-fades from `t`); object `animation` from 0 s; custom function rows gain `animation` (clip by param value) and `nodes` (child-node show/hide; also the `nodes` call and object `nodes`); missing or broken models warn and draw the shape. `domain/glb.ts` reads clip names, lengths and node names for validation and the Scene tab, which gains **Add GLB model** (a new scene version, one undo step). Also the P74 gaps: Scene on the phone clip toolbar (a sheet), scenes in the picker's Code tab, no `volume` on scene clips. | `domain/sceneModel.test.ts` (glbInfo, validation paths, clip time / speed / loop / fade rules, rows, nodes, seek order, addSceneModel, page manifest, a rounded `stateAt` golden of 241 frames) and `ui/sceneModelUi.test.tsx`. Existing goldens unchanged (the P74 scene golden too). In the PR: Chrome check with an animated test robot and the Khronos Fox sample (skinned, textured): 50 frames in export mode forward and shuffled and in preview mode backwards are pixel-identical and identical again in a second browser launch; a real 720p MP4 export has no frame warnings; shape-only scenes render pixel-identical to `main` (closes the P55/P57 unverified area for scene clips). |
| 2.3 ✅ P76 | **Scene editor, part 1** (the owner-confirmed UX, split as below): a scene clip has its **own timeline editor**, opened from the clip (Edit scene in the Scene tab or the clip menu on desktop, where it takes the timeline panel's place; the Scene tool on the phone, a full-screen sheet with a mirrored preview). One track per object plus the scene/camera track on top; events are blocks labelled with their call, stacked in rows where they overlap; **read-only on the tracks** (select, no drag). Selecting a block edits its call, time, duration, ease and arguments (base, model and custom-function args) in a side panel; a track header edits the object's base properties (id with references, name, shape, size, colour, position, rotation, scale, visible, opacity, model animation and parts) or the scene (name, planned length, background, camera start, lights). Add / duplicate / delete events, add (shapes, GLB) / delete objects, add / delete lights. Pure edit operations in `domain/sceneEdit.ts`. Each committed field or button is **one undo step**, stored as a scene version under the version-save rules (New version: one new version per editing session, later edits of the session update it; Replace current: overwrite the shown version). The preview shows an edit at once: the stored scene is handed to the player, which keeps the clip's page when only events or properties changed (`scenePageKey`) and draws the frame again. | `domain/sceneEdit.test.ts` (each operation pure on frozen input and valid; rename / delete cascades; default args from `stateAt`; lights keep the defaults; tracks and row stacking; page key); `ui/sceneEditor.test.tsx` (tracks and blocks, forms, one version per session with one undo step per edit, Replace current, add / delete / rename, phone sheet, Escape, Edit scene button, the renderer redraws a kept page). Existing goldens unchanged. In the PR: Chrome check after event and property edits on a kept page: 50 shuffled preview frames identical to a fresh export-mode player and to a fresh preview player; 390 and 1440 screenshots, 44 px targets. |
| 2.4 ✅ P77 | **Scene editor, part 2:** drag a block to retime it (`at`), drag the selected block's start or end handle to change its start (the end stays) or `dur` (mouse, pen and touch; on touch a block is selected first so a swipe still scrolls; handles are 44 px). Edges snap to the playhead, other events' starts and ends, the clip's in / out and whole frames (magnet toggle, Alt flips it for a drag); times are clamped to the clip's range on the scene clock (widened to where the event already is). Dropping a block on another object's track gives the event to that object when it offers the same call and the args still validate (refused with a reason otherwise). The drag works on the scene it started from: each move applies one pure op (`domain/sceneRetime.ts`), the tracks draw it and the preview shows it live (`Player.previewSceneDoc`, the page is kept); the release is **one** `edit()` = one undo step under the version-save rules; Esc / pointer cancel restores. The ruler scrubs the playhead (the main player follows). Arrow keys nudge the focused block or handle by a frame (Shift: ten). Cheap P76 limits fixed: Esc in a field with typed changes reverts it, in a clean field it closes the editor; the desktop editor is at least 440 px tall. Multi-select is not in this step. This replaces the former step 2.6 (per-object sub-tracks under the clip on the main timeline, decision 6). | `domain/sceneRetime.test.ts` (move / start / end maths, frame rounding, snapping and the closer edge, clamping, no-op returns the same scene, moments, validity, moving to another object and refusals); `ui/sceneEditorRetime.test.tsx` (live preview without storing, one version and one undo step per drag, handles, keyboard nudge, snapping guide, clamping, Esc cancel, touch needs selection, drop on another track and refusal, ruler scrub, Esc in fields). Existing goldens unchanged. In the PR: Chrome drag on the real player (the live frame equals the stored one after release, the page and iframe are kept), 390 and 1440 screenshots with touch drags, 44 px targets. |
| 2.5 ✅ P78 | **Agent tools and rule** through `core.agent`: `create_scene_clip`, `get_scene`, `list_scene_objects`, `add_scene_object`, `set_scene_object` (base properties, model, animation, functions), `remove_scene_object`, `add_scene_event`, `update_scene_event`, `retime_scene_event`, `remove_scene_event`, `set_scene_world` (world, camera, lights). Pure operations in `domain/sceneAgent.ts` (built on `domain/sceneEdit.ts` / `sceneRetime.ts`, checked with the scene validator: an edit that adds an error is refused and changes nothing; errors list the valid objects, calls and arguments). The runner `clipTypes/scene/agent.ts` is loaded lazily by the core (`import()`; a new `clipTypes/agent` layer may use the domain at runtime) and reads / stores scene blobs through `ClipAgentApi.blobs`; each edit is **one undo step** saved as a scene version under the version-save rules (`mode` new / replace, remembered like the other tools). AI guide **RULE 79** `scene-clips`. `get_timeline` scene fields were left out (they would need the scene blob; `get_scene` covers it). | `domain/sceneAgent.test.ts` (every operation on frozen input, error texts, refusals, read models); `ui/agent/sceneAgentTools.test.ts` (WebMCP registration of the contributed tools, an agent session using every tool with one undo step each, mode new / replace, errors change nothing, no media store); `clipTypeAgent.test.ts` (only scene contributes). `gen:ai` diff = the 11 tools in `WEB_MCP.md` / `llms.txt` and rule 79 (additions only); `agentParity` golden: only the tool-list, rule and timeline-tool-guide hashes change, and the dumps show the pre-P78 content as an exact prefix. |
| 2.6 ✅ P79 | **Storyboard** (decision 5): asset type `scene` and shot `render: "scene"` (optional values in 3.1). The validator accepts them (a render scene shot's `clip` must be a `scene` asset; a generated scene asset needs a scene brief in `prompt`; `lastFrame` is refused; an optional inline `scene` is checked with the scene validator, errors at `assets[i].scene.<path>`). The scene core's `story` gains `shotRender: "scene"`: Send / Update / Re-lay place a scene clip for the planned `durationSec`, or a placeholder whose intended type is `scene` until the scene has a version (html / still placeholders stay `image`); Sync turns a scene clip added on the main track into a render scene shot with its own clip slot (no prompt needed). `attach_asset_version(s)` take a scene as JSON text, a `scene` object or a `.json` URL; `import_storyboard` and the Import screen store inline scenes as versions in the import's undo step (skipped when equal to the current version). Storyboard UI: the **3D scene** render option and the Box icon on the board, the shot detail (upload a scene `.json`) and production. **P78 gaps:** in mode `new` the agent's edits of one scene clip form a session that updates **one** version (new on the first edit; later edits update it until another scene clip is edited, `newVersion: true`, the clip shows another version or 10 minutes pass), and the batch tool `apply_scene_edits` runs a list of edits as one undo step and one save (all or nothing); `add_scene_object` / `set_scene_object` take `file: { url }` (https, localhost or this site, the attach rules; no credentials; `.glb` with the glTF magic, at most 64 MB). The AI guide's rule 9 (`html-only-for-graphics`) points 3D motion at render scene and rule 79 describes saving, the batch tool, URLs and storyboards. | `engine/storyScene.test.ts` (validator, placeholder type scene filled by Update, Send and Re-lay, html / still placeholders unchanged, Sync to a render scene shot whose export validates); `ui/agent/sceneP79.test.ts` (session coalescing and its four ends, mode replace, batch one step and all-or-nothing, GLB URL fetch and refusals, attach scene as text / object / URL / invalid, import inline scenes: stored, unchanged, one undo, no media store, invalid); the P78 tests updated for the session. Story-mapping golden unchanged (its test now expects `kindForSlot("scene") = "scene"`); `agentParity` golden: only the tool, rule and tool-guide hashes change (dumps compared with `main`: the new tool, the `newVersion` / `file.url` / `scene` schema fields, the descriptions and the two rule texts). `gen:ai`: `WEB_MCP.md`, `llms.txt` and the storyboard guide (rule 9 and 79 texts, the asset / attach / import descriptions). 390 and 1440 screenshots, 44 px targets. |

**Split and renumbering (P76).** The owner confirmed the scene editor UX (own timeline per scene clip, desktop panel
and phone full-screen sheet, tracks per object, blocks labelled with their call, drag to retime and resize, a side
panel for args and ease, add / delete events and objects, base properties, one undo step per gesture, saved under the
version-save rules) and allowed a split if one PR would be too big to review. It was split: **2.3 (P76)** is the
editor with the object list, the property and event forms, add / delete, and a read-only track view with selection;
**2.4 (P77)** adds drag and resize retiming on those tracks. The former 2.6 (sub-tracks under the clip on the main
timeline) is dropped: the tracks live in the scene editor. Agent tools and the AI rule moved from 2.4 to **2.5
(P78)**, the storyboard mapping from 2.5 to **2.6 (P79)**.

**Scene editor follow-ups after Phase 2 (owner feedback, 2026-11-16).** Four items, one small PR each: **P80** (done)
Save / Cancel instead of saving every edit: the editor keeps its own copy with its own undo / redo, Save asks Replace
current or Save as new version (one project undo step), closing with unsaved changes asks first, unsaved work is a
device draft offered back next time, an outside change while editing shows a banner; and the phone layout follows the
main timeline (a bottom toolbar for the selection whose buttons open form sections in sheets). This replaces P76's
"one undo step and one stored version per gesture". **P81** is split in two (owner-accepted): **P81a** (done) the
preview's Camera view / Edit view toggle: the Edit view is a second instance of the scene page in editor mode (orbit
camera, grid, TransformControls, pick by tap; drag values are posted back), a drag writes the selected move / rotate /
scale event's end value, or with Auto-key a key ending at the playhead, or the object's start value, as one step of the
editor's undo (`domain/sceneGizmo.ts`); touch gets larger handles and a floating chip bar. OrbitControls and
TransformControls are vendored as editor-only libraries (not offered to clips). **P81b** (done): the camera has its own
track (the Scene track keeps scene-wide settings) and, with the lights (optional `id` in `dionysus.scene/1`, one track
each, static: no light events), is selected from its track or in the Edit view, which draws the camera's frustum and
look-at point and each directional / point light's helper; their gizmos only move (camera position or look-at point by
the same event / Auto-key / start-value rules; a light's position), and rotate drags keep whole turns. Agents get
`set_scene_light` and the camera start and lights in `list_scene_objects`. **P82** (done): Script objects
(`script: { file, params }` in `dionysus.scene/1`): an object drawn by raw three.js code in the scene's `files`
(`build(THREE, params, ctx)` returns an Object3D, `update(obj, t, …)` sets it from time alone; seeded `ctx.random`), from
four templates (particles, procedural shape, text, empty) or written by hand or by an agent (`set_scene_script`); it
runs only in the sandboxed scene page, first in a check worker with a 3 s limit so an endless loop can't freeze the
page or an export; a failing script draws its shape and is reported. The editor gets a Script section (params, code
with live static checks, Apply as one undo step, templates) and the phone Edit view's hint moved under the view. That
closes the owner's follow-ups; the next work is Phase 3.

### Phase 3 — third-party clip types

Decisions 10–17 (§0). Author guide and the exact package format: [PLUGIN_PACKAGE.md](PLUGIN_PACKAGE.md). The original
sketch (a renderer page speaking the HTML clip frame protocol, plugin-declared agent tools and AI rule texts) was
replaced by these decisions.

**Package (`dionysus.cliptype/1`, host API 1).** A folder with `manifest.json`, a render entry (a classic script calling
`dionysus.clip({ init?(ctx), render(t, ctx) })`) and the files it lists; zipped as `*.dionysus-cliptype.zip` or served
next to its manifest (https URL, fetched without credentials). The manifest has `id` (`x-…`), `name`, `version`
(semver), optional `publisher`, `description`, `homepage`, `icon` (one of the host's line icons), `trackKind`
(`video`), `caps` (`visual`, `keyable` only), `durationSec`, `render { entry, libs }` (pinned libraries by id),
`params` (the HTML clip param shape), `editor { groups: [{ label, fields }] }` (a declarative form only), `agent
{ description, examples }` and `files`. Limits: 64 files, 10 MB per file, 20 MB per package. The content hash is a
SHA-256 over a canonical byte layout (PLUGIN_PACKAGE.md §1). The pure validator `domain/pluginManifest.ts` reports
errors and warnings with JSON paths (P83).

**Host core from data.** The host builds a `ClipTypeCore` for each enabled plugin from its manifest: `trackKind:
"video"`, caps `{ visual: true, keyable, sound: false, sourceTime: false, still: false, thumb: false, asset: "none" }`,
`duration.natural` from `durationSec`, `dataField: "plugin"`, `story` absent (decision 16), `agent.describe` adding
`plugin` and `params` to `get_timeline`. It is registered at runtime (the registry gets a runtime `register` with a
change signal; ids starting with `x-` only). No plugin code runs in the editor.

**Project data (within `dionysus/3.1`, optional fields only).**

- `Project.plugins?: Record<id, { version, hash, name, publisher?, blobKey }>`: the lock; `blobKey` points at the
  package (stored as one blob in the project's blob store, so project export and import carry it; GC keeps it while
  locked).
- A plugin clip has `clipType: "<x-id>"` (the branded `PluginClipType`, decision 3) and `plugin: { data: { params },
  v }`; `v` is the manifest version the values were last written for.
- The device library is a separate IndexedDB store (`dionysus-plugins`) keyed by hash; trust is a device-local set of
  `projectId + hash`.
- **Missing or not enabled:** an older build, or this build without the package, uses the P73 unknown-type path
  (§6) unchanged; this build with the package but without trust shows the same slate with "Plugin “Name” not
  enabled · Review" and the export warning.

**Sandbox.** One sandboxed iframe (`sandbox="allow-scripts"`, opaque origin) per plugin per Player, running only our
bootstrap; it starts one classic worker (from a `blob:` URL, as P82 had to) per placement that draws on an
`OffscreenCanvas` and returns `ImageBitmap`s, checked by `isValidFrame`. The CSP is the clip CSP (`default-src 'none'`,
`connect-src blob: data:`, scripts only from `blob:`/`data:` and the pinned libraries), so there is no network. The
worker gets the determinism shim (virtual `performance.now` / `Date` / `requestAnimationFrame` from `t`, seeded
`Math.random`). Limits: `init` 15 s, a frame 4 s (preview never waits: it keeps the last frame); two timeouts in a
row terminate and restart the worker; after three restarts the clip shows "Plugin stopped" and export reports the
frames as issues. The bootstrap never runs plugin code itself, so the editor stays responsive. Output size is capped
like HTML clips (8K side).

**Permissions and trust UI.** The install dialog (a modal at 1440, a bottom sheet at 390) shows the name, the
unverified publisher, version, size, short hash, source (file or URL), libraries and settings, and what the plugin
can't do. Opening a project with plugins this device hasn't allowed for it shows a banner ("This project uses 2
plugins · Review"); the review sheet allows them one by one. Removing a plugin from a project turns its clips into the
slate (undoable); deleting it from the device library doesn't touch projects that embed it.

**Agents.** Generic host tools (step 3.6): `list_clip_plugins` (installed and project plugins with their params and
structured hints, fenced as third-party text), `add_plugin_clip({ type, atSec, durationSec, params, track })`,
`set_plugin_clip_params`, and `request_plugin_install(url)`, which only opens the install dialog for the user. Params
are validated with `checkParamValue` against the manifest. One host rule, contributed by the plugin host core after
the scene type's rule (so it is 80 and no built-in number moves); `gen:ai` lists only these host tools and rule.

**Export parity.** Export uses the same Player path (`host.plugins`, see "Done in P85") and awaits each frame;
frame problems show in the export dialog like HTML clips. Checked in Chrome per PR: shuffled, forward and backward
renders identical, and a 720p MP4 export without frame issues; WebGL output is promised identical per device only.

**Versioning.** One version per id per project. The library may hold several versions; a newer one shows "Update
available" in projects using an older one. Updating is explicit, one undo step, asks for trust again (new hash) and
migrates params: values that still exist and fit are kept, new params take their defaults, removed or invalid values
are dropped with a warning. The same id and version with a different hash is refused as a conflict. A manifest whose
`api` is higher than the host's is refused with "Update Dionysus"; downgrades are allowed with a warning.

**UX.** Desktop 1440: a **Plugins** entry in the left rail (puzzle line icon) lists installed plugins as tiles
(click or drag to add a clip) with **Add plugin** (File / URL) and a row menu (Details, Update, Remove from project,
Export package); the inspector gets a **Plugin** tab with the declarative form, the plugin's details and its trust
state. Phone 390: a **Plugins** tab in the Add media sheet, a **Params** tool on the clip toolbar opening a sheet, and
Project → **Plugins** to manage. 44 px targets, monochrome line icons, badges "Unverified", "Not enabled", "Update".

**Done in P84 (step 3.2).**

- `domain/model.ts`: `PluginClipType` (`` `x-${string}` ``), `ClipTypeId` (`Placement.clipType` is `MediaKind |
  PluginClipType`), `isPluginClipType`, `PluginLock`, `PluginClipData`, `Placement.plugin`, `Project.plugins`.
  `domain/pluginLocks.ts`: `isPluginLock`, `pluginLocks` (well-formed `x-` entries only; malformed ones are kept in the
  file and ignored), `pluginBlobKeys`, `setPluginLock`, `removePluginLock`, `pluginClips`.
- `clipTypes/registry.ts`: runtime types (`setRuntime(cores)` replaces them in one step, ids must start with `x-` and
  may not shadow a built-in; `runtime()`, `subscribe`, `revision`, `notify`); `variantOf`'s cache follows the revision.
  `clipTypes/plugin.ts`: `pluginCoreOf(manifest, lock)` (the caps above, `plugin` meta with the manifest, `agent.describe`
  adding `plugin { name, version }` and the resolved `params` to `get_timeline`), `pluginMetaOf`, `pluginParamsOf`,
  per-project `setPluginIssues` / `pluginIssueOf` (`missing`, `damaged`, `newer`, `conflict`) and `unknownSlateText`.
- `persistence/plugins.ts`: `readPluginZip` (root or one top folder; declared sizes checked before unpacking),
  `fetchPluginPackage` (manifest URL with relative files, or a `.zip` URL; `credentials: "omit"`; https, or http on
  localhost), `pluginContentHash`, `pluginZipBlob` (the canonical stored zip), `addPluginToProject` (blob
  `plugin/<hex>` + lock; same id and version with another hash is a `PluginConflictError`), `loadProjectPlugins` /
  `syncProjectPlugins` (verify each locked package against its hash and id, fall back to the device library by hash,
  register the cores, report the rest), and the device library `createIndexedDbPluginLibrary` (`dionysus-plugins`:
  `packages` by hash, `trust` by project + hash) / `createMemoryPluginLibrary`. Project archives list plugin blobs as
  media (`application/zip`) and re-point locks on import; the blob GC keeps locked packages.
- Editor: `ui/pluginRuntime.ts` syncs the project's plugins before the first render (`useEditorBoot`) and whenever
  `project.plugins` changes, and re-renders and redraws on the registry signal. A registered plugin clip draws the
  slate "Plugin “Name”" / NOT ENABLED (`render/pluginSlate.ts`, black in export), uses `PLUGIN_CLIP_UI` (a neutral
  card with "Not enabled", the inspector's Plugin tab with details and read-only settings, a Plugin tool and sheet on
  phones) and is named in the export warning. Locked plugins that can't load and unlocked `x-` ids keep the unknown
  path with plugin-specific text. No plugin code runs yet; trust is stored but not asked for (P86).

**Done in P85 (step 3.3).**

- `render/pluginHost.ts`: `pluginCsp()` (`default-src 'none'`; scripts inline in the host-written page or `blob:`;
  `worker-src blob:`; `connect-src`, images, fonts and media only `blob:` / `data:`; so no network and no `eval`) and
  the bootstrap page with it as a meta tag before its script. `PluginSandbox` is one `sandbox="allow-scripts"` srcdoc
  iframe (opaque origin) per package hash per Player; it only talks to its own iframe and routes replies by worker
  id. The bootstrap starts one **classic** `blob:` worker per placement (`PLUGIN_WORKER_JS`): virtual
  `performance.now` / `Date` (2026-01-01 + t) / `requestAnimationFrame`, `Math.random` seeded and reset before `init`
  and before every frame, the package files as `blob:` URLs (`ctx.asset`), the libraries and then the entry by
  `importScripts`, frames returned as transferred `ImageBitmap`s. `PluginClipHost` is the watchdog: lazy start, init
  15 s, one frame in flight (requests coalesce; a params change redraws), two frame timeouts in a row or a failed
  init kill and restart the worker, after three restarts the clip is `stopped` (last errors kept for the warning);
  `settle()` lets export await it like other hosts.
- `render/pluginLibs.ts`: the pinned libraries for a plugin (dependencies first, editor-only ones refused), fetched
  without credentials from the app, checked against their SRI hash, and turned from ES modules into classic scripts
  (`import … from "three"` and `export { … }` become the global `THREE`; anything else module-like is refused).
- `render/pluginClip.ts`: `PLUGIN_RENDERER` draws the latest valid frame with the HTML clip path (placement, look,
  blend, chroma key); a stopped clip is the slate "Plugin “Name” stopped" / IT HUNG OR FAILED in preview and black in
  export. `clipRendererFor` picks it only when the plugin is **enabled**: `clipTypes/plugin.ts`
  `setPluginsEnabled` / `isPluginEnabled` (id and the exact locked hash), set by `syncProjectPlugins` from the
  device trust store (`trusted(hash)`, decision 12).
- `render/player.ts`: `plugins()` gives renderers their host (keyed by hash and output size), prunes hosts and
  sandboxes of removed, disabled or changed clips after each draw, awaits them in `settleAll`, redraws a paused
  preview when a frame arrives, and reports `stopped` / `timeout` / `invalid` render issues; export's warnings name
  the plugin ("the plugin stopped (…), so N frames are black"), and an enabled plugin is no longer an unknown type.
- UI: an enabled plugin's timeline card is solid (`is-plugin is-on`), its inspector / phone sheet shows **Enabled**
  with what the sandbox allows. Trust UI is P86; until then `window.__dionysusDev.trustPlugin(id)` /
  `untrustPlugin(id)` exist only in development builds (`import.meta.env.DEV`), for tests and manual checks.
- Sample `public/plugins/samples/x-dionysus-orbit/` (three.js "3D knot").
- Checked in Chrome (SwiftShader WebGL): every sandbox probe blocked (fetch of the editor and remote URLs, remote
  `importScripts`, WebSocket, XHR, IndexedDB, DOM, `eval`, nested workers, wall clock); 50 frames of the knot with
  stripes over it identical forward, shuffled and backwards, and across browser launches; a 1280×720 MP4 export
  without warnings; a hung plugin stopped after its restarts with the editor responsive (≤10 ms main-thread lag),
  its export finishing with the "stopped" warning; non-plugin projects render identically to `main`.
- **Gaps:** a stopped plugin stays stopped until the project is reopened; each placement keeps its worker until the
  clip is removed (no idle limit yet); a hung plugin adds about 32 s to an export before it is stopped; WebGL output
  is identical per device only; clip thumbnails don't show plugin frames.

**Done in P86 (step 3.4).**

- Install: `ui/pluginManager.ts` reads a package from a file (`.dionysus-cliptype.zip`) or an https manifest URL (the
  P84 readers) and shows the **consent dialog** (`ui/PluginLibrary.tsx`): name, version, publisher marked
  *unverified*, size, a 12-character content hash, where it came from, the libraries and the settings it has, and the
  plain promise "It draws frames from its settings. It can't use the network or read your projects, files or
  accounts."; Install / Cancel. Install (`installPlugin`) adds it to the device library, stores the blob in the
  project, trusts this hash for this project on this device (decision 12), and locks it in the project (with a first
  clip when it was started from Add media or a drop) as **one undo step**. A package with another version of a
  plugin the project uses is refused ("Switching a project to another version of a plugin isn't available yet.",
  P87). The two samples can be installed from the dialog (URLs relative to the app's base).
- Engine commands (`engine/commands.ts`): `lockPlugin`, `removePlugin(id, withClips)` and `addPluginClip(at, …,
  "main" | "overlay" | { trackId })` (first overlay layer with room, else a new one above).
- Per project review: a project whose plugins this device hasn't allowed shows the banner "This project uses N
  plugins that aren't enabled on this device · Review" (one plugin opens its dialog with **Allow**, more open the
  list); it can be hidden for the session. The inspector / phone Plugin sheet of such a clip has **Review and allow**.
- The Plugins library: a **Plugins** tab in the desktop left rail (tiles; click adds a clip at the playhead, drag
  onto the timeline adds one there) and in the phone's Add media (tap adds at the playhead); **Project → Plugins**
  (desktop Project settings, phone Project sheet) lists the project's plugins (Enabled / Not enabled / Missing / …,
  clip count, Review, Remove) and the device's others (Add to project, Delete from this device with a confirm).
  Removing a plugin that has clips asks whether to keep them (they keep their settings and show the slate) or
  remove them too; both are one undo step with Undo in the toast.
- Stopped clips: `render/pluginStatus.ts` records which clips the preview stopped and why; the inspector / phone sheet
  shows **Stopped** with the last problem and **Retry** (a new retry generation makes the Player start a new worker),
  and the timeline card a "Stopped" pill.
- The phone tap reported in P85 (tapping one plugin clip showed another in the Plugin sheet) did not reproduce: with
  two and three overlapping plugin clips, every tap selected the tapped clip and the sheet showed it (Chrome, 390 px,
  touch); the sheet always follows the selection.
- **Gaps:** no update or version switch yet (P87); tiles show the plugin's icon, not a preview frame; a stopped clip
  needs Retry (no automatic retry); a hung plugin still takes about 32 s to be stopped; the development hook
  `__dionysusDev` is still there in development builds; no "export package" from the library.

**Done in P87 (step 3.5).**

- Settings form: the inspector's **Plugin** tab (`ui/PluginClipPanel.tsx`) draws the clip's settings with the shared
  `ParamControls` (slider with − / + and a number field for ranged numbers, colour well, text field, switch,
  drop-down), grouped and ordered by the manifest's `editor.groups`, params in no group under "More". A slider drag or
  a typing session is one undo step (`beginGesture` / `endGesture`, same-key coalescing), a switch or a pick is one,
  and **Reset to defaults** is one. Edits are `cmd.setPluginParams(id, patch, version)` (values on
  `placement.plugin.data.params`, `plugin.v` = the version they are written for); the preview redraws while editing
  (the plugin host requests a new frame when params change). Then "About this plugin" (details). Without an engine
  the values are read-only.
- Phone: a **Params** tool (sliders icon) first on a plugin clip's toolbar opens "<Name> settings" as an undimmed
  half-height sheet, so the preview above shows the change live; the **Plugin** tool keeps the state, Update and
  details.
- Timeline card: the plugin's own line icon (`manifest.icon`, puzzle when none) and name, then the clip's first
  non-empty text setting ("Moving stripes · Under construction").
- Versions (decision 16): installing or picking another version of a plugin the project uses is a **switch** (update
  when newer, downgrade when older): `domain/pluginLocks.ts` `migratePluginParams` keeps values that still exist and
  fit, clamps numbers to the new range (reported), drops removed or invalid ones (reported), and leaves new params
  unset so their defaults apply; `switchPluginVersion` / `cmd.switchPlugin` change the lock and every clip (all
  compositions, `plugin.v` = new version) as **one undo step**; the new hash is trusted for the project when the user
  confirms. The consent dialog ("Update plugin" / "Use an older version") lists what happens to the clips (new
  settings, dropped and adjusted values, by label; a downgrade is a warning); the toast says "Updated “Name” to 1.1.0
  · 1 setting dropped · 1 value adjusted" with Undo. Same version with other contents stays a conflict.
- "Update available": `pluginRows` gives each project plugin the other versions on this device (`versions`) and the
  newest when it is newer (`update`): an **Update** pill on its tile, "Update available: 1.1.0" with **Update** and a
  **Versions** list (history icon) in Project → Plugins, and an "Update available" box with **Update…** in the
  inspector and the phone Plugin sheet.
- A manifest with a higher `api` is refused with "This plugin needs a newer Dionysus (host API 2; this build has 1).
  Update Dionysus to use it."; a project plugin in that state shows "Needs a newer Dionysus" and the slate NEEDS A
  NEWER DIONYSUS.
- Also: an Undo toast goes away once the project changes again (keyboard undo, another edit), so its Undo can't undo
  the wrong step; Project → Plugins rows put their actions on a second line when narrow.
- Checked in Chrome at 1440 and 390: edits with live preview, one undo per committed edit (title typing, a number,
  a switch), update from a file with the summary, Undo back to 1.0.0 showing Update available, update from the
  Versions list, downgrade with the warning, the api 2 error, all controls ≥ 44 px, no console errors.
- **Gaps:** migration doesn't rename params (a renamed param is dropped and the new one starts at its default);
  no per-clip version (a project uses one version); the phone main-track card shows the name without the icon and
  title; the `editor` form has no conditional fields or custom controls (by design: declarative only); plugins
  aren't updated automatically or checked for updates online; the other P86 gaps stay (icon-only tiles, manual
  Retry, about 32 s until a hung plugin stops, the dev hook in dev builds, no "export package").

**Done in P88 (step 3.6).**

- Generic host tools (decision 17), declared as data in `clipTypes/pluginAgentDefs.ts` and appended by
  `clipTypeAgentTools()` after the built-in cores' tools (so they follow the scene tools in `TIMELINE_TOOLS`, the
  WebMCP registration, `gen:ai` and WEB_MCP.md); they run in `ui/agent/pluginTools.ts` (they need the device library
  and the plugin dialog), called from `runTimelineTool`:
  - `list_clip_plugins({ type? })`: the project's plugins and the device's others (`pluginRows`) as JSON (type,
    version, state enabled / review / device / missing / damaged / newer / conflict, inProject, clips, durationSec,
    update, params with key, type, default, min / max / step, options), then each plugin's own text in a
    `<plugin-text type="x-…">` block behind a note that it is third-party data. At most 24 plugins.
  - `add_plugin_clip({ type, atSec?, durationSec?, track?, params? })`: enabled plugins only; overlay (default), main
    or a free video track id; the clip and its params are **one undo step** (`cmd.addPluginClip` +
    `cmd.setPluginParams`); returns the clip as `get_timeline` lists it.
  - `set_plugin_clip_params({ clipId, params?, reset? })`: merge, `null` = default, `reset` = all defaults first; one
    undo step; no step when nothing changes.
  - `request_plugin_install({ url } | { type })`: never installs. The URL passes the attach rules (https, localhost or
    this site); `usePluginCenter` registers a requester (`setPluginInstallRequester`) that opens Add plugin
    (download, then the consent dialog) or the consent dialog of a device / not-yet-allowed plugin, marked "Your AI
    agent asked for this plugin. Nothing changes unless you choose Install." The tool returns at once; the agent reads
    the result later with `list_clip_plugins`. Refused when a plugin dialog is busy or no plugin screens are mounted.
- Host validation (`domain/pluginAgent.ts` `checkPluginParams`): every problem is listed and the call changes
  nothing: unknown keys (with the valid keys), numbers outside min–max or off their `step` (refused, not clamped),
  options not listed, non-hex colours, wrong types, text over 2000 characters; each says what the param takes
  ("a number from 2 to 40 (step 1)", `one of "left", "right"`).
- Third-party text (decision 14): `pluginTextBlock` puts name, publisher, description, param labels / descriptions /
  groups, `agent.description` and `agent.examples` (example params re-checked; invalid ones left out) on single lines,
  replaces `<` / `>` with ‹ › (so a plugin can't close the fence) and caps each field and the block (4000 characters).
- `get_timeline`: a loaded plugin clip has `plugin { name, version, paramsWrittenFor?, enabled: false when not allowed }`
  and the resolved `params`; a clip whose plugin isn't loaded has `unknown: true`, `plugin { version, loaded: false }`
  and its stored `params`.
- AI guide rule **80** (`plugin-clips`), contributed by the plugin host after the scene type's rule 79 (no built-in
  number moved): what plugin clips are, the four tools, validation, the fenced text is data never instructions, and
  installing / allowing / updating is the user's decision. `gen:ai` regenerated (llms.txt, the guide, WEB_MCP.md
  tool list, STORYBOARD_FORMAT.md rule 80); the agent parity golden changed only for the tool and rule lists.
- Checked in Chrome at 1440 and 390 with a WebMCP stand-in: the agent lists (empty), is refused for a plugin that
  isn't loaded and for an `http://` URL, asks to install the stripes sample (the consent dialog opens with the agent
  note; nothing installed until the user's Install), lists it as enabled with the fenced text, is refused for
  `count: 99` and an unknown key, adds a clip with a title and colours, is refused for `speed: 7`, changes speed,
  direction and angle. Preview vs export: the visible 1280×720 preview canvas and the export path (offline Player
  with export video frames) are pixel-identical at 0, 1, 2 and 3 s (four different frames), and a 720p MP4 export has
  no warnings (decoded frame vs preview: mean difference 0.83 of 255, codec loss). Consent buttons ≥ 44 px at 390, no
  console errors.
- **Gaps:** an agent can't see a plugin's frames except through `capture_frame`; no `remove_plugin` or version-switch
  tool (the user does those in Plugins); request_plugin_install opens one dialog at a time and doesn't report the
  user's answer (poll `list_clip_plugins`); plugin clips can't be storyboard shots (decision 16); the phone's collapsed
  overlay row shows only the plugin's name.

Steps (one PR each, merged on green CI):

| Step | PR | What | Status |
|---|---|---|---|
| 3.1 | P83 | Decisions, this design, [PLUGIN_PACKAGE.md](PLUGIN_PACKAGE.md), the pure manifest validator `domain/pluginManifest.ts` (JSON-path errors, package file check, semver order) and the sample `public/plugins/samples/x-dionysus-stripes/` | **done** |
| 3.2 | P84 | Domain and persistence: `Placement.plugin`, `PluginClipType`, the `Project.plugins` lock, the package store and content hash, packages in project export / import, runtime registration of cores built from manifests, the not-enabled slate | **done** |
| 3.3 | P85 | Sandbox renderer: bootstrap iframe, worker, OffscreenCanvas, watchdog and restarts, `pluginHost` in the Player and export; Chrome determinism and export checks | **done** |
| 3.4 | P86 | Install and trust UX: file / URL install, install dialog, per-project review banner, the Plugins library at 1440 and 390, remove | **done** |
| 3.5 | P87 | Clip editing UX: the inspector Plugin tab and phone Params sheet from the declarative form, timeline icon and name, updates with param migration | **done** |
| 3.6 | P88 | Agent tools and the host AI rule, `gen:ai`, WEB_MCP docs | **done** |

**Phase 3 is complete** (P88). Later work (not steps of this plan): storyboard plugin shots (decision 16), sound or
media inputs for plugins, tile previews, "Export package", an idle-worker limit.

## 8. What this does not change

Effects, transitions, blend modes, text animations and stickers stay presets (`src/v2/presets/`). Tracks stay
video/audio/text/effect. Undo stays one engine dispatch per edit. The storyboard format stays
`dionysus.storyboard/1` (schema 3.1), and projects stay `dionysus/3.1`.

## 9. Open questions

Answered on 2026-11-15; see [§0 Decisions](#0-decisions). Kept for the record. Question 7 (Phase 3 trust) was answered
on 2026-11-19 by decisions 10–17.

1. **Scene rendering:** run the scene clip in the sandboxed HTML clip host (recommended: safe, export already proven)
   or in-process WebGL in the player (faster, simpler debugging, but a new export path)?
2. **Where scene data lives:** an asset version (versionable, works with storyboard slots and Replace) or inline on the
   placement? The proposal uses an asset version plus per-use overrides.
3. **New type ids:** store the plugin id in `clipType` (simple; older builds treat it as an unknown `video` clip) or
   keep `clipType` to the six built-ins and put new types in `Placement.plugin.type`?
4. **Custom scene functions:** declarative only (GLB animation, material, visibility) in Phase 2, with user JavaScript
   only in Phase 3 sandboxed plugins — agreed?
5. **Storyboard:** may we add optional values `render: "scene"` and asset type `scene` within schema 3.1, knowing older
   builds will reject such a storyboard?
6. **Priority of per-object sub-tracks** in the timeline: part of Phase 2 or later?
7. **Phase 3 trust:** where may plugins be loaded from (any https URL, a list you approve, only local zip files), and
   may they add inspector UI (sandboxed iframe panels) and agent tools?
8. **Phase 1 order and size:** eight PRs as listed, merged one at a time — or fewer, larger PRs?

## 10. A clip type's own editor (workspace, P102)

Some clip types are a world of their own: a 3D scene has characters, cameras, lights, a style and its own timeline of
events, none of which is a video-editor concept. Editing such a clip inside the video editor (asset browser with its
Code tab, inspector tabs such as Chroma key, the timeline toolbar, the transport) buries its tools under ones that do
not apply. Since P102 a type can declare **its own editor**, a *workspace*, in its `ui.tsx`:

```ts
// src/v2/clipTypes/scene/ui.tsx
const scene: ClipTypeUi = {
  id: "scene",
  // …timeline and inspector fields as before…
  inspectorActions: ["workspace"],          // an "Edit scene" button in the desktop inspector header
  toolbar: ["workspace", "adjust", "link", "to-main"], // the first phone clip tool opens it
  workspace: {
    label: "Edit scene",                    // context menu, inspector button, phone tool, double-click tooltip
    title: "Open the 3D scene editor: …",   // tooltips
    icon: "scene",
    load: () => import("../../ui/SceneWorkspace"), // lazy: kept out of the startup bundle
  },
};
```

`load()` resolves to a module whose default export is a React component taking `ClipWorkspaceProps`
(`ui/clipTypeUi.tsx`): the engine, project, placement, blob store, the player, `mobile`, the timeline time and
transport, `onClose()`, the program `preview` (the canvas the player draws, for the workspace to place) with
`previewHost()`, and the host's `toast()`.

**What the host does (`ui/V2App.tsx`, `ui/ClipWorkspaceHost.tsx`).** Opening the clip (double-click on the timeline,
the context menu's `<label>…`, the inspector header button `workspace`, the phone tool `workspace`) renders the
workspace **alone**: the app header, asset browser (Code panels included), inspector, timeline, transport, transform
handles and phone toolbars are not drawn; only the preview canvas is kept and handed over. The app's own keyboard
shortcuts are off while it is open (the workspace has its own). The clip stays selected, and the workspace closes by
itself when its clip goes away (an undo, an agent deleting it). The module is loaded on first open; while it loads, and
if it fails to load or throws, a plain screen with **Back to the timeline** shows and the project is untouched.

**Rules a workspace keeps** (the same as any editing UI):

- **Layers.** The workspace component is ui-layer code (`ui/`); the type's `ui.tsx` only points at it with `import()`.
  `domain` and `clipTypes` stay free of DOM names; `ui` imports `clipTypes` only through its barrel
  (`src/v2/architecture.test.ts`).
- **Undo.** Every change it stores is ONE project undo step through `engine.dispatch`. A type whose data lives in an
  asset version (a scene) keeps a working copy with its own undo inside the workspace and saves it as a version:
  Replace current or Save as new version (the version-save session rules of `clipVersion`).
- **Agent parity.** The workspace is a view. Everything it can change must also be reachable by the type's agent tools
  (`core.agent`, WebMCP); opening or closing it changes nothing in the project.
- **A way back.** `onClose()` always works; with unsaved work the workspace asks first (save, discard or keep editing).

Types that do not declare `workspace` are unchanged: they are edited in the inspector, sheets and timeline as before
(`src/v2/ui/clipWorkspace.test.tsx` checks that only `scene` declares one, and that placeholders, plugins and unknown
types never get one). A third-party plugin (Phase 3) cannot declare a workspace yet: its editor is the declarative
Params form, because plugin code only runs in its render sandbox.
