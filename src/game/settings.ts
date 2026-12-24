import type { Profile, Settings } from "./types";

const coarse =
  typeof window !== "undefined" &&
  window.matchMedia?.("(pointer: coarse)").matches;

export const isTouch = coarse;

const defaults: Settings = {
  volume: 0.8,
  sensitivity: 1,
  quality: coarse ? "performance" : "ultra",
};

function load<T extends object>(key: string, base: T): T {
  try {
    return { ...base, ...JSON.parse(localStorage.getItem(key) || "{}") };
  } catch {
    return base;
  }
}

function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode */
  }
}

export const loadSettings = () => load<Settings>("tco.settings", defaults);
export const saveSettings = (s: Settings) => save("tco.settings", s);
export const loadProfile = () =>
  load<Profile>("tco.profile", {
    name: "Выживший",
    gender: "male",
    difficulty: "medium",
  });
export const saveProfile = (p: Profile) => save("tco.profile", p);
