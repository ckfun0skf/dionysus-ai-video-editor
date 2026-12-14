/**
 * P12-REVIEW: timeline tools for the WebMCP agent (read the timeline, lint it for review problems) and the schema of
 * the timeline edit and frame capture tools. Pure: the UI (ui/agent/timelineTools) runs the edits through engine
 * commands (one undo step each) and adds the checks that need decoded media (frames, audio).
 */
import { audioOutputOf } from "./spatial";
import { compositionDuration, transformOf, versionOf, type Placement, type Project, type Track } from "./model";
import { mainTrack } from "./ops";
import { codeRoleOf } from "./codeRoles";
import { needsPromptItems } from "./storySync";
import { missingTrackers } from "./codeInputs";
import { TICKS_PER_SECOND } from "./time";
import { textOf } from "./text";
import { maskToJson } from "./mask";
import { motionPathToJson } from "./motionPath";
import { STORY_ASSET_TYPES } from "./storyJson";
import { clipTypeAgentTools, clipTypeDescribe, isKnownClipType } from "../clipTypes";

type Schema = Record<string, unknown>;
export interface TimelineToolDef { name: string; title: string; description: string; inputSchema: Schema; readOnly: boolean }

const num = (description: string, extra: Schema = {}): Schema => ({ type: "number", description, ...extra });
const str = (description: string): Schema => ({ type: "string", description });
const obj = (properties: Record<string, Schema>, required: string[] = []): Schema => ({ type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: false });

