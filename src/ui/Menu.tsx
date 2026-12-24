import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, Copy, Gamepad2, LogIn, Plus, Settings as Cog, Skull, Trophy, User, Users } from "lucide-react";
import { startMenuScene } from "../game/menuScene";
import { unlockAudio } from "../game/audio";
import { createItems } from "../game/engine";
import { MAX_PLAYERS, Session } from "../game/net";
import { saveProfile } from "../game/settings";
import { DIFFICULTY, type Difficulty, type Gender, type MatchConfig, type Profile, type Settings } from "../game/types";
import { cn } from "../utils/cn";
import { Button, Modal, SettingsForm } from "./common";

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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(notice);
  const [session, setSession] = useState<Session | null>(null);
  const [, setVersion] = useState(0);
  const [copied, setCopied] = useState(false);
  const bg = useRef<HTMLDivElement>(null);
  const handedOff = useRef(false);
  const sessionRef = useRef<Session | null>(null);
  const alive = useRef(true);

  useEffect(() => startMenuScene(bg.current!, settings.quality), [settings.quality]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (!handedOff.current) sessionRef.current?.destroy();
    };
  }, []);

  const set = (patch: Partial<Profile>) => {
    const next = { ...profile, ...patch };
    onProfile(next);
    saveProfile(next);
  };

  const leave = () => {
    session?.destroy();
    sessionRef.current = null;
    setSession(null);
  };

  const attach = (s: Session) => {
    if (!alive.current) return s.destroy();
    sessionRef.current = s;
    setSession(s);
    setPanel("lobby");
    s.onLobby = () => setVersion((v) => v + 1);
    s.onStart = (config) => {
      handedOff.current = true;
      onPlay(config, s);
    };
    s.onClosed = (reason) => {
      s.destroy();
      sessionRef.current = null;
      setSession(null);
      setError(reason);
      setPanel("net");
    };
  };

  const connect = async (fn: () => Promise<Session>) => {
    void unlockAudio();
    setBusy(true);
    setError("");
    try {
      attach(await fn());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const open = (p: Panel) => {
    void unlockAudio();
    setError("");
    setPanel(p);
  };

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

      <div className="relative z-10 flex h-full max-w-xl flex-col justify-center overflow-y-auto px-6 py-6 sm:px-14">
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
        </nav>
        {error && panel === "main" && <p className="mt-4 border-l-2 border-red-700 pl-3 text-sm text-red-300">{error}</p>}
      </div>

      {panel === "solo" && (
        <Modal title="Новая игра" onClose={() => open("main")}>
          <div className="space-y-5">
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
            <label className="block">
              <span className="mb-2 block text-xs uppercase tracking-[0.3em] text-stone-500">Ваше имя</span>
              <input
                value={profile.name}
                maxLength={16}
                onChange={(e) => set({ name: e.target.value })}
                className="w-full border border-white/15 bg-black px-3 py-2.5 text-stone-100 outline-none focus:border-red-700"
              />
            </label>
            {characterPicker}
            {difficultyPicker(profile.difficulty, (difficulty) => set({ difficulty }))}
            <Button primary className="w-full" disabled={busy} onClick={() => connect(() => Session.host(profile.name, profile.gender, profile.difficulty))}>
              <Plus size={16} /> Создать комнату
            </Button>
            <div className="flex gap-2">
              <input
                value={code}
                placeholder="КОД"
                maxLength={5}
                onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
                className="min-w-0 flex-1 border border-white/15 bg-black px-3 text-center text-xl tracking-[0.5em] text-stone-100 outline-none focus:border-red-700"
              />
              <Button disabled={busy || code.length < 5} onClick={() => connect(() => Session.join(code, profile.name, profile.gender))}>
                Войти
              </Button>
            </div>
            {busy && <p className="animate-pulse text-sm text-stone-400">Соединение…</p>}
            {error && <p className="text-sm text-red-400">{error}</p>}
          </div>
        </Modal>
      )}

      {panel === "lobby" && session && (
        <Modal
          title="Комната"
          onClose={() => {
            leave();
            open("net");
          }}
        >
          <div className="space-y-5">
            <div className="text-center">
              <p className="text-xs uppercase tracking-[0.3em] text-stone-500">Код комнаты — отправьте друзьям</p>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(session.code);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
                className="mt-1 inline-flex items-center gap-3 text-4xl font-bold tracking-[0.35em] text-red-500"
              >
                {session.code}
                {copied ? <Check size={22} /> : <Copy size={22} className="text-stone-500" />}
              </button>
            </div>
            <ul className="space-y-1">
              {Array.from({ length: MAX_PLAYERS }, (_, i) => session.players[i]).map((p, i) => (
                <li key={p?.id ?? i} className={cn("flex items-center justify-between border border-white/5 px-3 py-2", p ? "bg-white/5" : "opacity-30")}>
                  <span className="flex items-center gap-2 text-stone-200">
                    <User size={15} />
                    {p ? p.name : "Свободное место"}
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
            {difficultyPicker(
              session.difficulty,
              (difficulty) => {
                session.difficulty = difficulty;
                set({ difficulty });
                session.syncLobby();
              },
              !session.isHost,
            )}
            {session.isHost ? (
              <Button
                primary
                className="w-full py-4 text-base"
                onClick={() => session.start({ difficulty: session.difficulty, items: createItems(), players: session.players })}
              >
                Начать ({session.players.length}/{MAX_PLAYERS})
              </Button>
            ) : (
              <p className="animate-pulse text-center text-sm uppercase tracking-widest text-stone-400">Ждём, пока хост начнёт игру…</p>
            )}
            <Button
              className="w-full"
              onClick={() => {
                leave();
                open("net");
              }}
            >
              <ArrowLeft size={15} /> Покинуть комнату
            </Button>
          </div>
        </Modal>
      )}

      {panel === "leaders" && (
        <Modal title="Таблица лидеров" onClose={() => open("main")}>
          <div className="py-8 text-center text-stone-400">
            <Trophy size={38} className="mx-auto mb-3 text-stone-600" />
            Рекорды появятся на этапе 2 вместе с финальной катсценой и экраном победы.
          </div>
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
