import { useEffect, useRef, useState } from "react";

import { playSpeakerTest } from "../participant-sound.js";
import "./device-help.css";

const MELODY_MS = 1_800;

/**
 * «Я никого не слышу»: играем мелодию по очереди в каждое устройство, пока
 * человек не ответит «Да». Safari и Firefox списка динамиков не дают — там
 * сразу про громкость.
 */
export function SoundCheck({
  outputs,
  currentId,
  onPick,
  onDone,
}: {
  outputs: readonly { id: string; name: string }[];
  currentId: string | null;
  onPick: (id: string) => void | Promise<void>;
  onDone: () => void;
}) {
  const [order] = useState(() => [...outputs].sort((a, b) => Number(b.id === currentId) - Number(a.id === currentId)));
  const [step, setStep] = useState(0);
  const [round, setRound] = useState(0);
  const device = order[step];
  const failed = step >= Math.max(1, order.length);
  const id = device?.id;
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    if (failed) return;
    const play = () => void playSpeakerTest(id);
    play();
    const timer = setInterval(play, MELODY_MS);
    // Ушёл и забыл — не играем до конца урока.
    const stop = setTimeout(() => done.current(), 25_000);
    return () => {
      clearInterval(timer);
      clearTimeout(stop);
    };
  }, [id, failed, step, round]);

  return (
    <div className="dh dh-hear" role="status">
      <div className="dh-tx">
        <b>{failed ? "Прибавьте громкость" : step > 0 ? "А теперь?" : "Слышите мелодию?"}</b>
        <p>{failed ? "Проверьте звук на самом устройстве и на наушниках" : device ? `Играет в «${device.name}»` : "Играет там, где звук урока"}</p>
      </div>
      {failed ? (
        <button
          type="button"
          className="dh-pill"
          onClick={() => {
            setStep(0);
            setRound((n) => n + 1);
          }}
        >
          Ещё раз
        </button>
      ) : (
        <>
          <button type="button" className="dh-pill" onClick={() => setStep(step + 1)}>
            Нет
          </button>
          <button
            type="button"
            className="dh-pill main"
            onClick={() => {
              if (device && device.id !== currentId) void onPick(device.id);
              onDone();
            }}
          >
            Да
          </button>
        </>
      )}
    </div>
  );
}
