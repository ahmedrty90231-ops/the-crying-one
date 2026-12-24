/**
 * Abandoned hospital layout on a grid. Cells are CELL×CELL metres.
 * Walls live on cell edges between different regions.
 * +Z is "south" (towards the exit gate).
 */
export const CELL = 2.6;
export const GW = 19;
export const GH = 15;
export const WALL_H = 3.3;
export const WALL_T = 0.22;
export const DOOR_W = 1.5;

export type Side = "n" | "s" | "w" | "e";

export interface Room {
  id: string;
  name: string;
  x: number;
  z: number;
  w: number;
  h: number;
  style: "ward" | "staff" | "procedure" | "basement" | "archive" | "morgue";
}

export const ROOMS: Room[] = [
  { id: "w1", name: "Палата №1", x: 0, z: 0, w: 4, h: 4, style: "ward" },
  { id: "w2", name: "Палата №2", x: 4, z: 0, w: 4, h: 4, style: "ward" },
  { id: "staff", name: "Ординаторская", x: 8, z: 0, w: 4, h: 4, style: "staff" },
  { id: "proc", name: "Процедурная", x: 12, z: 0, w: 3, h: 4, style: "procedure" },
  { id: "w3", name: "Палата №3", x: 15, z: 0, w: 4, h: 4, style: "ward" },
  { id: "w4", name: "Палата №4", x: 0, z: 5, w: 4, h: 5, style: "ward" },
  { id: "w5", name: "Палата №5", x: 5, z: 5, w: 4, h: 5, style: "ward" },
  { id: "morgue", name: "Морг", x: 10, z: 5, w: 4, h: 5, style: "morgue" },
  { id: "w6", name: "Палата №6", x: 15, z: 5, w: 4, h: 5, style: "ward" },
  { id: "power", name: "Щитовая (подвал)", x: 0, z: 11, w: 4, h: 4, style: "basement" },
  { id: "reg", name: "Регистратура", x: 4, z: 11, w: 3, h: 4, style: "staff" },
  { id: "arch", name: "Архив", x: 12, z: 11, w: 3, h: 4, style: "archive" },
  { id: "w8", name: "Изолятор", x: 15, z: 11, w: 4, h: 4, style: "ward" },
];

const HALLS: [number, number, number, number][] = [
  [0, 4, 19, 1], // north corridor
  [0, 10, 19, 1], // south corridor
  [4, 5, 1, 5], // west spine
  [14, 5, 1, 5], // east spine
  [9, 5, 1, 5], // central connector
  [7, 11, 5, 4], // lobby
];

/** region index per cell: 0 = hall, 1.. = ROOMS index + 1 */
export const REGION: number[] = new Array(GW * GH).fill(-1);
for (const [x, z, w, h] of HALLS)
  for (let j = z; j < z + h; j++)
    for (let i = x; i < x + w; i++) REGION[j * GW + i] = 0;
ROOMS.forEach((r, k) => {
  for (let j = r.z; j < r.z + r.h; j++)
    for (let i = r.x; i < r.x + r.w; i++) REGION[j * GW + i] = k + 1;
});

export const regionAt = (i: number, j: number) =>
  i < 0 || j < 0 || i >= GW || j >= GH ? -1 : REGION[j * GW + i];

export interface DoorDef {
  id: number;
  i: number;
  j: number;
  side: Side;
}

const D = (i: number, j: number, side: Side) => ({ i, j, side });

export const DOORS: DoorDef[] = [
  D(1, 3, "s"),
  D(6, 3, "s"),
  D(9, 3, "s"),
  D(13, 3, "s"),
  D(17, 3, "s"),
  D(2, 5, "n"),
  D(3, 8, "e"),
  D(6, 5, "n"),
  D(5, 8, "w"),
  D(10, 7, "w"),
  D(13, 6, "e"),
  D(17, 5, "n"),
  D(16, 9, "s"),
  D(2, 11, "n"),
  D(5, 11, "n"),
  D(13, 11, "n"),
  D(17, 11, "n"),
].map((d, id) => ({ ...d, id }));

/** The main gate on the south wall of the lobby */
export const EXIT = { i: 9, j: 14, side: "s" as Side };

const DIR: Record<Side, [number, number]> = {
  n: [0, -1],
  s: [0, 1],
  w: [-1, 0],
  e: [1, 0],
};

