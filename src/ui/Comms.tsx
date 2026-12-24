import { useEffect, useRef, useState } from "react";
import { MessageSquare, Mic, MicOff, Send } from "lucide-react";
import type { Game } from "../game/engine";
import type { ChatEntry, Session } from "../game/net";
import { isTouch } from "../game/settings";
import { cn } from "../utils/cn";

/** Re-render on roster / chat / microphone changes of the session */
export function useSession(session: Session | null) {
  const [, setVersion] = useState(0);
  useEffect(() => {
    if (!session) return;
    setVersion((v) => v + 1);
    return session.subscribe(() => setVersion((v) => v + 1));
  }, [session]);
}

const typingIn = (e: KeyboardEvent) => e.target instanceof HTMLInputElement && e.target.type !== "range";

/** M toggles the microphone */
export function useMicKey(session: Session | null) {
  useEffect(() => {
    if (!session) return;
    const key = (e: KeyboardEvent) => {
      if (e.code === "KeyM" && !e.repeat && !typingIn(e) && !e.ctrlKey && !e.metaKey) void session.voice.toggle();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [session]);
}

function Line({ m, self }: { m: ChatEntry; self: string }) {
  return (
    <p className="break-words leading-snug">
      <span className={cn("mr-1.5 font-medium", m.from === self ? "text-red-400" : "text-emerald-300")}>{m.name}:</span>
      <span className="text-stone-200">{m.text}</span>
    </p>
  );
}

function ChatForm({ session, autoFocus, onDone }: { session: Session; autoFocus?: boolean; onDone?: () => void }) {
  const [text, setText] = useState("");
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        session.sendChat(text);
        setText("");
        onDone?.();
      }}
    >
      <input
        value={text}
        autoFocus={autoFocus}
        maxLength={160}
        placeholder="Сообщение…"
        enterKeyHint="send"
        aria-label="Сообщение в чат"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onDone?.();
          }
        }}
        className="min-w-0 flex-1 border border-white/15 bg-black/80 px-3 py-2 text-base text-stone-100 outline-none focus:border-red-700"
      />
      <button type="submit" aria-label="Отправить" className="border border-red-800 bg-red-950/80 px-3 text-red-50 hover:bg-red-800">
        <Send size={16} />
      </button>
    </form>
  );
}

export function LobbyChat({ session }: { session: Session }) {
  const log = useRef<HTMLDivElement>(null);
  const last = session.chat.at(-1)?.n;
  const box = useRef<HTMLDivElement>(null);
  // Enter jumps into the chat input (buttons keep their normal keyboard behaviour)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.code !== "Enter" && e.code !== "NumpadEnter") || e.target !== document.body) return;
      e.preventDefault();
      box.current?.querySelector("input")?.focus();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [last]);
  return (
    <div ref={box}>
      <p className="mb-2 text-xs uppercase tracking-[0.3em] text-stone-500">Чат комнаты <span className="normal-case tracking-normal text-stone-600">· Enter</span></p>
      <div ref={log} className="mb-2 h-24 select-text space-y-1 overflow-y-auto border border-white/5 bg-black/60 p-2 text-sm">
        {session.chat.length === 0 && <p className="text-stone-600">Сообщений пока нет</p>}
        {session.chat.map((m) => (
          <Line key={m.n} m={m} self={session.id} />
        ))}
      </div>
      <ChatForm session={session} />
    </div>
  );
}

export function MicButton({ session }: { session: Session }) {
  const v = session.voice;
  return (
    <div>
      <button
        type="button"
        onClick={() => void v.toggle()}
        className={cn(
          "flex w-full items-center justify-center gap-2 border px-4 py-2.5 text-sm uppercase tracking-[0.2em]",
          v.on ? "border-emerald-600 bg-emerald-950/60 text-emerald-200" : "border-white/15 bg-black/60 text-stone-300 hover:text-white",
        )}
      >
        {v.on ? <Mic size={16} /> : <MicOff size={16} />}
        {v.busy ? "Запрос доступа…" : v.on ? "Микрофон включён" : "Включить микрофон"}
        {!isTouch && <kbd className="border border-white/30 px-1.5 text-xs">M</kbd>}
      </button>
      {v.error && <p className="mt-1 text-sm text-red-500">{v.error}</p>}
    </div>
  );
}

/** In-game chat: corner notifications, input, chat and microphone icons */
export function GameComms({ session, game, active }: { session: Session; game: React.RefObject<Game | null>; active: boolean }) {
  useSession(session);
  useMicKey(session);
  const [open, setOpen] = useState(false);
  const [since] = useState(() => Date.now());

  const show = (v: boolean) => {
    setOpen(v);
    game.current?.setTyping(v);
  };

  useEffect(() => {
    if (!active) {
      if (open) show(false);
      return;
    }
    const key = (e: KeyboardEvent) => {
      if ((e.code !== "Enter" && e.code !== "NumpadEnter") || e.repeat || typingIn(e)) return;
      e.preventDefault();
      show(true);
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });

  const icon = "pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full border bg-black/55";
  const v = session.voice;
  const talking = session.players.filter((p) => p.mic);

  return (
    <div className="pointer-events-none absolute inset-0 z-20">
      {active && (
        <div className={cn("absolute top-4 flex gap-2", isTouch ? "right-[4.25rem]" : "right-4")}>
          <button
            type="button"
            aria-label="Чат"
            title="Чат (Enter)"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => show(!open)}
            className={cn(icon, "border-white/25 text-stone-200")}
          >
            <MessageSquare size={18} />
          </button>
          <button
            type="button"
            aria-label="Микрофон"
            title="Микрофон (M)"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void v.toggle()}
            className={cn(icon, v.on ? "border-emerald-500 text-emerald-300" : "border-white/25 text-stone-400")}
          >
            {v.on ? <Mic size={18} /> : <MicOff size={18} />}
          </button>
        </div>
      )}

      <div className="absolute right-4 top-[4.5rem] flex w-72 max-w-[60vw] flex-col items-end gap-1 text-sm">
        {talking.length > 0 && (
          <p className="flex items-center gap-1 text-xs text-emerald-300/80">
            <Mic size={12} /> {talking.map((p) => p.name).join(", ")}
          </p>
        )}
        {v.error && <p className="bg-black/70 px-2 py-1 text-right text-xs text-red-400">{v.error}</p>}
        {!open &&
          session.chat
            .filter((m) => m.at >= since)
            .slice(-4)
            .map((m) => (
              <div key={m.n} className="chat-toast max-w-full border-r-2 border-red-800 bg-black/70 px-3 py-1.5 text-right">
                <Line m={m} self={session.id} />
              </div>
            ))}
      </div>

      {open && (
        // kept at the top so that a phone keyboard does not cover it
        <div className="pointer-events-auto absolute left-1/2 top-[4.5rem] w-[min(26rem,92vw)] -translate-x-1/2 space-y-2 bg-black/80 p-3">
          <div className="flex max-h-32 flex-col-reverse overflow-y-auto text-sm">
            <div className="space-y-1">
              {session.chat.slice(-12).map((m) => (
                <Line key={m.n} m={m} self={session.id} />
              ))}
            </div>
          </div>
          <ChatForm session={session} autoFocus onDone={() => show(false)} />
          <p className="text-[10px] uppercase tracking-widest text-stone-500">Enter — отправить · Esc — закрыть</p>
        </div>
      )}
    </div>
  );
}
