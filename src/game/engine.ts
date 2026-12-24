import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { MonsterActor, PlayerActor, createFlashlight, preloadModels } from "./assets";
import { GameAudio } from "./audio";
import {
  EXIT, GH, CELL, LOCKERS, PLAYER_SPAWNS, PROP_BOXES, SPOTS, WALL_BOXES,
  doorInfo, lineOfSight, resolveCircle, roomAt, type Box,
} from "./map";
import { MonsterAI } from "./monsterAI";
import type { Message, Session, Snapshot } from "./net";
import {
  DIFFICULTY, type HudState, type ItemSpawn, type MatchConfig, type MonsterState, type PlayerState, type Settings,
} from "./types";
import { World, makeCone } from "./world";

const EYE = 1.64;
/** lowest camera height after a fall */
const FALL_EYE = 0.45;
export const INTRO_TIME = 8;
/** camera fly-through before the match: [from, to, look from, look to] in cells */
const INTRO_SHOTS = (
  [
    [[0.7, 2.3, 4.6], [6.5, 1.9, 4.5], [5, 1.4, 4.5], [11, 1.4, 4.5]],
    [[9.5, 2.4, 4.6], [9.5, 1.8, 8.2], [9.5, 1.4, 8], [9.5, 1.2, 11.5]],
    [[8, 2.6, 11.2], [9.5, 1.7, 12.6], [9.5, 1.2, 14.5], [9.5, 1.5, 15]],
  ] as [number, number, number][][]
).map((shot) => shot.map(([i, y, j]) => new THREE.Vector3(i * CELL, y, j * CELL)));
const RADIUS = 0.32;
const NET_STEP = 50; // ms
const BLEEDOUT = 45;
const REVIVE_TIME = 3;
const REVIVE_RADIUS = 2.5;
/** invulnerability and speed-up after being picked up */
const REVIVE_GRACE = 3;
const SURGE_SPEED = 1.25;
/** how long the camera of a wounded player falls to the floor */
const FALL_TIME = 0.55;
const SOLIDS: Box[] = [...WALL_BOXES, ...PROP_BOXES];

