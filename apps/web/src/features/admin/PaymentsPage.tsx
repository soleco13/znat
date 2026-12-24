import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { PlatformOverview, PlatformPayment } from "@school/shared";

import { cn } from "@/lib/utils";
import { useAsync } from "@/shared/hooks/use-async";
import { getOverview, getPayments } from "../platform/platform-api.js";
import { dateOf, hit, rub } from "./format.js";
import { Blank, FilterDot, Find, Load, Menu, NothingFound, openDlg, Sk, usePaged, type Filters } from "./kit.js";
import { Down, PaymentDlg, paySum, Roll } from "./platform-parts.js";

/** «Платформа → Платежи»: одно число и лента. */
export function PaymentsPage() {
  const q = useAsync(() => Promise.all([getOverview(), getPayments()]).then(([o, p]) => ({ o, p })), []);
  useEffect(() => {
    document.title = "Платежи — Матис";
  }, []);
  return (
    <Load
      q={q}
      error="Платежи не загрузились"
      skeleton={
        <>
          <div className="sum">
            <Sk w="70%" h={150} />
            <div style={{ height: 20 }} />
            <Sk w="220px" h={34} r={14} />
          </div>
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} style={{ padding: "16px 0" }}>
              <Sk w="100%" h={28} r={12} />
            </div>
          ))}
        </>
      }
    >
      {({ o, p }) => (p.length === 0 ? <Blank title="Платежей пока нет" second="первый появится сам" /> : <Feed o={o} payments={p} />)}
    </Load>
  );
}

const STATUS: [string, string][] = [
  ["", "Все"],
  ["confirmed", "Оплачены"],
  ["pending", "Ожидают"],
  ["canceled", "Не прошли"],
  ["chargebacked", "Возвраты"],
];

function Feed({ o, payments }: { o: PlatformOverview; payments: PlatformPayment[] }) {
  const navigate = useNavigate();
  const [period, setPeriod] = useState<"30" | "all">("30");
  const [text, setText] = useState("");
  const [f, setF] = useState<Filters>({});
  const found = payments.filter((p) => hit(text, p.schoolName, p.userEmail) && (!f.status || p.status === f.status));
  const { shown, more } = usePaged(found, 12, `${text}|${f.status ?? ""}`);
  const sum = rub(period === "30" ? o.revenue30dRub : o.revenueRub);
  const label = period === "30" ? "за 30 дней" : "за всё время";
  return (
    <>
      <div className="sum">
        <h1 className="x1 num">
          <Roll key={sum} text={sum} />
        </h1>
        <Menu
          label="Период"
          align="start"
          trigger={
            <button type="button">
              <span>{label}</span>
              <Down />
            </button>
          }
          items={[
            { label: "За 30 дней", on: period === "30", onSelect: () => setPeriod("30") },
            { label: "За всё время", on: period === "all", onSelect: () => setPeriod("all") },
          ]}
        />
      </div>
      <div className="mon hd" style={{ gap: 10 }}>
        <h2>Последние</h2>
        <Find value={text} onChange={setText} placeholder="Клиент или почта" />
        <FilterDot groups={() => [{ key: "status", options: STATUS }]} value={f} onChange={setF} />
      </div>
      {found.length === 0 ? (
        <NothingFound
          onReset={() => {
            setText("");
            setF({});
          }}
        />
      ) : null}
      {shown.map((p) => (
        <button
          key={p.id}
          type="button"
          className="pay"
          onClick={() => openDlg(<PaymentDlg p={p} onClient={() => navigate(`/platform/clients/${p.schoolId}`)} />)}
        >
          <span className="m s">{dateOf(p.createdAt)}</span>
          <span className="w el">{p.schoolName}</span>
          <span className={cn("a num", p.status !== "confirmed" && "no")}>{paySum(p)}</span>
        </button>
      ))}
      {more}
    </>
  );
}
