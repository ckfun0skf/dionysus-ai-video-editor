/**
 * Scene Phase 9 (#364): the acting clip library — built-in clips on the normalized humanoid (T-pose, facing +z, y up),
 * added to the Phase 2 set (idle, walk, run, wave, nod, point, talk, sit). Pure data: Euler keys in degrees (XYZ order)
 * per bone, hips offset keys in metres (for a 1.7 m body).
 *
 *   walks with mood      walkHappy, walkTired, walkSneaky, walkHurried, walkProud (each with its own stride)
 *   turning in place     turnStep (small steps the evaluator layers under a turnTo)
 *   idles                idleHappy, idleTired, idleSad, idleNervous, idleAngry, idleProud
 *   conversation         listen, talkExcited, talkAngry, think, crossArms, handsOnHips (upper body)
 *   reactions            surprise, laugh, shrug, shake (upper body, once)
 *   objects              pickUp (bend down and reach, full body), handOver (hold the right hand out, upper body)
 *   sitting              sitRelaxed (leaning back), sitForward (elbows on the knees)
 *
 * Conventions (degrees): an arm's x swings it back (+) or forward (−); its z lowers it from the T-pose (left −, right +);
 * the right side mirrors the left as (x, −y, −z). A lower arm bends forward with y (left −, right +). A leg's x swings
 * it forward (−); a lower leg bends the knee with +x; spine, chest, neck and head lean forward with +x, turn left with
 * +y and tilt with z.
 */
import type { BuiltinClip, HumanBone } from "./sceneCharacter";

type Key = [number, number, number, number];
type Keys = Key[];
const A = 79; // arms down from the T-pose
const k = (...rows: Key[]): Keys => rows;
/** A constant pose over a clip of `len` seconds. */
const hold = (len: number, x: number, y: number, z: number): Keys => [[0, x, y, z], [len, x, y, z]];
/** The right side's keys from the left's (mirror across the body's middle). */
const mirror = (keys: Keys): Keys => keys.map(([t, x, y, z]): Key => [t, x, -y, -z]);
/** Keys of a pose that eases in at `a`, holds and eases out at `b` (rest → pose → rest over `len`). */
const inOut = (len: number, a: number, b: number, rest: [number, number, number], pose: [number, number, number]): Keys =>
  [[0, ...rest], [a, ...pose], [b, ...pose], [len, ...rest]];
