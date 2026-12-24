import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { Gender, MonsterAnim } from "./types";
import { textSprite } from "./textures";

/** GLB loading with a procedural fallback for every model. */

const loader = new GLTFLoader();
const cache = new Map<string, Promise<GLTF | null>>();

export function loadModel(name: string): Promise<GLTF | null> {
  let p = cache.get(name);
  if (!p) {
    // "flashligh.glb" is accepted too (a common typo in exports)
    const files = name === "flashlight" ? ["flashlight", "flashligh"] : [name];
    p = (async () => {
      for (const f of files) {
        try {
          return await loader.loadAsync(`/models/${f}.glb`);
        } catch {
          /* try next, then fall back */
        }
      }
      console.warn(`[assets] /models/${name}.glb не найден — используется процедурная модель`);
      return null;
    })();
    cache.set(name, p);
  }
  return p;
}

export const preloadModels = () =>
  Promise.all(["monster", "male", "female", "flashlight", "energy"].map(loadModel));

const std = (color: number, roughness = 0.8, metalness = 0) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness });

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}

/** Fit a model so that its size along `axis` equals `size` and it is centred. */
function fitProp(obj: THREE.Object3D, axis: "x" | "y" | "z", size: number) {
  const holder = new THREE.Group();
  holder.add(obj);
  holder.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(holder, true);
  const s = size / (box.getSize(new THREE.Vector3())[axis] || 1);
  const c = box.getCenter(new THREE.Vector3());
  holder.scale.setScalar(s);
  holder.position.copy(c).multiplyScalar(-s);
  const out = new THREE.Group();
  out.add(holder);
  return out;
}

/* ---------------- props ---------------- */

/**
 * The first person flashlight sits right next to its own SpotLight, so it is
 * shaded with a matcap (independent of scene lights) instead of PBR.
 */
function toViewmodel(obj: THREE.Object3D) {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(46, 38, 4, 64, 64, 72);
  grad.addColorStop(0, "#fff6e4");
  grad.addColorStop(0.35, "#a39c92");
  grad.addColorStop(1, "#24242a");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const matcap = new THREE.CanvasTexture(c);
  matcap.colorSpace = THREE.SRGBColorSpace;
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const src = m.material as THREE.MeshStandardMaterial;
    m.material = new THREE.MeshMatcapMaterial({ matcap, map: src.map, normalMap: src.normalMap, color: src.map ? new THREE.Color(0xffffff) : src.color });
    m.castShadow = false;
  });
}

/** Flashlight whose lens points to -Z */
export function createFlashlight(viewmodel = false): THREE.Group {
  const root = new THREE.Group();
  const fb = new THREE.Group();
  const body = mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.18, 12), std(0x1b1c1e, 0.35, 0.8), 0, 0, 0.02);
  const head = mesh(new THREE.CylinderGeometry(0.04, 0.028, 0.07, 14), std(0x25272a, 0.3, 0.8), 0, 0, -0.1);
  body.rotation.x = head.rotation.x = -Math.PI / 2;
  fb.add(body, head);
  root.add(fb);
  if (viewmodel) toViewmodel(fb);
  void loadModel("flashlight").then((g) => {
    if (!g) return;
    const scene = g.scene.clone(true);
    scene.updateMatrixWorld(true);
    let tail: THREE.Object3D | undefined, front: THREE.Object3D | undefined;
    scene.traverse((o) => {
      if (!(o as THREE.Mesh).isMesh) return;
      if (/004/.test(o.name)) tail = o;
      if (/007/.test(o.name)) front = o;
    });
    const pivot = new THREE.Group();
    pivot.add(scene);
    if (tail && front) {
      const center = (o: THREE.Object3D) => new THREE.Box3().setFromObject(o, true).getCenter(new THREE.Vector3());
      const axis = center(front).sub(center(tail)).normalize();
      pivot.quaternion.setFromUnitVectors(axis, new THREE.Vector3(0, 0, -1));
    }
    root.remove(fb);
    if (viewmodel) toViewmodel(pivot);
    root.add(fitProp(pivot, "z", 0.27));
  });
  return root;
}

/** Energy drink can, 17 cm, origin at the bottom */
export function createEnergyCan(): THREE.Group {
  const root = new THREE.Group();
  const fb = mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.17, 16), std(0x14161a, 0.3, 0.8), 0, 0.085, 0);
  const band = mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.05, 16), std(0xd5b319, 0.4, 0.5));
  fb.add(band);
  root.add(fb);
  void loadModel("energy").then((g) => {
    if (!g) return;
    const can = fitProp(g.scene.clone(true), "y", 0.17);
    can.position.y = 0.085;
    root.remove(fb);
    root.add(can);
  });
  return root;
}

/* ---------------- monster ---------------- */

