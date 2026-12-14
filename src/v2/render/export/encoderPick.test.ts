// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { avcConfigs, encoderFallbackWarning, forgetEncoder, isSoftwareConfig, pickAvc, trialKey, VideoEncodeError, type EncoderCheck } from "./encode";

/** A fake check: `supported` and `works` answer per config, and every config looked at is logged. */
function fakeCheck(supported: (c: VideoEncoderConfig) => boolean, works: (c: VideoEncoderConfig) => boolean) {
  const tried: string[] = [];
  const check: EncoderCheck = {
    supported: async (c) => supported(c),
    works: async (c) => { tried.push(`${c.codec}/${c.hardwareAcceleration ?? "default"}`); return works(c); },
  };
  return { check, tried };
}

describe("H.264 encoder configs", () => {
  it("tries each profile on the default encoder, then on the software one", () => {
    const cfgs = avcConfigs(1280, 720, 30);
    expect(cfgs.map((c) => `${c.codec}/${c.hardwareAcceleration ?? "default"}`)).toEqual([
      "avc1.640028/default", "avc1.640028/prefer-software",
      "avc1.4d0028/default", "avc1.4d0028/prefer-software",
      "avc1.42002a/default", "avc1.42002a/prefer-software",
      "avc1.42001f/default", "avc1.42001f/prefer-software",
    ]);
    expect(cfgs[0]).toMatchObject({ width: 1280, height: 720, framerate: 30, bitrate: Math.round(1280 * 720 * 30 * 0.15), avc: { format: "avc" } });
    expect(cfgs.filter(isSoftwareConfig)).toHaveLength(4);
  });
  it("leaves the default encoder out when asked for software only", () => {
    expect(avcConfigs(3840, 2160, 25, true).every(isSoftwareConfig)).toBe(true);
    expect(avcConfigs(3840, 2160, 25, true).map((c) => c.codec)).toEqual(["avc1.640033", "avc1.4d0033", "avc1.420033"]);
  });
  it("keys trial encodes by codec, size and encoder", () => {
    const [hw, sw] = avcConfigs(1920, 1080, 30);
    expect(trialKey(hw)).toBe("avc1.640028 1920x1080 no-preference");
    expect(trialKey(sw)).toBe("avc1.640028 1920x1080 prefer-software");
  });
});

describe("pickAvc", () => {
  it("uses the software encoder when the GPU's claims support but fails a real encode (Chrome's 'Unexpected frame format')", async () => {
    const { check, tried } = fakeCheck(() => true, (c) => isSoftwareConfig(c));
    const cfg = await pickAvc(1280, 720, 30, { check });
    expect(cfg).toMatchObject({ codec: "avc1.640028", hardwareAcceleration: "prefer-software" });
    expect(tried).toEqual(["avc1.640028/default", "avc1.640028/prefer-software"]);
  });
  it("keeps the default encoder when it works", async () => {
    const { check, tried } = fakeCheck(() => true, () => true);
    expect((await pickAvc(1280, 720, 30, { check }))?.hardwareAcceleration).toBeUndefined();
    expect(tried).toHaveLength(1);
  });
  it("does not trial configs the browser says it can't do", async () => {
    const { check, tried } = fakeCheck((c) => c.codec === "avc1.42001f", () => true);
    expect((await pickAvc(1280, 720, 30, { check }))?.codec).toBe("avc1.42001f");
    expect(tried).toEqual(["avc1.42001f/default"]);
  });
  it("returns undefined (→ WebM) when no H.264 encoder works", async () => {
    const { check, tried } = fakeCheck(() => true, () => false);
    expect(await pickAvc(1280, 720, 30, { check })).toBeUndefined();
    expect(tried).toHaveLength(8);
  });
  it("skips the default encoder after it broke during an export", async () => {
    const { check, tried } = fakeCheck(() => true, () => true);
    expect(isSoftwareConfig((await pickAvc(1280, 720, 30, { softwareOnly: true, check }))!)).toBe(true);
    expect(tried).toEqual(["avc1.640028/prefer-software"]);
  });
});

