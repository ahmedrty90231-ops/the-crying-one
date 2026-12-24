import Peer, { type DataConnection, type PeerOptions } from "peerjs";
import type { Difficulty, LobbyPlayer, MatchConfig, MonsterState, PlayerState } from "./types";

export const MAX_PLAYERS = 6;
const PREFIX = "thecryingone-v1-";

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

export type Message =
  | { t: "hello"; name: string; gender: LobbyPlayer["gender"] }
  | { t: "welcome"; id: string }
  | { t: "lobby"; players: LobbyPlayer[]; difficulty: Difficulty }
  | { t: "reject"; reason: string }
  | { t: "start"; config: MatchConfig }
  | { t: "state"; state: PlayerState }
  | { t: "door"; id: number }
  | { t: "pickup"; id: number }
  | { t: "granted"; id: number }
  | { t: "exit" }
  | { t: "hit" }
  | { t: "toast"; text: string }
  | Snapshot;

const options: PeerOptions = {
  config: {
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
      { urls: "stun:stun2.l.google.com:19302" },
      { urls: "stun:stun3.l.google.com:19302" },
      { urls: "stun:stun4.l.google.com:19302" },
    ],
  },
};

const clean = (s: unknown) => String(s ?? "").slice(0, 16) || "Игрок";

export class Session {
  isHost: boolean;
  code: string;
  id: string;
  players: LobbyPlayer[] = [];
  difficulty: Difficulty = "medium";
  started = false;
  onLobby: () => void = () => {};
  onStart: (c: MatchConfig) => void = () => {};
  onGame: (msg: Message, from: string) => void = () => {};
  onLeave: (id: string) => void = () => {};
  onClosed: (reason: string) => void = () => {};
  private peer: Peer;
  private conns = new Map<string, DataConnection>();
  private destroyed = false;
  private onPageHide = () => this.destroy();

  private constructor(peer: Peer, isHost: boolean, code: string) {
    this.peer = peer;
    this.isHost = isHost;
    this.code = code;
    this.id = isHost ? "host" : "";
    // tell the others immediately when the tab is closed
    addEventListener("pagehide", this.onPageHide);
    peer.on("disconnected", () => {
      // signalling lost: existing data channels keep working, try to restore
      if (!this.destroyed && !peer.destroyed) peer.reconnect();
    });
  }

  static host(name: string, gender: LobbyPlayer["gender"], difficulty: Difficulty, tries = 0): Promise<Session> {
    const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const code = Array.from({ length: 5 }, () => abc[Math.floor(Math.random() * abc.length)]).join("");
    return new Promise((resolve, reject) => {
      const peer = new Peer(PREFIX + code, options);
      const timer = setTimeout(() => {
        peer.destroy();
        reject(new Error("Сервер сигнализации не отвечает. Проверьте интернет."));
      }, 15000);
      peer.once("open", () => {
        clearTimeout(timer);
        const s = new Session(peer, true, code);
        s.difficulty = difficulty;
        s.players = [{ id: "host", name: clean(name), gender }];
        peer.on("connection", (c) => s.accept(c));
        resolve(s);
      });
      peer.once("error", (e: { type?: string }) => {
        clearTimeout(timer);
        peer.destroy();
        if (e.type === "unavailable-id" && tries < 3) resolve(Session.host(name, gender, difficulty, tries + 1));
        else reject(new Error("Не удалось создать комнату: " + (e.type ?? "ошибка сети")));
      });
    });
  }

  static join(codeRaw: string, name: string, gender: LobbyPlayer["gender"]): Promise<Session> {
    const code = codeRaw.trim().toUpperCase();
    return new Promise((resolve, reject) => {
      const peer = new Peer(options);
      let settled = false;
      const fail = (msg: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        peer.destroy();
        reject(new Error(msg));
      };
      const timer = setTimeout(() => fail("Не удалось подключиться. Проверьте код комнаты и сеть."), 20000);
      peer.on("error", (e: { type?: string }) =>
        fail(e.type === "peer-unavailable" ? "Комната с таким кодом не найдена." : "Ошибка сети: " + (e.type ?? "?")),
      );
      peer.once("open", () => {
        const conn = peer.connect(PREFIX + code, { reliable: true });
        const s = new Session(peer, false, code);
        s.conns.set("host", conn);
        conn.on("open", () => void conn.send({ t: "hello", name: clean(name), gender } satisfies Message));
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
            s.onLobby();
          } else if (msg.t === "start") {
            s.started = true;
            s.onStart(msg.config);
          } else s.onGame(msg, "host");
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
            ? "Комната заполнена (6/6)."
            : "";
        if (reason) {
          void conn.send({ t: "reject", reason } satisfies Message);
          return;
        }
        id = conn.peer;
        this.conns.set(id, conn);
        this.players = [...this.players, { id, name: clean(msg.name), gender: msg.gender === "female" ? "female" : "male" }];
        void conn.send({ t: "welcome", id } satisfies Message);
        this.syncLobby();
      } else if (id) this.onGame(msg, id);
    });
    const gone = () => {
      if (!id || !this.conns.delete(id)) return;
      this.players = this.players.filter((p) => p.id !== id);
      this.onLeave(id);
      if (!this.started) this.syncLobby();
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
    this.onLobby();
  }

  start(config: MatchConfig) {
    this.started = true;
    this.broadcast({ t: "start", config });
    this.onStart(config);
  }

  /** client → host */
  send(msg: Message) {
    const c = this.conns.get("host");
    if (c?.open) void c.send(msg);
  }

  sendTo(id: string, msg: Message) {
    const c = this.conns.get(id);
    if (c?.open) void c.send(msg);
  }

  broadcast(msg: Message) {
    for (const c of this.conns.values()) if (c.open) void c.send(msg);
  }

  destroy() {
    this.destroyed = true;
    removeEventListener("pagehide", this.onPageHide);
    this.peer.destroy();
  }
}
