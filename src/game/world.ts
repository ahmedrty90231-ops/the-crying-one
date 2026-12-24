import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  CELL, DOOR_W, EXIT, FURNITURE, GH, GW, LAMPS, LOCKERS, ROOMS, SPOTS, TABLE_H, WALL_H, WALL_T, WALLS,
  doorInfo, type Furn,
} from "./map";
import { createTextures, textSprite, type PBR } from "./textures";
import { createEnergyCan } from "./assets";
import type { ItemSpawn } from "./types";

type V3 = [number, number, number];

/** Collects geometry per material and merges it into a few draw calls. */
class Batch {
  private map = new Map<THREE.Material, THREE.BufferGeometry[]>();

  add(mat: THREE.Material, geo: THREE.BufferGeometry, pos: V3, rot?: V3, parent?: THREE.Matrix4, worldUV = 0) {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(...pos),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...(rot ?? [0, 0, 0]))),
      new THREE.Vector3(1, 1, 1),
    );
    if (parent) m.premultiply(parent);
    geo.applyMatrix4(m);
    if (worldUV) projectUV(geo, worldUV);
    let list = this.map.get(mat);
    if (!list) this.map.set(mat, (list = []));
    list.push(geo);
  }

  box(mat: THREE.Material, size: V3, pos: V3, parent?: THREE.Matrix4, rot?: V3, uv = 1.6) {
    this.add(mat, new THREE.BoxGeometry(...size), pos, rot, parent, uv);
  }

  cyl(mat: THREE.Material, r: number, h: number, pos: V3, parent?: THREE.Matrix4, rot?: V3) {
    this.add(mat, new THREE.CylinderGeometry(r, r, h, 8), pos, rot, parent);
  }

  build(scene: THREE.Object3D, cast = true) {
    for (const [mat, list] of this.map) {
      const merged = mergeGeometries(list, false);
      list.forEach((g) => g.dispose());
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = cast;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      scene.add(mesh);
    }
    this.map.clear();
  }
}

/** World-space box mapping so textures stay continuous. */
function projectUV(geo: THREE.BufferGeometry, scale: number) {
  const p = geo.attributes.position,
    n = geo.attributes.normal,
    uv = geo.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)),
      ay = Math.abs(n.getY(i)),
      az = Math.abs(n.getZ(i));
    if (ax >= ay && ax >= az) uv.setXY(i, p.getZ(i) / scale, p.getY(i) / scale);
    else if (ay >= az) uv.setXY(i, p.getX(i) / scale, p.getZ(i) / scale);
    else uv.setXY(i, p.getX(i) / scale, p.getY(i) / scale);
  }
}

export function makeCone(length: number, angle: number, strength: number) {
  const geo = new THREE.CylinderGeometry(0.035, Math.tan(angle) * length, length, 32, 1, true);
  geo.translate(0, -length / 2, 0);
  geo.rotateX(Math.PI / 2); // apex at origin, opening towards -Z
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: { strength: { value: strength }, len: { value: length }, time: { value: 0 } },
    vertexShader: `
      varying vec3 vN; varying vec3 vV; varying vec3 vP;
      void main(){
        vP = position;
        vec4 mv = modelViewMatrix * vec4(position,1.0);
        vN = normalize(normalMatrix * normal);
        vV = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float strength; uniform float len; uniform float time;
      varying vec3 vN; varying vec3 vV; varying vec3 vP;
      void main(){
        float d = clamp(-vP.z/len, 0.0, 1.0);
        float edge = pow(abs(dot(normalize(vN), normalize(vV))), 2.0);
        float dust = 0.85 + 0.15*sin(vP.x*9.0+time*0.7)*sin(vP.y*11.0-time*0.5)*sin(vP.z*3.0+time);
        float a = strength * pow(1.0-d, 1.8) * smoothstep(0.02, 0.16, d) * edge * dust;
        a *= smoothstep(0.1, 1.2, length(vV));
        gl_FragColor = vec4(vec3(1.0,0.93,0.8), a);
      }`,
  });
  const cone = new THREE.Mesh(geo, mat);
  cone.renderOrder = 5;
  return cone;
}

function glowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,255,255,0.9)");
  grad.addColorStop(0.3, "rgba(255,255,255,0.25)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function decalTexture(seed: number) {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d")!;
  let s = seed * 997 + 13;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  g.fillStyle = "rgba(52,4,3,0.85)";
  for (let i = 0; i < 70; i++) {
    const a = r() * Math.PI * 2,
      d = r() ** 2 * 110;
    g.beginPath();
    g.ellipse(128 + Math.cos(a) * d, 128 + Math.sin(a) * d, r() * 26 * (1 - d / 140) + 2, r() * 14 * (1 - d / 140) + 2, a, 0, 7);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export interface Door {
  pivot: THREE.Group;
  angle: number;
  openAngle: number;
}

export interface WorldItem {
  spawn: ItemSpawn;
  obj: THREE.Group;
  pos: THREE.Vector3;
}

export class World {
  scene: THREE.Scene;
  doors: Door[] = [];
  items: WorldItem[] = [];
  private lamps: { x: number; z: number; mode: number; mat: THREE.MeshStandardMaterial; level: number; phase: number }[] = [];
  private pool: THREE.PointLight[] = [];
  private poolTimer = 0;
  private assigned: number[] = [];
  private keyLeds: THREE.MeshStandardMaterial[] = [];
  private glow = glowTexture();
  private t = 0;

  constructor(scene: THREE.Scene, ultra: boolean) {
    this.scene = scene;
    const tex = createTextures(ultra);
    const pbr = (t: PBR, extra: THREE.MeshStandardMaterialParameters = {}) =>
      new THREE.MeshStandardMaterial({ ...t, roughness: 1, ...extra });

    const floorMat = pbr(tex.floor, { metalness: 0.12, normalScale: new THREE.Vector2(0.8, 0.8) });
    const wallTex = tex.wall;
    const wallMat = pbr(wallTex);
    const brickMat = pbr(tex.brick);
    const ceilMat = pbr(tex.ceiling);
    const rustMat = pbr(tex.rust, { metalness: 0.45 });
    const woodMat = pbr(tex.wood);
    const doorMat = pbr(tex.door, { metalness: 0, normalScale: new THREE.Vector2(0.5, 0.5) });
    const handleMat = new THREE.MeshStandardMaterial({ color: 0x5d6163, roughness: 0.75, metalness: 0.2 });
    const clothMat = pbr(tex.cloth);
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.6, metalness: 0.5 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x6b7072, roughness: 0.35, metalness: 0.8 });
    const paperMat = new THREE.MeshStandardMaterial({ color: 0xb9ae93, roughness: 0.9 });
    const redLed = new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff1a0a, emissiveIntensity: 2.5 });
    const boxMat = new THREE.MeshStandardMaterial({ color: 0x5a4630, roughness: 0.95 });
    const basementFloor = pbr(tex.floor, { color: 0x4a443c, metalness: 0.1 });

    const batch = new Batch();
    const W = GW * CELL,
      H = GH * CELL;

    /* floor & ceiling */
    batch.add(floorMat, new THREE.PlaneGeometry(W, H), [W / 2, 0, H / 2], [-Math.PI / 2, 0, 0], undefined, 2.4);
    batch.add(ceilMat, new THREE.PlaneGeometry(W, H), [W / 2, WALL_H, H / 2], [Math.PI / 2, 0, 0], undefined, 2.4);
    const power = ROOMS.find((r) => r.id === "power")!;
    batch.add(
      basementFloor,
      new THREE.PlaneGeometry(power.w * CELL, power.h * CELL),
      [(power.x + power.w / 2) * CELL, 0.006, (power.z + power.h / 2) * CELL],
      [-Math.PI / 2, 0, 0],
      undefined,
      2,
    );

    /* walls: each half takes the look of the room it faces */
    const matFor = (region: number) => (region > 0 && ROOMS[region - 1].style === "basement" ? brickMat : wallMat);
    const t = WALL_T / 2;
    for (const w of WALLS) {
      const sides = [w.a >= 0 ? w.a : w.b, w.b >= 0 ? w.b : w.a];
      sides.forEach((region, k) => {
        const off = (k ? 1 : -1) * (t / 2);
        const seg = (from: number, to: number, y0: number, y1: number) => {
          const mid = (from + to) / 2;
          const size: V3 = w.alongX ? [to - from, y1 - y0, t] : [t, y1 - y0, to - from];
          const pos: V3 = w.alongX ? [w.x + mid, (y0 + y1) / 2, w.z + off] : [w.x + off, (y0 + y1) / 2, w.z + mid];
          batch.box(matFor(region), size, pos, undefined, undefined, WALL_H);
        };
        const h = w.len / 2;
        if (w.kind === "full") seg(-h - t, h + t, 0, WALL_H);
        else if (w.kind === "door") {
          seg(-h - t, -DOOR_W / 2, 0, WALL_H);
          seg(DOOR_W / 2, h + t, 0, WALL_H);
          seg(-DOOR_W / 2, DOOR_W / 2, 2.36, WALL_H);
        } else {
          seg(-h - t, h + t, 2.9, WALL_H);
          seg(-h - t, -h + 0.1, 0, 2.9);
          seg(h - 0.1, h + t, 0, 2.9);
        }
      });
    }

    /* doors */
    for (const d of doorInfo) {
      const pivot = new THREE.Group();
      pivot.position.set(d.x - (d.alongX ? DOOR_W / 2 : 0), 0, d.z - (d.alongX ? 0 : DOOR_W / 2));
      const leaf = new Batch();
      const along = (a: number, y: number, o = 0): V3 => (d.alongX ? [a, y, o] : [o, y, a]);
      const size = (l: number, h: number, th: number): V3 => (d.alongX ? [l, h, th] : [th, h, l]);
      const w = DOOR_W - 0.04;
      // slab with a narrow barred window
      leaf.box(doorMat, size(w, 1.5, 0.07), along(w / 2, 0.76));
      leaf.box(doorMat, size(w, 0.35, 0.07), along(w / 2, 2.155));
      leaf.box(doorMat, size(0.55, 0.47, 0.07), along(0.275, 1.745));
      leaf.box(doorMat, size(0.55, 0.47, 0.07), along(w - 0.275, 1.745));
      for (let k = 0; k < 3; k++) leaf.box(darkMat, size(0.022, 0.47, 0.03), along(0.65 + k * 0.08, 1.745));
      for (const o of [-0.07, 0.07]) {
        leaf.box(handleMat, size(0.16, 0.035, 0.03), along(w - 0.16, 1.05, o));
        leaf.box(darkMat, size(w - 0.1, 0.16, 0.012), along(w / 2, 0.16, o * 0.55));
      }
      leaf.build(pivot);
      this.scene.add(pivot);
      const openAngle = (d.side === "s" || d.side === "w" ? 1 : -1) * 1.72;
      this.doors.push({ pivot, angle: 0, openAngle });

      // frame + room sign
      for (const s of [-1, 1])
        batch.box(darkMat, size(0.09, 2.4, WALL_T + 0.05), [
          d.x + (d.alongX ? (s * (DOOR_W + 0.06)) / 2 : 0), 1.2, d.z + (d.alongX ? 0 : (s * (DOOR_W + 0.06)) / 2),
        ]);
      const room = ROOMS.find((r) => d.i >= r.x && d.i < r.x + r.w && d.j >= r.z && d.j < r.z + r.h);
      if (room) {
        const sign = new THREE.Mesh(
          new THREE.PlaneGeometry(1.1, 0.27),
          new THREE.MeshStandardMaterial({
            map: textSprite(room.name.toUpperCase(), { color: "#1b1c18", bg: "#9d9a86" }),
            roughness: 0.6,
          }),
        );
        const dir = d.side === "n" ? [0, -1] : d.side === "s" ? [0, 1] : d.side === "w" ? [-1, 0] : [1, 0];
        const off = WALL_T / 2 + 0.01;
        sign.position.set(d.x + dir[0] * off, 2.6, d.z + dir[1] * off);
        sign.rotation.y = Math.atan2(dir[0], dir[1]);
        this.scene.add(sign);
      }
    }

    this.buildExit(batch, doorMat, darkMat, steelMat);

    /* furniture */
    const mats = { rustMat, woodMat, clothMat, darkMat, steelMat, paperMat, redLed, boxMat };
    FURNITURE.forEach((f, i) => this.furniture(batch, f, mats, i));
    for (const s of SPOTS) {
      const p = matrix(s.x, s.z, s.rot);
      batch.box(woodMat, [0.95, 0.06, 0.65], [0, TABLE_H - 0.03, 0], p);
      batch.box(woodMat, [0.86, 0.14, 0.02], [0, TABLE_H - 0.13, 0.24], p);
      for (const x of [-0.42, 0.42])
        for (const z of [-0.27, 0.27]) batch.box(darkMat, [0.05, TABLE_H - 0.06, 0.05], [x, (TABLE_H - 0.06) / 2, z], p);
    }

    /* lockers with see-through grille */
    for (const l of LOCKERS) {
      const p = matrix(l.x, l.z, l.rot);
      batch.box(doorMat, [0.8, 2.1, 0.03], [0, 1.05, -0.36], p);
      for (const x of [-0.39, 0.39]) batch.box(doorMat, [0.03, 2.1, 0.74], [x, 1.05, 0], p);
      batch.box(doorMat, [0.82, 0.04, 0.76], [0, 2.11, 0], p);
      batch.box(doorMat, [0.8, 0.06, 0.74], [0, 0.03, 0], p);
      batch.box(doorMat, [0.74, 1.3, 0.03], [0, 0.71, 0.36], p);
      batch.box(doorMat, [0.74, 0.34, 0.03], [0, 1.93, 0.36], p);
      for (const x of [-0.32, 0.32]) batch.box(doorMat, [0.11, 0.42, 0.03], [x, 1.56, 0.36], p);
      for (let k = 0; k < 6; k++) batch.box(darkMat, [0.54, 0.022, 0.035], [0, 1.38 + k * 0.072, 0.36], p, [0.35, 0, 0]);
      batch.box(steelMat, [0.035, 0.14, 0.035], [0.26, 1.1, 0.39], p);
    }

    /* pipes along corridors */
    for (const [z, x0, x1] of [[4, 0, GW], [10, 0, GW]] as const) {
      for (const [dz, r] of [[0.25, 0.07], [0.46, 0.045]] as const)
        batch.cyl(rustMat, r, (x1 - x0) * CELL, [((x0 + x1) / 2) * CELL, WALL_H - 0.14, z * CELL + dz], undefined, [0, 0, Math.PI / 2]);
    }
    for (const x of [4, 14, 9]) batch.cyl(rustMat, 0.06, 5 * CELL, [x * CELL + 0.3, WALL_H - 0.14, 7.5 * CELL], undefined, [Math.PI / 2, 0, 0]);
    for (let k = 0; k < 4; k++) batch.cyl(rustMat, 0.08, 4 * CELL, [0.5 + k * 0.28, WALL_H - 0.3, 13 * CELL], undefined, [Math.PI / 2, 0, 0]);

    /* litter */
    let s = 5;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let k = 0; k < 140; k++) {
      const x = rnd() * W,
        z = rnd() * H;
      batch.add(paperMat, new THREE.PlaneGeometry(0.21, 0.29), [x, 0.012 + rnd() * 0.004, z], [-Math.PI / 2, 0, rnd() * 6]);
    }
    batch.build(scene);

    /* blood */
    const decals = [1, 2, 3].map(
      (n) =>
        new THREE.MeshStandardMaterial({ map: decalTexture(n), transparent: true, depthWrite: false, roughness: 0.25, polygonOffset: true, polygonOffsetFactor: -2 }),
    );
    for (const [i, j, size, k] of [
      [1.3, 2.2, 1.8, 0], [10.6, 4.5, 1.2, 1], [12, 7.4, 2.2, 2], [4.5, 9, 1.4, 0], [16.6, 8, 1.6, 1], [9.4, 12.9, 1.5, 2], [2, 13, 2, 0], [13.4, 1.6, 1.7, 1],
    ]) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), decals[k]);
      m.rotation.set(-Math.PI / 2, 0, i * j);
      m.position.set(i * CELL, 0.016, j * CELL);
      m.receiveShadow = true;
      scene.add(m);
    }
    // writing on the wall of the lobby corridor
    const writing = new THREE.Mesh(
      new THREE.PlaneGeometry(2.4, 0.6),
      new THREE.MeshStandardMaterial({
        map: textSprite("НЕ СВЕТИ ЕЙ В ЛИЦО", { color: "#5c0804", font: "bold 50px 'Comic Sans MS', cursive" }),
        transparent: true,
        roughness: 0.3,
      }),
    );
    writing.position.set(7.5 * CELL, 1.7, 4 * CELL + WALL_T / 2 + 0.01);
    scene.add(writing);

    /* lamps */
    for (const l of LAMPS) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x222222,
        emissive: l.mode === 2 ? 0xff1c10 : 0xbfe8d4,
        emissiveIntensity: 1,
      });
      const fixture = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.06, 0.22), mat);
      fixture.position.set(l.x, WALL_H - 0.04, l.z);
      scene.add(fixture);
      this.lamps.push({ ...l, mat, level: 1, phase: Math.random() * 100 });
    }
    for (let i = 0; i < (ultra ? 8 : 4); i++) {
      const light = new THREE.PointLight(0xbfe8d4, 0, 8.5, 1.6);
      scene.add(light);
      this.pool.push(light);
    }
  }

  private buildExit(batch: Batch, leaf: THREE.Material, dark: THREE.Material, steel: THREE.Material) {
    const x = (EXIT.i + 0.5) * CELL,
      gz = GH * CELL;
    for (const s of [-1, 1]) {
      const cx = x + s * 0.6;
      batch.box(leaf, [1.18, 2.9, 0.14], [cx, 1.45, gz]);
      for (const y of [0.45, 1.45, 2.45]) batch.box(dark, [1.08, 0.1, 0.05], [cx, y, gz - 0.09]);
      batch.box(steel, [0.06, 0.5, 0.08], [x + s * 0.12, 1.2, gz - 0.12]);
    }
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(1.3, 0.34),
      new THREE.MeshBasicMaterial({ map: textSprite("ВЫХОД  ⇩", { color: "#b8ffd0", bg: "#0c5a2c" }) }),
    );
    sign.position.set(x, 3.08, gz - WALL_T / 2 - 0.02);
    sign.rotation.y = Math.PI;
    this.scene.add(sign);
    const green = new THREE.PointLight(0x2bff7a, 2.2, 5, 1.5);
    green.position.set(x, 2.7, gz - 0.7);
    this.scene.add(green);
    // card reader with 5 LEDs
    batch.box(dark, [0.5, 0.2, 0.06], [x - 1.45, 1.5, gz - 0.14]);
    for (let k = 0; k < 5; k++) {
      const mat = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xff2010, emissiveIntensity: 1.6 });
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.02), mat);
      led.position.set(x - 1.29 - k * 0.08, 1.5, gz - 0.18);
      this.scene.add(led);
      this.keyLeds.push(mat);
    }
  }

  private furniture(
    b: Batch,
    f: Furn,
    m: Record<"rustMat" | "woodMat" | "clothMat" | "darkMat" | "steelMat" | "paperMat" | "redLed" | "boxMat", THREE.Material>,
    seed: number,
  ) {
    const p = matrix(f.x, f.z, f.rot);
    const legs = (w: number, d: number, h: number, mat: THREE.Material = m.steelMat) => {
      for (const x of [-w / 2, w / 2]) for (const z of [-d / 2, d / 2]) b.cyl(mat, 0.025, h, [x, h / 2, z], p);
    };
    switch (f.kind) {
      case "bed": {
        legs(1.9, 0.82, 0.42, m.rustMat);
        b.box(m.rustMat, [1.98, 0.08, 0.9], [0, 0.42, 0], p);
        b.box(m.clothMat, [1.88, 0.16, 0.84], [0, 0.54, 0], p);
        b.box(m.clothMat, [0.42, 0.11, 0.62], [-0.68, 0.67, 0], p, [0, (seed % 3) * 0.14 - 0.14, 0]);
        if (seed % 2) b.box(m.clothMat, [1.05, 0.05, 0.9], [0.4, 0.645, 0.02], p, [0, 0.04, 0.01]);
        for (const x of [-0.99, 0.99]) {
          const h = x < 0 ? 1.15 : 0.9;
          for (const z of [-0.43, 0.43]) b.cyl(m.rustMat, 0.028, h, [x, h / 2, z], p);
          b.cyl(m.rustMat, 0.025, 0.86, [x, h, 0], p, [Math.PI / 2, 0, 0]);
          for (let k = -2; k <= 2; k++) b.cyl(m.rustMat, 0.012, h - 0.45, [x, (h + 0.45) / 2, k * 0.15], p);
        }
        if (seed % 3 === 0) {
          b.cyl(m.steelMat, 0.018, 1.8, [-0.9, 0.9, 0.55], p);
          b.cyl(m.steelMat, 0.012, 0.3, [-0.9, 1.8, 0.55], p, [0, 0, Math.PI / 2]);
          b.box(m.paperMat, [0.12, 0.2, 0.05], [-0.78, 1.66, 0.55], p);
        }
        break;
      }
      case "gurney": {
        legs(1.55, 0.6, 0.78);
        b.box(m.steelMat, [1.82, 0.05, 0.74], [0, 0.8, 0], p);
        b.box(m.steelMat, [1.6, 0.03, 0.64], [0, 0.3, 0], p);
        if (seed % 2) {
          b.add(m.clothMat, new THREE.CapsuleGeometry(0.19, 1.05, 4, 10), [0.08, 0.93, 0], [0, 0, Math.PI / 2], p);
          b.add(m.clothMat, new THREE.SphereGeometry(0.15, 12, 8), [-0.68, 0.94, 0], undefined, p);
        }
        break;
      }
      case "cabinet": {
        b.box(m.rustMat, [0.85, 1.85, 0.45], [0, 0.93, 0], p);
        b.box(m.darkMat, [0.012, 1.7, 0.01], [0, 0.95, 0.23], p);
        for (const x of [-0.08, 0.08]) b.box(m.steelMat, [0.025, 0.14, 0.03], [x, 1.05, 0.24], p);
        for (let k = 0; k < 3; k++) b.box(m.steelMat, [0.08, 0.18 + k * 0.03, 0.08], [-0.25 + k * 0.22, 1.96 + k * 0.015, 0], p);
        break;
      }
      case "shelf": {
        for (const x of [-0.78, 0.78]) for (const z of [-0.2, 0.2]) b.box(m.darkMat, [0.04, 2.1, 0.04], [x, 1.05, z], p);
        for (let level = 0; level < 4; level++) {
          const y = 0.12 + level * 0.6;
          b.box(m.rustMat, [1.6, 0.035, 0.45], [0, y, 0], p);
          if (level === 3) continue;
          let x = -0.66;
          for (let k = 0; x < 0.66; k++) {
            const h = 0.18 + (((seed + level * 3 + k * 5) % 7) / 7) * 0.24;
            const w = 0.1 + (((seed + k * 3 + level) % 5) / 5) * 0.2;
            if ((seed + k + level) % 4) b.box((k + level) % 3 ? m.boxMat : m.paperMat, [w, h, 0.34], [x + w / 2, y + h / 2 + 0.02, 0], p);
            x += w + 0.06;
          }
        }
        break;
      }
      case "panel": {
        b.box(m.rustMat, [1.0, 1.3, 0.25], [0, 1.4, 0], p);
        b.box(m.darkMat, [0.8, 0.5, 0.03], [0, 1.6, 0.13], p);
        for (let k = 0; k < 6; k++) b.box(m.steelMat, [0.06, 0.16, 0.05], [-0.3 + k * 0.12, 1.55, 0.16], p);
        for (let k = 0; k < 3; k++) b.box(m.redLed, [0.04, 0.04, 0.02], [-0.3 + k * 0.1, 1.93, 0.14], p);
        for (let k = 0; k < 4; k++) b.cyl(m.darkMat, 0.025, 1.3, [-0.35 + k * 0.23, 2.65, 0], p);
        break;
      }
      case "chair": {
        legs(0.38, 0.38, 0.45);
        b.box(m.woodMat, [0.46, 0.05, 0.46], [0, 0.47, 0], p);
        b.box(m.woodMat, [0.46, 0.4, 0.04], [0, 0.82, -0.22], p);
        break;
      }
      case "bench": {
        legs(1.45, 0.34, 0.44);
        b.box(m.woodMat, [1.6, 0.07, 0.46], [0, 0.46, 0], p);
        b.box(m.woodMat, [1.6, 0.3, 0.05], [0, 0.85, -0.22], p, [-0.08, 0, 0]);
        break;
      }
      case "wheelchair": {
        for (const x of [-0.31, 0.31]) {
          b.add(m.darkMat, new THREE.TorusGeometry(0.29, 0.03, 8, 20), [x, 0.32, -0.08], [0, Math.PI / 2, 0], p);
          b.add(m.darkMat, new THREE.TorusGeometry(0.09, 0.025, 6, 12), [x * 0.75, 0.11, 0.3], [0, Math.PI / 2, 0], p);
          b.cyl(m.steelMat, 0.018, 0.62, [x * 0.85, 0.78, -0.24], p);
          b.box(m.steelMat, [0.05, 0.04, 0.4], [x * 0.85, 0.68, 0], p);
        }
        b.box(m.darkMat, [0.5, 0.05, 0.45], [0, 0.5, 0], p);
        b.box(m.darkMat, [0.5, 0.45, 0.04], [0, 0.82, -0.23], p);
        break;
      }
      case "desk":
        break;
    }
  }

  spawnItems(items: ItemSpawn[]) {
    for (const spawn of items) {
      const s = SPOTS[spawn.spot];
      const obj = new THREE.Group();
      obj.position.set(s.x, TABLE_H, s.z);
      obj.rotation.y = s.rot + ((spawn.id % 5) - 2) * 0.3;
      let glow = 0xffffff;
      if (spawn.kind === "key") {
        glow = 0x40ff90;
        const card = new THREE.Mesh(
          new THREE.BoxGeometry(0.2, 0.012, 0.13),
          new THREE.MeshStandardMaterial({ color: 0x8fa398, emissive: 0x08401f, roughness: 0.3 }),
        );
        card.position.y = 0.012;
        const stripe = new THREE.Mesh(
          new THREE.BoxGeometry(0.2, 0.004, 0.035),
          new THREE.MeshStandardMaterial({ color: 0x103018, emissive: 0x22ff77, emissiveIntensity: 1.4 }),
        );
        stripe.position.set(0, 0.02, -0.025);
        obj.add(card, stripe);
      } else if (spawn.kind === "battery") {
        glow = 0xffb340;
        for (const x of [-0.035, 0.035]) {
          const cell = new THREE.Mesh(
            new THREE.CylinderGeometry(0.027, 0.027, 0.13, 12),
            new THREE.MeshStandardMaterial({ color: 0xb57a16, emissive: 0x3a2200, metalness: 0.6, roughness: 0.35 }),
          );
          cell.rotation.x = Math.PI / 2;
          cell.position.set(x, 0.028, 0);
          const tip = new THREE.Mesh(
            new THREE.CylinderGeometry(0.01, 0.01, 0.016, 8),
            new THREE.MeshStandardMaterial({ color: 0xcccccc, metalness: 1, roughness: 0.2 }),
          );
          tip.rotation.x = Math.PI / 2;
          tip.position.set(x, 0.028, 0.072);
          obj.add(cell, tip);
        }
      } else if (spawn.kind === "energy") {
        glow = 0xffee44;
        obj.add(createEnergyCan());
      } else {
        glow = 0xaaccff;
        const paper = new THREE.Mesh(
          new THREE.PlaneGeometry(0.21, 0.29),
          new THREE.MeshStandardMaterial({ color: 0xd9cfae, emissive: 0x1c1a14, roughness: 0.9, side: THREE.DoubleSide }),
        );
        paper.rotation.x = -Math.PI / 2;
        paper.position.y = 0.006;
        obj.add(paper);
      }
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: this.glow, color: glow, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      sprite.scale.setScalar(0.42);
      sprite.position.y = 0.08;
      obj.add(sprite);
      this.scene.add(obj);
      this.items.push({ spawn, obj, pos: new THREE.Vector3(s.x, TABLE_H + 0.06, s.z) });
    }
  }

  setKeys(n: number) {
    this.keyLeds.forEach((m, i) => m.emissive.setHex(i < n ? 0x20ff60 : 0xff2010));
  }

  update(dt: number, cam: THREE.Vector3, doorsOpen: boolean[]) {
    this.t += dt;
    this.doors.forEach((d, i) => {
      const target = doorsOpen[i] ? d.openAngle : 0;
      // eased, heavy swing
      const diff = target - d.angle;
      if (Math.abs(diff) > 0.001) {
        const speed = Math.min(1.9, 0.25 + Math.abs(diff) * 2.2);
        d.angle += Math.sign(diff) * Math.min(Math.abs(diff), speed * dt);
        d.pivot.rotation.y = d.angle;
      }
    });

    for (const l of this.lamps) {
      const t = this.t + l.phase;
      let level = 1;
      if (l.mode === 1) {
        const burst = Math.sin(t * 0.9) + Math.sin(t * 2.3) > 0.9;
        level = burst ? (Math.sin(t * 43) * Math.sin(t * 17.3) > 0 ? 1 : 0.04) : 0.85;
      } else if (l.mode === 2) level = 0.65 + Math.sin(t * 2) * 0.35;
      else level = Math.sin(t * 0.31) > 0.96 && Math.sin(t * 29) > 0 ? 0.15 : 0.7;
      l.level = level;
      l.mat.emissiveIntensity = level * (l.mode === 2 ? 2 : 1.3);
    }

    // a fixed pool of real lights follows the nearest fixtures
    this.poolTimer -= dt;
    if (this.poolTimer <= 0) {
      this.poolTimer = 0.3;
      this.assigned = this.lamps
        .map((l, i) => [Math.hypot(l.x - cam.x, l.z - cam.z), i])
        .sort((a, b) => a[0] - b[0])
        .slice(0, this.pool.length)
        .map((a) => a[1]);
    }
    this.pool.forEach((light, i) => {
      const l = this.lamps[this.assigned[i]];
      if (!l) return;
      light.position.set(l.x, WALL_H - 0.35, l.z);
      light.color.setHex(l.mode === 2 ? 0xff2a18 : 0xa9d6c4);
      light.intensity = l.level * (l.mode === 2 ? 4.5 : 5);
    });

    for (const it of this.items) {
      const s = it.obj.children[it.obj.children.length - 1] as THREE.Sprite;
      s.material.opacity = 0.14 + Math.sin(this.t * 2.5 + it.spawn.id) * 0.07;
    }
  }
}

function matrix(x: number, z: number, rot: number) {
  return new THREE.Matrix4().makeRotationY(rot).setPosition(x, 0, z);
}
