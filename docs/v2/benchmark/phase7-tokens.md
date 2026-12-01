# Token benchmark — Scene Phase 7 (#362)

Brief: “A stylized village street at dusk. A character walks from left to right past a lantern-lit house, stops, turns to camera and waves. The camera starts wide, orbits slowly, then cuts to a medium close-up with a focus pull. Fireflies appear as the light fades.”

Measured by `npm run bench:scene-tokens` (src/v2/clipTypes/scene/tokenBenchmark.test.ts): every call goes through the scene agent tools (`runSceneTool`). Characters in = the tool input as JSON; characters out = the result text; images = contact sheets requested (review_scene).

| Flow | Calls | Chars in | Chars out | Chars total | Images |
|---|---:|---:|---:|---:|---:|
| Phase 5/6 flow, Phase 6 results | 28 | 3,939 | 186,859 | 190,798 | 2 |
| Phase 5/6 flow, Phase 7 results | 28 | 3,939 | 35,346 | 39,285 | 2 |
| Template flow (Phase 7) | 2 | 372 | 1,928 | 2,300 | 1 |

Template flow vs the Phase 5/6 flow: 28 → 2 calls, result characters −99 %, all characters −99 %, images 2 → 1. The same Phase 5/6 calls with Phase 7 results (compact reads, diff-only edit results): result characters −81 %.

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
| 5 | stage_scene | 1257 | 923 | |
| 6 | list_scene_objects | 26 | 2297 | |
| 7 | set_mood | 62 | 471 | |
| 8 | block_action | 190 | 658 | |
| 9 | check_scene | 26 | 2752 | |
| 10 | get_scene | 26 | 2603 | |
| 11 | block_action | 133 | 213 | |
| 12 | block_action | 124 | 216 | |
| 13 | check_scene | 26 | 1014 | |
| 14 | block_action | 120 | 213 | |
| 15 | check_scene | 26 | 759 | |
| 16 | block_action | 134 | 213 | |
| 17 | check_scene | 26 | 135 | |
| 18 | build_world | 526 | 498 | |
| 19 | apply_scene_edits | 539 | 1475 | |
| 20 | review_scene | 26 | 1044 | 1 |
| 21 | get_scene | 26 | 3413 | |
| 22 | list_scene_objects | 26 | 3660 | |
| 23 | update_scene_event | 66 | 158 | |
| 24 | set_mood | 61 | 1286 | |
| 25 | block_action | 81 | 278 | |
| 26 | apply_scene_edits | 237 | 479 | |
| 27 | review_scene | 26 | 1044 | 1 |
| 28 | get_scene | 26 | 4554 | |

## Template flow (Phase 7)

| # | Tool | In | Out | Image |
|---:|---|---:|---:|---:|
| 1 | use_template | 345 | 1033 | |
| 2 | review_scene | 27 | 895 | 1 |
