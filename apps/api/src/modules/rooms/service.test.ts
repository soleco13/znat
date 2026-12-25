import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccessTokenPayload } from "@school/shared";
import type { LessonActor } from "../guests/service.js";

/** Журнал посещений в памяти — та же логика, что у repo.ts (G-06). */
const { journal } = vi.hoisted(() => ({
  journal: [] as {
    id: string;
    lessonId: string;
    userId: string | null;
    guestId: string | null;
    joinedAt: number;
    leftAt: number | null;
  }[],
}));

const {
  lessonsServiceMock,
  usersServiceMock,
  repoMock,
  mediaServiceMock,
  canvasServiceMock,
  schoolSettingsServiceMock,
  guestsServiceMock,
} = vi.hoisted(() => ({
  guestsServiceMock: {
    revokeGuestSession: vi.fn(),
    isGuestSessionRevoked: vi.fn().mockResolvedValue(false),
  },
  canvasServiceMock: {
    closeCanvasDocument: vi.fn(),
    setDrawPermission: vi.fn(),
    setDrawPermissionResolver: vi.fn(),
    setGuestAccessGate: vi.fn(),
    disconnectCanvasParticipant: vi.fn(),
  },
  lessonsServiceMock: {
    assertRoomWithinPlan: vi.fn().mockResolvedValue(undefined),
    getLesson: vi.fn(),
    listLessonIds: vi.fn(),
    ensureLivekitRoom: vi.fn(),
    getLessonByLivekitRoom: vi.fn(),
    getLessonForGuestSession: vi.fn(),
    findLivekitRoom: vi.fn().mockResolvedValue(null),
    onJoinLinkRotated: vi.fn(),
    onTeachersUnassigned: vi.fn(),
  },
  usersServiceMock: {
    getUserForAuth: vi.fn(),
  },
  repoMock: {
    insertJoin: vi.fn(async (input: { lessonId: string; userId: string | null; guestId: string | null }) => {
      const row = { id: `row-${journal.length + 1}`, ...input, joinedAt: Date.now() + journal.length, leftAt: null };
      journal.push(row);
      return row;
    }),
    closeOpenSession: vi.fn(async (lessonId: string, participantId: string) => {
      for (const r of journal) {
        if (r.lessonId === lessonId && (r.userId === participantId || r.guestId === participantId) && r.leftAt === null) {
          r.leftAt = Date.now();
        }
      }
    }),
    findSessionHistory: vi.fn(
      async (lessonId: string, identity: { userId: string | null; guestId: string | null }, since: Date) => {
        const mine = journal
          .filter((r) => r.lessonId === lessonId && (identity.guestId ? r.guestId === identity.guestId : r.userId === identity.userId))
          .sort((a, b) => b.joinedAt - a.joinedAt);
        const latest = mine[0];
        return {
          latest: latest ? { id: latest.id, leftAt: latest.leftAt === null ? null : new Date(latest.leftAt) } : null,
          recent: mine.filter((r) => r.joinedAt >= since.getTime()).length,
        };
      },
    ),
    reopenSession: vi.fn(async (id: string) => {
      const row = journal.find((r) => r.id === id);
      if (row) row.leftAt = null;
    }),
    reopenLatestIfClosed: vi.fn(async (lessonId: string, identity: { userId: string | null; guestId: string | null }) => {
      const latest = journal
        .filter((r) => r.lessonId === lessonId && (identity.guestId ? r.guestId === identity.guestId : r.userId === identity.userId))
        .sort((a, b) => b.joinedAt - a.joinedAt)[0];
      if (latest && latest.leftAt !== null) latest.leftAt = null;
    }),
    insertChatMessage: vi.fn(),
    findUnsentChatFile: vi.fn(),
    findChatFile: vi.fn(),
    restoreChatMessage: vi.fn(),
    listChatMessages: vi.fn(),
    softDeleteChatMessage: vi.fn(),
    countOpenSessions: vi.fn(),
    findChatAuthor: vi.fn(),
    findCanonicalParticipant: vi.fn().mockResolvedValue(null),
  },
  mediaServiceMock: {
    createParticipantConnection: vi.fn().mockResolvedValue({ token: "fake-token", url: "ws://localhost:7880" }),
    updateLivePermissions: vi.fn(),
    muteParticipant: vi.fn(),
    muteMicrophones: vi.fn(),
    findOtherActiveScreenShares: vi.fn().mockResolvedValue([]),
    muteScreenShare: vi.fn(),
    removeParticipant: vi.fn(),
    listConnectedIdentities: vi.fn().mockResolvedValue(new Set()),
    ensureRoom: vi.fn().mockResolvedValue(undefined),
    mediaTokenTtlSeconds: vi.fn().mockReturnValue(900),
    mediaIdentity: (id: string, slot = 1) => (slot > 1 ? `${id}~${slot}` : id),
    parseMediaIdentity: (identity: string) => {
      const m = /^(.*)~(\d+)$/.exec(identity);
      return m ? { participantId: m[1]!, slot: Number(m[2]) } : { participantId: identity, slot: 1 };
    },
  },
  schoolSettingsServiceMock: {
    // Параметры школы (запрос 2026-09-14) — `join()` подмешивает мягкие
    // дефолты качества в ответ; тестам не важны конкретные значения.
    getClientMediaSettings: vi.fn().mockResolvedValue({
      screenShareEnabled: true,
      pipEnabled: true,
      cameraResolution: "720p",
      cameraFps: 24,
      cameraBitrateKbps: 1700,
      micHighQuality: false,
      noiseSuppressionEnabled: true,
      screenShareResolution: "1080p",
      screenShareFps: 15,
      screenShareBitrateKbps: 2500,
    }),
  },
}));

vi.mock("../lessons/service.js", () => lessonsServiceMock);
vi.mock("../billing/service.js", () => ({
  // Э15.6: лимиты тарифа — в этих тестах школе всё разрешено.
  planLimits: vi.fn().mockResolvedValue({ plan: "school", limits: { rooms: 99, teachers: 99, methodists: null, studentsPerLesson: 1000, recordingHoursPerMonth: null, matisLibrary: true } }),
  assertRoleSeat: vi.fn().mockResolvedValue(undefined),
  assertRecordingAllowed: vi.fn().mockResolvedValue(undefined),
  upgradeHint: () => "",
  onPaid: vi.fn(),
}));
vi.mock("../users/service.js", () => usersServiceMock);
vi.mock("./repo.js", () => repoMock);
vi.mock("../media/service.js", () => mediaServiceMock);
vi.mock("../canvas/service.js", () => canvasServiceMock);
vi.mock("../school-settings/service.js", () => schoolSettingsServiceMock);
vi.mock("../guests/service.js", () => guestsServiceMock);

// presence.ts общается с реальным Redis — подменяем на in-memory реализацию,
// оставляя чистые функции (defaultPermissions, isStaleEntry) настоящими.
vi.mock("./presence.js", async () => {
  const actual = await vi.importActual<typeof import("./presence.js")>("./presence.js");
  const rooms = new Map<string, Map<string, unknown>>();
  const modes = new Map<string, string>();
  const modesBeforeShare = new Map<string, string>();
  const stages = new Map<string, string>();
  const screenShareLocks = new Map<string, string>();
  const grants = new Map<string, unknown>();
  const entryLocks = new Set<string>();
  const cohosts = new Set<string>();
  const currentActivities = new Map<string, string>();
  const activitiesOverShare = new Set<string>();
  const chatLocks = new Set<string>();
  const chatFilesLocks = new Set<string>();
  const chatIdem = new Map<string, string>();
  const chatRate = new Map<string, number>();
  const leftMarks = new Set<string>();
  const newGuests = new Map<string, number[]>();
  const sessionSlots = new Map<string, Map<number, { tabId: string; at: number }>>();
  const roomMap = (lessonId: string) => {
    let m = rooms.get(lessonId);
    if (!m) {
      m = new Map();
      rooms.set(lessonId, m);
    }
    return m;
  };
  return {
    ...actual,
    setParticipant: vi.fn(async (lessonId: string, userId: string, entry: unknown) => {
      roomMap(lessonId).set(userId, entry);
    }),
    getParticipant: vi.fn(async (lessonId: string, userId: string) => roomMap(lessonId).get(userId) ?? null),
    removeParticipant: vi.fn(async (lessonId: string, userId: string) => {
      roomMap(lessonId).delete(userId);
    }),
    // Атомарные изменения в Redis — здесь та же логика через чистую applyPresencePatch.
    patchParticipant: vi.fn(
      async (
        lessonId: string,
        userId: string,
        patch: Parameters<typeof actual.applyPresencePatch>[1],
        condition?: Parameters<typeof actual.applyPresencePatch>[2],
      ) => {
        const before = roomMap(lessonId).get(userId) as Parameters<typeof actual.applyPresencePatch>[0] | undefined;
        if (!before) return null;
        const after = actual.applyPresencePatch(before, patch, condition);
        if (!after) return null;
        roomMap(lessonId).set(userId, after);
        return { before, after };
      },
    ),
    removeParticipantIf: vi.fn(
      async (lessonId: string, userId: string, condition: Parameters<typeof actual.applyPresencePatch>[2]) => {
        const entry = roomMap(lessonId).get(userId) as Parameters<typeof actual.applyPresencePatch>[0] | undefined;
        if (!entry || !actual.applyPresencePatch(entry, {}, condition)) return false;
        roomMap(lessonId).delete(userId);
        return true;
      },
    ),
    listParticipants: vi.fn(async (lessonId: string) => new Map(roomMap(lessonId))),
    listRoomIds: vi.fn(async () => [...rooms.entries()].filter(([, m]) => m.size > 0).map(([id]) => id)),
    getGrantedPermissions: vi.fn(async (lessonId: string, userId: string) => grants.get(`${lessonId}:${userId}`) ?? null),
    setGrantedPermissions: vi.fn(async (lessonId: string, userId: string, permissions: unknown) => {
      grants.set(`${lessonId}:${userId}`, permissions);
    }),
    clearGrantedPermissions: vi.fn(async (lessonId: string, userId: string) => {
      grants.delete(`${lessonId}:${userId}`);
    }),
    // Тот же контракт, что у Lua-скрипта ADMIT_GUEST_SCRIPT: проверка и запись одним шагом.
    admitGuest: vi.fn(
      async (
        lessonId: string,
        userId: string,
        entry: unknown,
        maxGuests: number,
        newGuestLimit?: { max: number; windowMs: number; now?: number },
      ) => {
        const m = roomMap(lessonId);
        if (m.has(userId)) return "exists";
        const guests = [...m.values()].filter((e) => (e as { kind: string }).kind === "guest").length;
        if (guests >= maxGuests) return "full";
        if (newGuestLimit) {
          const now = newGuestLimit.now ?? Date.now();
          const recent = (newGuests.get(lessonId) ?? []).filter((t) => t > now - newGuestLimit.windowMs);
          if (recent.length >= newGuestLimit.max) return "throttled";
          newGuests.set(lessonId, [...recent, now]);
        }
        m.set(userId, entry);
        return "admitted";
      },
    ),
    markLeft: vi.fn(async (lessonId: string, userId: string) => {
      leftMarks.add(`${lessonId}:${userId}`);
    }),
    clearLeft: vi.fn(async (lessonId: string, userId: string) => {
      leftMarks.delete(`${lessonId}:${userId}`);
    }),
    hasLeft: vi.fn(async (lessonId: string, userId: string) => leftMarks.has(`${lessonId}:${userId}`)),
    countGuests: vi.fn(
      async (lessonId: string) =>
        [...roomMap(lessonId).values()].filter((e) => (e as { kind: string }).kind === "guest").length,
    ),
    getCurrentActivity: vi.fn(async (lessonId: string) => currentActivities.get(lessonId) ?? null),
    setCurrentActivity: vi.fn(async (lessonId: string, id: string | null) => {
      if (id) {
        currentActivities.set(lessonId, id);
        activitiesOverShare.add(lessonId);
      } else {
        currentActivities.delete(lessonId);
        activitiesOverShare.delete(lessonId);
      }
    }),
    isActivityOverShare: vi.fn(async (lessonId: string) => activitiesOverShare.has(lessonId)),
    clearActivityOverShare: vi.fn(async (lessonId: string) => {
      activitiesOverShare.delete(lessonId);
    }),
    isCohost: vi.fn(async (lessonId: string, userId: string) => cohosts.has(`${lessonId}:${userId}`)),
    setCohost: vi.fn(async (lessonId: string, userId: string, on: boolean) => {
      if (on) cohosts.add(`${lessonId}:${userId}`);
      else cohosts.delete(`${lessonId}:${userId}`);
    }),
    isChatLocked: vi.fn(async (lessonId: string) => chatLocks.has(lessonId)),
    isGameChatLocked: vi.fn(async () => false),
    setGameChatLocked: vi.fn(async () => undefined),
    setChatLocked: vi.fn(async (lessonId: string, locked: boolean) => {
      if (locked) chatLocks.add(lessonId);
      else chatLocks.delete(lessonId);
    }),
    isChatFilesLocked: vi.fn(async (lessonId: string) => chatFilesLocks.has(lessonId)),
    setChatFilesLocked: vi.fn(async (lessonId: string, locked: boolean) => {
      if (locked) chatFilesLocks.add(lessonId);
      else chatFilesLocks.delete(lessonId);
    }),
    isEntryLocked: vi.fn(async (lessonId: string) => entryLocks.has(lessonId)),
    isAdmitted: vi.fn(async () => false),
    listSessionSlots: vi.fn(async (lessonId: string, userId: string) => new Map(sessionSlots.get(`${lessonId}:${userId}`) ?? [])),
    claimSessionSlot: vi.fn(async (lessonId: string, userId: string, slot: number, tabId: string) => {
      const k = `${lessonId}:${userId}`;
      const m = sessionSlots.get(k) ?? new Map();
      m.set(slot, { tabId, at: Date.now() });
      sessionSlots.set(k, m);
    }),
    releaseSessionSlot: vi.fn(async (lessonId: string, userId: string, slot: number) => {
      sessionSlots.get(`${lessonId}:${userId}`)?.delete(slot);
    }),
    clearSessionSlots: vi.fn(async (lessonId: string, userId: string) => {
      sessionSlots.delete(`${lessonId}:${userId}`);
    }),
    setEntryLocked: vi.fn(async (lessonId: string, locked: boolean) => {
      if (locked) entryLocks.add(lessonId);
      else entryLocks.delete(lessonId);
    }),
    countConnected: vi.fn(
      async (lessonId: string) =>
        [...roomMap(lessonId).values()].filter((e) => (e as { connected: boolean }).connected).length,
    ),
    // Э6.4: тоже бьёт в реальный Redis в оригинале — тот же in-memory приём, что и выше.
    getLessonMode: vi.fn(async (lessonId: string) => modes.get(lessonId) ?? "lecture"),
    setLessonMode: vi.fn(async (lessonId: string, mode: string) => {
      modes.set(lessonId, mode);
    }),
    // Э7.3: аналогично — сохранённый режим до начала демонстрации экрана.
    getLessonModeBeforeShare: vi.fn(async (lessonId: string) => modesBeforeShare.get(lessonId) ?? null),
    setLessonModeBeforeShare: vi.fn(async (lessonId: string, mode: string | null) => {
      if (mode === null) modesBeforeShare.delete(lessonId);
      else modesBeforeShare.set(lessonId, mode);
    }),
    // Э12 полировка: стейдж урока — тот же приём, что и режим выше.
    getLessonStage: vi.fn(async (lessonId: string) => stages.get(lessonId) ?? "people"),
    setLessonStage: vi.fn(async (lessonId: string, stage: string) => {
      stages.set(lessonId, stage);
    }),
    // Пользовательский баг (2026-09-14): лок демонстрации — тот же in-memory приём.
    claimScreenShare: vi.fn(async (lessonId: string, participantId: string) => {
      if (screenShareLocks.has(lessonId)) return false;
      screenShareLocks.set(lessonId, participantId);
      return true;
    }),
    forceClaimScreenShare: vi.fn(async (lessonId: string, participantId: string) => {
      screenShareLocks.set(lessonId, participantId);
    }),
    getScreenShareHolder: vi.fn(async (lessonId: string) => screenShareLocks.get(lessonId) ?? null),
    releaseScreenShare: vi.fn(async (lessonId: string, participantId: string) => {
      if (screenShareLocks.get(lessonId) === participantId) screenShareLocks.delete(lessonId);
    }),
    // Идемпотентность чата — тот же in-memory приём, что и лок демонстрации.
    hitChatRate: vi.fn(async (lessonId: string, participantId: string | null, windowMs: number, now = Date.now()) => {
      const window = Math.floor(now / windowMs);
      const bump = (key: string) => {
        const next = (chatRate.get(key) ?? 0) + 1;
        chatRate.set(key, next);
        return next;
      };
      const lesson = bump(`${lessonId}:${window}`);
      const participant = participantId ? bump(`${lessonId}:${participantId}:${window}`) : 0;
      return { participant, lesson };
    }),
    claimChatIdempotency: vi.fn(async (lessonId: string, participantId: string, key: string) => {
      const k = `${lessonId}:${participantId}:${key}`;
      if (chatIdem.has(k)) return false;
      chatIdem.set(k, "pending");
      return true;
    }),
    getChatIdempotencyResult: vi.fn(async (lessonId: string, participantId: string, key: string) => {
      const v = chatIdem.get(`${lessonId}:${participantId}:${key}`);
      return v === undefined || v === "pending" ? null : v;
    }),
    setChatIdempotencyResult: vi.fn(async (lessonId: string, participantId: string, key: string, json: string) => {
      chatIdem.set(`${lessonId}:${participantId}:${key}`, json);
    }),
    releaseChatIdempotency: vi.fn(async (lessonId: string, participantId: string, key: string) => {
      chatIdem.delete(`${lessonId}:${participantId}:${key}`);
    }),
    __clear: () => {
      sessionSlots.clear();
      chatIdem.clear();
      leftMarks.clear();
      rooms.clear();
      modes.clear();
      modesBeforeShare.clear();
      stages.clear();
      screenShareLocks.clear();
      grants.clear();
      entryLocks.clear();
      cohosts.clear();
      currentActivities.clear();
      activitiesOverShare.clear();
      chatLocks.clear();
      chatFilesLocks.clear();
      newGuests.clear();
    },
  };
});