/** A stand-in for WebCodecs' VideoEncoder whose encode either outputs a chunk, reports an error, or hangs on flush. */
function fakeEncoder(mode: "ok" | "error" | "throw" | "hang", hwOnly = true) {
  const g = globalThis as Record<string, unknown>;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null); // jsdom has no 2D canvas; the trial draws nothing
  g.VideoFrame = class { close() { /* nothing to free */ } };
  g.VideoEncoder = class {
    state = "unconfigured";
    cfg?: VideoEncoderConfig;
    constructor(private init: VideoEncoderInit) {}
    static isConfigSupported = async () => ({ supported: true });
    configure(c: VideoEncoderConfig) { this.cfg = c; this.state = "configured"; }
    private broken() { return !hwOnly || !isSoftwareConfig(this.cfg!); }
    encode() {
      if (!this.broken() || mode === "ok") { this.init.output({} as EncodedVideoChunk, {}); return; }
      if (mode === "throw") throw new DOMException("closed", "InvalidStateError");
      if (mode === "error") { this.state = "closed"; queueMicrotask(() => this.init.error(new DOMException("Encoding error. (Unexpected frame format.)", "EncodingError"))); }
    }
    flush() {
      if (this.broken() && mode === "hang") return new Promise<void>(() => undefined);
      return this.broken() && mode === "error" ? Promise.reject(new DOMException("Flushing error.", "EncodingError")) : Promise.resolve();
    }
    close() { this.state = "closed"; }
  };
}

describe("pickAvc's trial encode", () => {
  afterEach(() => { const g = globalThis as Record<string, unknown>; delete g.VideoEncoder; delete g.VideoFrame; vi.useRealTimers(); vi.restoreAllMocks(); });
  // Each test uses its own frame size: trial results are cached per codec, size and encoder.
  it("falls back to software when the GPU encoder reports an error", async () => {
    fakeEncoder("error");
    expect(await pickAvc(640, 360, 30)).toMatchObject({ codec: "avc1.640028", hardwareAcceleration: "prefer-software" });
  });
  it("falls back to software when the GPU encoder throws on encode", async () => {
    fakeEncoder("throw");
    expect(isSoftwareConfig((await pickAvc(640, 352, 30))!)).toBe(true);
  });
  it("gives up on an encoder that never finishes its trial", async () => {
    vi.useFakeTimers();
    fakeEncoder("hang");
    const p = pickAvc(640, 344, 30);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(isSoftwareConfig((await p)!)).toBe(true);
  });
  it("keeps the GPU encoder when its trial encodes", async () => {
    fakeEncoder("ok");
    expect((await pickAvc(640, 336, 30))?.hardwareAcceleration).toBeUndefined();
  });
  it("passes over an encoder that failed during an export, though its trial worked", async () => {
    fakeEncoder("ok");
    const first = (await pickAvc(640, 320, 30))!;
    expect(first.hardwareAcceleration).toBeUndefined();
    forgetEncoder(first);
    expect(await pickAvc(640, 320, 30)).toMatchObject({ codec: first.codec, hardwareAcceleration: "prefer-software" });
  });
  it("finds nothing when every encoder fails", async () => {
    fakeEncoder("error", false);
    expect(await pickAvc(640, 328, 30)).toBeUndefined();
  });
});

describe("encoder failure during an export", () => {
  it("says which encoder failed and what the export did instead", () => {
    const [hw, sw] = avcConfigs(1280, 720, 30);
    const fromGpu = new VideoEncodeError(new DOMException("Encoding error. (Unexpected frame format.)", "EncodingError"), hw);
    expect(fromGpu.message).toBe("The H.264 encoder failed: Encoding error. (Unexpected frame format.)");
    expect(encoderFallbackWarning(fromGpu, sw)).toBe("The graphics card's H.264 encoder failed during the export (Encoding error. (Unexpected frame format.)), so the video was rendered again with the software H.264 encoder.");
    expect(encoderFallbackWarning(new VideoEncodeError("Flushing error.", sw), undefined)).toBe("The software H.264 encoder failed during the export (Flushing error), so the video was rendered again as WebM in real time.");
  });
});
