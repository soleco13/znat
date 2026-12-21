/**
 * AudioWorklet шумоподавления RNNoise. С 2026-10-17 расчёт RNNoise — в
 * отдельном Worker (`rnnoise-worker.ts`), как у Контур Толка: раньше WASM
 * считался прямо в аудиопотоке, и на перегруженном процессоре звук рвался.
 *
 * Здесь: вход копится кадрами по 480 отсчётов (10 мс при 48 кГц), кадр уходит
 * в Worker, выход отстаёт на `DELAY_FRAMES` кадров. К моменту воспроизведения
 * кадра берём обработанный, если Worker успел, иначе — необработанный
 * (переход между ними — косинусный, `FADE` отсчётов). Каждые
 * `WINDOW_FRAMES` кадров сообщаем `stats` — сколько кадров ушло
 * обработанными; решение о переходе на встроенное принимает контроллер
 * (`noise-suppression.ts`): сырые кадры вперемешку с обработанными на слух —
 * «шум, который то появляется, то пропадает» (урок 2026-10-26).
 *
 * Щелчки (урок 2026-12-21: у учителя при показе экрана Worker опаздывал в
 * 0,1–0,4 % кадров, щелчки шли в одной и той же точке 10-мс кадра):
 *  - RNNoise отдаёт звук с задержкой ровно `RNNOISE_LAG_FRAMES` кадров (20 мс,
 *    замер на записи речи: корреляция 0,985). Раньше вместо опоздавшего
 *    кадра шёл необработанный кадр «на 20 мс вперёд» — скачок во времени и
 *    щелчок; теперь сырой звук берём с той же задержкой.
 *  - Уход на сырой звук был мгновенным (плавным — только возврат). Теперь, если
 *    к последним `FADE` отсчётам кадра следующий обработанный ещё не пришёл,
 *    затухаем заранее, пока текущий обработанный кадр ещё есть.
 * Модель на записи речи, 0,4 % опоздавших кадров: щелчков 5 → 0.
 */

declare abstract class AudioWorkletProcessor {
  readonly port: MessagePort;
  abstract process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
}
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;

/** RNNoise ждёт 16-битный диапазон, Web Audio даёт [-1, 1]. */
const PCM_SCALE = 32768;
const FRAME = 480;
/** Задержка выхода: столько кадров ждём ответа Worker (≈ 30 мс с накоплением). */
const DELAY_FRAMES = 2;
const SLOTS = 16;
const FADE = 128;
/** Собственная задержка RNNoise: обработанный кадр N — это вход кадра N − 2. */
const RNNOISE_LAG_FRAMES = 2;
/** Окно отчёта «успевает ли Worker»: 10 с кадров по 10 мс. */
const WINDOW_FRAMES = 1000;

