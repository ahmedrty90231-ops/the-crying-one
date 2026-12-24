export type Gender = "male" | "female";
export type Difficulty = "easy" | "medium" | "nightmare";
export type Quality = "ultra" | "performance";

export interface Settings {
  volume: number;
  sensitivity: number;
  quality: Quality;
}

export interface Profile {
  name: string;
  gender: Gender;
  difficulty: Difficulty;
}

export interface LobbyPlayer {
  id: string;
  name: string;
  gender: Gender;
  mic?: boolean;
}

export type ItemKind = "key" | "battery" | "energy" | "note";

export interface ItemSpawn {
  id: number;
  kind: ItemKind;
  spot: number;
  note?: number;
}

export type MonsterAnim = "idle" | "walk" | "run" | "attack";

export interface MatchConfig {
  difficulty: Difficulty;
  items: ItemSpawn[];
  players: LobbyPlayer[];
}

export interface PlayerState {
  id: string;
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  light: boolean;
  locker: number; // -1 when not hiding
  move: number; // 0 idle, 1 walk, 2 run
  alive: boolean; // standing and can be attacked
  down: boolean; // wounded, waits for a teammate
}

export interface MonsterState {
  x: number;
  z: number;
  yaw: number;
  anim: MonsterAnim;
}

export interface HudState {
  loading: boolean;
  hp: number;
  battery: number;
  keys: number;
  energy: number;
  light: boolean;
  prompt: string;
  toast: string;
  note: number;
  hidden: boolean;
  danger: number;
  hurt: number;
  /** index of the current intro cutscene shot */
  introShot: number;
  phase: "intro" | "play" | "screamer" | "down" | "spectate" | "dead" | "won";
  time: number;
  locked: boolean;
  downLeft: number;
  /** -1: nobody to pick up, otherwise progress 0..1 */
  revive: number;
  reviveName: string;
  watching: string;
  team: { name: string; status: "up" | "down" | "dead" }[];
}

export const DIFFICULTY: Record<
  Difficulty,
  {
    label: string;
    desc: string;
    patrol: number;
    chase: number;
    damage: number;
    sight: number;
    hearing: number;
    drain: number;
  }
> = {
  easy: {
    label: "Лёгкая",
    desc: "Монстр медлителен. Три удара — и конец.",
    patrol: 1.2,
    chase: 3.2,
    damage: 34,
    sight: 9,
    hearing: 0.75,
    drain: 0.28,
  },
  medium: {
    label: "Средняя",
    desc: "Она слышит шаги. Два удара — и конец.",
    patrol: 1.55,
    chase: 3.75,
    damage: 50,
    sight: 12,
    hearing: 1,
    drain: 0.42,
  },
  nightmare: {
    label: "Кошмар",
    desc: "Один удар убивает. Прячься или беги.",
    patrol: 1.9,
    chase: 4.35,
    damage: 100,
    sight: 15,
    hearing: 1.35,
    drain: 0.6,
  },
};

export const NOTES = [
  "«12 октября. Пациентка из шестой палаты снова плакала всю ночь. Санитары говорят — стоит посветить ей в лицо, и она перестаёт плакать. И начинает бежать».",
  "«Ключ-карты от главных ворот разнесли по всему корпусу. Главврач боится не того, что кто-то войдёт. Он боится, что ОНА выйдет».",
  "«Если слышишь плач совсем рядом — гаси фонарь и прячься в шкаф. Но только пока она тебя не видит».",
  "«Она не видела, как я закрыл дверцу. Стояла снаружи минуту... может, две. Я не дышал».",
  "«Батареи кончаются быстрее, чем обычно. Как будто темнота здесь их ест».",
];

export function formatTime(s: number) {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}
