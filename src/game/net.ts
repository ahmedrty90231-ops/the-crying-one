import Peer, { type DataConnection, type PeerOptions } from "peerjs";
import type { Difficulty, LobbyPlayer, MatchConfig, MonsterState, PlayerState } from "./types";
import { Voice } from "./voice";

export const MAX_PLAYERS = 6;
export const CODE_LENGTH = 6;
const PREFIX = "crying-one-";

export type Snapshot = {
  t: "snap";
  players: PlayerState[];
  monster: MonsterState;
  doors: string;
  taken: number[];
  keys: number;
  won: boolean;
  time: number;
};

export interface ChatEntry {
  n: number;
  from: string;
  name: string;
  text: string;
  at: number;
}

export type Message =
  | { t: "hello"; name: string; gender: LobbyPlayer["gender"] }
  | { t: "welcome"; id: string }
  | { t: "lobby"; players: LobbyPlayer[]; difficulty: Difficulty }
  | { t: "reject"; reason: string }
  | { t: "start"; config: MatchConfig }
  | { t: "say"; text: string }
  | { t: "chat"; from: string; name: string; text: string }
  | { t: "mic"; on: boolean }
  | { t: "state"; state: PlayerState }
  | { t: "door"; id: number }
  | { t: "pickup"; id: number }
  | { t: "granted"; id: number }
  | { t: "revive"; id: string }
  | { t: "revived" }
  | { t: "exit" }
  | { t: "hit" }
  | { t: "toast"; text: string }
  | Snapshot;

const options: PeerOptions = {
  config: {
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
      // public PeerJS relay: fallback for mobile / strict NAT networks
      {
        urls: ["turn:eu-0.turn.peerjs.com:3478", "turn:us-0.turn.peerjs.com:3478"],
        username: "peerjs",
        credential: "peerjsp",
      },
    ],
    sdpSemantics: "unified-plan",
  },
};

const cleanName = (s: unknown) => String(s ?? "").trim().slice(0, 16) || "Игрок";
const cleanText = (s: unknown) => String(s ?? "").trim().slice(0, 160);

export function makeCode() {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({ length: CODE_LENGTH }, () => abc[Math.floor(Math.random() * abc.length)]).join("");
}

export function describeError(type?: string) {
  switch (type) {
    case "peer-unavailable":
      return "Комната с таким кодом не найдена. Проверьте код — хост должен оставаться в лобби.";
    case "network":
    case "server-error":
    case "socket-error":
    case "socket-closed":
    case "disconnected":
      return "Сервер PeerJS не отвечает. Проверьте интернет и попробуйте ещё раз.";
    case "browser-incompatible":
      return "Этот браузер не поддерживает WebRTC.";
    case "unavailable-id":
      return "Код комнаты занят. Попробуйте создать комнату ещё раз.";
    default:
      return `Ошибка соединения (${type ?? "неизвестная"}).`;
  }
}

export class Session {
  isHost: boolean;
  code: string;
  id: string;
  players: LobbyPlayer[] = [];
  difficulty: Difficulty = "medium";
  started = false;
  chat: ChatEntry[] = [];
  /** non-empty when the signalling server connection is lost */
  warning = "";
  voice: Voice;
  onStart: (c: MatchConfig) => void = () => {};
  onGame: (msg: Message, from: string) => void = () => {};
  onLeave: (id: string) => void = () => {};
  onClosed: (reason: string) => void = () => {};
  private peer: Peer;
  private conns = new Map<string, DataConnection>();
  private listeners = new Set<() => void>();
  private chatN = 0;
  private sentMic = false;
  private destroyed = false;
  private onPageHide = () => this.destroy();

