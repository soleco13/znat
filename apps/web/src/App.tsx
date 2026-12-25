import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Suspense, useEffect, useState, type ReactElement } from "react";

import { GuestJoinPage, ShortJoinPage } from "./features/guest/GuestJoinPage.js";
import { AppUpdateWatcher } from "./shared/app-update.js";
import { useAuthStore } from "./shared/auth-store.js";
import { ErrorBoundary } from "./shared/ErrorBoundary.js";
import { RequireAuth } from "./shared/RequireAuth.js";
import { RequireRoomAccess } from "./shared/RequireRoomAccess.js";
import { HomeRedirect, RequireRole } from "./shared/RequireRole.js";
import type { Role } from "@school/shared";
import { FullscreenLoader } from "./shared/ui/fullscreen-loader.js";
import { useHeartbeat } from "./shared/use-heartbeat.js";
import { lazyNamed, withRetry } from "./shared/lazy-retry.js";
import { warmChunk } from "./shared/chunk-warmup.js";

// Каждая страница — отдельный кусок сборки: раньше всё приложение было одним
// файлом 4,9 МБ, и на мобильной сети страница урока не открывалась. Вход
// ученика по ссылке (`GuestJoinPage`) — в основном куске, он открывается первым.
const LoginPage = lazyNamed(() => import("./features/auth/LoginPage.js"), "LoginPage");
const AccountPage = lazyNamed(() => import("./features/account/AccountPage.js"), "AccountPage");
const ChangePasswordPage = lazyNamed(() => import("./features/account/ChangePasswordPage.js"), "ChangePasswordPage");
const ForgotPasswordPage = lazyNamed(() => import("./features/account/ForgotPasswordPage.js"), "ForgotPasswordPage");
const ResetPasswordPage = lazyNamed(() => import("./features/account/ResetPasswordPage.js"), "ResetPasswordPage");
const PrivacyPolicyPage = lazyNamed(() => import("./features/legal/LegalPages.js"), "PrivacyPolicyPage");
const TermsPage = lazyNamed(() => import("./features/legal/LegalPages.js"), "TermsPage");
const ConsentPage = lazyNamed(() => import("./features/legal/LegalPages.js"), "ConsentPage");
const LessonConsentPage = lazyNamed(() => import("./features/legal/LegalPages.js"), "LessonConsentPage");
const RequisitesPage = lazyNamed(() => import("./features/legal/LegalPages.js"), "RequisitesPage");
const BillingPage = lazyNamed(() => import("./features/billing/BillingPage.js"), "BillingPage");
const TestPayPage = lazyNamed(() => import("./features/billing/TestPayPage.js"), "TestPayPage");
const RegisterChoicePage = lazyNamed(() => import("./features/registration/RegisterChoicePage.js"), "RegisterChoicePage");
const IndividualRegisterPage = lazyNamed(() => import("./features/registration/IndividualRegisterPage.js"), "IndividualRegisterPage");
const OrganizationRegisterPage = lazyNamed(() => import("./features/registration/OrganizationRegisterPage.js"), "OrganizationRegisterPage");
const EmailSentPage = lazyNamed(() => import("./features/registration/EmailSentPage.js"), "EmailSentPage");
const VerifyEmailPage = lazyNamed(() => import("./features/registration/VerifyEmailPage.js"), "VerifyEmailPage");
const SpacePage = lazyNamed(() => import("./features/spaces/SpacePage.js"), "SpacePage");
const AcceptInvitePage = lazyNamed(() => import("./features/spaces/AcceptInvitePage.js"), "AcceptInvitePage");
const TeacherLessonsPage = lazyNamed(() => import("./features/lessons/TeacherLessonsPage.js"), "TeacherLessonsPage");
const MaterialEditorPage = lazyNamed(() => import("./features/materials/MaterialEditorPage.js"), "MaterialEditorPage");
const TeacherLibraryPage = lazyNamed(() => import("./features/materials/TeacherLibraryPage.js"), "TeacherLibraryPage");
const MethodistLibraryPage = lazyNamed(() => import("./features/methodist/MethodistLibraryPage.js"), "MethodistLibraryPage");
const MethodistCreatePage = lazyNamed(() => import("./features/methodist/MethodistCreatePage.js"), "MethodistCreatePage");
const EgressPage = lazyNamed(() => import("./features/recordings/EgressPage.js"), "EgressPage");
const RecordingReplayPage = lazyNamed(
  () => import("./features/recordings/RecordingReplayPage.js"),
  "RecordingReplayPage",
);
const TeacherRecordingsPage = lazyNamed(() => import("./features/recordings/TeacherRecordingsPage.js"), "TeacherRecordingsPage");
const LessonRecordingPage = lazyNamed(() => import("./features/recordings/LessonRecordingPage.js"), "LessonRecordingPage");
// Кабинет администратора и «Платформа» (макет 2026-12-24).
const AdminLessonsPage = lazyNamed(() => import("./features/admin/LessonsPage.js"), "LessonsPage");
const AdminRecordingsPage = lazyNamed(() => import("./features/admin/RecordingsPage.js"), "RecordingsPage");
const AdminRecordingPage = lazyNamed(() => import("./features/admin/RecordingPage.js"), "RecordingPage");
const TeamPage = lazyNamed(() => import("./features/admin/TeamPage.js"), "TeamPage");
const AdminMaterialsPage = lazyNamed(() => import("./features/admin/MaterialsPage.js"), "AdminMaterialsPage");
const ClientsPage = lazyNamed(() => import("./features/admin/ClientsPage.js"), "ClientsPage");
const ClientPage = lazyNamed(() => import("./features/admin/ClientPage.js"), "ClientPage");
const PaymentsPage = lazyNamed(() => import("./features/admin/PaymentsPage.js"), "PaymentsPage");
const PeoplePage = lazyNamed(() => import("./features/admin/PeoplePage.js"), "PeoplePage");
const AdminShell = lazyNamed(() => import("./features/admin/AdminShell.js"), "AdminShell");
const TeacherShell = lazyNamed(() => import("./shared/TeacherShell.js"), "TeacherShell");
const MethodistShell = lazyNamed(() => import("./features/methodist/MethodistShell.js"), "MethodistShell");
// Файлы урока — сначала докачкой с повторами (см. `shared/chunk-warmup.ts`).
const RoomPage = lazyNamed(
  async () => {
    await warmChunk("src/features/room/RoomPage.tsx");
    return import("./features/room/RoomPage.js");
  },
  "RoomPage",
);

