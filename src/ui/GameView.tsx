import { useEffect, useRef, useState } from "react";
import {
  BatteryMedium, DoorOpen, Flashlight, Footprints, Hand, Heart, KeyRound, Pause, Skull, Zap,
} from "lucide-react";
import { Game, INTRO_TIME } from "../game/engine";
import { addRecord } from "../game/leaderboard";
import type { Session } from "../game/net";
import { isTouch } from "../game/settings";
import { NOTES, formatTime, type HudState, type MatchConfig, type Settings } from "../game/types";
import { cn } from "../utils/cn";
import { GameComms } from "./Comms";
import { Button, SettingsForm } from "./common";

interface Props {
  config: MatchConfig;
  session: Session | null;
  settings: Settings;
  onSettings: (s: Settings) => void;
  onExit: (notice?: string) => void;
  onRestart: () => void;
}

export default function GameView({ config, session, settings, onSettings, onExit, onRestart }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const game = useRef<Game | null>(null);
  const [hud, setHud] = useState<HudState | null>(null);
  const [paused, setPaused] = useState(false);
  const [failure, setFailure] = useState("");
  const exitRef = useRef(onExit);
  exitRef.current = onExit;

  const pause = (p: boolean) => {
    setPaused(p);
    game.current?.setPaused(p);
    if (!p && !isTouch) game.current?.requestLock();
  };

  useEffect(() => {
    let g: Game;
    try {
      g = new Game(host.current!, {
        config,
        net: session,
        settings,
        onHud: setHud,
        onPointerLost: () => {
          setPaused(true);
          g.setPaused(true);
        },
        onDisconnect: (reason) => exitRef.current(reason),
      });
    } catch (e) {
      console.error(e);
      setFailure("Не удалось запустить WebGL. Обновите браузер или включите аппаратное ускорение.");
      return;
    }
    game.current = g;
    const esc = (e: KeyboardEvent) => {
      // Escape inside the chat input only closes the chat
      if (e.code !== "Escape" || g.inIntro || (e.target instanceof HTMLInputElement && e.target.type !== "range")) return;
      setPaused((p) => {
        g.setPaused(!p);
        return !p;
      });
    };
    addEventListener("keydown", esc);
    return () => {
      removeEventListener("keydown", esc);
      g.dispose();
      game.current = null;
    };
    // the match is created once; live settings are pushed below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => game.current?.applySettings(settings), [settings]);

  // the final screamer interrupts an open pause menu (network matches keep running)
  useEffect(() => {
    if (hud?.phase !== "screamer") return;
    setPaused(false);
    game.current?.setPaused(false);
  }, [hud?.phase]);

  // every victory goes to the leaderboard exactly once
  const recorded = useRef(false);
  useEffect(() => {
    if (hud?.phase !== "won" || recorded.current) return;
    recorded.current = true;
    const me = config.players.find((p) => p.id === (session?.id ?? "host"));
    addRecord(me?.name ?? "", config.difficulty, hud.time);
  }, [hud, config, session]);

  const playing = (hud?.phase === "play" || hud?.phase === "down") && !hud.loading;
  const inMatch = !!hud && !hud.loading && (playing || hud.phase === "spectate");

  return (
    <div className="relative h-full w-full select-none overflow-hidden bg-black">
      <div ref={host} className={cn("absolute inset-0", hud?.phase === "spectate" && "night-vision")} />
      {settings.quality === "performance" && <div className="vignette pointer-events-none absolute inset-0" />}

      {failure && (
        <Overlay>
          <p className="max-w-md text-red-300">{failure}</p>
          <Button onClick={() => onExit()}>В меню</Button>
        </Overlay>
      )}

      {(!hud || hud.loading) && !failure && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black">
          <p className="logo animate-pulse text-4xl text-stone-200">THE CRYING ONE</p>
          <p className="mt-4 text-xs uppercase tracking-[0.4em] text-stone-500">Загрузка больницы…</p>
        </div>
      )}

      {hud && !hud.loading && hud.phase === "intro" && <Intro shot={hud.introShot} onSkip={() => game.current?.skipIntro()} />}

      {hud && playing && <Hud hud={hud} />}

      {hud && hud.hurt > 0 && (
        <div
          className="pointer-events-none absolute inset-0"
          style={{ opacity: hud.hurt, background: "radial-gradient(ellipse at center, rgba(160,0,0,0.12) 20%, rgba(140,0,0,0.85) 100%)" }}
        />
      )}

      {playing && hud.phase === "down" && <div className="wounded-vignette pointer-events-none absolute inset-0" />}

      {playing && isTouch && !paused && <TouchControls game={game} light={hud.light} hidden={hud.hidden} onPause={() => pause(true)} />}

      {playing && hud.phase === "play" && hud.revive < 0 && !isTouch && !hud.locked && !paused && (
        <p className="pointer-events-none absolute inset-x-0 top-[66%] text-center text-xs uppercase tracking-[0.3em] text-stone-500">
          Кликните, чтобы захватить мышь
        </p>
      )}

      {hud && hud.note >= 0 && (
        <button
          type="button"
          onClick={() => game.current?.interact()}
          className="absolute inset-0 z-20 flex items-center justify-center bg-black/50 p-6"
        >
          <div className="max-w-md rotate-[-1deg] bg-[#cfc4a2] p-7 text-left font-serif text-xl italic leading-relaxed text-stone-900 shadow-2xl">
            {NOTES[hud.note % NOTES.length]}
            <p className="mt-5 text-center text-xs not-italic uppercase tracking-widest text-stone-600">{isTouch ? "Нажмите" : "E / клик"} — закрыть</p>
          </div>
        </button>
      )}

      {session && !failure && hud && !hud.loading && <GameComms session={session} game={game} active={inMatch && !paused} />}

      {playing && hud.phase === "down" && (
        <div className="pointer-events-none absolute inset-x-0 bottom-[30%] z-10 text-center">
          <p className="logo text-4xl text-red-600">ВЫ РАНЕНЫ</p>
          <p className="mt-1 text-sm uppercase tracking-widest text-stone-300">
            Ждите помощи напарника · {hud.downLeft} с
          </p>
        </div>
      )}

      {playing && !paused && hud.revive >= 0 && (
        <div className="pointer-events-none absolute left-1/2 top-[58%] z-10 w-max max-w-[92vw] -translate-x-1/2 border border-amber-500/60 bg-black/75 px-5 py-3 text-center">
          <p className="text-sm font-medium uppercase tracking-widest text-amber-200">
            [Удерживайте {isTouch ? <Hand size={14} className="inline" /> : "E"}] Поднять напарника
          </p>
          <p className="mt-1 text-xs text-stone-400">{hud.reviveName}</p>
          <div className="mt-2 h-1.5 bg-white/10">
            <div className="h-full bg-amber-400" style={{ width: `${hud.revive * 100}%` }} />
          </div>
        </div>
      )}

      {hud?.phase === "spectate" && <Bodycam name={hud.watching} time={hud.time} />}

      {hud?.phase === "spectate" && !paused && (
        <div className="absolute inset-x-0 bottom-6 z-10 flex flex-col items-center gap-2 px-4 text-center">
          <p className="bg-black/60 px-4 py-1.5 text-xs uppercase tracking-widest text-stone-300">
            Вы погибли · {isTouch ? "нажмите на экран" : "клик / A и D"} — другой игрок
          </p>
          <div className="flex gap-2">
            <Button onClick={() => game.current?.nextSpectate(-1)}>← Пред.{!isTouch && " (A)"}</Button>
            <Button onClick={() => game.current?.nextSpectate(1)}>След.{!isTouch && " (D)"} →</Button>
            <Button onClick={() => pause(true)}>Меню</Button>
          </div>
          {session?.isHost && <p className="text-xs text-amber-500/80">Вы хост: не выходите, пока напарники играют.</p>}
        </div>
      )}

      {paused && hud && (hud.phase === "play" || hud.phase === "down" || hud.phase === "spectate") && (
        <Overlay>
          <h2 className="text-3xl font-bold uppercase tracking-[0.4em] text-stone-100">Пауза</h2>
          {session && (
            <p className="text-xs uppercase tracking-widest text-amber-500/80">
              Комната {session.code} · сетевая игра не останавливается
            </p>
          )}
          <div className="w-full max-w-sm text-left">
            <SettingsForm settings={settings} onChange={onSettings} inGame />
          </div>
          <Button primary className="w-full max-w-sm" onClick={() => pause(false)}>
            Продолжить
          </Button>
          <Button className="w-full max-w-sm" onClick={() => onExit()}>
            Выйти в меню
          </Button>
          {session?.isHost && <p className="text-xs text-stone-500">Вы хост: выход завершит игру для всех.</p>}
        </Overlay>
      )}

      {hud?.phase === "dead" && (
        <Overlay className="bg-gradient-to-b from-black/90 to-red-950/80">
          <Skull size={54} className="text-red-700" />
          <h2 className="logo text-5xl text-red-600">{session ? "КОМАНДА ПОГИБЛА" : "ВЫ ПОГИБЛИ"}</h2>
          <p className="text-stone-400">
            Она перестала плакать. Время: {formatTime(hud.time)} · карты: {hud.keys}/5
          </p>
          {!session && (
            <Button primary onClick={onRestart}>
              Попробовать снова
            </Button>
          )}
          <Button onClick={() => onExit()}>В меню</Button>
        </Overlay>
      )}

      {hud?.phase === "won" && (
        <Overlay className="bg-gradient-to-b from-black/85 to-emerald-950/70">
          <DoorOpen size={54} className="text-emerald-400" />
          <h2 className="logo text-5xl text-stone-100">ВЫ СПАСЛИСЬ</h2>
          <p className="text-stone-400">Ворота открыты. Время: {formatTime(hud.time)}</p>
          {!session && (
            <Button primary onClick={onRestart}>
              Играть снова
            </Button>
          )}
          <Button onClick={() => onExit()}>В меню</Button>
        </Overlay>
      )}
    </div>
  );
}

/** overlay of a chest camera worn by the watched teammate */
function Bodycam({ name, time }: { name: string; time: number }) {
  const corner = "absolute h-10 w-10 border-emerald-200/70";
  return (
    <div className="pointer-events-none absolute inset-0 z-[5]">
      <div className="scanlines absolute inset-0" />
      <div className={cn(corner, "left-3 top-3 border-l-2 border-t-2")} />
      <div className={cn(corner, "right-3 top-3 border-r-2 border-t-2")} />
      <div className={cn(corner, "bottom-3 left-3 border-b-2 border-l-2")} />
      <div className={cn(corner, "bottom-3 right-3 border-b-2 border-r-2")} />
      <div className="absolute left-7 top-6 font-mono text-emerald-100 drop-shadow-[0_1px_3px_black]">
        <p className="flex items-center gap-2 text-lg font-bold">
          <span className="h-3 w-3 animate-pulse rounded-full bg-red-600" /> REC
        </p>
        <p className="text-xs opacity-80">BODYCAM · {formatTime(time)}</p>
        <p className="mt-2 text-sm uppercase tracking-widest">Наблюдение: {name}</p>
      </div>
    </div>
  );
}

const INTRO_HINTS = [
  { title: "Заброшенная больница", text: "Найдите 5 ключ-карт. Они лежат на столах в разных комнатах. Батарейки лечат и заряжают фонарь." },
  { title: "Она плачет где-то рядом", text: "Она слышит бег и двери и замечает свет. Не светите ей в лицо. Прячьтесь в шкафы, пока она вас не видит." },
  { title: "Единственный путь наружу", text: "Соберите все карты и откройте ворота «ВЫХОД» в вестибюле." },
];

function Intro({ shot, onSkip }: { shot: number; onSkip: () => void }) {
  const hint = INTRO_HINTS[shot] ?? INTRO_HINTS[0];
  return (
    <div className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-between">
      <div className="h-[9%] bg-black" />
      <div className="flex min-h-[9%] flex-col items-center gap-3 bg-black px-4 py-3 text-center">
        <div key={shot} className="max-w-xl">
          <p className="text-xs uppercase tracking-[0.4em] text-red-500">{hint.title}</p>
          <p className="mt-1 text-sm text-stone-200 sm:text-base">{hint.text}</p>
        </div>
        <button
          type="button"
          onClick={onSkip}
          className="pointer-events-auto border border-white/25 px-5 py-2 text-xs uppercase tracking-[0.25em] text-stone-300 hover:border-white/60 hover:text-white"
        >
          Пропустить{!isTouch && " (Пробел)"}
        </button>
        <div className="h-0.5 w-48 bg-white/10">
          <div className="intro-progress h-full bg-red-700" style={{ animationDuration: `${INTRO_TIME}s` }} />
        </div>
      </div>
    </div>
  );
}

function Overlay({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("absolute inset-0 z-30 overflow-y-auto bg-black/80 backdrop-blur-sm", className)}>
      <div className="flex min-h-full flex-col items-center justify-center gap-4 p-6 text-center">{children}</div>
    </div>
  );
}