export const TIMELINE_TOOLS: TimelineToolDef[] = [
  { name: "get_timeline", title: "Read the timeline", readOnly: true,
    description: "The timeline as JSON: settings (size, fps), duration, and every track (id, kind, group, main) with its clips (id, start/duration/in in seconds, asset, type, volume, effect, transform, text, link parent, storyShot, version, pinnedVersion, mask, motionPath). Times are seconds. version is the take showing now; pinnedVersion is set when this clip stays on that take instead of following the storyboard. mask, when present, is a clip visibility mask (source-picture fractions; key times in seconds) — not an effect limit and not a tracker box mask (that stays on tracks[].mask). motionPath, when present, moves the clip (nodes with t in seconds from the clip start; see set_clip_motion_path).",
    inputSchema: obj({}) },
  { name: "capture_frame", title: "Capture a frame", readOnly: true,
    description: "Render the composited frame at timeSec exactly as export would and return it as a JPEG image (maxWidth px wide, default 640, at most 1280).",
    inputSchema: obj({ timeSec: num("Time in seconds."), maxWidth: num("Image width in px (default 640, max 1280).") }, ["timeSec"]) },
  { name: "capture_shot_frame", title: "Capture a frame of an earlier shot", readOnly: false,
    description: "Storyboard frame references (\"frameOf\", RULE 50): grab the frame at atSec of the source shot's selected clip and store it as the picked frame (a PNG version with { frameOf, atSec, sourceVersionId }) of the target shot's frameOf reference. Give \"shotId\" (the target shot) and, when it has several frame references, \"frameOf\" (the source shot) or \"slotId\". atSec defaults to the reference's atSec. Fails when the source shot has no clip yet (generate it first). One undo step; returns the state and the PNG.",
    inputSchema: obj({ shotId: str("Target shot id (the shot that uses the frame)."), frameOf: str("Source shot id (optional when the target has one frame reference)."), slotId: str("The frame reference slot id, e.g. \"s2.frameof.s1\" (instead of shotId / frameOf)."), atSec: num("Seconds into the source clip (default: the reference's atSec, else 0).") }) },
  { name: "contact_sheet", title: "Contact sheet", readOnly: true,
    description: "One JPEG grid of frames across the whole timeline, each labelled with its time. Give \"count\" (frames, default 12, max 36) or \"interval\" (seconds between frames). Use it to review the cut at a glance.",
    inputSchema: obj({ count: num("Number of frames (default 12, max 36)."), interval: num("Seconds between frames (overrides count)."), maxWidth: num("Sheet width in px (default 1280).") }) },
  { name: "review_lint", title: "Review the timeline", readOnly: true,
    description: "List review problems with times and clip ids: storyboard items needing a prompt, shots removed from the timeline, very short clips, gaps and black frames, overlay clips not linked to a main clip, audio clipping or long silence, text off the frame, and missing media. Fix them with the edit tools, then run it again.",
    inputSchema: obj({ minClipSec: num("Clips shorter than this are flagged (default 0.5)."), media: { type: "boolean", description: "Also decode frames and audio for black frames, clipping and silence (default true; slower)." } }) },
  { name: "move_clip", title: "Move a clip", readOnly: false,
    description: "Move a clip to startSec, optionally onto another track (trackId of the same kind). Linked layers move with a main clip. One undo step; returns the clip.",
    inputSchema: obj({ id: str("Clip id."), startSec: num("New start in seconds."), trackId: str("Target track id (default: the clip's track).") }, ["id", "startSec"]) },
  { name: "trim_clip", title: "Trim a clip", readOnly: false,
    description: "Move a clip's left or right edge to atSec on the timeline. ripple: true closes/opens the gap on the main track. One undo step; returns the clip.",
    inputSchema: obj({ id: str("Clip id."), edge: { type: "string", enum: ["left", "right"] }, atSec: num("New edge time in seconds."), ripple: { type: "boolean" } }, ["id", "edge", "atSec"]) },
  { name: "import_subtitles", title: "Import subtitles from SRT/VTT text", readOnly: false,
    description: "Add pasted SRT or WebVTT text as subtitle cues (each cue a text clip). Without trackId a new subtitle layer is created; with trackId the cues are pasted onto that existing text track and inherit its Caption style. Cues need a 00:00:01,000 --> 00:00:03,000 timing line. One undo step; returns the number of cues.",
    inputSchema: obj({ text: str("The SRT or VTT text."), trackId: str("Optional existing text track id to paste onto.") }, ["text"]) },
  { name: "add_blank_clip", title: "Add a blank (solid colour) clip", readOnly: false,
    description: "Add a solid colour clip at atSec: track \"main\" inserts it on the main track (later clips move up like any insert), \"overlay\" puts it on the first overlay layer with room (else a new one). color is #rrggbb; durationSec defaults to 3. To change the colour later call set_blank_color. One undo step; returns the clip.",
    inputSchema: obj({ track: { type: "string", enum: ["main", "overlay"] }, atSec: num("Timeline start in seconds."), color: str("#rrggbb"), durationSec: num("Length in seconds (default 3).") }, ["track", "atSec", "color"]) },
  { name: "add_code_effect", title: "Add a code effect", readOnly: false,
    description: "Add an effect clip that runs a code package with \"role\": \"effect\" (get_timeline lists it under assets with \"role\": \"effect\") from atSec for durationSec (default 3) on the Effects layer. applyTo \"main\" (default) changes the main track before overlays and text; \"all\" changes the finished frame. Each frame the package gets that picture as ctx.source. A package of another role is rejected. One undo step; returns the clip.",
    inputSchema: obj({ assetId: str("Code package asset id (role effect)."), atSec: num("Timeline start in seconds."), durationSec: num("Length in seconds (default 3)."), applyTo: { type: "string", enum: ["main", "all"] } }, ["assetId", "atSec"]) },
  { name: "set_code_transition", title: "Use a code transition on a cut", readOnly: false,
    description: "Use a code package with \"role\": \"transition\" on the cut into clipId (a main-track clip that starts where another ends). It draws ctx.from (outgoing) and ctx.to (incoming) over ctx.progress 0 → 1. durationSec defaults to 0.5 (each clip gives at most half of itself). A package of another role is rejected. One undo step; returns the clip.",
    inputSchema: obj({ clipId: str("The incoming clip of the cut."), assetId: str("Code package asset id (role transition)."), durationSec: num("Transition length in seconds (default 0.5).") }, ["clipId", "assetId"]) },
  { name: "set_clip_input", title: "Choose where a code clip's input reads from", readOnly: false,
    description: "A code clip's manifest \"inputs\" are references (numbers only, as ctx.inputs[name]) of three types: \"graphic\" (a picture: { luma, avgColor, motion, histogram[16] }; sources: \"program\" = the picture under the clip (default), a video track name, \"track:<id>\" or \"clip:<id>\" of a main or overlay clip), \"audio\" (a sound: { rms, peak, bands[8], onset, envelope }; sources: \"mix\" = everything you hear (default), an audio-carrying track or clip) and \"tracker\" ({ x, y, width, height, scale, rotation, found }; sources: \"none\" (default), \"clip:<clip id>#<tracker id>\" from get_timeline tracks[], or \"clip:<clip id>#@<tracker name>\" for a tracker the user still has to set (found:false until it exists)). The older type names \"scene\", \"beat\" and \"track\" mean graphic, audio and tracker. Bindings store ids, so renaming a track keeps them. source omitted = back to the default. One undo step; returns the clip.",
    inputSchema: obj({ clipId: str("Code (html) clip id."), input: str("Input name from the clip's manifest."), source: str("mix | program | a track name | track:<id> | clip:<id>; omit to reset.") }, ["clipId", "input"]) },
  { name: "rename_track", title: "Rename a track (layer)", readOnly: false,
    description: "Rename a track (get_timeline lists track ids and names). Names are for people and for set_clip_input; bindings use the id, so nothing breaks. 1-40 characters. One undo step.",
    inputSchema: obj({ trackId: str("Track id."), name: str("New name.") }, ["trackId", "name"]) },
  { name: "track_clip", title: "Add a tracker to a video clip", readOnly: false,
    description: "Host-side region tracker (classic template matching with a scale search, not AI subject segmentation; best on high-contrast features that stay in view). Adds a new tracker (\"Track 1\", \"Track 2\"…; a clip can have several, each independent) or re-analyses trackId. region = the box to follow on the frame at atSec (default: the range start), as fractions 0-1 of the video frame { x, y, w, h } (x/y = top-left). The box grows and shrinks with the feature. fromSec / toSec (timeline seconds inside the clip) limit the tracker to part of the clip (default: whole clip); outside that range and on lost frames (the feature left the picture or the match is too weak) there is no position: code inputs get found:false, followers hold, an inside mask hides the clip. followers = clip ids (text, photo, overlay, code) that follow the box; mask \"inside\" / \"outside\". One undo step; returns the tracker id, frames, unstable and lost counts and a few positions.",
    inputSchema: obj({ clipId: str("Video clip id."), region: obj({ x: num("Left, 0-1 of the frame width."), y: num("Top, 0-1 of the frame height."), w: num("Width, 0-1."), h: num("Height, 0-1.") }, ["x", "y", "w", "h"]), atSec: num("Timeline time of the frame the region is drawn on (default: range start)."), fromSec: num("Range start, timeline seconds (default: clip start)."), toSec: num("Range end, timeline seconds (default: clip end)."), trackId: str("Re-analyse this tracker instead of adding one."), name: str("Tracker name (default Track n)."), followers: { type: "array", items: { type: "string" }, description: "Clip ids that follow the box." }, mask: { type: "string", enum: ["inside", "outside"] } }, ["clipId", "region"]) },
  { name: "get_track", title: "Read a tracker's positions", readOnly: true,
    description: "Positions of tracker trackId on clipId (trackId may be omitted when the clip has one tracker) every everySec seconds (default 0.5) across its range: { t, found, x, y, width, height, scale, conf } with x/y the box centre and width/height its size as fractions 0-1 of the output frame, scale vs the first box, conf 0-1. found:false rows (lost or weak) carry no position.",
    inputSchema: obj({ clipId: str("Tracked video clip id."), trackId: str("Tracker id (get_timeline lists tracks[] on the clip)."), everySec: num("Spacing in seconds (default 0.5).") }, ["clipId"]) },
  { name: "attach_track", title: "Make a clip follow a tracker", readOnly: false,
    description: "Make clipId (text, photo, overlay or code clip overlapping the tracker's range) follow tracker trackId of targetId (trackId required when the target has several). Its current offset from the box, measured at atSec, is kept; scale follows the changing box size unless scale is false; rotation follows the target clip. Lost / out-of-range frames get no key (the follower holds). Written as x/y/scale keyframes you can still edit. One undo step; returns the clip.",
    inputSchema: obj({ clipId: str("Follower clip id."), targetId: str("Tracked video clip id."), trackId: str("Tracker id on targetId."), atSec: num("Time at which the current offset is measured."), scale: { type: "boolean", description: "Follow the box size (default true)." } }, ["clipId", "targetId"]) },
  { name: "set_track_mask", title: "Mask a tracked clip by a tracker's box", readOnly: false,
    description: "Traveling mask from tracker trackId of clipId: \"inside\" shows the clip only inside the box (hidden where the feature is lost or outside the range), \"outside\" cuts the box out, \"off\" removes it. One undo step; returns the clip.",
    inputSchema: obj({ clipId: str("Tracked video clip id."), trackId: str("Tracker id."), mask: { type: "string", enum: ["inside", "outside", "off"] } }, ["clipId", "mask"]) },
  { name: "set_track_range", title: "Change the part of a clip a tracker covers", readOnly: false,
    description: "Set tracker trackId's range on clipId to fromSec–toSec (timeline seconds inside the clip). Shrinking drops the analysis outside the new range; extending analyses only the new part, starting from the box at the old edge. Optional name renames the tracker. One undo step; returns the tracker.",
    inputSchema: obj({ clipId: str("Tracked video clip id."), trackId: str("Tracker id."), fromSec: num("Range start, timeline seconds."), toSec: num("Range end, timeline seconds."), name: str("New tracker name.") }, ["clipId", "trackId"]) },
  { name: "list_unused_assets", title: "List unused media and old versions", readOnly: true,
    description: "What Clean up project would offer: \"unused\" = assets nothing uses (no clip, code effect or transition, storyboard slot or shot, binding of a used code clip, or source of a used asset), \"oldVersions\" = versions of kept assets that are not selected and that nothing points at, \"instrumentPacks\" = imported sampler packs no audio clip plays, and \"models\" = 3D models (project library files) that no scene version, saved block or template uses. Pass the ids you choose to delete_assets.",
    inputSchema: obj({}, []) },
  { name: "delete_assets", title: "Delete unused media and old versions", readOnly: false,
    description: "Remove unused assets (assetIds), old versions (versions: [{ assetId, versionId }]), unused instrument packs (samplerPacks: pack ids) and unused 3D models (models: ids) that list_unused_assets reports; anything still in use is refused with the reason. One undo step (Clean up project). Their files are freed after the next start.",
    inputSchema: obj({ assetIds: { type: "array", items: { type: "string" }, description: "Unused asset ids." }, versions: { type: "array", items: obj({ assetId: str("Asset id."), versionId: str("Old version id.") }, ["assetId", "versionId"]), description: "Old versions to remove." }, samplerPacks: { type: "array", items: { type: "string" }, description: "Unused instrument pack ids (instrumentPacks[].packId)." }, models: { type: "array", items: { type: "string" }, description: "Unused 3D model ids (models[].id)." } }, []) },
  { name: "set_blank_color", title: "Change a blank clip's colour", readOnly: false,
    description: "Set the colour (#rrggbb) of a blank clip (get_timeline shows \"blank\": \"#rrggbb\" on it). One undo step; returns the clip.",
    inputSchema: obj({ clipId: str("Blank clip id."), color: str("#rrggbb") }, ["clipId", "color"]) },
  { name: "audio_prompt", title: "Prompt for an AI-written audio clip", readOnly: true,
    description: "Returns the prompt that asks an AI for a sound or music clip in the dionysus.audioclip/1 JSON format (rendered in the browser to WAV). Pass the JSON reply to create_audio.",
    inputSchema: obj({ name: str("Short name of the sound."), brief: str("What it should sound like."), durationSec: num("Length in seconds (optional).") }, ["brief"]) },
  { name: "create_audio", title: "Create audio from audio clip JSON", readOnly: false,
    description: "Render a dionysus.audioclip/1 JSON clip (the AI's reply to audio_prompt, or your own) to WAV, import it as an audio asset and add it on an audio track at atSec (default: 0). Invalid JSON is rejected with the problems listed, and so is a sampler track whose \"sampler\": \"asset:<id>\" names a pack this project doesn't have (list_sampler_packs). One undo step; returns the clip.",
    inputSchema: obj({ json: { type: ["string", "object"], description: "The audio clip JSON (or the reply containing a ```json block)." }, atSec: num("Timeline start in seconds.") }, ["json"]) },
  { name: "list_sampler_packs", title: "List instrument packs", readOnly: true,
    description: "The recorded instruments a sampler track can play: \"builtin\" (ref = the pack id, e.g. \"piano\") and \"project\" (packs imported into this project: ref \"asset:<id>\", name, kind, range [lowest, highest MIDI root], zones, velocity layers, kb, how it was mapped, its built-in \"fallback\", and usedBy = audio asset ids).",
    inputSchema: obj({}, []) },
  { name: "import_sampler_pack", title: "Import an instrument pack", readOnly: false,
    description: "Import your own recordings as a sampler pack of this project (stored with the project and carried by project export). files: a zip, or audio files (.wav, .mp3, .ogg, .flac, .m4a), each { url, name? } (https, http://localhost or this site) or { name, dataUrl }. Without a manifest every file is mapped by the note in its name (\"C4.wav\", \"F#3_p.wav\", \"Bb2.mp3\", \"60.wav\"; C4 = MIDI 60) with optional velocity layers (p / mf / f … or v1 / v2 …); a dionysus.samplerpack/1 manifest (\"manifest\", or a manifest.json in the files) or a basic SFZ (\"sfz\" text, or a .sfz file: sample, key, lokey, hikey, pitch_keycenter, lovel, hivel, volume, tune, ampeg_attack, ampeg_release, default_path) maps them instead. kind \"sustain\" loops held notes (with manifest loop points), \"decay\" (default) rings and fades. Limits: 64 MB per pack, 16 MB and 256 files. One undo step; returns its ref (\"asset:<id>\") for create_audio, and warnings.",
    inputSchema: obj({ files: { type: "array", items: { type: "object" }, description: "Zip or audio files: { url, name? } or { name, dataUrl }." }, name: str("Pack name (default: the zip's name)."), kind: { type: "string", enum: ["sustain", "decay"] }, manifest: { type: "object", description: "A dionysus.samplerpack/1 manifest whose zone files name the given files." }, sfz: str("SFZ text whose samples name the given files."), license: str("Licence of the recordings (e.g. CC0-1.0)."), source: str("Where the recordings come from.") }, ["files"]) },
  { name: "delete_sampler_pack", title: "Delete an instrument pack", readOnly: false,
    description: "Remove an imported instrument pack (id or \"asset:<id>\"). Refused while any audio clip version plays it (the error names them). One undo step; the recordings are freed after the next start.",
    inputSchema: obj({ id: str("Pack id or ref.") }, ["id"]) },
  { name: "list_project_models", title: "List the project's 3D models", readOnly: true,
    description: "The 3D models of this project's media library (GLB, glTF, VRM characters, animation-only GLBs; stored once, used by any 3D scene by id): id, title, kind (model = a prop, character, animation), a one-line summary, bounds [x, y, z] in metres, rig (humanoid / skinned / none), clip names, licence and usedBy = the scene assets that use it (any version). Filter by query (words in the title, tags, file or clip names), kind, rigged or animated.",
    inputSchema: obj({ query: str("Words to match."), kind: { type: "string", enum: ["all", "model", "character", "animation"] }, rigged: { type: "boolean", description: "Only rigged models." }, animated: { type: "boolean", description: "Only models with animation clips." } }, []) },
  { name: "import_model", title: "Import a 3D model into the project", readOnly: false,
    description: "Import a 3D model into the project media library, once for every scene: files = the model (.glb, .vrm, or a .gltf with its .bin and textures), each { url, name? } (https, http://localhost or this site) or { name, dataUrl }. license is required (only import what the user gave you or chose; never download third-party models without the user's OK). Bounds, rig (VRM or a humanoid skeleton makes a character), clips and a thumbnail are read once; kind is detected (model / character / animation) unless given. The same file already in the project is reused. One undo step; returns the id for use_asset and new_scene_with_models.",
    inputSchema: obj({ files: { type: "array", items: { type: "object" }, description: "The model: { url, name? } or { name, dataUrl } (a .gltf with its resources)." }, name: str("Title (default: the file name)."), kind: { type: "string", enum: ["model", "character", "animation"] }, license: str("Licence, e.g. CC0-1.0."), author: str("Author (credit)."), source: str("Where it comes from (https://…)."), tags: { type: "array", items: { type: "string" } } }, ["files", "license"]) },
  { name: "delete_model", title: "Delete a 3D model", readOnly: false,
    description: "Delete a 3D model from the project (id or title). Refused while a scene (any version) or a saved character, location or template uses it: the error names them. force: true deletes anyway (only after the user confirmed; those scenes then show the file as missing). One undo step.",
    inputSchema: obj({ id: str("Model id or title."), force: { type: "boolean", description: "Delete even though scenes use it (the user confirmed)." } }, ["id"]) },
  { name: "new_scene_with_models", title: "New 3D scene with project models", readOnly: false,
    description: "Add a 3D scene clip at atSec (default 0) showing project models side by side on a floor, the camera framed on them: characters act, an animation joins the scene's clips and plays on the first character. One undo step; returns clipId for the scene tools.",
    inputSchema: obj({ models: { type: "array", items: { type: "string" }, description: "Model ids or titles (list_project_models)." }, atSec: num("Timeline start in seconds.") }, ["models"]) },
  { name: "slip_clip", title: "Slip a clip's source range", readOnly: false,
    description: "Show a different part of the source inside a video, audio or HTML clip: set the source in point to inSec. The clip keeps its timeline position and length; inSec is clamped so the range stays inside the media. moveLinked: true slips linked audio/overlays by the same amount. Images and text cannot slip. One undo step; returns the clip.",
    inputSchema: obj({ clipId: str("Clip id."), inSec: num("New source in point in seconds."), moveLinked: { type: "boolean" } }, ["clipId", "inSec"]) },
  { name: "replace_clip_asset", title: "Replace a clip's asset", readOnly: false,
    description: "Swap the media of a clip for another asset of the same kind, keeping every other property (position, length, effects, links). The in point is kept when it fits, otherwise moved earlier. If the new source is shorter than the clip, pass onShort: \"shorten\" (clip ends with the source) or \"hold\" (keep length, freeze the last frame); without it the call fails and explains. One undo step; returns the clip. On a shot placeholder (get_timeline \"placeholder\": true) any video, image or html asset fills it in place. On a main-track clip that came from a storyboard shot, the asset is added as a new version of that shot and pinned to THIS clip only (split halves and copies stay on their takes). If the new take is longer than the clip/shot, pass fit \"trim\" (keep the shot length; inSec picks the start, default 0) or \"full\" (use the whole take; later clips move when ripple is true); without fit the call fails and explains. A shorter take shortens the clip (ripple follows ripple). mode \"new\" (default) adds a version; mode \"replace\" overwrites the clip's current take in place (other clips showing that take update).",
    inputSchema: obj({ clipId: str("Clip id."), assetId: str("Asset id of the same kind."), onShort: { type: "string", enum: ["shorten", "hold"] }, fit: { type: "string", enum: ["trim", "full"] }, inSec: num("When fit is trim: start of the kept segment in the new take (default 0)."), ripple: { type: "boolean", description: "When fit is full or the take is shorter: move later main-track clips (default false)." }, mode: { type: "string", enum: ["new", "replace"], description: "new (default) adds a version pinned to this clip; replace overwrites the current take in place." } }, ["clipId", "assetId"]) },
  { name: "split_clip", title: "Split a clip", readOnly: false,
    description: "Split a clip at atSec (inside it). One undo step; returns both halves.",
    inputSchema: obj({ id: str("Clip id."), atSec: num("Split time in seconds.") }, ["id", "atSec"]) },
  { name: "delete_clip", title: "Delete clips", readOnly: false,
    description: "Delete one or more clips (and the layers linked to them). ripple: true closes the gap on the main track. One undo step.",
    inputSchema: obj({ ids: { type: "array", items: { type: "string" }, description: "Clip ids." }, ripple: { type: "boolean" } }, ["ids"]) },
  { name: "set_clip_props", title: "Set clip properties", readOnly: false,
    description: "Change a clip in one undo step: volume (0..2), transform { x, y, scale, rotation, opacity } (null resets), effect { preset, params } (effect clips only; videoEffect preset ids and param ranges as in get_guide), fades { inSec, outSec }, speed (0.25..4), blend, text (text clips only: { text, size, color, … }); P14 sound position (clips with sound): position { azimuth -180..180 (0 front, -90 left, 90 right, ±180 behind), distance 0..1 (0 at the ear, 1 ≈ 20 m), width? 0..1 (1 keeps a stereo file's own image) } or null (centre, unprocessed), pan -1..1 (shorthand: azimuth = pan × 90), positionKeys [{ t: seconds from the clip start, azimuth, distance }] or null, trackPosition (default for the clip's track) and audioOutput { mode: stereo | binaural, environment?: room | outdoor } (whole project). Values are never clamped: an unknown preset, param, field or an out-of-range value fails the whole call with the reason and nothing changes. Returns the clip.",
    inputSchema: obj({ id: str("Clip id."), volume: num("0..2 (1 = unchanged)."), transform: { type: ["object", "null"] }, effect: { type: "object" }, fades: { type: "object" }, speed: num("0.25..4."), blend: str("Blend mode id."), text: { type: "object" }, position: { type: ["object", "null"] }, positionKeys: { type: ["array", "null"] }, pan: num("-1..1 shorthand for azimuth = pan × 90."), trackPosition: { type: ["object", "null"] }, audioOutput: { type: "object" } }, ["id"]) },
  { name: "promote_overlay", title: "Promote an overlay clip to the main track", readOnly: false,
    description: "Move a video, image or HTML clip from an overlay track onto the main track. mode \"replace\" (default) keeps its time and replaces what the main track shows there: covered main clips are removed, partly covered ones are trimmed, and a clip spanning it is split (the right part continues at the right in point). mode \"insert\" puts it in at its start and ripples later main clips (and their linked layers) by its duration; if it starts inside a main clip, give position \"before\" or \"after\" that clip (the call fails without it). Blend mode and chroma key are dropped; the transform is kept unless keepTransform is false; its audio is kept. One undo step; returns the main track.",
    inputSchema: obj({ clipId: str("Overlay clip id."), mode: { type: "string", enum: ["replace", "insert"] }, position: { type: "string", enum: ["before", "after"] }, keepTransform: { type: "boolean", description: "Keep position / scale / rotation / opacity / crop (default true)." } }, ["clipId"]) },
  { name: "merge_layer_up", title: "Merge a layer into the layer above", readOnly: false,
    description: "Move every clip of trackId into the layer directly above it on screen in the same group (the one drawn over it; or targetTrackId, which must be in the same group) and remove the emptied layer, the same as the Merge up button on a layer. Clips keep their times. If a moved clip overlaps a clip on the target, the call fails and lists the conflicts unless resolve is given: \"shift\" moves the incoming clip later to the first gap that fits, \"trimExisting\" cuts the existing clip away under it, \"trimIncoming\" keeps only the parts of the incoming clip that fall in gaps, \"pushLater\" ripples the existing clips later. resolve is one value for all or { clipId: value } per clip. dryRun returns the conflicts without changing anything. One undo step; returns the target layer's clips.",
    inputSchema: obj({ trackId: str("Layer (track) id to merge up."), targetTrackId: str("Layer to merge into (default: the one directly above)."), resolve: { type: ["string", "object"], description: "shift | trimExisting | trimIncoming | pushLater, or { clipId: one of them }." }, dryRun: { type: "boolean", description: "Only list the conflicts." } }, ["trackId"]) },
  { name: "insert_clip_after", title: "Insert a clip after a main clip", readOnly: false,
    description: "Insert a video, image or html asset on the main track immediately after afterClipId (a main-track clip id from get_timeline). Later main clips move later by the new clip's length, and gaps after the insert keep their length. Layers and subtitles linked to those clips (link.parent, including captions sent with a shot) keep their offset from the clip they belong to; a layer with no link stays put. An audio asset, or a code package whose role is effect or transition, is rejected. One undo step; returns the new clip. In the editor the same action is \"Insert new clip after current clip\": current clip is the selected main-track clip (one selection), or the selected main clip under the playhead when several main clips are selected (otherwise the earliest selected), otherwise the main clip under the playhead, otherwise the nearest main clip that ends at or before the playhead.",
    inputSchema: obj({ assetId: str("Video, image or html asset id."), afterClipId: str("Main-track clip id to insert after.") }, ["assetId", "afterClipId"]) },
    { name: "paste_clips", title: "Paste copies of clips", readOnly: false,
    description: "Copy clipIds and paste them in one undo step, the same as the editor paste dialog. where \"after\" inserts after the current main clip (afterClipId, or the same current-clip rules as insert_clip_after) and ripples later clips on the receiving track. where \"end\" puts them at the end of that clip's chain (or 0 with no current clip) and ripples. where \"playhead\" places them at playheadSec (required) without rippling; the call fails if any receiving track already has a clip in that gap (it does not slide or ripple). trackId sends compatible clips to that track (a track id from get_timeline); \"new\" creates a new compatible layer (overlay for ordinary video, never a second main). Without trackId, clips keep their original tracks. One undo step; returns the new clips.",
    inputSchema: obj({ clipIds: { type: "array", items: { type: "string" }, description: "Clip ids to copy." }, where: { type: "string", enum: ["after", "end", "playhead"] }, afterClipId: str("Optional main-track clip to treat as current."), playheadSec: num("Required when where is playhead: timeline time in seconds."), trackId: str("Destination track id, or \"new\".") }, ["clipIds", "where"]) },
{ name: "add_clip", title: "Add a clip from an asset", readOnly: false,
    description: "Place a project media asset (id from get_timeline's \"assets\") at startSec, on trackId or the main track / a matching track. One undo step; returns the new clip.",
    inputSchema: obj({ assetId: str("Media asset id."), startSec: num("Start in seconds."), trackId: str("Track id (optional).") }, ["assetId", "startSec"]) },
  { name: "even_split_words", title: "Even-split caption word timings", readOnly: false,
    description: "P47: invent evenly spaced word timings for a text/caption clip from its text and length (whitespace words, or characters for CJK). One undo step; returns the clip with words[].",
    inputSchema: obj({ clipId: str("Text clip id.") }, ["clipId"]) },
  { name: "set_caption_words", title: "Set caption word timings", readOnly: false,
    description: "P47: set words [{ text, atSec }] on a text clip (seconds from the clip start; clamped in order). Pass mode \"word-highlight\" to keep one cue with karaoke highlighting, or \"word-pop\" to expand into one short clip per word (entrance pop|fade|slide-up). One undo step.",
    inputSchema: obj({ clipId: str("Text clip id."), words: { type: "array", items: obj({ text: str("Word token."), atSec: num("Seconds from clip start.") }, ["text", "atSec"]), description: "Word timings." }, mode: { type: "string", enum: ["word-highlight", "word-pop", "keep"] }, entrance: { type: "string", enum: ["pop", "fade", "slide-up"] } }, ["clipId", "words"]) },
  { name: "set_clip_mask", title: "Mask a clip's picture", readOnly: false,
    description: "P49: set a visibility mask on an image, video or HTML clip (not text, not an effect). The mask multiplies that clip's alpha. It does not limit an effect such as blur (use applyTo for effect scope) and it does not change a tracker's box mask (set_track_mask). shape is rect, ellipse, linear (a split; rotation 0 keeps the top half), band (a strip / mirror bar of width w) or path. Coordinates are fractions of the source picture from the top-left, not of the frame. rect/ellipse: x,y centre, w,h size, rotation degrees clockwise, rect radius 0-0.5 of the smaller side. path: nodes [{ id, x, y, in?: {x,y}, out?: {x,y} }] with at least 3 points (closed; handles are Bezier offsets). feather 0-0.5 and expand -0.5 to 0.5 are fractions of the shorter side. invert and enabled (false bypasses). track is the name or id of a tracker on this same clip; lost and out-of-range frames hold the last found position and never invent one. keys and nodeKeys animate numbers (t in seconds from the clip start); path keys are by node id, so adding or deleting a point does not renumber the others. A bad or unclosed path is rejected and nothing changes. One undo step; returns the clip.",
    inputSchema: obj({ clipId: str("Image, video or HTML clip id."), mask: { type: "object", description: "Mask object. See the description. Pass clear_clip_mask to remove it." } }, ["clipId", "mask"]) },
  { name: "clear_clip_mask", title: "Remove a clip's visibility mask", readOnly: false,
    description: "P49: remove the visibility mask from a clip (the tracker box mask, if any, stays). One undo step; returns the clip.",
    inputSchema: obj({ clipId: str("Clip id.") }, ["clipId"]) },
  { name: "set_clip_motion_path", title: "Set a clip's motion path", readOnly: false,
    description: "P89: move an overlay clip (video, image, HTML code, text or another picture clip — not on the main track, not a placeholder) along an After Effects style motion path. Coordinates are the clip transform's: x / y = offset of the clip centre from the frame centre as fractions of the frame width / height (0,0 = centred, -0.5 = left / top edge). nodes [{ id?, t?, x, y, in?: {x,y}, out?: {x,y}, ease? }] (at least 2 for movement; ids are kept so later edits can refer to a point): t = seconds from the clip start, on every point or none (none = spread along the clip by distance at constant speed); in / out are Bezier handle offsets (omit both for a corner / straight line); ease \"linear\" | \"in\" | \"out\" | \"inOut\" shapes the segment that starts at that point. constantSpeed true = one even speed over the whole path (inner times follow the distance). orient true or { offset: degrees } turns the clip along the path (rotation = direction + offset, replacing its rotation). While a path is set it alone gives x / y: the clip's x / y keyframes (and rotation keyframes when orient) are removed; scale and opacity keys stay. Following a tracker replaces the path. A bad path is rejected and nothing changes. P89b: instead of \"path\", give \"ref\" (a storyboard path id from list_motion_paths: the clip is linked to it, so Update and Sync keep them together; \"stretch\" (default true) fits the path to the clip, \"offset\" { x, y } moves it) or \"saved\" (a saved path id or name: copied onto the clip, fitted to its length). One undo step; returns the clip.",
    inputSchema: obj({ clipId: str("Overlay / text / code clip id."), path: { type: "object", description: "{ nodes: [{ id?, t?, x, y, in?, out?, ease? }], constantSpeed?, orient? }. See the description." }, ref: str("P89b: a storyboard path id (instead of path)."), saved: str("P89b: a saved path id or name (instead of path)."), stretch: { type: "boolean", description: "With ref: fit the path's times to the clip (default true)." }, offset: { type: "object", description: "With ref: { x, y } to move the whole path (frame fractions)." } }, ["clipId"]) },
  { name: "list_motion_paths", title: "List named motion paths", readOnly: true,
    description: "P89b: the named paths clips can use: the storyboard's paths (id, name, points, seconds, from = the reference it is made from, made = \"track\" | \"draw\" once made, \"planned\" (points, nothing to make it from), \"skipped\" (P90: the guide step was skipped, the points are final) or false, used by which layers) and the paths saved in the editor (id, name, points, seconds). Use the ids with set_clip_motion_path (ref / saved) and as a code clip path input (bind_clip_input source \"path:<id>\" or \"path:saved/<id>\").",
    inputSchema: obj({}) },
  { name: "save_motion_path", title: "Save a clip's motion path under a name", readOnly: false,
    description: "P89b: save a clip's motion path in the project's path library under a name (the same name replaces it), so it can be applied to other clips (set_clip_motion_path saved) or read by a code clip. Times start at 0. One undo step.",
    inputSchema: obj({ clipId: str("Clip with a motion path."), name: str("Name, e.g. \"Swoop in\".") }, ["clipId", "name"]) },
  { name: "clear_clip_motion_path", title: "Remove a clip's motion path", readOnly: false,
    description: "P89: remove a clip's motion path. The clip stays at its static transform position (it does not keep the path's motion as keyframes). One undo step; returns the clip.",
    inputSchema: obj({ clipId: str("Clip id.") }, ["clipId"]) },
  { name: "set_clip_version", title: "Set a clip's version pin", readOnly: false,
    description: "Pin one timeline clip to a version of its asset, or pass versionId null to follow the storyboard's current version (asset.selectedVersionId). Split halves and pasted copies of the same shot pick independently. One undo step; returns the clip.",
    inputSchema: obj({ clipId: str("Clip id."), versionId: { type: ["string", "null"], description: "Asset version id, or null to follow the storyboard." } }, ["clipId", "versionId"]) },
  { name: "delete_version", title: "Delete an asset version", readOnly: false,
    description: "Remove one version of an asset (a shot take). Cannot delete the last remaining version. Clips pinned to it or currently showing it switch to fallbackVersionId (default: the shot's current version if that remains, else the newest remaining). Reports the affected clips. Stored media is dropped only if nothing else references it. One undo step.",
    inputSchema: obj({ assetId: str("Asset id."), versionId: str("Version id to delete."), fallbackVersionId: str("Version remaining clips should switch to (optional).") }, ["assetId", "versionId"]) },
  { name: "word_align_prompt", title: "Prompt to align caption words with AI", readOnly: true,
    description: "P47: returns a copy-paste prompt that asks an external AI for word timings JSON for the caption clip (Dionysus does not call an AI). Optional audioClipId adds that clip's duration to the prompt. Paste the reply into set_caption_words.",
    inputSchema: obj({ clipId: str("Text clip id."), audioClipId: str("Optional narration/dialogue audio or video clip id.") }, ["clipId"]) },
  { name: "set_track_caption_style", title: "Set a track's Caption style", readOnly: false,
    description: "P60: set the Caption style of a text/subtitle track to none, word-highlight or word-pop. The style applies to every clip on that track (including clips added later and SRT imported or pasted onto it). Clips without words get an even split (spaces → words; CJK → characters). word-pop expands each cue into one short clip per word (entrance pop|fade|slide-up). highlight is optional { pending, current, spoken } each { color (#rrggbb), opacity 0–1, scale, weight 100–900 }; defaults match the previous look (pending opacity 0.4, current #20d5ec and scale +0.08, spoken = the clip colour). Preview and export use the same styles. Clips with a caption override are left alone. One undo step.",
    inputSchema: obj({ trackId: str("Text or subtitle track id."), mode: { type: "string", enum: ["none", "word-highlight", "word-pop"] }, highlight: { type: "object", description: "Optional pending/current/spoken styles: each { color, opacity, scale, weight }." }, entrance: { type: "string", enum: ["pop", "fade", "slide-up"] } }, ["trackId", "mode"]) },
  { name: "track_word_align_prompt", title: "Prompt to align every caption on a track with AI", readOnly: true,
    description: "P60: returns one copy-paste prompt that lists every cue on the text track (id, text, start/end). Dionysus does not call an AI. Paste the reply (one JSON object covering all cues) into set_track_caption_words.",
    inputSchema: obj({ trackId: str("Text or subtitle track id."), audioClipId: str("Optional narration/dialogue audio or video clip id.") }, ["trackId"]) },
  { name: "set_track_caption_words", title: "Set word timings for every cue on a track", readOnly: false,
    description: "P60: apply word timings to every caption on a text track in one undo step. Pass cues [{ id, words: [{ text, atSec }] }] matching every clip on the track, or json as the pasted AI reply (a { cues: [...] } object or a map of cue id → words). Times are seconds from each cue start and are clamped in order. Invalid JSON or a reply that skips a cue changes nothing.",
    inputSchema: obj({ trackId: str("Text or subtitle track id."), cues: { type: "array", items: obj({ id: str("Cue clip id."), words: { type: "array", items: obj({ text: str("Word token."), atSec: num("Seconds from cue start.") }, ["text", "atSec"]) } }, ["id", "words"]), description: "One entry per cue." }, json: str("Optional pasted JSON covering all cues (alternative to cues).") }, ["trackId"]) },
  { name: "attach_asset_version", title: "Attach a file as a new version", readOnly: false,
    description: "P62: add a version to a storyboard asset (assetId) or a shot's clip (shotId) from a file the page fetches itself, so the bytes never pass through the tool call. Give exactly one of url (https:, or http://localhost / http://127.0.0.1 for a local file server; it must send Access-Control-Allow-Origin for this site and, from a public page, Access-Control-Allow-Private-Network: true), path with baseUrl, text (inline HTML for an html clip, or a scene's JSON for a scene asset), scene (a dionysus.scene/1 object, scene assets only) or dataUrl. The type comes from the asset (html, audio, video, image or scene) and the file is checked like a manual upload: an HTML clip must pass the clip lint with the asset's bindings and params (a .zip package is accepted), audio and video must decode, a scene must pass the scene validator (P79). makeCurrent (default true) makes the new version the one in use; mode \"replace\" overwrites the current version in place instead (RULE 75). name is stored as the version's model label. Returns versionId, mediaAssetId, bytes, durationSec for audio/video, width/height and warnings. One undo step.",
    inputSchema: obj({ assetId: str("Storyboard asset id (or give shotId)."), shotId: str("Shot id: adds to the shot's clip (its clip asset for html/still and shared-clip shots)."), url: str("File URL the page fetches."), path: str("Path resolved against baseUrl."), baseUrl: str("Base URL for path."), text: str("Inline HTML for an html clip, or scene JSON text for a scene asset."), scene: { type: "object", description: "P79: a dionysus.scene/1 scene for a scene asset." }, dataUrl: str("A data: URL (small files)."), name: str("Version label (stored as its model)."), makeCurrent: { type: "boolean", description: "Make the new version the one in use (default true)." }, mode: { type: "string", enum: ["new", "replace"], description: "new (default) adds a version; replace overwrites the current one." } }) },
  { name: "attach_asset_versions", title: "Attach many files as new versions", readOnly: false,
    description: "P62: attach_asset_version for many files in one call and ONE undo step (at most 200). Give items [{ assetId | shotId, url | path | text | scene | dataUrl, name?, makeCurrent?, mode? }] with an optional shared baseUrl, or a pattern such as \"audio/vo-{assetId}.mp3\" (every storyboard asset, only those of type when given, e.g. type \"audio\") or \"clips/{shotId}.mp4\" (every shot), optionally limited to ids. Files are fetched four at a time. Returns { added, failed, results } with one entry per item in order (ok, versionId, durationSec, … or error); a failed item does not stop the others.",
    inputSchema: obj({ items: { type: "array", items: { type: "object" }, description: "One entry per file: { assetId | shotId, url | path | text | scene | dataUrl, name?, makeCurrent?, mode? }." }, baseUrl: str("Base URL for item paths and the pattern."), pattern: str("Path pattern with {assetId} or {shotId} (instead of items)."), type: { type: "string", enum: [...STORY_ASSET_TYPES], description: "With an {assetId} pattern: only assets of this type." }, ids: { type: "array", items: { type: "string" }, description: "With a pattern: only these asset or shot ids." }, makeCurrent: { type: "boolean", description: "Default for every item (true)." }, mode: { type: "string", enum: ["new", "replace"], description: "Default for every item (new)." }, name: str("Default version label.") }) },
  { name: "import_storyboard", title: "Import storyboard JSON", readOnly: false,
    description: "P62: load storyboard JSON (\"dionysus.storyboard/1\") into the project without the Import screen, checked by the importer like a pasted file. Give json (the storyboard as an object or text) or url (fetched by the page; same URL rules as attach_asset_version). With no storyboard it creates one. When one exists, pass replace: true: the board becomes the imported JSON, matched by id, so assets and shots that keep their ids keep their uploaded versions and trims (ids missing from the JSON leave the board; their files stay in the media library); keepUploads: false starts over instead. A storyboard part (\"part\", or no \"meta\") is merged into the current board by id without replace. P79: a scene asset may carry its dionysus.scene/1 scene inline (\"scene\"); each one that differs from the asset's current version is stored as a new version in the same step (returned as scenesStored / scenesUnchanged). Invalid JSON changes nothing and returns the error list. One undo step. Then call send_to_timeline (mode \"relayout\" to re-time clips already placed).",
    inputSchema: obj({ json: { type: ["object", "string"], description: "The storyboard JSON (object or text)." }, url: str("URL of the storyboard JSON."), replace: { type: "boolean", description: "Replace the current storyboard (required when one exists)." }, keepUploads: { type: "boolean", description: "With replace: keep uploads for matching ids (default true); false starts over." } }) },
  // P72: tools contributed by clip type cores (`agent.tools`; none from the built-ins).
  ...clipTypeAgentTools().map((t) => ({ ...t, inputSchema: t.inputSchema as Schema })),
];

