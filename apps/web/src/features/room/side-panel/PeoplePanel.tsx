import { useState } from "react";
import { useParticipants } from "@livekit/components-react";
import { ConnectionQuality } from "livekit-client";
import { ChevronDown, Mic, MicOff, MonitorUp, PenLine, Search, Video, X } from "lucide-react";
import { useParams } from "react-router-dom";
import type { ParticipantSnapshot } from "@school/shared";

import { cn } from "@/lib/utils";
import { UserAvatar } from "@/shared/ui/avatar";
import { markRoleOf, participantColorKey } from "@/shared/ui/role-mark";
import { Slider } from "@/shared/ui/slider";
import { ISSUE_TEXT, helpParticipant, usePeerIssues } from "../device-help/peer-issues.js";
import { useParticipantVolumeStore } from "../participant-volume.js";

export type PermissionKey = "canDraw" | "canSpeak" | "canPublishVideo" | "canShareScreen";

const ROLE_LABEL: Record<string, string> = { teacher: "учитель", admin: "админ", methodist: "методист" };

/** Четыре права ученика — плитками в раскрытой строке (макет 2026-12-11). */
const PERMISSIONS = [
  { key: "canSpeak", label: "Слово", icon: Mic, on: "Забрать слово", off: "Дать слово" },
  { key: "canPublishVideo", label: "Камера", icon: Video, on: "Запретить камеру", off: "Разрешить камеру" },
  { key: "canDraw", label: "Доска", icon: PenLine, on: "Запретить рисовать", off: "Разрешить рисовать" },
  { key: "canShareScreen", label: "Экран", icon: MonitorUp, on: "Запретить демонстрацию", off: "Разрешить демонстрацию" },
] as const;

/** С какого числа участников над списком появляется поиск. */
const SEARCH_FROM = 11;

export type PeoplePanelProps = {
  participants: ParticipantSnapshot[];
  reconnectingIds?: ReadonlySet<string>;
  selfId: string | undefined;
  isTeacher: boolean;
  isAdmin: boolean;
  hasMedia: boolean;
  onTogglePermission: (userId: string, key: PermissionKey, value: boolean) => void;
  onMute: (userId: string) => void;
  onTogglePin: (userId: string, pinned: boolean) => void;
  onRemove: (participant: ParticipantSnapshot) => void;
  onSetCohost: (userId: string, cohost: boolean) => void;
  onLowerHand: (userId: string) => void;
  onNotice: (text: string) => void;
  /**
   * Телефон горизонтально: кого держать во втором окне камеры — только на этом
   * устройстве. `canPin` — у кого есть своё место в этом окне (не учитель урока).
   */
  cameraWindow?: { pinnedId: string | null; canPin: (p: ParticipantSnapshot) => boolean; onPin: (userId: string | null) => void };
};

type LiveState = { micOn: ReadonlySet<string>; speaking: ReadonlySet<string>; weak: ReadonlySet<string> } | null;

/** Внутри `<LiveKitRoom>`: живые микрофоны, кто говорит и у кого плохая связь. */
export function LivePeoplePanel(props: PeoplePanelProps) {
  const room = useParticipants();
  const live: LiveState = {
    micOn: new Set(room.filter((p) => p.isMicrophoneEnabled).map((p) => p.identity)),
    speaking: new Set(room.filter((p) => p.isSpeaking).map((p) => p.identity)),
    weak: new Set(
      room
        .filter((p) => p.connectionQuality === ConnectionQuality.Poor || p.connectionQuality === ConnectionQuality.Lost)
        .map((p) => p.identity),
    ),
  };
  return <PeoplePanelView {...props} live={live} />;
}

