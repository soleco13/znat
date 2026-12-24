import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { History, Library, Link as LinkIcon, Pencil, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { defaultLessonSettings, type LessonSettings, type LessonSummary, type UserResponse } from "@school/shared";

import { useAsync, type AsyncState } from "@/shared/hooks/use-async";
import { notify } from "@/shared/ui/notify";
import {
  assignLessonMaterial,
  createLesson,
  deleteLesson,
  getAttendance,
  getLiveLessons,
  listLessonMaterials,
  listLessons,
  listTeachers,
  rotateJoinLink,
  unassignLessonMaterial,
  updateLesson,
} from "../lessons/lessons-api.js";
import { listMaterials, listMaterialSources } from "../materials/materials-api.js";
import { gradesLabel } from "../methodist/kit.js";
import { dayOf, hit, timeOf } from "./format.js";
import { Blank, Btn, Chip, Confirm, copyText, Dlg, DlgBtn, DlgLoad, Dot, errText, Field, Find, FullLoader, Head, Load, Menu, More, NothingFound, openDlg, Sk, Switch, usePaged, type MenuEntry } from "./kit.js";

/** Как часто переспрашиваем, в каких комнатах люди. */
const LIVE_POLL_MS = 10_000;

const joinUrl = (path: string) => `${window.location.origin}${path}`;

async function copyLink(path: string): Promise<void> {
  try {
    await copyText(joinUrl(path));
    notify.success("Ссылка скопирована");
  } catch (e) {
    notify.error("Не скопировалось", { text: errText(e, "Браузер не дал скопировать ссылку") });
  }
}

/** «Анна Петрова», «Анна, Иван», «Анна и ещё 3». */
function teachersText(l: LessonSummary): string {
  const names = l.teachers.map((t) => t.fullName);
  if (names.length === 0) return "Без учителя";
  return names.length > 2 ? `${names[0]} и ещё ${names.length - 1}` : names.join(", ");
}

/**
 * Живые данные о людях в комнатах: опрос, пока вкладка на виду, и сразу при
 * возвращении на неё. Сбой опроса прошлые данные не стирает — следующий поправит.
 */
function useLiveCounts(): Record<string, number> {
  const [counts, setCounts] = useState<Record<string, number>>({});
  useEffect(() => {
    let alive = true;
    const ask = () => {
      if (document.hidden) return;
      getLiveLessons().then(
        (c) => alive && setCounts(c),
        () => undefined,
      );
    };
    ask();
    const t = window.setInterval(ask, LIVE_POLL_MS);
    document.addEventListener("visibilitychange", ask);
    return () => {
      alive = false;
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", ask);
    };
  }, []);
  return counts;
}

export function LessonsPage() {
  const navigate = useNavigate();
  const lessons = useAsync(() => listLessons().then((r) => r.items), []);
  const teachers = useAsync(listTeachers, []);
  const live = useLiveCounts();
  const [q, setQ] = useState("");
  const [entering, setEntering] = useState<string | null>(null);

  useEffect(() => {
    document.title = "Уроки — Матис";
  }, []);

  const items = useMemo(() => (lessons.data ?? []).filter((l) => hit(q, l.title, ...l.teachers.map((t) => t.fullName))), [lessons.data, q]);
  const on = items.filter((l) => live[l.id]);
  const { shown, more } = usePaged(
    items.filter((l) => !live[l.id]),
    12,
    q,
  );

  const enter = (l: LessonSummary) => {
    setEntering(l.title);
    navigate(`/lessons/${l.id}/room`);
  };
  const form = (editing: LessonSummary | null) => openDlg(<LessonForm editing={editing} teachers={teachers} onSaved={lessons.reload} />);
  const menu = (l: LessonSummary): MenuEntry[] => [
    { label: "Скопировать ссылку", icon: LinkIcon, onSelect: () => void copyLink(l.joinPath) },
    { label: "Настроить", icon: Pencil, onSelect: () => form(l) },
    { label: "Материалы", icon: Library, onSelect: () => openDlg(<LessonMaterials lesson={l} />) },
    { label: "Кто заходил", icon: History, onSelect: () => openDlg(<Attendance lesson={l} />) },
    "-",
    {
      label: "Сменить ссылку",
      icon: RefreshCw,
      onSelect: () => {
        let path = l.joinPath;
        openDlg(
          <Confirm
            title="Сменить ссылку?"
            second={l.title}
            text="Старая сразу перестанет работать."
            yes="Сменить"
            action={{
              act: async () => {
                path = (await rotateJoinLink(l.id)).joinPath;
              },
              busy: "Меняем…",
              then: () => {
                lessons.reload();
                notify.success("Ссылка новая", { actions: [{ label: "Скопировать", onClick: () => void copyLink(path) }] });
              },
            }}
          />,
        );
      },
    },
    {
      label: "Удалить",
      icon: Trash2,
      onSelect: () =>
        openDlg(
          <Confirm
            title="Удалить урок?"
            second={l.title}
            text={`${live[l.id] ? "Урок сейчас идёт и прервётся. " : ""}Доска, журнал и записи этого урока пропадут навсегда.`}
            yes="Удалить"
            action={{
              act: () => deleteLesson(l.id),
              busy: "Удаляем…",
              done: "Удалён",
              then: () => {
                lessons.reload();
                notify.success("Урок удалён");
              },
            }}
          />,
        ),
    },
  ];

  return (
    <Load
      q={lessons}
      error="Уроки не загрузились"
      skeleton={
        <>
          <Head title="Уроки" />
          <div style={{ display: "grid", gap: 16 }}>
            <Sk w="100%" h={180} />
            <Sk w="100%" h={420} />
          </div>
        </>
      }
    >
      {(all) =>
        all.length === 0 ? (
          <Blank
            title="Создайте урок"
            second="и отправьте ссылку ученикам"
            act={
              <Btn icon={Plus} onClick={() => form(null)}>
                Создать урок
              </Btn>
            }
          />
        ) : (
          <>
            <Head title="Уроки">
              <Find value={q} onChange={setQ} placeholder="Урок или учитель" />
              <Btn icon={Plus} className="pr" aria-label="Создать урок" onClick={() => form(null)}>
                Создать
              </Btn>
            </Head>
            {on.length ? (
              <section className="now" aria-label="Сейчас идёт">
                <p>Сейчас идёт</p>
                <ul>
                  {on.map((l) => (
                    <li key={l.id}>
                      <div>
                        <h2>{l.title}</h2>
                        <span>
                          {teachersText(l)} · {live[l.id]} в комнате
                        </span>
                      </div>
                      <div className="act">
                        <Btn kind="white" onClick={() => enter(l)}>
                          Войти
                        </Btn>
                        <Menu label={`Ещё: ${l.title}`} items={menu(l)} />
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {shown.length ? (
              <div className="lt">
                {shown.map((l, i) => (
                  <article key={l.id} className="le" style={{ animationDelay: `${Math.min(i, 8) * 0.04}s` }}>
                    <div>
                      <h3>
                        <button type="button" className="go" onClick={() => enter(l)}>
                          {l.title}
                        </button>
                      </h3>
                      <p className="s m">{teachersText(l)}</p>
                    </div>
                    <Dot
                      icon={LinkIcon}
                      label={`Скопировать ссылку: ${l.title}`}
                      className="in cp"
                      action={{ act: () => copyText(joinUrl(l.joinPath)), busy: "Копируем", error: "Браузер не дал скопировать ссылку" }}
                    />
                    <Menu label={`Ещё: ${l.title}`} className="in" items={menu(l)} />
                  </article>
                ))}
              </div>
            ) : null}
            {more}
            {items.length === 0 ? <NothingFound onReset={() => setQ("")} /> : null}
            {entering ? <FullLoader label={entering} /> : null}
          </>
        )
      }
    </Load>
  );
}

// ─── окна урока ─────────────────────────────────────────────────────────

const RIGHTS: [keyof Pick<LessonSettings, "studentsCanSpeak" | "studentsCanPublishVideo" | "studentsCanDraw" | "studentsCanShareScreen">, string][] = [
  ["studentsCanSpeak", "Включать микрофон"],
  ["studentsCanPublishVideo", "Включать камеру"],
  ["studentsCanDraw", "Рисовать на доске"],
  ["studentsCanShareScreen", "Показывать экран"],
];

function LessonForm({ editing, teachers, onSaved }: { editing: LessonSummary | null; teachers: AsyncState<UserResponse[]>; onSaved: () => void }) {
  // Список учителей страница уже загрузила; если не вышло — окно спросит заново.
  const own = useAsync(() => (teachers.data ? Promise.resolve(teachers.data) : listTeachers()), []);
  const people = useMemo(() => own.data ?? [], [own.data]);
  const [title, setTitle] = useState(editing?.title ?? "");
  const [picked, setPicked] = useState<string[] | null>(null);
  const [rights, setRights] = useState<Partial<LessonSettings>>(editing?.settings ?? {});
  const [bad, setBad] = useState({ title: false, teachers: false });
  const saved = useRef<LessonSummary | null>(null);

  // Исключённых учителей в списке выбора нет — не сохраняем их молча. Единственный учитель выбран сразу.
  const teacherIds =
    picked ??
    (editing
      ? editing.teachers.map((t) => t.id).filter((id) => people.some((p) => p.id === id))
      : people.length === 1
        ? [people[0]!.id]
        : []);

  return (
    <Dlg
      title={editing ? "Настроить урок" : "Новый урок"}
      foot={
        <DlgBtn
          disabled={own.data === null}
          action={{
            act: async () => {
              const t = title.trim();
              setBad({ title: !t, teachers: teacherIds.length === 0 });
              if (!t) document.getElementById("lesson-title")?.focus();
              if (!t || teacherIds.length === 0) return false;
              const body = { title: t, teacherIds, settings: rights };
              saved.current = editing ? await updateLesson(editing.id, body) : await createLesson(body);
              return true;
            },
            busy: editing ? "Сохраняем…" : "Создаём…",
            done: editing ? "Сохранено" : "Создан",
            then: () => {
              onSaved();
              const path = saved.current?.joinPath;
              if (editing || !path) notify.success("Сохранено");
              else notify.success("Урок создан", { actions: [{ label: "Скопировать ссылку", primary: true, onClick: () => void copyLink(path) }] });
            },
          }}
        >
          {editing ? "Сохранить" : "Создать"}
        </DlgBtn>
      }
    >
      <Field
        id="lesson-title"
        label="Название"
        value={title}
        maxLength={200}
        placeholder="Алгебра, 8 класс"
        autoFocus={!editing}
        error={bad.title ? "Впишите название" : null}
        onChange={(e) => {
          setTitle(e.target.value);
          setBad((b) => ({ ...b, title: false }));
        }}
      />
      <div className="grp" role="group" aria-label="Кто ведёт">
        <span className="lb">Кто ведёт</span>
        <DlgLoad q={own} error="Учителя не загрузились">
          {(list) =>
            list.length === 0 ? (
              <p className="m">Учителей пока нет. Пригласите их в разделе «Команда»</p>
            ) : (
              <div className="chips many">
                {list.map((p) => (
                  <Chip
                    key={p.id}
                    on={teacherIds.includes(p.id)}
                    onClick={() => {
                      setPicked(teacherIds.includes(p.id) ? teacherIds.filter((x) => x !== p.id) : [...teacherIds, p.id]);
                      setBad((b) => ({ ...b, teachers: false }));
                    }}
                  >
                    {p.fullName}
                  </Chip>
                ))}
              </div>
            )
          }
        </DlgLoad>
        {bad.teachers ? (
          <span className="e" role="alert">
            Выберите учителя
          </span>
        ) : null}
      </div>
      <More label="Что могут ученики">
        <div className="grp" style={{ gap: 4 }}>
          {RIGHTS.map(([key, label]) => (
            <Switch key={key} on={rights[key] ?? defaultLessonSettings()[key]} onChange={(v) => setRights({ ...rights, [key]: v })}>
              {label}
            </Switch>
          ))}
        </div>
      </More>
    </Dlg>
  );
}

function Attendance({ lesson }: { lesson: LessonSummary }) {
  const log = useAsync(() => getAttendance(lesson.id), [lesson.id]);
  return (
    <Dlg title="Кто заходил" second={lesson.title}>
      <div>
        <DlgLoad q={log} error="Журнал не загрузился">
          {({ rows }) =>
            rows.length === 0 ? (
              <p className="m">Пока никто</p>
            ) : (
              [...rows]
                .sort((a, b) => b.joinedAt.localeCompare(a.joinedAt))
                .map((r) => (
                  <div className="li" key={`${r.participantId}${r.joinedAt}`}>
                    <div>
                      <span className="w">{r.displayName}</span>
                      <span className="s m">
                        {dayOf(r.joinedAt)}
                        {r.kind === "staff" ? ", учитель" : ""}
                      </span>
                    </div>
                    <span className="m num">
                      {timeOf(r.joinedAt)} – {r.leftAt ? timeOf(r.leftAt) : "на уроке"}
                    </span>
                  </div>
                ))
            )
          }
        </DlgLoad>
      </div>
    </Dlg>
  );
}

function LessonMaterials({ lesson }: { lesson: LessonSummary }) {
  const given = useAsync(() => listLessonMaterials(lesson.id).then((r) => r.items), [lesson.id]);
  const [picking, setPicking] = useState(false);
  const taken = given.data?.map((m) => m.materialId) ?? [];
  const add = useCallback(
    async (id: string) => {
      const r = await assignLessonMaterial(lesson.id, id);
      given.setData(r.items);
    },
    [lesson.id, given],
  );
  return (
    <Dlg
      title="Материалы"
      second={lesson.title}
      foot={
        <Btn kind="soft" icon={picking ? undefined : Plus} disabled={given.data === null} onClick={() => setPicking(!picking)}>
          {picking ? "К материалам урока" : "Добавить"}
        </Btn>
      }
    >
      {picking ? (
        <PickMaterial taken={taken} onPick={add} />
      ) : (
        <div>
          <DlgLoad q={given} error="Материалы не загрузились">
            {(items) =>
              items.length === 0 ? (
                <p className="m">Пока ничего</p>
              ) : (
                items.map((m) => (
                  <div className="li" key={m.id}>
                    <div>
                      <span className="w">{m.materialTitle}</span>
                      <span className="s m">{m.subject}</span>
                    </div>
                    <Dot
                      icon={X}
                      className="t"
                      label={`Убрать «${m.materialTitle}»`}
                      action={{
                        act: () => unassignLessonMaterial(lesson.id, m.materialId),
                        busy: "Убираем",
                        done: "",
                        then: () => given.setData(items.filter((x) => x.id !== m.id)),
                      }}
                    />
                  </div>
                ))
              )
            }
          </DlgLoad>
        </div>
      )}
    </Dlg>
  );
}

/** Выбор из готовых материалов: своих и, если открыты тарифом, Матиса. */
function PickMaterial({ taken, onPick }: { taken: string[]; onPick: (id: string) => Promise<void> }) {
  const [q, setQ] = useState("");
  const all = useAsync(async () => {
    const [mine, sources] = await Promise.all([listMaterials({ status: "published" }), listMaterialSources()]);
    const matis = sources.items.some((s) => s.source === "platform") ? (await listMaterials({ source: "platform" })).items : [];
    return [...mine.items.map((m) => ({ ...m, matis: false })), ...matis.map((m) => ({ ...m, matis: true }))];
  }, []);
  return (
    <>
      <Field id="pick-q" label="Найти" type="search" value={q} placeholder="Название или предмет" onChange={(e) => setQ(e.target.value)} />
      <div>
        <DlgLoad q={all} error="Библиотека не загрузилась">
          {(items) => {
            const list = items.filter((m) => !taken.includes(m.id) && hit(q, m.title, m.subject, m.topic));
            return list.length === 0 ? (
              <p className="m">{q ? "Ничего не нашлось" : "Готовых материалов пока нет"}</p>
            ) : (
              list.slice(0, 50).map((m) => (
                <div className="li" key={m.id}>
                  <div>
                    <span className="w">{m.title}</span>
                    <span className="s m">{[m.subject, gradesLabel(m.grades), m.matis && "Матис"].filter(Boolean).join(", ")}</span>
                  </div>
                  <Dot icon={Plus} className="in sm" label={`Добавить «${m.title}»`} action={{ act: () => onPick(m.id), busy: "Добавляем", done: "" }} />
                </div>
              ))
            );
          }}
        </DlgLoad>
      </div>
    </>
  );
}
