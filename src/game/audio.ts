import * as THREE from "three";

/**
 * Sounds come from /sounds/*.mp3 and are played through THREE.Audio /
 * THREE.PositionalAudio. A missing or broken file is replaced by a
 * procedurally synthesised Web Audio buffer.
 */
export type SoundName =
  | "ambient"
  | "crying"
  | "screamer"
  | "footsteps"
  | "door"
  | "heartbeat"
  | "drink";

const NAMES: SoundName[] = [
  "ambient",
  "crying",
  "screamer",
  "footsteps",
  "door",
  "heartbeat",
  "drink",
];

const ctx = () => THREE.AudioContext.getContext() as AudioContext;

let buffers: Partial<Record<SoundName, AudioBuffer>> = {};
let loading: Promise<void> | null = null;

function synth(name: SoundName): AudioBuffer {
  const c = ctx();
  const sr = c.sampleRate;
  const dur = { ambient: 8, crying: 5, screamer: 1.8, footsteps: 2, door: 1.3, heartbeat: 1, drink: 0.8 }[name];
  const buf = c.createBuffer(1, Math.floor(sr * dur), sr);
  const d = buf.getChannelData(0);
  let lp = 0,
    phase = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const n = Math.random() * 2 - 1;
    let v = 0;
    if (name === "ambient") {
      lp += (n - lp) * 0.008;
      const fade = Math.min(1, t, dur - t);
      v = (lp * 1.6 + Math.sin(t * 2 * Math.PI * 41) * 0.12 + Math.sin(t * 2 * Math.PI * 62.5) * 0.06) * (0.6 + 0.4 * fade);
    } else if (name === "crying") {
      const sob = Math.max(0, Math.sin(t * Math.PI * 1.6)) ** 2 * (t % 5 < 4 ? 1 : 0.2);
      phase += (2 * Math.PI * (430 - ((t * 0.8) % 1) * 120 + Math.sin(t * 38) * 14)) / sr;
      v = (Math.sin(phase) * 0.6 + Math.sin(phase * 2) * 0.25 + n * 0.08) * sob * 0.7;
    } else if (name === "screamer") {
      phase += (2 * Math.PI * (900 + Math.sin(t * 90) * 260 - t * 180)) / sr;
      const saw = ((phase / Math.PI) % 2) - 1;
      v = Math.tanh((saw + n * 0.8) * 2.5) * Math.min(1, t * 60) * Math.max(0, 1 - t / dur) ** 0.4;
    } else if (name === "footsteps") {
      const s = t % 0.5;
      lp += (n - lp) * 0.09;
      v = lp * Math.exp(-s * 28) * 2.4;
    } else if (name === "door") {
      phase += (2 * Math.PI * (160 + Math.sin(t * 9) * 60 + t * 90)) / sr;
      const saw = ((phase / Math.PI) % 2) - 1;
      v = saw * (Math.sin(t * 61) > 0 ? 0.35 : 0.08) * Math.sin((Math.PI * t) / dur);
      if (t > 1.1) v += n * Math.exp(-(t - 1.1) * 30) * 0.5;
    } else if (name === "heartbeat") {
      const beat = (o: number) => (t > o ? Math.sin((t - o) * 2 * Math.PI * 55) * Math.exp(-(t - o) * 18) : 0);
      v = beat(0.02) + beat(0.28) * 0.7;
    } else {
      v = (Math.sin(t * 2 * Math.PI * (200 + 100 * Math.sin(t * 40))) * 0.3 + n * 0.05) * Math.sin((Math.PI * t) / dur);
    }
    d[i] = Math.max(-1, Math.min(1, v));
  }
  return buf;
}

async function loadOne(name: SoundName) {
  try {
    const res = await fetch(`/sounds/${name}.mp3`);
    if (!res.ok) throw new Error(String(res.status));
    buffers[name] = await ctx().decodeAudioData(await res.arrayBuffer());
  } catch {
    buffers[name] = synth(name);
  }
}

/** Must be called from a user gesture (first click) */
export function unlockAudio() {
  const c = ctx();
  if (c.state !== "running") void c.resume().catch(() => {});
  loading ??= Promise.all(NAMES.map(loadOne)).then(() => {});
  return loading;
}

export class GameAudio {
  listener = new THREE.AudioListener();
  private ambient = new THREE.Audio(this.listener);
  private heart = new THREE.Audio(this.listener);
  private steps = new THREE.Audio(this.listener);
  private shot = new THREE.Audio(this.listener);
  private cry = new THREE.PositionalAudio(this.listener);
  private monsterSteps = new THREE.PositionalAudio(this.listener);
  private doorPool: THREE.PositionalAudio[] = [];
  private nextDoor = 0;
  private dead = false;
  private scene: THREE.Scene;

