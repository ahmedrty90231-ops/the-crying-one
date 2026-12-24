import { getRelaySockets as mqttSockets, joinRoom as joinMqtt } from "@trystero-p2p/mqtt";
import { getRelaySockets as nostrSockets, joinRoom as joinNostr, selfId, type DataPayload, type JoinRoomConfig, type Room } from "trystero";
import type { Difficulty, LobbyPlayer, MatchConfig, MonsterState, PlayerState } from "./types";
import { Voice } from "./voice";

export const MAX_PLAYERS = 6;
export const CODE_LENGTH = 6;
const APP_ID = "the-crying-one-v2";
const HOST_TIMEOUT = 20_000;
const JOIN_TIMEOUT = 40_000;
/** how long a peer may stay without any channel before he counts as gone */
const LEAVE_GRACE = 4000;

/**
 * No central server: WebRTC offers travel through public Nostr relays AND public
 * MQTT brokers at the same time. If one network is blocked, the other carries on.
 */
const STRATEGIES = [
  { name: "nostr", join: joinNostr, sockets: nostrSockets, redundancy: 7 },
  { name: "mqtt", join: joinMqtt, sockets: mqttSockets, redundancy: 4 },
] as const;

const rtcConfig: RTCConfiguration = {
  iceServers: [
    { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
    { urls: ["stun:stun2.l.google.com:19302", "stun:global.stun.twilio.com:3478"] },
    // free public relay: last resort for strict / mobile NAT
    {
      urls: ["turn:eu-0.turn.peerjs.com:3478", "turn:us-0.turn.peerjs.com:3478"],
      username: "peerjs",
      credential: "peerjsp",
    },
  ],
};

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

const cleanName = (s: unknown) => String(s ?? "").trim().slice(0, 16) || "Игрок";
const cleanText = (s: unknown) => String(s ?? "").trim().slice(0, 160);

export function makeCode() {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({ length: CODE_LENGTH }, () => abc[Math.floor(Math.random() * abc.length)]).join("");
}

interface Channel {
  room: Room;
  send: (msg: Message, peer: string) => Promise<void>;
}

/** true while at least one signalling relay is connected */
const relayOnline = () =>
  STRATEGIES.some((s) => Object.values(s.sockets()).some((ws) => (ws as WebSocket | undefined)?.readyState === 1));

/** a room must be fully left before the same code can be joined again */
let leaving: Promise<unknown> = Promise.resolve();
const settleLeave = () => Promise.race([leaving, new Promise((r) => setTimeout(r, 1500))]);

export class Session {
  isHost: boolean;
  code: string;
  /** "host" for the host, the network peer id for everybody else */
  id: string;
  players: LobbyPlayer[] = [];
  difficulty: Difficulty = "medium";
  started = false;
  chat: ChatEntry[] = [];
  /** non-empty while no signalling relay is reachable */
  warning = "";
  voice: Voice;
  onStart: (c: MatchConfig) => void = () => {};
  onGame: (msg: Message, from: string) => void = () => {};
  onLeave: (id: string) => void = () => {};
  onClosed: (reason: string) => void = () => {};

  private channels: Channel[] = [];
  /** peer id -> channels through which he is reachable (first one is used) */
  private links = new Map<string, Set<Channel>>();
  private leaveTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private hostPeer = "";
  private streams = new Map<string, MediaStream>();
  private published = new Map<string, Channel>();
  private busy = new Set<string>();
  private listeners = new Set<() => void>();
  private chatN = 0;
  private sentMic = false;
  private destroyed = false;
  private monitor: ReturnType<typeof setInterval>;
  /** pending join() of a client */
  private joining?: { name: string; gender: LobbyPlayer["gender"]; done: () => void; fail: (msg: string) => void };
  private onPageHide = () => this.destroy();

  private constructor(isHost: boolean, code: string) {
    this.isHost = isHost;
    this.code = code;
    this.id = isHost ? "host" : "";
    this.voice = new Voice(() => this.voiceChanged());

    const errors: unknown[] = [];
    for (const s of STRATEGIES) {
      try {
        const config: JoinRoomConfig = {
          appId: APP_ID,
          password: code,
          rtcConfig,
          relayConfig: { redundancy: s.redundancy, warnOnRelayFailure: false },
        };
        this.openChannel(s.join(config, code));
      } catch (e) {
        errors.push(e);
        console.warn(`[net] ${s.name}:`, e);
      }
    }
    if (!this.channels.length) throw errors[0];

    this.monitor = setInterval(() => {
      const warning = relayOnline() ? "" : "Нет связи с серверами сигнализации, переподключаемся… Новые игроки пока не смогут войти.";
      if (warning !== this.warning) {
        this.warning = warning;
        this.emit();
      }
      if (this.joining) this.sayHello();
    }, 2000);
    // tell the others immediately when the tab is closed
    addEventListener("pagehide", this.onPageHide);
  }

  private openChannel(room: Room) {
    const action = room.makeAction<DataPayload>("m");
    const channel: Channel = {
      room,
      send: (msg, peer) => action.send(msg as unknown as DataPayload, { target: peer }),
    };
    this.channels.push(channel);
    action.onMessage = (data, { peerId }) => this.receive(data as unknown as Message, peerId);
    room.onPeerJoin = (peer) => this.link(peer, channel);
    room.onPeerLeave = (peer) => this.unlink(peer, channel);
    room.onPeerStream = (stream, peer) => {
      this.streams.set(peer, stream);
      this.syncVoice();
    };
  }

  private link(peer: string, channel: Channel) {
    if (this.destroyed) return;
    clearTimeout(this.leaveTimers.get(peer));
    this.leaveTimers.delete(peer);
    let set = this.links.get(peer);
    if (!set) this.links.set(peer, (set = new Set()));
    set.add(channel);
    if (this.joining) this.sayHello();
    this.syncVoice();
  }

  private unlink(peer: string, channel: Channel) {
    if (this.destroyed) return;
    const set = this.links.get(peer);
    if (!set?.delete(channel)) return;
    if (this.published.get(peer) === channel) this.published.delete(peer);
    if (set.size) return this.syncVoice();
    this.leaveTimers.set(
      peer,
      setTimeout(() => this.gone(peer), LEAVE_GRACE),
    );
  }

  private gone(peer: string) {
    this.links.delete(peer);
    this.leaveTimers.delete(peer);
    this.streams.delete(peer);
    this.published.delete(peer);
    this.voice.stop(peer);
    if (this.isHost) {
      if (!this.players.some((p) => p.id === peer)) return;
      this.players = this.players.filter((p) => p.id !== peer);
      this.onLeave(peer);
      this.syncLobby();
    } else if (peer === this.hostPeer) {
      if (this.joining) this.joining.fail("Хост разорвал соединение.");
      else this.onClosed("Связь с хостом потеряна.");
    }
  }

  private sayHello() {
    if (!this.joining) return;
    const { name, gender } = this.joining;
    for (const peer of this.hostPeer ? [this.hostPeer] : this.links.keys())
      this.deliver(peer, { t: "hello", name, gender });
  }

  private receive(msg: Message, peer: string) {
    if (this.destroyed || !msg || typeof msg !== "object") return;
    if (this.isHost) {
      if (msg.t === "hello") this.accept(peer, msg);
      else if (!this.players.some((p) => p.id === peer)) return;
      else if (msg.t === "say") this.relayChat(peer, msg.text);
      else if (msg.t === "mic") this.setMic(peer, !!msg.on);
      else this.onGame(msg, peer);
      return;
    }
    if (msg.t === "welcome") {
      if (msg.id === selfId) {
        this.hostPeer = peer;
        this.id = selfId;
      }
      return;
    }
    if (msg.t === "reject") {
      if (!this.hostPeer) this.joining?.fail(msg.reason);
      return;
    }
    if (peer !== this.hostPeer) return; // only the host is authoritative
    if (msg.t === "lobby") {
      this.players = msg.players;
      this.difficulty = msg.difficulty;
      this.joining?.done();
      this.syncVoice();
      this.emit();
    } else if (msg.t === "start") {
      this.started = true;
      this.onStart(msg.config);
    } else if (msg.t === "chat") this.addChat(msg.from, msg.name, msg.text);
    else this.onGame(msg, "host");
  }

  /** host: a newcomer asks to join (may be repeated) */
  private accept(peer: string, msg: Extract<Message, { t: "hello" }>) {
    if (!this.players.some((p) => p.id === peer)) {
      const reason = this.started
        ? "Игра в этой комнате уже началась."
        : this.players.length >= MAX_PLAYERS
          ? `Комната заполнена (${MAX_PLAYERS}/${MAX_PLAYERS}).`
          : "";
      if (reason) return this.deliver(peer, { t: "reject", reason });
      this.players = [
        ...this.players,
        { id: peer, name: cleanName(msg.name), gender: msg.gender === "female" ? "female" : "male" },
      ];
    }
    this.deliver(peer, { t: "welcome", id: peer });
    this.syncLobby();
  }

  /** UI subscription: roster, chat, microphone, connection warnings */
  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  private emit() {
    for (const fn of this.listeners) fn();
  }

  /** Opens a room; resolves once a signalling relay is actually connected. */
  static async host(
    name: string,
    gender: LobbyPlayer["gender"],
    difficulty: Difficulty,
    code = makeCode(),
    signal?: AbortSignal,
  ): Promise<Session> {
    await settleLeave();
    const s = Session.create(true, code);
    s.difficulty = difficulty;
    s.players = [{ id: "host", name: cleanName(name), gender }];
    const started = Date.now();
    while (!relayOnline()) {
      if (signal?.aborted || Date.now() - started > HOST_TIMEOUT) {
        s.destroy();
        throw new Error("Не удалось связаться ни с одним сервером сигнализации (Nostr / MQTT). Проверьте интернет, VPN или блокировщик.");
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    return s;
  }

  static async join(
    codeRaw: string,
    name: string,
    gender: LobbyPlayer["gender"],
    signal?: AbortSignal,
  ): Promise<Session> {
    const code = codeRaw.trim().toUpperCase();
    await settleLeave();
    if (signal?.aborted) throw new Error("Отменено");
    const s = Session.create(false, code);
    return new Promise((resolve, reject) => {
      const finish = () => {
        s.joining = undefined;
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
      };
      const fail = (msg: string) => {
        finish();
        s.destroy();
        reject(new Error(msg));
      };
      const abort = () => fail("Отменено");
      const timer = setTimeout(
        () =>
          fail(
            relayOnline()
              ? `Комната ${code} не найдена или прямое соединение не установилось. Проверьте код (хост должен оставаться в лобби) или попробуйте другую сеть.`
              : "Нет связи с серверами сигнализации. Проверьте интернет, VPN или блокировщик.",
          ),
        JOIN_TIMEOUT,
      );
      signal?.addEventListener("abort", abort);
      s.joining = {
        name: cleanName(name),
        gender,
        fail,
        done: () => {
          finish();
          resolve(s);
        },
      };
      s.sayHello();
    });
  }

  private static create(isHost: boolean, code: string) {
    try {
      if (typeof RTCPeerConnection === "undefined") throw new Error("no WebRTC");
      return new Session(isHost, code);
    } catch (e) {
      console.warn(e);
      throw new Error("Не удалось запустить сеть: нужен HTTPS (или localhost) и браузер с поддержкой WebRTC.");
    }
  }

  syncLobby() {
    this.broadcast({ t: "lobby", players: this.players, difficulty: this.difficulty });
    this.syncVoice();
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
    this.syncVoice();
    this.emit();
  }

  private setMic(id: string, mic: boolean) {
    this.players = this.players.map((p) => (p.id === id ? { ...p, mic } : p));
    this.syncLobby();
  }

  /** send my microphone to the room members and play theirs */
  private syncVoice() {
    if (this.destroyed || !this.voice) return;
    const members = new Set(
      this.players.filter((p) => p.id !== this.id).map((p) => (p.id === "host" ? this.hostPeer : p.id)),
    );
    for (const peer of members) {
      const channel = this.links.get(peer)?.values().next().value;
      const stream = this.voice.stream;
      if (!channel || !stream || this.published.get(peer) === channel) continue;
      this.published.set(peer, channel);
      for (const p of channel.room.addStream(stream, { target: peer })) p.catch((e) => console.warn("[voice]", e));
    }
    for (const [peer, stream] of this.streams)
      if (members.has(peer)) this.voice.play(peer, stream);
      else this.voice.stop(peer);
  }

  /* ---------------- transport ---------------- */

  private deliver(peer: string, msg: Message) {
    const channel = this.links.get(peer)?.values().next().value;
    if (!channel) return;
    // drop periodic updates instead of queueing them on a slow link
    const periodic = msg.t === "snap" || msg.t === "state";
    const key = `${peer}:${msg.t}`;
    if (periodic) {
      if (this.busy.has(key)) return;
      this.busy.add(key);
    }
    void channel
      .send(msg, peer)
      .catch((e) => console.warn("[net] send", e))
      .finally(() => periodic && this.busy.delete(key));
  }

  /** client → host */
  send(msg: Message) {
    this.sendTo("host", msg);
  }

  sendTo(id: string, msg: Message) {
    this.deliver(id === "host" ? this.hostPeer : id, msg);
  }

  /** host → every member of the room */
  broadcast(msg: Message) {
    for (const p of this.players) if (p.id !== this.id) this.deliver(p.id, msg);
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    removeEventListener("pagehide", this.onPageHide);
    clearInterval(this.monitor);
    this.leaveTimers.forEach(clearTimeout);
    this.voice.destroy();
    this.listeners.clear();
    leaving = Promise.allSettled(this.channels.map((c) => c.room.leave()));
  }
}
