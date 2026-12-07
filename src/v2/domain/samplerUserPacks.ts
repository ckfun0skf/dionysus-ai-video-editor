/**
 * #347: user-supplied sample packs for the sampler instrument (docs/v2/AUDIO_CLIP_FORMAT.md, "User sample packs").
 * Pure: no DOM, no fetch. A pack is imported once per project into `Project.samplerPacks` (its recordings are blobs in
 * the project's store, carried by project export like media) and a clip's sampler track refers to it as
 * `"sampler": "asset:<id>"`. Built-in ids ("piano", "strings", …) keep working unchanged.
 *
 * This module plans an import (which files become which zones: a `dionysus.samplerpack/1` manifest, a basic SFZ
 * subset, or note names in the file names), holds the project-side store helpers (set, remove, usage, blob keys) and
 * resolves a track's ref to the pack that plays (a missing pack plays its built-in fallback).
 */
import { midiOf } from "./audioClip";
import { parseSamplerManifest, SAMPLER_PACK_FORMAT, SAMPLER_PACKS, samplerPack, type SamplerId, type SamplerManifest, type SamplerZone } from "./samplerPacks";

/** A track's ref to a project pack: `asset:<id>`. */
export const USER_PACK_PREFIX = "asset:" as const;
export type UserPackRef = `asset:${string}`;
/** What a sampler track's "sampler" holds: a built-in pack id or a project pack ref. */
export type SamplerRef = SamplerId | UserPackRef;

/** Pack ids: lower-case letters, digits, "-" and "_", 1–48 characters. */
const PACK_ID = /^[a-z0-9][a-z0-9_-]{0,47}$/;
export const isUserPackRef = (v: unknown): v is UserPackRef => typeof v === "string" && v.startsWith(USER_PACK_PREFIX) && PACK_ID.test(v.slice(USER_PACK_PREFIX.length));
export const userPackId = (ref: string): string | undefined => (isUserPackRef(ref) ? ref.slice(USER_PACK_PREFIX.length) : undefined);
export const userPackRef = (id: string): UserPackRef => `${USER_PACK_PREFIX}${id}`;

// ---------------------------------------------------------------- limits

