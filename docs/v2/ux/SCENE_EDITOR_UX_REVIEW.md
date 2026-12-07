# 3D scene editor — UX review (P103)

**Goal.** The scene editor should be powerful and easy for anyone, including people who have never used a video
editor, on desktop and phone.

**Method.** I walked through real tasks in the running app at 1440 × 900 and at 375 × 812 (phone):

1. create a scene;
2. add characters and set pieces;
3. pick a style or mood;
4. block some action;
5. frame and film a shot;
6. preview it;
7. go back to the timeline.

The "before" build is `main` at the start of the review, without the P102 workspace hook, which is in review in #372. Screenshots were rendered in headless Chrome with real WebGL.

| | Desktop (1440) | Phone (375) |
|---|---|---|
| Before | ![](p103-before-desktop-editor.png) | ![](p103-before-phone-editor.png) |
| After: Start | ![](p103-after-desktop-start.png) | ![](p103-after-phone-start.png) |
| After: place + style | ![](p103-after-desktop-style.png) | ![](p103-after-phone-style.png) |
| After: shot filmed / scene | ![](p103-after-desktop-film.png) | ![](p103-after-phone-scene.png) |
| After: Arrange (move in the viewport) | ![](p103-after-desktop-arrange.png) | |

## Findings

| # | Where | Problem | Kind |
|---|---|---|---|
| 1 | Create | A 3D scene was made from the asset browser's **Code** tab ("Code clips → 3D scene", described as "objects, camera and timed events as JSON"). Someone who has never coded would not look there. | hidden, jargon |
| 2 | Create | A new scene was added to the timeline, but the editor did not open. You had to select the clip, find the inspector's Scene tab and press Edit scene. | too many steps |
| 3 | Desktop | The editor took the bottom half of the window. The asset browser (with Code), the inspector (Basic / Chroma key tabs and a second Edit scene button), the app header and the timeline toolbar stayed around a small preview. *Fixed by P102.* | clutter |
| 4 | Desktop | With the scene selected, the side panel was one column **5,800 px tall (about 12 screens), with 247 buttons and 30 fields**. Name, length, background, shadow filter, environment map, export supersampling, animation library, cameras and shots, world, direct, template, film a shot, lights and camera were all in one list. The guided flows (Template, Film a shot) came 7th and 8th. | clutter, hidden features |
| 5 | Desktop / phone | There was no starting point. A new scene opened on the demo (floor, ball, cube, sign) with no hint of what to do next. | missing empty state |
| 6 | Phone | The scene tools were Add object, Scene, Camera, Lights, World, then **Direct, Template and Film offscreen**. The three guided flows came last. | hidden features |
| 7 | Both | Template and Film a shot asked "Replace the scene?" even on the untouched demo a new clip starts with. | too many steps |
| 8 | Both | Style was a dropdown buried in Scene → Look, and its options had no picture. Time of day was in Direct, behind a dropdown and an Apply button. | hidden, jargon |
| 9 | Both | Event blocks were labelled with code names: `moveTo`, `setMood`, `rotation`, `opacity`, `visible`. | jargon |
| 10 | Both | After choosing a place (village street), the scene timeline had **30 tracks**: houses, trees, a bench, lamps, terrain, grass, three lights, post, fog and sky. The two characters were the 22nd and 23rd rows. | clutter |
| 11 | Both | The Add menu mixed shapes, "GLB model…", "VRM / humanoid GLB…" and "Script (three.js code)", with file formats and code shown before people and nature. | jargon |
| 12 | Both | Direct manipulation was hidden: the preview opens in the Camera view, and moving things needs the "Edit view" toggle, which nothing pointed to. | hidden |
| 13 | Both | Back or Close with unsaved work only offered **Discard**. Saving meant cancelling, pressing Save and answering a second dialog. *Fixed by P102.* | too many steps |
| 14 | Phone | Opening the editor for a new scene placed after another clip showed the playhead **outside** the scene ("-5.00s"), so the preview showed nothing of it. | bug |
| 15 | Desktop | The shot strip above the scene tracks drew white bars with white (invisible) camera names. The Place / Film text boxes used the browser's default monospace font and white background. | visual bugs |
| 16 | Both (P102 workspace) | The workspace preview stayed black, because the player was pointed at the canvas before the lazily loaded editor mounted it. *Found here, fixed in #372.* | bug |

