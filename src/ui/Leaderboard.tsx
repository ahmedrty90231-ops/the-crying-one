import { useState } from "react";
import { loadRecords } from "../game/leaderboard";
import { DIFFICULTY, formatTime, type Difficulty } from "../game/types";
import { cn } from "../utils/cn";

const COLOR: Record<Difficulty, string> = { easy: "text-emerald-300", medium: "text-amber-300", nightmare: "text-red-400" };

export default function Leaderboard() {
  const [records] = useState(loadRecords);
  const [filter, setFilter] = useState<Difficulty | "all">("all");
  const rows = records.filter((r) => filter === "all" || r.difficulty === filter);

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2">
        {(["all", "easy", "medium", "nightmare"] as const).map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setFilter(f)}
            className={cn(
              "border px-3 py-1.5 text-xs uppercase tracking-widest",
              filter === f ? "border-red-800 bg-red-950/80 text-red-50" : "border-white/15 text-stone-400 hover:text-white",
            )}
          >
            {f === "all" ? "Все" : DIFFICULTY[f].label}
          </button>
        ))}
      </div>
      <div className="max-h-[55dvh] overflow-auto">
        <table className="w-full text-left text-xs sm:text-sm">
          <thead className="uppercase tracking-wider text-stone-500">
            <tr className="border-b border-white/10">
              {["Место", "Имя", "Сложность", "Время", "Дата"].map((h) => (
                <th key={h} className="px-1.5 py-2 font-medium sm:px-3">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-b border-white/5 text-stone-200">
                <td className={cn("px-1.5 py-2 sm:px-3", i < 3 ? "text-red-500" : "text-stone-500")}>{i + 1}</td>
                <td className="px-1.5 py-2 sm:px-3">{r.name}</td>
                <td className={cn("px-1.5 py-2 sm:px-3", COLOR[r.difficulty])}>{DIFFICULTY[r.difficulty]?.label}</td>
                <td className="px-1.5 py-2 tabular-nums sm:px-3">{formatTime(r.time)}</td>
                <td className="whitespace-nowrap px-1.5 py-2 text-stone-500 sm:px-3">{r.date.split("-").reverse().join(".")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
