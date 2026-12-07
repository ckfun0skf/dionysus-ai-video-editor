// @vitest-environment jsdom
/** #347: the Audio editor's pack chooser (built-in and project packs), the missing-pack error and the import button. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { AudioClip, ProjectSamplerPack } from "../domain";
import { AudioEditor } from "./AudioEditor";
import { MediaPicker } from "./MediaPicker";
import type { SamplerPackHost } from "./SamplerPacks";

beforeAll(() => { (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
const btn = (el: Element, re: RegExp) => [...el.querySelectorAll("button")].find((b) => re.test(b.textContent ?? "") || re.test(b.getAttribute("aria-label") ?? "")) as HTMLButtonElement;
const pack = (id: string, name: string): ProjectSamplerPack => ({
  id, name, manifest: { format: "dionysus.samplerpack/1", id, name, kind: "decay", attack: 0.003, release: 0.3, gain: 1, zones: [{ file: "E2.wav", root: 40, lo: 0, hi: 127, velLo: 1, velHi: 127 }] },
  files: { "E2.wav": { blobKey: `k-${id}`, mime: "audio/wav", bytes: 4096 } }, range: [40, 52], octave: 2, fallback: "harp", mapping: "names", createdAt: "",
});
const clip = (sampler: string): AudioClip => ({ format: "dionysus.audioclip/1", name: "Song", tempo: 120, tracks: [{ id: "g", instrument: "sampler", sampler: sampler as "piano", notes: [{ step: 0, pitch: "E2" }] }] });
function mount(source: AudioClip, host?: SamplerPackHost) {
  const onSave = vi.fn();
  const el = document.createElement("div"); document.body.appendChild(el);
  const root = createRoot(el);
  act(() => { root.render(<AudioEditor source={JSON.stringify(source)} mobile={false} onSave={onSave} onClose={() => {}} packs={host} />); });
  return { el, onSave, root };
}

describe("Audio editor: user sample packs", () => {
  it("lists project packs in the chooser and writes the ref with its fallback (and drops it for a built-in)", async () => {
    const host: SamplerPackHost = { store: { gtr: pack("gtr", "Guitar"), kal: pack("kal", "Kalimba") }, importFiles: vi.fn() };
    const { el, onSave, root } = mount(clip("asset:gtr"), host);
    expect(el.querySelector('[role="option"][aria-selected="true"]')?.textContent).toContain("Guitar");
    act(() => btn(el, /^Sound$/).click());
    const group = el.querySelector('[role="radiogroup"][aria-label="Your instrument packs"]')!;
    expect([...group.querySelectorAll("button")].map((b) => [b.textContent, b.getAttribute("aria-checked")])).toEqual([["Guitar", "true"], ["Kalimba", "false"]]);
    expect(el.textContent).toMatch(/Your pack "Guitar" \(asset:gtr\)/);
    act(() => btn(group, /^Kalimba$/).click());
    await act(async () => btn(el, /^Save$/).click());
    expect(onSave.mock.calls[0][0].tracks[0]).toMatchObject({ sampler: "asset:kal", samplerFallback: "harp" });
    const builtins = el.querySelector('[role="radiogroup"][aria-label="Recorded instrument"]')!;
    act(() => btn(builtins, /^Cellos$/).click());
    await act(async () => btn(el, /^Save$/).click());
    const t = onSave.mock.calls[1][0].tracks[0];
    expect(t.sampler).toBe("cello");
    expect("samplerFallback" in t && t.samplerFallback !== undefined).toBe(false);
    act(() => root.unmount());
  });

  it("shows a missing pack as an error naming the fallback that plays", () => {
    const { el, root } = mount({ ...clip("asset:gone"), tracks: [{ ...clip("asset:gone").tracks[0], samplerFallback: "cello" }] }, { store: {}, importFiles: vi.fn() });
    act(() => btn(el, /^Sound$/).click());
    expect(el.querySelector('[role="alert"]')?.textContent).toMatch(/"asset:gone" is not in this project, so this track plays the built-in "cello" pack/);
    expect(el.querySelector('[aria-label="has errors"]')).toBeTruthy();
    act(() => root.unmount());
  });

  it("imports a pack from the Sound tab and selects it", async () => {
    const imported = pack("new", "New pack");
    const importFiles = vi.fn(async () => ({ pack: imported, warnings: ["1 file has no note in the name (skipped): x.wav."] }));
    const host: SamplerPackHost = { store: {}, importFiles };
    const { el, onSave, root } = mount(clip("piano"), host);
    act(() => btn(el, /^Sound$/).click());
    expect(el.textContent).toMatch(/None yet/);
    const input = el.querySelector('input[aria-label="Import instrument pack files"]') as HTMLInputElement;
    const f = new File([new Uint8Array(4)], "C4.wav", { type: "audio/wav" });
    Object.defineProperty(input, "files", { value: [f], configurable: true });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(importFiles).toHaveBeenCalledWith([f]);
    expect(el.textContent).toMatch(/Imported "New pack": 1 zone, plays as "asset:new"/);
    expect(el.textContent).toMatch(/no note in the name/);
    await act(async () => btn(el, /^Save$/).click());
    expect(onSave.mock.calls[0][0].tracks[0]).toMatchObject({ sampler: "asset:new", samplerFallback: "harp" });
    act(() => root.unmount());
  });

  it("the Add audio picker imports packs and lists the project's packs", async () => {
    const importFiles = vi.fn(async () => ({ error: "No audio files found." }));
    const el = document.createElement("div"); document.body.appendChild(el);
    const root = createRoot(el);
    act(() => { root.render(<MediaPicker title="Add audio" only="audio" onAdd={() => {}} onClose={() => {}} packs={{ store: { gtr: pack("gtr", "Guitar") }, importFiles }} />); });
    const section = el.querySelector('[aria-label="Instrument packs"]')!;
    expect(section.textContent).toMatch(/Guitar asset:gtr · 1 recordings · E2–E3 · 4 KB/);
    const input = section.querySelector("input[type=file]") as HTMLInputElement;
    Object.defineProperty(input, "files", { value: [new File(["x"], "readme.txt")], configurable: true });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(section.querySelector('[role="alert"]')?.textContent).toBe("No audio files found.");
    act(() => root.unmount());
  });
});
