# Token benchmark — Scene Phase 8 (#363)

Brief: “A stylized village street at dusk. A character walks from left to right past a lantern-lit house, stops, turns to camera and waves. The camera starts wide, orbits slowly, then cuts to a medium close-up with a focus pull. Fireflies appear as the light fades.”

Measured by `npm run bench:scene-tokens` (src/v2/clipTypes/scene/tokenBenchmark.test.ts): every call goes through the scene agent tools (`runSceneTool`). Characters in = the tool input as JSON; characters out = the result text; images = contact sheets requested (review_scene).

| Flow | Calls | Chars in | Chars out | Chars total | Images |
|---|---:|---:|---:|---:|---:|
| Phase 5/6 flow, Phase 6 results | 28 | 3,939 | 186,859 | 190,798 | 2 |
| Phase 5/6 flow, Phase 7 results | 29 | 4,072 | 39,149 | 43,221 | 2 |
| Template flow (Phase 7) | 2 | 372 | 2,099 | 2,471 | 1 |
| film_shot (Phase 8) | 1 | 357 | 335 | 692 | 0 |

film_shot vs the Phase 7 template flow: 2 → 1 call, all characters −72 % (result characters −84 %), images 1 → 0. Against the Phase 5/6 flow: 28 → 1 call, all characters −99.6 %.

Template flow vs the Phase 5/6 flow: 28 → 2 calls, result characters −99 %, all characters −99 %, images 2 → 1. The same Phase 5/6 calls with Phase 7 results (compact reads, diff-only edit results): result characters −79 %.

## Phase 5/6 flow, Phase 6 results

| # | Tool | In | Out | Image |
|---:|---|---:|---:|---:|
| 1 | search_assets | 32 | 1649 | |
| 2 | search_assets | 20 | 630 | |
| 3 | search_assets | 34 | 2483 | |
| 4 | create_scene_clip | 37 | 283 | |
| 5 | stage_scene | 1257 | 563 | |
| 6 | list_scene_objects | 26 | 52468 | |
| 7 | set_mood | 62 | 1964 | |
| 8 | block_action | 190 | 999 | |
| 9 | check_scene | 26 | 3293 | |
| 10 | get_scene | 26 | 8250 | |
| 11 | block_action | 133 | 294 | |
| 12 | block_action | 124 | 295 | |
| 13 | check_scene | 26 | 1270 | |
| 14 | block_action | 120 | 294 | |
| 15 | check_scene | 26 | 960 | |
| 16 | block_action | 134 | 294 | |
| 17 | check_scene | 26 | 177 | |
| 18 | build_world | 526 | 517 | |
| 19 | apply_scene_edits | 539 | 2522 | |
| 20 | review_scene | 26 | 1529 | 1 |
| 21 | get_scene | 26 | 12728 | |
| 22 | list_scene_objects | 26 | 71591 | |
| 23 | update_scene_event | 66 | 312 | |
| 24 | set_mood | 61 | 2913 | |
| 25 | block_action | 81 | 434 | |
| 26 | apply_scene_edits | 237 | 806 | |
| 27 | review_scene | 26 | 1529 | 1 |
| 28 | get_scene | 26 | 15812 | |

## Phase 5/6 flow, Phase 7 results

| # | Tool | In | Out | Image |
|---:|---|---:|---:|---:|
| 1 | search_assets | 32 | 1649 | |
| 2 | search_assets | 20 | 630 | |
| 3 | search_assets | 34 | 2483 | |
| 4 | create_scene_clip | 37 | 228 | |
| 5 | stage_scene | 1257 | 975 | |
| 6 | list_scene_objects | 26 | 2297 | |
| 7 | set_mood | 62 | 523 | |
| 8 | block_action | 190 | 710 | |
| 9 | check_scene | 26 | 2784 | |
| 10 | get_scene | 26 | 2603 | |
| 11 | block_action | 133 | 265 | |
| 12 | block_action | 124 | 268 | |
| 13 | check_scene | 26 | 1545 | |
| 14 | block_action | 120 | 265 | |
| 15 | check_scene | 26 | 1021 | |
| 16 | block_action | 134 | 265 | |
| 17 | check_scene | 26 | 352 | |
| 18 | block_action | 133 | 265 | |
| 19 | build_world | 526 | 550 | |
| 20 | apply_scene_edits | 539 | 1568 | |
| 21 | review_scene | 26 | 2468 | 1 |
| 22 | get_scene | 26 | 3496 | |
| 23 | list_scene_objects | 26 | 3743 | |
| 24 | update_scene_event | 66 | 210 | |
| 25 | set_mood | 61 | 1338 | |
| 26 | block_action | 81 | 330 | |
| 27 | apply_scene_edits | 237 | 637 | |
| 28 | review_scene | 26 | 1044 | 1 |
| 29 | get_scene | 26 | 4637 | |

## Template flow (Phase 7)

| # | Tool | In | Out | Image |
|---:|---|---:|---:|---:|
| 1 | use_template | 345 | 662 | |
| 2 | review_scene | 27 | 1437 | 1 |

## film_shot (Phase 8)

| # | Tool | In | Out | Image |
|---:|---|---:|---:|---:|
| 1 | film_shot | 357 | 335 | |

The film_shot result in full (what an agent reads back):

```json
{
 "clipId": "plc_ec62c3a71t",
 "made": "Village street at dusk with hero (character-woman), elder (character-man); 14s; 3 shots; 4 beats; dusk → night.",
 "shots": "0s camera → 6.8s orbit full → 9.9s close closeup (focus pull)",
 "review": "Clean: staging, framing, cuts and pacing checked in words, light measured on 9 frames; no image needed."
}
```
