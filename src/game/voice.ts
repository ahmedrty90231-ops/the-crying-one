/**
 * Microphone and playback for the WebRTC voice chat. The transport (who gets
 * the stream) is handled by the network Session. Somebody who never enables the
 * microphone still hears the others.
 */
export class Voice {
  on = false;
  busy = false;
  error = "";
  stream?: MediaStream;
  private players = new Map<string, HTMLAudioElement>();
  private dead = false;

  constructor(private changed: () => void) {}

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
    this.changed();
  }

  play(peer: string, stream: MediaStream) {
    if (this.dead) return;
    let audio = this.players.get(peer);
    if (!audio) this.players.set(peer, (audio = new Audio()));
    if (audio.srcObject === stream) return;
    const el = audio;
    el.srcObject = stream;
    el.autoplay = true;
    // autoplay may be blocked until the next user gesture
    el.play().catch(() => {
      const retry = () => void el.play().catch(() => {});
      addEventListener("pointerdown", retry, { once: true });
      addEventListener("keydown", retry, { once: true });
    });
  }

  stop(peer: string) {
    const audio = this.players.get(peer);
    if (!audio) return;
    audio.srcObject = null;
    this.players.delete(peer);
  }

  destroy() {
    this.dead = true;
    this.stream?.getTracks().forEach((t) => t.stop());
    for (const peer of [...this.players.keys()]) this.stop(peer);
  }
}