const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * A variant of a clip: its length scaled (keys' times stretch with it), each bone's swing (`amp`, per bone or "*") scaled
 * about its mean, offsets added (`add`), bones replaced (`set`), and the hips offset scaled and shifted.
 */
function derive(base: BuiltinClip, o: { length?: number; stride?: number; amp?: Partial<Record<HumanBone | "*", number>>; add?: Partial<Record<HumanBone, [number, number, number]>>; set?: Partial<Record<HumanBone, Keys>>; hipsAmp?: number; hipsAdd?: [number, number, number]; description: string }): BuiltinClip {
  const len = o.length ?? base.length, ts = len / base.length;
  const bones: BuiltinClip["bones"] = {};
  const names = new Set<HumanBone>([...(Object.keys(base.bones) as HumanBone[]), ...(Object.keys(o.add ?? {}) as HumanBone[])]);
  for (const b of names) {
    const keys: Keys = base.bones[b] ?? [[0, 0, 0, 0], [base.length, 0, 0, 0]];
    const amp = o.amp?.[b] ?? o.amp?.["*"] ?? 1, add = o.add?.[b] ?? [0, 0, 0];
    const mean = [1, 2, 3].map((i) => keys.reduce((s, x) => s + x[i], 0) / keys.length);
    bones[b] = keys.map(([t, x, y, z]): Key => [r2(t * ts), r2(mean[0] + (x - mean[0]) * amp + add[0]), r2(mean[1] + (y - mean[1]) * amp + add[1]), r2(mean[2] + (z - mean[2]) * amp + add[2])]);
  }
  for (const [b, keys] of Object.entries(o.set ?? {}) as [HumanBone, Keys][]) bones[b] = keys;
  const ha = o.hipsAmp ?? 1, hd = o.hipsAdd ?? [0, 0, 0];
  const hips = base.hips?.map(([t, x, y, z]): Key => [r2(t * ts), +(x * ha + hd[0]).toFixed(4), +(y * ha + hd[1]).toFixed(4), +(z * ha + hd[2]).toFixed(4)]);
  return { length: len, loop: base.loop, mask: base.mask, ...(o.stride ?? base.stride ? { stride: o.stride ?? base.stride } : {}), bones, ...(hips ? { hips } : {}), description: o.description };
}

// ------------------------------------------------------------------------------------------------ arm poses (left)

const CROSS_UP: [number, number, number] = [-28, -42, -78], CROSS_LO: [number, number, number] = [0, -112, 4];
const HIPS_UP: [number, number, number] = [12, 0, -44], HIPS_LO: [number, number, number] = [0, -12, -96];
const CLASP_UP: [number, number, number] = [-18, -22, -82], CLASP_LO: [number, number, number] = [0, -68, -4];
const breathe = (len: number, bone: number) => k([0, 0, 0, 0], [len / 2, bone, 0, 0], [len, 0, 0, 0]);

/** The acting clips, built from the base set (walk, idle, sit). */
export function actingClips(base: Record<string, BuiltinClip>): Record<string, BuiltinClip> {
  const walk = base.walk, idle = base.idle, sit = base.sit;
  const clips: Record<string, BuiltinClip> = {
    // ------------------------------------------------------------------ walks with mood
    walkHappy: derive(walk, {
      length: 0.9, stride: 1.35, amp: { leftUpperArm: 1.45, rightUpperArm: 1.45, chest: 1.3, hips: 1.2 }, hipsAmp: 1.6,
      add: { chest: [-4, 0, 0], head: [-4, 0, 0], neck: [-2, 0, 0] }, description: "A bouncy, light walk (1.35 m per cycle).",
    }),
    walkTired: derive(walk, {
      length: 1.3, stride: 1.0, amp: { leftUpperArm: 0.4, rightUpperArm: 0.4, leftUpperLeg: 0.78, rightUpperLeg: 0.78, leftLowerArm: 0.5, rightLowerArm: 0.5 }, hipsAmp: 0.7, hipsAdd: [0, -0.02, 0],
      add: { spine: [9, 0, 0], chest: [4, 0, 0], neck: [6, 0, 0], head: [9, 0, 0], leftUpperArm: [-4, 0, -3], rightUpperArm: [-4, 0, 3] }, description: "A slow, slumped, dragging walk (1.0 m per cycle).",
    }),
    walkSneaky: derive(walk, {
      length: 1.4, stride: 0.9, amp: { leftUpperArm: 0.3, rightUpperArm: 0.3, hips: 0.6 }, hipsAmp: 0.6, hipsAdd: [0, -0.09, 0],
      add: { spine: [16, 0, 0], chest: [6, 0, 0], head: [-10, 0, 0], leftUpperLeg: [-14, 0, 0], rightUpperLeg: [-14, 0, 0], leftLowerLeg: [24, 0, 0], rightLowerLeg: [24, 0, 0], leftFoot: [-8, 0, 0], rightFoot: [-8, 0, 0],
        leftUpperArm: [-22, 0, 6], rightUpperArm: [-22, 0, -6], leftLowerArm: [0, -45, 0], rightLowerArm: [0, 45, 0] },
      description: "A crouched tiptoe walk, arms in front (0.9 m per cycle).",
    }),
    walkHurried: derive(walk, {
      length: 0.75, stride: 1.5, amp: { leftUpperArm: 1.35, rightUpperArm: 1.35, leftUpperLeg: 1.1, rightUpperLeg: 1.1 }, hipsAmp: 1.2,
      add: { spine: [9, 0, 0], head: [-4, 0, 0], leftLowerArm: [0, -38, 0], rightLowerArm: [0, 38, 0] }, description: "A quick, leaning, hurried walk (1.5 m per cycle).",
    }),
    walkProud: derive(walk, {
      length: 1.05, stride: 1.35, amp: { leftUpperArm: 1.2, rightUpperArm: 1.2, chest: 0.6 },
      add: { spine: [-2, 0, 0], chest: [-6, 0, 0], neck: [-2, 0, 0], head: [-5, 0, 0] }, description: "An upright, chest-out, confident walk (1.35 m per cycle).",
    }),
    // ------------------------------------------------------------------ turning in place
    turnStep: {
      length: 0.8, loop: "repeat", mask: "full", description: "Small steps in place, layered under a turn (turnTo) so the feet move with the body.",
      bones: {
        leftUpperLeg: k([0, 0, 0, 2], [0.2, -16, 0, 4], [0.4, 0, 0, 2], [0.8, 0, 0, 2]),
        leftLowerLeg: k([0, 0, 0, 0], [0.2, 28, 0, 0], [0.4, 0, 0, 0], [0.8, 0, 0, 0]),
        leftFoot: k([0, 0, 0, 0], [0.2, 10, 0, 0], [0.4, 0, 0, 0], [0.8, 0, 0, 0]),
        rightUpperLeg: k([0, 0, 0, -2], [0.4, 0, 0, -2], [0.6, -16, 0, -4], [0.8, 0, 0, -2]),
        rightLowerLeg: k([0, 0, 0, 0], [0.4, 0, 0, 0], [0.6, 28, 0, 0], [0.8, 0, 0, 0]),
        rightFoot: k([0, 0, 0, 0], [0.4, 0, 0, 0], [0.6, 10, 0, 0], [0.8, 0, 0, 0]),
        hips: k([0, 0, 0, -3], [0.2, 0, 0, 3], [0.4, 0, 0, 0], [0.6, 0, 0, -3], [0.8, 0, 0, 0]),
        spine: k([0, 2, 0, 2], [0.2, 2, 0, -2], [0.6, 2, 0, 2], [0.8, 2, 0, 0]),
        leftUpperArm: hold(0.8, 4, 0, -A), rightUpperArm: hold(0.8, 4, 0, A),
        leftLowerArm: hold(0.8, 0, -12, 0), rightLowerArm: hold(0.8, 0, 12, 0),
      },
      hips: k([0, 0, -0.01, 0], [0.2, 0, 0.012, 0], [0.4, 0, -0.01, 0], [0.6, 0, 0.012, 0], [0.8, 0, -0.01, 0]),
    },
    // ------------------------------------------------------------------ idles
    idleHappy: derive(idle, {
      length: 2, amp: { "*": 1.6 }, hipsAmp: 1.6, add: { chest: [-3, 0, 0], head: [-3, 0, 0] },
      set: { chest: k([0, -3, 0, 3], [0.5, -4, 0, 0], [1, -3, 0, -3], [1.5, -4, 0, 0], [2, -3, 0, 3]), head: k([0, -3, 0, -4], [1, -3, 2, 4], [2, -3, 0, -4]) },
      description: "Standing light on the feet, swaying (happy).",
    }),
    idleTired: derive(idle, {
      length: 5, amp: { "*": 1.4 }, hipsAmp: 1.5, hipsAdd: [0, -0.015, 0],
      add: { spine: [9, 0, 0], chest: [5, 0, 0], neck: [6, 0, 0], head: [11, 0, 0], leftUpperArm: [-6, 0, -4], rightUpperArm: [-6, 0, 4], leftLowerArm: [0, 4, 0], rightLowerArm: [0, -4, 0] },
      description: "Slumped, heavy breathing, head low (tired).",
    }),
    idleSad: derive(idle, {
      length: 5, amp: { "*": 0.8 }, add: { spine: [7, 0, 0], chest: [4, 0, 0], neck: [8, 0, 0], head: [17, 0, 0], leftUpperArm: [-4, 0, -6], rightUpperArm: [-4, 0, 6] },
      description: "Head down, shoulders forward (sad).",
    }),
    idleNervous: {
      length: 3, loop: "repeat", mask: "full", description: "Fidgeting: shifting weight, hands wringing in front, glancing aside (nervous).",
      bones: {
        hips: k([0, 0, 0, -3], [0.75, 0, 0, 3], [1.5, 0, 0, -3], [2.25, 0, 0, 3], [3, 0, 0, -3]),
        spine: k([0, 4, 0, 3], [0.75, 4, 0, -3], [1.5, 4, 0, 3], [2.25, 4, 0, -3], [3, 4, 0, 3]),
        neck: k([0, 3, 0, 0], [3, 3, 0, 0]),
        head: k([0, 2, 0, 0], [0.5, 2, 14, 2], [1.1, 2, 14, 2], [1.4, 4, 0, 0], [2, 3, -10, -2], [2.5, 3, -10, -2], [3, 2, 0, 0]),
        leftUpperArm: k([0, ...CLASP_UP], [1.5, CLASP_UP[0] - 4, CLASP_UP[1], CLASP_UP[2]], [3, ...CLASP_UP]),
        rightUpperArm: mirror(k([0, ...CLASP_UP], [1.5, CLASP_UP[0] - 4, CLASP_UP[1], CLASP_UP[2]], [3, ...CLASP_UP])),
        leftLowerArm: k([0, ...CLASP_LO], [0.4, CLASP_LO[0], CLASP_LO[1] - 8, CLASP_LO[2]], [0.8, ...CLASP_LO], [1.2, CLASP_LO[0], CLASP_LO[1] - 8, CLASP_LO[2]], [3, ...CLASP_LO]),
        rightLowerArm: mirror(k([0, ...CLASP_LO], [0.6, CLASP_LO[0], CLASP_LO[1] - 8, CLASP_LO[2]], [1, ...CLASP_LO], [3, ...CLASP_LO])),
        leftHand: k([0, 0, 0, 0], [0.4, 20, 0, 0], [0.8, 0, 0, 0], [3, 0, 0, 0]),
        leftUpperLeg: k([0, 0, 0, 3], [0.75, 0, 0, 0], [1.5, 0, 0, 3], [3, 0, 0, 3]),
        rightUpperLeg: k([0, 0, 0, -3], [2.25, 0, 0, 0], [3, 0, 0, -3]),
      },
      hips: k([0, 0.012, -0.005, 0], [0.75, -0.012, -0.012, 0], [1.5, 0.012, -0.005, 0], [2.25, -0.012, -0.012, 0], [3, 0.012, -0.005, 0]),
    },
    idleAngry: {
      length: 4, loop: "repeat", mask: "full", description: "Arms crossed, chin up, weight on one leg (angry, impatient).",
      bones: {
        spine: breathe(4, 3), chest: k([0, -3, 0, 0], [2, -1, 0, 0], [4, -3, 0, 0]), head: k([0, -4, 0, 2], [2, -3, -3, 2], [4, -4, 0, 2]),
        leftUpperArm: hold(4, ...CROSS_UP), rightUpperArm: mirror(hold(4, CROSS_UP[0], CROSS_UP[1], CROSS_UP[2] - 4)),
        leftLowerArm: hold(4, ...CROSS_LO), rightLowerArm: mirror(hold(4, CROSS_LO[0], CROSS_LO[1] + 6, CROSS_LO[2] + 10)),
        leftUpperLeg: hold(4, 0, 0, 5), rightUpperLeg: hold(4, -4, 0, -1), rightLowerLeg: hold(4, 8, 0, 0),
        hips: hold(4, 0, 0, -4),
      },
      hips: k([0, 0.02, 0, 0], [2, 0.02, -0.008, 0], [4, 0.02, 0, 0]),
    },
    idleProud: {
      length: 4, loop: "repeat", mask: "full", description: "Hands on the hips, chest out, chin up (proud, confident).",
      bones: {
        spine: k([0, -2, 0, 0], [2, -1, 0, 0], [4, -2, 0, 0]), chest: hold(4, -6, 0, 0), head: k([0, -6, 0, 0], [2, -5, 4, 0], [4, -6, 0, 0]),
        leftUpperArm: hold(4, ...HIPS_UP), rightUpperArm: mirror(hold(4, ...HIPS_UP)),
        leftLowerArm: hold(4, ...HIPS_LO), rightLowerArm: mirror(hold(4, ...HIPS_LO)),
        leftUpperLeg: hold(4, 0, 0, 6), rightUpperLeg: hold(4, 0, 0, -6),
      },
      hips: k([0, 0, 0, 0], [2, 0, -0.006, 0], [4, 0, 0, 0]),
    },
    // ------------------------------------------------------------------ conversation (upper body)
    listen: {
      length: 4, loop: "repeat", mask: "upper", description: "Listening: head tilted towards the speaker, small slow nods, hands loosely together (upper body).",
      bones: {
        neck: k([0, 2, 0, 3], [4, 2, 0, 3]),
        head: k([0, 0, 0, 6], [1, 7, 0, 6], [1.4, 1, 0, 6], [2.6, 0, 0, 3], [3.2, 6, 0, 4], [3.6, 0, 0, 6], [4, 0, 0, 6]),
        chest: breathe(4, 2),
        leftUpperArm: hold(4, -8, -10, -84), rightUpperArm: mirror(hold(4, -8, -10, -84)),
        leftLowerArm: hold(4, 0, -48, 0), rightLowerArm: mirror(hold(4, 0, -50, 0)),
      },
    },
    talkExcited: {
      length: 1.6, loop: "repeat", mask: "upper", description: "Big, quick hand gestures while talking (excited, happy).",
      bones: {
        leftUpperArm: k([0, -15, 0, -60], [0.4, -30, 0, -48], [0.8, -12, 0, -64], [1.2, -26, 0, -52], [1.6, -15, 0, -60]),
        rightUpperArm: k([0, -28, 0, 50], [0.4, -12, 0, 62], [0.8, -32, 0, 46], [1.2, -14, 0, 60], [1.6, -28, 0, 50]),
        leftLowerArm: k([0, 0, -60, 0], [0.4, 0, -85, 0], [0.8, 0, -55, 0], [1.2, 0, -80, 0], [1.6, 0, -60, 0]),
        rightLowerArm: k([0, 0, 80, 0], [0.4, 0, 55, 0], [0.8, 0, 88, 0], [1.2, 0, 58, 0], [1.6, 0, 80, 0]),
        leftHand: k([0, -30, 0, 0], [0.8, -50, 0, 0], [1.6, -30, 0, 0]), rightHand: k([0, -40, 0, 0], [0.8, -25, 0, 0], [1.6, -40, 0, 0]),
        chest: k([0, -2, -5, 0], [0.8, -2, 5, 0], [1.6, -2, -5, 0]),
        head: k([0, -3, 5, 0], [0.4, 2, -2, 3], [0.8, -3, -5, 0], [1.2, 2, 2, -3], [1.6, -3, 5, 0]),
      },
    },
    talkAngry: {
      length: 2, loop: "repeat", mask: "upper", description: "Sharp jabs of the right hand, the left on the hip (angry talking).",
      bones: {
        leftUpperArm: hold(2, ...HIPS_UP), leftLowerArm: hold(2, ...HIPS_LO),
        rightUpperArm: k([0, -30, 0, 62], [0.25, -62, 0, 62], [0.45, -48, 0, 64], [1, -30, 0, 66], [1.25, -64, 0, 60], [1.45, -50, 0, 64], [2, -30, 0, 62]),
        rightLowerArm: k([0, 0, 70, 0], [0.25, 0, 18, 0], [0.45, 0, 35, 0], [1, 0, 70, 0], [1.25, 0, 15, 0], [1.45, 0, 35, 0], [2, 0, 70, 0]),
        rightHand: k([0, 0, 0, 0], [0.25, 15, 0, 0], [1, 0, 0, 0], [1.25, 15, 0, 0], [2, 0, 0, 0]),
        chest: k([0, 2, -4, 0], [0.25, 6, -8, 0], [1, 2, -4, 0], [1.25, 6, -8, 0], [2, 2, -4, 0]),
        head: k([0, -4, 0, 0], [0.25, 5, 0, 0], [0.6, -4, 0, 0], [1.25, 5, 0, 0], [1.6, -4, 0, 0], [2, -4, 0, 0]),
      },
    },
    think: {
      length: 3, loop: "repeat", mask: "upper", description: "Thinking: right hand at the chin, the left arm across the body, head tilted (upper body).",
      bones: {
        leftUpperArm: hold(3, -22, -38, -80), leftLowerArm: hold(3, 0, -100, 0),
        rightUpperArm: k([0, -58, 28, 72], [3, -58, 28, 72]), rightLowerArm: k([0, 0, 138, 0], [1.5, 0, 142, 0], [3, 0, 138, 0]),
        rightHand: hold(3, 0, 0, -20),
        neck: hold(3, 4, 0, 0), head: k([0, 6, -4, -7], [1.5, 8, -2, -8], [3, 6, -4, -7]), chest: breathe(3, 2),
      },
    },
    crossArms: {
      length: 4, loop: "repeat", mask: "upper", description: "Arms crossed over the chest (upper body).",
      bones: {
        leftUpperArm: hold(4, ...CROSS_UP), rightUpperArm: mirror(hold(4, CROSS_UP[0], CROSS_UP[1], CROSS_UP[2] - 4)),
        leftLowerArm: hold(4, ...CROSS_LO), rightLowerArm: mirror(hold(4, CROSS_LO[0], CROSS_LO[1] + 6, CROSS_LO[2] + 10)),
        chest: breathe(4, 2),
      },
    },
    handsOnHips: {
      length: 4, loop: "repeat", mask: "upper", description: "Hands on the hips (upper body).",
      bones: { leftUpperArm: hold(4, ...HIPS_UP), rightUpperArm: mirror(hold(4, ...HIPS_UP)), leftLowerArm: hold(4, ...HIPS_LO), rightLowerArm: mirror(hold(4, ...HIPS_LO)), chest: breathe(4, -2) },
    },
    // ------------------------------------------------------------------ reactions (upper body, once)
    surprise: {
      length: 1.4, loop: "once", mask: "upper", description: "A start of surprise: the body jerks back, hands come up (upper body).",
      bones: {
        spine: inOut(1.4, 0.15, 0.9, [0, 0, 0], [-6, 0, 0]), chest: inOut(1.4, 0.15, 0.9, [0, 0, 0], [-5, 0, 0]),
        head: k([0, 0, 0, 0], [0.12, -10, 0, 0], [0.9, -7, 0, 0], [1.4, 0, 0, 0]),
        leftUpperArm: inOut(1.4, 0.15, 0.9, [4, 0, -A], [-30, 0, -58]), rightUpperArm: mirror(inOut(1.4, 0.15, 0.9, [4, 0, -A], [-30, 0, -58])),
        leftLowerArm: inOut(1.4, 0.15, 0.9, [0, -10, 0], [0, -70, 0]), rightLowerArm: mirror(inOut(1.4, 0.15, 0.9, [0, -10, 0], [0, -70, 0])),
        leftHand: inOut(1.4, 0.15, 0.9, [0, 0, 0], [-50, 0, 20]), rightHand: mirror(inOut(1.4, 0.15, 0.9, [0, 0, 0], [-50, 0, 20])),
      },
    },
    laugh: {
      length: 2, loop: "once", mask: "upper", description: "A laugh: head back, shoulders shaking, then bending forward a little (upper body).",
      bones: {
        spine: k([0, 0, 0, 0], [0.3, -4, 0, 0], [1.2, 6, 0, 0], [1.6, 8, 0, 0], [2, 0, 0, 0]),
        chest: k([0, 0, 0, 0], [0.3, -4, 0, 0], [0.45, -1, 0, 0], [0.6, -4, 0, 0], [0.75, -1, 0, 0], [0.9, -4, 0, 0], [1.05, -1, 0, 0], [1.2, 2, 0, 0], [1.35, 5, 0, 0], [1.5, 2, 0, 0], [2, 0, 0, 0]),
        head: k([0, 0, 0, 0], [0.3, -14, 0, 3], [0.9, -12, 0, -3], [1.4, 4, 0, 2], [2, 0, 0, 0]),
        leftUpperArm: inOut(2, 0.4, 1.6, [4, 0, -A], [-12, -12, -78]), rightUpperArm: mirror(inOut(2, 0.4, 1.6, [4, 0, -A], [-20, -25, -80])),
        leftLowerArm: inOut(2, 0.4, 1.6, [0, -10, 0], [0, -35, 0]), rightLowerArm: mirror(inOut(2, 0.4, 1.6, [0, -10, 0], [0, -80, 0])),
      },
    },
    shrug: {
      length: 1.5, loop: "once", mask: "upper", description: "A shrug: palms up and out, head tilted (upper body).",
      bones: {
        leftUpperArm: inOut(1.5, 0.35, 1, [4, 0, -A], [-14, 0, -64]), rightUpperArm: mirror(inOut(1.5, 0.35, 1, [4, 0, -A], [-14, 0, -64])),
        leftLowerArm: inOut(1.5, 0.35, 1, [0, -10, 0], [0, -78, 6]), rightLowerArm: mirror(inOut(1.5, 0.35, 1, [0, -10, 0], [0, -78, 6])),
        leftHand: inOut(1.5, 0.35, 1, [0, 0, 0], [-70, 0, 0]), rightHand: mirror(inOut(1.5, 0.35, 1, [0, 0, 0], [-70, 0, 0])),
        neck: inOut(1.5, 0.35, 1, [0, 0, 0], [-3, 0, 0]), head: inOut(1.5, 0.35, 1, [0, 0, 0], [-2, 0, 10]),
        chest: inOut(1.5, 0.35, 1, [0, 0, 0], [-3, 0, 0]),
      },
    },
    shake: {
      length: 1.3, loop: "once", mask: "upper", description: "Shake the head (no) (upper body).",
      bones: { head: k([0, 0, 0, 0], [0.2, 2, 18, 0], [0.45, 2, -18, 0], [0.7, 2, 16, 0], [0.95, 2, -12, 0], [1.3, 0, 0, 0]), neck: k([0, 0, 0, 0], [0.2, 0, 4, 0], [0.45, 0, -4, 0], [0.7, 0, 3, 0], [1.3, 0, 0, 0]) },
    },
    // ------------------------------------------------------------------ objects
    pickUp: {
      length: 1.8, loop: "once", mask: "full", description: "Bend the knees and reach down with the right hand (to pick something up), then stand.",
      bones: {
        spine: inOut(1.8, 0.65, 1.0, [0, 0, 0], [32, 0, 0]), chest: inOut(1.8, 0.65, 1.0, [0, 0, 0], [12, 0, 0]), head: inOut(1.8, 0.65, 1.0, [0, 0, 0], [8, 0, 0]),
        leftUpperLeg: inOut(1.8, 0.65, 1.0, [0, 0, 2], [-62, 0, 6]), rightUpperLeg: inOut(1.8, 0.65, 1.0, [0, 0, -2], [-48, 0, -6]),
        leftLowerLeg: inOut(1.8, 0.65, 1.0, [0, 0, 0], [96, 0, 0]), rightLowerLeg: inOut(1.8, 0.65, 1.0, [0, 0, 0], [84, 0, 0]),
        leftFoot: inOut(1.8, 0.65, 1.0, [0, 0, 0], [-30, 0, 0]), rightFoot: inOut(1.8, 0.65, 1.0, [0, 0, 0], [-34, 0, 0]),
        rightUpperArm: inOut(1.8, 0.65, 1.0, [4, 0, A], [-48, 0, 80]), rightLowerArm: inOut(1.8, 0.65, 1.0, [0, 12, 0], [0, 10, 0]),
        leftUpperArm: inOut(1.8, 0.65, 1.0, [4, 0, -A], [-10, 0, -70]), leftLowerArm: inOut(1.8, 0.65, 1.0, [0, -12, 0], [0, -40, 0]),
      },
      hips: k([0, 0, 0, 0], [0.65, 0, -0.34, -0.06], [1.0, 0, -0.34, -0.06], [1.8, 0, 0, 0]),
    },
    handOver: {
      length: 1.8, loop: "once", mask: "upper", description: "Hold the right hand out in front at chest height (to give or take something), then lower it (upper body).",
      bones: {
        rightUpperArm: inOut(1.8, 0.5, 1.3, [4, 0, A], [-62, 8, 76]), rightLowerArm: inOut(1.8, 0.5, 1.3, [0, 12, 0], [0, 28, 0]),
        rightHand: inOut(1.8, 0.5, 1.3, [0, 0, 0], [-40, 0, 0]),
        chest: inOut(1.8, 0.5, 1.3, [0, 0, 0], [4, -6, 0]), head: inOut(1.8, 0.5, 1.3, [0, 0, 0], [6, 0, 0]),
      },
    },
    // ------------------------------------------------------------------ sitting
    sitRelaxed: derive(sit, {
      add: { spine: [-10, 0, 0], chest: [-4, 0, 0], head: [6, 0, 0], leftUpperLeg: [6, 0, 4], rightUpperLeg: [6, 0, -4], leftLowerLeg: [-14, 0, 0], rightLowerLeg: [-14, 0, 0] },
      set: { leftUpperArm: hold(1, 18, 0, -66), rightUpperArm: mirror(hold(1, 18, 0, -66)), leftLowerArm: hold(1, 0, -6, 0), rightLowerArm: mirror(hold(1, 0, -6, 0)) },
      description: "Sitting back, legs a little out, hands on the seat (a pose).",
    }),
    sitForward: derive(sit, {
      add: { spine: [24, 0, 0], chest: [10, 0, 0], neck: [-6, 0, 0], head: [-14, 0, 0], leftUpperLeg: [0, 0, 4], rightUpperLeg: [0, 0, -4] },
      set: { leftUpperArm: hold(1, -40, -8, -82), rightUpperArm: mirror(hold(1, -40, -8, -82)), leftLowerArm: hold(1, 0, -62, 0), rightLowerArm: mirror(hold(1, 0, -62, 0)) },
      description: "Sitting forward, elbows on the knees (a pose).",
    }),
  };
  return clips;
}

/** Which clips play a role: the acting vocabulary the agent and the editor list. */
export const CLIP_ROLES: Record<string, readonly string[]> = {
  walk: ["walk", "walkHappy", "walkTired", "walkSneaky", "walkHurried", "walkProud", "run"],
  idle: ["idle", "idleHappy", "idleTired", "idleSad", "idleNervous", "idleAngry", "idleProud"],
  conversation: ["talk", "talkExcited", "talkAngry", "listen", "think", "crossArms", "handsOnHips"],
  reaction: ["wave", "nod", "shake", "shrug", "laugh", "surprise", "point"],
  object: ["pickUp", "handOver"],
  sit: ["sit", "sitRelaxed", "sitForward"],
  turn: ["turnStep"],
};