export const TIMELINE_TOOL_NAMES = new Set(TIMELINE_TOOLS.map((t) => t.name));

export function timelineToolsMarkdown(): string {
  return TIMELINE_TOOLS.map((t) => {
    const props = Object.keys((t.inputSchema.properties as Schema | undefined) ?? {});
    return `- \`${t.name}\`${props.length ? `(${props.join(", ")})` : ""}${t.readOnly ? " · read-only" : ""}: ${t.description}`;
  }).join("\n");
}

const sec = (t: number) => Math.round((t / TICKS_PER_SECOND) * 1000) / 1000;
const rootOf = (p: Project) => p.compositions[p.rootCompositionId];

/** One clip as agent JSON (seconds). */
export function clipJson(p: Project, pl: Placement, track?: Track): Record<string, unknown> {
  const tr = track ?? rootOf(p).tracks.find((t) => t.placements.some((x) => x.id === pl.id));
  const asset = p.assets[pl.source.assetId];
  return {
    id: pl.id, track: tr?.id, type: pl.clipType, start: sec(pl.startTicks), duration: sec(pl.durationTicks), end: sec(pl.startTicks + pl.durationTicks), in: sec(pl.sourceInTicks),
    ...(asset ? { asset: asset.id, name: asset.name } : {}),
    ...(pl.volume !== undefined ? { volume: pl.volume } : {}),
    ...(pl.speed && pl.speed !== 1 ? { speed: pl.speed } : {}),
    ...(pl.transform ? { transform: { ...transformOf(pl) } } : {}),
    ...(pl.effect ? { effect: pl.effect } : {}),
    ...(pl.text ? { text: pl.text.text } : {}),
    ...(pl.position ? { position: pl.position } : {}),
    ...(pl.positionKeys?.length ? { positionKeys: pl.positionKeys.map((k) => ({ ...k, t: sec(k.t) })) } : {}),
    ...(pl.fadeInTicks || pl.fadeOutTicks ? { fades: { inSec: sec(pl.fadeInTicks ?? 0), outSec: sec(pl.fadeOutTicks ?? 0) } } : {}),
    ...(pl.link ? { linkedTo: pl.link.parent } : {}),
    ...(pl.storyShot ? { storyShot: pl.storyShot } : {}),
    ...(pl.source.versionId ? { version: pl.source.versionId } : {}),
    ...(pl.versionId ? { pinnedVersion: pl.versionId } : {}),
    ...(pl.placeholder ? { placeholder: true, label: pl.placeholder.label } : {}),
    ...(pl.blank ? { blank: pl.blank.color } : {}),
    // P73 (§6): a clip type this build does not register (kept as is, drawn as a slate, exports black and silent).
    ...(!isKnownClipType(pl.clipType) ? { unknown: true } : {}),
    // P88: a plugin clip whose plugin isn't loaded keeps its stored values (a loaded one's core adds plugin and the resolved params).
    ...(pl.plugin && !isKnownClipType(pl.clipType) ? { plugin: { version: pl.plugin.v, loaded: false }, params: { ...(pl.plugin.data?.params ?? {}) } } : {}),
    ...(pl.motionTracks?.length ? { tracks: pl.motionTracks.map((t) => ({ id: t.id, name: t.name, sourceInSec: sec(t.inS), sourceOutSec: sec(t.outS), frames: t.samples.length, lost: t.samples.filter((x) => x.lost).length, ...(t.mask ? { mask: t.mask } : {}) })) } : {}),
    ...(pl.mask ? { mask: maskToJson(pl.mask) } : {}),
    ...(pl.motionPath ? { motionPath: motionPathToJson(pl.motionPath, TICKS_PER_SECOND) } : {}),
    // P89b: the storyboard path the clip's path comes from.
    ...(pl.pathRef ? { pathRef: { ...pl.pathRef } } : {}),
    ...(pl.htmlInputs ? { inputs: pl.htmlInputs } : {}),
    ...(pl.storyLayer ? { storyLayer: pl.storyLayer } : {}),
    ...(pl.storyCue ? { storyCue: pl.storyCue } : {}),
    // P72: fields the clip's type adds (`agent.describe`; none from the built-ins).
    ...clipTypeDescribe(pl, p),
  };
}

