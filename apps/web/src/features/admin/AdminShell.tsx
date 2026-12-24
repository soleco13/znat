import { Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Building2, CalendarDays, ChevronDown, CirclePlay, CreditCard, Library, LifeBuoy, LogOut, SlidersHorizontal, UserRound, Users, Wallet, WifiOff, type LucideIcon } from "lucide-react";
import type { Space } from "@school/shared";

import { cn } from "@/lib/utils";
import { apiFetch } from "@/shared/api-client";
import { useAuthStore } from "@/shared/auth-store";
import { useBillingAccess } from "@/shared/billing-access";
import { usePlatformAnswer } from "@/shared/platform-access";
import { spaceLabel, switchSpace, useSpaces } from "@/shared/SpaceSwitcher";
import { SupportDialog } from "@/shared/SupportContacts";
import { notify } from "@/shared/ui/notify";
import { BrandMark } from "@/shared/ui/brand-mark";
import { UserAvatar } from "@/shared/ui/avatar";
import { CenteredSpinner } from "@/shared/ui/spinner";
import { TooltipProvider } from "@/shared/ui/tooltip";
import { closeAllDlg, DlgHost, errText, FullLoader, Menu, openDlg, Sk, type MenuEntry } from "./kit.js";
import { openLibrary } from "../platform/platform-api.js";
import { ParamsDialog } from "./ParamsDialog.js";

const PLATFORM_NAV: [string, string, LucideIcon][] = [
  ["/platform", "Клиенты", Building2],
  ["/platform/payments", "Платежи", Wallet],
  ["/platform/people", "Люди", Users],
];
const SPACE_NAV: [string, string, LucideIcon][] = [
  ["/lessons", "Уроки", CalendarDays],
  ["/admin/recordings", "Записи", CirclePlay],
  ["/materials", "Материалы", Library],
  ["/admin/team", "Команда", Users],
];

/** Какой раздел сейчас открыт: «Клиенты» — и для списка, и для карточки клиента. */
function isCurrent(to: string, path: string): boolean {
  if (to === "/platform") return path === "/platform" || path.startsWith("/platform/clients");
  return path === to || path.startsWith(`${to}/`);
}

/** Личный кабинет открывают из обоих миров — в шапке остаётся тот, откуда пришли. */
let lastWorld: "platform" | "space" = "space";

/**
 * Каркас администратора (макет 2026-12-24): слева где я сейчас, в центре
 * разделы, справа профиль. Супер-админ переключается между «Платформой» и
 * пространствами; у администратора школы — только своё пространство.
 */
export function AdminShell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const sheet = /^\/materials\/edit\/[^/]+/.test(pathname);
  const [opening, setOpening] = useState<string | null>(null);
  const online = useOnline();
  const [params, setParams] = useSearchParams();

  // Переход закрывает окна; стоит до открытия «Параметров», чтобы не закрыть и их.
  useEffect(() => {
    closeAllDlg();
    window.scrollTo(0, 0);
  }, [pathname]);

  // Старый адрес «Параметров» (/admin/settings) приводит сюда с пометкой в адресе.
  const wantParams = params.has("params");
  useEffect(() => {
    if (!wantParams) return;
    openDlg(<ParamsDialog />);
    setParams({}, { replace: true });
  }, [wantParams, setParams]);

  return (
    <TooltipProvider delayDuration={200}>
      <div className="min-h-dvh bg-background">
        {sheet ? null : <TopBar onOpening={setOpening} />}
        {sheet ? (
          <main className="pf-root mx-auto w-full max-w-[1240px] px-4 pb-24 sm:px-6"><Suspense fallback={<CenteredSpinner label="Открываем материал…" />}>{children}</Suspense></main>
        ) : (
          <main className="adm">
            <div className="page">
              {online ? null : (
                <p className="offl" role="status">
                  <WifiOff className="i" aria-hidden />
                  Нет интернета
                </p>
              )}
              {/* Шапка остаётся на месте, пока догружается сама страница. */}
              <Suspense fallback={<PageSkeleton />}>{children}</Suspense>
            </div>
          </main>
        )}
      </div>
      <DlgHost />
      {opening ? <FullLoader label={opening} /> : null}
    </TooltipProvider>
  );
}

function PageSkeleton() {
  return (
    <div aria-busy="true">
      <span className="sr" role="status">
        Загружаем
      </span>
      <Sk w="280px" h={64} r={20} />
      <div style={{ height: 44 }} />
      <Sk w="100%" h={320} />
    </div>
  );
}

function useOnline(): boolean {
  const [on, setOn] = useState(navigator.onLine);
  useEffect(() => {
    const f = () => setOn(navigator.onLine);
    window.addEventListener("online", f);
    window.addEventListener("offline", f);
    return () => {
      window.removeEventListener("online", f);
      window.removeEventListener("offline", f);
    };
  }, []);
  return on;
}