  private constructor(peer: Peer, isHost: boolean, code: string) {
    this.peer = peer;
    this.isHost = isHost;
    this.code = code;
    this.id = isHost ? "host" : "";
    this.voice = new Voice(
      peer,
      () => this.players.filter((p) => p.id !== this.id).map((p) => (p.id === "host" ? PREFIX + this.code : p.id)),
      () => this.voiceChanged(),
    );
    // tell the others immediately when the tab is closed
    addEventListener("pagehide", this.onPageHide);
    peer.on("disconnected", () => {
      // signalling lost: existing data channels keep working, try to restore
      this.warning = "Потеряна связь с сервером PeerJS, переподключаемся… Новые игроки пока не смогут войти.";
      this.emit();
      setTimeout(() => {
        if (!this.destroyed && !peer.destroyed && peer.disconnected) peer.reconnect();
      }, 2000);
    });
    peer.on("open", () => {
      this.warning = "";
      this.emit();
    });
  }

  /** UI subscription: roster, chat, microphone, connection warnings */
  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  private emit() {
    for (const fn of this.listeners) fn();
  }

  static host(
    name: string,
    gender: LobbyPlayer["gender"],
    difficulty: Difficulty,
    code = makeCode(),
    tries = 0,
  ): Promise<Session> {
    return new Promise((resolve, reject) => {
      let peer: Peer;
      try {
        peer = new Peer(PREFIX + code, options);
      } catch {
        reject(new Error(describeError("browser-incompatible")));
        return;
      }
      const timer = setTimeout(() => {
        peer.destroy();
        reject(new Error("Сервер PeerJS не ответил за 12 секунд. Проверьте интернет и попробуйте ещё раз."));
      }, 12000);
      // only valid until the room is open: a later error must not destroy the room
      const onError = (e: { type?: string }) => {
        clearTimeout(timer);
        peer.destroy();
        if (e.type === "unavailable-id" && tries < 3)
          resolve(Session.host(name, gender, difficulty, makeCode(), tries + 1));
        else reject(new Error(describeError(e.type)));
      };
      peer.on("error", onError);
      peer.once("open", () => {
        clearTimeout(timer);
        peer.off("error", onError);
        peer.on("error", (e) => console.warn("peer:", e.type));
        const s = new Session(peer, true, code);
        s.difficulty = difficulty;
        s.players = [{ id: "host", name: cleanName(name), gender }];
        peer.on("connection", (c) => s.accept(c));
        resolve(s);
      });
    });
  }