export class MonsterActor {
  root = new THREE.Group();
  private body = new THREE.Group();
  private mixer?: THREE.AnimationMixer;
  private actions: Partial<Record<MonsterAnim, THREE.AnimationAction>> = {};
  private current?: THREE.AnimationAction;
  private t = Math.random() * 10;

  constructor() {
    this.root.add(this.body);
    const fb = this.fallback();
    this.body.add(fb);
    void loadModel("monster").then((g) => {
      if (!g) return;
      const scene = cloneSkinned(g.scene);
      scene.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(scene, true);
      const s = 1.85 / (box.max.y - box.min.y);
      const c = box.getCenter(new THREE.Vector3());
      const fit = new THREE.Group();
      fit.add(scene);
      fit.scale.setScalar(s);
      fit.position.set(-c.x * s, -box.min.y * s, -c.z * s);
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.castShadow = true;
        m.receiveShadow = true;
        m.frustumCulled = false;
        const mat = (m.material as THREE.MeshStandardMaterial).clone();
        mat.color.multiplyScalar(0.72);
        mat.roughness = 0.85;
        mat.metalness = 0;
        m.material = mat;
      });
      this.body.remove(fb);
      this.body.add(fit);
      this.mixer = new THREE.AnimationMixer(scene);
      const find = (re: RegExp) => g.animations.find((a) => re.test(a.name));
      const clips: Record<MonsterAnim, THREE.AnimationClip | undefined> = {
        idle: find(/idle|stand/i),
        walk: find(/patrol|walk/i),
        run: find(/chase|run/i),
        attack: find(/attack|scream|hit/i),
      };
      for (const [k, clip] of Object.entries(clips))
        if (clip) this.actions[k as MonsterAnim] = this.mixer.clipAction(clip);
    });
  }

  private fallback() {
    const g = new THREE.Group();
    const dress = std(0x9b9a94, 0.9);
    const skin = std(0xb8b2a8, 0.6);
    const hair = std(0x050505, 0.7);
    g.add(mesh(new THREE.CylinderGeometry(0.16, 0.38, 1.35, 14), dress, 0, 0.68, 0));
    g.add(mesh(new THREE.SphereGeometry(0.15, 18, 14), skin, 0, 1.68, 0.02));
    g.add(mesh(new THREE.SphereGeometry(0.175, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.55), hair, 0, 1.7, 0));
    g.add(mesh(new THREE.BoxGeometry(0.34, 0.55, 0.06), hair, 0, 1.48, -0.12));
    for (const s of [-1, 1]) {
      const arm = mesh(new THREE.CapsuleGeometry(0.035, 0.75), skin, s * 0.25, 1.05, 0.08);
      arm.rotation.set(-0.15, 0, s * 0.12);
      g.add(arm, mesh(new THREE.SphereGeometry(0.028, 8, 8), hair, s * 0.055, 1.71, 0.15));
      g.add(mesh(new THREE.BoxGeometry(0.06, 0.42, 0.05), hair, s * 0.13, 1.52, 0.1));
    }
    g.add(mesh(new THREE.SphereGeometry(0.04, 10, 8), hair, 0, 1.62, 0.14));
    return g;
  }

  update(dt: number, anim: MonsterAnim) {
    this.t += dt;
    const next = this.actions[anim];
    if (next && next !== this.current) {
      this.current?.fadeOut(0.2);
      next.reset().fadeIn(0.2).play();
      this.current = next;
    }
    this.mixer?.update(dt);
    const t = this.t;
    const speed = anim === "run" ? 13 : anim === "walk" ? 6 : 1.6;
    // unnatural twitching on top of the clips
    const twitch = Math.pow(Math.max(0, Math.sin(t * 2.3)), 24);
    this.body.position.y = Math.abs(Math.sin(t * speed * 0.5)) * (anim === "run" ? 0.07 : 0.025);
    this.body.rotation.z = Math.sin(t * speed * 0.5) * 0.025 + twitch * Math.sin(t * 47) * 0.08;
    this.body.rotation.x = anim === "run" ? 0.17 : anim === "attack" ? 0.24 + Math.sin(t * 31) * 0.04 : 0.03;
  }
}

/* ---------------- survivors ---------------- */

const boneName = (n: string) => n.replace(/_\d+$/, "").replace(/^mixamorig:?/, "");

let femaleTemplate: Promise<THREE.Group | null> | null = null;

