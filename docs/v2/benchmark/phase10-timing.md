# Export timing — Scene Phase 10 (#365)

The benchmark shot (one `film_shot` call: village-street, hero and elder, "Hero walks to the lantern, turns to camera
and waves", wide → slow orbit → medium close-up with a focus pull, dusk fading to night, 14 s), exported with the
app's own `exportProject` (render/export/encode.ts) in Chrome on the development machine (Windows 11), the timeline
holding only that clip: 420 frames at 30 fps, WebM (the automation tab's VideoEncoder refused MP4 frames with
"Unexpected frame format" for the unstyled scene too, so WebM was used for every run; fixed in #375, MP4 timings
below).

**Budget:** exporting the benchmark must take at most **2× its length (28 s)** in every style preset, and a preset may
add at most **+25 %** over the unstyled scene.

| Style | 720p | 1080p |
|---|---:|---:|
| none (before) | 15.8 s · 15.1 s (rerun) | 15.2 s |
| anime | 16.2 s | |
| painterly | 15.2 s | 15.7 s |
| arcane | 16.2 s | 15.3 s |
| storybook | 15.9 s | |
| diorama | 15.1 s | |

All presets: 15.1–16.2 s = **1.08–1.16× real time**, within the 28 s budget; the largest preset overhead is +0.7 s
(+5 %) over the unstyled runs (15.1–15.8 s), within +25 %. The export is paced by the frame pipeline (one frame drawn,
read back and encoded at a time), so the extra passes (god rays: 56 taps, brush strokes: up to 121 taps, tilt-shift:
24 taps, paper, the shoreline's half-size depth pre-pass) do not show at these sizes.

## MP4 (after the encoder fix, #375)

"Unexpected frame format" was not about the frames: Chrome 158 on this machine reports its GPU H.264 encoder as
supported, then fails every frame it is given, whatever the pixel format (canvas RGBA/BGRA: "Unexpected frame format";
I420/NV12: "Flushing error"), for any project, not only scenes. Its software H.264 encoder works. Export now keeps an
encoder only after a real two-frame trial and falls back to the software one (render/export/encode.ts `pickAvc`).

The same benchmark, same machine and Chrome 158, exported as MP4 (H.264,
software encoder); repeated cells are later runs in the same tab (other sessions were running on the machine, so
single runs vary by several seconds):

| Style | 720p | 1080p |
|---|---:|---:|
| none | 7.6 s · 6.1 s · 6.1 s · 7.1 s | 12.9 s |
| anime | 6.7 s | |
| painterly | 7.4 s | 10.8 s |
| arcane | 10.9 s · 8.1 s · 20.7 s | 12.0 s |
| storybook | 12.7 s · 8.5 s · 15.8 s | |
| diorama | 6.1 s | |
| none, WebM in the same tab | 15.2 s | |

MP4: 6.1–20.7 s = **0.44–1.48× real time**, within the 28 s budget, and mostly faster than WebM, which is recorded in
real time and can't take less than the shot's 14 s. Without that pacing the presets' cost shows: the unstyled runs took
6.1–7.6 s, arcane 8.1–20.7 s and storybook 8.5–15.8 s at 720p, so those two presets look more than +25 % slower, while
anime, painterly and diorama do not. The spread between repeated runs is as large as the difference, because the
machine was busy: re-measure on an idle machine before reading this as over the preset budget (the WebM figures above
could not show it). File sizes at 720p: 6.0–7.2 MB (MP4) against 4.4 MB (WebM VP9). The exported files decode at full
size and length (1280×720 or 1920×1080, 14.00 s) with picture in every sampled frame.

**Determinism:** `review_scene` frames rendered twice — the second time after seeking in the other order — are
byte-identical; the unstyled benchmark sheet (`phase10-before.jpg`) is byte-identical to the same sheet rendered by
main's renderer (Phase 9 head), so older scenes are drawn exactly as before.