const roomsService = await import("./service.js");
// Подписка на перевыпуск ссылки делается при загрузке модуля — забираем её до clearAllMocks.
const onJoinLinkRotatedListener = lessonsServiceMock.onJoinLinkRotated.mock.calls[0]![0] as (
  lessonId: string,
) => Promise<void>;
const onTeachersUnassignedListener = lessonsServiceMock.onTeachersUnassigned.mock.calls[0]![0] as (
  schoolId: string,
  lessonId: string,
  userIds: string[],
) => Promise<void>;
const presence = (await import("./presence.js")) as unknown as { __clear: () => void };
const presenceModule = await import("./presence.js");
const { roomEvents } = await import("./events.js");

const SCHOOL_ID = "11111111-1111-1111-1111-111111111111";
const LESSON_ID = "22222222-2222-2222-2222-222222222222";
const TEACHER_ID = "33333333-3333-3333-3333-333333333333";
const STUDENT_ID = "44444444-4444-4444-4444-444444444444";
const OTHER_STUDENT_ID = "55555555-5555-5555-5555-555555555555";
const SECOND_LESSON_ID = "77777777-7777-7777-7777-777777777701";

function baseLesson(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: LESSON_ID,
    schoolId: SCHOOL_ID,
    teacherId: TEACHER_ID,
    teacherIds: [TEACHER_ID],
    title: "Урок",
    subject: "Математика",
    startsAt: new Date(),
    durationMin: 45,
    livekitRoom: null,
    settings: {},
    ...overrides,
  };
}

function teacherToken(): AccessTokenPayload {
  return { sub: TEACHER_ID, schoolId: SCHOOL_ID, role: "teacher" };
}
/** Э12.9: роли `student` в модели нет — «легаси»-JWT, выданный до деплоя (TTL access-токена ещё не истёк). */
function studentToken(sub = STUDENT_ID): AccessTokenPayload {
  return { sub, schoolId: SCHOOL_ID, role: "student" } as unknown as AccessTokenPayload;
}

/** Э12.4: нормализованный actor для `join`/`leave`/чата/руки — как его строит `requireLessonAccess`. */
function staffActor(over: Partial<Extract<LessonActor, { kind: "staff" }>> = {}): LessonActor {
  return {
    kind: "staff",
    participantId: TEACHER_ID,
    schoolId: SCHOOL_ID,
    role: "teacher",
    lessonId: LESSON_ID,
    displayName: "Учитель",
    ...over,
  };
}
function guestActor(participantId = STUDENT_ID, lessonId = LESSON_ID): LessonActor {
  return {
    kind: "guest",
    participantId,
    schoolId: SCHOOL_ID,
    role: null,
    lessonId,
    displayName: "Ученик",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  journal.length = 0;
  presence.__clear();
  lessonsServiceMock.ensureLivekitRoom.mockResolvedValue(`lesson-${LESSON_ID}`);
});

afterEach(() => {
  roomsService.stopPresenceSweep();
});

describe("join: контроль доступа", () => {
  it("Э12.4: гость входит в свой урок (личность = введённое имя + guestId)", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());

    const result = await roomsService.join(guestActor(), LESSON_ID);
    expect(result.self.userId).toBe(STUDENT_ID);
    expect(result.self.kind).toBe("guest");
    expect(result.self.fullName).toBe("Ученик");
  });

  it("Э12.4: гостевая сессия другого урока получает 403", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());

    await expect(
      roomsService.join(guestActor(OTHER_STUDENT_ID, SECOND_LESSON_ID), LESSON_ID),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("учитель, не ведущий этот урок, получает 403", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson({ teacherIds: ["77777777-7777-7777-7777-777777777777"] }));

    await expect(roomsService.join(staffActor(), LESSON_ID)).rejects.toMatchObject({
      statusCode: 403,
    });
  });

  it("методист не допускается к участию в уроке", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());

    await expect(
      roomsService.join(staffActor({ role: "methodist", participantId: STUDENT_ID }), LESSON_ID),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("Э12: урок постоянный — войти можно всегда, статуса урока больше нет", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());

    const result = await roomsService.join(guestActor(), LESSON_ID);

    expect(result).toMatchObject({ participants: expect.any(Array) });
    expect(result).not.toHaveProperty("lessonStatus");
  });
});

