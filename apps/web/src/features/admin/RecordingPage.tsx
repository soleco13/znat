import { useEffect } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Download } from "lucide-react";

import { useAsync } from "@/shared/hooks/use-async";
import { RecordingPlayer } from "../recordings/RecordingPlayer.js";
import { getRecording } from "../recordings/recordings-api.js";
import { dateOf, timeOf } from "./format.js";
import { Blank, Btn, Load, Menu, Sk } from "./kit.js";
import { download, inProgress, REC_STATE, recordingMenu } from "./RecordingsPage.js";

const POLL_MS = 15_000;

/** Просмотр одной записи: видео во всю ширину, под ним — что это и скачать. */
export function RecordingPage() {
  const { id = "" } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const rec = useAsync(() => getRecording(id), [id]);
  const all = () => navigate("/admin/recordings");

  const waiting = rec.data ? inProgress(rec.data.status) : false;
  const reload = rec.reload;
  useEffect(() => {
    if (!waiting) return;
    const t = window.setInterval(() => !document.hidden && reload(), POLL_MS);
    return () => window.clearInterval(t);
  }, [waiting, reload]);
  const title = rec.data?.lessonTitle;
  useEffect(() => {
    document.title = `${title ?? "Запись"} — Матис`;
  }, [title]);

  if (rec.errorStatus === 404) return <Blank title="Записи больше нет" act={<Btn onClick={all}>Все записи</Btn>} />;

  return (
    <Load
      q={rec}
      error="Запись не загрузилась"
      skeleton={
        <>
          <Sk w="100%" h={520} />
          <div style={{ height: 28 }} />
          <Sk w="40%" h={36} r={14} />
        </>
      }
    >
      {(r) => (
        <>
          {r.url ? (
            <div className="player">
              {/* Ссылка на видео обновляется при каждом запросе — плеер держим на первой, чтобы не сбить просмотр. */}
              <RecordingPlayer key={r.id} src={r.url} poster={r.posterUrl} />
            </div>
          ) : (
            <div className="wait" role="status">
              <h2>{REC_STATE[r.status]}</h2>
              {inProgress(r.status) ? (
                <>
                  <i className="pg" />
                  <p className="m">Видео появится здесь само</p>
                </>
              ) : null}
            </div>
          )}
          <div className="und">
            <div>
              <h2>{r.lessonTitle}</h2>
              <p className="m" style={{ marginTop: 8 }}>
                {r.teacherName}, {dateOf(r.startedAt)}, {timeOf(r.startedAt)}
              </p>
            </div>
            {r.url ? (
              <Btn icon={Download} onClick={() => r.url && download(r.url)}>
                Скачать
              </Btn>
            ) : null}
            <Menu label="Ещё" items={recordingMenu(r, all).filter((x) => !(x && x !== "-" && x.label === "Скачать"))} />
          </div>
          <div className="foot" style={{ justifyContent: "flex-start" }}>
            <Link className="txt" to="/admin/recordings">
              <ArrowLeft className="i" aria-hidden />
              Все записи
            </Link>
          </div>
        </>
      )}
    </Load>
  );
}
