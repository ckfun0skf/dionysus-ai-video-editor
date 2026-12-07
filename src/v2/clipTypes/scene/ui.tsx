import type { ClipTypeUi } from "../../ui/clipTypeUi";

/**
 * P74: a 3D scene clip. Line cube icon, named after its asset; a read-only Scene tab (objects, events, problems) before
 * the editing tabs; no speed, volume or source-time tools (it renders from time alone). No thumbnail yet.
 * P75: the phone clip toolbar starts with Scene (the same panel in a sheet), so the tab is reachable at 390 px too.
 * P102: the scene editor is the type's own workspace: opening the clip (double-click, Edit scene in the context menu,
 * the inspector header or the first phone tool) shows the scene editor alone, with a way back to the timeline.
 */
const scene: ClipTypeUi = {
  id: "scene",
  icon: "scene",
  kindClass: "is-scene",
  thumbBackground: false,
  waveform: () => undefined,
  assetThumb: "none",
  assetPreviews: { peaks: false, filmstrip: false },
  inspectorIcon: "scene",
  inspectorTabs: ["scene", "basic", "chroma", "transition"],
  inspectorActions: ["workspace"],
  toolbar: ["workspace", "adjust", "link", "to-main"],
  toolbarMain: ["workspace", "adjust"],
  speed: false,
  volume: false,
  workspace: {
    label: "Edit scene",
    title: "Open the 3D scene editor: characters, props, style, camera shots and timing, with nothing else on screen",
    icon: "scene",
    load: () => import("../../ui/SceneWorkspace"),
  },
};
export default scene;
