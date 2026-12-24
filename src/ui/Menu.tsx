import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, Copy, Gamepad2, LogIn, Mic, Plus, Power, Settings as Cog, Skull, Trophy, User, Users } from "lucide-react";
import { startMenuScene, type MenuScene } from "../game/menuScene";
import { unlockAudio } from "../game/audio";
import { createItems } from "../game/engine";
import { CODE_LENGTH, MAX_PLAYERS, Session, makeCode } from "../game/net";
import { saveProfile } from "../game/settings";
import { DIFFICULTY, type Difficulty, type Gender, type MatchConfig, type Profile, type Settings } from "../game/types";
import { cn } from "../utils/cn";
import { LobbyChat, MicButton, useMicKey, useSession } from "./Comms";
import { Button, Modal, SettingsForm } from "./common";
import Leaderboard from "./Leaderboard";

type Panel = "main" | "solo" | "net" | "lobby" | "leaders" | "settings" | "controls";

interface Props {
  settings: Settings;
  onSettings: (s: Settings) => void;
  profile: Profile;
  onProfile: (p: Profile) => void;
  notice: string;
  onPlay: (config: MatchConfig, session: Session | null) => void;
}

export default function Menu({ settings, onSettings, profile, onProfile, notice, onPlay }: Props) {
  const [panel, setPanel] = useState<Panel>("main");
  const [code, setCode] = useState("");
  const [error, setError] = useState(notice);
  const [session, setSession] = useState<Session | null>(null);
  /** the room we are connecting to (or failed to connect to) */
  const [pending, setPending] = useState<{ mode: "host" | "join"; code: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const bg = useRef<HTMLDivElement>(null);
  const handedOff = useRef(false);
  const sessionRef = useRef<Session | null>(null);
  const alive = useRef(true);
  const attempt = useRef(0);
  const abort = useRef<AbortController | null>(null);
  useSession(session);
  useMicKey(session);

  const scene = useRef<MenuScene | null>(null);
  const [exitHover, setExitHover] = useState(false);
  /** "confirm": the question is open; "gone": the player chose to leave */
  const [quit, setQuit] = useState<"no" | "confirm" | "gone">("no");
  const alarm = exitHover || quit === "confirm";

  useEffect(() => {
    const s = (scene.current = startMenuScene(bg.current!, settings.quality));
    return () => s.dispose();
  }, [settings.quality]);
  useEffect(() => {
    scene.current?.setVolume(settings.volume);
    scene.current?.setAlarm(alarm);
  }, [alarm, settings.volume, settings.quality]);
  // browsers allow sound only after a click or a key press
  useEffect(() => {
    const unlock = () => void unlockAudio().catch(() => {});
    addEventListener("pointerdown", unlock, { once: true });
    addEventListener("keydown", unlock, { once: true });
    return () => {
      removeEventListener("pointerdown", unlock);
      removeEventListener("keydown", unlock);
    };
  }, []);

  const stay = () => {
    setQuit("no");
    setExitHover(false);
  };
  const confirmQuit = () => {
    // works only for windows opened by a script; otherwise show the farewell screen
    window.close();
    setExitHover(false);
    setQuit("gone");
  };
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (!handedOff.current) {
        abort.current?.abort();
        sessionRef.current?.destroy();
      }
    };
  }, []);

  const set = (patch: Partial<Profile>) => {
    const next = { ...profile, ...patch };
    onProfile(next);
    saveProfile(next);
  };

  const leave = () => {
    attempt.current++; // forget a connection that is still in progress
    abort.current?.abort();
    session?.destroy();
    sessionRef.current = null;
    setSession(null);
    setPending(null);
    setError("");
  };

  const attach = (s: Session) => {
    sessionRef.current = s;
    setSession(s);
    setPending(null);
    s.onStart = (config) => {
      handedOff.current = true;
      onPlay(config, s);
    };
    s.onClosed = (reason) => {
      s.destroy();
      sessionRef.current = null;
      setSession(null);
      setPending({ mode: "join", code: s.code });
      setError(reason);
    };
  };

  const connect = async (mode: "host" | "join", roomCode: string) => {
    void unlockAudio()?.catch(() => {});
    const id = ++attempt.current;
    setError("");
    setPending({ mode, code: roomCode });
    setPanel("lobby"); // the lobby opens at once and shows the progress
    abort.current?.abort();
    const signal = (abort.current = new AbortController()).signal;
    try {
      const s =
        mode === "host"
          ? await Session.host(profile.name, profile.gender, profile.difficulty, roomCode, signal)
          : await Session.join(roomCode, profile.name, profile.gender, signal);
      if (!alive.current || attempt.current !== id) return s.destroy();
      attach(s);
    } catch (e) {
      if (alive.current && attempt.current === id) setError((e as Error).message);
    }
  };

  const open = (p: Panel) => {
    void unlockAudio();
    setError("");
    setPanel(p);
  };

  const backToNet = () => {
    leave();
    open("net");
  };

  const nameField = (
    <label className="block">
      <span className="mb-2 block text-xs uppercase tracking-[0.3em] text-stone-500">Ваше имя</span>
      <input
        value={profile.name}
        maxLength={16}
        onChange={(e) => set({ name: e.target.value })}
        className="w-full border border-white/15 bg-black px-3 py-2.5 text-stone-100 outline-none focus:border-red-700"
      />
    </label>
  );

  const characterPicker = (
    <div>
      <p className="mb-2 text-xs uppercase tracking-[0.3em] text-stone-500">Персонаж</p>
      <div className="grid grid-cols-2 gap-2">
        {(["male", "female"] as Gender[]).map((g) => (
          <Button key={g} primary={profile.gender === g} onClick={() => set({ gender: g })}>
            <User size={16} /> {g === "male" ? "Мужчина" : "Женщина"}
          </Button>
        ))}
      </div>
    </div>
  );

  const difficultyPicker = (value: Difficulty, onPick: (d: Difficulty) => void, locked = false) => (
    <div>
      <p className="mb-2 text-xs uppercase tracking-[0.3em] text-stone-500">Сложность</p>
      <div className="grid grid-cols-3 gap-2">
        {(Object.keys(DIFFICULTY) as Difficulty[]).map((d) => (
          <Button key={d} primary={value === d} disabled={locked && value !== d} onClick={() => !locked && onPick(d)} className="px-1 tracking-wider">
            {d === "nightmare" && <Skull size={15} />}
            {DIFFICULTY[d].label}
          </Button>
        ))}
      </div>
      <p className="mt-2 text-sm text-stone-400">{DIFFICULTY[value].desc}</p>
    </div>
  );

  const item = (label: string, icon: React.ReactNode, p: Panel) => (
    <button
      type="button"
      onClick={() => open(p)}
      className="group flex w-full items-center gap-4 border-l-2 border-transparent py-2.5 pl-4 text-left text-lg uppercase tracking-[0.28em] text-stone-400 transition-all hover:border-red-700 hover:bg-gradient-to-r hover:from-red-950/60 hover:pl-6 hover:text-white sm:text-xl"
    >
      <span className="text-stone-600 group-hover:text-red-500">{icon}</span>
      {label}
    </button>
  );

  return (
    <div className="relative h-full w-full overflow-hidden bg-black">
      <div ref={bg} className="absolute inset-0" />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-black/95 via-black/35 to-transparent" />
      <div className="film pointer-events-none absolute inset-0" />

      <div className="relative z-10 flex h-full max-w-xl flex-col [justify-content:safe_center] overflow-y-auto px-6 py-6 sm:px-14">
        <p className="mb-1 text-[11px] uppercase tracking-[0.5em] text-red-600/90">Кооперативный хоррор · 1–6 игроков</p>
        <h1 className="logo mb-6 text-5xl leading-[0.92] text-stone-100 sm:text-7xl short:mb-3 short:text-4xl">
          THE CRYING
          <br />
          <span className="text-red-700">ONE</span>
        </h1>
        <nav>
          {item("Новая игра", <Gamepad2 size={20} />, "solo")}
          {item("Сетевая игра", <Users size={20} />, "net")}
          {item("Таблица лидеров", <Trophy size={20} />, "leaders")}
          {item("Настройки", <Cog size={20} />, "settings")}
          {item("Управление", <LogIn size={20} />, "controls")}
          <button
            type="button"
            onClick={() => {
              void unlockAudio().catch(() => {});
              setQuit("confirm");
            }}
            onMouseEnter={() => setExitHover(true)}
            onMouseLeave={() => setExitHover(false)}
            onFocus={(e) => e.currentTarget.matches(":focus-visible") && setExitHover(true)}
            onBlur={() => setExitHover(false)}
            className="group mt-2 flex w-full items-center gap-4 border-l-2 border-t border-l-transparent border-t-white/10 py-2.5 pl-4 text-left text-lg uppercase tracking-[0.28em] text-stone-500 transition-all hover:border-l-red-600 hover:bg-gradient-to-r hover:from-red-900/70 hover:pl-6 hover:text-red-100 sm:text-xl"
          >
            <span className="text-stone-600 group-hover:text-red-400">
              <Power size={20} />
            </span>
            Выйти
          </button>
        </nav>
        {error && panel === "main" && <p className="mt-4 border-l-2 border-red-700 pl-3 text-sm text-red-300">{error}</p>}
      </div>

      {quit === "confirm" && (
        // a light backdrop: she keeps staring from behind the window
        <div className="absolute inset-0 z-40 flex items-end justify-center bg-black/45 p-4 sm:items-center sm:justify-start sm:px-14">
          <div role="alertdialog" aria-labelledby="quit-title" className="w-full max-w-md border border-red-900/70 bg-[#0a0607]/95 p-6 text-center shadow-[0_0_60px_rgba(120,0,0,0.45)]">
            <p id="quit-title" className="logo text-2xl leading-snug text-stone-100">
              Ты уверен, что хочешь уйти?
              <br />
              <span className="text-red-500">Она всё равно найдёт тебя...</span>
            </p>
            <div className="mt-6 grid grid-cols-2 gap-3">
              <Button onClick={stay}>Остаться</Button>
              <Button primary onClick={confirmQuit}>
                Выйти
              </Button>
            </div>
          </div>
        </div>
      )}

      {quit === "gone" && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-6 bg-black p-6 text-center">
          <p className="logo text-4xl text-red-700">Она запомнила тебя.</p>
          <p className="text-sm text-stone-500">Браузер не даёт игре закрыть вкладку самой — закройте её (Ctrl+W / ⌘W).</p>
          <Button onClick={stay}>Вернуться в меню</Button>
        </div>
      )}

      {panel === "solo" && (
        <Modal title="Новая игра" onClose={() => open("main")}>
          <div className="space-y-5">
            {nameField}
            {characterPicker}
            {difficultyPicker(profile.difficulty, (difficulty) => set({ difficulty }))}
            <Button
              primary
              className="w-full py-4 text-base"
              onClick={() => {
                void unlockAudio();
                onPlay(
                  { difficulty: profile.difficulty, items: createItems(), players: [{ id: "host", name: profile.name, gender: profile.gender }] },
                  null,
                );
              }}
            >
              Войти в больницу
            </Button>
          </div>
        </Modal>
      )}

      {panel === "net" && (
        <Modal title="Сетевая игра" onClose={() => open("main")}>
          <div className="space-y-5">
            {nameField}
            {characterPicker}
            {difficultyPicker(profile.difficulty, (difficulty) => set({ difficulty }))}
            <Button primary className="w-full" onClick={() => connect("host", makeCode())}>
              <Plus size={16} /> Создать комнату
            </Button>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (code.length === CODE_LENGTH) void connect("join", code);
                else setError(`Код комнаты состоит из ${CODE_LENGTH} символов.`);
              }}
            >
              <input
                value={code}
                placeholder="КОД"
                maxLength={CODE_LENGTH}
                aria-label="Код комнаты"
                onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
                className="min-w-0 flex-1 border border-white/15 bg-black px-3 text-center text-xl tracking-[0.4em] text-stone-100 outline-none focus:border-red-700"
              />
              <button type="submit" className="border border-white/15 bg-black/60 px-5 py-3 text-sm font-medium uppercase tracking-[0.2em] text-stone-300 hover:border-white/50 hover:text-white">
                Войти
              </button>
            </form>
            {error && <p className="text-sm text-red-500">{error}</p>}
          </div>
        </Modal>
      )}

      {panel === "lobby" && (session || pending) && (
        <Modal title="Комната" onClose={backToNet}>
          <div className="space-y-4">
            <div className="text-center">
              <p className="text-xs uppercase tracking-[0.3em] text-stone-500">Код комнаты — отправьте друзьям</p>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(session?.code ?? pending!.code).catch(() => {});
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
                className="mt-1 inline-flex select-text items-center gap-3 text-4xl font-bold tracking-[0.3em] text-red-500"
              >
                <span data-testid="room-code">{session?.code ?? pending!.code}</span>
                {copied ? <Check size={22} /> : <Copy size={22} className="text-stone-500" />}
              </button>
            </div>

            {!session && !error && <p className="animate-pulse text-center text-sm uppercase tracking-widest text-amber-400">Подключение…</p>}
            {error && (
              <p role="alert" className="border border-red-800 bg-red-950/40 px-3 py-2 text-center text-sm text-red-500">
                {error}
              </p>
            )}
            {session?.warning && <p className="text-center text-sm text-red-500">{session.warning}</p>}

            <ul className="space-y-1">
              {Array.from({ length: MAX_PLAYERS }, (_, i) => session?.players[i]).map((p, i) => (
                <li key={p?.id ?? i} className={cn("flex items-center justify-between border border-white/5 px-3 py-1.5", p ? "bg-white/5" : "opacity-30")}>
                  <span className="flex items-center gap-2 text-stone-200">
                    <User size={15} />
                    {p ? p.name : "Свободное место"}
                    {p?.mic && <Mic size={14} className="text-emerald-400" />}
                  </span>
                  {p && (
                    <span className="text-xs uppercase tracking-widest text-stone-500">
                      {p.id === "host" ? "хост · " : ""}
                      {p.gender === "male" ? "муж." : "жен."}
                    </span>
                  )}
                </li>
              ))}
            </ul>

            {session &&
              difficultyPicker(
                session.difficulty,
                (difficulty) => {
                  session.difficulty = difficulty;
                  set({ difficulty });
                  session.syncLobby();
                },
                !session.isHost,
              )}

            {(session ? session.isHost : pending!.mode === "host") ? (
              <Button
                primary
                className="w-full py-4 text-base"
                disabled={!session}
                onClick={() => session?.start({ difficulty: session.difficulty, items: createItems(), players: session.players })}
              >
                {session ? `Начать игру (${session.players.length}/${MAX_PLAYERS})` : error ? "Начать игру" : "Подключение…"}
              </Button>
            ) : (
              session && <p className="animate-pulse text-center text-sm uppercase tracking-widest text-stone-400">Ждём, пока хост начнёт игру…</p>
            )}

            {session && (
              <>
                <MicButton session={session} />
                <LobbyChat session={session} />
              </>
            )}

            {!session && error && (
              <Button primary className="w-full" onClick={() => connect(pending!.mode, pending!.mode === "host" ? makeCode() : pending!.code)}>
                Повторить
              </Button>
            )}
            <Button className="w-full" onClick={backToNet}>
              <ArrowLeft size={15} /> {session ? "Покинуть комнату" : "Назад"}
            </Button>
          </div>
        </Modal>
      )}

      {panel === "leaders" && (
        <Modal title="Таблица лидеров" onClose={() => open("main")} wide>
          <Leaderboard />
        </Modal>
      )}

      {panel === "settings" && (
        <Modal title="Настройки" onClose={() => open("main")}>
          <SettingsForm settings={settings} onChange={onSettings} />
        </Modal>
      )}

      {panel === "controls" && (
        <Modal title="Управление" onClose={() => open("main")} wide>
          <div className="grid gap-6 text-sm text-stone-300 sm:grid-cols-2">
            <div>
              <h3 className="mb-3 uppercase tracking-widest text-red-500">Компьютер</h3>
              {[
                ["W A S D", "Движение"],
                ["Мышь", "Осмотр"],
                ["Shift", "Бег"],
                ["E", "Дверь, предмет, шкаф"],
                ["F", "Фонарик"],
                ["Enter", "Чат (сетевая игра)"],
                ["M", "Микрофон (сетевая игра)"],
                ["Esc", "Пауза"],
              ].map(([k, v]) => (
                <p key={k} className="flex justify-between border-b border-white/5 py-1.5">
                  <kbd className="text-stone-100">{k}</kbd>
                  <span className="text-stone-500">{v}</span>
                </p>
              ))}
            </div>
            <div>
              <h3 className="mb-3 uppercase tracking-widest text-red-500">Телефон</h3>
              <p className="py-1">Левая половина экрана — джойстик.</p>
              <p className="py-1">Правая половина — осмотр.</p>
              <p className="py-1">Кнопки: действие, фонарь, бег, пауза.</p>
              <h3 className="mb-2 mt-4 uppercase tracking-widest text-red-500">Как выжить</h3>
              <p className="text-stone-400">
                Соберите 5 ключ-карт и откройте ворота. Она слышит бег и двери и замечает свет. Прячьтесь в шкафы, пока она вас не видит. Батарейки лечат и
                заряжают фонарь.
              </p>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