describe("защита от утёкшей ссылки: лимит, закрытый вход, удаление", () => {
  beforeEach(() => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());
  });

  it("закрытый вход не пускает нового ученика, но пускает бывшего на уроке", async () => {
    await roomsService.join(staffActor(), LESSON_ID);
    await roomsService.setEntryLocked(SCHOOL_ID, LESSON_ID, teacherToken(), true);

    await expect(roomsService.join(guestActor("guest-new"), LESSON_ID)).rejects.toMatchObject({
      statusCode: 403,
      code: "lesson_entry_locked",
    });

    repoMock.findCanonicalParticipant.mockResolvedValueOnce({ id: "row", kind: "guest", displayName: "Ученик" });
    const result = await roomsService.join(guestActor("guest-returning"), LESSON_ID);
    expect(result.entryLocked).toBe(true);
  });

  it("закрытый вход: впущенный из комнаты ожидания проходит (2026-10-17)", async () => {
    await roomsService.join(staffActor(), LESSON_ID);
    await roomsService.setEntryLocked(SCHOOL_ID, LESSON_ID, teacherToken(), true);
    const presence = await import("./presence.js");
    vi.mocked(presence.isAdmitted).mockResolvedValueOnce(true);
    const result = await roomsService.join(guestActor("guest-admitted"), LESSON_ID);
    expect(result.entryLocked).toBe(true);
  });

  it("ученик не может закрыть вход", async () => {
    await expect(
      roomsService.setEntryLocked(SCHOOL_ID, LESSON_ID, studentToken(), true),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("одновременные входы сверх LESSON_MAX_GUESTS: пускаем ровно до потолка (G-03)", async () => {
    const { env } = await import("../../plugins/env.js");
    for (let i = 0; i < env.LESSON_MAX_GUESTS - 1; i++) {
      await roomsService.join(guestActor(`seat-${i}`), LESSON_ID);
    }
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, (_, i) => roomsService.join(guestActor(`rush-${i}`), LESSON_ID)),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(rejected).toHaveLength(9);
    for (const r of rejected) expect(r.reason).toMatchObject({ statusCode: 403, code: "lesson_full" });
  });

  it("комната LiveKit создаётся с пределом: ученики + места персонала (G-01)", async () => {
    const { env } = await import("../../plugins/env.js");
    mediaServiceMock.ensureRoom.mockClear();
    await roomsService.join(guestActor("limit-check"), LESSON_ID);
    expect(mediaServiceMock.ensureRoom).toHaveBeenCalledWith(
      expect.any(String),
      env.LESSON_MAX_GUESTS + env.LIVEKIT_ROOM_EXTRA_SLOTS,
    );
  });

  it("сбой создания комнаты LiveKit не блокирует вход", async () => {
    mediaServiceMock.ensureRoom.mockRejectedValueOnce(new Error("livekit down"));
    await expect(roomsService.join(guestActor("lk-down"), LESSON_ID)).resolves.toBeTruthy();
  });

  it("выход убирает из LiveKit; старый токен после выхода выкидывается вебхуком, после /join — нет (G-01)", async () => {
    lessonsServiceMock.findLivekitRoom.mockResolvedValue("lesson-room");
    lessonsServiceMock.getLessonByLivekitRoom.mockResolvedValue({ id: LESSON_ID, schoolId: SCHOOL_ID, settings: {} });
    repoMock.findCanonicalParticipant.mockResolvedValue({ id: "row", displayName: "Аня" });
    const guest = guestActor("leaver");
    await roomsService.join(guest, LESSON_ID);

    mediaServiceMock.removeParticipant.mockClear();
    await roomsService.leave(guest, LESSON_ID);
    expect(mediaServiceMock.removeParticipant).toHaveBeenCalledWith("lesson-room", "leaver");

    // Подключился к медиа снова старым токеном, минуя /join, — выкинут.
    mediaServiceMock.removeParticipant.mockClear();
    mediaServiceMock.updateLivePermissions.mockClear();
    await roomsService.handleParticipantJoinedWebhook("lesson-room", "leaver");
    expect(mediaServiceMock.removeParticipant).toHaveBeenCalledWith("lesson-room", "leaver");
    expect(mediaServiceMock.updateLivePermissions).not.toHaveBeenCalled();

    // Вернулся по-честному через /join — медиа не трогаем.
    await roomsService.join(guest, LESSON_ID);
    mediaServiceMock.removeParticipant.mockClear();
    await roomsService.handleParticipantJoinedWebhook("lesson-room", "leaver");
    expect(mediaServiceMock.removeParticipant).not.toHaveBeenCalled();

    lessonsServiceMock.findLivekitRoom.mockResolvedValue(null);
    repoMock.findCanonicalParticipant.mockResolvedValue(null);
  });

  it("гость, снятый зачисткой (не выход), при возврате в медиа не выкидывается", async () => {
    lessonsServiceMock.getLessonByLivekitRoom.mockResolvedValue({ id: LESSON_ID, schoolId: SCHOOL_ID, settings: {} });
    repoMock.findCanonicalParticipant.mockResolvedValue({ id: "row", displayName: "Боря" });
    mediaServiceMock.removeParticipant.mockClear();
    mediaServiceMock.updateLivePermissions.mockClear();
    await roomsService.handleParticipantJoinedWebhook("lesson-room", "swept-guest");
    expect(mediaServiceMock.removeParticipant).not.toHaveBeenCalled();
    expect(mediaServiceMock.updateLivePermissions).toHaveBeenCalled();
    repoMock.findCanonicalParticipant.mockResolvedValue(null);
  });

  it("новый гость сверх LESSON_MAX_GUESTS получает 403, персонал входит", async () => {
    const { env } = await import("../../plugins/env.js");
    for (let i = 0; i < env.LESSON_MAX_GUESTS; i++) {
      await roomsService.join(guestActor(`guest-${i}`), LESSON_ID);
    }
    await expect(roomsService.join(guestActor("guest-extra"), LESSON_ID)).rejects.toMatchObject({
      statusCode: 403,
      code: "lesson_full",
    });
    // Уже вошедший — переподключается без проверки лимита.
    await expect(roomsService.join(guestActor("guest-0"), LESSON_ID)).resolves.toBeTruthy();
    await expect(roomsService.join(staffActor(), LESSON_ID)).resolves.toBeTruthy();
  });

  it("удаление: сессия отозвана, presence/доска/LiveKit очищены, WS получает participant_removed", async () => {
    await roomsService.join(guestActor("guest-1"), LESSON_ID);
    const events: unknown[] = [];
    const listener = (m: unknown) => events.push(m);
    roomEvents.on(LESSON_ID, listener);

    await roomsService.removeParticipant(SCHOOL_ID, LESSON_ID, teacherToken(), "guest-1");
    roomEvents.off(LESSON_ID, listener);

    expect(guestsServiceMock.revokeGuestSession).toHaveBeenCalledWith("guest-1");
    expect(await presenceModule.getParticipant(LESSON_ID, "guest-1")).toBeNull();
    expect(repoMock.closeOpenSession).toHaveBeenCalledWith(LESSON_ID, "guest-1");
    expect(canvasServiceMock.disconnectCanvasParticipant).toHaveBeenCalledWith(LESSON_ID, "guest-1");
    expect(mediaServiceMock.removeParticipant).toHaveBeenCalledWith(`lesson-${LESSON_ID}`, "guest-1");
    expect(events).toContainEqual({ type: "participant_removed", userId: "guest-1", reason: "removed" });
  });

  it("перевыпуск ссылки: все гости выведены из presence/WS/доски/LiveKit, персонал остаётся", async () => {
    await roomsService.join(staffActor(), LESSON_ID);
    await roomsService.join(guestActor("guest-1"), LESSON_ID);
    await roomsService.join(guestActor("guest-2"), LESSON_ID);
    lessonsServiceMock.getLessonForGuestSession.mockResolvedValue({ id: LESSON_ID, schoolId: SCHOOL_ID });
    const events: unknown[] = [];
    const listener = (m: unknown) => events.push(m);
    roomEvents.on(LESSON_ID, listener);

    await onJoinLinkRotatedListener(LESSON_ID);
    roomEvents.off(LESSON_ID, listener);

    expect(await presenceModule.getParticipant(LESSON_ID, "guest-1")).toBeNull();
    expect(await presenceModule.getParticipant(LESSON_ID, "guest-2")).toBeNull();
    expect(await presenceModule.getParticipant(LESSON_ID, TEACHER_ID)).not.toBeNull();
    expect(events).toContainEqual({ type: "participant_removed", userId: "guest-2", reason: "link_rotated" });
    expect(mediaServiceMock.removeParticipant).toHaveBeenCalledWith(`lesson-${LESSON_ID}`, "guest-1");
    expect(canvasServiceMock.disconnectCanvasParticipant).toHaveBeenCalledWith(LESSON_ID, "guest-2");
    // Отзыв — чтобы старый LiveKit-токен не пустил обратно в медиа (вебхук participant_joined).
    expect(guestsServiceMock.revokeGuestSession).toHaveBeenCalledWith("guest-1");
    expect(guestsServiceMock.revokeGuestSession).not.toHaveBeenCalledWith(TEACHER_ID);
  });

  it("учителя убрали из аудитории: WS, доска и медиа закрыты; админ и остальные остаются", async () => {
    await roomsService.join(staffActor(), LESSON_ID);
    await roomsService.join(guestActor("guest-1"), LESSON_ID);
    lessonsServiceMock.findLivekitRoom.mockResolvedValue(`lesson-${LESSON_ID}`);
    const events: unknown[] = [];
    const listener = (m: unknown) => events.push(m);
    roomEvents.on(LESSON_ID, listener);

    usersServiceMock.getUserForAuth.mockResolvedValue({ role: "admin" });
    await onTeachersUnassignedListener(SCHOOL_ID, LESSON_ID, [TEACHER_ID]);
    expect(await presenceModule.getParticipant(LESSON_ID, TEACHER_ID)).not.toBeNull();

    usersServiceMock.getUserForAuth.mockResolvedValue({ role: "teacher" });
    await onTeachersUnassignedListener(SCHOOL_ID, LESSON_ID, [TEACHER_ID]);
    roomEvents.off(LESSON_ID, listener);

    expect(await presenceModule.getParticipant(LESSON_ID, TEACHER_ID)).toBeNull();
    expect(await presenceModule.getParticipant(LESSON_ID, "guest-1")).not.toBeNull();
    expect(events).toContainEqual({ type: "participant_removed", userId: TEACHER_ID, reason: "unassigned" });
    expect(canvasServiceMock.disconnectCanvasParticipant).toHaveBeenCalledWith(LESSON_ID, TEACHER_ID);
    expect(mediaServiceMock.removeParticipant).toHaveBeenCalled();
    // Старым медиа-токеном обратно не войти (вебхук participant_joined).
    expect(await presenceModule.hasLeft(LESSON_ID, TEACHER_ID)).toBe(true);
    lessonsServiceMock.findLivekitRoom.mockResolvedValue(null);
  });

  it("удалить можно только ученика и только учителю урока", async () => {
    await roomsService.join(staffActor(), LESSON_ID);
    await roomsService.join(guestActor("guest-1"), LESSON_ID);

    await expect(
      roomsService.removeParticipant(SCHOOL_ID, LESSON_ID, teacherToken(), TEACHER_ID),
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      roomsService.removeParticipant(SCHOOL_ID, LESSON_ID, studentToken(), "guest-1"),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(guestsServiceMock.revokeGuestSession).not.toHaveBeenCalled();
  });

  it("вебхук LiveKit выкидывает удалённого, подключившегося старым медиа-токеном", async () => {
    guestsServiceMock.isGuestSessionRevoked.mockResolvedValueOnce(true);
    await roomsService.handleParticipantJoinedWebhook("room-1", "guest-1");
    expect(mediaServiceMock.removeParticipant).toHaveBeenCalledWith("room-1", "guest-1");

    await roomsService.handleParticipantJoinedWebhook("room-1", "guest-2");
    expect(mediaServiceMock.removeParticipant).toHaveBeenCalledTimes(1);
  });

  it("вебхук LiveKit приводит грант переподключившегося гостя к текущим правам", async () => {
    lessonsServiceMock.getLessonByLivekitRoom.mockResolvedValue(baseLesson({ livekitRoom: "room-1" }));
    await roomsService.join(guestActor("guest-1"), LESSON_ID);
    const current = (await presenceModule.getParticipant(LESSON_ID, "guest-1"))!.permissions;
    mediaServiceMock.updateLivePermissions.mockClear();

    await roomsService.handleParticipantJoinedWebhook("room-1", "guest-1");
    expect(mediaServiceMock.updateLivePermissions).toHaveBeenCalledWith("room-1", "guest-1", current, "guest");
  });

  it("закрытый вход: гость, не бывший на уроке, получает отказ и на доске/чате", async () => {
    await roomsService.join(staffActor(), LESSON_ID);
    await roomsService.setEntryLocked(SCHOOL_ID, LESSON_ID, teacherToken(), true);
    await expect(roomsService.assertGuestNotLockedOut(LESSON_ID, "guest-spare")).rejects.toMatchObject({
      statusCode: 403,
      code: "lesson_entry_locked",
    });
    repoMock.findCanonicalParticipant.mockResolvedValueOnce({ id: "row", kind: "guest", displayName: "Ученик" });
    await expect(roomsService.assertGuestNotLockedOut(LESSON_ID, "guest-returning")).resolves.toBeUndefined();
  });
});

describe("Э12.4: гость на уроке — журнал, presence, чат, рука", () => {
  beforeEach(() => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());
  });

  it("вход гостя пишет строку журнала с guestId и введённым именем, без userId", async () => {
    await roomsService.join(guestActor("guest-1"), LESSON_ID);

    expect(repoMock.insertJoin).toHaveBeenCalledWith({
      lessonId: LESSON_ID,
      kind: "guest",
      userId: null,
      guestId: "guest-1",
      displayName: "Ученик",
    });
  });

  it("кто уже на уроке: чужой гость и методист не увидят, невидимки в числе нет", async () => {
    await roomsService.join(guestActor("guest-1"), LESSON_ID);
    expect((await roomsService.lessonPeopleFor(guestActor("guest-1"), LESSON_ID)).n).toBe(1);

    await expect(roomsService.lessonPeopleFor({ ...guestActor("guest-2"), lessonId: "другой-урок" }, LESSON_ID)).rejects.toMatchObject({ statusCode: 403 });
    const methodist = { kind: "staff", participantId: "m1", schoolId: "s1", role: "methodist", lessonId: LESSON_ID, displayName: "М" } as LessonActor;
    await expect(roomsService.lessonPeopleFor(methodist, LESSON_ID)).rejects.toMatchObject({ statusCode: 403 });
  });

  it("гость поднимает руку — presence обновляется по его guestId", async () => {
    await roomsService.join(guestActor("guest-1"), LESSON_ID);

    await roomsService.setHandRaised(guestActor("guest-1"), LESSON_ID, true);

    const snapshot = await roomsService.listParticipantsSnapshot(LESSON_ID);
    expect(snapshot.find((p) => p.userId === "guest-1")?.handRaised).toBe(true);
  });

  it("сообщение чата от гостя пишется с guestId и authorName, без userId", async () => {
    repoMock.insertChatMessage.mockResolvedValue({
      id: "m1",
      lessonId: LESSON_ID,
      userId: null,
      body: "привет",
      createdAt: new Date(),
    });
    await roomsService.join(guestActor("guest-1"), LESSON_ID);

    const message = await roomsService.sendChatMessage(guestActor("guest-1"), LESSON_ID, "привет");

    expect(repoMock.insertChatMessage).toHaveBeenCalledWith({
      lessonId: LESSON_ID,
      userId: null,
      guestId: "guest-1",
      authorName: "Ученик",
      body: "привет",
      fileId: null,
    });
    expect(message.userId).toBeNull();
    expect(message.authorName).toBe("Ученик");
  });

  it("повтор сообщения с тем же clientMessageId не создаёт второе (переотправка POST браузером)", async () => {
    repoMock.insertChatMessage.mockClear();
    repoMock.insertChatMessage.mockResolvedValue({
      id: "m-idem",
      lessonId: LESSON_ID,
      userId: null,
      body: "один раз",
      createdAt: new Date(),
    });
    await roomsService.join(guestActor("guest-1"), LESSON_ID);
    const key = "7f0c3c5e-2c1a-4f53-9d0e-5b8c1f2a6d11";

    const first = await roomsService.sendChatMessage(guestActor("guest-1"), LESSON_ID, "один раз", key);
    const second = await roomsService.sendChatMessage(guestActor("guest-1"), LESSON_ID, "один раз", key);

    expect(repoMock.insertChatMessage).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
  });

  it("если запись первого запроса упала, повтор с тем же ключом пишет сообщение", async () => {
    repoMock.insertChatMessage.mockClear();
    repoMock.insertChatMessage.mockRejectedValueOnce(new Error("db down")).mockResolvedValueOnce({
      id: "m-retry",
      lessonId: LESSON_ID,
      userId: null,
      body: "повтор",
      createdAt: new Date(),
    });
    await roomsService.join(guestActor("guest-1"), LESSON_ID);
    const key = "0b9d2f4e-8a7c-4e61-b3d5-2c9e7a1f4b20";

    await expect(roomsService.sendChatMessage(guestActor("guest-1"), LESSON_ID, "повтор", key)).rejects.toThrow("db down");
    const message = await roomsService.sendChatMessage(guestActor("guest-1"), LESSON_ID, "повтор", key);

    expect(message.id).toBe("m-retry");
    expect(repoMock.insertChatMessage).toHaveBeenCalledTimes(2);
  });

  describe("G-05: частота чата", () => {
    let clock = Date.UTC(2030, 0, 1);
    beforeEach(() => {
      // Каждый тест — в своём окне, счётчики прошлых не мешают.
      clock += 3_600_000;
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(clock);
      repoMock.insertChatMessage.mockClear();
      repoMock.insertChatMessage.mockImplementation(async (input: { body: string }) => ({
        id: `m-${Math.random()}`,
        lessonId: LESSON_ID,
        userId: null,
        body: input.body,
        createdAt: new Date(),
      }));
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("спам одного гостя: сотня сообщений подряд — в БД попадают первые 8, остальным 429", async () => {
      await roomsService.join(guestActor("spammer"), LESSON_ID);
      const results = await Promise.allSettled(
        Array.from({ length: 100 }, (_, i) => roomsService.sendChatMessage(guestActor("spammer"), LESSON_ID, `спам ${i}`)),
      );
      const rejected = results.filter((r) => r.status === "rejected");
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(roomsService.CHAT_MESSAGES_PER_PARTICIPANT_WINDOW);
      expect(repoMock.insertChatMessage).toHaveBeenCalledTimes(roomsService.CHAT_MESSAGES_PER_PARTICIPANT_WINDOW);
      expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({ statusCode: 429, code: "chat_rate_limited" });

      // Через окно гость снова пишет.
      vi.setSystemTime(Date.now() + roomsService.CHAT_RATE_WINDOW_MS);
      await expect(roomsService.sendChatMessage(guestActor("spammer"), LESSON_ID, "снова можно")).resolves.toMatchObject({
        body: "снова можно",
      });
    });

    it("активный класс на 30 человек: каждый пишет по 3 сообщения за 10 с — отказов нет", async () => {
      const students = Array.from({ length: 30 }, (_, i) => `student-${i}`);
      for (const id of students) await roomsService.join(guestActor(id), LESSON_ID);
      await roomsService.join(staffActor(), LESSON_ID);
      const sends = [];
      for (let round = 0; round < 3; round += 1) {
        for (const id of students) sends.push(roomsService.sendChatMessage(guestActor(id), LESSON_ID, `ответ ${round}`));
      }
      // Учитель в тот же момент вставляет 10 строк подряд.
      for (let i = 0; i < 10; i += 1) sends.push(roomsService.sendChatMessage(staffActor(), LESSON_ID, `строка ${i}`));
      const results = await Promise.allSettled(sends);
      expect(results.filter((r) => r.status === "rejected")).toHaveLength(0);
      expect(repoMock.insertChatMessage).toHaveBeenCalledTimes(100);
    });

    it("потолок урока: много личностей разом не пробивают его", async () => {
      const students = Array.from({ length: 50 }, (_, i) => `flood-${i}`);
      for (const id of students) await roomsService.join(guestActor(id), LESSON_ID);
      const sends = [];
      for (let round = 0; round < 8; round += 1) {
        for (const id of students) sends.push(roomsService.sendChatMessage(guestActor(id), LESSON_ID, `флуд ${round}`));
      }
      await Promise.allSettled(sends);
      expect(repoMock.insertChatMessage).toHaveBeenCalledTimes(roomsService.CHAT_MESSAGES_PER_LESSON_WINDOW);
    });

    it("переотправка уже записанного сообщения (тот же ключ) лимит не тратит", async () => {
      await roomsService.join(guestActor("retry-guest"), LESSON_ID);
      const key = "4a1b8c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d";
      const first = await roomsService.sendChatMessage(guestActor("retry-guest"), LESSON_ID, "дошло?", key);
      for (let i = 0; i < 20; i += 1) {
        await expect(roomsService.sendChatMessage(guestActor("retry-guest"), LESSON_ID, "дошло?", key)).resolves.toEqual(first);
      }
      await expect(roomsService.sendChatMessage(guestActor("retry-guest"), LESSON_ID, "новое")).resolves.toBeDefined();
    });
  });

  it("явный выход гостя закрывает сессию журнала по participantId", async () => {
    await roomsService.join(guestActor("guest-1"), LESSON_ID);

    await roomsService.leave(guestActor("guest-1"), LESSON_ID);

    expect(repoMock.closeOpenSession).toHaveBeenCalledWith(LESSON_ID, "guest-1");
  });
});

describe("G-06: журнал посещений не растёт от повторных входов", () => {
  const rowsOf = (id: string) => journal.filter((r) => r.guestId === id || r.userId === id);

  it("20 и 100 переподключений (F5, обрыв, MediaRecovery) — одна строка, открыта", async () => {
    for (const n of [20, 100]) {
      const id = `reconnect-${n}`;
      for (let i = 0; i < n; i++) await roomsService.join(guestActor(id), LESSON_ID);
      expect(rowsOf(id)).toHaveLength(1);
      expect(rowsOf(id)[0]!.leftAt).toBeNull();
    }
  });

  it("выйти → войти: первые сессии пишутся, дальше продолжается последняя; ответы остаются на первой строке", async () => {
    const id = "cycler";
    await roomsService.join(guestActor(id), LESSON_ID);
    const canonical = rowsOf(id)[0]!.id;
    for (let i = 0; i < 100; i++) {
      await roomsService.leave(guestActor(id), LESSON_ID);
      await roomsService.join(guestActor(id), LESSON_ID);
    }
    // 5 сессий за окно, больше строк нет — сколько бы циклов ни было.
    expect(rowsOf(id)).toHaveLength(5);
    // В уроке — значит в журнале открытая сессия (посещаемость не потеряна).
    expect(rowsOf(id).filter((r) => r.leftAt === null)).toHaveLength(1);
    // Самая ранняя строка (к ней привязаны ответы) не менялась.
    expect([...journal].sort((a, b) => a.joinedAt - b.joinedAt).find((r) => r.guestId === id)!.id).toBe(canonical);
    // Выход по-прежнему закрывает сессию.
    await roomsService.leave(guestActor(id), LESSON_ID);
    expect(rowsOf(id).filter((r) => r.leftAt === null)).toHaveLength(0);
  });

  it("вебхук закрыл строку прошлого подключения, а человек перезашёл без выхода — строка снова открыта", async () => {
    for (const actor of [guestActor("hop-guest"), staffActor()]) {
      const id = actor.participantId;
      await roomsService.join(actor, LESSON_ID);
      // То, что делает `handleParticipantLeftWebhook` по старому подключению.
      await repoMock.closeOpenSession(LESSON_ID, id);
      expect(rowsOf(id).filter((r) => r.leftAt === null)).toHaveLength(0);
      await roomsService.join(actor, LESSON_ID);
      expect(rowsOf(id)).toHaveLength(1);
      expect(rowsOf(id)[0]!.leftAt).toBeNull();
    }
  });

  it("обычный ученик: вышел и вернулся пару раз — каждая сессия в журнале, как раньше", async () => {
    const id = "regular";
    for (let i = 0; i < 3; i++) {
      await roomsService.join(guestActor(id), LESSON_ID);
      await roomsService.leave(guestActor(id), LESSON_ID);
    }
    expect(rowsOf(id)).toHaveLength(3);
  });

  it("поток новых гостевых личностей: сверх потолка за окно — 429, строк не прибавляется", async () => {
    const limit = 2 * 50; // LESSON_MAX_GUESTS по умолчанию — 50
    const statuses: (number | "ok")[] = [];
    for (let i = 0; i < limit + 20; i++) {
      const id = `fresh-${i}`;
      try {
        await roomsService.join(guestActor(id), LESSON_ID);
        await roomsService.leave(guestActor(id), LESSON_ID);
        statuses.push("ok");
      } catch (err) {
        statuses.push((err as { statusCode: number }).statusCode);
      }
    }
    expect(statuses.filter((x) => x === "ok")).toHaveLength(limit);
    expect(statuses.filter((x) => x === 429)).toHaveLength(20);
    expect(journal.filter((r) => r.guestId?.startsWith("fresh-"))).toHaveLength(limit);
  });

  it("вернувшийся ученик в потолок новых не считается и входит, даже когда потолок исчерпан", async () => {
    await roomsService.join(guestActor("old-student"), LESSON_ID);
    await roomsService.leave(guestActor("old-student"), LESSON_ID);
    // Вместе со «старым» учеником — ровно 100 новых личностей: потолок исчерпан.
    for (let i = 0; i < 99; i++) {
      await roomsService.join(guestActor(`burst-${i}`), LESSON_ID);
      await roomsService.leave(guestActor(`burst-${i}`), LESSON_ID);
    }
    await expect(roomsService.join(guestActor("brand-new"), LESSON_ID)).rejects.toMatchObject({ statusCode: 429 });
    await expect(roomsService.join(guestActor("old-student"), LESSON_ID)).resolves.toBeDefined();
  });

  it("класс 30 + одновременный шторм входов: у каждого одна строка", async () => {
    const ids = Array.from({ length: 30 }, (_, i) => `class-${i}`);
    await Promise.all(ids.map((id) => roomsService.join(guestActor(id), LESSON_ID)));
    await Promise.all(ids.map((id) => roomsService.join(guestActor(id), LESSON_ID)));
    for (const id of ids) expect(rowsOf(id)).toHaveLength(1);
  });

  it("ensureParticipant (ответы) после 20 переподключений и циклов выхода — та же каноническая строка", async () => {
    const id = "answerer";
    await roomsService.join(guestActor(id), LESSON_ID);
    repoMock.findCanonicalParticipant.mockImplementation(async (_l: string, ident: { guestId: string | null }) => {
      const first = [...journal].sort((a, b) => a.joinedAt - b.joinedAt).find((r) => r.guestId === ident.guestId);
      return first ? { id: first.id, kind: "guest", displayName: "Ученик" } : null;
    });
    const before = await roomsService.ensureParticipant(guestActor(id), LESSON_ID);
    for (let i = 0; i < 20; i++) await roomsService.join(guestActor(id), LESSON_ID);
    for (let i = 0; i < 10; i++) {
      await roomsService.leave(guestActor(id), LESSON_ID);
      await roomsService.join(guestActor(id), LESSON_ID);
    }
    const after = await roomsService.ensureParticipant(guestActor(id), LESSON_ID);
    expect(after.id).toBe(before.id);
    repoMock.findCanonicalParticipant.mockResolvedValue(null);
  });
});

describe("права участников", () => {
  it("только учитель этого урока (или админ) может менять права", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());
    await roomsService.join(guestActor(), LESSON_ID);

    await expect(
      roomsService.updatePermissions(SCHOOL_ID, LESSON_ID, studentToken(OTHER_STUDENT_ID), STUDENT_ID, {
        canSpeak: true,
      }),
    ).rejects.toMatchObject({ statusCode: 403 });

    await roomsService.updatePermissions(SCHOOL_ID, LESSON_ID, teacherToken(), STUDENT_ID, { canSpeak: true });
    const snapshot = await roomsService.listParticipantsSnapshot(LESSON_ID);
    expect(snapshot.find((p) => p.userId === STUDENT_ID)?.permissions.canSpeak).toBe(true);
  });

  it("выдача canSpeak синхронизирует уже выданный LiveKit-грант вживую (Э2.5)", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());
    await roomsService.join(guestActor(), LESSON_ID);

    await roomsService.updatePermissions(SCHOOL_ID, LESSON_ID, teacherToken(), STUDENT_ID, { canSpeak: true });

    expect(mediaServiceMock.updateLivePermissions).toHaveBeenCalledWith(
      `lesson-${LESSON_ID}`,
      STUDENT_ID,
      expect.objectContaining({ canSpeak: true }),
      "guest",
    );
  });

  it("если синхронизация с LiveKit падает, presence не меняется и ученику не начинает казаться замьюченным зря", async () => {
    // Урок, где ученикам слово не дано по умолчанию: проверяем сорванную выдачу.
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson({ settings: { studentsCanSpeak: false } }));
    await roomsService.join(guestActor(), LESSON_ID);
    mediaServiceMock.updateLivePermissions.mockRejectedValueOnce(new Error("livekit unreachable"));

    await expect(
      roomsService.updatePermissions(SCHOOL_ID, LESSON_ID, teacherToken(), STUDENT_ID, { canSpeak: true }),
    ).rejects.toThrow("livekit unreachable");

    const snapshot = await roomsService.listParticipantsSnapshot(LESSON_ID);
    expect(snapshot.find((p) => p.userId === STUDENT_ID)?.permissions.canSpeak).toBe(false);
  });

  it("ученик по умолчанию входит с правом говорить (studentsCanSpeak по умолчанию, 2026-10-11)", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());
    await roomsService.join(guestActor(), LESSON_ID);

    const snapshot = await roomsService.listParticipantsSnapshot(LESSON_ID);
    expect(snapshot.find((p) => p.userId === STUDENT_ID)?.permissions.canSpeak).toBe(true);
  });

  it("лимита говорящих учеников нет: пятый тоже получает слово (снят 2026-10-11)", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson({ settings: { studentsCanSpeak: false } }));

    const studentIds = [
      STUDENT_ID,
      OTHER_STUDENT_ID,
      "88888888-8888-8888-8888-888888888888",
      "99999999-9999-9999-9999-999999999999",
      "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    ];
    for (const id of studentIds) {
      await roomsService.join(guestActor(id), LESSON_ID);
      await roomsService.updatePermissions(SCHOOL_ID, LESSON_ID, teacherToken(), id, { canSpeak: true });
    }

    const snapshot = await roomsService.listParticipantsSnapshot(LESSON_ID);
    for (const id of studentIds) {
      expect(snapshot.find((p) => p.userId === id)?.permissions.canSpeak, id).toBe(true);
    }
  });

  it("лимит не мешает переключить уже говорящего ученика (canSpeak не меняется на true впервые)", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());

    const studentIds = [
      STUDENT_ID,
      OTHER_STUDENT_ID,
      "88888888-8888-8888-8888-888888888888",
      "99999999-9999-9999-9999-999999999999",
    ];
    for (const id of studentIds) {
      await roomsService.join(guestActor(id), LESSON_ID);
      await roomsService.updatePermissions(SCHOOL_ID, LESSON_ID, teacherToken(), id, { canSpeak: true });
    }

    await expect(
      roomsService.updatePermissions(SCHOOL_ID, LESSON_ID, teacherToken(), STUDENT_ID, { canDraw: true }),
    ).resolves.toBeUndefined();
  });

  it("изменение canDraw пушится в canvas живым обновлением (Э3.8)", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());
    await roomsService.join(guestActor(), LESSON_ID);

    await roomsService.updatePermissions(SCHOOL_ID, LESSON_ID, teacherToken(), STUDENT_ID, { canDraw: true });

    expect(canvasServiceMock.setDrawPermission).toHaveBeenCalledWith(LESSON_ID, STUDENT_ID, true);
  });

  it("изменение canSpeak НЕ трогает canvas — canDraw не менялся", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());
    await roomsService.join(guestActor(), LESSON_ID);
    canvasServiceMock.setDrawPermission.mockClear();

    await roomsService.updatePermissions(SCHOOL_ID, LESSON_ID, teacherToken(), STUDENT_ID, { canSpeak: true });

    expect(canvasServiceMock.setDrawPermission).not.toHaveBeenCalled();
  });
});

