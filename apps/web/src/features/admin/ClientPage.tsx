import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, ArrowUpRight, ChevronRight, Info, Lock, LockOpen, Minus, Plus } from "lucide-react";
import { BILLING_PLANS, type BillingPeriod, type BillingPlanId, type PlatformSchoolDetail } from "@school/shared";

import { useAsync } from "@/shared/hooks/use-async";
import { switchSpace } from "@/shared/SpaceSwitcher";
import { notify } from "@/shared/ui/notify";
import { blockSchool, extendSchool, getSchool } from "../platform/platform-api.js";
import { plural } from "../methodist/kit.js";
import { dateOf, lastSeen, planName, ROLE } from "./format.js";
import { Seen } from "./presence.js";
import { Blank, Btn, Chip, Confirm, Dlg, DlgBtn, Dot, FullLoader, Load, Menu, openDlg, Seg, Sk } from "./kit.js";
import { clientNote, Facts, isPaid, isTutor, paySum, payWhat, PersonDlg, SUB } from "./platform-parts.js";

/** Один клиент — плитками, как «Личный кабинет»: войти, тариф, люди, платежи. */
export function ClientPage() {
  const { id = "" } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const q = useAsync(() => getSchool(id), [id]);
  const [opening, setOpening] = useState(false);
  const name = q.data?.school.name;
  useEffect(() => {
    document.title = `${name ?? "Клиент"} — Матис`;
  }, [name]);

  if (q.errorStatus === 404) return <Blank title="Клиент не найден" act={<Btn onClick={() => navigate("/platform")}>Все клиенты</Btn>} />;
  return (
    <Load
      q={q}
      error="Клиент не загрузился"
      skeleton={
        <div className="lk">
          <Sk className="wide" w="100%" h={416} />
          <Sk w="100%" h={200} />
          <Sk w="100%" h={200} />
        </div>
      }
    >
      {(d) => {
        const c = d.school;
        const last = d.payments[0];
        const note = c.blockedAt ? "" : clientNote(c);
        return (
          <>
            <div className="lk">
              <button
                type="button"
                className="open"
                onClick={() => {
                  setOpening(true);
                  void switchSpace(c.id, c.kind === "platform" ? "/materials" : "/lessons").then((ok) => ok || setOpening(false));
                }}
              >
                <span className="r">
                  <span className="lb">
                    {isTutor(c) ? "Репетитор" : "Школа"}
                    {c.blockedAt ? ", заблокирован" : ""}
                  </span>
                  <span className="ar">
                    <ArrowUpRight className="i" aria-hidden />
                  </span>
                </span>
                <span>
                  <h1>{c.name}</h1>
                  <span className="w" style={{ display: "block", marginTop: 20 }}>
                    Открыть пространство
                  </span>
                </span>
              </button>
              <button type="button" onClick={() => openDlg(<PlanDlg d={d} onDone={q.setData} />)}>
                <span className="r">
                  <span className="lb">Тариф</span>
                  <span className="ar">
                    <Plus className="i" aria-hidden />
                  </span>
                </span>
                <span>
                  <h2>{planName(c.billingPlan)}</h2>
                  {note ? (
                    <span className="m" style={{ display: "block", marginTop: 8 }}>
                      {note}
                    </span>
                  ) : null}
                </span>
              </button>
              <button type="button" onClick={() => openDlg(<ClientPeople d={d} onChanged={q.reload} />)}>
                <span className="r">
                  <span className="lb">Люди</span>
                  <span className="ar">
                    <ArrowRight className="i" aria-hidden />
                  </span>
                </span>
                <h2>{c.users}</h2>
              </button>
              <button type="button" className="line" onClick={() => openDlg(<ClientPayments d={d} />)}>
                <span className="lb">Платежи</span>
                <span className="r">
                  {last ? (
                    <span className="w">
                      {paySum(last)}, {dateOf(last.createdAt)}
                    </span>
                  ) : (
                    <span className="m">Не было</span>
                  )}
                  <span className="ar">
                    <ArrowRight className="i" aria-hidden />
                  </span>
                </span>
              </button>
            </div>
            <div className="foot" style={{ justifyContent: "space-between" }}>
              <Link className="txt" to="/platform">
                <ArrowLeft className="i" aria-hidden />
                Все клиенты
              </Link>
              <Menu
                label="Ещё"
                className="t"
                items={[
                  { label: "Подробности", icon: Info, onSelect: () => openDlg(<ClientInfo d={d} />) },
                  c.kind !== "platform" && {
                    label: c.blockedAt ? "Разблокировать" : "Заблокировать",
                    icon: c.blockedAt ? LockOpen : Lock,
                    onSelect: () => openDlg(<BlockClient d={d} onDone={q.setData} />),
                  },
                ]}
              />
            </div>
            {opening ? <FullLoader label={c.name} /> : null}
          </>
        );
      }}
    </Load>
  );
}