export function timelineJson(p: Project): Record<string, unknown> {
  const c = rootOf(p), main = mainTrack(c);
  return {
    settings: { width: p.settings.width, height: p.settings.height, fps: p.settings.fps, audioOutput: audioOutputOf(p) },
    duration: sec(compositionDuration(c)),
    tracks: c.tracks.map((t) => ({ id: t.id, kind: t.kind, name: t.name, ...(t.group ? { group: t.group } : {}), ...(t === main ? { main: true } : {}), ...(t.muted ? { muted: true } : {}), ...(t.hidden ? { hidden: true } : {}), ...(t.position ? { position: t.position } : {}), ...(t.captionStyle ? { captionStyle: t.captionStyle } : {}), clips: t.placements.map((pl) => clipJson(p, pl, t)) })),
    assets: Object.values(p.assets).filter((a) => a.kind !== "text" && a.kind !== "effect").map((a) => ({ id: a.id, kind: a.kind, name: a.name, ...(codeRoleOf(a) !== "clip" ? { role: codeRoleOf(a) } : {}) })),
    ...(c.subtitles?.length ? { subtitles: c.subtitles.length } : {}),
  };
}

const r2 = (x: number) => Math.round(x * 100) / 100;
/** Average glyph advance as a share of the font size (a sans-serif estimate: the model has no font metrics). */
export const TEXT_ADVANCE = 0.55;
/**
 * P13: estimated box of a text clip in frame fractions (0..1 = inside): lines × size × line height high, the longest
 * line × size × TEXT_ADVANCE wide (size is a share of the frame height), times the clip scale, centred on x/y.
 */