describe("глобальный тумблер рисования (Э3.8)", () => {
  it("только учитель этого урока (или админ) может переключить право рисования всем разом", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());

    await expect(
      roomsService.setDrawForAllStudents(SCHOOL_ID, LESSON_ID, studentToken(), true),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("выдаёт canDraw всем подключённым ученикам, учителя не трогает", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());
    await roomsService.join(guestActor(), LESSON_ID);
    await roomsService.join(guestActor(OTHER_STUDENT_ID), LESSON_ID);
    await roomsService.join(staffActor(), LESSON_ID);
    canvasServiceMock.setDrawPermission.mockClear();

    await roomsService.setDrawForAllStudents(SCHOOL_ID, LESSON_ID, teacherToken(), true);

    const snapshot = await roomsService.listParticipantsSnapshot(LESSON_ID);
    expect(snapshot.find((p) => p.userId === STUDENT_ID)?.permissions.canDraw).toBe(true);
    expect(snapshot.find((p) => p.userId === OTHER_STUDENT_ID)?.permissions.canDraw).toBe(true);
    expect(snapshot.find((p) => p.userId === TEACHER_ID)?.permissions.canDraw).toBe(true); // уже было true по дефолту, не менялось
    expect(canvasServiceMock.setDrawPermission).toHaveBeenCalledWith(LESSON_ID, STUDENT_ID, true);
    expect(canvasServiceMock.setDrawPermission).toHaveBeenCalledWith(LESSON_ID, OTHER_STUDENT_ID, true);
    expect(canvasServiceMock.setDrawPermission).not.toHaveBeenCalledWith(LESSON_ID, TEACHER_ID, expect.anything());
  });

  it("не синхронизирует LiveKit-грант — canDraw на аудио не влияет", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());
    await roomsService.join(guestActor(), LESSON_ID);

    await roomsService.setDrawForAllStudents(SCHOOL_ID, LESSON_ID, teacherToken(), true);

    expect(mediaServiceMock.updateLivePermissions).not.toHaveBeenCalled();
  });
});