class MatisRnnoiseProcessor extends AudioWorkletProcessor {
  private worker: MessagePort | null = null;
  private ready = false;
  private stopped = false;
  private input = new Float32Array(FRAME);
  private filled = 0;
  private seq = 0;
  /** Кольцо кадров: необработанный (в шкале [-1,1]) и обработанный, если пришёл. */
  private raw: Float32Array[] = Array.from({ length: SLOTS }, () => new Float32Array(FRAME));
  private den: (Float32Array | null)[] = Array.from({ length: SLOTS }, () => null);
  private slotSeq: number[] = Array.from({ length: SLOTS }, () => -1);
  /** Воспроизводимый кадр и позиция в нём. */
  private playSeq = -DELAY_FRAMES;
  private playPos = 0;
  /** 1 — обработанный, 0 — сырой; плавно движется к цели. */
  private mix = 0;
  private denoisedFrames = 0;
  private totalFrames = 0;

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<{ type?: string; port?: MessagePort }>) => {
      if (e.data?.type === "port" && e.data.port) {
        this.worker = e.data.port;
        this.worker.onmessage = (m: MessageEvent<{ type?: string; seq?: number; frame?: Float32Array; message?: string }>) => {
          const d = m.data;
          if (d.type === "ready") {
            this.ready = true;
            this.port.postMessage({ type: "ready" });
          } else if (d.type === "error") {
            this.port.postMessage({ type: "error", message: d.message });
          } else if (typeof d.seq === "number" && d.frame) {
            const slot = d.seq % SLOTS;
            if (this.slotSeq[slot] === d.seq && d.seq >= this.playSeq) {
              const f = d.frame;
              for (let i = 0; i < FRAME; i++) f[i] = f[i]! / PCM_SCALE;
              this.den[slot] = f;
            }
          }
        };
      } else if (e.data?.type === "stop") {
        this.stopped = true;
        this.worker?.postMessage({ type: "stop" });
        this.worker = null;
      }
    };
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    if (this.stopped) return false;
    const input = inputs[0]?.[0];
    const output = outputs[0]?.[0];
    if (!output) return true;
    if (!input) {
      output.fill(0);
      return true;
    }
    // Вход → кадры → Worker.
    for (let i = 0; i < input.length; i++) {
      this.input[this.filled++] = input[i]!;
      if (this.filled === FRAME) {
        const seq = this.seq++;
        const slot = seq % SLOTS;
        this.raw[slot]!.set(this.input);
        this.den[slot] = null;
        this.slotSeq[slot] = seq;
        if (this.ready && this.worker) {
          const copy = new Float32Array(FRAME);
          for (let j = 0; j < FRAME; j++) copy[j] = this.input[j]! * PCM_SCALE;
          this.worker.postMessage({ seq, frame: copy }, [copy.buffer]);
        }
        this.filled = 0;
      }
    }
    // Выход: кадр playSeq, отстающий на DELAY_FRAMES.
    for (let i = 0; i < output.length; i++) {
      if (this.playSeq < 0) {
        output[i] = 0;
      } else {
        const slot = this.playSeq % SLOTS;
        const den = this.den[slot];
        // Следующий обработанный ещё не пришёл к концу кадра — уходим на сырой
        // заранее, пока есть из чего затухать.
        const next = (this.playSeq + 1) % SLOTS;
        const nextMissing =
          this.playPos >= FRAME - FADE && (this.slotSeq[next] !== this.playSeq + 1 || this.den[next] === null);
        const target = den && !nextMissing ? 1 : 0;
        if (this.mix !== target) this.mix += target > this.mix ? 1 / FADE : -1 / FADE;
        if (this.mix < 0 || !den) this.mix = 0;
        if (this.mix > 1) this.mix = 1;
        const w = 0.5 - 0.5 * Math.cos(Math.PI * this.mix);
        const r = this.rawAligned(this.playSeq, this.playPos);
        output[i] = den ? den[this.playPos]! * w + r * (1 - w) : r;
      }
      this.playPos++;
      if (this.playPos === FRAME) {
        this.playPos = 0;
        if (this.playSeq >= 0) this.countFrame(this.den[this.playSeq % SLOTS] !== null);
        this.playSeq++;
      }
    }
    return true;
  }

  /** Сырой отсчёт, совпадающий по времени с обработанным кадром `seq` (с поправкой на задержку RNNoise). */
  private rawAligned(seq: number, pos: number): number {
    const src = seq - RNNOISE_LAG_FRAMES;
    if (src < 0) return 0;
    const slot = src % SLOTS;
    return this.slotSeq[slot] === src ? this.raw[slot]![pos]! : 0;
  }

  private countFrame(denoised: boolean) {
    if (!this.ready) return;
    this.totalFrames++;
    if (denoised) this.denoisedFrames++;
    if (this.totalFrames < WINDOW_FRAMES) return;
    this.port.postMessage({ type: "stats", denoised: this.denoisedFrames, total: this.totalFrames });
    this.totalFrames = 0;
    this.denoisedFrames = 0;
  }
}

registerProcessor("matis-rnnoise", MatisRnnoiseProcessor);