  static join(codeRaw: string, name: string, gender: LobbyPlayer["gender"]): Promise<Session> {
    const code = codeRaw.trim().toUpperCase();
    return new Promise((resolve, reject) => {
      let peer: Peer;
      try {
        peer = new Peer(options);
      } catch {
        reject(new Error(describeError("browser-incompatible")));
        return;
      }
      let settled = false;
      let opened = false;
      const fail = (msg: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        peer.destroy();
        reject(new Error(msg));
      };
      const timer = setTimeout(
        () =>
          fail(
            opened
              ? "Комната найдена, но прямое соединение не установилось. Попробуйте другую сеть (Wi-Fi вместо мобильной)."
              : "Сервер PeerJS не отвечает. Проверьте интернет и попробуйте ещё раз.",
          ),
        20000,
      );
      peer.on("error", (e) => fail(describeError(e.type)));
      peer.once("open", () => {
        opened = true;
        const conn = peer.connect(PREFIX + code, { reliable: true });
        const s = new Session(peer, false, code);
        s.conns.set("host", conn);
        conn.on("open", () => void conn.send({ t: "hello", name: cleanName(name), gender } satisfies Message));
        conn.on("data", (raw) => {
          const msg = raw as Message;
          if (msg.t === "welcome") s.id = msg.id;
          else if (msg.t === "reject") fail(msg.reason);
          else if (msg.t === "lobby") {
            s.players = msg.players;
            s.difficulty = msg.difficulty;
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              resolve(s);
            }
            s.voice.sync();
            s.emit();
          } else if (msg.t === "start") {
            s.started = true;
            s.onStart(msg.config);
          } else if (msg.t === "chat") s.addChat(msg.from, msg.name, msg.text);
          else s.onGame(msg, "host");
        });
        const lost = () => {
          if (!settled) fail("Хост разорвал соединение.");
          else if (!s.destroyed) s.onClosed("Связь с хостом потеряна.");
        };
        conn.on("close", lost);
        conn.on("error", lost);
      });
    });
  }

  private accept(conn: DataConnection) {
    let id = "";
    conn.on("data", (raw) => {
      const msg = raw as Message;
      if (msg.t === "hello") {
        if (id) return;
        const reason = this.started
          ? "Игра в этой комнате уже началась."
          : this.players.length >= MAX_PLAYERS
            ? `Комната заполнена (${MAX_PLAYERS}/${MAX_PLAYERS}).`
            : "";
        if (reason) {
          void conn.send({ t: "reject", reason } satisfies Message);
          return;
        }
        id = conn.peer;
        this.conns.set(id, conn);
        this.players = [
          ...this.players,
          { id, name: cleanName(msg.name), gender: msg.gender === "female" ? "female" : "male" },
        ];
        void conn.send({ t: "welcome", id } satisfies Message);
        this.syncLobby();
      } else if (!id) return;
      else if (msg.t === "say") this.relayChat(id, msg.text);
      else if (msg.t === "mic") this.setMic(id, !!msg.on);
      else this.onGame(msg, id);
    });
    const gone = () => {
      if (!id || !this.conns.delete(id)) return;
      this.players = this.players.filter((p) => p.id !== id);
      this.onLeave(id);
      this.syncLobby();
    };
    conn.on("close", gone);
    conn.on("error", gone);
    conn.on("iceStateChanged", (state) => {
      if (state === "failed" || state === "closed" || state === "disconnected")
        setTimeout(() => {
          const s = conn.peerConnection?.iceConnectionState;
          if (s !== "connected" && s !== "completed") gone();
        }, 6000);
    });
  }

  syncLobby() {
    this.broadcast({ t: "lobby", players: this.players, difficulty: this.difficulty });
    this.voice.sync();
    this.emit();
  }

  start(config: MatchConfig) {
    this.started = true;
    this.broadcast({ t: "start", config });
    this.onStart(config);
  }

  /* ---------------- text chat ---------------- */

  sendChat(text: string) {
    const clean = cleanText(text);
    if (!clean) return;
    if (this.isHost) this.relayChat("host", clean);
    else this.send({ t: "say", text: clean });
  }

  /** host: stamp the author and deliver to everybody */
  private relayChat(from: string, raw: string) {
    const text = cleanText(raw);
    const author = this.players.find((p) => p.id === from);
    if (!text || !author) return;
    this.broadcast({ t: "chat", from, name: author.name, text });
    this.addChat(from, author.name, text);
  }

  private addChat(from: string, name: string, text: string) {
    this.chat = [...this.chat.slice(-49), { n: ++this.chatN, from, name, text, at: Date.now() }];
    this.emit();
  }

  /* ---------------- voice ---------------- */

  private voiceChanged() {
    if (this.voice.on !== this.sentMic) {
      this.sentMic = this.voice.on;
      if (this.isHost) this.setMic("host", this.voice.on);
      else this.send({ t: "mic", on: this.voice.on });
    }
    this.emit();
  }

  private setMic(id: string, mic: boolean) {
    this.players = this.players.map((p) => (p.id === id ? { ...p, mic } : p));
    this.syncLobby();
  }

  /* ---------------- transport ---------------- */

  /** client → host */
  send(msg: Message) {
    this.sendTo("host", msg);
  }

  sendTo(id: string, msg: Message) {
    const c = this.conns.get(id);
    if (!c?.open) return;
    // drop periodic updates instead of queueing them on a slow link
    if ((msg.t === "snap" || msg.t === "state") && (c.dataChannel?.bufferedAmount ?? 0) > 128_000) return;
    void c.send(msg);
  }

  broadcast(msg: Message) {
    for (const id of this.conns.keys()) this.sendTo(id, msg);
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    removeEventListener("pagehide", this.onPageHide);
    this.voice.destroy();
    this.listeners.clear();
    this.peer.destroy();
  }
}