describe("мьют микрофонов учителем (Э2.5)", () => {
  it("только учитель этого урока (или админ) может принудительно заглушить участника", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());

    await expect(
      roomsService.muteParticipantNow(SCHOOL_ID, LESSON_ID, studentToken(), STUDENT_ID),
    ).rejects.toMatchObject({ statusCode: 403 });

    await roomsService.muteParticipantNow(SCHOOL_ID, LESSON_ID, teacherToken(), STUDENT_ID);
    expect(mediaServiceMock.muteParticipant).toHaveBeenCalledWith(`lesson-${LESSON_ID}`, STUDENT_ID);
  });

  it("«мьют всех» глушит только учеников, не трогает учителя", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());
    await roomsService.join(guestActor(), LESSON_ID);
    await roomsService.join(guestActor(OTHER_STUDENT_ID), LESSON_ID);
    await roomsService.join(staffActor(), LESSON_ID);

    await expect(roomsService.muteAllNow(SCHOOL_ID, LESSON_ID, studentToken())).rejects.toMatchObject({
      statusCode: 403,
    });

    await roomsService.muteAllNow(SCHOOL_ID, LESSON_ID, teacherToken());
    expect(mediaServiceMock.muteMicrophones).toHaveBeenCalledTimes(1);
    const [, mutedIds] = mediaServiceMock.muteMicrophones.mock.calls[0] as [string, string[]];
    expect(new Set(mutedIds)).toEqual(new Set([STUDENT_ID, OTHER_STUDENT_ID]));
  });
});

describe("очередь поднятых рук", () => {
  async function events(run: () => Promise<void>): Promise<unknown[]> {
    const got: unknown[] = [];
    const listener = (m: unknown) => got.push(m);
    roomEvents.on(LESSON_ID, listener);
    try {
      await run();
    } finally {
      roomEvents.off(LESSON_ID, listener);
    }
    return got;
  }

  it("время подъёма уходит в снимок и событие; повторный подъём не сдвигает в конец", async () => {
    await roomsService.join(guestActor(STUDENT_ID), LESSON_ID);
    await roomsService.setHandRaised(guestActor(STUDENT_ID), LESSON_ID, true);
    const first = (await roomsService.listParticipantsSnapshot(LESSON_ID)).find((p) => p.userId === STUDENT_ID)!;
    expect(first.handRaisedAt).toEqual(expect.any(String));

    const got = await events(() => roomsService.setHandRaised(guestActor(STUDENT_ID), LESSON_ID, true));
    expect(got).toContainEqual({ type: "hand_raised", userId: STUDENT_ID, raised: true, raisedAt: first.handRaisedAt });

    await roomsService.setHandRaised(guestActor(STUDENT_ID), LESSON_ID, false);
    const lowered = (await roomsService.listParticipantsSnapshot(LESSON_ID)).find((p) => p.userId === STUDENT_ID)!;
    expect(lowered.handRaisedAt).toBeNull();
  });

  it("учитель опускает все руки; ученик так не может", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());
    await roomsService.join(guestActor(STUDENT_ID), LESSON_ID);
    await roomsService.join(guestActor(OTHER_STUDENT_ID), LESSON_ID);
    await roomsService.setHandRaised(guestActor(STUDENT_ID), LESSON_ID, true);
    await roomsService.setHandRaised(guestActor(OTHER_STUDENT_ID), LESSON_ID, true);

    await expect(roomsService.lowerHands(SCHOOL_ID, LESSON_ID, studentToken())).rejects.toMatchObject({ statusCode: 403 });

    const got = await events(() => roomsService.lowerHands(SCHOOL_ID, LESSON_ID, teacherToken()));
    expect(got).toContainEqual({ type: "hand_raised", userId: STUDENT_ID, raised: false, raisedAt: null });
    expect(got).toContainEqual({ type: "hand_raised", userId: OTHER_STUDENT_ID, raised: false, raisedAt: null });
    const snapshot = await roomsService.listParticipantsSnapshot(LESSON_ID);
    expect(snapshot.every((p) => !p.handRaised)).toBe(true);
  });

  it("учитель опускает руку одному ученику — у другого остаётся", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());
    await roomsService.join(guestActor(STUDENT_ID), LESSON_ID);
    await roomsService.join(guestActor(OTHER_STUDENT_ID), LESSON_ID);
    await roomsService.setHandRaised(guestActor(STUDENT_ID), LESSON_ID, true);
    await roomsService.setHandRaised(guestActor(OTHER_STUDENT_ID), LESSON_ID, true);

    await roomsService.lowerHands(SCHOOL_ID, LESSON_ID, teacherToken(), STUDENT_ID);
    const snapshot = await roomsService.listParticipantsSnapshot(LESSON_ID);
    expect(snapshot.find((p) => p.userId === STUDENT_ID)?.handRaised).toBe(false);
    expect(snapshot.find((p) => p.userId === OTHER_STUDENT_ID)?.handRaised).toBe(true);
  });

  it("мьют учителем сообщает заглушённым, что это сделал учитель", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());
    await roomsService.join(guestActor(STUDENT_ID), LESSON_ID);
    await roomsService.join(guestActor(OTHER_STUDENT_ID), LESSON_ID);

    const one = await events(() => roomsService.muteParticipantNow(SCHOOL_ID, LESSON_ID, teacherToken(), STUDENT_ID));
    expect(one).toContainEqual({ type: "microphones_muted", userIds: [STUDENT_ID] });

    const all = await events(() => roomsService.muteAllNow(SCHOOL_ID, LESSON_ID, teacherToken()));
    const msg = all.find((m) => (m as { type: string }).type === "microphones_muted") as { userIds: string[] };
    expect(new Set(msg.userIds)).toEqual(new Set([STUDENT_ID, OTHER_STUDENT_ID]));
  });
});

describe("закрепление в сетке видео (Э6.3)", () => {
  it("только учитель этого урока (или админ) может закреплять участников", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());
    await roomsService.join(guestActor(), LESSON_ID);

    await expect(
      roomsService.setPinned(SCHOOL_ID, LESSON_ID, studentToken(OTHER_STUDENT_ID), STUDENT_ID, true),
    ).rejects.toMatchObject({ statusCode: 403 });

    await roomsService.setPinned(SCHOOL_ID, LESSON_ID, teacherToken(), STUDENT_ID, true);
    const snapshot = await roomsService.listParticipantsSnapshot(LESSON_ID);
    expect(snapshot.find((p) => p.userId === STUDENT_ID)?.pinned).toBe(true);
  });

  it("открепление возвращает pinned в false", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());
    await roomsService.join(guestActor(), LESSON_ID);
    await roomsService.setPinned(SCHOOL_ID, LESSON_ID, teacherToken(), STUDENT_ID, true);

    await roomsService.setPinned(SCHOOL_ID, LESSON_ID, teacherToken(), STUDENT_ID, false);

    const snapshot = await roomsService.listParticipantsSnapshot(LESSON_ID);
    expect(snapshot.find((p) => p.userId === STUDENT_ID)?.pinned).toBe(false);
  });

  it("404, если участника нет в комнате", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());

    await expect(
      roomsService.setPinned(SCHOOL_ID, LESSON_ID, teacherToken(), STUDENT_ID, true),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("режим урока (Э6.4)", () => {
  it("по умолчанию урок в режиме lecture", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());

    const result = await roomsService.join(guestActor(), LESSON_ID);

    expect(result.lessonMode).toBe("lecture");
  });

  it("только учитель этого урока (или админ) может менять режим", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());

    await expect(
      roomsService.setLessonMode(SCHOOL_ID, LESSON_ID, studentToken(), "discussion"),
    ).rejects.toMatchObject({ statusCode: 403 });

    await roomsService.setLessonMode(SCHOOL_ID, LESSON_ID, teacherToken(), "discussion");
    const result = await roomsService.join(guestActor(), LESSON_ID);
    expect(result.lessonMode).toBe("discussion");
  });
});

