import type { ReactNode } from "react";
import { Cpu, Gauge, MousePointer2, Volume2, X } from "lucide-react";
import { cn } from "../utils/cn";
import type { Settings } from "../game/types";

export function Button({
  children,
  onClick,
  disabled,
  primary,
  className,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  primary?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex items-center justify-center gap-2 border px-5 py-3 text-sm font-medium uppercase tracking-[0.2em] transition disabled:opacity-40",
        primary
          ? "border-red-800 bg-red-950/80 text-red-50 hover:bg-red-800"
          : "border-white/15 bg-black/60 text-stone-300 hover:border-white/50 hover:text-white",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm">
      <div className={cn("max-h-full w-full overflow-y-auto border border-white/10 bg-[#0a0b0c]/95 p-5 shadow-2xl sm:p-7", wide ? "max-w-2xl" : "max-w-lg")}>
        <div className="mb-5 flex items-center justify-between border-b border-red-900/60 pb-3">
          <h2 className="text-xl font-bold uppercase tracking-[0.25em] text-stone-100">{title}</h2>
          <button type="button" aria-label="Закрыть" onClick={onClose} className="p-1 text-stone-500 hover:text-white">
            <X size={22} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function SettingsForm({ settings, onChange, inGame }: { settings: Settings; onChange: (s: Settings) => void; inGame?: boolean }) {
  const slider = (icon: ReactNode, label: string, value: number, min: number, max: number, set: (v: number) => void) => (
    <label className="block">
      <span className="mb-2 flex items-center justify-between text-sm uppercase tracking-widest text-stone-400">
        <span className="flex items-center gap-2">
          {icon}
          {label}
        </span>
        <span className="text-stone-200">{Math.round(value * 100)}%</span>
      </span>
      <input type="range" min={min} max={max} step={0.05} value={value} onChange={(e) => set(Number(e.target.value))} className="w-full accent-red-700" />
    </label>
  );
  return (
    <div className="space-y-5">
      {slider(<Volume2 size={16} />, "Громкость", settings.volume, 0, 1, (volume) => onChange({ ...settings, volume }))}
      {slider(<MousePointer2 size={16} />, "Чувствительность", settings.sensitivity, 0.3, 2.5, (sensitivity) => onChange({ ...settings, sensitivity }))}
      <div>
        <span className="mb-2 block text-sm uppercase tracking-widest text-stone-400">Графика</span>
        <div className="grid grid-cols-2 gap-2">
          <Button primary={settings.quality === "ultra"} onClick={() => onChange({ ...settings, quality: "ultra" })}>
            <Cpu size={16} /> Ультра AAA
          </Button>
          <Button primary={settings.quality === "performance"} onClick={() => onChange({ ...settings, quality: "performance" })}>
            <Gauge size={16} /> Произв.
          </Button>
        </div>
        {inGame && <p className="mt-2 text-xs text-stone-500">Смена графики применится в следующем матче.</p>}
      </div>
    </div>
  );
}
