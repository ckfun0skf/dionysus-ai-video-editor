# Scene format (`dionysus.scene/1`)

A **scene clip** (clip type `scene`, since P74) shows a small 3D world: objects, a camera and lights, changed by
timed events. The document is JSON, stored as the version blob of a `scene` asset (MIME
`application/vnd.dionysus.scene+json`), so it has versions like any asset. Code: `src/v2/domain/scene.ts`
(validation and the evaluator), `src/v2/clipTypes/scene/` (the clip type), `src/v2/render/scenePage.ts` (the
renderer page). Design: [`CLIP_PLUGIN_ARCHITECTURE.md`](CLIP_PLUGIN_ARCHITECTURE.md) §7 Phase 2.

Every frame is computed from the document and the clip time alone. Nothing is carried from one frame to the next, so
playing, seeking anywhere, scrubbing backwards and exporting all give the same picture.

## Example

```json
{
  "format": "dionysus.scene/1",
  "name": "3D scene",
  "durationSec": 5,
  "world": {
    "background": "#14161c",
    "camera": { "fov": 40, "position": [0, 1.6, 6], "lookAt": [0, 0.8, 0] },
    "lights": [{ "type": "hemisphere", "intensity": 1.1 }, { "type": "directional", "position": [3, 5, 2], "intensity": 1.6 }]
  },
  "objects": [
    { "id": "floor", "shape": "plane", "size": [12, 12], "color": "#2a2f3a", "rotation": [-90, 0, 0] },
    { "id": "ball", "shape": "sphere", "size": 0.5, "color": "#5ad1c8", "position": [-1.6, 0.5, 0],
      "functions": { "setMood": {
        "params": { "mood": { "type": "select", "options": ["calm", "alert"], "default": "calm" } },
        "states": { "param": "mood", "table": { "calm": { "color": "#5ad1c8", "scale": 1 }, "alert": { "color": "#ff6b4a", "scale": 1.3 } } } } } },
    { "id": "cube", "shape": "box", "size": [0.8, 0.8, 0.8], "color": "#e8e8e8", "position": [1.4, 0.4, -0.5] }
  ],
  "events": [
    { "at": 0, "obj": "cube", "call": "rotation", "args": { "value": [0, 360, 0] }, "dur": 5, "ease": "linear" },
    { "at": 0.5, "obj": "ball", "call": "moveTo", "args": { "position": [0.2, 0.5, 0.8] }, "dur": 1.5, "ease": "inOutCubic" },
    { "at": 2, "obj": "ball", "call": "setMood", "args": { "mood": "alert" }, "dur": 0.4, "ease": "out" },
    { "at": 2.5, "obj": "camera", "call": "moveTo", "args": { "position": [1.5, 1.8, 5] }, "dur": 2, "ease": "inOutSine" }
  ]
}
```

This is close to the scene a new clip starts with (Code → **3D scene**).

## Fields