/** Весь персонал: одинаковое дерево на всех страницах — каркас не пересоздаётся при переходе. */
const STAFF: Role[] = ["admin", "methodist", "teacher"];

/** Защищённая страница внутри общего каркаса приложения. `roles` — если задан, ограничивает доступ. */
function Shell({ children, roles }: { children: ReactElement; roles?: Role[] }) {
  // У каждой роли свой каркас: учитель (макет «ЛК учителя»), методист, администратор.
  const role = useAuthStore((s) => s.user?.role);
  const Frame = role === "teacher" ? TeacherShell : role === "methodist" ? MethodistShell : AdminShell;
  const adminOnly = roles?.length === 1 && roles[0] === "admin";
  const page = children.type as { preload?: () => void };
  // Каркас и страница качаются сразу и вместе с проверкой входа, а не цепочкой
  // «вход → каркас → страница»: на плохой связи каждое звено — лишняя секунда.
  useEffect(() => {
    if (role || adminOnly) Frame.preload();
    page.preload?.();
  }, [Frame, page, role, adminOnly]);
  useEffect(() => (role ? preloadSections(role) : undefined), [role]);
  const framed = (
    <Frame>
      <ErrorBoundary>{children}</ErrorBoundary>
    </Frame>
  );
  return <RequireAuth>{roles ? <RequireRole roles={roles}>{framed}</RequireRole> : framed}</RequireAuth>;
}

/** `/lessons`: учитель — новый кабинет, админ — список с «Сейчас идёт» и управлением. */
function LessonsRoute() {
  const isTeacher = useAuthStore((s) => s.user?.role) === "teacher";
  return isTeacher ? <TeacherLessonsPage /> : <AdminLessonsPage />;
}