function ClientInfo({ d }: { d: PlatformSchoolDetail }) {
  const c = d.school;
  const active = d.subscriptions.find((s) => s.status === "active" || s.status === "past_due") ?? d.subscriptions[0];
  return (
    <Dlg title={c.name}>
      <Facts
        rows={[
          ["Адрес", `/s/${c.slug}`],
          ["С нами с", dateOf(c.createdAt)],
          ["Автопродление", c.subscriptionStatus ? SUB[c.subscriptionStatus] : "нет"],
          ["Следующее списание", c.subscriptionStatus === "active" && active?.nextChargeAt ? dateOf(active.nextChargeAt) : null],
          ["Заблокирован", c.blockedAt ? dateOf(c.blockedAt) : null],
        ]}
      />
    </Dlg>
  );
}

function BlockClient({ d, onDone }: { d: PlatformSchoolDetail; onDone: (d: PlatformSchoolDetail) => void }) {
  const c = d.school;
  const block = !c.blockedAt;
  let next: PlatformSchoolDetail | null = null;
  return (
    <Confirm
      title={block ? "Заблокировать?" : "Разблокировать?"}
      second={c.name}
      text={block ? "Никто не сможет войти. Данные сохранятся." : "Люди снова смогут войти."}
      yes={block ? "Заблокировать" : "Разблокировать"}
      action={{
        act: async () => {
          next = await blockSchool(c.id, block);
        },
        busy: block ? "Блокируем…" : "Секунду…",
        then: () => {
          if (next) onDone(next);
          notify.success(block ? "Заблокирован" : "Доступ возвращён", { text: c.name });
        },
      }}
    />
  );
}

function ClientPeople({ d, onChanged }: { d: PlatformSchoolDetail; onChanged: () => void }) {
  return (
    <Dlg title="Люди" second={d.school.name}>
      <div>
        {d.users.length === 0 ? <p className="m">Никого</p> : null}
        {d.users.map((u) => (
          <button key={u.id} type="button" className="li" onClick={() => openDlg(<PersonDlg u={u} onChanged={onChanged} />)}>
            <div>
              <span className="w">{u.fullName}</span>
              <span className="s m">
                {ROLE[u.role]}
                {u.isActive ? "" : ", заблокирован"}
                {u.emailVerified ? "" : ", почта не подтверждена"}
              </span>
            </div>
            <Seen online={u.online} at={lastSeen(u)} />
            <ChevronRight className="i" aria-hidden />
          </button>
        ))}
      </div>
    </Dlg>
  );
}

function ClientPayments({ d }: { d: PlatformSchoolDetail }) {
  return (
    <Dlg title="Платежи" second={d.school.name}>
      <div>
        {d.payments.length === 0 ? <p className="m">Платежей не было</p> : null}
        {d.payments.map((p) => (
          <div className="li" key={p.id}>
            <div>
              <span className="w">{payWhat(p)}</span>
              <span className="s m">{dateOf(p.createdAt)}</span>
            </div>
            <span className="w num">{paySum(p)}</span>
          </div>
        ))}
      </div>
    </Dlg>
  );
}

/** Включить или продлить тариф без оплаты: по договору или в подарок. */
function PlanDlg({ d, onDone }: { d: PlatformSchoolDetail; onDone: (d: PlatformSchoolDetail) => void }) {
  const c = d.school;
  // Все тарифы, и скрытые с сайта школьные: школе их включают по договору. Репетитору — его тариф первым.
  const plans = BILLING_PLANS.map((p) => p.id);
  const [plan, setPlan] = useState<BillingPlanId>((c.billingPlan as BillingPlanId | null) ?? plans[0] ?? "tutor");
  const [n, setN] = useState(1);
  const [period, setPeriod] = useState<BillingPeriod>("month");
  const paid = isPaid(c);
  let next: PlatformSchoolDetail | null = null;
  return (
    <Dlg
      title={paid ? "Продлить тариф" : "Включить тариф"}
      second="без оплаты"
      foot={
        <DlgBtn
          action={{
            act: async () => {
              next = await extendSchool(c.id, { plan, period, count: n });
            },
            busy: paid ? "Продлеваем…" : "Включаем…",
            then: () => {
              if (!next) return;
              onDone(next);
              notify.success(paid ? "Тариф продлён" : "Тариф включён", { text: next.school.paidUntil ? `До ${dateOf(next.school.paidUntil)}` : undefined });
            },
          }}
        >
          {paid ? "Продлить" : "Включить"}
        </DlgBtn>
      }
    >
      <div className="chips" role="group" aria-label="Тариф">
        {plans.map((p) => (
          <Chip key={p} on={plan === p} onClick={() => setPlan(p)}>
            {planName(p)}
          </Chip>
        ))}
      </div>
      <div className="step">
        <Dot icon={Minus} label="Меньше" className="in" disabled={n < 2} onClick={() => setN(n - 1)} />
        <b className="num" aria-live="polite">
          {n}
        </b>
        <Dot icon={Plus} label="Больше" className="in" disabled={n > 23} onClick={() => setN(n + 1)} />
        <div style={{ flex: 1, minWidth: 190 }}>
          <Seg<BillingPeriod>
            label="Срок"
            value={period}
            onChange={setPeriod}
            options={[
              ["month", plural(n, ["месяц", "месяца", "месяцев"])],
              ["year", plural(n, ["год", "года", "лет"])],
            ]}
          />
        </div>
      </div>
    </Dlg>
  );
}