export const cellCenter = (i: number, j: number) => ({
  x: (i + 0.5) * CELL,
  z: (j + 0.5) * CELL,
});
export const cellOf = (x: number, z: number) => ({
  i: Math.max(0, Math.min(GW - 1, Math.floor(x / CELL))),
  j: Math.max(0, Math.min(GH - 1, Math.floor(z / CELL))),
});

export const roomAt = (x: number, z: number) => {
  const r = regionAt(Math.floor(x / CELL), Math.floor(z / CELL));
  return r > 0 ? ROOMS[r - 1] : null;
};

/* ---------------- edges ---------------- */

/** Key of an edge: "v,i,j" = vertical edge at x=i*CELL; "h,i,j" = horizontal at z=j*CELL */
function edgeKey(i: number, j: number, side: Side) {
  if (side === "w") return `v,${i},${j}`;
  if (side === "e") return `v,${i + 1},${j}`;
  if (side === "n") return `h,${i},${j}`;
  return `h,${i},${j + 1}`;
}

const doorByEdge = new Map(DOORS.map((d) => [edgeKey(d.i, d.j, d.side), d.id]));

export interface Box {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export interface WallSeg {
  /** centre */
  x: number;
  z: number;
  len: number;
  /** true when the wall runs along X */
  alongX: boolean;
  /** region on the negative / positive side */
  a: number;
  b: number;
  kind: "full" | "door" | "gate";
  door: number;
}

export const WALLS: WallSeg[] = [];
const solidEdges = new Set<string>();

function addEdge(vertical: boolean, i: number, j: number) {
  const a = vertical ? regionAt(i - 1, j) : regionAt(i, j - 1);
  const b = regionAt(i, j);
  if (a === b) return;
  const key = `${vertical ? "v" : "h"},${i},${j}`;
  const door = doorByEdge.get(key) ?? -1;
  const gate = key === edgeKey(EXIT.i, EXIT.j, EXIT.side);
  WALLS.push({
    x: vertical ? i * CELL : (i + 0.5) * CELL,
    z: vertical ? (j + 0.5) * CELL : j * CELL,
    len: CELL,
    alongX: !vertical,
    a,
    b,
    kind: gate ? "gate" : door >= 0 ? "door" : "full",
    door,
  });
  if (door < 0) solidEdges.add(key);
}
for (let j = 0; j < GH; j++) for (let i = 0; i <= GW; i++) addEdge(true, i, j);
for (let j = 0; j <= GH; j++) for (let i = 0; i < GW; i++) addEdge(false, i, j);

/** Static collision boxes of the walls (doorway jambs included) */
export const WALL_BOXES: Box[] = [];
for (const w of WALLS) {
  const t = WALL_T / 2;
  const push = (from: number, to: number) => {
    WALL_BOXES.push(
      w.alongX
        ? { x0: w.x + from, x1: w.x + to, z0: w.z - t, z1: w.z + t }
        : { x0: w.x - t, x1: w.x + t, z0: w.z + from, z1: w.z + to },
    );
  };
  const h = w.len / 2;
  if (w.kind === "door") {
    push(-h - t, -DOOR_W / 2);
    push(DOOR_W / 2, h + t);
  } else push(-h - t, h + t);
}

export const doorInfo = DOORS.map((d) => {
  const [dx, dz] = DIR[d.side];
  const c = cellCenter(d.i, d.j);
  const x = c.x + (dx * CELL) / 2;
  const z = c.z + (dz * CELL) / 2;
  const alongX = dz !== 0;
  const t = 0.09;
  const box: Box = alongX
    ? { x0: x - DOOR_W / 2, x1: x + DOOR_W / 2, z0: z - t, z1: z + t }
    : { x0: x - t, x1: x + t, z0: z - DOOR_W / 2, z1: z + DOOR_W / 2 };
  return { ...d, x, z, alongX, box };
});

/**
 * Closed door as the monster sees it: thicker than the leaf, so that her hair,
 * arms and forward lean never poke through it.
 */
export const MONSTER_DOOR_PAD = 0.3;
export const monsterDoorBox = (d: (typeof doorInfo)[number]): Box => {
  const px = d.alongX ? 0 : MONSTER_DOOR_PAD;
  const pz = d.alongX ? MONSTER_DOOR_PAD : 0;
  return { x0: d.box.x0 - px, x1: d.box.x1 + px, z0: d.box.z0 - pz, z1: d.box.z1 + pz };
};

/* ---------------- furniture ---------------- */

export type FurnKind =
  | "bed"
  | "desk"
  | "cabinet"
  | "shelf"
  | "gurney"
  | "panel"
  | "chair"
  | "bench"
  | "wheelchair";

export interface Furn {
  kind: FurnKind;
  x: number;
  z: number;
  /** rotation around Y; local +Z points into the room */
  rot: number;
}

/**
 * Place an object against a wall of a cell. `off` slides it along the wall,
 * `depth` is how far its centre sits from the wall.
 */
function against(i: number, j: number, side: Side, off: number, depth: number) {
  const c = cellCenter(i, j);
  const [dx, dz] = DIR[side];
  const inset = CELL / 2 - WALL_T / 2 - depth;
  return {
    x: c.x + dx * inset + (dz !== 0 ? off : 0),
    z: c.z + dz * inset + (dx !== 0 ? off : 0),
    rot: side === "n" ? 0 : side === "s" ? Math.PI : side === "w" ? Math.PI / 2 : -Math.PI / 2,
  };
}

const F = (kind: FurnKind, i: number, j: number, side: Side, off = 0, depth = 0.45): Furn => ({
  kind,
  ...against(i, j, side, off, depth),
});

export const FURNITURE: Furn[] = [
  // ward 1
  F("bed", 0, 0, "w", 0.2),
  F("bed", 0, 2, "w"),
  F("bed", 3, 1, "e"),
  F("chair", 2, 0, "n", 0, 0.35),
  // ward 2
  F("bed", 4, 1, "w"),
  F("bed", 7, 0, "e"),
  F("bed", 7, 2, "e"),
  F("wheelchair", 4, 3, "w", 0, 0.45),
  // staff room
  F("shelf", 8, 0, "n", 0, 0.3),
  F("shelf", 9, 0, "n", 0, 0.3),
  F("bench", 11, 2, "e", 0, 0.35),
  F("chair", 9, 2, "w", 0, 0.4),
  // procedure
  F("cabinet", 12, 0, "n", -0.4, 0.3),
  F("cabinet", 12, 0, "n", 0.55, 0.3),
  F("gurney", 14, 1, "e"),
  F("cabinet", 14, 3, "e", 0, 0.3),
  // ward 3
  F("bed", 15, 1, "w"),
  F("bed", 18, 0, "e", 0.2),
  F("bed", 18, 2, "e"),
  F("wheelchair", 16, 0, "n", 0, 0.45),
  // ward 4
  F("bed", 0, 5, "w"),
  F("bed", 0, 7, "w"),
  F("bed", 0, 9, "w"),
  F("bed", 3, 6, "e"),
  // ward 5
  F("bed", 8, 5, "e"),
  F("bed", 8, 7, "e"),
  F("bed", 5, 6, "w"),
  F("bed", 7, 9, "s", 0, 0.5),
  // morgue
  F("gurney", 10, 6, "w", 0, 0.45),
  F("gurney", 13, 9, "e"),
  F("cabinet", 11, 5, "n", 0, 0.3),
  F("cabinet", 12, 5, "n", 0, 0.3),
  F("gurney", 13, 8, "e"),
  // ward 6
  F("bed", 15, 5, "w"),
  F("bed", 15, 7, "w"),
  F("bed", 18, 8, "e"),
  F("bed", 18, 6, "e"),
  // power room
  F("panel", 0, 12, "w", 0, 0.2),
  F("panel", 0, 13, "w", 0, 0.2),
  F("panel", 1, 14, "s", 0, 0.2),
  F("shelf", 3, 14, "s", 0, 0.3),
  // registry
  F("shelf", 4, 13, "w", 0, 0.3),
  F("shelf", 4, 14, "w", 0, 0.3),
  F("chair", 6, 12, "e", 0, 0.4),
  // lobby
  F("bench", 7, 12, "w", 0, 0.35),
  F("bench", 11, 12, "e", 0, 0.35),
  F("wheelchair", 7, 14, "s", -0.3, 0.5),
  // archive
  F("shelf", 12, 12, "w", 0, 0.3),
  F("shelf", 12, 13, "w", 0, 0.3),
  F("shelf", 14, 13, "e", 0, 0.3),
  F("shelf", 14, 12, "e", 0, 0.3),
  // isolation
  F("bed", 15, 13, "w"),
  F("bed", 18, 12, "e"),
  F("gurney", 16, 14, "s"),
  // corridors
  F("gurney", 7, 4, "s", 0.3, 0.4),
  F("wheelchair", 16, 4, "n", 0, 0.45),
  F("bench", 1, 10, "s", 0, 0.3),
  F("bench", 16, 10, "s", 0, 0.3),
];

/** 20 possible item locations, each a small table */
export const SPOTS: Furn[] = [
  F("desk", 1, 0, "n"),
  F("desk", 0, 3, "w"),
  F("desk", 5, 0, "n"),
  F("desk", 10, 0, "n", 0.3),
  F("desk", 8, 2, "w"),
  F("desk", 14, 0, "n"),
  F("desk", 17, 0, "n"),
  F("desk", 1, 9, "s"),
  F("desk", 0, 6, "w"),
  F("desk", 6, 9, "s"),
  F("desk", 8, 9, "e"),
  F("desk", 10, 9, "s"),
  F("desk", 18, 9, "e"),
  F("desk", 16, 5, "n"),
  F("desk", 1, 11, "n"),
  F("desk", 5, 14, "s"),
  F("desk", 13, 14, "s"),
  F("desk", 18, 14, "e"),
  F("desk", 7, 11, "w"),
  F("desk", 0, 4, "w", 0, 0.4),
];

export const TABLE_H = 0.78;

export interface LockerDef {
  id: number;
  x: number;
  z: number;
  rot: number;
}

export const LOCKERS: LockerDef[] = [
  against(3, 0, "n", 0, 0.38),
  against(4, 0, "n", -0.3, 0.38),
  against(11, 3, "e", -0.3, 0.38),
  against(18, 3, "e", -0.2, 0.38),
  against(2, 9, "s", 0, 0.38),
  against(5, 5, "w", 0, 0.38),
  against(10, 5, "w", 0, 0.38),
  against(15, 9, "w", 0, 0.38),
  against(3, 12, "e", 0, 0.38),
  against(12, 14, "s", 0, 0.38),
  against(12, 4, "n", 0, 0.38),
  against(2, 4, "n", 0, 0.38),
  against(12, 10, "s", 0, 0.38),
].map((l, id) => ({ id, ...l }));

const FOOTPRINT: Record<FurnKind, [number, number]> = {
  bed: [0.86, 2.0],
  desk: [0.95, 0.65],
  cabinet: [0.85, 0.45],
  shelf: [1.6, 0.45],
  gurney: [0.75, 1.85],
  panel: [1.1, 0.3],
  chair: [0.5, 0.5],
  bench: [1.6, 0.5],
  wheelchair: [0.7, 0.8],
};

/** Beds and gurneys lie along the wall */
function footprint(f: Furn) {
  let [w, d] = FOOTPRINT[f.kind];
  if (f.kind === "bed" || f.kind === "gurney") [w, d] = [d, w];
  if (Math.abs(Math.sin(f.rot)) > 0.5) [w, d] = [d, w];
  return { x0: f.x - w / 2, x1: f.x + w / 2, z0: f.z - d / 2, z1: f.z + d / 2 };
}

export const PROP_BOXES: Box[] = [
  ...FURNITURE.map(footprint),
  ...SPOTS.map(footprint),
  ...LOCKERS.map((l) => ({ x0: l.x - 0.42, x1: l.x + 0.42, z0: l.z - 0.42, z1: l.z + 0.42 })),
];

/** Ceiling lamps: [cellX, cellZ, mode] mode 0 steady-dim, 1 flicker, 2 red */
export const LAMPS = (
  [
    [1, 4, 1],
    [7, 4, 0],
    [13, 4, 1],
    [17, 4, 0],
    [4, 7, 0],
    [9, 7, 1],
    [14, 7, 0],
    [2, 10, 0],
    [9, 10, 1],
    [16, 10, 1],
    [9, 13, 0],
    [1, 1, 1],
    [9.5, 1.5, 0],
    [17, 2, 1],
    [11.5, 7, 2],
    [1.5, 12.5, 2],
    [6.5, 7, 1],
    [1.5, 7, 0],
    [16.5, 7, 1],
    [16.5, 12.5, 2],
  ] as [number, number, number][]
).map(([i, j, mode]) => ({ x: (i + 0.5) * CELL, z: (j + 0.5) * CELL, mode }));

export const PLAYER_SPAWNS = [
  [9, 12],
  [8, 12],
  [10, 12],
  [8, 13],
  [10, 13],
  [9, 11],
].map(([i, j]) => cellCenter(i, j));

export const MONSTER_SPAWN = cellCenter(1, 1);

export const PATROL_POINTS = [
  [1, 1], [6, 2], [10, 2], [13, 2], [17, 1], [0, 4], [9, 4], [18, 4],
  [2, 7], [7, 7], [12, 7], [17, 7], [0, 10], [4, 8], [14, 8], [18, 10],
  [1, 13], [5, 12], [9, 12], [13, 12], [17, 13], [9, 7],
].map(([i, j]) => cellCenter(i, j));

/* ---------------- collision & sight ---------------- */

export function resolveCircle(
  p: { x: number; z: number },
  r: number,
  boxes: Box[],
) {
  for (let pass = 0; pass < 2; pass++)
    for (const b of boxes) {
      const cx = Math.max(b.x0, Math.min(p.x, b.x1));
      const cz = Math.max(b.z0, Math.min(p.z, b.z1));
      const dx = p.x - cx;
      const dz = p.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        p.x = cx + (dx / d) * r;
        p.z = cz + (dz / d) * r;
      } else {
        const left = p.x - b.x0,
          right = b.x1 - p.x,
          top = p.z - b.z0,
          bot = b.z1 - p.z;
        const m = Math.min(left, right, top, bot);
        if (m === left) p.x = b.x0 - r;
        else if (m === right) p.x = b.x1 + r;
        else if (m === top) p.z = b.z0 - r;
        else p.z = b.z1 + r;
      }
    }
}