LessonsRoute.preload = () => {
  const role = useAuthStore.getState().user?.role;
  if (role) (role === "teacher" ? TeacherLessonsPage : AdminLessonsPage).preload();
};

/** `/materials`: учитель — библиотека кабинета учителя, методист и админ — свои. */
function LibraryRoute() {
  const role = useAuthStore((s) => s.user?.role);
  if (role === "methodist") return <MethodistLibraryPage />;
  return role === "teacher" ? <TeacherLibraryPage /> : <AdminMaterialsPage />;
}

LibraryRoute.preload = () => {
  const role = useAuthStore.getState().user?.role;
  if (role) (role === "methodist" ? MethodistLibraryPage : role === "teacher" ? TeacherLibraryPage : AdminMaterialsPage).preload();
};

/** `/materials/edit`: методисту — «Создание», админу — «В работе» в его «Материалах». */
function CreateRoute() {
  const role = useAuthStore((s) => s.user?.role);
  return role === "methodist" ? <MethodistCreatePage /> : <Navigate to="/materials?tab=draft" replace />;
}

/** Остальные разделы меню: докачиваем в простое, чтобы переход был мгновенным. */
const SECTIONS: Partial<Record<Role, { preload: () => void }[]>> = {
  admin: [AdminLessonsPage, AdminRecordingsPage, AdminMaterialsPage, TeamPage],
  teacher: [TeacherLessonsPage, TeacherRecordingsPage, TeacherLibraryPage],
  methodist: [MethodistCreatePage, MethodistLibraryPage],
};
const SECTIONS_DELAY_MS = 3000;

/** Не при экономии трафика и не на медленной связи: там докачка мешала бы открытой странице. */
function preloadSections(role: Role): (() => void) | undefined {
  const link = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (link?.saveData || (link?.effectiveType && link.effectiveType !== "4g")) return undefined;
  const timer = setTimeout(() => SECTIONS[role]?.forEach((section) => section.preload()), SECTIONS_DELAY_MS);
  return () => clearTimeout(timer);
}

/**
 * Уведомления: на первом экране их нет, поэтому грузятся после него. Очередь
 * живёт отдельно (`notify`) — пришедшее раньше покажется, как только докачаются.
 * Не вышло — страница работает без них.
 */
const TOASTER_DELAY_MS = 2500;
function LateToaster() {
  const [Toaster, setToaster] = useState<typeof import("./shared/ui/notice-center.js").Toaster | null>(null);
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      withRetry(() => import("./shared/ui/notice-center.js"))().then(
        (m) => alive && setToaster(() => m.Toaster),
        () => undefined,
      );
    }, TOASTER_DELAY_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);
  return Toaster ? <Toaster /> : null;
}