| Field | Type | Notes |
|---|---|---|
| `format` | `"dionysus.scene/1"` | required |
| `name` | string | asset name for a new clip |
| `durationSec` | number > 0 | suggested clip length when the scene is added (the clip length is free, like a code clip) |
| `world.background` | `"#rrggbb"` | default `#101018` |
| `world.camera` | `{ fov, position, lookAt }` | degrees 1–179 (default 40), `[x, y, z]` (default `[0, 1.6, 6]`), `[x, y, z]` (default `[0, 1, 0]`) |
| `world.lights[]` | `{ id?, type, color, intensity, position, lookAt?, groundColor?, shadow? }` | `type`: `ambient`, `hemisphere`, `directional`, `point`; no lights = a hemisphere and a directional light. `id` (optional, P81b) names a light: letters, digits, `_`, `-`, unique among objects and lights, not `camera`. Phase 1 (#350): a light with an `id` takes events (see [Look](#look-scene-phase-1-350)); `lookAt` aims a directional light (default the origin), `groundColor` is a hemisphere light's ground colour (default `#303040`), `shadow` (directional and point) is `true` or `{ mapSize, bias, normalBias, radius, area }` |
| `world.fog`, `world.sky`, `world.environment`, `world.post`, `world.export` | objects | Phase 1 look, all optional: see [Look](#look-scene-phase-1-350) |
| `objects[]` | object | see below |
| `events[]` | `{ at, obj, call, args, dur, ease }` | see below |
| `files` | `{ "<name>": "data:…" }` | embedded files (P75): GLB models as data: URLs, stored in the scene asset's version like an HTML clip package; since P82 also Script objects' code (`data:text/javascript;charset=utf-8;base64,…`) |
| `assets` | `{ "<name>": "<asset id>" }` | Phase 6 (#361): files by reference — a built-in CC0 asset or a project library asset, used by its name like an embedded file and loaded when the scene is drawn; see [Shared asset library](#shared-asset-library-scene-phase-6-361) |

**Objects.** `id` (letters, digits, `_`, `-`; starts with a letter; `camera` is reserved), `shape` (`box` default,
`sphere`, `cylinder`, `cone`, `torus`, `plane`), `size` (box `[w, h, d]` or one number; sphere radius; cylinder and
cone `[radius, height]`; torus `[radius, tube]`; plane `[w, h]`), and the **base properties** `position` `[x, y, z]`,
`rotation` `[x, y, z]` in degrees (XYZ order), `scale` (number or `[x, y, z]`, above 0), `visible` (boolean),
`opacity` (0–1) and `color` (`"#rrggbb"`).

**Models** (P75). `model` names a file in `files` (`.glb`; a `.gltf` with embedded data also loads). A number `size`
fits the model: its largest side becomes `size` units, centred on x/z and standing on y = 0; without it the model keeps
the file's units. `scale`, `position`, `rotation`, `visible` and `opacity` apply to the whole model; `color` does not
(a model keeps its own materials). A model that is missing from `files` or can't be loaded draws the object's shape
(a box by default) and the validator warns. Model-only fields:

- `animation`: the clip that plays from 0 s, a clip name (as in the file) or `{ "clip", "speed", "loop", "from" }`:
  `speed` ≥ 0 (default 1), `loop` `repeat` (default), `once` (holds the last pose) or `pingpong`, `from` the start
  offset in seconds.
- `nodes`: parts shown (`true`) or hidden (`false`) by node name, e.g. `{ "Hat": false }`; other parts keep the
  file's setting.

```json
{ "files": { "robot.glb": "data:model/gltf-binary;base64,…" },
  "objects": [{ "id": "robot", "model": "robot.glb", "size": 1.6, "animation": "Idle",
    "functions": { "setState": { "params": { "state": { "type": "select", "options": ["idle", "walk"], "default": "idle" } },
      "states": { "param": "state", "table": { "idle": { "animation": "Idle" }, "walk": { "animation": { "clip": "Walk", "speed": 1.2 }, "nodes": { "Hat": false } } } } } } }],
  "events": [{ "at": 1, "obj": "robot", "call": "setState", "args": { "state": "walk" }, "dur": 0.4 },
             { "at": 3, "obj": "robot", "call": "play", "args": { "clip": "Wave", "loop": "once", "fade": 0.3 } }] }
```

**Script objects** (P82). `script: { "file", "params"? }` makes an object drawn by your own three.js code: `file`
names a JavaScript file in `files` (a data: URL, UTF-8, up to 256 KB), `params` is a map of plain names (letters,
digits, `_`) to numbers, text (up to 2000 characters) or `true` / `false`. An object has a `model` or a `script`, not
both. The file is an ES module that exports

- `build(THREE, params, ctx)`: called once when the page is built (it may be `async`); returns a `THREE.Object3D`
  (a Mesh, Points, Group…) built around (0, 0, 0);
- `update(obj, t, params, ctx)` (optional): called for every frame with the scene time `t` in seconds. It must set
  the object from `t` (and `params`) alone, never from the frame before, so preview, export and any seek order give
  the same picture.

`ctx` has `id` (the object's id), `random(seed?)` (a new seeded generator: the same numbers every time for one object
and seed; never use `Math.random`) and `makeCanvas(w, h)` (an OffscreenCanvas up to 4096 px a side, e.g. for a
`CanvasTexture`). Scripts can't import anything (THREE is passed in) and run only in the sandboxed scene page (opaque
origin, the clip CSP: no network, no editor, no storage). The object's base properties (`position`, `rotation`,
`scale`, `visible`, `opacity`; opacity multiplies the script's own material opacity) and its events work as for any
object; `shape` is what is drawn when the script can't run (`size` and `color` only affect that shape).

```json
{ "files": { "sparks.js": "data:text/javascript;charset=utf-8;base64,…" },
  "objects": [{ "id": "sparks", "script": { "file": "sparks.js", "params": { "count": 600, "color": "#ffd36b" } }, "position": [0, 0, 0] }],
  "events": [{ "at": 2, "obj": "sparks", "call": "opacity", "args": { "value": 0 }, "dur": 1 }] }
```

Templates to start from (the scene editor's **Add object** menu, and `set_scene_script`'s `template`): **Particles**
(`particles`: a swirl of rising points; `count`, `color`, `size`, `radius`, `height`, `rise`, `swirl`), **Procedural
shape** (`shape`: a sphere whose surface wobbles; `radius`, `detail`, `color`, `wobble`, `speed`, `faceted`), **Text**
(`text`: words on a plane, typed on over time; `text`, `color`, `size`, `width`, `typeSpeed`) and **Empty script**
(`empty`: a commented torus knot that spins; `color`, `spin`).

The validator checks the script statically: the file is in `files` (else a warning; the shape is drawn), readable as
UTF-8 text, under 256 KB, has no `import`, exports `build`, and compiles (a syntax error names the line); params are
checked as above. The page then runs each script once in a **check worker** (build, then update at a few times) under
a 3 s limit before it builds it: a script that takes longer (an endless loop) is stopped there and never freezes the
page or an export. A script that fails to load or build, returns something that is not an `Object3D`, or can't be
checked draws its shape; one whose `update` throws keeps what it has; an `update` slower than 250 ms per frame is
reported. Each problem is reported once: to the player as an asset problem, and in the scene editor's Edit view to
the object's Script form.

The Scene tab's **Add GLB model** embeds a `.glb` (a new version of the scene asset, one undo step) and adds an object
that stands in front of the camera and plays the file's first animation.

**Base functions** (every object): `position` / `moveTo` (`value` / `position`: `[x, y, z]`), `rotation` (`value`),
`lookAt` (`target`: another object id or `[x, y, z]`), `scale` (`value`), `visible` (`value`), `opacity` (`value`),
`color` (`value`). Model objects also have `play` (`clip`, optional `speed`, `loop`, `from`, `fade`), `stop`
(optional `fade`) and `nodes` (`value`: node name → boolean). The **camera** (`"obj": "camera"`) has `position` /
`moveTo`, `lookAt` and `fov`.

**Custom functions** are declared per object and are declarative only (no code; decision 4): typed `params` (the
same declarations as HTML clip params: `number`, `color`, `text`, `boolean`, `select`, each with a `default`), plus
`set` (property → constant or `"$param"`) and/or `states` (`{ "param": "<a select param>", "table": { "<option>":
{ property: value } } }`). A call sets the listed properties, so it tweens like a base call. Missing args take the
param defaults. On a model object a row may also set `animation` (a clip name, `"$param"` or `{ clip, speed, loop,
from }`; it cross-fades over the event's `dur`) and `nodes` (switches at `at`).

## Event rules

- Events are sorted by `at` (seconds into the clip); events with the same `at` keep their array order.
- Without `dur` an event sets its properties at `at`. With `dur` it tweens from the value the property has at `at` to
  the target at `at + dur`, with `ease`: `linear` (default), `in`, `out`, `inOut`, `inCubic`, `outCubic`,
  `inOutCubic`, `inQuad`, `outQuad`, `inOutQuad`, `inOutSine`, `outBack`. Colours tween in RGB; `visible` never tweens
  (it switches at `at`).
- **Conflicts:** for one object property, the event that started last wins from its start; an earlier tween still
  running is cut there and the new one starts from the value it had reached (the validator warns). Different
  properties never conflict. `moveTo` and `position` are one property; `lookAt` and `rotation` are one property.
- `lookAt` aims at where the target is when the event ends (for a tween, at `at + dur`).
- **Animation** (models): the latest `play`, `stop` or row `animation` with `at <= t` decides. A clip's local time is
  `(t - at) × speed + from` (the object's `animation` starts at 0 s), looped, ping-ponged or held at the end with the
  clip's length from the file. With `fade` (else the event's `dur`) the clip before keeps playing, its own time going
  on, and the two blend with weights 1 − k and k, k = ease((t − at) / fade). Only those two take part: a fade that
  starts during another fade fades from the earlier event's clip. `stop` fades to the rest pose. `nodes` switches at
  `at`; later events override the names they list.

## Look (Scene Phase 1, #350)

The stylized look (the Stylized-AAA epic #349: a Genshin / BotW / Arcane look, not photorealism). Every field is
optional: a scene without them renders exactly as before.

**Materials.** An object's `material` is a name or an object:

| Field | Notes |
|---|---|
| `type` | `standard` (the old look, default for shapes), `toon` (banded light from a gradient map), `unlit` (ignores lights), `keep` (a model's or script's own materials, their default) |
| `steps` | toon bands, 2–8 (default 3) |
| `roughness`, `metalness` | 0–1 (standard) |
| `emissive`, `emissiveIntensity` | glow colour and strength (standard and toon): what bloom picks up |
| `outline` | `true` or `{ color (default #101014), width (scene units at any model scale, default 0.02; at most 0.4 % of the frame height on screen, a little more at corners) }`: an inverted hull (a back-face shell pushed out along position-averaged normals, so hard edges stay joined) that follows skinning, morph targets and instances |
| `rim` | `true` or `{ color, strength (default 0.6), power (default 3) }`: a fresnel edge light (not unlit) |

`"material": "toon"` is short for `{ "type": "toon" }`. On a GLB model a `type` converts every material (colour,
texture, normal and emissive maps and alpha carry over); without one the file's materials stay and `outline`, `rim`
and `emissive` still apply. A Script object opts in by having a `material`: the meshes its `build` returns are styled.

**Lights over time.** A light with an `id` takes events with `"obj": "<light id>"`: `intensity` (`value` ≥ 0),
`color` (`value`), `position` / `moveTo` (`value` / `position`, directional and point lights) and `lookAt` (`target`:
an object id or `[x, y, z]`, directional lights). They tween and conflict like object properties. `stateAt` returns
every drawn light at `t` as `lights` (the default lights when the scene has none). Shadows: any light with `shadow`
turns on the shadow map (PCF; `radius` softens it, `area` is a directional light's shadow box half-size, default 10)
and every object then casts and receives shadows.

**Atmosphere.**

| Field | Notes |
|---|---|
| `world.fog` | `{ type: "linear" (default) \| "exp2", color (default the background), near (10), far (60), density (0.03, exp2) }` |
| `world.sky` | procedural sky (three.js `Sky`): `{ elevation (°, -90..90, default 20), azimuth (° around y, 0 = +z, 90 = +x, default 180), turbidity (8), rayleigh (2), mieCoefficient (0.005), mieDirectionalG (0.8), light }`. `light` names a directional light the sun places: at its `lookAt` + 30 units towards the sun, so moving the sun moves its light and shadows. A sky replaces the background colour and turns on ACES tone mapping (it is HDR) |
| `world.environment` | `{ file, background? }`: an equirect `.hdr` (RGBELoader) or `.jpg` / `.png` / `.webp` in `files`, prefiltered (PMREM) as the scene's environment for reflections and image-based light; `background: true` also shows it behind everything |

**Post-processing** (`world.post`): the scene through an EffectComposer — render, SSAO, bloom, depth of field, the
output pass (tone mapping and sRGB), a grade pass and anti-aliasing.

| Field | Notes |
|---|---|
| `toneMapping` | `none`, `linear`, `reinhard`, `cineon`, `aces`, `agx` (default `aces` with a sky, else `none`) |
| `exposure` | 0–8 (default 1; with `none` an exposure other than 1 uses linear tone mapping) |
| `contrast`, `saturation` | 0–3 (default 1) |
| `lift`, `gamma`, `gain` | `[r, g, b]`: lift −1..1 (default 0), gamma 0.1..5 and gain 0..4 (default 1) |
| `vignette`, `grain` | 0–1 (default 0); the grain pattern is seeded by the frame's time |
| `bloom` | `true` or `{ strength (0.6), radius (0.4), threshold (0.85) }` (UnrealBloomPass, on the linear HDR picture) |
| `dof` | `true` or `{ focus (units from the camera, 6), aperture (0–0.2, 0.01), maxblur (0–0.05, 0.01) }` (BokehPass) |
| `ssao` | `true` or `{ radius (0.5), minDistance (0.001), maxDistance (0.1) }` |
| `aa` | `fxaa` (default), `smaa`, `none` |

**Look events.** The pseudo-objects `"post"`, `"fog"` and `"sky"` take events like `"camera"` (all with `value`):
post `exposure`, `contrast`, `saturation`, `lift`, `gamma`, `gain`, `vignette`, `grain`, `bloomStrength`,
`bloomRadius`, `bloomThreshold`, `dofFocus`, `dofAperture`, `dofMaxblur` (a focus pull is a `dofFocus` tween); fog
`color`, `near`, `far`, `density`; sky `sunElevation`, `sunAzimuth`, `turbidity`, `rayleigh`. `stateAt` returns them
resolved at `t` as `post`, `fog` and `sky`. An event on one the scene doesn't have warns (it changes nothing); a call
for an effect that is off (`bloomStrength` without `bloom`) warns too. **Compatibility:** an object whose id is `post`,
`fog` or `sky` keeps those events (old scenes), and the validator warns that the world's one can't be animated.

**Export supersampling.** `world.export.supersample` (1–4) renders export frames at that many times the size (at most
8192 px a side); the frame is fitted into the export canvas like any frame, so drawing it scales it down. The preview
stays at 1×.

**Rendering.** Materials, outlines, fog, shadows and tone mapping use core three.js. Post-processing, `Sky` and
`RGBELoader` come from one vendored bundle of the three.js 0.160 addons (`public/vendor/three-look-0.160.0.min.js`,
built by `scripts/vendor-three-look.mjs`, pinned by SRI, the library `three-look`), loaded only by pages that use them.
Every value arrives per frame in the state; `composer.render(0)` never reads a clock, and SSAO's kernel comes from the
clip runtime's seeded random numbers in a fixed build order, so preview, export and any seek order give the same
frame. The page is rebuilt only when the look's structure changes (materials, which post passes, fog type, sky,
environment); animated values never reload it.

**Benchmark shot.** `src/v2/domain/__fixtures__/benchmarkShot.ts` (also `public/samples/scenes/benchmark-shot.scene.json`)
is the epic's dusk village street, re-rendered at the end of every phase. Phase 1 renders:
[before](benchmark/phase1-before.jpg) (the same shot without the Phase 1 fields) and [after](benchmark/phase1-after.jpg).
Phase 2 (characters): [after](benchmark/phase2-after.jpg) (its "before" is Phase 1's after). Phase 3 (cameras):
[after](benchmark/phase3-after.jpg) — a wide establishing shot, a handheld follow, an orbit and a close-up with a focus pull.

## Characters (Scene Phase 2, #351)

An object with `character` is a humanoid. Every field is optional; a scene without characters renders as before.

| Field | Notes |
|---|---|
| `character.body` | the **built-in mannequin** (an object with no `model`): `{ height (units, default 1.7), skin, cloth, pants, hair, shoes }` — a stylized wooden-doll body with a face (eyes, brows, mouth) |
| `model` + `character` | a **VRM** (`.vrm`, VRoid Studio; loaded with the vendored three-vrm, VRM 0.x turned to face +z) or a **humanoid GLB** (`.glb`) |
| `character.rig` | GLB only: `"auto"` (default: Mixamo names, `pelvis` / `upperarm_l` / `thigh_r`… are recognised) or `{ "<humanoid bone>": "<node name>" }` with VRM bone names (`hips`, `spine`, `chest`, `upperChest`, `neck`, `head`, `left/rightShoulder`, `UpperArm`, `LowerArm`, `Hand`, `UpperLeg`, `LowerLeg`, `Foot`, `Toes`, `Eye`). Missing required bones are warned about |
| `character.idle` / `walk` / `run` | the clips used for idling and locomotion (default the built-in `idle`, `walk`, `run`) |
| `character.blink` | automatic blinking, seeded by the object's id (default `true`) |
| `character.expressions` | expressions from 0 s: `happy`, `angry`, `sad`, `surprised`, `relaxed`, `blink`, the visemes `aa`, `ih`, `ou`, `ee`, `oh` and (Phase 9) the blended `laugh`, `worried`, `tired`, `thinking`, `disgusted`, `shy`, `smirk`, `determined` (0–1) |

**Animation.** Clips are defined on a **normalized humanoid** (T-pose, facing +z, y up, every rest rotation identity)
and mapped onto each rig: the mannequin directly, a VRM through its normalized bones, a GLB through each bone's rest
rotation. Built-in clips: `idle` (4 s loop), `walk` (1 s cycle, 1.3 m per cycle at 1.7 m tall), `run` (0.7 s, 2.6 m),
`sit` (a pose), and the upper-body gestures `wave`, `nod`, `point`, `talk`. The **animation library**
(`animations: { "<name>": { file, clip?, rig?, stride?, length?, loop?, mask? } }`) adds clips from animation-only GLBs
in `files` (e.g. Mixamo exports, FBX converted to GLB): their tracks are converted to the normalized humanoid
(`rig` maps the file's bones, `"auto"` by default) and the hips keep only their height (root motion is the walk's job);
`stride` is metres per cycle for a walk or run, `mask: "upper"` makes it a gesture.

**Character calls** (events on a character; the base calls `position` / `moveTo`, `rotation`, `scale`, `visible`,
`opacity` still work, and a character's `lookAt` moves the head):

| Call | Arguments | What it does |
|---|---|---|
| `walkTo` / `runTo` | `path` (a point or a list of points; y is ignored), `speed?` (m/s, default 1.3 / 3.6) | walks along the floor with a trapezoid speed profile; the cycle's time is the distance walked over its stride (scaled by height), so feet don't slide; the body turns towards the path within half a second and rounds corners. No `dur`: its length comes from the distance. A later move cuts it |
| `turnTo` | `target`: object id, point or degrees | turns the body (yaw) over `dur` (default 0.6 s) |
| `lookAt` | `target`: object id, point or `"camera"` (followed live; a character's head height for a character), `weight?` 0–1 | head and neck turn (yaw ±75°, pitch ±35°), blending from the previous look over `dur`; weight 0 looks ahead again |
| `sit` / `stand` | `seat?` (object id or point), `facing?` (degrees or object id; default the seat's rotation) | moves to the seat and blends into the sit pose over `dur` (default 0.8 s), and back |
| `gesture` | `clip`, `fade?` (default 0.25 s) | plays the clip on the upper body over walking or idling, for `dur` (default the clip's length) |
| `play` / `stop` | `clip`, `speed?`, `loop?`, `from?`, `fade?` | a full-body clip instead of idling (cross-fades like model clips) |
| `expression` | `value`: `{ happy: 1, … }` | tweens expressions over `dur` |
| `speak` | `text` or `visemes` (`[[seconds, aa \| ih \| ou \| ee \| oh, weight], …]`) | lip sync over `dur`: visemes from the text's syllables spread over `dur` (vowels pick the viseme; CJK characters count one each), or precomputed visemes. The editor's **From audio file…** decodes a file and computes visemes from its energy and low / high band shares (`audioVisemeFrames`, `visemesFromEnergy`, pure), stored in the event |
| `pickUp` / `drop` | `object`, `hand?` (right / left); drop `position?` | the object follows the hand bone until dropped; drop puts it down (default in front of the character) |

**State.** `stateAt` gives each character `{ height, layers: [{ clip, time, weight, loop, mask }], look?: { target,
weight }, expressions }` and each held object `held: { by, hand }`. Layers bottom to top: `play` clips (else idle),
blended into walking / running by speed, then the sit pose by its weight, then gestures (upper body).

**Faces.** VRM: its expressions (presets). GLB: morph targets matched by name (`happy` / `joy` / `smile`, `blink` /
`eyesClosed`, `aa` / `a` / `viseme_aa`, …). Mannequin: eyes close and widen, brows tilt, the mouth opens and smiles.

**Not yet** (later phases): retargeting between rigs with
very different rest poses beyond rest-rotation correction, and lip sync from a project audio asset by id (use the
editor's audio file picker or give visemes).

## Cinematography (Scene Phase 3, #352)

Several cameras, cuts between them, lenses and camera moves. Every field is optional; a scene with one camera renders
as before (its state has no new fields).

| Field | Notes |
|---|---|
| `world.cameras[]` | `{ id, name?, position, lookAt, fov?, lens? }`: more cameras besides the default `camera` (`world.camera`). Ids are unique among objects, lights, post / fog / sky and cameras |
| `lens` (on any camera, `world.camera` too) | `{ focalLength (mm, 4–1200), sensor (mm wide, default 36 = full frame), focus (a distance, or an object id — followed; a character's eyes), fStop (0.7–64) }`. A focal length replaces the fov (vertical fov of a 16:9 frame); focus and f-stop drive `world.post.dof` while the camera is seen (aperture ≈ 0.028 / f-stop) |
| `shots[]` | `{ at, camera, name? }`: the camera seen from `at` on (sorted by time; before the first shot the default camera). One scene becomes a cut sequence |

**Camera calls.** Every camera (`"obj": "camera"` or its id) has `position` / `moveTo`, `lookAt`, `fov` and:

| Call | Arguments | What it does |
|---|---|---|
| `focalLength` | `value` (mm) | zoom (tweens the fov) |
| `focus` / `fStop` | `value`: a distance or an object id / an f-stop | the lens's focus and aperture |
| `rackFocus` | `to`, `from?` (distance or object) | pulls focus over `dur`, then keeps following the object |
| `dolly` | `path` (points: a Catmull-Rom spline from where the camera is) or `distance` (along the view) | moves over `dur` |
| `truck` / `crane` | `distance` | moves sideways (right +) / up, the aim moving with it |
| `orbit` | `to` (degrees), `from?`, `target?` (object or point; default the aim), `radius?`, `height?` | circles the target over `dur` (an object target is followed; it glides onto the circle in 0.5 s) and holds the end |
| `follow` | `target` (object), `offset?` (default where the camera is now), `damping?` (s, default 0.4) | follows at the offset, looking at it; smoothed with a weighted look-back over the subject's path (no state between frames); `dur` 0 = until the camera's next move |
| `handheld` | `amplitude?` (default 0.03), `frequency?` (Hz, default 1.2), `seed?` | seeded smooth shake added on top, ramping in and out; `dur` 0 = until the next handheld (amplitude 0 stops) |
| `frame` | `subject`, `shot?` (`wide`, `full`, `medium`, `closeup`, `extreme-closeup`), `angle?` (`front`, `left`, `right`, `back`, `three-quarter-left`, `three-quarter-right`), `height?` (`eye`, `low`, `high`, `overhead`) | composes the shot from the subject's height and facing where it is when the move ends, at the camera's fov; moves there over `dur` |

All of them are computed from the document and `t` (camera chains may compute a value from the time itself and hold
their end), so a frame is the same in preview, export and any seek order. `stateAt` gives `camera` (the seen one)
and, with more cameras or shots, `cameraId` and `cameras` (every camera's pose). A character's `lookAt "camera"`
looks into the camera being seen.

**Editor.** Scene > Cameras and shots: the cameras (each with its own track and form — name, fov or focal length,
sensor, position, aim, focus, f-stop, and every move in its add-event list), Add camera (from the view at the
playhead), the shots (time and camera) and Cut at the playhead; a shot strip under the ruler shows which camera is seen
when. **Not yet:** splitting a scene clip into shot sub-clips on the main timeline, a viewfinder per camera, and
rule-of-thirds / safe-area overlays; the Edit view draws the camera being seen.

## AI cooperation loop (Scene Phase 4, #353)

Phase 4 adds no new fields: `dionysus.scene/1` is unchanged and every scene renders exactly as before. What it adds is
a set of **semantic operations** that write the Phase 1–3 fields and events for you (`src/v2/domain/sceneStage.ts`,
pure and deterministic), a way for an agent to **look at its own work**, and **storyboard → scene** drafting. The agent
writes and checks the scene; the user refines it in the editor.

**Staging** (`stage_scene`). A brief places set pieces, characters and cameras and sets the mood in one step:

```json
{
  "name": "Village street", "durationSec": 12, "stage": { "width": 14, "depth": 8 },
  "mood": { "preset": "dusk-village", "post": "cinematic" },
  "set": [
    { "id": "house", "kind": "house", "at": "back" },
    { "id": "door", "kind": "door", "at": { "near": "house", "side": "front" } },
    { "id": "lantern", "kind": "lamp", "at": "right" },
    { "id": "bench", "kind": "bench", "at": "left" }
  ],
  "characters": [{ "id": "ana", "name": "Ana", "at": "front-left", "facing": "camera" }],
  "cameras": [{ "subject": "house", "shot": "wide" }, { "id": "close", "subject": "ana", "shot": "closeup", "focalLength": 50, "at": 6 }]
}
```

- `kind`: a stylized blockout piece — `house`, `tower`, `tree`, `bush`, `rock`, `lamp` (adds a point light
  `<id>-glow`), `table-lamp`, `bench`, `chair`, `stool`, `sofa`, `table`, `bed`, `shelf`, `crate`, `barrel`, `well`,
  `wall`, `fence`, `door`, `window`, `street`, `rug` (aliases such as cottage, lantern, road, boulder) — a plain shape
  (`box`, `sphere`, `cylinder`, `cone`, `torus`), or `"model"` with `"model"` naming a GLB in `files`. Multi-part pieces
  are several objects: `<id>-roof`, `<id>-crown`, `<id>-light`, `<id>-back`, `<id>-shade`. `size` scales a piece.
- `at`: a spot (`center`, `left`, `right`, `back`, `front`, `back-left`, `back-right`, `front-left`, `front-right`,
  `far-left`, `far-right`, `far-back`; +z faces the default camera), `{ x, z }` / `[x, y, z]` (taken exactly), or
  `{ near: id, side?, distance? }` (doors and windows sit flush on the face and face away from it). Spots and
  neighbours are nudged sideways until nothing overlaps.
- `facing`: degrees (0 = towards +z), `"camera"`, `left`, `right`, `back` or an object id to face.
- `style`: `toon` (default: toon shading with outlines, rim light on characters) or `standard`.
- Cameras are framed on their `subject` with the Phase 3 framing (`shot`, `angle`, `height`); the first is the
  default camera; several cameras become `shots` (at their `at`, or spread over the length).
- Staging an existing scene keeps every object and camera whose id already exists (reported as `kept`) unless
  `replace: true` — re-staging never undoes the user's moves.

**Mood** (`set_mood`): a look preset, `timeOfDay` (`dawn`, `morning`, `noon`, `afternoon`, `golden`, `dusk`, `night`:
world.sky's sun angle driving the directional light `sun`, the hemisphere `fill`, background and exposure; the lights
get those ids if they have none), `palette` (`neutral`, `warm`, `cool`, `teal-orange`, `pastel`, `desaturated`,
`vivid`: the post grade) and `post` (`none`, `soft`, `cinematic`, `dreamy`, `crisp`). With `at` (and `dur`) the time
of day changes from there as events on `sky`, `sun`, `fill` and `post` — dusk falling over a shot.

**Blocking** (`block_action`) compiles plain sentences (or structured beats) into events:

```text
Ana walks to the door, turns to Ben and says "Ready?". Ben sits on the bench.
As Ana talks, camera orbits Ana. Cut to a close-up of Ben.
```

Names are object ids or names (case-insensitive; "the door" finds `door` or a single `front-door`), `camera` is the
camera seen at that moment, other cameras by id or name, and "who" refers to the one just named. Characters walk / run
to (stopping beside the target, on their side of it, never inside it), turn to, look at, sit (on the nearest seat if
none is named), stand, wave / nod / point (at), say "…" (lip sync), talk, pick up, drop and smile / frown / look
surprised. Cameras push in, pull out, zoom, orbit, follow, crane, truck, rack focus, go handheld, frame, or cut to a
shot (a new camera framed on the subject plus a shot). Beats run one after another from `at`; a walk takes as long as
its distance needs; "as / while" starts with the previous beat (an "as" clause that repeats it adds nothing). Clauses it
can't read are returned in `skipped` with the reason; nothing else changes for them. The planned length grows to fit.

**Presets** are plain JSON (`SCENE_PRESETS` in `sceneStage.ts`; `list_scene_presets` returns them):

- Looks (`{ kind: "look", world: { background?, lights?, sky?, fog?, post? }, objects?, files? }`, `null` removes an
  entry): `dusk-village`, `golden-hour`, `noon-sunny`, `interior-lamp`, `rainy-night` (adds a deterministic rain
  Script object), `moonlit`, `overcast`, `studio`. A look replaces the lights; a lamp's `<id>-glow` light stays.
- Camera rigs (`{ kind: "rig", dur, events: [{ obj: "$camera", call, args, dur?: "$dur", ease?, after? }] }`, with
  `"$subject"`; an orbit's `turn` is degrees from the camera's current angle): `push-in`, `pull-out`, `orbit-reveal`,
  `handheld-follow`, `crane-up`, `wide-to-closeup`, `rack-to-subject`.

`apply_scene_preset` takes an id or a preset object of the same shape, so agents and users can keep their own.

**Review** (`review_scene`, `check_scene`). `review_scene` renders the scene — only it, through the export renderer —
at the given times (default: just after, in the middle of and just before every shot, or spread over the length) as one
labelled contact sheet image returned to the agent, optionally through one `camera`. Both run the automatic checks
(`checkScene`):

| Check | When |
|---|---|
| `overlap` | Two visible objects' boxes intersect by more than a fifth of the smaller one (the floor, flat pieces, Script objects, a seat being sat on and held objects are left out). |
| `out-of-frame` | A character the camera is aimed at (its `frame` / `follow` / `orbit` / focus subject or lens focus), or any character when none is in frame, is outside the frame or behind the camera. |
| `occluded` | A character the camera is aimed at (as above) is in frame, but the lines from the lens to its middle and its head both pass through a solid object's box. |
| `head-cut` (info) | A character's middle is in frame but its head is above the top edge. |
| `camera-inside` / `camera-below-floor` | The camera seen at that time is inside an object's box, or under y = 0 with a floor. |
| `dark` / `bright` | `review_scene` only: a frame's mean luma is under 38/255 or over 60% near black (dark), or over 218/255 or 35% blown out (bright). |

Each problem has `at`, `camera`, `objects`, a `message` and a `fix` hint. The loop the agent follows (AI rule 79):
build, review, correct, review again, then hand over to the user.

**Storyboard → scene** (`draft_scene_from_shot`, and *Draft scene from the prompt* on a scene shot or scene asset in
the storyboard). The shot's prompt, camera note, length and reference assets become a brief: the mood from its words
(dusk, rain, interior, night …), set pieces from the nouns it names (with simple counts: "two houses"), its character
references as characters (else a hero when it mentions a person), a camera framed on the first character, and the
blocking its prompt describes. The draft is stored as a new version of the scene asset. **Regenerating keeps the
user's edits**: the current version wins wherever ids match (objects, cameras, lights, look, shots and the events on
its objects); only objects, cameras and lights with new ids (and their events) are added.

**Editor.** The scene editor's *Direct* section (desktop: under Cameras and shots; phone: *Direct* in the scene
toolbar) offers the same operations: apply a look preset, apply a mood (time of day, optionally over time from the
playhead; palette; post), add a camera rig at the playhead, *Block it* from text at the playhead, and *Check scene*
with a Go to per problem. Each is one undo step of the editor.

**Benchmark.** `src/v2/domain/__fixtures__/benchmarkBrief.ts` makes the benchmark shot the Phase 4 way: the epic's
one-paragraph brief → `stage_scene` + `set_mood` (night falling) + `block_action`, then review → correct → review:
the first review finds the hero outside the orbit and close-up cameras (framed where the hero stood at 0 s), so they
are framed on the hero at their cuts; the second finds the orbit camera seeing the hero through the house corner, so it
takes the next angle; the third is clean (`sceneStage.test.ts`). The rendered review (`review_scene` in Chrome) also
found the night frames too dark (mean luma 17–31 / 255), fixed with `set_mood` dusk. Looking at the sheet, the hero
ended its walk against the house wall, so the walk now ends in the street; the elder sits on the bench.
[Before](benchmark/phase4-before.jpg) (the first draft: cameras behind the hero, night too dark) and
[after](benchmark/phase4-after.jpg) the corrections.

## World building (Scene Phase 5, #354)

Phase 5 adds optional fields only; a scene without them renders exactly as before. An object becomes a **world piece**
with one of `terrain`, `scatter`, `water` or `particles` (not with `script` or `character`; only a scatter may have a
`model`). Its base properties and events (position, visible, opacity …) work as for any object, so fireflies can fade in
with an `opacity` event. Everything is placed by the pure domain (`src/v2/domain/sceneWorld.ts`) from the scene alone —
terrain heights and layer weights, scatter copies, water centre lines — and handed to the page, and every animated
value (wind sway, ripples, particles) is a function of `t`: preview, seek and export give the same frame.

```json
{
  "world": { "wind": { "strength": 1.2, "speed": 1, "direction": 20 } },
  "objects": [
    { "id": "terrain", "material": { "type": "toon", "steps": 3 }, "terrain": {
      "size": [70, 60], "height": 1.6, "rim": 7, "noise": { "scale": 9, "seed": 3 },
      "flat": [{ "at": [0, 0], "size": [16, 9], "height": 0, "blend": 4 }],
      "layers": [{ "color": "#6a9446" }, { "color": "#8c8478", "slope": [28, 90] }, { "color": "#93b05a", "height": [3, 99] },
                 { "color": "#a08a66", "paint": [{ "at": [4, 3], "radius": 1.5 }] }] } },
    { "id": "forest", "model": "pine.glb", "size": 4.6, "scatter": { "count": 90, "area": [56, 40], "spacing": 2.6,
      "scale": [0.75, 1.35], "wind": 0.35, "exclude": [{ "at": [0, 0], "size": [16, 8] }], "lod": { "distance": 140 } } },
    { "id": "grass", "model": "grass.glb", "size": 0.45, "scatter": { "count": 4000, "area": [34, 21], "wind": 1.2, "vary": 0.25 } },
    { "id": "stream", "position": [0, 0.04, 4.4], "water": { "path": [[-24, 0.6], [-7, -0.4], [6, 0.5], [24, -0.3]], "width": 1.8 } },
    { "id": "fireflies", "opacity": 0, "particles": { "preset": "fireflies", "area": [14, 2.4, 8] } }
  ],
  "library": { "pine.glb": { "title": "Pine tree", "author": "Dionysus", "license": "CC0-1.0", "pack": "Dionysus starter pack" } }
}
```

**`terrain`** — ground. `size` (number or `[w, d]`, default 40) centred on the object's position (a terrain doesn't
turn or scale), `resolution` (8–256 segments, default 64), `height` (hill height, default 2) from seeded fractal noise
`noise { scale (feature size, default 12), octaves (1–6), seed }` or a `heights` grid (rows back to front, values 0–1 ×
`height`), `rim` (extra height rising to the edges, to hide the horizon), `flat` areas (`{ at: [x, z], radius |
size: [w, d], rotation?, height?, blend? }`, world coordinates) and `flatUnder` (default true: the ground is flat
under the scene's other objects, at the height they stand on). Water carves its bed (`water.depth`). `layers` (up to 4):
the first covers everything; each later one covers where its `height` band `[min, max]` and / or `slope` band
`[min°, max°]` holds, or where it is painted (`paint: [{ at, radius, strength? }]`, a soft ragged brush). A layer is a
`color` times an optional tiled `texture` (an image in `files`, e.g. an ambientCG colour map, every `tile` units).
The object's `material` (toon / standard) shades it.

**`scatter`** — many copies of the object's `model` (a GLB, fitted by a number `size` like any model) or of its
`shape` (standing on the ground). `count` (≤ 20000, default 200) placed by `seed` over `area` (number or `[w, d]`
around the object's position; `round` for an ellipse), at least `spacing` apart, `scale` `[min, max]`, random turn
within `rotation` degrees (default 360), lean up to `tilt` degrees, shade variation `vary` (0–1). Copies keep off the
scene's other objects (not characters, which move) and water (`avoid`, default true; `margin` default 0.3), off the
`exclude` areas (object ids — with their `<id>-…` parts — or `{ at, radius | size, rotation? }`) and off slopes over
`maxSlope`, and sit on the terrain (`onTerrain`, default true). `wind` (0–4) sways them: the higher a vertex, the more
it moves, along `world.wind.direction`. They are drawn as instanced meshes in 4 × 4 chunks (each culled when off
screen); `lod: { distance }` also skips chunks farther from the camera. Moving the objects they avoid re-places them.

**`water`** — a stylized stream (`path` of `[x, z]` points relative to the object's position, smoothed; `width`,
default 1.6) or pond (`size`, default 8 × 8; `round` for an ellipse). The object's y is the water level. `color`
(shallow), `deep`, `foam`, `foamWidth` (default 0.25), `waves` (ripples 0–1), `speed` (flow, units/s), `depth` (how
deep it carves terrain, default 0.4), `opacity` (default 0.88). Toon light bands from the sun light, a fresnel tint of
the fog / background colour, sun glints, edge foam and flow streaks.

**`particles`** — `preset` `dust` | `fireflies` | `rain` | `snow` | `embers` with `count`, `area` `[w, h, d]` (from the
object's position up), `color`, `size` (world units), `speed`, `seed` and `glow` (additive; fireflies and embers glow by
default, which bloom picks up). They wrap inside their box, drift with the wind, and their opacity follows the object's.

**`world.wind`** — `{ strength (0–10, default 1), speed (0–20, default 1), direction (degrees, 0 = towards +x) }`.
`stateAt` returns it as `state.wind` (only when set).

**`library`** — licence and credit per file: `{ "<file>": { license, title?, author?, source? (https://…), pack?,
kind?, tags? } }`. `license` is required; a `…BY…` licence without an author is a warning. Removing the last object
that uses a model removes its file and its entry. **Starter pack**: stylized low-poly models made by code
(`sceneStarterPack.ts`, CC0, real GLB files with vertex colours and glowing parts): pine, oak (round tree), bush, grass,
flowers, reeds, rock, pebbles, mushroom, log, cottage, lantern, fence. Free CC0 sources for more: Kenney, Quaternius,
Poly Haven (models, HDRIs), ambientCG (textures); the user downloads them and imports them with their licence.

**Recipes** (`addWorldPiece`, the same in the editor, `build_world` and `stage_scene` set kinds): `terrain`, `forest`,
`trees`, `grass`, `flowers`, `bushes`, `rocks`, `reeds`, `stream`, `pond`, `fireflies`, `dust`, `rain`, `snow`,
`embers`, sized for a stage (default 12 × 8) and merged with your own fields. In `stage_scene` a terrain replaces the
ground plane; `check_scene` ignores world pieces and warns when a camera is under the terrain.

**Editor**: Scene › **World** (desktop panel; phone: World in the scene toolbar) — recipes, wind, the asset library
(Place or Scatter a starter model, the scene's files with licence and credit, Import asset with licence fields, links
to CC0 sources); Add object › World; a world piece's own fields (and all of them as JSON) in its properties.
**Agent**: `build_world`, `list_scene_library`, `set_scene_library`, `terrain` / `scatter` / `water` / `particles` in
object props, `wind` in `set_scene_world`.

**Benchmark.** The shot rebuilt on rolling terrain with a pine forest and swaying grass from the starter pack, a stream
in front of the street and fireflies fading in at dusk: [before](benchmark/phase5-before.jpg) (the Phase 4 shot) and
[after](benchmark/phase5-after.jpg).

## Shared asset library (Scene Phase 6, #361)

Scenes **refer** to assets instead of embedding them. `assets` maps a file name to an asset id, and every field that
names a file — `model`, a scatter's model, `animations[…].file`, `world.environment.file`, a terrain layer's
`texture` — works with that name:

```json
{
  "assets": { "tavern.glb": "tavern", "character-woman.glb": "character-woman", "anim-walk.glb": "anim-walk", "sky-dusk.hdr": "sky-dusk" },
  "animations": { "anim-walk": { "file": "anim-walk.glb", "clip": "Walk_Loop", "stride": 1.3 } },
  "world": { "environment": { "file": "sky-dusk.hdr" } },
  "objects": [
    { "id": "inn", "model": "tavern.glb", "size": 9, "position": [4, 0, -6] },
    { "id": "ana", "model": "character-woman.glb", "size": 1.68, "character": { "walk": "anim-walk" } }
  ]
}
```

The player (`render/sceneAssetFiles.ts`) fills the files in before the scene is drawn — in preview, export, the
Edit view and `review_scene` — loading each file once and only the ones the scene uses. The stored scene never holds
them, so a scene with real assets stays a few kB. Embedded `files` keep working; a name in both uses the embedded
file. Validation counts a ref as a file, warns about an unknown built-in id (with the closest one) and checks project
ids (`my/…`, `polyhaven/…`) when the scene is drawn; `check_scene` sizes built-in models from the catalog before
their file is loaded.

**Built-in CC0 set** (`public/assets/scene/`, catalog `domain/sceneAssetCatalog.ts`, manifest and `CREDITS.md` next
to the files; built by `scripts/scene-assets/build.mjs` from the source packs): about 21 MB in all, loaded only when a
scene uses an asset (a typical shot loads 3–6 MB).

| Kind | Assets | From (all CC0 1.0) |
|---|---|---|
| `model` | 6 houses assembled from modular walls and roofs (`house-cottage`, `house-timber`, `house-tall`, `house-wide`, `tavern`, `shop`), carts, market stalls, bench, stool, lantern post, fountain, banners, fences, hedges, windmill sails, water wheel, stairs, road tile, rocks, town trees | Kenney Fantasy Town Kit |
| `model` | oaks, leafy and tall trees, pines, bushes, grass, flowers, mushrooms, rocks, logs, stump, lily pad, campfire, tent, signpost, pot, wheat, pumpkin, bridge, rail fence, obelisk | Kenney Nature Kit |
| `character` | `character-woman` (villager), `character-man` (villager with a beard), `character-ranger` (hooded) — rigged (UE mannequin bones, `rig` auto), dressed | Quaternius Universal Base Characters + Modular Character Outfits – Fantasy |
| `animation` | `anim-idle`, `anim-talk`, `anim-walk`, `anim-walk-formal`, `anim-jog`, `anim-sprint`, `anim-sit-down`, `anim-sit`, `anim-sit-talk`, `anim-stand-up`, `anim-interact`, `anim-pick-up`, `anim-dance`, `anim-crouch`, `anim-kneel-work`, `anim-hit`, `anim-cast`, `anim-jump` (one clip per skeleton-only GLB; walking clips carry their stride) | Quaternius Universal Animation Library |
| `hdri` | `sky-day`, `sky-sunset`, `sky-dusk`, `sky-night` (1K .hdr) | Poly Haven |
| `texture` | `tex-grass`, `tex-cobblestone`, `tex-dirt`, `tex-rock`, `tex-forest-floor`, `tex-snow` (1K diffuse) | Poly Haven |

Clips play on any character (the built-in mannequin, VRM, the built-in characters, Mixamo rigs): they are retargeted
like Phase 2 library clips. A clip's name in the scene's library is its id (`anim-walk`), so it never hides a
built-in clip.

**Project library** (`Project.sceneLibrary`, optional within schema 3.1): entries `{ id, title, kind, tags?, style?,
license, author?, source?, pack?, file?: { blobKey, name, mime, bytes }, size?, bounds?, clip?, block?, createdAt? }`.
File kinds (`model`, `character`, `animation`, `texture`, `hdri`) are one blob each, stored once for every scene of
the project, carried once by project export and kept by the blob GC. **Building blocks** — `character` (one object
with its model, body and clips), `location` (set pieces and world pieces, positions relative to their centre, plus the
wind) and `rig` (a camera with its moves) — are saved under a name and placed in any scene by id or by that name
("Ana", "the tavern"); their objects get free ids (a character takes its name as id), renamed ids and files are
followed, and `at` moves them. Embedded files of a saved block go to the library once and the block refers to them.
Ids: built-in ids are plain, project ids start with `my/` (imports and blocks) or `polyhaven/` (fetched on demand).

**Poly Haven on demand**: `search_assets` with source `polyhaven` searches its HDRIs and textures through its open API;
using one (`use_asset "polyhaven/<id>"`, or the browser's Poly Haven tab) downloads it at 1K into the project library
with its licence and author.

**Editor**: Scene › **World** › Asset library (desktop panel and phone sheet): search, kind filters (models,
characters, clips, skies, textures, saved blocks), where (everywhere, built-in, this project, Poly Haven), thumbnails;
Add (models, characters, clips), Scatter (models), Sky (HDRIs), Place (blocks); the scene's refs with credits; Save
character / location / camera rig to the project library; Import into the project library (GLB, VRM, clip, texture,
HDRI) with licence and credit. The Phase 5 starter pack and per-scene embedding stay below it.
**Agent**: `search_assets` (compact: id, title, kind, tags, kB), `use_asset` (one asset or block by id or name; also
in `apply_scene_edits`), `save_asset` (a block from a scene, a file import with its licence, or removal);
`stage_scene` takes asset ids for `model` set pieces and characters (`model`, or `use` for a saved character) and
places saved locations, and `build_world` scatters asset ids.

**Benchmark.** The shot rebuilt from the built-in set — Kenney houses and a tavern, lantern post and bench, Fantasy Town
pines and Nature Kit oaks, grass and flowers, a Quaternius villager walking with library clips and a bearded villager on the bench,
a Poly Haven dusk sky for reflections: [before](benchmark/phase6-before.jpg) (the Phase 5 shot) and
[after](benchmark/phase6-after.jpg); the scene is 8 kB of JSON (Phase 5: 167 kB with embedded starter models). A second
scene reuses "Ana" and "the village" by name without copying a file: [reuse](benchmark/phase6-reuse.jpg)
(`src/v2/domain/__fixtures__/benchmarkAssets.ts`).

## Templates and compact reads (Scene Phase 7, #362)

Nothing new in the format: templates produce ordinary `dionysus.scene/1` scenes, and compact reads and diff results are
how the agent tools answer.

**Scene templates** (`domain/sceneTemplates.ts`): whole starting scenes — set, lighting and mood, world pieces,
characters in roles, cameras with shots — built from the Phase 6 built-in CC0 set by reference (no file is embedded).

| Template | What is in it | Roles | Cameras |
|---|---|---|---|
| `village-street` — Village street at dusk | cobbled street, timber house, cottage, tall house, tavern, lantern post (glow + light), bench, oaks, pine forest, grass, flowers, stream, fireflies, dusk sky | `hero` (walks the street), `elder` (on the bench, watching) | wide, `orbit` (full shot of the hero), `close` (close-up, 50 mm) |
| `forest-clearing` — Forest clearing | campfire with embers and light, fallen log, tent, rocks, stump, mushrooms, bushes, oaks, tall-pine ring, grass, yellow flowers, dust motes | `ranger`, `friend` (on the log) | wide, `medium`, `fireside` (across the campfire) |
| `tavern-interior` — Tavern interior | plank floor, walls and beams, bar with shelf and barrels, hearth with fire and sparks, two tables with stools, hanging lanterns, night windows | `keeper` (behind the bar), `patron` (on a stool) | wide, `medium` (at the table), `close` |
| `rooftop-night` — Rooftop at night | slate roof with parapet, chimney, water tank, antenna, lamp, a moonlit town of rooftops below in fog | `watcher` (at the parapet), `visitor` | wide, `over` (over the shoulder), `close` |
| `beach-golden` — Beach at golden hour | sand terrain, the sea (a wide pond with waves), driftwood, rocks, crooked trees, dune grass, signpost, sunset sky | `walker` (along the shore), `sitter` (on the driftwood) | wide, `full`, `close` |
| `classroom` — Classroom | blackboard, teacher's desk, two rows of desks and stools, shelf, plant, daylight windows, ceiling lights | `teacher`, `student` (at a desk) | wide, `medium`, `close` |

Overrides (the agent tool `use_template` and the editor take the same):

| Override | Effect |
|---|---|
| `timeOfDay` | Relights the template (outdoors: sky, sun, fill, background, exposure as `set_mood`; indoors and sky-less nights: the sun and fill lights only). The template's own time keeps its look as authored. |
| `timeTo` | The light changes to this time of day from 20 % of the length over 65 % of it (events). Night-only pieces (fireflies, embers) fade in as the light fades, out as it comes back, and are left out by day. |
| `palette`, `post` | The post grade and preset (as `set_mood`). |
| `characters` | Fill the roles in order: a name (`"Ana"` → id `ana`, the role's default character), or `{ id?, name?, asset?: a character asset id or "mannequin", use?: a saved character, height?, body? }`. More than the roles stand beside the first; `[]` leaves them empty (cameras framing a role fall back on a set piece). Built-in characters idle and walk with the Universal Animation Library clips; seated roles sit from 0 s and look at the role they watch. |
| `blocking` | `block_action` text run on the result (from 0.5 s). |
| `durationSec`, `seed`, `name` | The length (cuts scale with it), another arrangement of the scatters, the scene's name. |

Cameras that frame a role are framed on it at their cut with a `frame` event (so they follow the blocking), and after
the blocking they are turned to another angle while the checks find the subject hidden or outside the frame.

A scene made from a built-in template exports at 2× (`world.export.supersample: 2`); set it to 1 for the fastest export.
Scenes and project templates saved before keep their own setting.

**Project templates.** Any scene can be saved as a template (`save_asset` kind `template`, or the editor's *Save as
template…*): a project library entry `{ kind: "template", block: { scene } }` holding the whole scene; its embedded
models and images go to the project library once and the template refers to them (small script files stay in it).
`use_template` takes the same overrides — its characters are its roles (a new name renames one, an asset or a saved
character replaces it and its events and camera subjects follow, fewer characters remove the rest).

**Compact reads.** `get_scene` and `list_scene_objects` answer in one-liners by default:

```text
house "Timber-framed house": model house-timber at [1.2, 0, -5.2] size 7.9
hero "Hero": character character-woman at [-5, 0, 0.6] h 1.68 turn 90°
grass: scatter grass-tall ×5000 size 0.5
#12 0.5s hero.walkTo path=[[2.51,0,-1.25]]
#4 2.8s+9.1 sky.sunElevation value=-8 ~inOutSine
```

— objects, lights, cameras, shots, the world and look in a few lines, the asset ids and the problems (counts and the
first few); files, functions and calls are left out (`list_scene_objects` names the calls per group of objects).
`detail` expands one item: an object id (its JSON, a Script's code, its calls with argument types, its events), a
camera or light id, `post` / `fog` / `sky` / `world`, or an event index (the event and its call's arguments).
`full: true` gives the Phase 6 answer (the whole scene JSON; every field and call of every object).

**Diff results.** Every edit tool (and `apply_scene_edits`) returns only what changed — `summary` (e.g.
`+2 (cart, asset:cart.glb) · ~1 (world.post)`), `added`, `changed`, `removed` (object ids; events as
`#index obj.call@time`; `light:<id>`, `camera:<id>`, `world.<key>`, `file:`, `asset:`, `clip:`) — with the tool's own
small result (a new id, event indices, beats as one-liners, notes, warnings) and the version, never the whole object or
scene. JSON results are written without indentation.

**Editor**: Scene › **Template** (desktop form and phone sheet): pick a template (built-in or this project's), time of
day, light change, palette, post, characters (names in role order) and blocking; *Start from template* replaces the
scene (asked first when it has objects; one step of the editor's undo); *Save as template…* keeps the scene in the
project library (one project undo step).

**Token benchmark** (`npm run bench:scene-tokens`, `src/v2/clipTypes/scene/tokenBenchmark.test.ts`): the benchmark shot
built from its brief through the agent tools, counting calls, characters in and out and images requested
([report](benchmark/phase7-tokens.md)). The Phase 5/6 flow takes 28 calls, 186,859 result characters and 2 contact
sheets; the same calls with Phase 7 results 36,169 characters (−81 %); the template flow 2 calls (`use_template` with
the brief's characters, the light fading to night and the blocking, then `review_scene`), 1,557 result characters
(−99 %) and 1 contact sheet. Renders: [before](benchmark/phase7-before.jpg) (the Phase 6 shot) and
[after](benchmark/phase7-after.jpg) (from the template). Each built-in template as `review_scene` draws it, one frame per
shot: [village street](benchmark/phase7-template-village-street.jpg), [forest clearing](benchmark/phase7-template-forest-clearing.jpg),
[tavern interior](benchmark/phase7-template-tavern-interior.jpg), [rooftop at night](benchmark/phase7-template-rooftop-night.jpg),
[beach at golden hour](benchmark/phase7-template-beach-golden.jpg), [classroom](benchmark/phase7-template-classroom.jpg).

## One-call shots, text-first review and sequences (Scene Phase 8, #363)

Nothing new in the format: `film_shot` and `film_sequence` produce ordinary `dionysus.scene/1` scenes, and the new
checks are how the tools answer.

**`film_shot`** (`domain/sceneShot.ts`) makes a whole shot from a few words, in one call:

```json
{ "template": "village-street", "characters": ["Ana", "Ben"],
  "action": "Ana walks to the lantern, turns to camera and waves. Ana says \"Good evening!\"",
  "camera": "wide → slow orbit → medium close-up with a focus pull", "mood": "dusk fading to night", "durationSec": 14 }
```

1. **The set**: a template with its overrides (`characters`, `seed`, the mood as `timeOfDay` / `timeTo` / `palette` /
   `post`), or `scene` (a `stage_scene` brief), or the clip's scene as it is (`clipId` without either).
2. **The mood** in words — a time of day, "X fading to Y" (or `X → Y`: the light changes over the shot), a palette, a
   post preset, a look preset (`rainy`, `interior-lamp` …) — or `{ timeOfDay, timeTo, palette, post, preset }`.
3. **The action**: `block_action` sentences. Without `durationSec` the shot lasts the action + 1.5 s (at least 3 s).
4. **The camera plan**: steps separated by `→`, `->`, `,`, `;`, "then" or "cut to". Each step names a shot size (wide,
   full, medium, close-up / medium close-up, extreme close-up), a move (orbit, push in, pull back, follow, handheld,
   crane, truck, static), "slow", "focus pull" / "rack focus", an angle (profile, from behind, three-quarter) or a
   height (low angle, high angle, overhead). Or steps `[{ shot, move?, focusPull?, angle?, height?, subject?, weight? }]`.
   The plan replaces the set's cameras: the first step is the main camera (a template's art-directed wide pose is kept
   for a wide first step), every other step a new camera (`orbit`, `close`, `medium` …) with a shot. Each is framed on
   the subject (the first character that acts, or `subject`) at its cut with a `frame` event, then its move: `orbit`
   (60°, 35° when slow, around the subject as it moves), `dolly` (push / pull), `crane`, `truck`, `handheld`, `follow`.
   A focus pull is a `rackFocus` from far behind onto the subject early in the shot (lens f/2; `world.post.dof` is
   added). Close-ups get a 50 mm lens (85 mm for extreme close-ups); a subject that walks through a closer shot is
   followed. **Cuts on action**: the cuts split the length evenly by weight and then move to the nearest beat start (a
   turn, a gesture, a line) within 20 % of the length, so each shot shows a whole action.
5. **Review and fix, in words** (up to five rounds): framing cameras whose subject is hidden or out of frame turn to
   another angle or follow it; too small → a tighter shot; feet or head cut off → a wider one; too much headroom →
   framed again; a camera inside an object → another angle; under the ground → a higher angle; screen direction, the
   line or an eyeline broken at a cut → the shot after the cut from the other side; nothing happening at the end → a
   shorter shot (when the length is free), in the middle → a slow push-in.
6. **The light**, when the app can render: the host draws tiny frames (160 px, no image goes back) and measures them;
   frames too dark from some time on get the exposure and the fill raised from a little before, dark throughout raises
   the exposure, too bright lowers it, flat frames raise the post contrast (`fixLight`); measured again (two rounds).

It answers in a few lines — what it made, the shots, what it fixed and what is still open — and with `image: true`
also a small contact sheet:

```json
{ "clipId": "plc_…", "made": "Village street at dusk with hero (character-woman), elder (character-man); 14s; 3 shots; 4 beats; dusk → night.",
  "shots": "0s camera → 6.8s orbit full → 9.9s close closeup (focus pull)",
  "review": "Clean: staging, framing, cuts and pacing checked in words, light measured on 9 frames; no image needed." }
```

**The text-first review** (`domain/sceneReview.ts`, `reviewShotText`; `check_scene` and `review_scene` use it) adds to
Phase 4's staging checks:

| Kind | What it finds |
|---|---|
| `small-subject` | The subject is under 60 % of the height its shot size wants (wide 12 %, full 50 %, medium 100 %, close-up 200 % of the frame's height): too far away. A tiny character in a camera that isn't framing it is a note. |
| `headroom` | Too much space above the head in a medium or close shot (a warning); the head touching the top in a full or medium shot (a note). |
| `limbs-cut` | The feet cut off in a full or wide shot. |
| `composition` | The eyes below the middle of a close or medium shot (the rule of thirds puts them a third from the top): a note. |
| `screen-direction` | A subject moving left → right before a cut and right → left after it (the camera crossed the line). |
| `line-cross` | Two characters seen on both sides of a cut swap sides. |
| `eyeline` | After a cut a character looks away from the side its partner was on before it. |
| `idle` | Nothing happens (no character or camera move, no cut) for max(4 s, 30 % of the length). |
| `flat` | Low contrast (the luma standard deviation under 16) — from the host's histogram, like `dark` and `bright`. |

`check_scene` measures the light from tiny offscreen frames when the app can render (`light: false` skips it), so it
usually answers everything in words; `review_scene`'s contact sheet is 640 px wide by default and is for when the look
itself is in question. Problems have `at`, `kind`, `level` (`warning` or `info` for notes), `camera`, `objects`,
`message` and a `fix` hint.

**`film_sequence`** films a storyboard: one line per shot — `"Ana walks to the lantern | wide → orbit | 5s | night"`
(action | camera plan | seconds | mood; parts may be tagged `camera:` / `mood:`) or `{ action, camera, durationSec?,
mood?, name?, subject? }` — on ONE set: the same template (or brief) and seed, the same characters, the same look.
**Continuity** is automatic: each shot starts where the last ended — the characters' positions and facing, who sits on
which seat (a character that stood up stands), props that were moved or are held, and the time of day (a shot whose
light changed to night starts the next at night; a line's mood changes it). Every shot is filmed and reviewed like
`film_shot`. The clips go back to back on the timeline (one undo step); with `storyboard: true` the storyboard's 3D
scene shots (render `scene`) are filmed from their prompt, camera note and length, their character references fill the
roles, and each becomes a new version of its scene asset.

**Editor**: Scene › **Film a shot** (desktop form; the phone's *Film* tool opens it in a sheet): the set (a template or
this scene as it is), characters, action, camera plan, mood and seconds; *Film shot* replaces the scene (asked first
when it has objects; one step of the editor's undo) and says what it made, fixed and couldn't fix. *Sequence* (one line
per shot) with *Film the sequence after this clip* adds the shots on the clip's track after it (one project undo step).

**Token benchmark** ([report](benchmark/phase8-tokens.md)): the benchmark shot from one `film_shot` call — 1 call,
692 characters in and out, no image, a clean review — against the Phase 7 template flow (`use_template`, then
`review_scene`: 2 calls, 2,471 characters with Phase 8's longer review, 1 contact sheet): −72 % characters and no image;
against the Phase 5/6 flow (28 calls, 190,798 characters, 2 contact sheets): −99.6 %. Renders:
[before](benchmark/phase8-before.jpg) (the Phase 7 template shot) and [after](benchmark/phase8-after.jpg) (from
`film_shot`); [the 4-shot sequence](benchmark/phase8-sequence.jpg), one frame per shot.

## Character acting (Scene Phase 9, #364)

Characters act without the agent animating by hand: a bigger clip library, moods that pick a clip variant and the face
together, foot and hand IK, eyes that lead the head and an expressive face. Every field is optional; a character
without `acting` or a mood is drawn exactly as before. Every pose is still a pure function of the scene and `t`.

| Field | Notes |
|---|---|
| `character.acting` | `true`, or `{ feet?, ground?, eyes?, face?, turn? }` (each default `true` inside the object) — **feet**: foot IK, each foot on the ground under it (no floating or sinking; the hips drop so both legs reach; planted feet lie flat on a slope); **ground**: the body follows the terrain's height as it walks (when it was placed on the terrain); **eyes**: the eyes reach a `lookAt` target in about 0.15 s and the head follows a beat later, small seeded eye movements, a blink when the gaze swings more than 25°; **face**: blended expressions on the mannequin's expressive face, coarticulated lip sync; **turn**: small steps while turning in place. Off when absent. Characters made by templates, `stage_scene`, `use_asset` and the editor get `acting: true` |
| `character.mood` | the mood from 0 s (see below) |

**Clip library.** Added to the Phase 2 clips (all on the normalized humanoid, so they play on the mannequin, VRM and
humanoid GLBs): walks `walkHappy`, `walkTired`, `walkSneaky`, `walkHurried`, `walkProud` (each with its stride);
`turnStep`; idles `idleHappy`, `idleTired`, `idleSad`, `idleNervous`, `idleAngry`, `idleProud`; conversation (upper
body) `listen`, `talkExcited`, `talkAngry`, `think`, `crossArms`, `handsOnHips`; reactions (upper body, once)
`surprise`, `laugh`, `shrug`, `shake`; objects `pickUp` (full body) and `handOver`; sitting poses `sitRelaxed`,
`sitForward`.

**Moods** (`neutral`, `happy`, `sad`, `angry`, `nervous`, `tired`, `sneaky`, `hurried`, `excited`, `calm`, `proud`,
`shy`, `thoughtful`, `surprised`, `bored`): each picks the walk, idle, talk and sit variants, adds a posture on top of
any clip (so a library walk carries it too) and sets the face; the change crossfades over the event's `dur`. A library
clip the character names in `idle` / `walk` keeps playing (the mood then changes its posture and face).

**Blended expressions** `laugh`, `worried`, `tired`, `thinking`, `disgusted`, `shy`, `smirk`, `determined` (0–1, in
`expressions` and the `expression` call) mix the presets (laugh = happy + an open mouth, worried = sad + surprised …),
so they show on VRM and GLB morph targets too; with `acting` the mannequin's face reads them on its own channels: brows
that rise, knit and lift one-sided, lids, happy-eye arcs, a mouth that opens, widens and rounds, a one-sided smile or a
frown, blush.

**Lip sync** (with `acting`): visemes from the text by sound — vowel groups and diphthongs, the lips closing on m / b / p,
rounding on w / oo / sh, pauses at word gaps and punctuation — crossfading from key to key (audio keys too). The
editor's *From audio file…* now follows the energy with a quick attack and slower release and closes the mouth where a
sound ends.

**New and extended calls:**

| Call | Arguments | What it does |
|---|---|---|
| `mood` | `value`: a mood | sets the mood over `dur` (default 0.5 s): variants, posture and face together |
| `walkTo` / `runTo` | + `mood?` | this walk's variant and speed (tired 0.75×, hurried 1.4× … when no `speed`) |
| `sit` | + `pose?`: `upright` (default), `relaxed`, `forward` | the sit pose (without one, a tired or sad mood picks its own) |
| `gesture` | `clip` | `talk` plays the mood's talk variant (`talkAngry`, `talkExcited`) |
| `reach` | `target` (object id, character or point), `mode?` (`touch` default, `point`, `hold`), `hand?`, `weight?` 0–1 | arm IK: the palm on the target, or the arm straight along the line to it; blends over `dur` (default 0.4 s); weight 0 lets go |
| `give` | `object` (held), `to` (a character) | both reach out to the point between them; the object changes hands 0.6 s in |
| `turnTo` | | with `acting`, turns of 20° or more step in place |
| `pickUp` | | with `acting`, the hand reaches for the object first and the character bends down for something low (`pickUp` clip); it takes the object 0.45 s (0.8 s low) in |

**State** (with `acting`): `posture`, `ground: { y, gx, gz }` (the terrain's height and slope under the character, for
the page's foot IK), `eyes: { target?, weight, offset: [yaw, pitch] }`, `hands: [{ hand, target, weight, mode }]`,
`face` (the mannequin's channels) and `mood`; `expressions` carries the presets with blended expressions mixed in.

**Acting in words.** `block_action` and `film_shot` take adverbs that pick the mood for the beat — *nervously, anxiously,
angrily, furiously, tiredly, wearily, happily, cheerfully, sadly, sneakily, stealthily, hurriedly, quickly, in a hurry,
excitedly, calmly, proudly, confidently, shyly, thoughtfully, lazily* — ("Ana walks nervously to the door" = a `mood`
event and `walkTo { mood: "nervous" }`), and new beats: *listens (to X)*, *laughs*, *shrugs*, *shakes her head*,
*gasps*, *thinks*, *crosses his arms*, *puts her hands on her hips*, *gives X to Y*, *touches X*, *becomes / looks /
gets nervous …* (a mood). For acting characters, a line or *talks to* someone makes the speaker look at them and talk
with the hands while the other looks back, listens and nods; *points at X* aims the arm (`reach` point).

**Benchmark** (rendered in Chrome through the agent tools): the benchmark set and cast filmed with one `film_shot` call — the hero walks happily to the elder, they talk (each looks at the other, talks with the hands, listens and nods), she laughs, walks to the lantern, turns to the camera that shows her, smiles and waves: [before](benchmark/phase9-before.jpg) (Phase 8 code: the lines are skipped, no conversation), [after](benchmark/phase9-after.jpg), and [the conversation](benchmark/phase9-conversation.jpg) from a review two-shot. On a hill (`film_shot` with a `scene` brief and a terrain rising 11°): [before](benchmark/phase9-slope-before.jpg) the walker sinks into the slope; [after](benchmark/phase9-slope-after.jpg) she walks up it on the ground and turns and waves there. Revisited frames are byte-identical (the same times rendered, then reversed, then again).

**Editor**: a character's **Acting** check box (and its parts) and **Mood**; the event form has `mood`, `reach`,
`give`, the walk's mood and the sit pose; the expression fields list the blended expressions.

## Style presets and rendering polish (Scene Phase 10, #365)

A style is one word. `world.style` names a preset that sets the materials, outlines, rim light, cel and face shading,
grading, post-processing, shadow filter, lamp halos, water shorelines and scatter sway together. Every field is
optional: a scene without `style` (and without the new fields below) is drawn exactly as before, and every effect is
still a pure function of the scene and `t`.

```json
{ "world": { "style": "anime", "lights": [ … ], "post": { "exposure": 0.9 } },
  "objects": [ { "id": "sign", "shape": "box", "material": { "emissive": "#ffaa33" } },
               { "id": "statue", "model": "statue.glb", "style": "none" } ] }
```

| Preset | Look |
|---|---|
| `anime` | Genshin-like: crisp `cel` shading with cool tinted shadows, clean ink outlines, soft face shading, saturated colour, bloom and god rays, soft PCF shadows |
| `painterly` | BotW-like: wide soft light bands, blue shadows, painted grain and brush strokes (`post.paint`), gentle contrast, blurred (VSM) shadows, light shafts |
| `arcane` | Arcane-like: textured painted surfaces, hard high-contrast light with deep blue shadows and warm orange rims, heavy outlines, canvas texture (`post.paper`), grain and vignette |
| `storybook` | a picture book: pastel banded toon light, thin brown outlines, warm very soft shadows, watercolour-paper texture, warm vignette |
| `diorama` | a tabletop miniature: flat faceted shading, saturated toy colours, soft-edged shadows and a tilt-shift blur |

**How a preset combines with the scene** (`domain/sceneStyle.ts`, `styledDoc`): the stored scene keeps only the word,
so changing it restyles everything.

- **Materials** by kind of object: shapes and models, characters (cel with face shading), terrain and scatters each get
  the preset's material. The preset's shading style (type, bands, outline, rim, cel fields, grain, flat) replaces the
  object's — so a template's toon house look restyles too — while the object keeps its **glow** (`emissive`,
  `emissiveIntensity`), `roughness`, `metalness` and an `unlit` or `keep` type. Water, particles and Script objects keep
  their own look (a Script object with its own `style` takes the preset).
- **An object's `style`**: another preset for that object, or `"none"` for exactly its own material. It works without a
  scene style too.
- **Post**: exposure, depth of field, SSAO and bloom stay the scene's (they are tuned to its light); contrast,
  saturation, gamma and gain multiply; lift adds; vignette and grain take the larger; tone mapping and anti-aliasing are
  the preset's; god rays, brush strokes, paper and tilt-shift are the scene's when it sets them (`godRays: false` turns
  the preset's off), else the preset's.
- **Lights**: shadow-casting lights without a `shadow.radius` get the preset's; point lights without `halo` get its halo.
  **Water** without `shore` gets its shoreline; **scatters** without `fullSway` get it (all presets but `diorama`).
  `world.shadows` (when the scene sets none) is the preset's filter.

Templates and one-call shots take it too: `use_template { style }`, `film_shot { style }` (or a style word in the mood:
"dusk, anime cel"), `film_sequence { style }` for every shot. Words for the presets: *anime cel, Genshin-like,
cel-shaded* → anime; *painterly, painted, BotW-like, Zelda, Ghibli, gouache* → painterly; *Arcane-like, graphic novel*
→ arcane; *storybook, picture book, watercolour* → storybook; *diorama, low-poly, miniature, tilt-shift* → diorama.

**New fields** (each optional; usable without a preset):

| Field | Notes |
|---|---|
| `material.type: "cel"` | anime cel shading: one light band edge, shadows tinted by `shadowColor` (cast shadows join the band and take the tint) |
| `material.threshold` | cel: where light turns to shadow, 0–1 (default 0.5) |
| `material.softness` | cel: the band edge's softness, 0–0.5 (default 0.03) |
| `material.shadowColor` | cel: the colour shadows take (multiplies the surface; default `"#5a5470"`) |
| `material.face` | cel: face shadow control 0–1 on meshes named like *face* / *head* (the mannequin's head, a VRM's face): they shade by the head's facing (skinned too) instead of their normals, so the face takes one clean shadow line and no self-shadow blotches |
| `material.grain` | painted texture 0–1 (standard, toon, cel): brushy breaks in the colour and the light's edge, fixed in world space |
| `material.flat` | `true`: flat (faceted) shading |
| `light.halo` | point lights: `true` or `{ size (units, default 1.2), strength 0–5 (default 0.8) }` — a glow in the air around the lamp (light fog) that follows the light's colour and intensity every frame; a wall or object between the camera and the lamp hides it softly (P108) |
| `world.shadows` | `{ type: "pcf" (default, as before) \| "pcfsoft" \| "vsm" }` — `vsm` blurs each shadow by its light's `shadow.radius` (the softest) |
| `world.post.godRays` | `true` or `{ strength 0–3 (0.6), decay 0.8–1 (0.96), density 0.1–2 (0.8), threshold 0–4 (0.75) }` — light shafts from the sun (the sky's, else the first aimed directional light) through bright gaps; when the sun leaves the frame the shafts carry on from the sky's glow beyond the edge and fade as the sun turns away or sets (P107) |
| `world.post.paint` | 0–1: painterly brush strokes (a Kuwahara filter) |
| `world.post.paper` | 0–1: paper / canvas texture over the picture |
| `world.post.tiltShift` | 0–1: blur away from the middle band (a miniature look) |
| `water.shore` | units (default 0 = off): a depth-aware shoreline — foam where anything (banks, rocks, legs, piers) meets the water and colour that deepens with the real depth below the surface, from a depth pre-pass of the scene |
| `scatter.fullSway` | `true`: shadows and outlines sway with the copies (and copies draw the material's outline) |
| `scatter.lod.simplify` | units: chunks of copies farther than this from the camera draw a simpler mesh (vertex clustering); `lod.detail` 2–32 grid cells across the model (default 6). `lod.distance` (Phase 5 culling) is now optional when `simplify` is given |

**Animated**: events on `"post"` take `godRays` (its strength), `paint`, `paper` and `tiltShift` when declared.

**Validation**: unknown preset words are errors with a suggestion (*"anime cel" → did you mean "anime"?*); an object's
`"none"` without a scene style, a halo on a light that is not a point light, and `lod.simplify` not nearer than
`lod.distance` are warnings.

**Rendering cost** (the benchmark shot, Chrome, 1280×720 frames on the development machine): see
`docs/v2/benchmark/phase10-timing.md` — the style passes stay within the export budget stated there.

**Editor**: Scene › Look has **Style** (with the preset's description) and **Shadow filter**; Post has god rays, brush
strokes, paper and tilt-shift; a point light has **Halo**; an object's Look has **Style**, the **Cel (anime)** material
with its light edge, softness, shadow colour and face shading, **Painted texture** and **Flat shading**; water has
**Shoreline foam**; a scatter has **Shadows and outlines sway too** and **Simpler copies beyond**.

**Agent tools**: `set_scene_world { style, shadows }`, `set_scene_light { halo }`, `set_scene_object { props: { style,
material: { type: "cel", … } } }`, `use_template { style }`, `film_shot { style }`, `film_sequence { style }`.

## Shot clips, framing guides, light polish and characters (P105–P109)

Every field below is optional; a scene without them renders exactly as before.

**Shot clips on the timeline (P105).** A scene with `shots` can be split into one timeline clip per shot. Each clip
plays its shot's stretch of the same scene version (its in point is the shot's `at`), so the timeline plays the same
frames as before the split, and each clip can be trimmed, moved, given transitions or cut away from like any clip.
Before the first shot the default camera is a piece of its own. The pieces carry a `sceneShot { group, index, camera,
name? }` tag on the timeline (not in the scene document). Saving the scene from any piece reaches all of them: a new
version moves the whole group (other clips of the same scene keep theirs, as before), *replace* updates the version they
all show, and a save that moves, adds or removes a shot cuts the group again in place (same stretch of the timeline;
pieces keep their ids by shot). A group that was moved or trimmed apart keeps its clips and says so. Split from the
clip's context menu (**Split into shots**), the scene editor's *Film* page (**Shot clips on the timeline**) or
`split_scene_shots { clipId }`.

**Framing guides and the viewfinder (P106).** `editor` holds how the scene editor shows the scene, never how it renders:

```json
{ "editor": { "guides": ["thirds", "title-safe"], "viewfinder": true } }
```

| Field | Meaning |
|---|---|
| `editor.guides` | Drawn over the editor's Shot (camera) view, the Arrange view's viewfinder and, when asked, `review_scene` sheets: `thirds` (rule of thirds), `action-safe` (93 % of the frame), `title-safe` (90 %, dashed), `center` (a small cross). Safe areas follow SMPTE ST 2046-1 |
| `editor.viewfinder` | The Arrange view shows a small picture through a camera in a corner: the camera selected, else the camera seen at the playhead. Default on; `false` hides it |

Guides never reach a clip frame, the preview or an export: the render reads only the scene, and changing `editor` never
rebuilds the page. Unknown guides and fields are warnings; wrong types are errors. Every camera in `world.cameras` has
a body (blue, with its view cone) in the Arrange view; click one to select it and look through it in the viewfinder.
Editor: the toolbar's **Guides** menu (each guide, and **Viewfinder**). Agent: `set_scene_world { guides, viewfinder }`
(guides: a list, words like "thirds and title safe", `true` / "all", or "none"); `review_scene { guides }` draws them on
the sheet (`true` = the scene's guides, else thirds and title safe; `false` = none; default the scene's).

**God rays with the sun off screen (P107).** With `world.post.godRays`, the shafts no longer stop when the sun leaves the
frame: the pass reads the scene's depth, adds the sky's glow around the true sun direction beyond the edge, and lets it
fade with the angle as the camera turns away. With the sun in view the rays are as before.

**Lamp halos behind walls (P108).** A `light.halo` no longer shows through a wall or an object in front of the lamp, and is
no longer cut hard where a wall touches it. The halo reads the scene's depth: each pixel of the glow fades softly where
the scene in front is nearer than the lamp, and the whole glow fades as a ring of points around the lamp (a quarter of
the halo's size out, so a lantern's own glass or a lamp's shade does not count) is hidden. A halo in open air is as before.

**VRM and humanoid GLB characters (P109).** VRM 1.0, VRM 0.x (turned to face +z like 1.0) and humanoid GLBs with
Mixamo bone names load through three-vrm (the page's loader), map every required bone, act and set expressions, checked
in a real browser (headless Chrome) with a small humanoid made in code (`src/v2/domain/__fixtures__/humanoidModel.ts`,
CC0) instead of a downloaded file. That check found VRM 0.x characters (most VRoid Studio exports before 1.0) acting
mirrored, arms up where they should come down: a VRM 0.x rig's normalized bones keep its own axes, so the page now flips
the pose's x and z for it (VRM 1.0, humanoid GLBs and the mannequin are unchanged).

Before / after (headless Chrome, `review_scene` sheets): god rays as the camera turns away from a low sun behind a fence
([before](benchmark/gaps-p107-rays-before.jpg), [after](benchmark/gaps-p107-rays-after.jpg): the shafts come in from the
edge at 5–6 s and fade out instead of stopping); a lamp behind a wall seen at an angle
([before](benchmark/gaps-p108-halo-before.jpg), [after](benchmark/gaps-p108-halo-after.jpg): no hard-edged glow on the
wall) and lantern halos in a template, unchanged ([after](benchmark/gaps-p108-template-after.jpg)); VRM 1.0, VRM 0.x,
GLB and the mannequin waving ([before](benchmark/gaps-p109-vrm-before.jpg), [after](benchmark/gaps-p109-vrm-after.jpg)).
The editor: [shot clips on the timeline](benchmark/gaps-p105-shot-clips.jpg), [guides in the Shot view](benchmark/gaps-p106-guides.jpg),
[camera bodies and the viewfinder in the Arrange view](benchmark/gaps-p106-viewfinder.jpg).

## 3D models in the project media library (P110)

Nothing new in the scene format: scenes keep referring to project models by id through `assets` (Phase 6), and a
scene with embedded `files` or a per-scene `library` draws exactly as before.

**A media kind.** The project's 3D models — a GLB, a glTF with its `.bin` and textures (packed into one GLB at
import), a VRM character, an animation-only GLB — are the file entries of the project library
(`Project.sceneLibrary`, kinds `model` / `character` / `animation`), shown in the **3D tab** of the desktop asset
browser and of the phone's **Add media** picker (`ui/ProjectModels.tsx`): Import model (with licence, author and
source; the same file again is reused, by content hash), search (title, tags, file and clip names), filters (props,
characters, animations, rigged, with clips), details (summary, clips, licence, the scenes and saved blocks that use
it), **New 3D scene with it** and **Delete**. Entries gain optional fields (schema 3.1 unchanged; older builds ignore
them):

| Field | Meaning |
|---|---|
| `model` | read once at import (`domain/sceneModels.ts`): `format` (glb / gltf / vrm), `bounds` [x, y, z] m, `rig` (humanoid — a VRM or bones that map onto the humanoid, so the character acts; skinned; none), `vrm` ("0" / "1"), `bones`, `missingBones` (an almost-humanoid rig), `clips` [{ name, length }], `meshes`, `nodes`, `triangles`, `materials`, `textures` |
| `thumbKey` | a 256 px PNG thumbnail rendered once at import (three.js), stored with the project; models imported earlier get one rendered on first show |
| `file.hash` | the file's content hash: one file is stored once |

The kind follows the metadata (a humanoid with meshes is a character, clips without meshes an animation) unless the
user picks another. A character's suggested `size` is its height; an animation's first clip is its `clip`.

**Who uses a model.** Each scene version stored from P110 on records the asset ids its `assets` refer to
(`MediaRef.sceneAssets`); versions stored earlier are read once from their blobs. A model is in use while any version
of any scene, or a saved character / location / rig / template, refers to it. Delete warns with the scenes and blocks
that use it (**Delete anyway** is one undo step; those scenes then show the file as missing), Clean up project offers
only models nothing uses (none while a scene can't be read), and project export carries each model and its thumbnail
once (blob GC keeps both).

**Moving embedded models.** Scene › World › Asset library shows **Move to project library** when a scene embeds
`.glb` / `.vrm` files: each distinct file becomes a project model with the credit the scene's `library` gave it (a
file already in the library is reused), and the scene refers to it under the **same file name**, so objects, scatters
and clips that name the file are untouched and the scene draws the same bytes — deterministic as before. One project
undo step for the library, one scene step for the scene. Agent: `move_to_project_library { clipId, files? }`.

**Agent**: `list_project_models`, `import_model` (files { url } / { name, dataUrl } and a licence — only what the user
gave or chose; never third-party downloads without the user's OK), `delete_model` (refused while in use unless
`force`), `new_scene_with_models`; `use_asset` places a model in a scene by id or title; `save_asset { remove }` is
refused while in use unless `force`; `list_unused_assets` / `delete_assets` include `models`.

## Validation

`validateScene` reports errors and warnings with JSON paths (`events[3].args.value: must be [x, y, z] numbers.`):
unknown objects or functions, wrong argument types, unknown params, negative times, bad colours, sizes or shapes,
duplicate ids, overlapping tweens of one property (warning), models that are missing, not GLB or unreadable (warning),
clip and node names the GLB does not have (warning), and `play` / `stop` / `nodes` / `animation` on objects without a
model (error), and for Script objects (P82) a missing file (warning), unreadable or too long code, imports, no `build`
export, syntax errors, bad params, unknown `script` fields and `model` with `script` (errors). The renderer skips anything
invalid instead of failing, and the clip's **Scene** tab in the inspector lists the problems. A document that is not
JSON or has the wrong `format` shows a slate ("This 3D scene can't be read") in the preview and black in export.

## Rendering

The scene runs in the same sandboxed iframe host as code clips (opaque origin, the clip CSP, the pinned three.js from
`render/htmlLibs.ts`). The page builds the world once; for each frame the editor sends the state for that time
(`stateAt(doc, t)`) as `ctx.inputs.scene` and the page applies it and renders. The page has no clock, timers or
random numbers.

Models (P75): the page's clip manifest carries `files` and the libraries `three` and `three-gltf` (only when an
object has a model), so the host serves each file as a blob: URL (`ctx.asset(name)`, like code clip attachments). The
page loads them with the vendored GLTFLoader in `init`, before the first frame, so export waits for them. Each model
has one `AnimationMixer`; every frame stops all actions (the rest pose), resets the clips in the state, sets each
one's weight and its time scale to its local time, and calls `mixer.setTime(1)`, never `mixer.update(delta)`. So a
frame depends only on the document and `t`, in preview, export and any seek order.

Script objects (P82): the manifest carries `files` (and only `three` when no object has a model); `init` checks each
script in a classic worker (a blob: URL that imports three.js and the script; a module worker can't start from the
page's opaque origin), terminating it after 3 s, then imports it in the page (a blob: URL), calls `build` and puts the
result in a group that gets the object's transform. Every frame calls `update(obj, t, …)` with the state's `t`. The
check worker's time limits are the page's only timers, and they run before the first frame.

## Editing (P76, P77, P80, P81a, P81b, P82)

A scene clip has its own timeline editor: **Edit scene** in the clip's Scene tab or **Edit scene…** in its menu on
desktop (it takes the timeline panel's place), the **Scene** tool on the phone (a full-screen sheet with the preview at
the top). The tracks (P81b): **Scene** (scene-wide settings only, no events), **Camera** (the camera's moves), one track
per object, then one per light (a light with an id holds its events; Phase 1 adds Post, Fog and Sky tracks when the scene has them); each event is a block labelled
with its call (blocks that overlap in time stack in rows). Select a block to edit its call, `at`, `dur`, `ease` and
arguments; select a track name to edit the object's base fields (id, name, shape, size, colour, position, rotation,
scale, visible, opacity; for models the animation from 0 s and the parts shown), the scene (name, `durationSec`,
background, the list of lights and Add light), the camera (field of view, position and look-at point at 0 s, and
adding a camera move) or a light (optional id, type, colour, intensity, position). New events take the value the object has at that time, so adding one changes nothing until it is
edited; renaming an object updates its events and every `lookAt` aimed at it; deleting one removes its events and the
`lookAt` events aimed at it. The editor writes plain `dionysus.scene/1`; times are rounded to the millisecond.

**Save and Cancel (P80).** The editor works on its own copy of the scene: each edit is one step of the editor's own
**Undo / Redo** (in its header; Ctrl/Cmd+Z, Ctrl+Y or Shift+Ctrl/Cmd+Z), the preview shows the unsaved scene at once,
and nothing reaches the project until **Save** (Ctrl/Cmd+S). Save asks how to keep it: **Replace current** overwrites
the version the clip shows (other clips showing it change too) or **Save as new version** adds one and points the clip
at it; the choice used last is the default and is remembered for the project. A save is **one** project undo step.
**Cancel**, the **X** or **Esc** close the editor; with unsaved changes they ask first (**Discard** throws them away).
Unsaved work is kept as a **draft on this device** (IndexedDB `dionysus-scene-drafts`, one per project and clip, with
the version it was made from), written shortly after each edit and at once when the page is hidden or closed. When the
editor opens and finds a draft that differs from the scene, it offers **Restore** or **Discard draft**; a draft made
from another version (the clip shows another one now, or that version was replaced) says so and can only be saved as
a new version. If the clip's scene changes from outside while the editor has unsaved changes (an AI agent's edit, the
version picker, a project undo), a banner says so: the unsaved work is kept and Save can only add a new version, or
**Load the new scene** drops it and shows the new one. Without unsaved changes the editor simply follows the clip.

**Phone layout (P80).** Like the main timeline: the header has the X (Cancel), Undo / Redo and Save; the preview is
at the top and the tracks below it; a bottom toolbar (44 px targets, line icons) holds the actions for the selection,
and a section opens in a bottom sheet: the scene (Add object, Scene, Camera, Lights), the camera (Start, Add event, and
Move / Aim, which open the Edit view on its position or its look-at point), a light (Light, Move for directional and
point lights, Delete), an object (Properties, Animation for models, Script for Script objects, Add event, Delete) or an event (Timing, Values, Go
to, Duplicate, Delete), with Back to return to the scene. Esc closes an open sheet first. On desktop the side panel shows the whole form, with Cancel and Save in the
header.

**Retiming (P77).** Drag a block to move its event (`at`); drag the selected block's start or end handle to change when
it starts (its end stays) or its `dur`. On touch, tap a block first, then drag it or its handles (a swipe over an
unselected block scrolls). Edges snap to the playhead, other events' starts and ends, the clip's in and out points and
whole frames of the project; the magnet button turns snapping off (Alt flips it during a drag). Times stay inside the
clip's range on the scene clock, or where the event already was. Drop a block on another object's track to give the
event to that object; it is refused, with the reason shown, when that object has no such call or the arguments don't
hold there (camera events stay on the Camera track; the Scene and light tracks take no events). The preview follows the drag; releasing stores it as one edit (one
step of the editor's undo; since P80 nothing is stored until Save); Esc cancels. Arrow keys move a focused block or handle by one frame (Shift: ten).
Dragging along the ruler scrubs the playhead.

**Edit view (P81a).** The editor's toolbar switches the preview between **Camera view** (the shot as the clip renders
and exports it; "Shot" on the phone) and **Edit view**: the same scene page, in a second sandboxed frame, in editor
mode, with a free orbit camera (since P81b it starts above and to one side of the scene camera, framing the camera and
what it looks at; **Reset view** returns there), a ground
grid and move / rotate / scale gizmos. On desktop it is drawn over the program preview; on the phone it takes the
mirrored preview's place and is taller. Click or tap an object to select it (empty space selects the scene). Mouse:
drag to orbit, right-drag to pan, wheel to zoom. Touch: one finger on a gizmo handle drags it, elsewhere it orbits;
two fingers pan and zoom; the handles are larger. A floating chip bar holds **Move / Rotate / Scale** (also W / E /
R), the axis (**X / Y / Z / Free**), **Snap** (0.25 units, 15°, 0.1 scale steps), **Auto-key** and **Reset view**; a
line says where the next drag writes and shows the live values while dragging (since P82: a small pill at the top
right on desktop, and on the phone a strip under the view, so it never covers handles near the top). A drag is one step of the
editor's undo, and nothing is stored until Save. It writes in exactly one place:

- the **selected event**, when it is on that object and sets the dragged property (`moveTo` / `position`, `rotation`,
  `scale`): its end value. The Edit view then shows the scene at that event's end, so the object is drawn where the
  drag puts it. Selecting such an event picks the matching gizmo;
- else, with **Auto-key** on, a key that ends at the playhead: the event of that property that ends there is updated,
  or a new tween is added from the end of the previous one (or from 0 s) to the playhead (an instant event at 0 s);
- else the object's own start value (`position`, `rotation`, `scale`; a uniform scale is written as one number).

Values are rounded to 1/1000 and Esc cancels a drag. A rotation keeps whole turns: the gizmo reads angles back in
(−180°, 180°], so each one is put next to the angle the drag started from (a 15° turn from 360° is written as 375°,
not 15°). The view's page is built from the same scene as the clip's page (only the frame part differs) and is never
used for export.

**The camera and lights in the Edit view (P81b).** The scene camera is drawn as a small camera with its frustum (the
clip's aspect, out to its look-at distance) and a yellow look-at point joined to it by a dashed line; each directional
and point light is a handle with its three.js helper (ambient and hemisphere lights light from everywhere, so they have
no handle: select them on their track). Tap the camera, its look-at point or a light handle to select it; selecting the
camera from its track, the chips **Move camera** / **Move look-at point** choose which one the gizmo moves. They only
move (no rotate or scale). A drag of the camera follows the rules above with the camera's calls: the selected camera
`moveTo` / `position` event (or `lookAt` for the look-at point; an object target becomes a point), else with Auto-key a
camera key ending at the playhead, else `world.camera.position` / `world.camera.lookAt`. A light's drag always sets its
`position` (lights don't animate; a scene on the default lights gets them written out first). A light's colour,
intensity and position are sent with the state, so moving one does not rebuild the view's page.

**Script objects in the editor (P82).** **Add object** (two columns: the shapes, a GLB model, then **Script (three.js
code)** with the four templates) adds a Script object in front of the camera and selects it; its track has a code
icon and takes events like any object. Its form has the usual properties (with **Shape if the script fails** instead of
shape, size and colour) and a **Script** section: the params (numbers, text, switches and colours, each with a remove
button; **New param** with a kind adds one), the code in a monospace box (Tab indents, Esc leaves the box, Ctrl / ⌘ +
Enter applies), **Apply code** and **Revert**, **Start again from a template** and **Turn into a plain shape**. The
static checks run as you type and keep **Apply code** off until they pass; what the Edit view's page reports when it
runs the script (an error in `update`, the 3 s limit) is listed under the code until the page is rebuilt. Applying
code, a param change, a template or turning it back into a shape is one step of the editor's undo. On the phone the
object's toolbar has **Script**, which opens this section in a sheet.

## Agent tools (P78)

Agents edit scene clips through WebMCP tools contributed by the scene clip type (see [`WEB_MCP.md`](WEB_MCP.md) for
the schemas) and AI guide RULE 79:

| Tool | What it does |
|---|---|
| `create_scene_clip` | Adds a scene clip on the main track (at `atSec`, or after the last clip) from a scene object / JSON text, or an empty scene. |
| `get_scene` | Phase 7: one-liners for objects, lights, cameras, events (by index), the world and look, shots, asset ids and problem counts; `detail` expands one item; `full: true`: the clip's scene (embedded files shortened), its version, clip range and every problem. |
| `list_scene_objects` | Phase 7: objects as one-liners, the call names per group of objects, cameras, lights, look entries and events by index; `detail: <object id>` gives its calls with their arguments; `full: true`: every object with the calls it takes (base, model, own functions) and their arguments, the camera's start values and calls, the lights (`defaultLights` when the scene sets none). |
| `add_scene_object` | A shape, a `.glb` file (`{ name, dataUrl }`, or since P79 `{ url, name? }`) or a model already in `files`; `id`, `size` and other fields. |
| `set_scene_object` | Rename (references follow) or set fields (`null` removes one; `functions` replaces the map); since P79 `file` makes the object that model. |
| `remove_scene_object` | Removes an object and its events. |
| `add_scene_event` | Adds `{ at, obj, call, args, dur, ease }`; missing arguments are filled with the value at that time. |
| `update_scene_event` | Changes an event by index: time, `dur` / `ease` (`null` removes), call (args reset), args (merged), object. |
| `retime_scene_event` | Moves an event (`at` or `shiftSec`) and / or changes `dur`. |
| `remove_scene_event` | Removes an event by index. |
| `set_scene_world` | Name, planned length, background, camera start and lights (`null` = the defaults); Phase 1: `post`, `fog`, `sky`, `environment`, `export` (each replaces the whole entry, `true` = defaults, `null` removes it). |
| `set_scene_light` (P81b) | One light by `id` or index: `id` (`null` removes it), `type`, `color`, `intensity`, `position`, and (Phase 1) `lookAt`, `groundColor`, `shadow`; omit `light` to add one, `remove: true` to delete it. |
| `set_scene_script` (P82) | Script objects: omit `objectId` to add one from `template` (`particles`, `shape`, `text`, `empty`) or `code` (with optional `id`, `params`, `position`); with `objectId` set its `code`, `template` (code and params) or `params` (replaces the map; `null` removes them), or `remove: true` to make it a plain shape. Code with static problems is refused with them listed. `list_scene_objects` gives each Script object's code and the templates. |
| `set_scene_camera` (Phase 3) | Cameras: omit `camera` to add one (`id?`, `at`: from the view then, `name`, `position`, `lookAt`, `fov`, `lens`); `camera: <id>` (`"camera"` = the default) changes its start values; `remove: true` deletes it with its events and shots. |
| `set_scene_shots` (Phase 3) | `shots: [{ at, camera, name? }]` replaces the cuts (sorted); `null` removes them. Camera moves and rigs are events on the camera's id. |
| `set_scene_animation` (Phase 2) | The animation library: `name`, `file` (`{ url }` or `{ name, dataUrl }`, a .glb) adds or replaces a clip; `clip`, `stride`, `length`, `loop`, `mask`, `rig`; `remove: true` deletes it (refused while an event still uses it). Characters come from `add_scene_object` with `props: { character: {} }` (mannequin) or a `.vrm` / humanoid `.glb` `file`; their calls are ordinary events. |
| `stage_scene`, `block_action`, `set_mood`, `apply_scene_preset` (Phase 4) | Semantic edits (see [AI cooperation loop](#ai-cooperation-loop-scene-phase-4-353)); they also run inside `apply_scene_edits`. |
| `list_scene_presets`, `check_scene`, `review_scene`, `draft_scene_from_shot` (Phase 4) | Presets as JSON; the automatic checks; rendered stills as a contact sheet with the checks; a first-draft scene for a storyboard shot (keeps the user's edits on regenerate). |
| `build_world`, `list_scene_library`, `set_scene_library` (Phase 5) | World pieces from recipes and wind; the starter pack and a scene's embedded files with their licence (see [World building](#world-building-scene-phase-5-354)). |
| `search_assets`, `use_asset`, `save_asset` (Phase 6) | Search the built-in CC0 set, the project library and Poly Haven; put an asset or a saved character / location / rig into a scene by id or name (a ref, nothing copied); save building blocks and import files into the project library (see [Shared asset library](#shared-asset-library-scene-phase-6-361)). |
| `use_template`, `list_scene_templates` (Phase 7) | A whole starting scene from a template with overrides, as a new clip or replacing a clip's scene; the templates with their roles (see [Templates and compact reads](#templates-and-compact-reads-scene-phase-7-362)). `save_asset` kind `template` saves a scene as one. |
| `film_shot`, `film_sequence` (Phase 8) | A whole shot from words in one call (set, mood, action, camera plan), reviewed and fixed in words, answering made / fixed / open; a storyboard as a sequence of shots on one set and cast with continuity, as clips or as the storyboard's scene versions (see [One-call shots](#one-call-shots-text-first-review-and-sequences-scene-phase-8-363)). Phase 8 also makes `check_scene` the text-first review (framing, cuts, pacing, the measured light) and `review_scene` sheets small (640 px). |
| `apply_scene_edits` (P79) | A list of the edits above (`{ tool, …its fields }`, at most 200) applied in order as **one** undo step and one save. All or nothing: if one is refused nothing changes and the error names it (`edits[2] (add_scene_event): …`). |

Every edit is checked with the validator: one that would add an error is refused and changes nothing, and the message
lists the valid objects, calls or arguments. Each edit (or batch) is one undo step and (Phase 7) returns only what
changed: a summary and the added / changed / removed ids. Event indexes are positions in
`events` (not time order); the player sorts by time.

**Saving (P79: no version per call).** Edits are saved under the version-save rules (`mode`: `new` or `replace`; an
explicit mode is remembered for the project):

- **`new` (the default)** is an editing session. The agent's first edit of a clip adds a new version
  (`create_scene_clip` counts as the first: its version is the session's); later edits of the **same clip** update
  that version in place, each still its own undo step. The session ends, so the next edit adds a version again, when
  the agent edits another scene clip, passes `newVersion: true` (e.g. to keep a checkpoint before a big change), the
  clip shows another version (the user picked one, undo went past the session's first edit, or the editor saved one),
  or 10 minutes pass without an edit. The reply's `version.saved` says what happened: `new version`,
  `updated this session's version` or `replaced the shown version`.
- **`replace`** always overwrites the version the clip shows.

The session lives in the page (a reload starts a new one). Prefer `apply_scene_edits` for a planned set of changes:
one step to undo and one save.

**GLB models from a URL (P79).** `add_scene_object` and `set_scene_object` (also inside `apply_scene_edits`) take
`file: { url, name? }` besides `{ name, dataUrl }`. The URL rules are those of `attach_asset_version`: `https:`, or
`http:` on `localhost` / `127.0.0.1` / `[::1]`, or this site; fetched without credentials, so the server must allow
this site with CORS. The name (from `name` or the URL's last path part) must end in `.glb`, the bytes must be a binary
glTF (they start with `glTF`) and at most 64 MB. The file is embedded in the scene's `files` like an uploaded one.

## Storyboards (P79)

A storyboard can plan a 3D scene shot (decision 5; optional values within `dionysus/3.1`, see
[`STORYBOARD_FORMAT.md`](STORYBOARD_FORMAT.md)): an asset of type `"scene"` (its `prompt` is the scene brief) and a
shot with `"render": "scene"` and `"clip": "<that asset>"`. The scene asset's versions are `dionysus.scene/1` files;
the shot plays the selected one for its planned `durationSec`. Until the asset has a version, Send to timeline places
a placeholder whose intended type is `scene`; Update fills it. A scene clip added on the main track is mapped back by
Sync to Storyboard as a render scene shot. Ways to give the asset a scene:

- the shot detail's upload (a `.json` file);
- `attach_asset_version(s)` with `text` (the JSON), `scene` (an object) or a `url` / `path` / `dataUrl` of a `.json`;
- an inline `"scene": { … }` on the asset in the storyboard JSON, stored as a version by `import_storyboard` and the
  Import screen in the import's undo step (not stored again when it equals the current version). The storyboard edit
  tools (`create_storyboard`, `add_asset`, …) keep the field in the JSON but don't store it; use `attach_asset_version`.

Scene clips on overlay tracks stay timeline-only (a storyboard has no scene layers).