describe("синхронный стейдж урока (Э12 полировка)", () => {
  it("по умолчанию стейдж — «people» (плитки)", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());

    const result = await roomsService.join(guestActor(), LESSON_ID);

    expect(result.stage).toBe("people");
  });

  it("только учитель этого урока (или админ) может переключать стейдж — гость и чужой персонал получают 403", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());

    await expect(
      roomsService.setLessonStage(SCHOOL_ID, LESSON_ID, studentToken(), "board"),
    ).rejects.toMatchObject({ statusCode: 403 });

    await roomsService.setLessonStage(SCHOOL_ID, LESSON_ID, teacherToken(), "board");
    const result = await roomsService.join(guestActor(), LESSON_ID);
    expect(result.stage).toBe("board");
  });

  it("Э10.6: getCurrentLessonStage отдаёт текущий стейдж (recorder читает его сразу при подключении к WS)", async () => {
    expect(await roomsService.getCurrentLessonStage(LESSON_ID)).toBe("people");
    await roomsService.setLessonStage(SCHOOL_ID, LESSON_ID, teacherToken(), "board");
    expect(await roomsService.getCurrentLessonStage(LESSON_ID)).toBe("board");
  });
});

describe("оценка трафика платформы (Э6.5)", () => {
  it("estimateLessonMbit — коэффициенты §5.2/§5.2.1 ТЗ (класс 30)", () => {
    expect(roomsService.estimateLessonMbit("lecture", 30)).toBeCloseTo(50);
    expect(roomsService.estimateLessonMbit("discussion", 30)).toBeCloseTo(180);
    expect(roomsService.estimateLessonMbit("assignment", 30)).toBe(5);
    expect(roomsService.estimateLessonMbit("assignment", 1)).toBe(5);
  });

  it("estimateTotalTrafficMbit суммирует по всем урокам", () => {
    const total = roomsService.estimateTotalTrafficMbit([
      { mode: "discussion", participantCount: 30 },
      { mode: "lecture", participantCount: 30 },
    ]);
    expect(total).toBeCloseTo(230);
  });

  it("новая комната открывается принудительно в Лекции, если платформа уже перегружена (>600 Мбит/с, §10.8 ТЗ)", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());

    // "Другой" урок — Обсуждение с большим классом, суммарно > 600 Мбит/с (106 × 6 = 636).
    await roomsService.join(staffActor({ lessonId: SECOND_LESSON_ID }), SECOND_LESSON_ID);
    await roomsService.setLessonMode(SCHOOL_ID, SECOND_LESSON_ID, teacherToken(), "discussion");
    // Напрямую в presence: через join столько гостей не пустит LESSON_MAX_GUESTS.
    for (let i = 0; i < 105; i++) {
      await presenceModule.setParticipant(SECOND_LESSON_ID, `traffic-student-${i}`, {
        fullName: "Ученик",
        kind: "guest",
        role: null,
        connected: true,
        handRaised: false,
        pinned: false,
        permissions: presenceModule.defaultPermissions("guest"),
        joinedAt: new Date().toISOString(),
        lastSeenAt: Date.now(),
      });
    }

    // Новая комната LESSON_ID должна открыться в Лекции, даже если её режим
    // был заранее (или по ошибке) выставлен в discussion.
    await roomsService.setLessonMode(SCHOOL_ID, LESSON_ID, teacherToken(), "discussion");
    const result = await roomsService.join(staffActor(), LESSON_ID);

    expect(result.lessonMode).toBe("lecture");
  });

  it("не трогает режим новой комнаты, пока платформа не перегружена", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());

    await roomsService.join(staffActor({ lessonId: SECOND_LESSON_ID }), SECOND_LESSON_ID);
    await roomsService.setLessonMode(SCHOOL_ID, SECOND_LESSON_ID, teacherToken(), "discussion");
    // Всего 5 участников в "другом" уроке — далеко не 600 Мбит/с.
    for (let i = 0; i < 5; i++) {
      await roomsService.join(guestActor(`light-student-${i}`, SECOND_LESSON_ID), SECOND_LESSON_ID);
    }

    await roomsService.setLessonMode(SCHOOL_ID, LESSON_ID, teacherToken(), "discussion");
    const result = await roomsService.join(staffActor(), LESSON_ID);

    expect(result.lessonMode).toBe("discussion");
  });

  it("getActiveLessonTrafficSnapshot (Э6.6) отдаёт оценку по каждому активному уроку — источник данных для lesson_traffic_mbit", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());

    await roomsService.join(staffActor(), LESSON_ID);
    await roomsService.setLessonMode(SCHOOL_ID, LESSON_ID, teacherToken(), "discussion");
    await roomsService.join(guestActor(), LESSON_ID);

    const snapshot = await roomsService.getActiveLessonTrafficSnapshot();
    const entry = snapshot.find((s) => s.lessonId === LESSON_ID);

    expect(entry).toMatchObject({ mode: "discussion", participantCount: 2 });
    expect(entry?.estimatedMbit).toBeCloseTo(roomsService.estimateLessonMbit("discussion", 2));
  });
});

describe("модерация чата", () => {
  it("только учитель этого урока может удалить сообщение чата", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());
    repoMock.softDeleteChatMessage.mockResolvedValue({ id: "msg-1" });

    await expect(
      roomsService.deleteChatMessage(SCHOOL_ID, LESSON_ID, studentToken(), "msg-1"),
    ).rejects.toMatchObject({ statusCode: 403 });

    await roomsService.deleteChatMessage(SCHOOL_ID, LESSON_ID, teacherToken(), "msg-1");
    expect(repoMock.softDeleteChatMessage).toHaveBeenCalledWith(LESSON_ID, "msg-1", TEACHER_ID);
  });
});

describe("вебхуки LiveKit (Э2.7)", () => {
  const LIVEKIT_ROOM = `lesson-${LESSON_ID}`;

  it("participant_left закрывает открытую сессию посещаемости по имени комнаты", async () => {
    lessonsServiceMock.getLessonByLivekitRoom.mockResolvedValue(baseLesson());

    await roomsService.handleParticipantLeftWebhook(LIVEKIT_ROOM, STUDENT_ID);

    expect(lessonsServiceMock.getLessonByLivekitRoom).toHaveBeenCalledWith(LIVEKIT_ROOM);
    expect(repoMock.closeOpenSession).toHaveBeenCalledWith(LESSON_ID, STUDENT_ID);
  });

  it("participant_left молча ничего не делает, если комната не сопоставлена ни с одним уроком", async () => {
    lessonsServiceMock.getLessonByLivekitRoom.mockResolvedValue(null);

    await roomsService.handleParticipantLeftWebhook("unknown-room", STUDENT_ID);

    expect(repoMock.closeOpenSession).not.toHaveBeenCalled();
  });

  it("room_finished освобождает ресурсы закрывшейся комнаты (Э12.9: урок постоянный, «завершать» нечего)", async () => {
    lessonsServiceMock.getLessonByLivekitRoom.mockResolvedValue(baseLesson());

    await roomsService.handleRoomFinishedWebhook(LIVEKIT_ROOM);

    // Э3.2: финальный снимок доски — closeCanvasDocument закрывает /collab-подключения этого урока.
    expect(canvasServiceMock.closeCanvasDocument).toHaveBeenCalledWith(LESSON_ID);
  });

  it("room_finished молча ничего не делает, если комната не сопоставлена ни с одним уроком", async () => {
    lessonsServiceMock.getLessonByLivekitRoom.mockResolvedValue(null);

    await roomsService.handleRoomFinishedWebhook("unknown-room");

    expect(canvasServiceMock.closeCanvasDocument).not.toHaveBeenCalled();
  });

  describe("демонстрация экрана: track_published/track_unpublished SCREEN_SHARE (Э7.2 + Э7.3)", () => {
    beforeEach(() => {
      lessonsServiceMock.getLessonByLivekitRoom.mockResolvedValue(baseLesson());
      lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());
    });

    it("учитель начинает демонстрацию — переводит урок в lecture, никого не гасит (конфликтов нет)", async () => {
      await roomsService.join(staffActor(), LESSON_ID);
      await roomsService.setLessonMode(SCHOOL_ID, LESSON_ID, teacherToken(), "discussion");

      await roomsService.handleScreenShareStartedWebhook(LIVEKIT_ROOM, TEACHER_ID);

      expect(mediaServiceMock.muteScreenShare).not.toHaveBeenCalled();
      const snapshot = await roomsService.join(staffActor(), LESSON_ID);
      expect(snapshot.lessonMode).toBe("lecture");
    });

    it("учитель начинает демонстрацию, пока ученик уже делится — гасит демонстрацию ученика (приоритет учителю)", async () => {
      await roomsService.join(staffActor(), LESSON_ID);
      mediaServiceMock.findOtherActiveScreenShares.mockResolvedValueOnce([STUDENT_ID]);

      await roomsService.handleScreenShareStartedWebhook(LIVEKIT_ROOM, TEACHER_ID);

      expect(mediaServiceMock.muteScreenShare).toHaveBeenCalledWith(LIVEKIT_ROOM, STUDENT_ID);
    });

    it("ученик пытается начать демонстрацию, пока кто-то уже делится — гасит СВОЮ новую демонстрацию, режим не трогает", async () => {
      await roomsService.join(guestActor(), LESSON_ID);
      await roomsService.setLessonMode(SCHOOL_ID, LESSON_ID, teacherToken(), "discussion");
      mediaServiceMock.findOtherActiveScreenShares.mockResolvedValueOnce([TEACHER_ID]);

      await roomsService.handleScreenShareStartedWebhook(LIVEKIT_ROOM, STUDENT_ID);

      expect(mediaServiceMock.muteScreenShare).toHaveBeenCalledWith(LIVEKIT_ROOM, STUDENT_ID);
      const snapshot = await roomsService.join(guestActor(), LESSON_ID);
      expect(snapshot.lessonMode).toBe("discussion");
    });

    it("демонстрация окончена и других не осталось — возвращает сохранённый режим", async () => {
      await roomsService.join(staffActor(), LESSON_ID);
      await roomsService.setLessonMode(SCHOOL_ID, LESSON_ID, teacherToken(), "discussion");
      await roomsService.handleScreenShareStartedWebhook(LIVEKIT_ROOM, TEACHER_ID);

      await roomsService.handleScreenShareStoppedWebhook(LIVEKIT_ROOM);

      const snapshot = await roomsService.join(staffActor(), LESSON_ID);
      expect(snapshot.lessonMode).toBe("discussion");
    });

    it("демонстрация окончена, но другая ещё идёт — режим пока не возвращает", async () => {
      await roomsService.join(staffActor(), LESSON_ID);
      await roomsService.setLessonMode(SCHOOL_ID, LESSON_ID, teacherToken(), "discussion");
      await roomsService.handleScreenShareStartedWebhook(LIVEKIT_ROOM, TEACHER_ID);
      mediaServiceMock.findOtherActiveScreenShares.mockResolvedValueOnce([STUDENT_ID]);

      await roomsService.handleScreenShareStoppedWebhook(LIVEKIT_ROOM);

      const snapshot = await roomsService.join(staffActor(), LESSON_ID);
      expect(snapshot.lessonMode).toBe("lecture");
    });

    it("режим уже был lecture до демонстрации — после окончания ничего не меняет", async () => {
      await roomsService.join(staffActor(), LESSON_ID);
      await roomsService.handleScreenShareStartedWebhook(LIVEKIT_ROOM, TEACHER_ID);

      await roomsService.handleScreenShareStoppedWebhook(LIVEKIT_ROOM);

      const snapshot = await roomsService.join(staffActor(), LESSON_ID);
      expect(snapshot.lessonMode).toBe("lecture");
    });
  });

  /**
   * Пользовательский баг (2026-09-14): «2 участника почти одновременно жмут
   * демонстрацию → вся сетка ломается». Раньше конфликт разруливался ТОЛЬКО
   * вебхуком `track_published`, УЖЕ ПОСЛЕ публикации обоих треков — окно
   * гонки. `claimScreenShare` — превентивный атомарный лок (`SET NX` в
   * Redis, здесь — in-memory мок с тем же контрактом): клиент публикует
   * трек, только если получил `granted: true`.
   */
  describe("claimScreenShare / releaseScreenShareClaim — превентивный лок демонстрации", () => {
    beforeEach(() => {
      lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());
    });

    it("первый ученик получает лок", async () => {
      const res = await roomsService.claimScreenShare(guestActor(STUDENT_ID), LESSON_ID);
      expect(res).toEqual({ granted: true, holderName: null });
    });

    it("второй ученик — отказ, пока лок держит первый (имя первого — из presence)", async () => {
      await roomsService.join(guestActor(STUDENT_ID), LESSON_ID);
      await roomsService.claimScreenShare(guestActor(STUDENT_ID), LESSON_ID);

      const res = await roomsService.claimScreenShare(guestActor(OTHER_STUDENT_ID), LESSON_ID);

      expect(res.granted).toBe(false);
      expect(res.holderName).toBe("Ученик");
    });

    it("учитель безусловно перехватывает лок у ученика — прежний держатель получает screen_share_preempted", async () => {
      await roomsService.claimScreenShare(guestActor(STUDENT_ID), LESSON_ID);
      const received: unknown[] = [];
      roomEvents.once(LESSON_ID, (msg) => received.push(msg));

      const res = await roomsService.claimScreenShare(staffActor(), LESSON_ID);

      expect(res).toEqual({ granted: true, holderName: null });
      expect(received).toEqual([{ type: "screen_share_preempted", userId: STUDENT_ID }]);
    });

    const ADMIN_ID = "66666666-6666-6666-6666-666666666666";

    it("админ перехватывает лок у учителя — тоже преемпшн (приоритет не завязан на «не-staff»)", async () => {
      await roomsService.claimScreenShare(staffActor(), LESSON_ID); // TEACHER_ID
      const received: unknown[] = [];
      roomEvents.once(LESSON_ID, (msg) => received.push(msg));

      const res = await roomsService.claimScreenShare(
        staffActor({ participantId: ADMIN_ID, role: "admin" }),
        LESSON_ID,
      );

      expect(res).toEqual({ granted: true, holderName: null });
      expect(received).toEqual([{ type: "screen_share_preempted", userId: TEACHER_ID }]);
    });

    it("staff перехватывает свой же лок (повторный клик) — без preempted самому себе", async () => {
      await roomsService.claimScreenShare(staffActor(), LESSON_ID);
      const received: unknown[] = [];
      roomEvents.once(LESSON_ID, (msg) => received.push(msg));

      const res = await roomsService.claimScreenShare(staffActor(), LESSON_ID);

      expect(res.granted).toBe(true);
      expect(received).toEqual([]);
    });

    it("после release лок свободен — следующий claim снова granted:true", async () => {
      await roomsService.claimScreenShare(guestActor(STUDENT_ID), LESSON_ID);

      await roomsService.releaseScreenShareClaim(guestActor(STUDENT_ID), LESSON_ID);
      const res = await roomsService.claimScreenShare(guestActor(OTHER_STUDENT_ID), LESSON_ID);

      expect(res).toEqual({ granted: true, holderName: null });
    });

    it("release чужого лока не освобождает его (compare-and-delete) — держатель не менялся", async () => {
      await roomsService.claimScreenShare(guestActor(STUDENT_ID), LESSON_ID);

      await roomsService.releaseScreenShareClaim(guestActor(OTHER_STUDENT_ID), LESSON_ID);
      const res = await roomsService.claimScreenShare(guestActor(OTHER_STUDENT_ID), LESSON_ID);

      expect(res.granted).toBe(false);
    });

    it("leave() освобождает лок, который держал уходящий участник", async () => {
      await roomsService.join(guestActor(STUDENT_ID), LESSON_ID);
      await roomsService.claimScreenShare(guestActor(STUDENT_ID), LESSON_ID);

      await roomsService.leave(guestActor(STUDENT_ID), LESSON_ID);
      const res = await roomsService.claimScreenShare(guestActor(OTHER_STUDENT_ID), LESSON_ID);

      expect(res.granted).toBe(true);
    });

    it("handleScreenShareStoppedWebhook освобождает лок держателя (подстраховка на обрыв связи)", async () => {
      lessonsServiceMock.getLessonByLivekitRoom.mockResolvedValue(baseLesson());
      await roomsService.claimScreenShare(guestActor(STUDENT_ID), LESSON_ID);

      await roomsService.handleScreenShareStoppedWebhook(`lesson-${LESSON_ID}`, STUDENT_ID);
      const res = await roomsService.claimScreenShare(guestActor(OTHER_STUDENT_ID), LESSON_ID);

      expect(res.granted).toBe(true);
    });
  });
});