export function segHitsBox(ax: number, az: number, bx: number, bz: number, b: Box) {
  let t0 = 0,
    t1 = 1;
  const dx = bx - ax,
    dz = bz - az;
  for (const [p, q] of [
    [-dx, ax - b.x0],
    [dx, b.x1 - ax],
    [-dz, az - b.z0],
    [dz, b.z1 - az],
  ]) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
      if (t0 > t1) return false;
    }
  }
  return true;
}

export function lineOfSight(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  doorsOpen: boolean[],
) {
  for (const b of WALL_BOXES) if (segHitsBox(ax, az, bx, bz, b)) return false;
  for (const d of doorInfo)
    if (!doorsOpen[d.id] && segHitsBox(ax, az, bx, bz, d.box)) return false;
  return true;
}

/** Straight walk is possible for a body of the given radius */
export function canWalk(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  doorsOpen: boolean[],
  r: number,
) {
  const len = Math.hypot(bx - ax, bz - az) || 1;
  const ox = (-(bz - az) / len) * r,
    oz = ((bx - ax) / len) * r;
  for (const s of [-1, 1]) {
    const x0 = ax + ox * s,
      z0 = az + oz * s,
      x1 = bx + ox * s,
      z1 = bz + oz * s;
    if (!lineOfSight(x0, z0, x1, z1, doorsOpen)) return false;
    for (const b of PROP_BOXES) if (segHitsBox(x0, z0, x1, z1, b)) return false;
  }
  return true;
}