function TopBar({ onOpening }: { onOpening: (name: string | null) => void }) {
  const user = useAuthStore((s) => s.user);
  const clearAuth = useAuthStore((s) => s.clearAuth);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const access = usePlatformAnswer(true);
  const superAdmin = access === true;
  const billing = useBillingAccess(true);
  const spaces = useSpaces();
  const [support, setSupport] = useState(false);

  const account = pathname.startsWith("/account");
  const world = pathname.startsWith("/platform") ? "platform" : account && superAdmin ? lastWorld : "space";
  useEffect(() => {
    lastWorld = world;
  }, [world]);

  // Администратору школы раздел «Платформа» не принадлежит: по прямой ссылке возвращаем к урокам.
  const stranger = access === false && pathname.startsWith("/platform");
  useEffect(() => {
    if (stranger) navigate("/lessons", { replace: true });
  }, [stranger, navigate]);

  const current = spaces.find((s) => s.active);
  const nameOf = (s: Space) => (s.kind === "platform" ? "Матис" : spaceLabel(s));
  const name = world === "platform" ? "Платформа" : current ? nameOf(current) : "Матис";
  const nav = world === "platform" ? PLATFORM_NAV : SPACE_NAV;

  async function open(label: string, go: () => Promise<boolean>) {
    onOpening(label);
    // Удачный переход перезагружает страницу — заставку держим до этого. О сбое `switchSpace` говорит сам.
    const ok = await go().catch((e: unknown) => {
      notify.error("Не открылось", { text: errText(e, "Вы остались на прежнем месте") });
      return false;
    });
    if (!ok) onOpening(null);
  }

  const places: MenuEntry[] = [
    superAdmin && { label: "Платформа", on: world === "platform", onSelect: () => navigate("/platform") },
    ...spaces.map(
      (s): MenuEntry => ({
        label: nameOf(s),
        on: world === "space" && s.active,
        onSelect: () => (s.active ? navigate("/lessons") : void open(nameOf(s), () => switchSpace(s.schoolId, s.kind === "platform" ? "/materials" : "/lessons"))),
      }),
    ),
    // Библиотека «Матиса» заводится при первом открытии — и сразу открывается.
    superAdmin &&
      spaces.length > 0 &&
      !spaces.some((s) => s.kind === "platform") && {
        label: "Матис",
        onSelect: () => void open("Матис", async () => switchSpace((await openLibrary()).schoolId, "/materials")),
      },
  ];
  const many = superAdmin || spaces.length > 1;

  return (
    <header className="adm top">
      <div>
          <div className="lft">
            {many ? (
              <Menu
                label={`Сейчас: ${name}. Сменить`}
                align="start"
                items={places}
                trigger={
                  <button type="button" className="home" aria-label={`Сейчас: ${name}. Сменить`}>
                    <BrandMark className="mark" />
                    <span className="el">{name}</span>
                    <ChevronDown className="i" aria-hidden />
                  </button>
                }
              />
            ) : (
              <span className="home">
                <BrandMark className="mark" />
                <span className="el">{name}</span>
              </span>
            )}
          </div>
          <Nav items={nav} path={pathname} />
          <Menu
            label="Профиль"
            header={
              <div className="who">
                <b>{user?.fullName}</b>
                <span>{user?.email}</span>
              </div>
            }
            items={[
              { label: "Личный кабинет", icon: UserRound, onSelect: () => navigate("/account") },
              world === "space" && { label: "Параметры уроков", icon: SlidersHorizontal, onSelect: () => openDlg(<ParamsDialog />) },
              world === "space" && billing && { label: "Тариф", icon: CreditCard, onSelect: () => navigate("/billing") },
              { label: "Поддержка", icon: LifeBuoy, onSelect: () => setSupport(true) },
              "-",
              {
                label: "Выйти",
                icon: LogOut,
                onSelect: () => {
                  onOpening("Выходим");
                  void apiFetch("/auth/logout", { method: "POST" })
                    .catch(() => undefined)
                    .then(() => {
                      clearAuth();
                      navigate("/login");
                    });
                },
              },
            ]}
            trigger={
              <button type="button" className="prof" aria-label={`Профиль: ${user?.fullName ?? ""}`}>
                <UserAvatar colorKey={user?.id ?? ""} role="admin" size={44} />
              </button>
            }
          />
      </div>
      <SupportDialog open={support} onOpenChange={setSupport} />
    </header>
  );
}

/** Разделы с плашкой, которая переезжает к выбранному. */
function Nav({ items, path }: { items: [string, string, LucideIcon][]; path: string }) {
  const box = useRef<HTMLElement>(null);
  const [pos, setPos] = useState<{ left: number; width: number } | null>(null);
  const key = items[0]?.[0];
  useLayoutEffect(() => {
    const measure = () => {
      const el = box.current?.querySelector<HTMLElement>("[aria-current]");
      setPos(el ? { left: el.offsetLeft, width: el.offsetWidth } : null);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (box.current) ro.observe(box.current);
    return () => ro.disconnect();
  }, [path, key]);
  return (
    <nav ref={box} className="nav" aria-label="Разделы">
      {pos ? <span className="ind" style={pos} /> : null}
      {items.map(([to, label, Icon]) => {
        const on = isCurrent(to, path);
        return (
          <Link key={to} to={to} className={cn(on && pos && "ok")} aria-current={on ? "page" : undefined}>
            <Icon className="i" aria-hidden />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