export function createItems(): ItemSpawn[] {
  const order = SPOTS.map((_, i) => i).sort(() => Math.random() - 0.5);
  const roomOf = (i: number) => roomAt(SPOTS[i].x, SPOTS[i].z)?.id ?? `hall${i}`;
  // five key cards always land in five different rooms
  const keys: number[] = [];
  const used = new Set<string>();
  for (const s of order) {
    if (keys.length === 5) break;
    if (used.has(roomOf(s))) continue;
    used.add(roomOf(s));
    keys.push(s);
  }
  const rest = order.filter((s) => !keys.includes(s));
  const kinds = [
    ...Array(5).fill("battery"),
    ...Array(4).fill("energy"),
    ...Array(4).fill("note"),
  ] as ItemSpawn["kind"][];
  let note = 0;
  const items: ItemSpawn[] = keys.map((spot, id) => ({ id, kind: "key", spot }));
  kinds.forEach((kind, k) => {
    items.push({ id: items.length, kind, spot: rest[k], note: kind === "note" ? note++ : undefined });
  });
  return items;
}

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    time: { value: 0 },
    hurt: { value: 0 },
    fear: { value: 0 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float time; uniform float hurt; uniform float fear; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec2 d = vUv - 0.5;
      float r = dot(d,d);
      float ab = 0.0025 + fear*0.006 + hurt*0.012;
      vec3 c;
      c.r = texture2D(tDiffuse, vUv + d*ab*r*6.0).r;
      c.g = texture2D(tDiffuse, vUv).g;
      c.b = texture2D(tDiffuse, vUv - d*ab*r*6.0).b;
      float l = dot(c, vec3(0.299,0.587,0.114));
      c = mix(c, vec3(l), 0.18 + fear*0.3);
      c *= 1.0 - smoothstep(0.12, 0.55, r) * (0.75 + fear*0.2);
      c += (h(vUv*vec2(1920.0,1080.0) + fract(time)*91.0) - 0.5) * 0.045;
      c = mix(c, vec3(0.35,0.0,0.0), hurt * smoothstep(0.02, 0.4, r));
      gl_FragColor = vec4(c,1.0);
    }`,
};

interface Remote {
  actor: PlayerActor;
  state: PlayerState;
  x: number;
  z: number;
  yaw: number;
  /** false until the first network update arrives */
  seen: boolean;
  silence: number;
}

export interface GameOptions {
  config: MatchConfig;
  net: Session | null;
  settings: Settings;
  onHud: (h: HudState) => void;
  onPointerLost: () => void;
  onDisconnect: (reason: string) => void;
}

export class Game {
  private opts: GameOptions;
  private renderer: THREE.WebGLRenderer;
  private composer?: EffectComposer;
  private grade?: ShaderPass;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(72, 1, 0.05, 80);
  private world: World;
  private audio: GameAudio;
  private monster = new MonsterActor();
  private screamMonster = new MonsterActor();
  private screamLight = new THREE.PointLight(0xff1505, 0, 6, 1.2);
  private monsterState: MonsterState;
  private ai?: MonsterAI;
  private remotes = new Map<string, Remote>();
  private el: HTMLElement;
  private selfId: string;
  private isHost: boolean;

  private pos = new THREE.Vector3();
  private yaw = 0;
  private pitch = 0;
  private hp = 100;
  private battery = 100;
  private lightOn = true;
  private boost = 0;
  private locker = -1;
  private lockerYaw = 0;
  private move = 0;
  private bob = 0;
  private hurt = 0;
  private shake = 0;

  private doorsOpen = doorInfo.map(() => false);
  private taken = new Set<number>();
  private keys = 0;
  private won = false;
  private time = 0;
  private phase: HudState["phase"] = "intro";
  private introT = 0;
  private glare = 1;
  private introStart = 0;
  private introLook = new THREE.Vector3();
  private screamT = 0;
  private screamDir = new THREE.Vector3(0, 0, -1);
  private downT = 0;
  private grace = 0;
  private surge = 0;
  private fallT = 0;
  /** the final screamer starts with the player already lying on the floor */
  private screamFloor = false;
  /** wounded teammate that can be picked up right now */
  private reviveId = "";
  /** the touch action button is being held */
  private holdUse = false;
  private hemi = new THREE.HemisphereLight(0x4a566c, 0x120d0a, 0.42);
  private reviving: { id: string; t: number } | null = null;
  private watchId = "";
  private typing = false;
  private ticker?: Worker;

  private flashlight = new THREE.SpotLight(0xfff0d6, 0, 20, 0.47, 0.6, 1.25);
  private fill = new THREE.PointLight(0xcfd8ff, 0.12, 2.2, 1.5);
  private torch = createFlashlight(true);
  private cone: THREE.Mesh;
  private dust: THREE.Points;

  private keysDown = new Set<string>();
  private stick = { x: 0, y: 0 };
  private runToggle = false;
  private dragging: { id: number; x: number; y: number } | null = null;
  private hadLock = false;
  paused = false;

  private prompt = "";
  private action: (() => void) | null = null;
  private toast = "";
  private toastT = 0;
  private note = -1;

  private raf = 0;
  private last = performance.now();
  private hudT = 0;
  private netAt = 0;
  private snapSilence = -1; // armed by the first snapshot
  private loading = true;
  private disposed = false;
  private cleanup: (() => void)[] = [];

  constructor(container: HTMLElement, opts: GameOptions) {
    this.opts = opts;
    const { config, net, settings } = opts;
    const ultra = settings.quality === "ultra";
    this.selfId = net?.id ?? "host";
    this.isHost = !net || net.isHost;

    this.renderer = new THREE.WebGLRenderer({ antialias: !ultra, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(ultra ? Math.min(devicePixelRatio, 1.6) : Math.min(devicePixelRatio, 1));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.el = this.renderer.domElement;
    this.el.style.cssText = "width:100%;height:100%;display:block;touch-action:none";
    container.appendChild(this.el);

    this.scene.background = new THREE.Color(0x010203);
    this.scene.fog = new THREE.FogExp2(0x020304, 0.082);
    this.scene.add(this.hemi);
    this.world = new World(this.scene, ultra);
    this.world.spawnItems(config.items);

    // first person flashlight
    this.camera.rotation.order = "YXZ";
    this.scene.add(this.camera);
    this.torch.position.set(0.23, -0.2, -0.42);
    this.torch.rotation.set(0.03, 0.06, 0);
    this.flashlight.position.set(0.16, -0.14, -0.05);
    this.flashlight.target.position.set(0, -0.05, -6);
    this.flashlight.castShadow = true;
    this.flashlight.shadow.mapSize.setScalar(ultra ? 1024 : 512);
    this.flashlight.shadow.camera.near = 0.3;
    this.flashlight.shadow.bias = -0.0006;
    this.flashlight.shadow.normalBias = 0.02;
    this.cone = makeCone(7, 0.4, ultra ? 0.075 : 0.05);
    this.cone.position.set(0.2, -0.17, -0.55);
    this.fill.position.set(-0.1, 0.1, -0.1);
    this.camera.add(this.torch, this.flashlight, this.flashlight.target, this.cone, this.fill);

    // dust motes floating in the beam
    const n = ultra ? 260 : 90;
    const dp = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const z = 0.7 + Math.random() * 4.5;
      const r = Math.sqrt(Math.random()) * z * 0.38;
      const a = Math.random() * Math.PI * 2;
      dp.set([Math.cos(a) * r, Math.sin(a) * r, -z], i * 3);
    }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute("position", new THREE.BufferAttribute(dp, 3));
    this.dust = new THREE.Points(
      dg,
      new THREE.PointsMaterial({ color: 0xfff2da, size: 0.004, transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    this.camera.add(this.dust);

    this.scene.add(this.monster.root);
    this.screamMonster.root.visible = false;
    this.scene.add(this.screamMonster.root, this.screamLight);

    const index = Math.max(0, config.players.findIndex((p) => p.id === this.selfId));
    this.pos.set(PLAYER_SPAWNS[index].x, 0, PLAYER_SPAWNS[index].z);
    config.players.forEach((p, i) => {
      if (p.id === this.selfId) return;
      const s = PLAYER_SPAWNS[i % PLAYER_SPAWNS.length];
      const actor = new PlayerActor(p.gender, p.name, makeCone(6, 0.38, 0.1));
      this.scene.add(actor.root);
      this.remotes.set(p.id, {
        actor,
        state: { id: p.id, x: s.x, z: s.z, yaw: 0, pitch: 0, light: true, locker: -1, move: 0, alive: false, down: false },
        seen: false,
        silence: 0,
        x: s.x,
        z: s.z,
        yaw: 0,
      });
    });

    if (this.isHost) this.ai = new MonsterAI(config.difficulty);
    this.monsterState = this.ai?.state ?? new MonsterAI(config.difficulty).state;
    this.monster.root.position.set(this.monsterState.x, 0, this.monsterState.z);

    this.audio = new GameAudio(this.scene, this.camera, this.monster.root, settings.volume);

    if (ultra) {
      this.composer = new EffectComposer(
        this.renderer,
        new THREE.WebGLRenderTarget(2, 2, { samples: 4, type: THREE.HalfFloatType }),
      );
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(512, 512), 0.35, 0.5, 0.92));
      this.composer.addPass(new OutputPass());
      this.grade = new ShaderPass(GradeShader);
      this.composer.addPass(this.grade);
    }

    this.bindInput();
    if (net) this.bindNet(net);
    this.resize();

    void Promise.race([preloadModels(), new Promise((r) => setTimeout(r, 20000))]).then(async () => {
      if (this.disposed) return;
      await this.renderer.compileAsync(this.scene, this.camera).catch(() => {});
      this.loading = false;
    });

    this.raf = requestAnimationFrame(this.frame);
    // keep the host simulation alive when its tab is in the background
    // (timers of a worker are not throttled the way page timers are)
    if (net) {
      const url = URL.createObjectURL(new Blob(["setInterval(()=>postMessage(0),50)"], { type: "text/javascript" }));
      this.ticker = new Worker(url);
      URL.revokeObjectURL(url);
      this.ticker.onmessage = () => {
        if (document.hidden && !this.disposed) this.tick(false);
      };
    }
  }

  /* ---------------- input ---------------- */

  private bindInput() {
    const on = <K extends keyof WindowEventMap>(t: EventTarget, type: K, fn: (e: WindowEventMap[K]) => void) => {
      t.addEventListener(type, fn as EventListener);
      this.cleanup.push(() => t.removeEventListener(type, fn as EventListener));
    };
    on(window, "keydown", (e) => {
      if (this.paused || this.typing || e.target instanceof HTMLInputElement) return;
      this.keysDown.add(e.code);
      if (e.repeat) return;
      if (e.code === "KeyA" || e.code === "ArrowLeft") this.nextSpectate(-1);
      if (e.code === "KeyD" || e.code === "ArrowRight") this.nextSpectate(1);
      if (e.code === "Space") {
        e.preventDefault();
        if (this.phase === "intro") this.skipIntro();
        else this.nextSpectate();
      }
      if (e.code === "KeyE") this.interact();
      if (e.code === "KeyF") this.toggleLight();
    });
    on(window, "keyup", (e) => this.keysDown.delete(e.code));
    on(window, "blur", () => this.keysDown.clear());
    on(window, "resize", () => this.resize());
    on(this.el, "pointerdown", (e) => {
      if (this.phase === "spectate") return this.nextSpectate();
      if (e.pointerType !== "mouse" || (this.phase !== "play" && this.phase !== "down")) return;
      this.requestLock();
      this.dragging = { id: e.pointerId, x: e.clientX, y: e.clientY };
    });
    on(window, "pointerup", () => (this.dragging = null));
    on(window, "mousemove", (e) => {
      if (this.paused) return;
      if (document.pointerLockElement === this.el) this.look(e.movementX, e.movementY);
      else if (this.dragging) {
        // fallback when pointer lock is unavailable (e.g. inside an iframe)
        this.look((e.clientX - this.dragging.x) * 1.6, (e.clientY - this.dragging.y) * 1.6);
        this.dragging.x = e.clientX;
        this.dragging.y = e.clientY;
      }
    });
    on(document, "pointerlockchange" as keyof WindowEventMap, () => {
      const locked = document.pointerLockElement === this.el;
      if (locked) this.hadLock = true;
      else if (this.hadLock && (this.phase === "play" || this.phase === "down") && !this.typing) {
        this.hadLock = false;
        this.opts.onPointerLost();
      }
    });
  }

  requestLock() {
    try {
      const p = this.el.requestPointerLock?.() as unknown as Promise<void> | undefined;
      p?.catch?.(() => {});
    } catch {
      /* drag-look still works */
    }
  }

  look(dx: number, dy: number) {
    if (this.phase !== "play" && this.phase !== "down") return;
    const k = 0.0022 * this.opts.settings.sensitivity;
    this.yaw -= dx * k;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * k, -1.35, 1.35);
    if (this.locker >= 0)
      this.yaw = this.lockerYaw + THREE.MathUtils.clamp(this.yaw - this.lockerYaw, -0.75, 0.75);
  }

  setStick(x: number, y: number) {
    this.stick.x = x;
    this.stick.y = y;
  }

  setRun(v: boolean) {
    this.runToggle = v;
  }

  /** touch: the action button is held down (needed to pick up a teammate) */
  setHoldUse(v: boolean) {
    this.holdUse = v;
  }

  toggleLight() {
    if (this.phase !== "play") return;
    if (!this.lightOn && this.battery <= 0) return this.say("Фонарь разряжен — найдите батарейку");
    this.lightOn = !this.lightOn;
  }

  interact() {
    if (this.phase !== "play" || this.loading) return;
    if (this.note >= 0) {
      this.note = -1;
      return;
    }
    this.action?.();
  }

  setPaused(p: boolean) {
    this.paused = p;
    if (p) {
      this.keysDown.clear();
      this.holdUse = false;
      this.stick.x = this.stick.y = 0;
      this.dragging = null;
    }
  }

  /** true while the chat input is open: the keyboard belongs to the chat */
  setTyping(v: boolean) {
    this.typing = v;
    if (v) this.keysDown.clear();
  }

  applySettings(s: Settings) {
    this.opts.settings = s;
    this.audio.setVolume(s.volume);
  }

  private say(text: string, seconds = 3) {
    this.toast = text;
    this.toastT = seconds;
  }

  /* ---------------- networking ---------------- */

  private bindNet(net: Session) {
    net.onGame = (msg: Message, from: string) => {
      if (this.isHost) {
        const r = this.remotes.get(from);
        if (!r) return;
        if (msg.t === "state") {
          r.state = { ...msg.state, id: from };
          r.seen = true;
          r.silence = 0;
        }
        else if (msg.t === "door") this.hostDoor(msg.id, r.state.x, r.state.z);
        else if (msg.t === "pickup") this.hostPickup(msg.id, from);
        else if (msg.t === "exit") this.hostExit();
        else if (msg.t === "revive") this.hostRevive(msg.id, from);
      } else if (msg.t === "snap") this.applySnapshot(msg);
      else if (msg.t === "granted") this.applyItem(msg.id);
      else if (msg.t === "hit") this.takeHit();
      else if (msg.t === "revived") this.revive();
      else if (msg.t === "toast") this.say(msg.text);
    };
    net.onLeave = (id) => {
      const r = this.remotes.get(id);
      if (!r) return;
      this.say("Напарник отключился");
      r.actor.dispose();
      this.remotes.delete(id);
    };
    net.onClosed = (reason) => this.opts.onDisconnect(reason);
  }

  private announce(text: string) {
    this.say(text);
    this.opts.net?.broadcast({ t: "toast", text });
  }

  private selfState(): PlayerState {
    return {
      id: this.selfId,
      x: this.pos.x,
      z: this.pos.z,
      yaw: this.yaw,
      pitch: this.pitch,
      light: this.lightOn && this.locker < 0,
      locker: this.locker,
      move: this.move,
      alive: this.phase === "play" || this.phase === "intro",
      down: this.phase === "down",
    };
  }

  private allStates() {
    return [this.selfState(), ...[...this.remotes.values()].map((r) => r.state)];
  }

  private applySnapshot(s: Snapshot) {
    this.snapSilence = 0;
    for (const p of s.players) {
      const r = this.remotes.get(p.id);
      if (r) {
        r.state = p;
        r.seen ||= p.alive || p.down;
      }
    }
    for (const [id, r] of this.remotes)
      if (!s.players.some((p) => p.id === id)) {
        r.actor.dispose();
        this.remotes.delete(id);
      }
    this.monsterState = s.monster;
    s.doors.split("").forEach((c, i) => this.setDoor(i, c === "1"));
    for (const id of s.taken) this.removeItem(id);
    if (s.keys !== this.keys) {
      this.keys = s.keys;
      this.world.setKeys(s.keys);
    }
    this.time = s.time;
    if (s.won) this.win();
  }

  private setDoor(id: number, open: boolean) {
    if (this.doorsOpen[id] === open) return;
    this.doorsOpen[id] = open;
    this.audio.door(doorInfo[id].x, doorInfo[id].z);
  }

  private hostDoor(id: number, px: number, pz: number) {
    const d = doorInfo[id];
    if (!d || Math.hypot(d.x - px, d.z - pz) > 3) return;
    const open = !this.doorsOpen[id];
    if (!open) {
      const near = (p: { x: number; z: number }, gap: number) =>
        Math.abs(p.x - d.x) < (d.alongX ? 0.95 : gap) && Math.abs(p.z - d.z) < (d.alongX ? gap : 0.95);
      // she is bulkier than a player: her closed-door collision must not overlap her
      const inWay = near(this.monsterState, 0.7) || this.allStates().some((p) => (p.alive || p.down) && near(p, 0.45));
      if (inWay) return;
    }
    this.setDoor(id, open);
    this.ai?.hear(d.x, d.z, 10);
  }

  private hostPickup(id: number, by: string) {
    const item = this.world.items.find((i) => i.spawn.id === id);
    if (!item || this.taken.has(id)) return;
    const kind = item.spawn.kind;
    // notes stay on the table so that every player can read them
    if (kind !== "note") this.removeItem(id);
    if (kind === "key") {
      this.keys++;
      this.world.setKeys(this.keys);
      this.announce(this.keys >= 5 ? "Все карты собраны! Бегите к воротам «ВЫХОД»!" : `Ключ-карта найдена: ${this.keys}/5`);
    }
    if (by === this.selfId) this.applyItem(id);
    else this.opts.net?.sendTo(by, { t: "granted", id });
  }

  /** Personal effect of a picked item */
  private applyItem(id: number) {
    const item = this.opts.config.items.find((i) => i.id === id);
    if (!item) return;
    if (item.kind === "battery") {
      this.battery = Math.min(100, this.battery + 45);
      this.hp = Math.min(100, this.hp + 35);
      this.say("Батарея: заряд +45%, здоровье +35");
    } else if (item.kind === "energy") {
      this.boost = 12;
      this.audio.play("drink", 0.8);
      this.say("Энергетик: бег быстрее на 35% (12 сек)");
    } else if (item.kind === "note") this.note = item.note ?? 0;
  }

  private removeItem(id: number) {
    if (this.taken.has(id)) return;
    this.taken.add(id);
    const item = this.world.items.find((i) => i.spawn.id === id);
    item?.obj.removeFromParent();
  }

  private hostExit() {
    if (this.keys >= 5) this.win();
  }

  private win() {
    if (this.won) return;
    this.won = true;
    if (this.phase === "screamer") return;
    this.phase = "won";
    this.audio.quiet();
    this.audio.play("door", 1);
    document.exitPointerLock?.();
  }

  /* ---------------- damage & screamer ---------------- */

  private takeHit() {
    if (this.phase !== "play" || this.grace > 0) return;
    this.reviving = null;
    this.hurt = 1;
    this.shake = 1;
    this.note = -1;
    if (this.locker >= 0) this.leaveLocker();
    // with a teammate on his feet a hit only knocks you down: no screamer
    if (this.opts.net && this.someoneStanding()) return this.goDown();
    // alone (solo, or the last one standing): health, then death
    this.hp -= DIFFICULTY[this.opts.config.difficulty].damage;
    if (this.hp > 0) {
      this.audio.play("screamer", 0.35);
      this.say("Она ранила вас! Бегите!");
      return;
    }
    this.startScreamer();
  }

  /** final death only */
  private startScreamer(fromFloor = false) {
    this.screamFloor = fromFloor;
    this.reviving = null;
    this.reviveId = "";
    this.locker = -1;
    this.hp = 0;
    this.phase = "screamer";
    this.screamT = 0;
    this.move = 0;
    const dx = this.monsterState.x - this.pos.x,
      dz = this.monsterState.z - this.pos.z;
    const base = Math.atan2(dx, dz);
    // prefer her real direction, but never put the face inside a wall
    for (let k = 0; k < 8; k++) {
      const a = base + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 4);
      this.screamDir.set(Math.sin(a), 0, Math.cos(a));
      if (lineOfSight(this.pos.x, this.pos.z, this.pos.x + this.screamDir.x * 1.3, this.pos.z + this.screamDir.z * 1.3, this.doorsOpen)) break;
    }
    this.yaw = Math.atan2(-this.screamDir.x, -this.screamDir.z);
    this.pitch = 0;
    this.monster.root.visible = false;
    const m = this.screamMonster.root;
    m.visible = true;
    m.rotation.y = Math.atan2(-this.screamDir.x, -this.screamDir.z);
    this.torch.visible = this.cone.visible = this.dust.visible = false;
    this.audio.quiet();
    this.audio.play("screamer", 1.4);
    navigator.vibrate?.([200, 60, 400]);
    document.exitPointerLock?.();
  }

  private updateScreamer(dt: number) {
    this.screamT += dt;
    const t = this.screamT;
    // a wounded player is already on the floor: she comes down to him at once
    const fall = this.screamFloor ? 1 : THREE.MathUtils.smoothstep(t, 1.8, 2.5);
    this.screamMonster.update(dt, "attack");
    // face stays ~0.6 m from the lens
    const lunge = Math.max(0, 0.5 - t * 4);
    const dist = 1.02 + lunge + fall * 0.1;
    // as the player falls she bends down to him: her face stays in view, the dress sinks below the floor
    this.screamMonster.root.position.set(this.pos.x + this.screamDir.x * dist, -fall * 1.05, this.pos.z + this.screamDir.z * dist);
    const shake = this.screamFloor ? (t < 2.5 ? 0.035 : 0) : (1 - fall) * 0.045;
    this.camera.position.set(
      this.pos.x + (Math.random() - 0.5) * shake,
      // never below the floor level of a lying head: no clipping, no view under her dress
      Math.max(FALL_EYE, THREE.MathUtils.lerp(1.63, FALL_EYE, fall) + (Math.random() - 0.5) * shake),
      this.pos.z + (Math.random() - 0.5) * shake,
    );
    this.camera.rotation.set(
      THREE.MathUtils.lerp(0.02, 0.16, fall) + (Math.random() - 0.5) * shake,
      this.yaw + (Math.random() - 0.5) * shake,
      fall * (this.screamFloor ? 0.3 : 1.25) + (Math.random() - 0.5) * shake * 2,
    );
    this.screamLight.position.set(this.pos.x + this.screamDir.x * 0.2, this.screamFloor ? 0.8 : 1.5, this.pos.z + this.screamDir.z * 0.2);
    this.screamLight.intensity = t < 3.4 ? (Math.sin(t * 38) > 0 ? 3.5 : 0.5) * (1 - fall * 0.6) : 0;
    this.flashlight.position.set(0, -0.1, 0);
    this.flashlight.intensity = Math.random() > 0.2 ? 2.5 : 0.4;
    this.renderer.toneMappingExposure = 1.1;
    this.hurt = Math.sin(t * 17) > 0.4 ? 0.55 : 0.1;
    if (t > 3.7) {
      this.restoreView();
      if (this.won) this.phase = "won";
      else this.die();
    }
  }

  /** undo everything the screamer changed */
  private restoreView() {
    this.screamLight.intensity = 0;
    this.screamMonster.root.visible = false;
    this.monster.root.visible = true;
    this.flashlight.position.set(0.16, -0.14, -0.05);
    this.hurt = 0;
  }

  private someoneStanding() {
    return [...this.remotes.values()].some((r) => !r.seen || r.state.alive);
  }

  /* ---------------- wounded / spectator (network only) ---------------- */

  private goDown() {
    this.phase = "down";
    this.downT = BLEEDOUT;
    this.fallT = 0;
    this.hp = 0;
    this.move = 0;
    this.pitch = 0;
    this.locker = -1;
    this.reviveId = "";
    this.audio.play("door", 0.35); // dull thud of the body, no scream
    this.say("Вы ранены! Ждите, пока напарник поднимет вас", 5);
    this.opts.net?.send({ t: "state", state: this.selfState() });
  }

  private die() {
    this.reviving = null;
    this.move = 0;
    this.locker = -1;
    this.torch.visible = this.cone.visible = this.dust.visible = false;
    document.exitPointerLock?.();
    if (this.opts.net && this.someoneStanding()) {
      this.phase = "spectate";
      this.watchId = "";
      this.audio.resume();
    } else {
      this.phase = "dead";
      this.audio.quiet();
    }
  }

  private updateDown(dt: number) {
    this.downT -= dt;
    // bled out, or nobody is left to help: this is the final death
    if (this.downT <= 0 || !this.someoneStanding()) return this.startScreamer(true);
    this.fallT = Math.min(FALL_TIME, this.fallT + dt);
    const k = (this.fallT / FALL_TIME) ** 2;
    this.camera.position.set(this.pos.x, THREE.MathUtils.lerp(EYE, FALL_EYE, k), this.pos.z);
    this.camera.rotation.set(this.pitch, this.yaw, 0.38 * k);
    this.torch.visible = true;
    this.torch.position.set(0.23, -0.2, -0.42);
  }

  private standing() {
    return [...this.remotes.entries()].filter(([, r]) => !r.seen || r.state.alive);
  }

  private updateSpectator(dt: number) {
    const standing = this.standing();
    if (!standing.length) return this.die();
    const [id, r] = standing.find(([id]) => id === this.watchId) ?? standing[0];
    this.watchId = id;
    const s = r.state;
    this.pos.set(r.x, 0, r.z);
    // camera worn on the chest of the teammate: it sways with his steps
    this.bob += dt * (s.move === 2 ? 11 : s.move === 1 ? 7 : 1.4);
    const amp = s.move === 2 ? 0.05 : s.move === 1 ? 0.028 : 0.006;
    this.camera.position.set(r.x, (s.locker >= 0 ? 1.56 : EYE - 0.08) + Math.sin(this.bob * 2) * amp * 0.6, r.z);
    this.pitch += (s.pitch - this.pitch) * Math.min(1, dt * 10);
    this.camera.rotation.set(this.pitch, r.yaw, Math.sin(this.bob) * amp * 0.35);
    this.flashlight.intensity = s.light ? 18 : 0;
    this.cone.visible = s.light;
    // night vision: the sensor amplifies what little light there is
    this.hemi.intensity = 1.5;
    this.renderer.toneMappingExposure = s.locker >= 0 ? 3 : 1.6;
  }

  nextSpectate(step = 1) {
    if (this.phase !== "spectate" || this.paused) return;
    const ids = this.standing().map(([id]) => id);
    if (!ids.length) return;
    const i = Math.max(0, ids.indexOf(this.watchId));
    this.watchId = ids[(i + step + ids.length) % ids.length];
  }

  private hostRevive(targetId: string, byId: string) {
    const states = this.allStates();
    const target = states.find((p) => p.id === targetId);
    const by = states.find((p) => p.id === byId);
    if (!target?.down || !by?.alive || Math.hypot(target.x - by.x, target.z - by.z) > REVIVE_RADIUS + 0.7) return; // + network lag
    if (targetId === this.selfId) this.revive();
    else this.opts.net?.sendTo(targetId, { t: "revived" });
    this.announce(`${this.nameOf(byId)} поднимает на ноги: ${this.nameOf(targetId)}`);
  }

  private revive() {
    if (this.phase !== "down") return;
    this.phase = "play";
    this.hp = 50;
    this.grace = REVIVE_GRACE;
    this.surge = REVIVE_GRACE;
    this.say("Вас подняли! 3 секунды неуязвимости — бегите!");
  }

  private nameOf(id: string) {
    return this.opts.config.players.find((p) => p.id === id)?.name ?? "Игрок";
  }

  private canRevive(id: string) {
    const r = this.remotes.get(id);
    return (
      !!r?.state.down &&
      this.locker < 0 &&
      Math.hypot(r.x - this.pos.x, r.z - this.pos.z) <= REVIVE_RADIUS &&
      lineOfSight(this.pos.x, this.pos.z, r.x, r.z, this.doorsOpen)
    );
  }

  /** picking up lasts 3 seconds and only while E (or the touch button) is held */
  private updateRevive(dt: number) {
    const holding = this.keysDown.has("KeyE") || this.holdUse;
    const id = this.reviving?.id ?? this.reviveId;
    if (!holding || !id || !this.canRevive(id)) {
      this.reviving = null;
      return;
    }
    this.reviving ??= { id, t: 0 };
    this.reviving.t += dt;
    if (this.reviving.t < REVIVE_TIME) return;
    this.reviving = null;
    this.reviveId = "";
    this.holdUse = false;
    this.keysDown.delete("KeyE");
    if (this.isHost) this.hostRevive(id, this.selfId);
    else this.opts.net?.send({ t: "revive", id });
  }

  /* ---------------- intro cutscene ---------------- */

  get inIntro() {
    return this.phase === "intro";
  }

  /** call from a user gesture: also captures the mouse */
  skipIntro() {
    if (this.phase !== "intro" || this.loading) return;
    this.endIntro();
    if (!matchMedia("(pointer: coarse)").matches) this.requestLock();
  }

  private endIntro() {
    this.phase = "play";
    this.torch.visible = true;
    this.renderer.toneMappingExposure = 1.15;
    this.say("Найдите 5 ключ-карт и откройте ворота «ВЫХОД»", 7);
  }

  private introShot() {
    return Math.min(INTRO_SHOTS.length - 1, Math.floor((this.introT / INTRO_TIME) * INTRO_SHOTS.length));
  }

  private updateIntro() {
    // wall clock: the cutscene lasts 8 seconds even at a very low frame rate
    this.introStart ||= performance.now();
    this.introT = (performance.now() - this.introStart) / 1000;
    if (this.introT >= INTRO_TIME) return this.endIntro();
    const len = INTRO_TIME / INTRO_SHOTS.length;
    const n = this.introShot();
    const k = (this.introT - n * len) / len;
    const [from, to, lookFrom, lookTo] = INTRO_SHOTS[n];
    this.camera.position.lerpVectors(from, to, k);
    this.camera.lookAt(this.introLook.lerpVectors(lookFrom, lookTo, k));
    this.torch.visible = false;
    // fade through black between shots
    const edge = Math.min(k, 1 - k) * len;
    this.renderer.toneMappingExposure = 1.5 * Math.min(1, edge / 0.35);
  }

  /* ---------------- local player ---------------- */

  private blockers(): Box[] {
    return [...SOLIDS, ...doorInfo.filter((d) => !this.doorsOpen[d.id]).map((d) => d.box)];
  }

  private leaveLocker() {
    const l = LOCKERS[this.locker];
    if (!l) return;
    this.locker = -1;
    this.pos.set(l.x + Math.sin(l.rot) * 0.82, 0, l.z + Math.cos(l.rot) * 0.82);
    this.audio.door(l.x, l.z);
  }

  private enterLocker(id: number) {
    if ([...this.remotes.values()].some((r) => r.state.alive && r.state.locker === id)) return this.say("Шкаф занят");
    const l = LOCKERS[id];
    this.locker = id;
    this.pos.set(l.x + Math.sin(l.rot) * 0.06, 0, l.z + Math.cos(l.rot) * 0.06);
    this.lockerYaw = this.yaw = l.rot + Math.PI;
    this.pitch = 0;
    this.audio.door(l.x, l.z);
  }

  private updatePlayer(dt: number) {
    let ix = this.stick.x,
      iy = this.stick.y;
    const k = this.keysDown;
    if (k.has("KeyW") || k.has("ArrowUp")) iy += 1;
    if (k.has("KeyS") || k.has("ArrowDown")) iy -= 1;
    if (k.has("KeyA") || k.has("ArrowLeft")) ix -= 1;
    if (k.has("KeyD") || k.has("ArrowRight")) ix += 1;
    const len = Math.hypot(ix, iy);
    if (len > 1) {
      ix /= len;
      iy /= len;
    }
    const run = k.has("ShiftLeft") || k.has("ShiftRight") || this.runToggle;
    this.boost = Math.max(0, this.boost - dt);
    this.surge = Math.max(0, this.surge - dt);
    const speed = (run ? 4.25 * (this.boost > 0 ? 1.35 : 1) : 2.35) * (this.surge > 0 ? SURGE_SPEED : 1);
    this.move = 0;
    if (this.locker < 0 && len > 0.12) {
      const sin = Math.sin(this.yaw),
        cos = Math.cos(this.yaw);
      const p = {
        x: this.pos.x + (ix * cos - iy * sin) * speed * dt,
        z: this.pos.z + (-ix * sin - iy * cos) * speed * dt,
      };
      resolveCircle(p, RADIUS, this.blockers());
      const moved = Math.hypot(p.x - this.pos.x, p.z - this.pos.z);
      this.pos.x = p.x;
      this.pos.z = p.z;
      if (moved > dt * 0.4) this.move = run ? 2 : 1;
    }

    if (this.lightOn && this.locker < 0) {
      this.battery = Math.max(0, this.battery - DIFFICULTY[this.opts.config.difficulty].drain * dt);
      if (this.battery <= 0) {
        this.lightOn = false;
        this.say("Батарея села");
      }
    }

    this.bob += dt * (this.move === 2 ? 11 : this.move === 1 ? 7 : 1.4);
    const amp = this.move === 2 ? 0.055 : this.move === 1 ? 0.03 : 0.006;
    this.shake = Math.max(0, this.shake - dt * 1.6);
    const s = this.shake * 0.06;
    this.camera.position.set(
      this.pos.x + (Math.random() - 0.5) * s,
      (this.locker >= 0 ? 1.56 : EYE + Math.sin(this.bob * (this.move ? 2 : 1)) * amp * 0.7) + (Math.random() - 0.5) * s,
      this.pos.z + (Math.random() - 0.5) * s,
    );
    this.camera.rotation.set(this.pitch, this.yaw, this.move ? Math.sin(this.bob) * amp * 0.12 : 0);
    this.torch.position.set(0.23 + Math.cos(this.bob) * amp * 0.25, -0.2 + Math.abs(Math.sin(this.bob)) * amp * 0.3, -0.42);
    this.torch.visible = this.locker < 0;
  }

  /** 0.3 right against a wall or closed door .. 1 with 3 m of free space ahead */
  private clearance() {
    const fx = -Math.sin(this.yaw),
      fz = -Math.cos(this.yaw);
    for (const d of [0.7, 1.1, 1.6, 2.2, 3])
      if (!lineOfSight(this.pos.x, this.pos.z, this.pos.x + fx * d, this.pos.z + fz * d, this.doorsOpen))
        return Math.max(0.3, d / 3.4);
    return 1;
  }

  private findInteraction() {
    this.prompt = "";
    this.action = null;
    this.reviveId = "";
    if (this.phase !== "play") return;
    if (this.locker >= 0) {
      this.prompt = "Выйти из шкафа";
      this.action = () => this.leaveLocker();
      return;
    }
    const fx = -Math.sin(this.yaw),
      fz = -Math.cos(this.yaw);
    let best = Infinity;
    const consider = (x: number, z: number, reach: number, bias: number, prompt: string, fn: () => void) => {
      const dx = x - this.pos.x,
        dz = z - this.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > reach) return;
      const facing = d > 0.01 ? (dx * fx + dz * fz) / d : 1;
      if (facing < 0.55 && !(bias <= -3 && d < 1.2)) return;
      const score = d - facing + bias;
      if (score < best) {
        best = score;
        this.prompt = prompt;
        this.action = fn;
      }
    };
    const names = { key: "Взять ключ-карту", battery: "Взять батарейку", energy: "Выпить энергетик", note: "Прочитать записку" };
    for (const it of this.world.items) {
      if (this.taken.has(it.spawn.id)) continue;
      if (!lineOfSight(this.pos.x, this.pos.z, it.pos.x, it.pos.z, this.doorsOpen)) continue;
      consider(it.pos.x, it.pos.z, 1.9, -1, names[it.spawn.kind], () => {
        if (this.isHost) this.hostPickup(it.spawn.id, this.selfId);
        else this.opts.net?.send({ t: "pickup", id: it.spawn.id });
      });
    }
    for (const d of doorInfo)
      consider(d.x, d.z, 2.1, 0, this.doorsOpen[d.id] ? "Закрыть дверь" : "Открыть дверь", () => {
        if (this.isHost) this.hostDoor(d.id, this.pos.x, this.pos.z);
        else this.opts.net?.send({ t: "door", id: d.id });
      });
    for (const l of LOCKERS) consider(l.x, l.z, 1.6, 0, "Спрятаться в шкаф", () => this.enterLocker(l.id));
    consider((EXIT.i + 0.5) * CELL, GH * CELL, 2.4, 0, this.keys >= 5 ? "Открыть ворота «ВЫХОД»" : `Ворота заперты: карты ${this.keys}/5`, () => {
      if (this.keys < 5) return this.say(`Нужно ещё ключ-карт: ${5 - this.keys}`);
      if (this.isHost) this.hostExit();
      else this.opts.net?.send({ t: "exit" });
    });

    // a wounded teammate wins over other actions when you look at him or stand close
    let nearest = Infinity;
    for (const [id, r] of this.remotes) {
      if (!this.canRevive(id)) continue;
      const d = Math.hypot(r.x - this.pos.x, r.z - this.pos.z);
      const facing = d > 0.01 ? ((r.x - this.pos.x) * fx + (r.z - this.pos.z) * fz) / d : 1;
      if (d < nearest && (facing > 0.2 || d < 1.4 || !this.action || this.reviving?.id === id)) {
        nearest = d;
        this.reviveId = id;
      }
    }
    if (this.reviveId) {
      this.prompt = "";
      this.action = null;
    }
  }

  /* ---------------- loop ---------------- */

  private resize() {
    const w = this.el.parentElement?.clientWidth || innerWidth;
    const h = this.el.parentElement?.clientHeight || innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer?.setPixelRatio(this.renderer.getPixelRatio());
    this.composer?.setSize(w, h);
    this.camera.aspect = w / h;
    // keep a usable horizontal view in portrait
    this.camera.fov = w / h < 1 ? 86 : 72;
    this.camera.updateProjectionMatrix();
  }

  private frame = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    this.tick(true);
  };

  private tick(render: boolean) {
    const now = performance.now();
    const dt = Math.min(0.06, (now - this.last) / 1000);
    this.last = now;
    if (this.loading) {
      this.emit(dt);
      return;
    }
    const net = this.opts.net;
    if (this.paused && !net) {
      if (render) this.draw();
      return;
    }
    this.grace = Math.max(0, this.grace - dt);
    if (this.phase === "intro") this.updateIntro();
    else if (this.phase === "play") {
      this.updatePlayer(dt);
      this.updateRevive(dt);
    } else if (this.phase === "screamer") this.updateScreamer(dt);
    else if (this.phase === "down") this.updateDown(dt);
    else if (this.phase === "spectate") this.updateSpectator(dt);

    // the monster and the match clock wait until the cutscene is over
    if (this.isHost && !this.won && this.phase !== "intro") {
      this.time += dt;
      this.ai!.update(
        dt,
        this.allStates(),
        this.doorsOpen,
        (id) => this.setDoor(id, true),
        (victim) => {
          if (victim === this.selfId) this.takeHit();
          else net?.sendTo(victim, { t: "hit" });
        },
      );
      this.monsterState = this.ai!.state;
    }

    // dead-connection watchdog (a closed tab does not always close the channel)
    if (net && !this.isHost && this.snapSilence >= 0) {
      this.snapSilence += dt;
      if (this.snapSilence > 12) {
        this.snapSilence = -1;
        this.opts.onDisconnect("Связь с хостом потеряна.");
        return;
      }
    }
    if (net && this.isHost)
      for (const [id, r] of this.remotes) {
        if (!r.seen) continue;
        r.silence += dt;
        if (r.silence > 15) net.onLeave(id);
      }

    // network out
    // paced by the clock, not by frames: 20 updates per second at any frame rate
    if (net && now >= this.netAt - 2) {
      this.netAt = Math.max(this.netAt + NET_STEP, now);
      if (this.isHost)
        net.broadcast({
          t: "snap",
          players: this.allStates(),
          monster: this.monsterState,
          doors: this.doorsOpen.map((d) => (d ? "1" : "0")).join(""),
          taken: [...this.taken],
          keys: this.keys,
          won: this.won,
          time: this.time,
        });
      else net.send({ t: "state", state: this.selfState() });
    }

    // monster
    const m = this.monster.root;
    const ms = this.monsterState;
    const a = this.isHost ? 1 : Math.min(1, dt * 10);
    m.position.x += (ms.x - m.position.x) * a;
    m.position.z += (ms.z - m.position.z) * a;
    m.rotation.y += Math.atan2(Math.sin(ms.yaw - m.rotation.y), Math.cos(ms.yaw - m.rotation.y)) * a;
    this.monster.update(dt, this.won ? "idle" : ms.anim);

    for (const [id, r] of this.remotes) {
      const s = r.state;
      const b = Math.min(1, dt * 12);
      r.x += (s.x - r.x) * b;
      r.z += (s.z - r.z) * b;
      r.yaw += Math.atan2(Math.sin(s.yaw - r.yaw), Math.cos(s.yaw - r.yaw)) * b;
      r.actor.root.position.set(r.x, 0, r.z);
      r.actor.root.rotation.y = r.yaw + Math.PI;
      const hidden = s.locker >= 0 || (r.seen && !s.alive && !s.down) || (this.phase === "spectate" && id === this.watchId);
      r.actor.update(dt, s.move, s.light, s.pitch, hidden, s.down);
    }

    const dist = Math.hypot(ms.x - this.pos.x, ms.z - this.pos.z);
    if (this.phase === "play" || this.phase === "down") {
      // the Crying One disturbs the flashlight
      let power = this.lightOn && this.locker < 0 ? 1 : 0;
      if (power && dist < 6 && Math.random() < 0.08 + (6 - dist) * 0.07) power = Math.random() * 0.25;
      if (power && this.battery < 15) power *= 0.55 + Math.random() * 0.2;
      // dim the beam in front of a close obstacle so that it does not burn a white blot into it
      this.glare += (this.clearance() - this.glare) * Math.min(1, dt * 8);
      this.flashlight.intensity = 30 * power * this.glare;
      // eyes adapt to the dark inside a locker
      this.renderer.toneMappingExposure = this.locker >= 0 ? 2.8 : 1.15;
      this.cone.visible = this.dust.visible = power > 0.2;
      const moveAnim = ms.anim === "run" ? 2 : ms.anim === "walk" ? 1 : 0;
      this.audio.update(dist, this.move, moveAnim, this.boost > 0);
    } else if (this.phase === "spectate") {
      this.audio.update(dist, 0, ms.anim === "run" ? 2 : ms.anim === "walk" ? 1 : 0, false);
    } else if (this.phase === "intro") {
      this.flashlight.intensity = 22;
      this.cone.visible = this.dust.visible = false;
    } else if (this.phase !== "screamer") {
      this.flashlight.intensity = this.phase === "won" ? 20 : 0;
      this.cone.visible = this.dust.visible = false;
    }
    (this.cone.material as THREE.ShaderMaterial).uniforms.time.value = now / 1000;
    this.dust.rotation.z = now / 26000;

    this.world.update(dt, this.camera.position, this.doorsOpen);
    this.findInteraction();
    if (this.phase !== "screamer") this.hurt = Math.max(0, this.hurt - dt * 0.9);
    this.toastT -= dt;
    this.emit(dt, dist);

    if (render) this.draw();
  }

  private draw() {
    if (this.grade) {
      const u = this.grade.uniforms;
      u.time.value = performance.now() / 1000;
      u.hurt.value = this.hurt * 0.8;
      u.fear.value = Math.max(0, 1 - Math.hypot(this.monsterState.x - this.pos.x, this.monsterState.z - this.pos.z) / 9);
      this.composer!.render();
    } else this.renderer.render(this.scene, this.camera);
  }

  private emit(dt: number, dist = 99) {
    this.hudT -= dt;
    if (this.hudT > 0) return;
    this.hudT = 0.08;
    this.opts.onHud({
      loading: this.loading,
      hp: Math.max(0, this.hp),
      battery: this.battery,
      keys: this.keys,
      energy: this.boost,
      light: this.lightOn,
      prompt: this.prompt,
      toast: this.toastT > 0 ? this.toast : "",
      note: this.note,
      hidden: this.locker >= 0,
      danger: Math.max(0, Math.min(1, (14 - dist) / 12)),
      hurt: this.hurt,
      phase: this.phase,
      introShot: this.introShot(),
      time: this.time,
      locked: document.pointerLockElement === this.el,
      revive: !this.reviveId ? -1 : this.reviving ? Math.min(1, this.reviving.t / REVIVE_TIME) : 0,
      reviveName: this.reviveId ? this.nameOf(this.reviveId) : "",
      downLeft: this.phase === "down" ? Math.ceil(this.downT) : 0,
      watching: this.phase === "spectate" && this.watchId ? this.nameOf(this.watchId) : "",
      team: [...this.remotes.entries()].map(([id, r]) => ({
        name: this.nameOf(id),
        status: !r.seen || r.state.alive ? "up" : r.state.down ? "down" : "dead",
      })),
    });
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ticker?.terminate();
    this.cleanup.forEach((f) => f());
    if (document.pointerLockElement === this.el) document.exitPointerLock();
    this.audio.dispose();
    this.composer?.dispose();
    this.scene.traverse((o) => {
      const l = o as THREE.SpotLight;
      if (l.isSpotLight) l.dispose();
    });
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.el.remove();
  }

}