export function PeoplePanel(props: PeoplePanelProps) {
  return <PeoplePanelView {...props} live={null} />;
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

export function PeoplePanelView({
  participants,
  reconnectingIds,
  selfId,
  isTeacher,
  isAdmin,
  hasMedia,
  onTogglePermission,
  onMute,
  onTogglePin,
  onRemove,
  onSetCohost,
  onLowerHand,
  onNotice,
  cameraWindow,
  live,
}: PeoplePanelProps & { live: LiveState }) {
  const { id: lessonId } = useParams<{ id: string }>();
  const [openId, setOpenId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const volumes = useParticipantVolumeStore((s) => s.volumes);
  const setVolume = useParticipantVolumeStore((s) => s.setVolume);

  const issues = usePeerIssues((s) => s.byUser);

  const q = query.trim().toLowerCase();
  // Вы — первым, затем поднявшие руку (по очереди), затем по входу; вышедшие — в конце.
  const handRank = (p: ParticipantSnapshot) => (p.handRaised && p.connected ? 0 : 1);
  const rows = participants
    .filter((p) => !q || p.fullName.toLowerCase().includes(q))
    .sort((a, b) => {
      if (a.connected !== b.connected) return a.connected ? -1 : 1;
      if (a.userId === selfId) return -1;
      if (b.userId === selfId) return 1;
      if (handRank(a) !== handRank(b)) return handRank(a) - handRank(b);
      if (a.handRaised && b.handRaised) return (a.handRaisedAt ?? a.joinedAt).localeCompare(b.handRaisedAt ?? b.joinedAt);
      return a.joinedAt.localeCompare(b.joinedAt);
    });

  return (
    <div className="flex h-full min-h-0 flex-col">
      {participants.length >= SEARCH_FROM ? (
        <label className="mx-3 mb-2 flex h-10 shrink-0 items-center gap-2 rounded-full bg-surface-3 px-3.5">
          <Search className="size-4 shrink-0 text-text-3" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Найти участника"
            aria-label="Найти участника"
            className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-text-3"
          />
        </label>
      ) : null}
      <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 pb-3 [scrollbar-width:thin]">
        {rows.length === 0 ? <li className="py-8 text-center text-sm text-text-2">Никого не нашли</li> : null}
        {rows.map((p) => {
          const isSelf = p.userId === selfId;
          const open = openId === p.userId && !isSelf;
          const manage = isTeacher && !isSelf && !(p.kind === "staff" && p.role === "admin" && !isAdmin);
          // Раскрыть есть что: управление, своя громкость (у того, кто в уроке) или права учителя (админу).
          const expandable = !isSelf && (manage || (hasMedia && p.connected) || (isAdmin && p.kind === "guest"));
          const micOn = live ? p.connected && live.micOn.has(p.userId) : false;
          const talking = micOn && (live?.speaking.has(p.userId) ?? false);
          const weak = live?.weak.has(p.userId) ?? false;
          const hand = isTeacher && !isSelf && p.handRaised && p.connected;
          const trouble = isTeacher && !isSelf && p.connected ? issues[p.userId] : undefined;
          const roleLabel = p.kind === "staff" && p.role ? ROLE_LABEL[p.role] : p.cohost ? "учитель" : undefined;
          const suffix = isSelf
            ? " · вы"
            : !p.connected
              ? " · не в уроке"
              : reconnectingIds?.has(p.userId)
                ? " · переподключается"
                : weak
                  ? " · плохая связь"
                  : roleLabel
                  ? ` · ${roleLabel}`
                  : p.pinned
                    ? " · на экране"
                    : "";
          const volume = volumes.get(p.userId) ?? 1;
          return (
            <li
              key={p.userId}
              className={cn(
                "rounded-[20px] transition-colors",
                open ? "bg-surface-2" : hand ? "bg-primary-light" : "",
                !p.connected && "opacity-60",
              )}
            >
              <button
                type="button"
                disabled={!expandable}
                onClick={() => setOpenId(open ? null : p.userId)}
                aria-expanded={expandable ? open : undefined}
                aria-label={`${p.fullName}${micOn ? ", микрофон включён" : ", микрофон выключен"}${expandable ? (open ? ", скрыть действия" : ", показать действия") : ""}`}
                className={cn(
                  "flex min-h-[60px] w-full items-center gap-3 rounded-[20px] pl-3 pr-3 text-left transition-colors",
                  expandable && !open && !hand && "hover:bg-surface-2",
                  expandable && hand && !open && "hover:bg-primary-muted/40",
                  !expandable && "cursor-default",
                )}
              >
                <span
                  className={cn(
                    "shrink-0 rounded-full transition-shadow duration-200",
                    talking && "shadow-[0_0_0_2px_hsl(var(--card)),0_0_0_4px_hsl(var(--primary))]",
                  )}
                >
                  <UserAvatar colorKey={participantColorKey(p, lessonId)} role={markRoleOf(p.kind, p.role)} size={36} />
                </span>
                <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-foreground">
                  {p.fullName}
                  <span className="font-normal text-text-2">{suffix}</span>
                </span>
                {p.connected && live ? (
                  micOn ? (
                    <Mic className="size-[18px] shrink-0 text-primary" aria-hidden />
                  ) : (
                    <MicOff className="size-[18px] shrink-0 text-text-3" aria-hidden />
                  )
                ) : null}
                {expandable ? (
                  <ChevronDown
                    className={cn("size-[18px] shrink-0 text-text-3 transition-transform duration-200 ease-ds", open && "rotate-180")}
                    aria-hidden
                  />
                ) : null}
              </button>

              {/* Причину сообщает браузер ученика; «Помочь» снова открывает подсказку у него. */}
              {trouble ? (
                <div className="flex min-h-9 items-center gap-2 pb-3 pl-[60px] pr-3">
                  <span className={cn("min-w-0 flex-1 text-[13px] font-semibold leading-[1.35]", trouble.helped ? "text-text-2" : "text-destructive")}>
                    {trouble.helped ? "Подсказка уже на экране ученика" : ISSUE_TEXT[trouble.issue]}
                  </span>
                  {trouble.helped ? null : (
                    <button
                      type="button"
                      onClick={() => helpParticipant(p.userId)}
                      aria-label={`Помочь: ${p.fullName}`}
                      className="h-9 shrink-0 rounded-full bg-surface-3 px-4 text-[13.5px] font-semibold text-foreground transition-colors hover:bg-soft-hover active:scale-[.97]"
                    >
                      Помочь
                    </button>
                  )}
                </div>
              ) : null}

              {hand ? (
                <div className="flex items-center gap-2 pb-3 pl-[60px] pr-3">
                  <span className="min-w-0 flex-1 text-[13px] font-semibold text-primary">
                    {p.permissions.canSpeak ? "Слово дано" : "Хочет сказать"}
                  </span>
                  {p.permissions.canSpeak ? null : (
                    <button
                      type="button"
                      onClick={() => {
                        onTogglePermission(p.userId, "canSpeak", true);
                        onNotice(`${firstName(p.fullName)} может говорить`);
                      }}
                      className="h-9 shrink-0 rounded-full bg-primary px-4 text-[13.5px] font-semibold text-primary-foreground transition-colors hover:bg-primary-hover active:scale-[.97]"
                    >
                      Дать слово
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onLowerHand(p.userId)}
                    aria-label={`Опустить руку: ${p.fullName}`}
                    className="flex size-9 shrink-0 items-center justify-center rounded-full text-text-2 transition-colors hover:bg-card"
                  >
                    <X className="size-4" aria-hidden />
                  </button>
                </div>
              ) : null}

              {/* Действия раскрываются под строкой и сдвигают список — ничего не перекрывают. */}
              {open ? (
                <div className="sp-fade flex flex-col gap-3 px-3 pb-3.5 pt-1">
                  {manage ? (
                    <div role="group" aria-label="Что разрешено" className="grid grid-cols-4 gap-1.5">
                      {PERMISSIONS.map((perm) => {
                        const granted = p.permissions[perm.key];
                        const Icon = perm.icon;
                        return (
                          <button
                            key={perm.key}
                            type="button"
                            aria-pressed={granted}
                            aria-label={`${granted ? perm.on : perm.off}: ${p.fullName}`}
                            title={granted ? perm.on : perm.off}
                            onClick={() => onTogglePermission(p.userId, perm.key, !granted)}
                            className={cn(
                              "flex h-[60px] flex-col items-center justify-center gap-1 rounded-2xl text-xs font-semibold transition-colors active:scale-[.97]",
                              granted
                                ? "bg-primary text-primary-foreground hover:bg-primary-hover"
                                : "bg-card text-text-2 hover:text-foreground",
                            )}
                          >
                            <Icon className="size-[18px]" aria-hidden />
                            {perm.label}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                  {hasMedia && p.connected ? (
                    <label className="flex items-center gap-3 text-[13px] text-text-2">
                      <span className="shrink-0">Громкость у вас</span>
                      <Slider
                        value={[Math.round(volume * 100)]}
                        min={0}
                        max={100}
                        step={5}
                        onValueChange={([v]) => setVolume(p.userId, (v ?? 100) / 100)}
                        aria-label={`Громкость ${p.fullName} у вас`}
                      />
                      <span className="w-9 shrink-0 text-right text-xs tabular-nums text-text-3">{Math.round(volume * 100)}%</span>
                    </label>
                  ) : null}
                  <div className="flex flex-col">
                    {cameraWindow && p.connected && cameraWindow.canPin(p) ? (
                      <RowAction
                        onClick={() => {
                          const pinned = cameraWindow.pinnedId === p.userId;
                          cameraWindow.onPin(pinned ? null : p.userId);
                          onNotice(pinned ? "Камера откреплена" : `${firstName(p.fullName)} во втором окне`);
                        }}
                      >
                        {cameraWindow.pinnedId === p.userId ? "Открепить от второго окна" : "Закрепить во втором окне"}
                      </RowAction>
                    ) : null}
                    {manage && hasMedia && micOn ? (
                      <RowAction
                        onClick={() => {
                          onMute(p.userId);
                          onNotice("Микрофон выключен");
                        }}
                      >
                        Заглушить
                      </RowAction>
                    ) : null}
                    {manage && hasMedia ? (
                      <RowAction
                        onClick={() => {
                          onTogglePin(p.userId, !p.pinned);
                          onNotice(p.pinned ? "Откреплено" : `${firstName(p.fullName)} — на экране у всех`);
                        }}
                      >
                        {p.pinned ? "Открепить с экрана" : "Закрепить на экране"}
                      </RowAction>
                    ) : null}
                    {isAdmin && p.kind === "guest" ? (
                      <RowAction onClick={() => onSetCohost(p.userId, !p.cohost)}>
                        {p.cohost ? "Забрать права учителя" : "Выдать права учителя"}
                      </RowAction>
                    ) : null}
                    {manage ? (
                      <RowAction danger onClick={() => onRemove(p)}>
                        Удалить из урока
                      </RowAction>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function RowAction({ children, onClick, danger }: { children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "h-11 rounded-[14px] px-2.5 text-left text-[14.5px] transition-colors hover:bg-card",
        danger ? "text-destructive" : "text-foreground",
      )}
    >
      {children}
    </button>
  );
}