/** The female export is a static mesh: bake it to metres and add walk morphs. */
function buildFemale() {
  femaleTemplate ??= loadModel("female").then((g) => {
    if (!g) return null;
    g.scene.updateMatrixWorld(true);
    const parts: THREE.Mesh[] = [];
    const bounds = new THREE.Box3();
    g.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const b = new THREE.Box3().setFromObject(m, true);
      if (b.min.x > 0) return; // stray export accessories far from the body
      parts.push(m);
      bounds.union(b);
    });
    const c = bounds.getCenter(new THREE.Vector3());
    const s = 1.72 / (bounds.max.y - bounds.min.y);
    const out = new THREE.Group();
    const smooth = THREE.MathUtils.smoothstep;
    for (const m of parts) {
      const geo = m.geometry.clone();
      geo.applyMatrix4(m.matrixWorld);
      geo.translate(-c.x, -bounds.min.y, -c.z);
      geo.scale(s, s, s);
      const pos = geo.attributes.position;
      const coat = /manto/i.test(m.name);
      const hair = /hair|eye|tooth|face/i.test(m.name);
      const step = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        let y = pos.getY(i),
          z = pos.getZ(i);
        if (hair) continue;
        // raise the right arm (holding the flashlight)
        const armW = smooth(-x, 0.155, 0.23) * (y < 1.44 && y > 0.6 ? 1 : 0);
        if (armW > 0) {
          const a = -0.62 * armW * smooth(1.44 - y, 0, 0.16);
          const py = y - 1.4;
          y = 1.4 + py * Math.cos(a) - z * Math.sin(a);
          z = py * Math.sin(a) + z * Math.cos(a);
          pos.setXYZ(i, x, y, z);
        }
        const legW = Math.max(0, (0.92 - pos.getY(i)) / 0.92) * (1 - armW) * (coat ? 0.15 : 1);
        const side = THREE.MathUtils.clamp(-x * 16, -1, 1);
        step[i * 3 + 2] = side * legW * 0.34;
        step[i * 3 + 1] = Math.max(0, side) * legW * 0.05;
      }
      geo.morphTargetsRelative = true;
      geo.morphAttributes.position = [new THREE.BufferAttribute(step, 3)];
      geo.computeBoundingSphere();
      const mm = new THREE.Mesh(geo, m.material);
      mm.castShadow = mm.receiveShadow = true;
      mm.frustumCulled = false;
      mm.updateMorphTargets();
      out.add(mm);
    }
    return out;
  });
  return femaleTemplate;
}

export class PlayerActor {
  root = new THREE.Group();
  light = new THREE.SpotLight(0xfff0d8, 0, 16, 0.42, 0.55, 1.4);
  cone: THREE.Mesh;
  private body = new THREE.Group();
  private lamp = new THREE.Group();
  private tag?: THREE.Sprite;
  private woundTag?: THREE.Sprite;
  private bones: Record<string, THREE.Bone> = {};
  private rest = new Map<THREE.Bone, THREE.Quaternion>();
  private morphs: THREE.Mesh[] = [];
  private legs: THREE.Object3D[] = [];
  private phase = 0;
  private weight = 0;

