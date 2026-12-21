# Outlines and the 2× template export

Before / after frames, both rendered at 2× supersampling, 1920×1080, headless Chrome
(Intel Arc 140V): [classroom 7.8 s](outline-classroom.jpg), [forest-clearing 8.1 s](outline-forest-clearing.jpg),
[tavern-interior 4.6 s](outline-tavern-interior.jpg).

## Export time, 1× against 2×

The app's own `exportProject`, one 10 s template clip, 300 frames, MP4 (H.264), run in the order 1×, 2×, 2×, 1× in one
tab. Whole export, scene loading included:

| Template | 720p 1× | 720p 2× | 1080p 1× | 1080p 2× |
|---|---:|---:|---:|---:|
| classroom | 7.1 s (first run of the tab) · 2.8 s | 3.2 s · 3.7 s | 4.7 s · 3.6 s | 9.4 s · 6.9 s |
| forest-clearing | 3.9 s · 3.3 s | 4.7 s · 4.2 s | 4.3 s · 4.6 s | 10.2 s · 7.7 s |
| tavern-interior | 4.3 s · 3.2 s | 3.7 s · 3.8 s | 3.7 s · 3.9 s | 9.9 s · 7.8 s |

Mean: 720p 3.5 s → 3.9 s (+10 %, without the first run); 1080p 4.1 s → 8.6 s (about 2.1×), roughly 0.7–1.0× real time.
The runs vary by a few seconds, and a slower GPU will pay more. Preview is not affected (always 1×).
