import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import type { PlatformSchool } from "@school/shared";

import { cn } from "@/lib/utils";
import { useAsync } from "@/shared/hooks/use-async";
import { getSchools } from "../platform/platform-api.js";
import { hit } from "./format.js";
import { Blank, FilterDot, Find, Head, Load, NothingFound, Sk, usePaged, type FilterGroup, type Filters } from "./kit.js";
import { clientNote, hasTrouble, isPaid, isTutor } from "./platform-parts.js";

const PLAN: Record<string, (c: PlatformSchool) => boolean> = {
  paid: isPaid,
  auto: (c) => c.subscriptionStatus === "active",
  bad: hasTrouble,
  no: (c) => !c.billingPlan,
};

/** «Платформа → Клиенты»: указатель крупными именами. */
export function ClientsPage() {
  const q = useAsync(getSchools, []);
  useEffect(() => {
    document.title = "Клиенты — Матис";
  }, []);
  return (
    <Load
      q={q}
      error="Клиенты не загрузились"
      skeleton={
        <>
          <Head title="Клиенты" />
          {[44, 37, 30, 23, 44, 37, 30].map((w, i) => (
            <div key={i} style={{ padding: "20px 0" }}>
              <Sk w={`${w}%`} h={34} r={14} />
            </div>
          ))}
        </>
      }
    >
      {/* Служебное пространство «Матиса» — не клиент. */}
      {(all) => <Index clients={all.filter((c) => c.kind !== "platform")} />}
    </Load>
  );
}

function Index({ clients }: { clients: PlatformSchool[] }) {
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const [f, setF] = useState<Filters>({});
  const n = (p: (c: PlatformSchool) => boolean) => clients.filter(p).length;
  const groups = (): FilterGroup[] => [
    {
      key: "kind",
      label: "Кто",
      options: [
        ["", "Все", clients.length],
        ["org", "Школы", n((c) => !isTutor(c))],
        ["ind", "Репетиторы", n(isTutor)],
      ],
    },
    {
      key: "plan",
      label: "Тариф",
      options: [
        ["", "Любой"],
        ["paid", "Действует", n(isPaid)],
        ["auto", "С автопродлением", n(PLAN.auto!)],
        ["bad", "Проблема с оплатой", n(hasTrouble)],
        ["no", "Без тарифа", n(PLAN.no!)],
      ],
    },
    {
      key: "access",
      label: "Доступ",
      options: [
        ["", "Любой"],
        ["off", "Заблокированные", n((c) => Boolean(c.blockedAt))],
      ],
    },
  ];
  const found = clients
    .filter((c) => hit(text, c.name, c.slug) && (!f.kind || (f.kind === "ind") === isTutor(c)) && (!f.plan || PLAN[f.plan]?.(c)) && (!f.access || Boolean(c.blockedAt)))
    // Наверху те, у кого не прошла оплата: им нужна помощь.
    .sort((a, b) => Number(hasTrouble(b)) - Number(hasTrouble(a)));
  const { shown, more } = usePaged(found, 15, `${text}|${JSON.stringify(f)}`);

  if (clients.length === 0) return <Blank title="Клиентов пока нет" second="появятся после регистрации" />;
  return (
    <>
      <Head title="Клиенты" soft={clients.length}>
        <Find value={text} onChange={setText} placeholder="Найти клиента" />
        <FilterDot groups={groups} value={f} onChange={setF} />
      </Head>
      {found.length === 0 ? (
        <NothingFound
          onReset={() => {
            setText("");
            setF({});
          }}
        />
      ) : (
        <ul className="idx">
          {shown.map((c) => (
            <li key={c.id}>
              <button type="button" className={cn(c.blockedAt && "off")} onClick={() => navigate(`/platform/clients/${c.id}`)}>
                <b>{c.name}</b>
                <span>{clientNote(c)}</span>
                <ArrowRight className="i" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {more}
    </>
  );
}