function Bar({ icon, value, color }: { icon: React.ReactNode; value: number; color: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-stone-300">{icon}</span>
      <div className="h-1.5 w-28 bg-white/10 sm:w-44">
        <div className={cn("h-full transition-all", color)} style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}

function Hud({ hud }: { hud: HudState }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-10">
      {hud.danger > 0.25 && (
        <div
          className="heartbeat absolute inset-0"
          style={{
            opacity: hud.danger * 0.7,
            animationDuration: `${1.2 - hud.danger * 0.7}s`,
            background: "radial-gradient(ellipse at center, transparent 45%, rgba(90,0,0,0.75) 100%)",
          }}
        />
      )}

      <div className="absolute left-4 top-4 space-y-2">
        <div className="flex gap-1">
          {Array.from({ length: 5 }, (_, i) => (
            <KeyRound key={i} size={20} className={i < hud.keys ? "text-emerald-400 drop-shadow-[0_0_6px_#34d399]" : "text-white/20"} />
          ))}
        </div>
        <p className="text-[11px] uppercase tracking-[0.3em] text-stone-500">
          Ключ-карты {hud.keys}/5 · {formatTime(hud.time)}
        </p>
        {hud.team.map((t, i) => (
          <p key={i} className={cn("text-xs", t.status === "up" ? "text-emerald-300/80" : t.status === "down" ? "animate-pulse text-amber-400" : "text-red-500 line-through")}>
            {t.name}
            {t.status === "down" && " — ранен"}
          </p>
        ))}
      </div>

      <div className={cn("absolute space-y-2", isTouch ? "left-1/2 top-4 -translate-x-1/2" : "bottom-5 left-5")}>
        <Bar icon={<Heart size={16} />} value={hud.hp} color={hud.hp < 40 ? "bg-red-600" : "bg-stone-300"} />
        <Bar icon={<BatteryMedium size={16} />} value={hud.battery} color={hud.battery < 20 ? "bg-red-600" : "bg-amber-400"} />
        {hud.energy > 0 && (
          <p className="flex items-center gap-1 text-sm text-yellow-300">
            <Zap size={15} /> {Math.ceil(hud.energy)} с
          </p>
        )}
      </div>

      <div className="absolute left-1/2 top-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/50" />

      {hud.prompt && (
        <p className="absolute left-1/2 top-[56%] -translate-x-1/2 whitespace-nowrap bg-black/60 px-4 py-1.5 text-sm uppercase tracking-widest text-stone-100">
          {!isTouch && <kbd className="mr-2 border border-white/40 px-1.5">E</kbd>}
          {hud.prompt}
        </p>
      )}
      {hud.toast && (
        <p className="absolute left-1/2 top-[18%] w-[90%] -translate-x-1/2 text-center text-sm uppercase tracking-[0.2em] text-stone-200 drop-shadow-[0_2px_4px_black] sm:text-base">
          {hud.toast}
        </p>
      )}
    </div>
  );
}