  constructor(gender: Gender, name: string, cone: THREE.Mesh) {
    this.cone = cone;
    this.root.add(this.body, this.lamp);
    this.lamp.position.set(-0.24, 1.1, 0.35);
    const torch = createFlashlight();
    torch.rotation.y = Math.PI; // face +Z
    this.lamp.add(torch, this.light, this.light.target, cone);
    this.light.position.z = 0.15;
    this.light.target.position.z = 4;
    cone.position.z = 0.15;
    cone.rotation.y = Math.PI;
    if (name) {
      this.tag = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: textSprite(name, { color: "#d8ffe0", bg: "rgba(0,0,0,0.55)" }),
          transparent: true,
          depthWrite: false,
        }),
      );
      this.tag.scale.set(0.8, 0.2, 1);
      this.tag.position.y = 2.1;
      this.root.add(this.tag);
      this.woundTag = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: textSprite("РАНЕН", { color: "#ff6a5a", bg: "rgba(0,0,0,0.65)" }),
          transparent: true,
          depthWrite: false,
        }),
      );
      this.woundTag.scale.set(0.8, 0.2, 1);
      this.woundTag.position.y = 0.95;
      this.woundTag.visible = false;
      this.root.add(this.woundTag);
    }
    const fb = this.fallback(gender);
    this.body.add(fb);

    if (gender === "female") {
      void buildFemale().then((tpl) => {
        if (!tpl) return;
        const model = tpl.clone(true);
        model.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) this.morphs.push(o as THREE.Mesh);
        });
        this.body.remove(fb);
        this.legs = [];
        this.body.add(model);
      });
    } else {
      void loadModel("male").then((g) => {
        if (!g) return;
        const scene = cloneSkinned(g.scene);
        scene.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(scene, true);
        const s = 1.82 / (box.max.y - box.min.y);
        const fit = new THREE.Group();
        fit.add(scene);
        fit.scale.setScalar(s);
        fit.position.y = -box.min.y * s;
        scene.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) {
            o.castShadow = o.receiveShadow = true;
            o.frustumCulled = false;
          }
          const b = o as THREE.Bone;
          if (b.isBone) {
            this.bones[boneName(b.name)] = b;
            this.rest.set(b, b.quaternion.clone());
          }
        });
        this.body.remove(fb);
        this.legs = [];
        this.body.add(fit);
      });
    }
  }

  private fallback(gender: Gender) {
    const g = new THREE.Group();
    const top = std(gender === "female" ? 0x6b625a : 0x23282a, 0.85);
    const pants = std(gender === "female" ? 0x141416 : 0x3b3d2b, 0.9);
    const skin = std(0xa87b60, 0.6);
    g.add(mesh(new THREE.CapsuleGeometry(0.2, 0.42), top, 0, 1.22, 0));
    g.add(mesh(new THREE.SphereGeometry(0.13, 16, 12), skin, 0, 1.67, 0));
    g.add(mesh(new THREE.SphereGeometry(0.14, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), std(0x21140c), 0, 1.7, -0.01));
    for (const s of [-1, 1]) {
      const leg = new THREE.Group();
      leg.position.set(s * 0.11, 0.92, 0);
      leg.add(mesh(new THREE.CapsuleGeometry(0.085, 0.72), pants, 0, -0.45, 0));
      g.add(leg, mesh(new THREE.CapsuleGeometry(0.055, 0.55), top, s * 0.27, 1.17, 0));
      this.legs.push(leg);
    }
    return g;
  }

  private pose(name: string, x: number, z = 0) {
    const b = this.bones[name];
    if (!b || !b.parent) return;
    const bodyQ = this.body.getWorldQuaternion(new THREE.Quaternion());
    const parentQ = b.parent.getWorldQuaternion(new THREE.Quaternion());
    const inv = parentQ.clone().invert();
    const q = this.rest.get(b)!.clone();
    for (const [angle, axis] of [
      [z, new THREE.Vector3(0, 0, 1)],
      [x, new THREE.Vector3(1, 0, 0)],
    ] as const) {
      if (!angle) continue;
      const r = new THREE.Quaternion().setFromAxisAngle(axis.applyQuaternion(bodyQ), angle);
      q.premultiply(inv.clone().multiply(r).multiply(parentQ));
    }
    b.quaternion.copy(q);
  }

  update(dt: number, move: number, lightOn: boolean, pitch: number, hidden: boolean, down = false) {
    this.root.visible = !hidden;
    // wounded: the body lies on its back, centred on the player position
    this.body.rotation.x = down ? -Math.PI / 2 : 0;
    this.body.position.z = down ? 0.9 : 0;
    if (this.woundTag) this.woundTag.visible = down;
    if (this.tag) this.tag.position.y = down ? 0.72 : 2.1;
    if (down) {
      move = 0;
      lightOn = false;
    }
    this.phase += dt * (move === 2 ? 11 : 7);
    this.weight = THREE.MathUtils.damp(this.weight, move === 2 ? 1 : move === 1 ? 0.6 : 0, 9, dt);
    const w = this.weight;
    const stride = Math.sin(this.phase) * w;
    this.body.position.y = down ? 0.2 : Math.abs(Math.cos(this.phase)) * w * 0.035;
    this.morphs.forEach((m) => {
      if (m.morphTargetInfluences) m.morphTargetInfluences[0] = stride;
    });
    this.legs.forEach((l, i) => (l.rotation.x = stride * (i ? 0.6 : -0.6)));
    if (this.bones.Hips) {
      this.pose("LeftUpLeg", stride * 0.6);
      this.pose("LeftLeg", Math.max(0, -Math.cos(this.phase)) * w * 0.9);
      this.pose("RightUpLeg", -stride * 0.6);
      this.pose("RightLeg", Math.max(0, Math.cos(this.phase)) * w * 0.9);
      this.pose("LeftArm", -stride * 0.5, -0.6);
      this.pose("LeftForeArm", -0.2 - w * 0.3);
      this.pose("RightArm", -0.35 - pitch * 0.4, 0.55);
      this.pose("RightForeArm", -1.05 - pitch * 0.4);
      const hand = this.bones.RightHand;
      if (hand) {
        hand.updateWorldMatrix(true, false);
        const p = this.root.worldToLocal(hand.getWorldPosition(new THREE.Vector3()));
        this.lamp.position.set(p.x, p.y, p.z + 0.08);
      }
    } else if (this.morphs.length) this.lamp.position.set(-0.24, 0.98, 0.42);
    this.lamp.rotation.x = -pitch;
    this.light.intensity = lightOn ? 30 : 0;
    this.cone.visible = lightOn;
  }

  dispose() {
    this.root.removeFromParent();
    this.tag?.material.map?.dispose();
    this.tag?.material.dispose();
    this.woundTag?.material.map?.dispose();
    this.woundTag?.material.dispose();
    this.light.dispose();
  }
}