export function textBounds(pl: Placement, aspect: number) {
  const tf = transformOf(pl), d = textOf(pl.text);
  const lines = d.text.split("\n");
  const h = lines.length * d.size * (d.lineHeight ?? 1.25) * tf.scale;
  const w = (Math.max(1, ...lines.map((l) => [...l].length)) * d.size * TEXT_ADVANCE * tf.scale) / aspect;
  const cx = 0.5 + tf.x, cy = 0.5 + tf.y;
  return { left: cx - w / 2, right: cx + w / 2, top: cy - h / 2, bottom: cy + h / 2 };
}

export type LintKind = "needs-prompt" | "removed-from-timeline" | "short-clip" | "gap" | "black-frame" | "unlinked-layer" | "audio-clipping" | "audio-silence" | "text-off-frame" | "missing-asset" | "placeholder" | "needs-tracking";
export interface LintIssue { kind: LintKind; severity: "error" | "warning" | "info"; message: string; atSec?: number; clip?: string; shot?: string }

/**
 * The model-only review checks. `hasBlob` (optional) says whether a media blob is stored; without it, missing media
 * means an asset/version that no longer exists. Black frames, clipping and silence need decoded media (UI side).
 */
export function reviewLint(p: Project, o: { minClipSec?: number; hasBlob?: (key: string) => boolean } = {}): LintIssue[] {
  const out: LintIssue[] = [];
  const c = rootOf(p), main = mainTrack(c), min = (o.minClipSec ?? 0.5) * TICKS_PER_SECOND;
  for (const it of needsPromptItems(p.storyboard)) out.push({ kind: "needs-prompt", severity: "warning", message: it.label, ...(it.shot ? { shot: it.shot } : {}) });
  const sb = p.storyboard;
  for (const id of sb?.order ?? []) if (sb?.shots[id]?.removedFromTimeline) out.push({ kind: "removed-from-timeline", severity: "info", shot: id, message: `Shot "${sb.shots[id].title}" was removed from the timeline (kept on the board).` });
  // P43: a code clip references a tracker by name that nobody has set yet (like a placeholder: a warning, not a block).
  for (const m of missingTrackers(p)) out.push({ kind: "needs-tracking", severity: "warning", clip: m.clipId, message: `Clip ${m.clipId} input "${m.input}" follows tracker "${m.name}" on clip ${m.targetId}, which isn't set yet (found:false until then). Select ${m.targetId}, tap Track, draw the box and name the tracker "${m.name}" (or track_clip { clipId: "${m.targetId}", name: "${m.name}", … }).` });
  for (const t of c.tracks) for (const pl of t.placements) {
    const at = sec(pl.startTicks);
    if (pl.durationTicks < min) out.push({ kind: "short-clip", severity: "warning", clip: pl.id, atSec: at, message: `Clip ${pl.id} is only ${sec(pl.durationTicks)}s long.` });
    if (t !== main && t.kind !== "audio" && t.kind !== "effect" && main && main.placements.length && !pl.link) out.push({ kind: "unlinked-layer", severity: "info", clip: pl.id, atSec: at, message: `Layer ${pl.id} on ${t.name} isn't linked to a main clip; it won't follow edits.` });
    if (pl.placeholder) {
      out.push({ kind: "placeholder", severity: "warning", clip: pl.id, atSec: at, ...(pl.storyShot ? { shot: pl.storyShot } : {}), message: `${pl.placeholder.label} is a placeholder (${sec(pl.durationTicks)}s): its clip isn't generated yet, so it exports as a black frame. Add the shot's clip, then send_to_timeline (Update) or replace_clip_asset on ${pl.id}.` });
      continue;
    }
    if (pl.clipType !== "text" && pl.clipType !== "effect") {
      const v = versionOf(p, pl.source);
      if (!v) out.push({ kind: "missing-asset", severity: "error", clip: pl.id, atSec: at, message: `Clip ${pl.id} points to media that no longer exists.` });
      else if (o.hasBlob && !o.hasBlob(v.media.blobKey)) out.push({ kind: "missing-asset", severity: "error", clip: pl.id, atSec: at, message: `The media of clip ${pl.id} (${p.assets[pl.source.assetId]?.name ?? "?"}) is missing from this browser.` });
    }
    if (pl.clipType === "text") {
      const b = textBounds(pl, p.settings.width / p.settings.height);
      const out1 = [b.left < -0.001 && "left", b.right > 1.001 && "right", b.top < -0.001 && "top", b.bottom > 1.001 && "bottom"].filter(Boolean);
      if (out1.length)
        out.push({ kind: "text-off-frame", severity: "warning", clip: pl.id, atSec: at, message: `Text ${pl.id} runs past the ${out1.join(" and ")} edge of the frame (estimated box ${r2(b.left)}–${r2(b.right)} × ${r2(b.top)}–${r2(b.bottom)} of the frame).` });
    }
  }
  if (main) {
    const ps = [...main.placements].sort((a, b) => a.startTicks - b.startTicks);
    let end = 0;
    for (const pl of ps) {
      if (pl.startTicks - end > 1) out.push({ kind: "gap", severity: "warning", atSec: sec(end), message: `Gap on the main track from ${sec(end)}s to ${sec(pl.startTicks)}s (black frame).` });
      end = Math.max(end, pl.startTicks + pl.durationTicks);
    }
  }
  return out;
}
