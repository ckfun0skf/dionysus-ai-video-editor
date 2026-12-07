import { Component, lazy, Suspense, type ComponentType, type LazyExoticComponent, type ReactNode } from "react";
import type { ClipWorkspace, ClipWorkspaceProps } from "./clipTypeUi";
import { Ic } from "./Icon";

/**
 * P102: the host side of a clip type's own editor (`ClipTypeUi.workspace`). The editor module is loaded the first time
 * it opens (one lazy component per workspace, kept for later opens) and fills the window while open; until it has
 * loaded, and if it fails to load or throws while rendering, a plain screen with a Back to the timeline button shows
 * instead (the project is never touched by a failure here).
 */
const loaded = new WeakMap<ClipWorkspace, LazyExoticComponent<ComponentType<ClipWorkspaceProps>>>();
function editorOf(w: ClipWorkspace) {
  let c = loaded.get(w);
  if (!c) { c = lazy(w.load); loaded.set(w, c); }
  return c;
}

export function ClipWorkspaceHost({ workspace, ...props }: ClipWorkspaceProps & { workspace: ClipWorkspace }) {
  const Editor = editorOf(workspace);
  const fallback = (body: ReactNode) => <WorkspaceShell label={workspace.label} mobile={props.mobile} onClose={props.onClose}>{body}</WorkspaceShell>;
  return (
    <WorkspaceBoundary fallback={(err) => fallback(<p className="v2-abnote" role="alert">This editor could not be opened{err ? `: ${err}` : "."} Your project is unchanged.</p>)}>
      <Suspense fallback={fallback(<p className="v2-abnote" role="status">Opening the editor…</p>)}>
        <Editor {...props} />
      </Suspense>
    </WorkspaceBoundary>
  );
}

function WorkspaceShell({ label, mobile, onClose, children }: { label: string; mobile: boolean; onClose: () => void; children: ReactNode }) {
  return <div className={`v2-workspace-shell ${mobile ? "is-phone" : "is-desk"}`} role="dialog" aria-label={label} data-testid="clip-workspace-shell">
    <header className="v2-workspace-head">
      <button type="button" className="v2-btn v2-workspace-back" onClick={onClose} title="Back to the timeline"><Ic g="anim-in" size={16} /> Timeline</button>
      <strong>{label}</strong>
    </header>
    {children}
  </div>;
}

class WorkspaceBoundary extends Component<{ fallback: (err: string) => ReactNode; children: ReactNode }, { err?: string }> {
  state: { err?: string } = {};
  static getDerivedStateFromError(e: unknown) { return { err: e instanceof Error ? e.message : String(e ?? "") }; }
  componentDidCatch(e: unknown) { console.error("[clip workspace]", e); }
  render() { return this.state.err !== undefined ? this.props.fallback(this.state.err) : this.props.children; }
}