export function App() {
  useHeartbeat();
  return (
    <BrowserRouter>
      <AppUpdateWatcher />
      <Suspense fallback={<FullscreenLoader label="Загрузка…" />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        {/* Э14.1 — публичная self-signup регистрация (§ план-ТЗ Э14), вне AppShell и RequireAuth. */}
        <Route path="/register" element={<RegisterChoicePage />} />
        <Route path="/register/individual" element={<IndividualRegisterPage />} />
        <Route path="/register/organization" element={<OrganizationRegisterPage />} />
        <Route path="/register/check-email" element={<EmailSentPage />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/privacy" element={<PrivacyPolicyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/consent" element={<ConsentPage />} />
        <Route path="/consent/lesson" element={<LessonConsentPage />} />
        <Route path="/requisites" element={<RequisitesPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/account" element={<Shell roles={STAFF}><AccountPage /></Shell>} />
        <Route path="/account/password" element={<Shell roles={STAFF}><ChangePasswordPage /></Shell>} />
        {/* Э14.1/Э14.2 — публичная визитка пространства и приём приглашения, вне AppShell/RequireAuth. */}
        <Route path="/s/:slug" element={<SpacePage />} />
        <Route path="/s/:slug/invite/:code" element={<AcceptInvitePage />} />
        {/* Э14.2 — приглашения в пространство, только admin. */}
        <Route
          path="/admin/invites"
          element={<Navigate to="/admin/team" replace />}
        />
        {/* Э12.6 — вход ученика по прямой ссылке, вне AppShell и RequireAuth. */}
        <Route path="/j/:token" element={<GuestJoinPage />} />
        {/* Короткая ссылка урока `/<код>` (lessonJoinCodeSchema). Статические
            пути выше (/login, /lessons, …) React Router ставит первыми. */}
        <Route path="/:token" element={<ShortJoinPage />} />
        {/* §4.2 ТЗ: уроки — admin и teacher; методист сюда не ходит. */}
        <Route
          path="/lessons"
          element={<Shell roles={["admin", "teacher"]}><LessonsRoute /></Shell>}
        />
        {/* Записи своих уроков — кабинет учителя; просмотр — по уроку (учителю открыт GET /lessons/:id/recordings). */}
        <Route
          path="/recordings"
          element={<Shell roles={["teacher"]}><TeacherRecordingsPage /></Shell>}
        />
        <Route
          path="/recordings/:lessonId/:recordingId"
          element={<Shell roles={["teacher"]}><LessonRecordingPage /></Shell>}
        />
        <Route
          path="/lessons/:id/room"
          element={
            <RequireRoomAccess>
              <ErrorBoundary title="Ошибка в уроке">
                <RoomPage />
              </ErrorBoundary>
            </RequireRoomAccess>
          }
        />
        {/* Э13: библиотека — просмотр/выбор (весь персонал); редактор —
            создание/правка (admin + methodist). Сам лист `/materials/edit/:id`
            открывают все — учитель попадает в него в режиме «Просмотр». */}
        <Route path="/billing" element={<Shell roles={["admin", "teacher"]}><BillingPage /></Shell>} />
        <Route path="/billing/test-pay" element={<Shell roles={["admin", "teacher"]}><TestPayPage /></Shell>} />
        <Route path="/platform" element={<Shell roles={["admin"]}><ClientsPage /></Shell>} />
        <Route path="/platform/clients/:id" element={<Shell roles={["admin"]}><ClientPage /></Shell>} />
        <Route path="/platform/payments" element={<Shell roles={["admin"]}><PaymentsPage /></Shell>} />
        <Route path="/platform/people" element={<Shell roles={["admin"]}><PeoplePage /></Shell>} />
        <Route path="/admin/team" element={<Shell roles={["admin"]}><TeamPage /></Shell>} />
        <Route path="/admin/members" element={<Navigate to="/admin/team" replace />} />
        <Route path="/materials" element={<Shell roles={STAFF}><LibraryRoute /></Shell>} />
        <Route
          path="/materials/edit"
          element={<Shell roles={["admin", "methodist"]}><CreateRoute /></Shell>}
        />
        <Route path="/materials/edit/:id" element={<Shell roles={STAFF}><MaterialEditorPage /></Shell>} />
        {/* §10.10 ТЗ — место на диске + архив записей всей школы, только admin. */}
        <Route
          path="/admin/recordings"
          element={<Shell roles={["admin"]}><AdminRecordingsPage /></Shell>}
        />
        <Route
          path="/admin/recordings/:id"
          element={<Shell roles={["admin"]}><AdminRecordingPage /></Shell>}
        />
        <Route
          path="/admin/settings"
          element={<Navigate to="/lessons?params=1" replace />}
        />
        {/* Э10.2 — layout-шаблон записи. Открывается headless-Chrome внутри
            LiveKit Egress на второй машине; без нашей сессии, вне каркаса. */}
        <Route path="/egress" element={<EgressPage />} />
        {/* Кадры доски/задания для рендера экспериментальной записи
            (docs/experimental-recording.md) — так же без нашей сессии. */}
        <Route path="/recording-replay" element={<RecordingReplayPage />} />
        <Route path="/" element={<RequireAuth><HomeRedirect /></RequireAuth>} />
      </Routes>
      </Suspense>
      <LateToaster />
    </BrowserRouter>
  );
}