describe("живучесть presence на уроке", () => {
  beforeEach(() => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());
  });

  it("вход синхронизирует право рисовать с доской — иначе гость рисует, а сервер доски отбрасывает штрихи", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson({ settings: { studentsCanDraw: true } }));

    await roomsService.join(guestActor(), LESSON_ID);

    expect(canvasServiceMock.setDrawPermission).toHaveBeenCalledWith(LESSON_ID, STUDENT_ID, true);
  });

  it("повторный вход сохраняет выданное учителем право и снова пушит его в доску", async () => {
    await roomsService.join(guestActor(), LESSON_ID);
    await roomsService.updatePermissions(SCHOOL_ID, LESSON_ID, teacherToken(), STUDENT_ID, { canDraw: true });
    canvasServiceMock.setDrawPermission.mockClear();

    await roomsService.join(guestActor(), LESSON_ID);

    expect(canvasServiceMock.setDrawPermission).toHaveBeenCalledWith(LESSON_ID, STUDENT_ID, true);
  });

  it("pong живого сокета возвращает connected, снятый sweep-ом, и рассылает только этого участника", async () => {
    await roomsService.join(guestActor(), LESSON_ID);
    const entry = await presenceModule.getParticipant(LESSON_ID, STUDENT_ID);
    await presenceModule.setParticipant(LESSON_ID, STUDENT_ID, { ...entry!, connected: false });
    const received: unknown[] = [];
    roomEvents.once(LESSON_ID, (msg) => received.push(msg));

    const present = await roomsService.touchHeartbeat(LESSON_ID, STUDENT_ID);

    expect(present).toBe(true);
    expect((await presenceModule.getParticipant(LESSON_ID, STUDENT_ID))?.connected).toBe(true);
    expect(received).toEqual([
      {
        type: "participant_updated",
        participant: expect.objectContaining({ userId: STUDENT_ID, connected: true }),
      },
    ]);
  });

  it("pong уже подключённого участника не рассылает лишний presence", async () => {
    await roomsService.join(guestActor(), LESSON_ID);
    const received: unknown[] = [];
    const listener = (msg: unknown) => received.push(msg);
    roomEvents.on(LESSON_ID, listener);

    await roomsService.touchHeartbeat(LESSON_ID, STUDENT_ID);

    roomEvents.off(LESSON_ID, listener);
    expect(received).toEqual([]);
  });

  it("ученик, удалённый sweep-ом (телефон заснул), при перезаходе сохраняет выданное учителем право", async () => {
    await roomsService.join(guestActor(), LESSON_ID);
    await roomsService.updatePermissions(SCHOOL_ID, LESSON_ID, teacherToken(), STUDENT_ID, { canDraw: true });
    await presenceModule.removeParticipant(LESSON_ID, STUDENT_ID);
    canvasServiceMock.setDrawPermission.mockClear();

    const result = await roomsService.join(guestActor(), LESSON_ID);

    expect(result.self.permissions.canDraw).toBe(true);
    expect(canvasServiceMock.setDrawPermission).toHaveBeenCalledWith(LESSON_ID, STUDENT_ID, true);
  });

  it("право, выданное всем разом, тоже переживает перезаход", async () => {
    await roomsService.join(guestActor(), LESSON_ID);
    await roomsService.setDrawForAllStudents(SCHOOL_ID, LESSON_ID, teacherToken(), true);
    await presenceModule.removeParticipant(LESSON_ID, STUDENT_ID);

    const result = await roomsService.join(guestActor(), LESSON_ID);

    expect(result.self.permissions.canDraw).toBe(true);
  });

  it("без грантов учителя перезашедший ученик получает права по настройкам урока", async () => {
    await roomsService.join(guestActor(), LESSON_ID);
    await presenceModule.removeParticipant(LESSON_ID, STUDENT_ID);

    const result = await roomsService.join(guestActor(), LESSON_ID);

    expect(result.self.permissions.canDraw).toBe(false);
  });

  it("pong участника, удалённого из комнаты, сообщает, что сокет надо закрыть", async () => {
    await expect(roomsService.touchHeartbeat(LESSON_ID, STUDENT_ID)).resolves.toBe(false);
  });
});

describe("зачистка presence после перезапуска сервера", () => {
  function ghost(connected: boolean, ageMs: number) {
    return {
      fullName: "Ушедший",
      kind: "guest" as const,
      role: null,
      connected,
      handRaised: false,
      pinned: false,
      permissions: presenceModule.defaultPermissions("guest"),
      joinedAt: new Date().toISOString(),
      lastSeenAt: Date.now() - ageMs,
    };
  }

  it("находит комнату без единого join в этом процессе и удаляет давно отключившегося", async () => {
    await presenceModule.setParticipant(SECOND_LESSON_ID, STUDENT_ID, ghost(false, 17 * 60 * 60 * 1000));
    const received: unknown[] = [];
    roomEvents.once(SECOND_LESSON_ID, (msg) => received.push(msg));

    await roomsService.runPresenceSweepOnce();

    expect(await presenceModule.getParticipant(SECOND_LESSON_ID, STUDENT_ID)).toBeNull();
    expect(received).toEqual([{ type: "participant_left", userId: STUDENT_ID }]);
  });

  it("снимает connected у «на связи», который молчит дольше таймаута heartbeat", async () => {
    await presenceModule.setParticipant(SECOND_LESSON_ID, STUDENT_ID, ghost(true, 5 * 60 * 1000));

    await roomsService.runPresenceSweepOnce();

    expect((await presenceModule.getParticipant(SECOND_LESSON_ID, STUDENT_ID))?.connected).toBe(false);
  });

  it("живого участника не трогает", async () => {
    await presenceModule.setParticipant(SECOND_LESSON_ID, STUDENT_ID, ghost(true, 1000));

    await roomsService.runPresenceSweepOnce();

    expect((await presenceModule.getParticipant(SECOND_LESSON_ID, STUDENT_ID))?.connected).toBe(true);
  });

  describe("участник молчит в WebSocket, но подключён к медиа (LiveKit)", () => {
    beforeEach(() => {
      lessonsServiceMock.findLivekitRoom.mockResolvedValue(`lesson-${SECOND_LESSON_ID}`);
      mediaServiceMock.listConnectedIdentities.mockResolvedValue(new Set([STUDENT_ID]));
    });
    afterEach(() => {
      lessonsServiceMock.findLivekitRoom.mockResolvedValue(null);
      mediaServiceMock.listConnectedIdentities.mockResolvedValue(new Set());
    });

    it("остаётся на связи, отметка продлевается", async () => {
      await presenceModule.setParticipant(SECOND_LESSON_ID, STUDENT_ID, ghost(true, 5 * 60 * 1000));

      await roomsService.runPresenceSweepOnce();

      const entry = await presenceModule.getParticipant(SECOND_LESSON_ID, STUDENT_ID);
      expect(entry?.connected).toBe(true);
      expect(Date.now() - entry!.lastSeenAt).toBeLessThan(5000);
      expect(mediaServiceMock.listConnectedIdentities).toHaveBeenCalledWith(`lesson-${SECOND_LESSON_ID}`);
    });

    it("с закрытым сокетом после grace из урока не удаляется", async () => {
      await presenceModule.setParticipant(SECOND_LESSON_ID, STUDENT_ID, ghost(false, 5 * 60 * 1000));

      await roomsService.runPresenceSweepOnce();

      expect(await presenceModule.getParticipant(SECOND_LESSON_ID, STUDENT_ID)).not.toBeNull();
    });

    it("LiveKit недоступен — зачистка по heartbeat, как раньше", async () => {
      mediaServiceMock.listConnectedIdentities.mockRejectedValueOnce(new Error("livekit unreachable"));
      await presenceModule.setParticipant(SECOND_LESSON_ID, STUDENT_ID, ghost(true, 5 * 60 * 1000));

      await roomsService.runPresenceSweepOnce();

      expect((await presenceModule.getParticipant(SECOND_LESSON_ID, STUDENT_ID))?.connected).toBe(false);
    });
  });
});

