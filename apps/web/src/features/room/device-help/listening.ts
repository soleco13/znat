/**
 * Что слышит микрофон — по громкости, прямо на устройстве: звук никуда не
 * уходит и не записывается. Чистые правила, без Web Audio.
 */

export interface SoundFrame {
  at: number;
  rms: number;
  peak: number;
  /** Доля энергии в полосе голоса, 0–1: у стука клавиш и кашля она мала. */
  voice: number;
  /** Сейчас говорит кто-то другой — его голос может идти из динамиков. */
  remote: boolean;
}

/** Самый тихий кадр за последние секунды — ровный шум комнаты. */
class Floor {
  private items: { at: number; rms: number }[] = [];
  push(f: SoundFrame): number {
    this.items = this.items.filter((i) => f.at - i.at < 5_000);
    this.items.push({ at: f.at, rms: f.rms });
    return Math.min(...this.items.map((i) => i.rms));
  }
}

const SPEECH_WINDOW_MS = 1_800;
/** Человек говорит дольше секунды (а не кашлянул или стукнул по столу). */
export class SpeechGate {
  private voiced: number[] = [];
  private floor = new Floor();
  push(f: SoundFrame): boolean {
    const floor = this.floor.push(f);
    this.voiced = this.voiced.filter((at) => f.at - at < SPEECH_WINDOW_MS);
    const loud = Math.max(0.012, floor * 3) * (f.remote ? 3 : 1);
    if (f.voice >= 0.6 && f.rms > loud) this.voiced.push(f.at);
    const first = this.voiced[0];
    return first !== undefined && this.voiced.length >= 9 && f.at - first >= 1_000;
  }
}

/** Меньше одного шага 16-битного звука — это не тихая комната, а отсутствие звука. */
const DEAD_PEAK = 4.6e-5;
const DEAD_MS = 10_000;
/**
 * Микрофон включён, но отдаёт полную тишину. Шумоподавление тоже умеет
 * обнулять паузы, поэтому после живого звука тишине верим, только если раньше
 * таких провалов не было.
 */
export class SilenceGate {
  private deadSince: number | null = null;
  private start: number | null = null;
  private heard = false;
  private longestGap = 0;
  push(f: SoundFrame): boolean {
    this.start ??= f.at;
    if (f.peak > DEAD_PEAK) {
      if (this.deadSince !== null && this.heard) this.longestGap = Math.max(this.longestGap, f.at - this.deadSince);
      this.deadSince = null;
      this.heard = true;
      return false;
    }
    this.deadSince ??= f.at;
    if (f.at - this.deadSince < DEAD_MS) return false;
    return !this.heard || (this.longestGap < 1_500 && this.deadSince - this.start > 20_000);
  }
}

/** Голос есть, но долго на грани слышимости и громче не бывает. */
export class QuietGate {
  private floor = new Floor();
  private faint = 0;
  private loud = false;
  push(f: SoundFrame): boolean {
    const floor = this.floor.push(f);
    if (this.loud || f.remote) return false;
    if (f.rms > 0.01) {
      this.loud = true;
      return false;
    }
    if (f.voice >= 0.7 && floor < 0.0008 && f.rms > floor * 4 && f.rms > 0.0012 && f.rms < 0.004) this.faint++;
    return this.faint >= 150; // 15 секунд голоса
  }
}

/** Кадр камеры сплошь чёрный: шторка закрыта. Тёмная комната светлее и шумит. */
export function isBlackFrame(rgba: Uint8ClampedArray): boolean {
  let sum = 0;
  let bright = 0;
  const pixels = rgba.length / 4;
  for (let i = 0; i < rgba.length; i += 4) {
    const luma = rgba[i]! * 0.299 + rgba[i + 1]! * 0.587 + rgba[i + 2]! * 0.114;
    sum += luma;
    if (luma > 24) bright++;
  }
  return pixels > 0 && sum / pixels < 6 && bright / pixels < 0.01;
}

/** Замер одного кадра звука. */
export function measure(analyser: AnalyserNode, wave: Float32Array<ArrayBuffer>, bands: Float32Array<ArrayBuffer>): Pick<SoundFrame, "rms" | "peak" | "voice"> {
  analyser.getFloatTimeDomainData(wave);
  let sum = 0;
  let peak = 0;
  for (const v of wave) {
    sum += v * v;
    peak = Math.max(peak, Math.abs(v));
  }
  analyser.getFloatFrequencyData(bands);
  const step = analyser.context.sampleRate / analyser.fftSize;
  let voice = 0;
  let total = 0;
  for (let i = 1; i < bands.length && i * step < 8_000; i++) {
    const power = 10 ** (bands[i]! / 10);
    if (i * step < 80) continue;
    total += power;
    if (i * step <= 1_200) voice += power;
  }
  return { rms: Math.sqrt(sum / wave.length), peak, voice: total > 0 ? voice / total : 0 };
}
