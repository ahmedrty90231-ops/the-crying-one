import {
  DOOR_W, LOCKERS, MONSTER_SPAWN, PATROL_POINTS, PROP_BOXES, WALL_BOXES,
  canWalk, doorInfo, findPath, lineOfSight, monsterDoorBox, resolveCircle, segHitsBox,
} from "./map";
import { DIFFICULTY, type Difficulty, type MonsterAnim, type MonsterState, type PlayerState } from "./types";

type Mode = "patrol" | "investigate" | "chase" | "search";

const BODY = 0.3;
/** she stands in front of a closed door this long before opening it */
export const DOOR_OPEN_DELAY = 1.5;
const BOXES = [...WALL_BOXES, ...PROP_BOXES];

/** Authoritative behaviour of the Crying One; runs on the host only. */
export class MonsterAI {
  x = MONSTER_SPAWN.x;
  z = MONSTER_SPAWN.z;
  yaw = 0;
  anim: MonsterAnim = "idle";
  private mode: Mode = "patrol";
  private goal = { x: MONSTER_SPAWN.x, z: MONSTER_SPAWN.z };
  private path: { x: number; z: number; door: number }[] = [];
  private repath = 0;
  private wait: number;
  private cooldown = 0;
  private attackT = 0;
  private searchT = 0;
  private target = "";
  private seenAgo = 99;
  private knownLocker = -1;
  private doorWait = 0;
  private opening: { id: number; t: number } | null = null;
  private stuck = 0;
  private difficulty: Difficulty;

  constructor(difficulty: Difficulty) {
    this.difficulty = difficulty;
    this.wait = difficulty === "nightmare" ? 8 : 14; // head start for players
  }

  get state(): MonsterState {
    return { x: this.x, z: this.z, yaw: this.yaw, anim: this.anim };
  }

  /** A noise was made somewhere */
  hear(x: number, z: number, radius: number) {
    if (this.mode === "chase" || this.wait > 0) return;
    if (Math.hypot(x - this.x, z - this.z) > radius * DIFFICULTY[this.difficulty].hearing) return;
    this.mode = "investigate";
    this.setGoal(x, z);
  }

  private setGoal(x: number, z: number) {
    if (Math.hypot(x - this.goal.x, z - this.goal.z) > 0.8) this.repath = 0;
    this.goal = { x, z };
  }

  private sense(dt: number, players: PlayerState[], doors: boolean[]) {
    const cfg = DIFFICULTY[this.difficulty];
    let best: PlayerState | null = null;
    let bestD = Infinity;
    for (const p of players) {
      if (!p.alive) continue;
      const dx = p.x - this.x,
        dz = p.z - this.z;
      const d = Math.hypot(dx, dz);
      if (p.locker >= 0) {
        // she only knows the locker if she watched the player climb in
        if (p.id === this.target && this.mode === "chase" && this.seenAgo < 0.35 && d < 5.5) this.knownLocker = p.locker;
        continue;
      }
      const facing = d > 0.01 ? (Math.sin(this.yaw) * dx + Math.cos(this.yaw) * dz) / d : 1;
      const range = cfg.sight * (p.light ? 1.35 : 0.8);
      // light shone into her face
      const look = d > 0.01 ? (-Math.sin(p.yaw) * -dx + -Math.cos(p.yaw) * -dz) / d : 0;
      const dazzled = p.light && d < 13 && look > 0.93 && Math.abs(p.pitch) < 0.45;
      const inView = d < range && (facing > 0.35 || this.mode === "chase");
      if ((inView || dazzled || d < 2.2) && lineOfSight(this.x, this.z, p.x, p.z, doors)) {
        const score = p.id === this.target ? d * 0.7 : d;
        if (score < bestD) {
          best = p;
          bestD = score;
        }
      } else {
        if (p.move === 2) this.hear(p.x, p.z, 12);
        else if (p.move === 1) this.hear(p.x, p.z, 4);
      }
    }
    if (best) {
      this.mode = "chase";
      this.target = best.id;
      this.seenAgo = 0;
      this.knownLocker = -1;
      this.setGoal(best.x, best.z);
    } else this.seenAgo += dt;
  }