describe("права учителя внешнему участнику", () => {
  const adminToken = (): AccessTokenPayload => ({ sub: OTHER_STUDENT_ID, schoolId: SCHOOL_ID, role: "admin" });

  beforeEach(() => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());
  });

  it("выдать может только администратор — учителю урока и делегированному учителю отказ", async () => {
    await roomsService.join(guestActor(), LESSON_ID);

    await expect(
      roomsService.setCohost(SCHOOL_ID, LESSON_ID, teacherToken(), STUDENT_ID, true),
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      roomsService.setCohost(SCHOOL_ID, LESSON_ID, { ...adminToken(), lessonScope: LESSON_ID }, STUDENT_ID, true),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(await roomsService.isLessonCohost(LESSON_ID, STUDENT_ID)).toBe(false);
  });

  it("админ выдаёт: все медиаправа вживую, флаг в снимке, переживает перезаход; отзыв возвращает права урока", async () => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson({ settings: { studentsCanSpeak: false } }));
    await roomsService.join(guestActor(), LESSON_ID);

    await roomsService.setCohost(SCHOOL_ID, LESSON_ID, adminToken(), STUDENT_ID, true);

    expect(mediaServiceMock.updateLivePermissions).toHaveBeenCalledWith(
      `lesson-${LESSON_ID}`,
      STUDENT_ID,
      { canDraw: true, canSpeak: true, canShareScreen: true, canPublishVideo: true },
      "guest",
    );
    let me = (await roomsService.listParticipantsSnapshot(LESSON_ID)).find((p) => p.userId === STUDENT_ID);
    expect(me?.cohost).toBe(true);
    expect(await roomsService.isLessonCohost(LESSON_ID, STUDENT_ID)).toBe(true);

    // Запись presence зачищена (уснул телефон) — при перезаходе права учителя на месте.
    await presenceModule.removeParticipant(LESSON_ID, STUDENT_ID);
    const rejoined = await roomsService.join(guestActor(), LESSON_ID);
    expect(rejoined.self.cohost).toBe(true);

    await roomsService.setCohost(SCHOOL_ID, LESSON_ID, adminToken(), STUDENT_ID, false);
    me = (await roomsService.listParticipantsSnapshot(LESSON_ID)).find((p) => p.userId === STUDENT_ID);
    expect(me?.cohost).toBe(false);
    expect(me?.permissions.canSpeak).toBe(false);
    expect(await roomsService.isLessonCohost(LESSON_ID, STUDENT_ID)).toBe(false);
  });

  it("права учителя выдаются только гостю", async () => {
    await roomsService.join(staffActor(), LESSON_ID);
    await expect(
      roomsService.setCohost(SCHOOL_ID, LESSON_ID, adminToken(), TEACHER_ID, true),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("«заглушить всех» не трогает гостя с правами учителя", async () => {
    await roomsService.join(guestActor(), LESSON_ID);
    await roomsService.join(guestActor(OTHER_STUDENT_ID), LESSON_ID);
    await roomsService.setCohost(SCHOOL_ID, LESSON_ID, adminToken(), STUDENT_ID, true);

    await roomsService.muteAllNow(SCHOOL_ID, LESSON_ID, teacherToken());

    expect(mediaServiceMock.muteMicrophones).toHaveBeenCalledWith(`lesson-${LESSON_ID}`, [OTHER_STUDENT_ID]);
  });
});

describe("закрытие чата учителем", () => {
  beforeEach(() => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());
    repoMock.insertChatMessage.mockResolvedValue({
      id: "m1",
      lessonId: LESSON_ID,
      userId: null,
      body: "текст",
      createdAt: new Date(),
    });
  });

  it("закрыть может только учитель урока; ученик в закрытый чат не пишет, учитель — пишет", async () => {
    await roomsService.join(staffActor(), LESSON_ID);
    await roomsService.join(guestActor(), LESSON_ID);

    await expect(
      roomsService.setChatLocked(SCHOOL_ID, LESSON_ID, studentToken(), true),
    ).rejects.toMatchObject({ statusCode: 403 });

    await roomsService.setChatLocked(SCHOOL_ID, LESSON_ID, teacherToken(), true);
    await expect(roomsService.sendChatMessage(guestActor(), LESSON_ID, "текст")).rejects.toMatchObject({
      statusCode: 403,
      code: "chat_locked",
    });
    await roomsService.sendChatMessage(staffActor(), LESSON_ID, "текст");

    const joined = await roomsService.join(guestActor(), LESSON_ID);
    expect(joined.chatLocked).toBe(true);

    await roomsService.setChatLocked(SCHOOL_ID, LESSON_ID, teacherToken(), false);
    await roomsService.sendChatMessage(guestActor(), LESSON_ID, "текст");
  });
});

describe("файлы в чате", () => {
  const FILE = "99999999-9999-4999-8999-999999999999";
  beforeEach(() => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());
    repoMock.insertChatMessage.mockResolvedValue({ id: "m1", lessonId: LESSON_ID, userId: null, body: "", fileId: FILE, createdAt: new Date() });
  });

  it("запрет файлов: ученик пишет, но файл не загрузит и не отправит; учителя не касается", async () => {
    await roomsService.join(staffActor(), LESSON_ID);
    await roomsService.join(guestActor(), LESSON_ID);
    await expect(roomsService.setChatFilesLocked(SCHOOL_ID, LESSON_ID, studentToken(), true)).rejects.toMatchObject({ statusCode: 403 });
    await roomsService.setChatFilesLocked(SCHOOL_ID, LESSON_ID, teacherToken(), true);

    await expect(roomsService.assertCanUploadChatFile(guestActor(), LESSON_ID)).rejects.toMatchObject({ code: "chat_files_locked" });
    await expect(roomsService.sendChatMessage(guestActor(), LESSON_ID, "", undefined, FILE)).rejects.toMatchObject({ code: "chat_files_locked" });
    await roomsService.sendChatMessage(guestActor(), LESSON_ID, "текст");
    await roomsService.assertCanUploadChatFile(staffActor(), LESSON_ID);
    expect((await roomsService.join(guestActor(), LESSON_ID)).chatFilesLocked).toBe(true);
  });

  it("чужой или уже отправленный файл к сообщению не прикрепить", async () => {
    await roomsService.join(guestActor(), LESSON_ID);
    repoMock.findUnsentChatFile.mockResolvedValue(null);
    await expect(roomsService.sendChatMessage(guestActor(), LESSON_ID, "", undefined, FILE)).rejects.toMatchObject({ code: "chat_file_missing" });
    expect(repoMock.insertChatMessage).not.toHaveBeenCalled();
  });

  it("не вошедший в урок и слишком частые загрузки — отказ до приёма файла", async () => {
    await expect(roomsService.assertCanUploadChatFile(guestActor(), LESSON_ID)).rejects.toMatchObject({ code: "not_in_room" });
    await roomsService.join(guestActor(), LESSON_ID);
    vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    for (let i = 0; i < roomsService.CHAT_FILES_PER_PARTICIPANT_WINDOW; i++) await roomsService.assertCanUploadChatFile(guestActor(), LESSON_ID);
    await expect(roomsService.assertCanUploadChatFile(guestActor(), LESSON_ID)).rejects.toMatchObject({ statusCode: 429 });
    vi.mocked(Date.now).mockRestore();
  });
});

describe("текущее задание урока (вошедшие позже)", () => {
  const ACT = "88888888-8888-4888-8888-888888888888";
  beforeEach(() => {
    lessonsServiceMock.getLesson.mockResolvedValue(baseLesson());
  });

  it("выданное задание попадает в снимок состояния, смена стейджа учителем его снимает", async () => {
    await roomsService.setCurrentActivity(LESSON_ID, ACT);
    expect((await roomsService.getLessonStateSnapshot(LESSON_ID)).currentActivityId).toBe(ACT);

    await roomsService.setLessonStage(SCHOOL_ID, LESSON_ID, teacherToken(), "people");
    expect((await roomsService.getLessonStateSnapshot(LESSON_ID)).currentActivityId).toBeNull();
  });

  it("поверх то, что включили последним: демонстрация после материала или материал после демонстрации", async () => {
    await roomsService.join(staffActor(), LESSON_ID);
    await roomsService.setCurrentActivity(LESSON_ID, ACT);
    await roomsService.claimScreenShare(staffActor(), LESSON_ID);
    expect(await roomsService.getLessonStateSnapshot(LESSON_ID)).toMatchObject({ currentActivityId: ACT, activityOverShare: false });

    await roomsService.setCurrentActivity(LESSON_ID, ACT);
    expect((await roomsService.getLessonStateSnapshot(LESSON_ID)).activityOverShare).toBe(true);
  });
});

describe("несколько вкладок с аккаунта персонала (2026-10-17)", () => {
  const TAB = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
  const slotOf = () => vi.mocked(mediaServiceMock.createParticipantConnection).mock.calls.at(-1)?.[0].slot;
  beforeEach(() => {
    mediaServiceMock.listConnectedIdentities.mockResolvedValue(new Set());
    lessonsServiceMock.findLivekitRoom.mockResolvedValue("lesson-room");
    lessonsServiceMock.getLessonByLivekitRoom.mockResolvedValue({ id: LESSON_ID, schoolId: SCHOOL_ID, settings: {} });
  });
  afterEach(() => {
    mediaServiceMock.listConnectedIdentities.mockResolvedValue(new Set());
    lessonsServiceMock.findLivekitRoom.mockResolvedValue(null);
  });

  it("pickSessionSlot: своя вкладка — свой слот, занятые и только что выданные пропускаются, сверх предела — null", async () => {
    const { pickSessionSlot, SESSION_CLAIM_GRACE_MS } = await vi.importActual<typeof import("./presence.js")>("./presence.js");
    const now = 1_000_000;
    const slots = new Map([
      [1, { tabId: "a", at: now - 60_000 }],
      [2, { tabId: "b", at: now - 1_000 }],
    ]);
    expect(pickSessionSlot(slots, "b", new Set([1]), 5, now)).toBe(2);
    expect(pickSessionSlot(slots, "c", new Set([1]), 5, now)).toBe(3);
    expect(pickSessionSlot(slots, "c", new Set(), 5, now)).toBe(1);
    expect(pickSessionSlot(slots, "c", new Set([1]), 5, now + SESSION_CLAIM_GRACE_MS + 1)).toBe(2);
    expect(pickSessionSlot(new Map(), "c", new Set([1, 2, 3, 4, 5]), 5, now)).toBeNull();
  });

  it("вторая вкладка — второй слот, человек в списке один", async () => {
    await roomsService.join(staffActor(), LESSON_ID, { tabId: TAB[0] });
    expect(slotOf()).toBe(1);
    mediaServiceMock.listConnectedIdentities.mockResolvedValue(new Set([TEACHER_ID]));
    const second = await roomsService.join(staffActor(), LESSON_ID, { tabId: TAB[1] });
    expect(slotOf()).toBe(2);
    expect(second.participants.filter((p) => p.userId === TEACHER_ID)).toHaveLength(1);
  });

  it("шестой вход с аккаунта — отказ", async () => {
    mediaServiceMock.listConnectedIdentities.mockResolvedValue(
      new Set([TEACHER_ID, `${TEACHER_ID}~2`, `${TEACHER_ID}~3`, `${TEACHER_ID}~4`, `${TEACHER_ID}~5`]),
    );
    await expect(roomsService.join(staffActor(), LESSON_ID, { tabId: TAB[0] })).rejects.toMatchObject({
      statusCode: 409,
      code: "too_many_sessions",
    });
  });

  it("закрыл одну вкладку — остальные на уроке, посещаемость не закрыта", async () => {
    await roomsService.join(staffActor(), LESSON_ID, { tabId: TAB[0] });
    mediaServiceMock.listConnectedIdentities.mockResolvedValue(new Set([TEACHER_ID]));
    await roomsService.join(staffActor(), LESSON_ID, { tabId: TAB[1] });
    mediaServiceMock.listConnectedIdentities.mockResolvedValue(new Set([TEACHER_ID, `${TEACHER_ID}~2`]));
    await roomsService.leave(staffActor(), LESSON_ID, TAB[1]);
    expect(mediaServiceMock.removeParticipant).toHaveBeenCalledWith(expect.any(String), `${TEACHER_ID}~2`);
    expect(repoMock.closeOpenSession).not.toHaveBeenCalled();
    const list = await roomsService.listParticipantsSnapshot(LESSON_ID);
    expect(list.some((p) => p.userId === TEACHER_ID)).toBe(true);
  });

  it("вебхук ухода одной вкладки при живой другой не закрывает посещаемость", async () => {
    mediaServiceMock.listConnectedIdentities.mockResolvedValue(new Set([TEACHER_ID]));
    await roomsService.handleParticipantLeftWebhook("lesson-room", `${TEACHER_ID}~2`);
    expect(repoMock.closeOpenSession).not.toHaveBeenCalled();
  });

  it("невидимкой — только когда других вкладок нет", async () => {
    mediaServiceMock.listConnectedIdentities.mockResolvedValue(new Set([TEACHER_ID]));
    await expect(
      roomsService.join(staffActor({ role: "admin" }), LESSON_ID, { tabId: TAB[1], invisible: true }),
    ).rejects.toMatchObject({ statusCode: 409, code: "invisible_needs_single_session" });
  });
});

describe("getLiveLessons («Сейчас идёт»)", () => {
  it("только свои уроки, где в комнате есть люди", async () => {
    await roomsService.join(guestActor(), LESSON_ID);
    lessonsServiceMock.listLessonIds.mockResolvedValue([LESSON_ID, "99999999-9999-4999-8999-999999999999"]);
    const user = { sub: "admin-1", role: "admin", schoolId: "school-1" } as unknown as AccessTokenPayload;
    expect(await roomsService.getLiveLessons(user)).toEqual({ [LESSON_ID]: 1 });
    expect(lessonsServiceMock.listLessonIds).toHaveBeenCalledWith("school-1", user);
    lessonsServiceMock.listLessonIds.mockResolvedValue([]);
    expect(await roomsService.getLiveLessons(user)).toEqual({});
  });
});
