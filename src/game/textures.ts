import * as THREE from "three";

/** Procedural PBR texture sets drawn on canvases: albedo, roughness, normal. */

function rng(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

/** Tileable value noise */
function noise(size: number, seed: number, cells: number) {
  const r = rng(seed);
  const g = Array.from({ length: cells * cells }, r);
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells,
        fy = (y / size) * cells;
      const ix = Math.floor(fx),
        iy = Math.floor(fy);
      let tx = fx - ix,
        ty = fy - iy;
      tx = tx * tx * (3 - 2 * tx);
      ty = ty * ty * (3 - 2 * ty);
      const v = (i: number, j: number) => g[(j % cells) * cells + (i % cells)];
      out[y * size + x] =
        (v(ix, iy) * (1 - tx) + v(ix + 1, iy) * tx) * (1 - ty) +
        (v(ix, iy + 1) * (1 - tx) + v(ix + 1, iy + 1) * tx) * ty;
    }
  return out;
}

function fbm(size: number, seed: number, base = 4, oct = 4) {
  const out = new Float32Array(size * size);
  let amp = 0.5,
    total = 0;
  for (let o = 0; o < oct; o++) {
    const n = noise(size, seed + o * 31, base << o);
    for (let i = 0; i < out.length; i++) out[i] += n[i] * amp;
    total += amp;
    amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

export interface PBR {
  map: THREE.Texture;
  roughnessMap: THREE.Texture;
  normalMap: THREE.Texture;
}

type Pixel = {
  r: number;
  g: number;
  b: number;
  rough: number;
  h: number;
};

function build(
  size: number,
  strength: number,
  fn: (x: number, y: number, i: number, out: Pixel) => void,
): PBR {
  const make = () => {
    const c = document.createElement("canvas");
    c.width = c.height = size;
    const ctx = c.getContext("2d")!;
    return { c, ctx, img: ctx.createImageData(size, size) };
  };
  const col = make(),
    rough = make(),
    norm = make();
  const height = new Float32Array(size * size);
  const p: Pixel = { r: 0, g: 0, b: 0, rough: 1, h: 0 };
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      fn(x / size, y / size, i, p);
      col.img.data.set([p.r, p.g, p.b, 255], i * 4);
      const rv = p.rough * 255;
      rough.img.data.set([rv, rv, rv, 255], i * 4);
      height[i] = p.h;
    }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const h = (i: number, j: number) =>
        height[((j + size) % size) * size + ((i + size) % size)];
      const dx = (h(x - 1, y) - h(x + 1, y)) * strength;
      const dy = (h(x, y + 1) - h(x, y - 1)) * strength;
      const l = Math.hypot(dx, dy, 1);
      norm.img.data.set(
        [(dx / l) * 127 + 128, (dy / l) * 127 + 128, (1 / l) * 127 + 128, 255],
        (y * size + x) * 4,
      );
    }
  const tex = (o: ReturnType<typeof make>, srgb = false) => {
    o.ctx.putImageData(o.img, 0, 0);
    const t = new THREE.CanvasTexture(o.c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  return { map: tex(col, true), roughnessMap: tex(rough), normalMap: tex(norm) };
}

const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const step = (a: number, b: number, v: number) => clamp((v - a) / (b - a));

export function createTextures(ultra: boolean) {
  const S = ultra ? 512 : 256;
  const a = fbm(S, 11, 4, 5);
  const b = fbm(S, 97, 3, 4);
  const c = fbm(S, 233, 16, 3);
  const d = fbm(S, 571, 5, 5);

  /** Wet ceramic floor tiles with puddles. UV 1 = 2.4 m */
  const floor = build(S, 2.2, (x, y, i, p) => {
    const n = 6;
    const tx = (x * n) % 1,
      ty = (y * n) % 1;
    const tile = Math.floor(x * n) * 7 + Math.floor(y * n) * 13;
    const grout = Math.min(tx, ty, 1 - tx, 1 - ty) < 0.025 ? 1 : 0;
    const crack =
      Math.abs(d[i] - 0.5) < 0.006 && (tile % 5 === 0 || tile % 11 === 0) ? 1 : 0;
    const check = (Math.floor(x * n) + Math.floor(y * n)) % 2;
    const dirt = step(0.42, 0.75, a[i]);
    const puddle = step(0.56, 0.62, b[i]);
    const base = (check ? 128 : 92) + ((tile % 9) - 4) * 4 + (c[i] - 0.5) * 30;
    let v = base * (1 - dirt * 0.55);
    if (grout) v = 28;
    if (crack) v *= 0.35;
    const wet = 1 - puddle * 0.5;
    p.r = v * wet * (1 + dirt * 0.08);
    p.g = v * wet * 0.98;
    p.b = v * wet * (0.92 - dirt * 0.1);
    p.rough = puddle > 0.5 ? 0.05 : clamp(0.32 + dirt * 0.45 + grout * 0.4 - puddle * 0.3);
    p.h = puddle > 0.5 ? 0.5 : grout || crack ? 0 : 0.5 + (c[i] - 0.5) * 0.1;
  });

  /** Peeling hospital wall. UV covers 3.3 m vertically; v=0 is the floor */
  const wall = build(S, 3.5, (x, y, i, p) => {
    const v = 1 - y; // height 0..1
    const peel = step(0.6, 0.612, a[i] * 0.75 + d[i] * 0.25 + (c[i] - 0.5) * 0.12);
    const green = v < 0.42;
    const stripe = v >= 0.42 && v < 0.445;
    let r = green ? 82 : 158,
      g = green ? 112 : 154,
      bl = green ? 100 : 136;
    if (stripe) [r, g, bl] = [70, 52, 40];
    const grime = step(0.45, 0.8, b[i]) * 0.5 + step(0.22, 0, v) * 0.5;
    const drip = step(0.62, 0.8, d[((Math.floor(y * S * 0.08) * S + Math.floor(x * S)) % (S * S))]) * step(0.35, 1, v);
    const k = (1 - grime * 0.65 - drip * 0.3) * (0.9 + (c[i] - 0.5) * 0.35);
    r *= k;
    g *= k;
    bl *= k * 0.95;
    if (peel > 0.5) {
      const pl = 92 + (c[i] - 0.5) * 80;
      r = pl * 1.02;
      g = pl * 0.9;
      bl = pl * 0.78;
    }
    p.r = r;
    p.g = g;
    p.b = bl;
    p.rough = clamp(0.62 + grime * 0.3 + peel * 0.3 - drip * 0.3);
    p.h = 0.6 - peel * 0.35 + (c[i] - 0.5) * (0.05 + peel * 0.3);
  });

  const ceiling = build(S, 2, (x, y, i, p) => {
    const tx = (x * 4) % 1,
      ty = (y * 4) % 1;
    const seam = Math.min(tx, ty, 1 - tx, 1 - ty) < 0.02;
    const stain = step(0.55, 0.72, b[i]);
    const v = seam ? 30 : 118 + (c[i] - 0.5) * 50;
    p.r = v * (1 - stain * 0.35);
    p.g = v * (1 - stain * 0.48);
    p.b = v * (1 - stain * 0.6);
    p.rough = 0.95;
    p.h = seam ? 0 : 0.5 + (c[i] - 0.5) * 0.2;
  });

  /** Rusty painted metal */
  const rust = build(S, 2.5, (_x, _y, i, p) => {
    const rs = step(0.47, 0.6, a[i] * 0.6 + d[i] * 0.4 + (c[i] - 0.5) * 0.25);
    const n = (c[i] - 0.5) * 60;
    p.r = 74 * (1 - rs) + (112 + n) * rs + n * 0.2;
    p.g = 84 * (1 - rs) + (56 + n * 0.6) * rs + n * 0.2;
    p.b = 82 * (1 - rs) + (30 + n * 0.3) * rs + n * 0.2;
    p.rough = 0.38 + rs * 0.55;
    p.h = 0.5 - rs * 0.1 + (c[i] - 0.5) * rs * 0.5;
  });

  /** Matte painted door: no rust and no gloss, so the flashlight leaves no orange hotspot */
  const door = build(S, 1.2, (_x, _y, i, p) => {
    const grime = step(0.45, 0.8, b[i]);
    const chip = step(0.64, 0.66, a[i] * 0.6 + d[i] * 0.4);
    const v = (1 - grime * 0.3 - chip * 0.35) * (1 + (c[i] - 0.5) * 0.18);
    p.r = 56 * v;
    p.g = 66 * v;
    p.b = 68 * v;
    p.rough = 0.92 + grime * 0.08;
    p.h = 0.5 - chip * 0.08 + (c[i] - 0.5) * 0.06;
  });

  const wood = build(S, 1.5, (x, y, i, p) => {
    const grain = Math.sin((x * 22 + a[i] * 6) * Math.PI) * 0.5 + 0.5;
    const plank = (y * 4) % 1 < 0.015;
    const v = plank ? 0.3 : 0.65 + grain * 0.2 + (c[i] - 0.5) * 0.3 - step(0.55, 0.75, b[i]) * 0.25;
    p.r = 112 * v;
    p.g = 76 * v;
    p.b = 50 * v;
    p.rough = 0.55 + (1 - grain) * 0.2;
    p.h = plank ? 0 : 0.5 + grain * 0.06;
  });

  const brick = build(S, 4, (x, y, i, p) => {
    const row = Math.floor(y * 12);
    const bx = (x * 5 + (row % 2) * 0.5) % 1;
    const by = (y * 12) % 1;
    const mortar = bx < 0.04 || by < 0.1;
    const damp = step(0.45, 0.7, b[i]);
    const k = (1 - damp * 0.5) * (0.85 + (c[i] - 0.5) * 0.6 + ((row * 7 + Math.floor(x * 5)) % 5) * 0.04);
    p.r = (mortar ? 92 : 112) * k;
    p.g = (mortar ? 88 : 58) * k;
    p.b = (mortar ? 80 : 46) * k;
    p.rough = 0.92 - damp * 0.55;
    p.h = mortar ? 0.2 : 0.6 + (c[i] - 0.5) * 0.3;
  });

  const cloth = build(S, 1.5, (x, y, i, p) => {
    const stain = step(0.5, 0.66, a[i]);
    const blood = step(0.66, 0.69, d[i]);
    const v = 150 + (c[i] - 0.5) * 30 + Math.sin(x * S * 1.6) * 3 + Math.sin(y * S * 1.6) * 3;
    p.r = v * (1 - stain * 0.25) * (1 - blood * 0.45);
    p.g = v * (1 - stain * 0.35) * (1 - blood * 0.85);
    p.b = v * (1 - stain * 0.5) * (1 - blood * 0.85);
    p.rough = 0.95 - blood * 0.4;
    p.h = 0.5 + (a[i] - 0.5) * 0.8;
  });

  return { floor, wall, ceiling, rust, door, wood, brick, cloth };
}

export type Textures = ReturnType<typeof createTextures>;

export function textSprite(
  text: string,
  opts: { color?: string; bg?: string; w?: number; h?: number; font?: string } = {},
) {
  const c = document.createElement("canvas");
  c.width = opts.w ?? 512;
  c.height = opts.h ?? 128;
  const g = c.getContext("2d")!;
  if (opts.bg) {
    g.fillStyle = opts.bg;
    g.fillRect(0, 0, c.width, c.height);
  }
  g.fillStyle = opts.color ?? "#fff";
  g.font = opts.font ?? "bold 62px Oswald, Arial, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, c.width / 2, c.height / 2, c.width - 20);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
