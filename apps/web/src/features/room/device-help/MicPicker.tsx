import { useEffect, useState } from "react";

import { deviceOptions, type DeviceOption } from "../device-options.js";
import { browserEnv } from "./access.js";
import { VoiceBars } from "./HintBubble.js";

const MAX_MICS = 5;

/** Слушать несколько микрофонов сразу умеет только Chrome на компьютере; остальным — обычный список в настройках. */
export const canCompareMics = (): boolean => browserEnv().browser === "chromium" && !browserEnv().phone;

/** Список микрофонов: человек говорит, и подсвечивается тот, который его слышит. */
export function MicPicker({ onPick }: { onPick: (device: DeviceOption) => void }) {
  const [mics, setMics] = useState<DeviceOption[]>([]);
  const [hot, setHot] = useState<string | null>(null);

  useEffect(() => {
    let stopped = false;
    const streams: MediaStream[] = [];
    const ctx = new AudioContext();
    const ears: { id: string; analyser: AnalyserNode; level: number }[] = [];
    void (async () => {
      const list = deviceOptions(await navigator.mediaDevices.enumerateDevices(), "audioinput").slice(0, MAX_MICS);
      if (stopped) return;
      setMics(list);
      for (const mic of list) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: mic.id } } });
          if (stopped) return stream.getTracks().forEach((t) => t.stop());
          streams.push(stream);
          const analyser = ctx.createAnalyser();
          ctx.createMediaStreamSource(stream).connect(analyser);
          ears.push({ id: mic.id, analyser, level: 0 });
        } catch {
          /* не открылся — в списке останется «тихо» */
        }
      }
    })().catch(() => undefined);
    const wave = new Uint8Array(2048);
    const timer = setInterval(() => {
      let best: (typeof ears)[number] | null = null;
      for (const ear of ears) {
        ear.analyser.getByteTimeDomainData(wave);
        let peak = 0;
        for (const v of wave) peak = Math.max(peak, Math.abs(v - 128));
        ear.level = Math.max(peak, ear.level * 0.85);
        if (ear.level > 8 && ear.level > (best?.level ?? 0)) best = ear;
      }
      setHot(best?.id ?? null);
    }, 100);
    return () => {
      stopped = true;
      clearInterval(timer);
      for (const s of streams) s.getTracks().forEach((t) => t.stop());
      void ctx.close().catch(() => undefined);
    };
  }, []);

  return (
    <div className="dh-mics">
      {mics.map((mic) => (
        <button key={mic.id} type="button" data-hot={hot === mic.id || undefined} onClick={() => onPick(mic)}>
          <span>{mic.name}</span>
          {hot === mic.id ? <VoiceBars /> : <small>тихо</small>}
        </button>
      ))}
    </div>
  );
}