/** Largest pack (all recordings together). */
export const MAX_PACK_BYTES = 64 * 1024 * 1024;
/** Largest single recording. */
export const MAX_PACK_FILE_BYTES = 16 * 1024 * 1024;
/** Most recordings in one pack. */
export const MAX_PACK_FILES = 256;
/** Audio files a pack may hold (by extension). WAV and MP3 decode in every browser; the others not everywhere. */
export const PACK_AUDIO_EXT: Record<string, string> = { wav: "audio/wav", mp3: "audio/mpeg", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", flac: "audio/flac", m4a: "audio/mp4", aac: "audio/aac" };
const NOT_EVERYWHERE = new Set(["ogg", "oga", "opus", "flac"]);
export const packAudioExt = (name: string): string | undefined => { const e = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase(); return e && e in PACK_AUDIO_EXT ? e : undefined; };
const mb = (n: number) => { const m = n / 1048576; return `${Number.isInteger(m) ? m : m.toFixed(1)} MB`; };

// ---------------------------------------------------------------- project store

/** One stored recording of a project pack. */
export interface SamplerPackFile { blobKey: string; mime: string; bytes: number }

/** A user pack in `Project.samplerPacks[id]`. */
export interface ProjectSamplerPack {
  id: string;
  name: string;
  /** The zones (each `file` is a key of `files`), envelope, kind and gain, as in a built-in pack's manifest. */
  manifest: SamplerManifest;
  files: Record<string, SamplerPackFile>;
  /** Lowest and highest root note recorded. */
  range: [number, number];
  /** Octave the Audio editor's grid opens on. */
  octave: number;
  /** The built-in pack closest in kind and range: what a clip plays when this pack is missing (another project). */
  fallback: SamplerId;
  /** How the zones were made. */
  mapping: "manifest" | "sfz" | "names";
  createdAt: string;
}
export type SamplerPackStore = Record<string, ProjectSamplerPack>;

export const samplerPackEntries = (p: { samplerPacks?: SamplerPackStore }): ProjectSamplerPack[] => Object.values(p.samplerPacks ?? {});
/** Every blob the project's packs keep (blob GC and project export follow them). */
export const samplerPackBlobKeys = (p: { samplerPacks?: SamplerPackStore }): string[] => samplerPackEntries(p).flatMap((k) => Object.values(k.files).map((f) => f.blobKey));
export const packBytes = (k: Pick<ProjectSamplerPack, "files">) => Object.values(k.files).reduce((s, f) => s + f.bytes, 0);

export function setSamplerPack<P extends { samplerPacks?: SamplerPackStore }>(p: P, k: ProjectSamplerPack): P {
  return { ...p, samplerPacks: { ...(p.samplerPacks ?? {}), [k.id]: k } };
}
export function removeSamplerPack<P extends { samplerPacks?: SamplerPackStore }>(p: P, id: string): P {
  if (!p.samplerPacks?.[id]) return p;
  const { [id]: _x, ...rest } = p.samplerPacks; void _x;
  if (Object.keys(rest).length) return { ...p, samplerPacks: rest };
  const { samplerPacks: _s, ...q } = p; void _s;
  return q as P;
}

/** A fresh pack id from a name ("My Guitar" → "my-guitar", "my-guitar-2", …). */
export function samplerPackId(store: SamplerPackStore | undefined, name: string): string {
  const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "pack";
  let id = base;
  for (let k = 2; store?.[id] || BUILTIN_IDS.has(id); k++) id = `${base}-${k}`;
  return id;
}
const BUILTIN_IDS = new Set<string>(SAMPLER_PACKS.map((p) => p.id));

/**
 * Which project packs each audio version's clip uses. A version made in the Audio editor (or by create_audio) records
 * the packs its clip refers to in `media.samplerPacks`, so the project knows without reading the clip files.
 */
export interface PackUser { assetId: string; versionId: string; name: string }
export function samplerPackUsers(p: { assets: Record<string, { id: string; name: string; versions: { id: string; media: { samplerPacks?: string[] } }[] }> }, id: string): PackUser[] {
  const out: PackUser[] = [];
  for (const a of Object.values(p.assets)) for (const v of a.versions) if (v.media.samplerPacks?.includes(id)) out.push({ assetId: a.id, versionId: v.id, name: a.name });
  return out;
}

// ---------------------------------------------------------------- resolve

export interface ResolvedPack {
  /** The pack that plays. */
  source: "builtin" | "project" | "fallback";
  /** Built-in id (builtin / fallback) or project pack id. */
  id: string;
  name: string;
  kind: "sustain" | "decay";
  octave: number;
  /** For a project pack: its stored entry. */
  pack?: ProjectSamplerPack;
}

/**
 * The pack a sampler track plays: a built-in id as is; `asset:<id>` from the project store; a missing project pack
 * plays the track's `samplerFallback` (the pack's own fallback is copied there when the track picks it), else "piano".
 */
export function resolveSamplerRef(ref: string | undefined, store: SamplerPackStore | undefined, fallback?: SamplerId): ResolvedPack {
  const uid = ref ? userPackId(ref) : undefined;
  if (uid !== undefined) {
    const k = store?.[uid];
    if (k) return { source: "project", id: k.id, name: k.name, kind: k.manifest.kind, octave: k.octave, pack: k };
    const b = samplerPack(fallback) ?? SAMPLER_PACKS[0];
    return { source: "fallback", id: b.id, name: b.name, kind: b.kind, octave: b.octave };
  }
  const b = samplerPack(ref) ?? SAMPLER_PACKS[0];
  return { source: "builtin", id: b.id, name: b.name, kind: b.kind, octave: b.octave };
}

/** A clip's tracks, for the checks below (structural, so clip parsing stays independent of this module). */
type TracksOf = { tracks: { instrument: string; sampler?: string; samplerFallback?: string; mute?: boolean }[] };

/** Project packs (ids) a clip refers to, present or not. */
export function clipPackRefs(c: TracksOf): string[] {
  const out = new Set<string>();
  for (const t of c.tracks) { const id = t.instrument === "sampler" && t.sampler ? userPackId(t.sampler) : undefined; if (id) out.add(id); }
  return [...out];
}

/**
 * Problems with a clip's pack refs in a project: an `asset:<id>` the project doesn't have is an error (the clip still
 * plays, on its fallback pack). Paths are like the clip parser's ("tracks[2].sampler").
 */
export function samplerRefIssues(c: TracksOf, store: SamplerPackStore | undefined): { path: string; message: string; level: "error" | "warning" }[] {
  const out: { path: string; message: string; level: "error" | "warning" }[] = [];
  c.tracks.forEach((t, i) => {
    if (t.instrument !== "sampler" || !t.sampler) return;
    const id = userPackId(t.sampler);
    if (id === undefined || store?.[id]) return;
    const fb = samplerPack(t.samplerFallback) ?? SAMPLER_PACKS[0];
    const have = Object.keys(store ?? {}).map((x) => `"asset:${x}"`);
    out.push({ path: `tracks[${i}].sampler`, level: "error", message: `The instrument pack "${t.sampler}" is not in this project, so this track plays the built-in "${fb.id}" pack instead. Import the pack again${have.length ? ` or pick one of ${have.join(", ")}` : ""}.` });
  });
  return out;
}

/** The built-in pack closest to a user pack: the same kind first, then the nearest middle of the range. */
export function nearestBuiltin(kind: "sustain" | "decay", range: readonly [number, number]): SamplerId {
  const mid = (range[0] + range[1]) / 2;
  let best = SAMPLER_PACKS[0] as (typeof SAMPLER_PACKS)[number], bs = Infinity;
  for (const b of SAMPLER_PACKS) {
    const s = (b.kind === kind ? 0 : 1000) + Math.abs((b.range[0] + b.range[1]) / 2 - mid) + Math.abs((b.range[1] - b.range[0]) - (range[1] - range[0])) / 4;
    if (s < bs) { bs = s; best = b; }
  }
  return best.id;
}

// ---------------------------------------------------------------- names → notes

const DYNAMICS = ["ppp", "pp", "p", "mp", "mf", "f", "ff", "fff"];
const NOTE_IN_NAME = /(?<![A-Za-z])([A-Ga-g])(#|♯|b|♭)?(-1|[0-9])(?![0-9])/g;
const VEL_IN_NAME = /(?<![A-Za-z])(?:v|vel|velocity|layer|l)(\d{1,3})(?![0-9])/gi;

/**
 * Read a recording's note and velocity layer from its file name: a note name ("C4", "F#3", "Bb2", "piano_a0.wav";
 * C4 = MIDI 60) or else a MIDI number ("60", "piano-060.wav"), and an optional layer: a dynamic ("p", "mf", "ff") or
 * a numbered layer ("v1", "vel2", "layer3", "l1"). The last match wins (folder names and prefixes come first).
 */
export function noteFromFileName(name: string): { midi?: number; layer?: { label: string; rank: number } } {
  const stem = (name.split(/[\\/]/).pop() ?? name).replace(/\.[a-z0-9]+$/i, "");
  let layer: { label: string; rank: number } | undefined;
  let rest = stem.replace(VEL_IN_NAME, (m, n: string) => { layer = { label: `v${Number(n)}`, rank: 100 + Number(n) }; return " ".repeat(m.length); });
  for (const tok of rest.split(/[^A-Za-z0-9#♯♭]+/)) {
    const i = DYNAMICS.indexOf(tok.toLowerCase());
    if (i >= 0 && tok.length) layer = { label: DYNAMICS[i], rank: i };
  }
  let midi: number | undefined;
  for (const m of rest.matchAll(NOTE_IN_NAME)) {
    const acc = m[2] === "♯" ? "#" : m[2] === "♭" ? "b" : m[2] ?? "";
    const n = midiOf(`${m[1].toUpperCase()}${acc}${m[3]}`);
    if (n !== undefined) midi = n;
  }
  if (midi === undefined) {
    rest = rest.replace(NOTE_IN_NAME, " ");
    for (const tok of rest.split(/[^0-9]+/)) if (/^\d{1,3}$/.test(tok) && Number(tok) <= 127) midi = Number(tok);
  }
  return { ...(midi !== undefined ? { midi } : {}), ...(layer ? { layer } : {}) };
}

// ---------------------------------------------------------------- SFZ subset

/** SFZ opcodes the import reads; any other opcode is ignored with one warning listing them. */
export const SFZ_OPCODES = ["sample", "key", "lokey", "hikey", "pitch_keycenter", "lovel", "hivel", "volume", "tune", "ampeg_attack", "ampeg_release", "default_path"] as const;

export interface SfzRegion { sample: string; root: number; lo: number; hi: number; velLo: number; velHi: number; gain?: number; tune?: number }
/** Parse the basic SFZ subset: <control> default_path, <global>/<master>/<group> defaults inherited by <region>s. */
export function parseSfz(text: string): { regions: SfzRegion[]; attack?: number; release?: number; ignored: string[] } {
  const src = text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, "");
  type Ops = Record<string, string>;
  let control: Ops = {}, global: Ops = {}, master: Ops = {}, group: Ops = {}, region: Ops | undefined;
  let header = "";
  const regions: Ops[] = [];
  const ignored = new Set<string>();
  const flush = () => { if (region) regions.push({ ...global, ...master, ...group, ...region }); region = undefined; };
  for (const line of src.split(/\r?\n/)) {
    const marks = [...line.matchAll(/<(\w+)>|([A-Za-z0-9_]+)=/g)];
    marks.forEach((m, i) => {
      if (m[1]) {
        flush();
        header = m[1].toLowerCase();
        if (header === "control") control = {};
        else if (header === "global") { global = {}; master = {}; group = {}; }
        else if (header === "master") { master = {}; group = {}; }
        else if (header === "group") group = {};
        else if (header === "region") region = {};
        return;
      }
      const op = m[2].toLowerCase(), end = i + 1 < marks.length ? marks[i + 1].index! : line.length;
      const val = line.slice(m.index! + m[0].length, end).trim();
      if (!(SFZ_OPCODES as readonly string[]).includes(op)) { ignored.add(op); return; }
      const into = header === "control" ? control : header === "global" ? global : header === "master" ? master : header === "group" ? group : header === "region" ? region : undefined;
      if (into) into[op] = val;
    });
  }
  flush();
  const key = (v: string | undefined) => { if (v === undefined || v === "") return undefined; const n = /^-?\d+$/.test(v) ? Number(v) : midiOf(v.charAt(0).toUpperCase() + v.slice(1)); return n !== undefined && n >= 0 && n <= 127 ? n : undefined; };
  const numv = (v: string | undefined) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : undefined);
  const base = (control.default_path ?? "").replace(/\\/g, "/");
  const out: SfzRegion[] = [];
  for (const r of regions) {
    if (!r.sample) continue;
    const k = key(r.key);
    const lo = key(r.lokey) ?? k ?? 0, hi = key(r.hikey) ?? k ?? 127;
    const root = key(r.pitch_keycenter) ?? k ?? 60;
    const vol = numv(r.volume), tune = numv(r.tune);
    out.push({
      sample: (base + r.sample).replace(/\\/g, "/"), root, lo: Math.min(lo, hi), hi: Math.max(lo, hi),
      velLo: Math.max(1, numv(r.lovel) ?? 1), velHi: Math.min(127, numv(r.hivel) ?? 127),
      ...(vol ? { gain: Math.pow(10, vol / 20) } : {}), ...(tune ? { tune } : {}),
    });
  }
  const first = regions[0] ?? {};
  const attack = numv(first.ampeg_attack), release = numv(first.ampeg_release);
  return { regions: out, ...(attack !== undefined ? { attack } : {}), ...(release !== undefined ? { release } : {}), ignored: [...ignored].sort() };
}

// ---------------------------------------------------------------- import plan

/** A file offered to an import: its path in the zip / its name, its size, and the text of manifest and .sfz files. */
export interface PackInputFile { path: string; bytes: number; text?: string }
export interface PackImportOptions { name?: string; /** A name when neither `name` nor a manifest gives one (a zip's name). */ defaultName?: string; kind?: "sustain" | "decay"; license?: string; source?: string; attack?: number; release?: number }
export interface PackPlan {
  name: string;
  /** Zones with `file` = a stored name (a key of `files`). */
  manifest: SamplerManifest;
  /** Stored name → the input path it comes from. */
  files: Record<string, string>;
  mapping: ProjectSamplerPack["mapping"];
  range: [number, number];
  octave: number;
  fallback: SamplerId;
  bytes: number;
  warnings: string[];
}

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const ignorable = (p: string) => /(^|\/)(__MACOSX|\.)/.test(p.replace(/\\/g, "/")) || p.endsWith("/");

/**
 * Plan a pack from the offered files: a `dionysus.samplerpack/1` manifest (any `*.json` with that format) wins, then a
 * `.sfz` file, else every audio file is mapped by the note in its name. Checks the limits (MAX_PACK_*) and returns
 * the zones plus readable warnings (unmapped files, unsupported SFZ opcodes, formats some browsers can't decode), or
 * an error naming the problem.
 */
export function planSamplerPack(input: PackInputFile[], opts: PackImportOptions = {}): PackPlan | { error: string } {
  const files = input.filter((f) => !ignorable(f.path));
  const audio = files.filter((f) => packAudioExt(f.path));
  const warnings: string[] = [];
  if (!audio.length) return { error: `No audio files found. A pack is a zip or a set of audio files (${Object.keys(PACK_AUDIO_EXT).map((e) => `.${e}`).join(", ")}) named by note (e.g. "C4.wav", "piano_F#3_p.wav", "60.mp3"), plus an optional manifest.json or .sfz.` };
  for (const f of audio) if (f.bytes > MAX_PACK_FILE_BYTES) return { error: `"${baseName(f.path)}" is ${mb(f.bytes)}; one recording may be at most ${mb(MAX_PACK_FILE_BYTES)}. Shorten or compress it (MP3 or a mono WAV).` };
  // A file can be offered under a folder path ("Piano/Samples/C4.wav"); refs match by full path, then by name.
  const byPath = new Map<string, PackInputFile>(), byName = new Map<string, PackInputFile[]>();
  for (const f of audio) { byPath.set(f.path.replace(/\\/g, "/").toLowerCase(), f); const n = baseName(f.path).toLowerCase(); byName.set(n, [...(byName.get(n) ?? []), f]); }
  const find = (ref: string, from = ""): PackInputFile | undefined => {
    const r = ref.replace(/\\/g, "/").replace(/^\.\//, "");
    const dir = from.includes("/") ? from.slice(0, from.lastIndexOf("/") + 1) : "";
    return byPath.get((dir + r).toLowerCase()) ?? byPath.get(r.toLowerCase()) ?? byName.get(baseName(r).toLowerCase())?.[0];
  };
  // Stored names: the file's own name, made unique and safe for a manifest ("C#4 soft.wav" → "C-4-soft.wav").
  const stored = new Map<PackInputFile, string>(), taken = new Set<string>();
  const storeName = (f: PackInputFile) => {
    let s = stored.get(f);
    if (s) return s;
    const ext = packAudioExt(f.path)!, stem = baseName(f.path).replace(/\.[a-z0-9]+$/i, "").replace(/#/g, "s").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[^A-Za-z0-9]+/, "") || "sample";
    s = `${stem}.${ext}`;
    for (let k = 2; taken.has(s.toLowerCase()); k++) s = `${stem}-${k}.${ext}`;
    taken.add(s.toLowerCase()); stored.set(f, s);
    return s;
  };

  let zones: SamplerZone[] = [];
  let mapping: PackPlan["mapping"] = "names";
  let base: Partial<SamplerManifest> = {};
  const manifestFile = files.find((f) => /\.json$/i.test(f.path) && f.text && /"dionysus\.samplerpack\/1"/.test(f.text));
  const sfzFile = files.find((f) => /\.sfz$/i.test(f.path) && f.text !== undefined);
  if (manifestFile) {
    mapping = "manifest";
    let raw: Record<string, unknown>;
    try { raw = JSON.parse(manifestFile.text!) as Record<string, unknown>; } catch (e) { return { error: `${baseName(manifestFile.path)} is not valid JSON: ${e instanceof Error ? e.message : String(e)}` }; }
    if (!Array.isArray(raw.zones)) return { error: `${baseName(manifestFile.path)}: "zones" must be a non-empty array.` };
    const missing: string[] = [];
    const rz = raw.zones.map((z: unknown) => {
      if (!z || typeof z !== "object" || typeof (z as { file?: unknown }).file !== "string") return z;
      const f = find((z as { file: string }).file, manifestFile.path);
      if (!f) { missing.push((z as { file: string }).file); return z; }
      return { ...(z as object), file: storeName(f) };
    });
    if (missing.length) return { error: `${baseName(manifestFile.path)} names files that are not in the pack: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ` and ${missing.length - 5} more` : ""}.` };
    let m: SamplerManifest;
    try { m = parseSamplerManifest({ ...raw, format: SAMPLER_PACK_FORMAT, zones: rz }, typeof raw.name === "string" ? raw.name : "pack"); } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
    zones = m.zones;
    base = { name: m.name, kind: m.kind, attack: m.attack, release: m.release, gain: m.gain, ...(m.source ? { source: m.source } : {}), ...(m.license ? { license: m.license } : {}) };
  } else if (sfzFile) {
    mapping = "sfz";
    const s = parseSfz(sfzFile.text!);
    if (!s.regions.length) return { error: `${baseName(sfzFile.path)} has no <region> with a sample.` };
    const missing: string[] = [];
    for (const r of s.regions) {
      const f = find(r.sample, sfzFile.path);
      if (!f) { missing.push(r.sample); continue; }
      zones.push({ file: storeName(f), root: r.root, lo: r.lo, hi: r.hi, velLo: r.velLo, velHi: r.velHi, ...(r.gain !== undefined ? { gain: r.gain } : {}), ...(r.tune !== undefined ? { tune: r.tune } : {}) });
    }
    if (missing.length) warnings.push(`${missing.length} region${missing.length > 1 ? "s name samples" : " names a sample"} not in the pack (skipped): ${missing.slice(0, 3).join(", ")}${missing.length > 3 ? ", …" : ""}.`);
    if (!zones.length) return { error: `None of the samples ${baseName(sfzFile.path)} names are in the pack.` };
    if (s.ignored.length) warnings.push(`SFZ opcodes not supported (ignored): ${s.ignored.slice(0, 12).join(", ")}${s.ignored.length > 12 ? ", …" : ""}. Supported: ${SFZ_OPCODES.join(", ")}.`);
    base = { ...(s.attack !== undefined ? { attack: s.attack } : {}), ...(s.release !== undefined ? { release: s.release } : {}) };
  } else {
    const named: { f: PackInputFile; midi: number; layer?: { label: string; rank: number } }[] = [];
    const unmapped: string[] = [];
    for (const f of [...audio].sort((a, b) => a.path.localeCompare(b.path))) {
      const r = noteFromFileName(f.path);
      if (r.midi === undefined) unmapped.push(baseName(f.path)); else named.push({ f, midi: r.midi, layer: r.layer });
    }
    if (!named.length) return { error: `No file name has a note in it (e.g. "C4.wav", "F#3_p.wav", "Bb2.mp3" or a MIDI number like "60.wav"), and there is no manifest.json or .sfz to map them. Rename the files or add a manifest.` };
    if (unmapped.length) warnings.push(`${unmapped.length} file${unmapped.length > 1 ? "s have" : " has"} no note in the name (skipped): ${unmapped.slice(0, 4).join(", ")}${unmapped.length > 4 ? ", …" : ""}.`);
    // Velocity layers: dynamics (ppp … fff) or numbered layers (v1, v2 …), softest first; unlabelled files count as mf.
    const labelled = named.some((x) => x.layer);
    const rankOf = (x: (typeof named)[number]) => (x.layer ? x.layer.rank : labelled ? DYNAMICS.indexOf("mf") : 0);
    const ranks = [...new Set(named.map(rankOf))].sort((a, b) => a - b);
    const dups: string[] = [];
    ranks.forEach((rank, li) => {
      const velLo = Math.floor((li * 127) / ranks.length) + 1, velHi = Math.floor(((li + 1) * 127) / ranks.length);
      const byRoot = new Map<number, PackInputFile>();
      for (const x of named) if (rankOf(x) === rank) { if (byRoot.has(x.midi)) dups.push(baseName(x.f.path)); else byRoot.set(x.midi, x.f); }
      const roots = [...byRoot.keys()].sort((a, b) => a - b);
      roots.forEach((root, k) => {
        const lo = k === 0 ? 0 : Math.floor((roots[k - 1] + root) / 2) + 1, hi = k === roots.length - 1 ? 127 : Math.floor((root + roots[k + 1]) / 2);
        zones.push({ file: storeName(byRoot.get(root)!), root, lo, hi, velLo, velHi });
      });
    });
    if (dups.length) warnings.push(`${dups.length} file${dups.length > 1 ? "s repeat" : " repeats"} a note of the same layer (round robins aren't supported; skipped): ${dups.slice(0, 4).join(", ")}${dups.length > 4 ? ", …" : ""}.`);
    if (ranks.length > 1) warnings.push(`${ranks.length} velocity layers (${ranks.map((r) => (r >= 100 ? `v${r - 100}` : DYNAMICS[r])).join(", ")}), softest first, each an equal share of 1–127.`);
  }

  const used = [...stored.entries()];
  if (used.length > MAX_PACK_FILES) return { error: `The pack has ${used.length} recordings; the limit is ${MAX_PACK_FILES}. Keep every 3rd or 4th note (the sampler pitch-shifts between them).` };
  const bytes = used.reduce((s, [f]) => s + f.bytes, 0);
  if (bytes > MAX_PACK_BYTES) return { error: `The pack's recordings are ${mb(bytes)}; the limit is ${mb(MAX_PACK_BYTES)} per pack. Use fewer notes or layers, or compress them (MP3, mono).` };
  const odd = [...new Set(used.map(([f]) => packAudioExt(f.path)!).filter((e) => NOT_EVERYWHERE.has(e)))];
  if (odd.length) warnings.push(`.${odd.join(", .")} files don't decode in every browser (Safari); WAV or MP3 play everywhere.`);
  const unused = audio.filter((f) => !stored.has(f)).length;
  if (unused && mapping !== "names") warnings.push(`${unused} audio file${unused > 1 ? "s are" : " is"} not used by the ${mapping === "sfz" ? "SFZ" : "manifest"} (not stored).`);

  const kind = opts.kind ?? base.kind ?? "decay";
  const roots = zones.map((z) => z.root);
  const range: [number, number] = [Math.min(...roots), Math.max(...roots)];
  const name = (opts.name?.trim() || base.name || opts.defaultName?.trim() || (sfzFile ? baseName(sfzFile.path).replace(/\.sfz$/i, "") : "") || "My instrument").slice(0, 60);
  const manifest: SamplerManifest = {
    format: SAMPLER_PACK_FORMAT, id: "", name, kind,
    attack: opts.attack ?? base.attack ?? (kind === "sustain" ? 0.02 : 0.003),
    release: opts.release ?? base.release ?? (kind === "sustain" ? 0.5 : 0.3),
    gain: base.gain ?? 1,
    ...(opts.source ?? base.source ? { source: opts.source ?? base.source } : {}),
    ...(opts.license ?? base.license ? { license: opts.license ?? base.license } : {}),
    zones,
  };
  return {
    name, manifest, files: Object.fromEntries(used.map(([f, s]) => [s, f.path])), mapping, range,
    octave: Math.max(0, Math.min(8, Math.floor((range[0] + range[1]) / 24) - 1)), fallback: nearestBuiltin(kind, range), bytes, warnings,
  };
}

/** A short description of a pack for lists (tools and the editor). */
export function packSummary(k: ProjectSamplerPack) {
  const layers = new Set(k.manifest.zones.map((z) => `${z.velLo}-${z.velHi}`)).size;
  return { ref: userPackRef(k.id), id: k.id, name: k.name, kind: k.manifest.kind, range: k.range, zones: k.manifest.zones.length, layers, kb: Math.round(packBytes(k) / 1024), mapping: k.mapping, fallback: k.fallback, ...(k.manifest.license ? { license: k.manifest.license } : {}) };
}

/**
 * Fill in `samplerFallback` on tracks that play a project pack without one (the pack's own nearest built-in), so the
 * clip still plays sensibly when copied to a project without the pack. Returns the same clip when nothing changes.
 */
export function withPackFallbacks<C extends { tracks: { instrument: string; sampler?: string; samplerFallback?: SamplerId }[] }>(c: C, store: SamplerPackStore | undefined): C {
  let changed = false;
  const tracks = c.tracks.map((t) => {
    const id = t.instrument === "sampler" && t.sampler ? userPackId(t.sampler) : undefined;
    const k = id !== undefined ? store?.[id] : undefined;
    if (!k || t.samplerFallback) return t;
    changed = true;
    return { ...t, samplerFallback: k.fallback };
  });
  return changed ? { ...c, tracks } : c;
}
