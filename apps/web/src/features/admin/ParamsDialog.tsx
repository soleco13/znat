import { useEffect, useRef, useState, type ReactNode } from "react";
import { Camera, Check, CirclePlay, DoorOpen, Mic, MonitorUp, type LucideIcon } from "lucide-react";
import type { Framerate, MediaQualityPreset, NoiseSuppressionMode, SchoolSettings, UpdateSchoolSettingsRequest } from "@school/shared";

import { useAsync } from "@/shared/hooks/use-async";
import { BrandMark } from "@/shared/ui/brand-mark";
import { notify } from "@/shared/ui/notify";
import { getSchoolSettings, updateSchoolSettings } from "../settings/settings-api.js";
import { Blank, Btn, Dlg, errText, More, Seg, Sk, Switch } from "./kit.js";

type Tab = "lesson" | "camera" | "sound" | "screen" | "record";
const TABS: [Tab, string, LucideIcon][] = [
  ["lesson", "На уроке", DoorOpen],
  ["camera", "Камера", Camera],
  ["sound", "Звук", Mic],
  ["screen", "Показ экрана", MonitorUp],
  ["record", "Запись", CirclePlay],
];
const RES: [MediaQualityPreset, string][] = [
  ["360p", "360p"],
  ["480p", "480p"],
  ["720p", "720p"],
  ["1080p", "1080p"],
];
const FPS: [Framerate, string][] = [
  [15, "15"],
  [24, "24"],
  [30, "30"],
];
const NOISE: [NoiseSuppressionMode, string][] = [
  ["auto", "Авто"],
  ["strong", "Сильное"],
  ["standard", "Обычное"],
  ["off", "Выкл"],
];
const BIT_MIN = 100;
const BIT_MAX = 8000;

type State = "saving" | "ok" | "bad";

