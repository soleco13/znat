import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { BookOpen, KeyRound, LifeBuoy, LogOut, PenLine } from "lucide-react";

import { cn } from "@/lib/utils";
import { apiFetch } from "@/shared/api-client";
import { useAuthStore } from "@/shared/auth-store";
import { ThemePicker } from "@/shared/ui/theme-picker";
import { UserAvatar } from "@/shared/ui/avatar";
import { BrandMark } from "@/shared/ui/brand-mark";
import { markRoleOf } from "@/shared/ui/role-mark";
import { SupportDialog } from "@/shared/SupportContacts";
import { TooltipProvider } from "@/shared/ui/tooltip";
import { Spinner } from "./kit.js";

/**
 * Каркас кабинета методиста (макет 2026-12-12) — свой, не учительский и не
 * админский: сверху знак, переключатель «Создание / Библиотека» и аватар с
 * меню (пароль, поддержка, выход). Лист материала (`/materials/edit/:id`)
 * идёт без этой шапки — у него своя панель.
 */
export function MethodistShell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const sheet = /^\/materials\/edit\/[^/]+/.test(pathname);
  return (
    <TooltipProvider delayDuration={200}>
      <div className="pf-root min-h-dvh bg-background">
        {sheet ? null : <TopBar />}
        <main className={cn("mx-auto w-full px-4 pb-24 sm:px-6", sheet ? "max-w-[1240px]" : "max-w-[1120px] pt-2")}>{children}</main>
      </div>
    </TooltipProvider>
  );
}

function TopBar() {
  const nav = (to: string, label: string, Icon: typeof PenLine, end?: boolean) => (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cn(
          "inline-flex h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-full px-5 text-[15px] font-semibold transition-[background-color,color] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-none",
          isActive ? "bg-ink text-white" : "text-muted-foreground hover:bg-secondary hover:text-foreground",
        )
      }
    >
      <Icon className="size-[18px]" aria-hidden />
      {label}
    </NavLink>
  );
  return (
    <header className="sticky top-0 z-30 bg-background/85 backdrop-blur-md">
      <div className="mx-auto flex w-full max-w-[1120px] flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3 sm:h-20 sm:flex-nowrap sm:px-6 sm:py-0">
        <Link to="/materials/edit" className="flex items-center gap-2.5 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <BrandMark className="size-[34px] text-primary" />
          <span className="font-display text-[19px] font-extrabold tracking-[-0.03em] text-foreground">Матис</span>
          <span className="hidden text-[13px] font-semibold text-muted-foreground sm:inline">методист</span>
        </Link>
        <nav aria-label="Разделы" className="order-3 flex w-full gap-1 rounded-full bg-card p-[5px] sm:order-none sm:mx-auto sm:w-auto">
          {nav("/materials/edit", "Создание", PenLine, true)}
          {nav("/materials", "Библиотека", BookOpen, true)}
        </nav>
        <ProfileMenu />
      </div>
    </header>
  );
}

function ProfileMenu() {
  const user = useAuthStore((s) => s.user);
  const clearAuth = useAuthStore((s) => s.clearAuth);
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [support, setSupport] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  async function logout() {
    setLeaving(true);
    await apiFetch("/auth/logout", { method: "POST" }).catch(() => {});
    clearAuth();
    navigate("/login");
  }

  const item = "flex h-12 w-full items-center gap-3 rounded-[14px] px-3 text-left text-[15px] font-semibold transition-colors hover:bg-secondary focus-visible:bg-secondary focus-visible:outline-none";
  return (
    <div ref={box} className="relative ml-auto sm:ml-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="Профиль"
        className="flex size-11 items-center justify-center rounded-full transition-transform active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        <UserAvatar colorKey={user?.id ?? ""} role={markRoleOf("staff", user?.role)} size={44} />
      </button>
      {open ? (
        <div role="menu" className="pf-ease absolute right-0 top-14 z-40 flex w-[260px] flex-col gap-0.5 rounded-[22px] bg-card p-2 shadow-[0_24px_60px_-20px_rgba(16,24,40,0.35)]" style={{ animationName: "pf-pop", animationDuration: "0.25s" }}>
          <div className="px-3 pb-3 pt-2.5">
            <p className="truncate font-display text-[17px] font-extrabold tracking-[-0.03em] text-foreground">{user?.fullName}</p>
            <p className="truncate text-[13.5px] text-muted-foreground">{user?.email}</p>
          </div>
          <div className="px-1 pb-2">
            <ThemePicker label="Тема" />
          </div>
          <Link role="menuitem" to="/account/password" className={item} onClick={() => setOpen(false)}>
            <KeyRound className="size-[18px]" aria-hidden />
            Сменить пароль
          </Link>
          <button role="menuitem" type="button" className={item} onClick={() => { setOpen(false); setSupport(true); }}>
            <LifeBuoy className="size-[18px]" aria-hidden />
            Поддержка
          </button>
          <button role="menuitem" type="button" className={cn(item, "text-destructive")} onClick={() => void logout()} disabled={leaving}>
            {leaving ? <Spinner /> : <LogOut className="size-[18px]" aria-hidden />}
            {leaving ? "Выходим…" : "Выйти"}
          </button>
        </div>
      ) : null}
      <SupportDialog open={support} onOpenChange={setSupport} />
    </div>
  );
}
