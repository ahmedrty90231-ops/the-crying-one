import type { Difficulty } from "./types";

export interface LeaderRecord {
  name: string;
  difficulty: Difficulty;
  /** seconds */
  time: number;
  /** YYYY-MM-DD */
  date: string;
}

const KEY = "tco.leaders";
const LIMIT = 50;

/** shown until real victories push them down */
const SEEDS: LeaderRecord[] = [
  { name: "Доктор Орлов", difficulty: "nightmare", time: 412, date: "2026-01-13" },
  { name: "Марина", difficulty: "medium", time: 468, date: "2026-02-02" },
  { name: "Сторож Петрович", difficulty: "easy", time: 535, date: "2026-02-19" },
  { name: "NightNurse", difficulty: "nightmare", time: 603, date: "2026-03-07" },
  { name: "Артём", difficulty: "medium", time: 689, date: "2026-03-28" },
  { name: "Пациент №6", difficulty: "easy", time: 815, date: "2026-04-11" },
];

/** fastest first */
export function loadRecords(): LeaderRecord[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (Array.isArray(saved) && saved.length) return saved as LeaderRecord[];
  } catch {
    /* private mode or broken data */
  }
  return SEEDS;
}

export function addRecord(name: string, difficulty: Difficulty, time: number) {
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  const record: LeaderRecord = {
    name: name.trim().slice(0, 16) || "Выживший",
    difficulty,
    time: Math.round(time),
    date: `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`,
  };
  const list = [...loadRecords(), record].sort((a, b) => a.time - b.time).slice(0, LIMIT);
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* private mode */
  }
}