/** Параметры уроков пространства — в том же окне, что «Настройки урока»: каждое изменение сохраняется само и говорит об этом. */
export function ParamsDialog() {
  const q = useAsync(getSchoolSettings, []);
  const [tab, setTab] = useState<Tab>("lesson");
  const [state, setState] = useState<Record<string, State>>({});
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function save(key: string, patch: UpdateSchoolSettingsRequest) {
    const was = q.data;
    if (!was || state[key] === "saving") return;
    const fields = Object.keys(patch) as (keyof SchoolSettings)[];
    const back = Object.fromEntries(fields.map((k) => [k, was[k]])) as Partial<SchoolSettings>;
    const mark = (s: State) => alive.current && setState((x) => ({ ...x, [key]: s }));
    q.setData((d) => ({ ...(d ?? was), ...patch }) as SchoolSettings);
    mark("saving");
    let result: State = "ok";
    try {
      await updateSchoolSettings(patch);
    } catch (e) {
      result = "bad";
      // Возвращаем только своё поле: соседнее могли успеть поменять.
      if (alive.current) q.setData((d) => ({ ...(d ?? was), ...back }) as SchoolSettings);
      notify.error("Не сохранилось", { text: errText(e) });
    }
    mark(result);
    setTimeout(() => {
      if (alive.current)
        setState((x) => {
          if (x[key] !== result) return x;
          const { [key]: _gone, ...rest } = x;
          return rest;
        });
    }, result === "bad" ? 5000 : 1600);
  }

  const status = (key: string) => <SaveState state={state[key]} />;

  function pane(d: SchoolSettings): ReactNode {
    const sw = (key: "guestAccessEnabled" | "recordingEnabled" | "screenShareEnabled" | "pipEnabled" | "micHighQuality", label: string) => (
      <Switch on={d[key]} onChange={(v) => void save(key, { [key]: v })} note={status(key)}>
        {label}
      </Switch>
    );
    const quality = (p: "camera" | "screenShare" | "recording") => {
      const res = `${p}Resolution` as const;
      const fps = `${p}Fps` as const;
      const bit = `${p}BitrateKbps` as const;
      return (
        <>
          <Row label="Качество" status={status(res)}>
            <Seg label="Качество" value={d[res]} options={RES} onChange={(v) => v !== d[res] && void save(res, { [res]: v })} />
          </Row>
          <More key={p} label="Точнее">
            <Row label="Кадров в секунду" status={status(fps)}>
              <Seg label="Кадров в секунду" value={d[fps]} options={FPS} onChange={(v) => v !== d[fps] && void save(fps, { [fps]: v })} />
            </Row>
            <Bitrate id={`bit-${p}`} value={d[bit]} status={status(bit)} onCommit={(n) => void save(bit, { [bit]: n })} />
          </More>
        </>
      );
    };
    const noise = d.noiseSuppressionMode ?? (d.noiseSuppressionEnabled ? "auto" : "off");
    switch (tab) {
      case "lesson":
        return (
          <div className="grp" style={{ gap: 4 }}>
            {sw("guestAccessEnabled", "Вход без регистрации")}
            {sw("recordingEnabled", "Запись урока")}
            {sw("screenShareEnabled", "Показ экрана")}
            {sw("pipEnabled", "Видео поверх других окон")}
          </div>
        );
      case "camera":
        return quality("camera");
      case "sound":
        return (
          <>
            <Row label="Шумоподавление" status={status("noise")}>
              <Seg label="Шумоподавление" value={noise} options={NOISE} onChange={(v) => v !== noise && void save("noise", { noiseSuppressionMode: v, noiseSuppressionEnabled: v !== "off" })} />
            </Row>
            {sw("micHighQuality", "Высокое качество")}
          </>
        );
      case "screen":
        return quality("screenShare");
      case "record":
        return quality("recording");
    }
  }

  return (
    <Dlg title="Параметры уроков" className="set" bare>
      <div className="side">
        <BrandMark className="mark" />
        <h2 aria-hidden>Параметры</h2>
        <nav role="tablist" aria-label="Раздел">
          {TABS.map(([id, label, Icon]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
              <Icon className="i" aria-hidden />
              {label}
            </button>
          ))}
        </nav>
      </div>
      <div className="pane" role="tabpanel">
        {q.data ? (
          <>
            <h3>{TABS.find(([id]) => id === tab)?.[1]}</h3>
            <section key={tab}>{pane(q.data)}</section>
          </>
        ) : q.error && !q.loading ? (
          <Blank
            small
            title="Не загрузилось"
            act={
              <Btn kind="soft" onClick={q.reload}>
                Повторить
              </Btn>
            }
          />
        ) : (
          <div style={{ display: "grid", gap: 24 }} role="status">
            <span className="sr">Загружаем</span>
            <Sk w="40%" h={28} r={12} />
            <Sk w="100%" h={52} r={20} />
            <Sk w="100%" h={52} r={20} />
            <Sk w="100%" h={52} r={20} />
          </div>
        )}
      </div>
    </Dlg>
  );
}

function SaveState({ state }: { state?: State }) {
  return (
    <span className="save" role="status">
      {state === "saving" ? (
        <span className="sp" aria-label="Сохраняем" />
      ) : state === "ok" ? (
        <>
          <Check className="i" aria-hidden />
          Сохранено
        </>
      ) : state === "bad" ? (
        "Не сохранилось"
      ) : null}
    </span>
  );
}

function Row({ label, status, children }: { label: string; status: ReactNode; children: ReactNode }) {
  return (
    <div className="grp">
      <div className="lr">
        <span className="lb">{label}</span>
        {status}
      </div>
      {children}
    </div>
  );
}

/** Сохраняется по Enter или уходу из поля — не на каждую цифру. */
function Bitrate({ id, value, status, onCommit }: { id: string; value: number; status: ReactNode; onCommit: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  const [bad, setBad] = useState(false);
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Number(text);
    const ok = Number.isInteger(n) && n >= BIT_MIN && n <= BIT_MAX;
    setBad(!ok);
    if (ok && n !== value) onCommit(n);
  };
  return (
    <div className="grp">
      <div className="lr">
        <label className="lb" htmlFor={id}>
          Битрейт, Кбит/с
        </label>
        {status}
      </div>
      <input
        id={id}
        className="inp num"
        type="number"
        inputMode="numeric"
        value={text}
        aria-invalid={bad}
        onChange={(e) => {
          setText(e.target.value);
          setBad(false);
        }}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
      />
      {bad ? (
        <span className="e" role="alert">
          От {BIT_MIN} до {BIT_MAX}
        </span>
      ) : null}
    </div>
  );
}