function TouchControls({
  game,
  light,
  hidden,
  onPause,
}: {
  game: React.RefObject<Game | null>;
  light: boolean;
  hidden: boolean;
  onPause: () => void;
}) {
  const [stick, setStick] = useState<{ x: number; y: number; dx: number; dy: number } | null>(null);
  const [run, setRun] = useState(false);
  const move = useRef<{ id: number; x: number; y: number } | null>(null);
  const look = useRef<{ id: number; x: number; y: number } | null>(null);

  useEffect(
    () => () => {
      game.current?.setStick(0, 0);
      game.current?.setRun(false);
    },
    [game],
  );

  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = { id: e.pointerId, x: e.clientX, y: e.clientY };
    if (e.clientX < innerWidth / 2 && !move.current) {
      move.current = p;
      setStick({ x: e.clientX, y: e.clientY, dx: 0, dy: 0 });
    } else if (!look.current) look.current = p;
  };
  const drag = (e: React.PointerEvent) => {
    if (move.current?.id === e.pointerId) {
      let dx = (e.clientX - move.current.x) / 55,
        dy = (e.clientY - move.current.y) / 55;
      const l = Math.hypot(dx, dy);
      if (l > 1) {
        dx /= l;
        dy /= l;
      }
      game.current?.setStick(dx, -dy);
      setStick({ x: move.current.x, y: move.current.y, dx, dy });
    } else if (look.current?.id === e.pointerId) {
      game.current?.look((e.clientX - look.current.x) * 2.2, (e.clientY - look.current.y) * 2.2);
      look.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    }
  };
  const up = (e: React.PointerEvent) => {
    if (move.current?.id === e.pointerId) {
      move.current = null;
      setStick(null);
      game.current?.setStick(0, 0);
    }
    if (look.current?.id === e.pointerId) look.current = null;
  };

  const btn = "absolute flex items-center justify-center rounded-full border border-white/25 bg-black/45 text-stone-200 active:bg-red-900/60";

  return (
    <div className="absolute inset-0 z-10 touch-none">
      <div className="absolute inset-0" onPointerDown={down} onPointerMove={drag} onPointerUp={up} onPointerCancel={up} />
      {stick && (
        <div
          className="pointer-events-none absolute h-28 w-28 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/20 bg-white/5"
          style={{ left: stick.x, top: stick.y }}
        >
          <div
            className="absolute left-1/2 top-1/2 h-12 w-12 rounded-full bg-white/25"
            style={{ transform: `translate(calc(-50% + ${stick.dx * 42}px), calc(-50% + ${stick.dy * 42}px))` }}
          />
        </div>
      )}
      <button type="button" aria-label="Действие" className={cn(btn, "bottom-8 right-6 h-20 w-20")} onPointerDown={() => {
          game.current?.interact();
          game.current?.setHoldUse(true);
        }}
        onPointerUp={() => game.current?.setHoldUse(false)}
        onPointerCancel={() => game.current?.setHoldUse(false)}
        onPointerLeave={() => game.current?.setHoldUse(false)}
      >
        {hidden ? <DoorOpen size={30} /> : <Hand size={30} />}
      </button>
      <button type="button" aria-label="Фонарик" className={cn(btn, "bottom-28 right-24 h-14 w-14", light && "border-amber-300/70 text-amber-200")} onPointerDown={() => game.current?.toggleLight()}>
        <Flashlight size={22} />
      </button>
      <button
        type="button"
        aria-label="Бег"
        className={cn(btn, "bottom-6 right-32 h-14 w-14", run && "border-red-500 bg-red-900/60")}
        onPointerDown={() => {
          setRun(!run);
          game.current?.setRun(!run);
        }}
      >
        <Footprints size={22} />
      </button>
      <button type="button" aria-label="Пауза" className={cn(btn, "right-4 top-4 h-11 w-11")} onClick={onPause}>
        <Pause size={18} />
      </button>
    </div>
  );
}
