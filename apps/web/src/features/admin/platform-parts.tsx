import { useState } from "react";
import { ChevronDown } from "lucide-react";
import type { PlatformPayment, PlatformSchool, PlatformUser } from "@school/shared";

import { useAuthStore } from "@/shared/auth-store";
import { notify } from "@/shared/ui/notify";
import { blockUser } from "../platform/platform-api.js";
import { dateOf, lastSeen, planName, ROLE, rub, seenText, timeOf } from "./format.js";
import { Btn, Confirm, copyAction, Dlg, DlgBtn, openDlg, useCloseDlg } from "./kit.js";

// ─── клиент ─────────────────────────────────────────────────────────────

/** Личный кабинет репетитора называется так же, как он сам. */
export const isTutor = (c: PlatformSchool) => c.kind === "individual";
export const isPaid = (c: PlatformSchool) => Boolean(c.billingPlan) && (!c.paidUntil || new Date(c.paidUntil).getTime() > Date.now());
export const hasTrouble = (c: PlatformSchool) => c.subscriptionStatus === "past_due" || c.subscriptionStatus === "failed";

export const SUB: Record<NonNullable<PlatformSchool["subscriptionStatus"]>, string> = {
  pending: "ждёт ответа банка",
  active: "включено",
  past_due: "списание не прошло",
  cancelled: "отключено",
  failed: "не подключилось",
};

/** Одна короткая строка о том, что важно знать о клиенте. */
export function clientNote(c: PlatformSchool): string {
  if (c.blockedAt) return "заблокирован";
  if (hasTrouble(c)) return "оплата не прошла";
  if (c.subscriptionStatus === "pending") return "ждёт ответа банка";
  if (!c.billingPlan) return "";
  if (!c.paidUntil) return "без срока";
  return isPaid(c) ? `до ${dateOf(c.paidUntil)}` : `тариф истёк ${dateOf(c.paidUntil)}`;
}

// ─── платёж ─────────────────────────────────────────────────────────────

export const PAY: Record<PlatformPayment["status"], string> = { pending: "ожидает", confirmed: "оплачен", canceled: "не прошёл", chargebacked: "возврат" };
export const isManual = (p: PlatformPayment) => p.providerTxId === "вручную";
const how = (p: PlatformPayment) => (isManual(p) ? "вручную" : p.recurring ? "автопродление" : "разовая оплата");
export const paySum = (p: PlatformPayment) => (p.status !== "confirmed" ? PAY[p.status] : p.amountRub ? rub(p.amountRub) : "без оплаты");
export const payWhat = (p: PlatformPayment) => `${planName(p.plan)}, ${p.period === "year" ? "год" : "месяц"}`;

export function PaymentDlg({ p, onClient }: { p: PlatformPayment; onClient?: () => void }) {
  const rows: [string, string | null][] = [
    ["Клиент", p.schoolName],
    [isManual(p) ? "Включил" : "Оплатил", p.userEmail],
    ["За что", payWhat(p)],
    ["Как", how(p)],
    ["Когда", `${dateOf(p.createdAt)}, ${timeOf(p.createdAt)}`],
    ["Номер", isManual(p) ? null : p.providerTxId],
  ];
  return (
    <Dlg title={p.amountRub ? rub(p.amountRub) : "Без оплаты"} second={PAY[p.status]} foot={onClient ? <Btn kind="soft" onClick={onClient}>Открыть клиента</Btn> : undefined}>
      <Facts rows={rows} />
    </Dlg>
  );
}

export function Facts({ rows }: { rows: [string, string | null][] }) {
  return (
    <dl className="kv">
      {rows.map(([k, v]) =>
        v ? (
          <div key={k} style={{ display: "contents" }}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ) : null,
      )}
    </dl>
  );
}

// ─── человек ────────────────────────────────────────────────────────────

export function PersonDlg({ u, onChanged }: { u: PlatformUser; onChanged: () => void }) {
  const me = useAuthStore((s) => s.user?.email) === u.email;
  const [copy] = useState(() => ({ ...copyAction(u.email), busy: "Копируем…" }));
  return (
    <Dlg
      title={u.fullName}
      foot={
        <>
          <Btn kind="soft" action={copy}>
            Скопировать почту
          </Btn>
          {me ? null : u.isActive ? (
            <BlockBtn u={u} onChanged={onChanged} />
          ) : (
            <DlgBtn
              kind="ghost"
              action={{
                act: () => blockUser(u.id, false),
                busy: "Секунду…",
                then: () => {
                  onChanged();
                  notify.success("Доступ возвращён", { text: u.fullName });
                },
              }}
            >
              Разблокировать
            </DlgBtn>
          )}
        </>
      }
    >
      <Facts
        rows={[
          ["Почта", u.emailVerified ? u.email : `${u.email}, не подтверждена`],
          ["Роль", ROLE[u.role]],
          ["Где", u.schoolName],
          ["Доступ", u.isActive ? null : "заблокирован"],
          ["Был в сети", u.online ? "сейчас в сети" : seenText(lastSeen(u))],
          ["С нами с", dateOf(u.createdAt)],
        ]}
      />
    </Dlg>
  );
}

function BlockBtn({ u, onChanged }: { u: PlatformUser; onChanged: () => void }) {
  const close = useCloseDlg();
  return (
    <Btn
      kind="ghost"
      onClick={() =>
        openDlg(
          <Confirm
            title="Заблокировать?"
            second={u.fullName}
            text="Человек выйдет на всех устройствах. Уроки и записи сохранятся."
            yes="Заблокировать"
            action={{
              act: () => blockUser(u.id, true),
              busy: "Блокируем…",
              then: () => {
                close();
                onChanged();
                notify.success("Заблокирован", { text: u.fullName });
              },
            }}
          />,
        )
      }
    >
      Заблокировать
    </Btn>
  );
}

// ─── сумма ──────────────────────────────────────────────────────────────

/** Цифры докручиваются до суммы; для чтения с экрана — обычный текст. */
export function Roll({ text }: { text: string }) {
  return (
    <>
      <span className="sr">{text}</span>
      <span className="rl" aria-hidden>
        {[...text].map((ch, i) =>
          /\d/.test(ch) ? (
            <span className="dg" key={i}>
              <span style={{ "--a-n": ch, animationDelay: `${i * 0.05}s` } as React.CSSProperties}>
                {Array.from({ length: 10 }, (_, d) => (
                  <span key={d} style={{ display: "block" }}>
                    {d}
                  </span>
                ))}
              </span>
            </span>
          ) : (
            <span key={i}>{/\s/.test(ch) ? "\u00a0" : ch}</span>
          ),
        )}
      </span>
    </>
  );
}

export const Down = () => <ChevronDown className="i" aria-hidden />;