Touch targets were already fine: no button in the phone editor measured under 40 px.

## What changed

- **3D tab** (findings 1, 2). 3D scenes have their own tab, **3D**, in the desktop asset browser and in the phone Add
  media picker. It has a **New 3D scene** button and the project's scenes, and the Code tab no longer lists them.
  New 3D scene opens the scene editor at once.
- **Start page** (finding 5). The scene's first page, Start, guides you through *Choose a place → Pick a style → Film a
  shot → Watch it*. Each step is ticked once the scene shows it, and *Or build it by hand* opens Add. On the phone, a
  new scene opens with this page as a sheet.
- **One page at a time** (finding 4). The desktop panel has tabs: **Start · Place · Style · Film · Direct · World ·
  Lights · Settings**. The Start page is about 740 px tall instead of 5,800 px. Selecting an object, camera or event
  shows its own form with a **← Scene** button back to the pages.
- **Phone tools in task order** (finding 6). Start, Add, Place, Style, Film come first, then Direct, World, Camera,
  Lights and Settings. Nothing was removed.
- **No needless question** (finding 7). Choosing a place or filming a shot replaces the untouched demo without asking.
  An edited scene still asks, and Undo works for both.
- **Style page** (finding 8). Style presets are cards with a colour swatch (As made, Anime cel, Painterly, Arcane-like,
  Storybook, Low-poly diorama), one tap each. Time of day is one tap per option (Dawn … Golden hour … Night). The
  detailed look (shadow filter, post, fog, sky, environment) follows under *Fine-tune the look*.
- **Plain words on blocks** (finding 9). Blocks read *Move, Walk, Look, Turn, Fade, Show / hide, Mood, Speak*, and so
  on. The code name is still in the tooltip and the accessible name, for agents and power users.
- **Only what moves** (finding 10). The scene timeline shows the cameras, then the people, then whatever has events or
  is selected. **+ N more** shows every track; *Only what moves* hides them again.
- **Add menu by intent** (finding 11):
  - **People:** Person, Person from a file.
  - **Nature and weather:** Ground and hills, Forest, Grass, Stream, Fireflies, and *Buildings, props and more…*, which
    opens the asset library.
  - **Simple shapes.**
  - **Advanced:** 3D model file, and the Script objects.

  Each entry has a one-line description.
- **Shot / Arrange** (finding 12). The preview toggle reads *Shot* and *Arrange*. With something movable selected in
  the Shot view, a **Move it in Arrange** button appears on the stage.
- **Back with unsaved work** (finding 13). Back asks: *Save as new version*, *Replace current*, *Discard changes* or
  *Keep editing*. This came with P102.
- **Bug fixes** (findings 14–16). Opening the editor moves the playhead into the clip, and the workspace binds the
  player to its canvas whenever the canvas mounts (both host fixes landed in #372). The shot strip and the text boxes
  are styled like the rest.

**Nothing was removed.** Every section is still reachable from a tab, a phone tool or **+ N more**. `initialTab: "all"`
(the default outside the workspace) still renders the full single-column form.

## Not done (follow-ups)

- **Arrange starts at the scene camera.** In a dense set, that view can open against a wall. Framing the selected
  object on entry would help.
- **The event form still uses technical terms.** Call, ease and argument names are unchanged; they need a per-call
  plain-language form.
- **Style cards use CSS swatches, not renders.** Rendered thumbnails of each preset would show the look better.
- **No phone back gesture.** The browser history is not used, so the phone back gesture leaves the app instead of the
  editor.

Tests: `src/v2/ui/sceneWorkspaceUx.test.tsx` and `src/v2/ui/clipWorkspace.test.tsx` (P103 new 3D scene).
