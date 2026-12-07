import type { ClipWorkspaceProps } from "./clipTypeUi";
import { SceneEditor } from "./SceneEditor";

/**
 * P103: the 3D scene clip's own workspace (`clipTypes/scene/ui.tsx` → `workspace.load`). The scene editor fills the
 * window with the program preview as its stage; nothing of the video editor's chrome shows while it is open.
 */
export default function SceneWorkspace({ engine, project, placement, blobs, player, mobile, time, playing, onSeek, onTogglePlay, onClose, preview, previewHost, toast }: ClipWorkspaceProps) {
  return <SceneEditor key={placement.id} engine={engine} project={project} placement={placement} blobs={blobs} mobile={mobile} time={time} playing={playing}
    onSeek={onSeek} onTogglePlay={onTogglePlay} onClose={onClose} onPrime={(k, d) => player.primeSceneDoc(k, d)} onPreview={(k, d) => player.previewSceneDoc(k, d)}
    preview={preview} viewHost={previewHost} onToast={toast} />;
}