  constructor(scene: THREE.Scene, camera: THREE.Camera, monster: THREE.Object3D, volume: number) {
    this.scene = scene;
    camera.add(this.listener);
    this.listener.setMasterVolume(volume);
    this.cry.position.y = 1.6;
    monster.add(this.cry, this.monsterSteps);
    for (let i = 0; i < 4; i++) {
      const a = new THREE.PositionalAudio(this.listener);
      a.setRefDistance(2.5);
      a.setRolloffFactor(1.4);
      scene.add(a);
      this.doorPool.push(a);
    }
    void unlockAudio().then(() => this.start());
  }

  private start() {
    if (this.dead) return;
    const loop = (a: THREE.Audio | THREE.PositionalAudio, n: SoundName, v: number) => {
      a.setBuffer(buffers[n]!);
      a.setLoop(true);
      a.setVolume(v);
      a.play();
    };
    loop(this.ambient, "ambient", 0.45);
    loop(this.heart, "heartbeat", 0);
    loop(this.steps, "footsteps", 0);
    for (const [a, n] of [
      [this.cry, "crying"],
      [this.monsterSteps, "footsteps"],
    ] as const) {
      a.setDistanceModel("linear");
      a.setRefDistance(2);
      a.setMaxDistance(17);
      a.setRolloffFactor(1);
      loop(a, n, 0);
    }
  }

  /** Per-frame mixing. dist = distance to the monster */
  update(dist: number, move: number, monsterMove: number, boost: boolean) {
    if (!this.ambient.isPlaying) return;
    const near = Math.max(0, Math.min(1, (14 - dist) / 11));
    this.cry.setVolume(near > 0 ? 0.35 + near * 1.2 : 0);
    this.heart.setVolume(near * 1.3);
    this.heart.setPlaybackRate(1 + near * near * 0.7);
    this.monsterSteps.setVolume(monsterMove ? 0.9 : 0);
    this.monsterSteps.setPlaybackRate(monsterMove === 2 ? 1.35 : 0.8);
    this.steps.setVolume(move === 2 ? 0.55 : move === 1 ? 0.28 : 0);
    this.steps.setPlaybackRate(move === 2 ? (boost ? 1.7 : 1.4) : 0.95);
  }

  door(x: number, z: number) {
    if (!buffers.door) return;
    const a = this.doorPool[this.nextDoor++ % this.doorPool.length];
    if (a.isPlaying) a.stop();
    a.position.set(x, 1.2, z);
    a.updateMatrixWorld();
    a.setBuffer(buffers.door);
    a.setVolume(1);
    a.play();
  }

  play(name: SoundName, volume = 1) {
    if (!buffers[name]) return;
    if (this.shot.isPlaying) this.shot.stop();
    this.shot.setBuffer(buffers[name]!);
    this.shot.setVolume(volume);
    this.shot.play();
  }

  /** Silence everything except one-shots (used by the screamer / end screens) */
  quiet() {
    for (const a of [this.heart, this.steps, this.cry, this.monsterSteps])
      if (a.isPlaying) a.stop();
    if (this.ambient.isPlaying) this.ambient.setVolume(0.15);
  }

  /** restart the loops stopped by quiet() */
  resume() {
    for (const a of [this.heart, this.steps, this.cry, this.monsterSteps])
      if (!a.isPlaying && a.buffer) {
        a.setVolume(0);
        a.play();
      }
    if (this.ambient.isPlaying) this.ambient.setVolume(0.45);
  }

  setVolume(v: number) {
    this.listener.setMasterVolume(v);
  }

  dispose() {
    this.dead = true;
    for (const a of [this.ambient, this.heart, this.steps, this.shot, this.cry, this.monsterSteps, ...this.doorPool])
      if (a.isPlaying) a.stop();
    this.doorPool.forEach((a) => this.scene.remove(a));
  }
}

/** Quiet dissonant double throb for the main menu. Silent until the first click unlocks audio. */
export function playAlarmPulse(volume: number) {
  const c = ctx();
  if (c.state !== "running" || volume <= 0) return;
  for (const [delay, level] of [
    [0, 1],
    [0.24, 0.6],
  ]) {
    const at = c.currentTime + delay;
    const gain = c.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.16 * level * volume, at + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.5);
    gain.connect(c.destination);
    for (const [type, from, to] of [
      ["sine", 78, 46],
      ["triangle", 311, 293],
      ["triangle", 330, 309],
    ] as const) {
      const osc = c.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(from, at);
      osc.frequency.exponentialRampToValueAtTime(to, at + 0.5);
      osc.connect(gain);
      osc.start(at);
      osc.stop(at + 0.55);
    }
  }
}