/** A* over cells. Doors are passable (the monster opens them). */
export function findPath(fx: number, fz: number, tx: number, tz: number) {
  const s = cellOf(fx, fz);
  const t = cellOf(tx, tz);
  const start = s.j * GW + s.i;
  const goal = t.j * GW + t.i;
  if (REGION[goal] < 0) return [];
  const came = new Map<number, number>([[start, start]]);
  const queue = [start];
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    if (cur === goal) break;
    const i = cur % GW,
      j = Math.floor(cur / GW);
    for (const side of ["n", "s", "w", "e"] as Side[]) {
      const [dx, dz] = DIR[side];
      const ni = i + dx,
        nj = j + dz;
      if (regionAt(ni, nj) < 0 || solidEdges.has(edgeKey(i, j, side))) continue;
      const n = nj * GW + ni;
      if (came.has(n)) continue;
      came.set(n, cur);
      queue.push(n);
    }
  }
  if (!came.has(goal)) return [];
  const path: { x: number; z: number; door: number }[] = [];
  for (let c = goal; c !== start; c = came.get(c)!) {
    const p = came.get(c)!;
    const pi = p % GW,
      pj = Math.floor(p / GW),
      ci = c % GW,
      cj = Math.floor(c / GW);
    const side: Side = ci > pi ? "e" : ci < pi ? "w" : cj > pj ? "s" : "n";
    const door = doorByEdge.get(edgeKey(pi, pj, side)) ?? -1;
    path.unshift({ ...cellCenter(ci, cj), door: -1 });
    if (door >= 0) {
      // approach the doorway straight
      path.unshift({ x: doorInfo[door].x, z: doorInfo[door].z, door });
      path.unshift({ ...cellCenter(pi, pj), door: -1 });
    }
  }
  return path;
}
