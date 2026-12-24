import type Peer from "peerjs";
import type { MediaConnection } from "peerjs";

/**
 * WebRTC voice chat (full mesh). Every speaker calls all other members with
 * his own microphone stream; listeners answer without a stream. So somebody
 * who never enables the microphone still hears the others.
 */
export class Voice {
  on = false;
  busy = false;
  error = "";
  private stream?: MediaStream;
  private out = new Map<string, MediaConnection>();
  private inc = new Map<string, { call: MediaConnection; audio?: HTMLAudioElement }>();
  private waiting = new Map<string, MediaConnection>();
  private dead = false;

  constructor(
    private peer: Peer,
    private members: () => string[],
    private changed: () => void,
  ) {
    peer.on("call", (call) => {
      // the roster update may arrive a moment after the call itself
      if (this.members().includes(call.peer)) this.accept(call);
      else this.waiting.set(call.peer, call);
    });
  }

  async toggle() {
    if (this.busy || this.dead) return;
    this.error = "";
    if (!this.stream) {
      if (!navigator.mediaDevices?.getUserMedia) {
        this.error = "Микрофон недоступен: нужен HTTPS и современный браузер.";
        return this.changed();
      }
      this.busy = true;
      this.changed();
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        if (this.dead) return stream.getTracks().forEach((t) => t.stop());
        this.stream = stream;
      } catch (e) {
        const name = (e as DOMException).name;
        this.error =
          name === "NotAllowedError"
            ? "Доступ к микрофону запрещён — разрешите его в настройках браузера."
            : name === "NotFoundError"
              ? "Микрофон не найден."
              : "Не удалось включить микрофон.";
      } finally {
        this.busy = false;
      }
      if (!this.stream) return this.changed();
    }
    this.on = !this.on;
    this.stream.getAudioTracks().forEach((t) => (t.enabled = this.on));
    this.sync();
    this.changed();
  }

  /** Call new members, drop those who left */
  sync() {
    if (this.dead) return;
    const ids = this.members();
    for (const [id, call] of this.waiting)
      if (ids.includes(id)) {
        this.waiting.delete(id);
        this.accept(call);
      }
    for (const [id, call] of this.out)
      if (!ids.includes(id)) {
        this.out.delete(id);
        call.close();
      }
    for (const id of this.inc.keys()) if (!ids.includes(id)) this.drop(id);
    if (!this.stream) return;
    for (const id of ids) {
      if (this.out.has(id)) continue;
      const call = this.peer.call(id, this.stream);
      if (!call) continue;
      this.out.set(id, call);
      const gone = () => {
        if (this.out.get(id) === call) this.out.delete(id);
      };
      call.on("close", gone);
      call.on("error", gone);
    }
  }

  private accept(call: MediaConnection) {
    this.drop(call.peer);
    const entry: { call: MediaConnection; audio?: HTMLAudioElement } = { call };
    this.inc.set(call.peer, entry);
    call.answer();
    call.on("stream", (stream) => {
      if (this.dead) return;
      const audio = entry.audio ?? new Audio();
      entry.audio = audio;
      audio.srcObject = stream;
      audio.autoplay = true;
      // autoplay may be blocked until the next user gesture
      audio.play().catch(() => {
        const retry = () => void audio.play().catch(() => {});
        addEventListener("pointerdown", retry, { once: true });
        addEventListener("keydown", retry, { once: true });
      });
    });
    const gone = () => {
      if (this.inc.get(call.peer) === entry) this.drop(call.peer);
    };
    call.on("close", gone);
    call.on("error", gone);
  }

  private drop(id: string) {
    const e = this.inc.get(id);
    if (!e) return;
    this.inc.delete(id);
    if (e.audio) e.audio.srcObject = null;
    e.call.close();
  }

  destroy() {
    this.dead = true;
    this.stream?.getTracks().forEach((t) => t.stop());
    for (const c of this.out.values()) c.close();
    for (const id of [...this.inc.keys()]) this.drop(id);
  }
}