  update(
    dt: number,
    players: PlayerState[],
    doors: boolean[],
    openDoor: (id: number) => void,
    hit: (playerId: string) => void,
  ) {
    const cfg = DIFFICULTY[this.difficulty];
    this.cooldown -= dt;
    this.attackT -= dt;
    this.repath -= dt;
    if (this.attackT > 0) {
      this.anim = "attack";
      return;
    }
    if (this.wait > 0) {
      this.wait -= dt;
      this.anim = "idle";
      return;
    }
    this.sense(dt, players, doors);

    // attack
    const victim = players.find((p) => p.id === this.target && p.alive);
    if (this.mode === "chase" && victim && this.cooldown <= 0) {
      const hidden = victim.locker >= 0;
      const known = hidden && victim.locker === this.knownLocker;
      const tx = hidden ? LOCKERS[victim.locker].x : victim.x;
      const tz = hidden ? LOCKERS[victim.locker].z : victim.z;
      const d = Math.hypot(tx - this.x, tz - this.z);
      if ((!hidden && d < 1.2 && lineOfSight(this.x, this.z, tx, tz, doors)) || (known && d < 1.45)) {
        this.yaw = Math.atan2(tx - this.x, tz - this.z);
        this.attackT = 0.7;
        this.cooldown = 3.6; // recovery gives a wounded player time to run
        this.anim = "attack";
        this.knownLocker = -1;
        hit(victim.id);
        return;
      }
    }

    if (this.mode === "chase") {
      if (!victim) this.mode = "patrol";
      else if (this.knownLocker >= 0 && victim.locker === this.knownLocker) {
        const l = LOCKERS[this.knownLocker];
        this.setGoal(l.x + Math.sin(l.rot) * 0.9, l.z + Math.cos(l.rot) * 0.9);
      } else if (this.seenAgo > 1.5 && Math.hypot(this.goal.x - this.x, this.goal.z - this.z) < 0.8) {
        this.mode = "search";
        this.searchT = 7;
      } else if (this.seenAgo > 9) this.mode = "patrol";
    }
    if (this.mode === "search") this.searchT -= dt;

    const arrived = Math.hypot(this.goal.x - this.x, this.goal.z - this.z) < 0.55;
    if (arrived && this.mode !== "chase") {
      if (this.mode === "search" && this.searchT > 0) {
        this.setGoal(this.goal.x + (Math.random() - 0.5) * 5, this.goal.z + (Math.random() - 0.5) * 5);
        if (!findPath(this.x, this.z, this.goal.x, this.goal.z).length) this.setGoal(this.x, this.z);
        this.wait = 0.8;
      } else {
        this.mode = "patrol";
        this.wait = 0.6 + Math.random() * 1.8;
        // drift towards the players so that the hospital never feels empty
        const alive = players.filter((p) => p.alive);
        let pool = PATROL_POINTS;
        if (alive.length && Math.random() < 0.55) {
          const p = alive[Math.floor(Math.random() * alive.length)];
          pool = PATROL_POINTS.filter((q) => Math.hypot(q.x - p.x, q.z - p.z) < 14);
          if (!pool.length) pool = PATROL_POINTS;
        }
        const next = pool[Math.floor(Math.random() * pool.length)];
        this.setGoal(next.x, next.z);
      }
      this.anim = "idle";
      return;
    }

    const speed = this.mode === "chase" ? cfg.chase : this.mode === "patrol" ? cfg.patrol : cfg.patrol * 1.45;
    this.move(dt, speed, doors, openDoor);
  }

  private move(dt: number, speed: number, doors: boolean[], openDoor: (id: number) => void) {
    if (this.opening) {
      const { id } = this.opening;
      if (!doors[id]) {
        this.anim = "idle";
        this.yaw = Math.atan2(doorInfo[id].x - this.x, doorInfo[id].z - this.z);
        this.opening.t -= dt;
        if (this.opening.t > 0) return;
        openDoor(id);
        this.doorWait = 0.5; // let the leaf swing out of the way
        this.opening = null;
        return;
      }
      this.opening = null; // somebody else opened it
    }
    if (this.doorWait > 0) {
      this.doorWait -= dt;
      this.anim = "idle";
      return;
    }
    let next: { x: number; z: number } = this.goal;
    if (!canWalk(this.x, this.z, this.goal.x, this.goal.z, doors, BODY)) {
      if (this.repath <= 0 || !this.path.length) {
        this.path = findPath(this.x, this.z, this.goal.x, this.goal.z);
        this.repath = 0.8;
        // skip the first waypoint if the second is already reachable
        while (this.path.length > 1 && canWalk(this.x, this.z, this.path[1].x, this.path[1].z, doors, BODY))
          this.path.shift();
      }
      while (this.path.length && Math.hypot(this.path[0].x - this.x, this.path[0].z - this.z) < 0.35) this.path.shift();
      if (this.path.length) next = this.path[0];
    }
    // a closed door in the way: stop in front of it, open it after a delay
    const closed = doorInfo.filter((d) => !doors[d.id]);
    for (const d of closed) {
      const across = Math.abs(d.alongX ? this.z - d.z : this.x - d.x);
      const along = Math.abs(d.alongX ? this.x - d.x : this.z - d.z);
      if (across > 0.95 || along > DOOR_W / 2 + 0.3) continue;
      if (!segHitsBox(this.x, this.z, next.x, next.z, monsterDoorBox(d))) continue;
      this.opening = { id: d.id, t: DOOR_OPEN_DELAY };
      this.anim = "idle";
      return;
    }
    const dx = next.x - this.x,
      dz = next.z - this.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.05) {
      this.anim = "idle";
      return;
    }
    const want = Math.atan2(dx, dz);
    const turn = Math.atan2(Math.sin(want - this.yaw), Math.cos(want - this.yaw));
    this.yaw += turn * Math.min(1, dt * 9);
    const step = Math.min(d, speed * dt);
    const p = { x: this.x + (dx / d) * step, z: this.z + (dz / d) * step };
    resolveCircle(p, BODY, closed.length ? [...BOXES, ...closed.map(monsterDoorBox)] : BOXES);
    const moved = Math.hypot(p.x - this.x, p.z - this.z);
    this.stuck = moved < step * 0.35 ? this.stuck + dt : 0;
    this.x = p.x;
    this.z = p.z;
    if (this.stuck > 0.9) {
      this.stuck = 0;
      this.path.shift();
      if (this.mode !== "chase") {
        const n = PATROL_POINTS[Math.floor(Math.random() * PATROL_POINTS.length)];
        this.setGoal(n.x, n.z);
      }
      this.repath = 0;
    }
    this.anim = speed > 2.6 ? "run" : "walk";
  }
}
