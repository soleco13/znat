import { describe, expect, it, vi, beforeEach } from "vitest";
import type { AccessTokenPayload } from "@school/shared";

const { repoMock, egressMock, lessonsMock, usersMock, roomsMock, storageMock, schoolSettingsMock } = vi.hoisted(() => ({
  repoMock: {
    insertRecording: vi.fn(),
    findRecordingById: vi.fn(),
    findRecordingByEgressId: vi.fn(),
    listRecordingsForLesson: vi.fn(),
    findActiveRecordingForLesson: vi.fn(),
    updateRecording: vi.fn(),
    listExpiredRecordings: vi.fn(),
    listAllActiveRecordings: vi.fn(),
    lessonHasActiveRecording: vi.fn(),
    listUnsettledRecordings: vi.fn(),
    listRecordingsStartedBy: vi.fn(),
    listRecordingsForSchool: vi.fn(),
  },
  roomsMock: {
    broadcastToLesson: vi.fn(),
    countConnectedParticipants: vi.fn(),
    hasConnectedStaff: vi.fn(),
  },
  egressMock: {
    startRoomRecording: vi.fn(),
    stopRecording: vi.fn(),
    listActiveEgress: vi.fn(),
    getEgressInfo: vi.fn(),
    findActiveEgressByFilepath: vi.fn(),
    // реальная (не замоканная) — чистая функция маппинга статуса
    mapEgressStatus: vi.fn(),
  },
  lessonsMock: {
    getLesson: vi.fn(),
    ensureLivekitRoom: vi.fn(),
    getLessonTitles: vi.fn(),
    findLessonIdsByTitle: vi.fn(),
  },
  usersMock: { getUserNames: vi.fn(), findMemberIdsByName: vi.fn() },
  storageMock: {
    getSignedFileUrl: vi.fn(),
    deleteFile: vi.fn(),
  },
  schoolSettingsMock: {
    // Параметры школы (запрос 2026-09-14): `recordingEnabled` по умолчанию
    // true в тестах — сам флаг проверяется отдельными кейсами через
    // `.mockResolvedValueOnce`.
    getSchoolSettings: vi.fn().mockResolvedValue({
      guestAccessEnabled: true,
      recordingEnabled: true,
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
      recordingResolution: "720p",
      recordingFps: 30,
      recordingBitrateKbps: 1500,
    }),
  },
}));

const posterMock = vi.hoisted(() => ({
  posterKeyFor: (key: string) => key.replace(/\.mp4$/, ".jpg"),
  posterExists: vi.fn().mockResolvedValue(false),
  enqueuePoster: vi.fn().mockResolvedValue(true),
  removePoster: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("./repo.js", () => repoMock);
vi.mock("./poster.js", () => posterMock);
vi.mock("./egress-client.js", () => egressMock);
vi.mock("../lessons/service.js", () => lessonsMock);
vi.mock("../billing/service.js", () => ({
  // Э15.6: лимиты тарифа — в этих тестах школе всё разрешено.
  planLimits: vi.fn().mockResolvedValue({ plan: "school", limits: { rooms: 99, teachers: 99, methodists: null, studentsPerLesson: 1000, recordingHoursPerMonth: null, matisLibrary: true } }),
  assertRoleSeat: vi.fn().mockResolvedValue(undefined),
  assertRecordingAllowed: vi.fn().mockResolvedValue(undefined),
  upgradeHint: () => "",
  onPaid: vi.fn(),
}));
vi.mock("../rooms/service.js", () => roomsMock);
vi.mock("../storage/service.js", () => storageMock);
vi.mock("../users/service.js", () => usersMock);
vi.mock("../school-settings/service.js", () => schoolSettingsMock);
vi.mock("../../plugins/env.js", () => ({
  env: {
    STORAGE_ROOT: "/data/assets",
    RECORDING_ENABLED: true,
    RECORDING_RETENTION_DAYS: 90,
    RECORDING_URL_TTL_SEC: 3600,
    RECORDING_EGRESS_TEMPLATE_URL: undefined,
    // Э10.6 — не мокаем recorder-auth/service.js целиком (он «чужой»
    // модуль, но чистый: без сторонних импортов, см. его докстринг), просто
    // даём ему настоящий секрет, чтобы signRecorderToken не молчал на пустом.
    JWT_RECORDER_SECRET: "test-recorder-secret-at-least-32-characters",
  },
}));

const service = await import("./service.js");

const SCHOOL = "11111111-1111-1111-1111-111111111111";
const LESSON = "22222222-2222-2222-2222-222222222222";
const TEACHER = "33333333-3333-3333-3333-333333333333";
const COLLEAGUE = "55555555-5555-4555-8555-555555555555";
const OTHER = "44444444-4444-4444-4444-444444444444";

const teacherUser = { sub: TEACHER, schoolId: SCHOOL, role: "teacher" as const };
/** Э12.9: роли `student` в модели нет — это выданный до деплоя «легаси»-JWT, который ещё живёт TTL access-токена. */
const studentUser = { sub: OTHER, schoolId: SCHOOL, role: "student" } as unknown as AccessTokenPayload;
const adminUser = { sub: OTHER, schoolId: SCHOOL, role: "admin" as const };

function row(over: Partial<Record<string, unknown>> = {}) {
  return {
    id: "rec-1",
    schoolId: SCHOOL,
    lessonId: LESSON,
    startedBy: TEACHER,
    egressId: "EG_1",
    status: "recording",
    storageKey: `recordings/${SCHOOL}/${LESSON}/rec-1.mp4`,
    durationSec: null,
    sizeBytes: null,
    startedAt: new Date("2026-09-05T10:00:00Z"),
    endedAt: null,
    expiresAt: null,
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  lessonsMock.getLesson.mockResolvedValue({ id: LESSON, schoolId: SCHOOL, teacherId: TEACHER, teacherIds: [TEACHER, COLLEAGUE] });
  lessonsMock.ensureLivekitRoom.mockResolvedValue(`lesson-${LESSON}`);
  repoMock.findActiveRecordingForLesson.mockResolvedValue(null);
  repoMock.insertRecording.mockImplementation(async (v: Record<string, unknown>) => row(v));
  repoMock.updateRecording.mockImplementation(async (_id: string, p: Record<string, unknown>) => row(p));
  egressMock.startRoomRecording.mockResolvedValue({ egressId: "EG_1", status: "starting" });
  egressMock.stopRecording.mockResolvedValue("processing");
  storageMock.getSignedFileUrl.mockReturnValue("/files/signed?exp=1&sig=x");
});

describe("startLessonRecording (Э10.3, §10.4 ТЗ)", () => {
  it("503, если запись выключена фича-флагом", async () => {
    vi.resetModules();
    vi.doMock("../../plugins/env.js", () => ({ env: { RECORDING_ENABLED: false, STORAGE_ROOT: "/x", RECORDING_RETENTION_DAYS: 90, RECORDING_URL_TTL_SEC: 3600 } }));
    const s = await import("./service.js");
    await expect(s.startLessonRecording(teacherUser, LESSON)).rejects.toMatchObject({ statusCode: 503 });
    vi.doUnmock("../../plugins/env.js");
    vi.resetModules();
  });

  it("403, если запись выключена параметрами школы (запрос 2026-09-14)", async () => {
    schoolSettingsMock.getSchoolSettings.mockResolvedValueOnce({ recordingEnabled: false });
    await expect(service.startLessonRecording(teacherUser, LESSON)).rejects.toMatchObject({ statusCode: 403 });
    expect(egressMock.startRoomRecording).not.toHaveBeenCalled();
  });

  it("ученику — отказ (§10.10 ТЗ: записи ученикам недоступны)", async () => {
    await expect(service.startLessonRecording(studentUser, LESSON)).rejects.toMatchObject({ statusCode: 403 });
    expect(egressMock.startRoomRecording).not.toHaveBeenCalled();
  });

  it("учителю чужого урока — 404, а не 403", async () => {
    lessonsMock.getLesson.mockResolvedValue({ id: LESSON, schoolId: SCHOOL, teacherId: "someone-else", teacherIds: ["someone-else"] });
    await expect(service.startLessonRecording(teacherUser, LESSON)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("запускает egress в комнате урока и заводит строку записи", async () => {
    const res = await service.startLessonRecording(teacherUser, LESSON);
    expect(egressMock.startRoomRecording).toHaveBeenCalledWith(
      expect.objectContaining({
        roomName: `lesson-${LESSON}`,
        absoluteFilepath: expect.stringContaining("/data/assets/recordings/"),
        quality: { resolution: "720p", fps: 30, bitrateKbps: 1500 },
      }),
    );
    const inserted = repoMock.insertRecording.mock.calls[0]![0] as Record<string, unknown>;
    expect(inserted.storageKey).toMatch(/\.mp4$/);
    expect(inserted.egressId).toBe("EG_1");
    expect(res.status).toBe("starting");
  });

  it("Э10.6: передаёт lessonId и recorder-токен в шаблон записи", async () => {
    await service.startLessonRecording(teacherUser, LESSON);
    const call = egressMock.startRoomRecording.mock.calls[0]![0] as {
      templateQuery?: Record<string, string>;
    };
    expect(call.templateQuery?.lessonId).toBe(LESSON);
    expect(typeof call.templateQuery?.recorderToken).toBe("string");
    expect(call.templateQuery?.recorderToken?.split(".")).toHaveLength(3); // JWT-форма
  });

  it("не поднимает второй egress, если запись урока уже идёт", async () => {
    repoMock.findActiveRecordingForLesson.mockResolvedValue(row({ status: "recording" }));
    const res = await service.startLessonRecording(teacherUser, LESSON);
    expect(egressMock.startRoomRecording).not.toHaveBeenCalled();
    expect(res.id).toBe("rec-1");
  });

  it("egress не ответил и на повтор → 502, строка не заводится", async () => {
    vi.useFakeTimers();
    try {
      egressMock.startRoomRecording.mockRejectedValue(new Error("ECONNREFUSED"));
      egressMock.findActiveEgressByFilepath.mockResolvedValue(null);
      const pending = service.startLessonRecording(adminUser, LESSON);
      const assertion = expect(pending).rejects.toMatchObject({ statusCode: 502 });
      // Таймер повтора ставится после реального I/O (mkdir каталога записи) —
      // ждём первую попытку, потом прокручиваем паузу.
      await vi.waitFor(() => expect(egressMock.startRoomRecording).toHaveBeenCalledTimes(1));
      await vi.advanceTimersByTimeAsync(service.EGRESS_START_RETRY_DELAY_MS);
      await assertion;
      expect(egressMock.startRoomRecording).toHaveBeenCalledTimes(2);
      expect(repoMock.insertRecording).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("временный сбой старта — повтор поднимает запись", async () => {
    vi.useFakeTimers();
    try {
      egressMock.startRoomRecording
        .mockRejectedValueOnce(new Error("twirp unavailable"))
        .mockResolvedValueOnce({ egressId: "EG_2", status: "starting" });
      egressMock.findActiveEgressByFilepath.mockResolvedValue(null);
      repoMock.insertRecording.mockImplementation(async (input) => row(input));
      const pending = service.startLessonRecording(adminUser, LESSON);
      // Таймер повтора ставится после реального I/O (mkdir каталога записи) —
      // ждём первую попытку, потом прокручиваем паузу.
      await vi.waitFor(() => expect(egressMock.startRoomRecording).toHaveBeenCalledTimes(1));
      await vi.advanceTimersByTimeAsync(service.EGRESS_START_RETRY_DELAY_MS);
      const res = await pending;
      expect(egressMock.startRoomRecording).toHaveBeenCalledTimes(2);
      expect(repoMock.insertRecording).toHaveBeenCalledWith(expect.objectContaining({ egressId: "EG_2" }));
      expect(res.status).toBe("starting");
    } finally {
      vi.useRealTimers();
    }
  });

  it("ответ на старт потерялся, а egress уже пишет наш файл — второй не поднимаем", async () => {
    vi.useFakeTimers();
    try {
      egressMock.startRoomRecording.mockRejectedValueOnce(new Error("timeout"));
      egressMock.findActiveEgressByFilepath.mockResolvedValue({ egressId: "EG_LOST", status: "recording" });
      repoMock.insertRecording.mockImplementation(async (input) => row(input));
      const pending = service.startLessonRecording(adminUser, LESSON);
      // Таймер повтора ставится после реального I/O (mkdir каталога записи) —
      // ждём первую попытку, потом прокручиваем паузу.
      await vi.waitFor(() => expect(egressMock.startRoomRecording).toHaveBeenCalledTimes(1));
      await vi.advanceTimersByTimeAsync(service.EGRESS_START_RETRY_DELAY_MS);
      await pending;
      expect(egressMock.startRoomRecording).toHaveBeenCalledTimes(1);
      const [roomName, filepath] = egressMock.findActiveEgressByFilepath.mock.calls[0]!;
      expect(roomName).toBe(`lesson-${LESSON}`);
      expect(filepath).toMatch(new RegExp(`^/data/assets/recordings/${SCHOOL}/${LESSON}/[0-9a-f-]+\\.mp4$`));
      expect(repoMock.insertRecording).toHaveBeenCalledWith(expect.objectContaining({ egressId: "EG_LOST" }));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("stopLessonRecording (Э10.3)", () => {
  it("уже завершённую запись не трогает", async () => {
    repoMock.findRecordingById.mockResolvedValue(row({ status: "ready" }));
    const res = await service.stopLessonRecording(teacherUser, LESSON, "rec-1");
    expect(egressMock.stopRecording).not.toHaveBeenCalled();
    expect(res.status).toBe("ready");
  });

  it("активную — останавливает и переводит в processing", async () => {
    repoMock.findRecordingById.mockResolvedValue(row({ status: "recording" }));
    egressMock.stopRecording.mockResolvedValue("recording");
    await service.stopLessonRecording(teacherUser, LESSON, "rec-1");
    expect(egressMock.stopRecording).toHaveBeenCalledWith("EG_1");
    const patch = repoMock.updateRecording.mock.calls[0]![1] as Record<string, unknown>;
    expect(patch.status).toBe("processing");
  });

  it("запись другого урока — 404", async () => {
    repoMock.findRecordingById.mockResolvedValue(row({ lessonId: "another-lesson" }));
    await expect(service.stopLessonRecording(teacherUser, LESSON, "rec-1")).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("applyEgressEvent (Э10 — статус от вебхука к строке)", () => {
  it("ready: пишет длительность из наносекунд, размер и срок ретеншна", async () => {
    repoMock.findRecordingByEgressId.mockResolvedValue(row({ status: "recording" }));
    await service.applyEgressEvent({
      egressId: "EG_1",
      status: "ready",
      fileSizeBytes: 1024,
      fileDurationNanos: 3_600_000_000_000, // 3600 c
      endedAtEpochMs: Date.parse("2026-09-05T11:00:00Z"),
    });
    const patch = repoMock.updateRecording.mock.calls[0]![1] as Record<string, unknown>;
    expect(patch.status).toBe("ready");
    expect(patch.durationSec).toBe(3600);
    expect(patch.sizeBytes).toBe(1024);
    expect((patch.expiresAt as Date).toISOString()).toBe("2026-12-04T11:00:00.000Z"); // +90 дней
    expect(posterMock.enqueuePoster).toHaveBeenCalledWith(expect.stringMatching(/\.mp4$/), 3600);
    // Пережатие после урока: в очередь, учителю — «обрабатывается».
    expect(patch.compressState).toBe("pending");
    expect(patch.compressBlocking).toBe(true);
  });

  it("ready: срок хранения — по тарифу школы, если он там задан", async () => {
    const billing = await import("../billing/service.js");
    vi.mocked(billing.planLimits).mockResolvedValueOnce({
      plan: "pro",
      limits: { rooms: null, teachers: null, methodists: null, studentsPerLesson: 50, recordingHoursPerMonth: 500, recordingRetentionDays: 180, matisLibrary: true },
    });
    repoMock.findRecordingByEgressId.mockResolvedValue(row({ status: "recording" }));
    await service.applyEgressEvent({ egressId: "EG_1", status: "ready", fileSizeBytes: 1, fileDurationNanos: 1, endedAtEpochMs: Date.parse("2026-09-05T11:00:00Z") });
    const patch = repoMock.updateRecording.mock.calls[0]![1] as Record<string, unknown>;
    expect((patch.expiresAt as Date).toISOString()).toBe("2027-03-04T11:00:00.000Z"); // +180 дней
  });

  it("не откатывает терминальный статус более ранним из вебхука не по порядку", async () => {
    repoMock.findRecordingByEgressId.mockResolvedValue(row({ status: "ready" }));
    await service.applyEgressEvent({ egressId: "EG_1", status: "recording" });
    expect(repoMock.updateRecording).not.toHaveBeenCalled();
  });

  it("неизвестный egressId — тихо пропускает", async () => {
    repoMock.findRecordingByEgressId.mockResolvedValue(null);
    await service.applyEgressEvent({ egressId: "EG_unknown", status: "ready" });
    expect(repoMock.updateRecording).not.toHaveBeenCalled();
  });
});

describe("getLessonRecordings (Э10.4 — presigned по роли)", () => {
  it("presigned-ссылка только у готовых записей", async () => {
    repoMock.listRecordingsForLesson.mockResolvedValue([
      row({ id: "r-ready", status: "ready", storageKey: "recordings/x/y/r-ready.mp4" }),
      row({ id: "r-live", status: "recording" }),
    ]);
    const res = await service.getLessonRecordings(adminUser, LESSON);
    const ready = res.recordings.find((r) => r.id === "r-ready")!;
    const live = res.recordings.find((r) => r.id === "r-live")!;
    expect(ready.url).toBe("/files/signed?exp=1&sig=x");
    expect(live.url).toBeNull();
    expect(res.active?.id).toBe("r-live");
  });

  it("обложка — только если кадр уже посчитан", async () => {
    repoMock.listRecordingsForLesson.mockResolvedValue([
      row({ id: "r-ready", status: "ready", storageKey: "recordings/x/y/r-ready.mp4" }),
    ]);
    posterMock.posterExists.mockResolvedValueOnce(false);
    expect((await service.getLessonRecordings(adminUser, LESSON)).recordings[0]!.posterUrl).toBeNull();
    posterMock.posterExists.mockResolvedValueOnce(true);
    expect((await service.getLessonRecordings(adminUser, LESSON)).recordings[0]!.posterUrl).not.toBeNull();
  });

  it("свежая запись, пока пережимается, — «обрабатывается» без ссылки; старая и сдавшаяся — с файлом", async () => {
    const ended = new Date(Date.now() - 5 * 60 * 1000);
    const longAgo = new Date(Date.now() - 4 * 60 * 60 * 1000);
    repoMock.listRecordingsForLesson.mockResolvedValue([
      row({ id: "fresh", status: "ready", storageKey: "k/fresh.mp4", endedAt: ended, compressState: "running", compressBlocking: true }),
      row({ id: "backfill", status: "ready", storageKey: "k/old.mp4", endedAt: longAgo, compressState: "pending", compressBlocking: false }),
      row({ id: "stuck", status: "ready", storageKey: "k/stuck.mp4", endedAt: longAgo, compressState: "pending", compressBlocking: true }),
      row({ id: "failed", status: "ready", storageKey: "k/failed.mp4", endedAt: ended, compressState: "failed", compressBlocking: true }),
    ]);
    const res = await service.getLessonRecordings(adminUser, LESSON);
    const by = (id: string) => res.recordings.find((r) => r.id === id)!;
    expect(by("fresh").status).toBe("processing");
    expect(by("fresh").url).toBeNull();
    expect(by("backfill").status).toBe("ready");
    expect(by("stuck").status).toBe("ready");
    expect(by("failed").url).not.toBeNull();
  });

  it("ученику — отказ", async () => {
    await expect(service.getLessonRecordings(studentUser, LESSON)).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("runRetentionCleanup (Э10.4, §10.10 ТЗ)", () => {
  it("удаляет файл через StorageAdapter и помечает запись deleted", async () => {
    repoMock.listExpiredRecordings.mockResolvedValue([
      row({ id: "old-1", status: "ready", storageKey: "recordings/x/y/old-1.mp4" }),
    ]);
    const n = await service.runRetentionCleanup();
    expect(storageMock.deleteFile).toHaveBeenCalledWith("recordings/x/y/old-1.mp4");
    const patch = repoMock.updateRecording.mock.calls[0]![1] as Record<string, unknown>;
    expect(patch.status).toBe("deleted");
    expect(patch.sizeBytes).toBeNull();
    expect(n).toBe(1);
  });

  it("сбой удаления одного файла не роняет весь свип", async () => {
    repoMock.listExpiredRecordings.mockResolvedValue([
      row({ id: "bad", storageKey: "k1" }),
      row({ id: "good", storageKey: "k2" }),
    ]);
    storageMock.deleteFile.mockRejectedValueOnce(new Error("EIO"));
    const n = await service.runRetentionCleanup();
    expect(n).toBe(1);
  });
});

describe("баннер согласия — recording_status в урок (Э10.3, 152-ФЗ)", () => {
  it("старт записи шлёт recording_status active:true всем участникам урока", async () => {
    await service.startLessonRecording(teacherUser, LESSON);
    expect(roomsMock.broadcastToLesson).toHaveBeenCalledWith(LESSON, {
      type: "recording_status",
      active: true,
    });
  });

  it("стоп записи шлёт recording_status active:false", async () => {
    repoMock.findRecordingById.mockResolvedValue(row({ status: "recording" }));
    await service.stopLessonRecording(teacherUser, LESSON, "rec-1");
    expect(roomsMock.broadcastToLesson).toHaveBeenCalledWith(LESSON, {
      type: "recording_status",
      active: false,
    });
  });

  it("egress сам завершил активную запись (комната закрылась) → active:false", async () => {
    repoMock.findRecordingByEgressId.mockResolvedValue(row({ status: "recording" }));
    await service.applyEgressEvent({ egressId: "EG_1", status: "aborted" });
    expect(roomsMock.broadcastToLesson).toHaveBeenCalledWith(LESSON, {
      type: "recording_status",
      active: false,
    });
  });

  it("вебхук по уже терминальной записи не шлёт лишний active:false", async () => {
    repoMock.findRecordingByEgressId.mockResolvedValue(row({ status: "ready" }));
    await service.applyEgressEvent({ egressId: "EG_1", status: "ready" });
    expect(roomsMock.broadcastToLesson).not.toHaveBeenCalled();
  });

  it("isLessonRecordingActive проксирует repo без тенант-скоупа", async () => {
    repoMock.lessonHasActiveRecording.mockResolvedValue(true);
    await expect(service.isLessonRecordingActive(LESSON)).resolves.toBe(true);
    expect(repoMock.lessonHasActiveRecording).toHaveBeenCalledWith(LESSON);
  });
});

describe("getRecordingLoadSnapshot (Э10.5 — метрика «egress без публикующих»)", () => {
  it("по каждой активной записи отдаёт число участников на связи в её уроке", async () => {
    repoMock.listAllActiveRecordings.mockResolvedValue([
      row({ id: "a", lessonId: "lesson-a" }),
      row({ id: "b", lessonId: "lesson-b" }),
    ]);
    roomsMock.countConnectedParticipants.mockImplementation(async (id: string) =>
      id === "lesson-a" ? 5 : 0,
    );
    const snap = await service.getRecordingLoadSnapshot();
    expect(snap).toEqual([
      { lessonId: "lesson-a", connectedParticipants: 5 },
      { lessonId: "lesson-b", connectedParticipants: 0 },
    ]);
  });

  it("нет активных записей — пустой снимок", async () => {
    repoMock.listAllActiveRecordings.mockResolvedValue([]);
    await expect(service.getRecordingLoadSnapshot()).resolves.toEqual([]);
  });
});

describe("runRecordingReconcileOnce — сверка зависших записей с egress", () => {
  it("потерянный вебхук: egress уже COMPLETE → запись становится ready", async () => {
    const stuck = row({ status: "processing" });
    repoMock.listUnsettledRecordings.mockResolvedValue([stuck]);
    repoMock.findRecordingByEgressId.mockResolvedValue(stuck);
    egressMock.getEgressInfo.mockResolvedValue({
      egressId: "EG_1",
      status: 3,
      fileResults: [{ size: 1000n, duration: 60_000_000_000n }],
      endedAt: 1_790_000_000_000_000_000n,
    });
    egressMock.mapEgressStatus.mockReturnValue("ready");
    const checked = await service.runRecordingReconcileOnce(new Date("2026-09-05T12:00:00Z"));
    expect(checked).toBe(1);
    expect(repoMock.updateRecording).toHaveBeenCalledWith(
      "rec-1",
      expect.objectContaining({ status: "ready", sizeBytes: 1000, durationSec: 60 }),
    );
  });

  it("берёт только записи старше 2 минут", async () => {
    repoMock.listUnsettledRecordings.mockResolvedValue([]);
    const now = new Date("2026-09-05T12:00:00Z");
    await service.runRecordingReconcileOnce(now);
    expect(repoMock.listUnsettledRecordings).toHaveBeenCalledWith(new Date("2026-09-05T11:58:00Z"));
  });

  it("сбой egress по одной записи не останавливает проход по остальным", async () => {
    const a = row({ id: "rec-a", egressId: "EG_A" });
    const b = row({ id: "rec-b", egressId: "EG_B", status: "starting" });
    repoMock.listUnsettledRecordings.mockResolvedValue([a, b]);
    egressMock.getEgressInfo.mockRejectedValueOnce(new Error("twirp unavailable")).mockResolvedValueOnce(null);
    const checked = await service.runRecordingReconcileOnce(new Date("2026-09-05T12:00:00Z"));
    expect(checked).toBe(1);
    // egress о записи не знает, а у нас она всё ещё «идёт» — прерванная.
    expect(repoMock.updateRecording).toHaveBeenCalledWith("rec-b", expect.objectContaining({ status: "aborted" }));
  });
});

describe("runRecordingAutoStopOnce — запись без учителя/админа на связи", () => {
  const T0 = Date.parse("2026-12-12T10:00:00Z");
  beforeEach(() => {
    service.stopRecordingAutoStopSweep(); // сбросить отсчёт между кейсами
    repoMock.listAllActiveRecordings.mockResolvedValue([row({ id: "auto-1" })]);
    egressMock.stopRecording.mockResolvedValue("processing");
    repoMock.updateRecording.mockImplementation(async (_id: string, patch: Record<string, unknown>) => row({ id: "auto-1", ...patch }));
  });

  it("персонал на связи — запись не трогаем", async () => {
    roomsMock.hasConnectedStaff.mockResolvedValue(true);
    await service.runRecordingAutoStopOnce(T0);
    await expect(service.runRecordingAutoStopOnce(T0 + 10 * 60_000)).resolves.toBe(0);
    expect(egressMock.stopRecording).not.toHaveBeenCalled();
  });

  it("персонала нет 3 минуты — запись останавливается, баннер снят", async () => {
    roomsMock.hasConnectedStaff.mockResolvedValue(false);
    await expect(service.runRecordingAutoStopOnce(T0)).resolves.toBe(0);
    await expect(service.runRecordingAutoStopOnce(T0 + service.RECORDING_NO_STAFF_STOP_MS - 1)).resolves.toBe(0);
    await expect(service.runRecordingAutoStopOnce(T0 + service.RECORDING_NO_STAFF_STOP_MS)).resolves.toBe(1);
    expect(egressMock.stopRecording).toHaveBeenCalledWith("EG_1");
    expect(repoMock.updateRecording).toHaveBeenCalledWith("auto-1", { status: "processing" });
    expect(roomsMock.broadcastToLesson).toHaveBeenCalledWith(LESSON, { type: "recording_status", active: false });
  });

  it("учитель вернулся до 3 минут (обновил страницу) — отсчёт сброшен", async () => {
    roomsMock.hasConnectedStaff.mockResolvedValueOnce(false).mockResolvedValueOnce(true).mockResolvedValue(false);
    await service.runRecordingAutoStopOnce(T0);
    await service.runRecordingAutoStopOnce(T0 + 60_000);
    await service.runRecordingAutoStopOnce(T0 + 2 * 60_000);
    await expect(service.runRecordingAutoStopOnce(T0 + 4 * 60_000)).resolves.toBe(0);
    expect(egressMock.stopRecording).not.toHaveBeenCalled();
    await expect(service.runRecordingAutoStopOnce(T0 + 5 * 60_000)).resolves.toBe(1);
  });

  it("сбой egress — запись остаётся, следующий проход попробует снова", async () => {
    roomsMock.hasConnectedStaff.mockResolvedValue(false);
    egressMock.stopRecording.mockRejectedValueOnce(new Error("down"));
    await service.runRecordingAutoStopOnce(T0);
    await expect(service.runRecordingAutoStopOnce(T0 + service.RECORDING_NO_STAFF_STOP_MS)).resolves.toBe(0);
    await expect(service.runRecordingAutoStopOnce(T0 + service.RECORDING_NO_STAFF_STOP_MS + 30_000)).resolves.toBe(1);
  });
});

describe("чьи записи видны в общей аудитории (решение владельца 2026-12-23)", () => {
  const colleagueUser = { sub: COLLEAGUE, schoolId: SCHOOL, role: "teacher" as const };
  const mine = row({ id: "mine", status: "ready", startedBy: TEACHER });
  const theirs = row({ id: "theirs", status: "ready", startedBy: COLLEAGUE });
  const adminsOwn = row({ id: "admins", status: "ready", startedBy: OTHER });

  beforeEach(() => {
    repoMock.listRecordingsForLesson.mockResolvedValue([mine, theirs, adminsOwn]);
    lessonsMock.getLessonTitles.mockResolvedValue(new Map([[LESSON, { title: "8Б" }]]));
    usersMock.getUserNames.mockResolvedValue(
      new Map([
        [TEACHER, { fullName: "Первый" }],
        [COLLEAGUE, { fullName: "Второй" }],
        [OTHER, { fullName: "Админ" }],
      ]),
    );
  });

  const ids = async (user: AccessTokenPayload) =>
    (await service.getLessonRecordings(user, LESSON)).recordings.map((r) => r.id);

  it("учитель видит только начатые им, администратор — все", async () => {
    expect(await ids(teacherUser)).toEqual(["mine"]);
    expect(await ids(colleagueUser)).toEqual(["theirs"]);
    expect(await ids(adminUser)).toEqual(["mine", "theirs", "admins"]);
  });

  it("внешнему участнику с правами учителя архив основного учителя не отдаётся", async () => {
    expect(await ids({ ...teacherUser, lessonScope: LESSON })).toEqual([]);
  });

  it("идущую запись коллеги учитель видит и может остановить, но ссылки на файл не получает", async () => {
    const live = row({ id: "live", status: "recording", startedBy: COLLEAGUE });
    repoMock.listRecordingsForLesson.mockResolvedValue([live]);
    repoMock.findRecordingById.mockResolvedValue(live);
    const res = await service.getLessonRecordings(teacherUser, LESSON);
    expect(res.active?.id).toBe("live");
    expect(res.recordings).toEqual([]);
    await expect(service.stopLessonRecording(teacherUser, LESSON, "live")).resolves.not.toHaveProperty("url");
    expect(egressMock.stopRecording).toHaveBeenCalled();
  });

  it("запись заводится на того, кто её начал, а не на основного учителя", async () => {
    await service.startLessonRecording(colleagueUser, LESSON);
    expect(repoMock.insertRecording).toHaveBeenCalledWith(expect.objectContaining({ startedBy: COLLEAGUE }));
  });

  it("кабинет: запрос строго по самому учителю, без проверки закрепления за аудиторией", async () => {
    repoMock.listRecordingsStartedBy.mockResolvedValue([theirs]);
    const { items } = await service.listMyRecordings(colleagueUser);
    expect(repoMock.listRecordingsStartedBy).toHaveBeenCalledWith(COLLEAGUE, SCHOOL);
    expect(items).toEqual([expect.objectContaining({ id: "theirs", lessonTitle: "8Б", teacherName: "Второй" })]);
    expect(lessonsMock.getLesson).not.toHaveBeenCalled();
  });

  it("кабинет закрыт ученику и внешнему участнику", async () => {
    await expect(service.listMyRecordings(studentUser)).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.listMyRecordings({ ...teacherUser, lessonScope: LESSON })).rejects.toMatchObject({ statusCode: 403 });
  });

  it("архив: поиск идёт по урокам и по людям, статус уходит в запрос", async () => {
    lessonsMock.findLessonIdsByTitle.mockResolvedValue([LESSON]);
    usersMock.findMemberIdsByName.mockResolvedValue([COLLEAGUE]);
    repoMock.listRecordingsForSchool.mockResolvedValue({ rows: [theirs], total: 1 });
    const res = await service.listAllRecordings(adminUser, { page: 2, pageSize: 20, q: "8Б", status: "ready" });
    expect(lessonsMock.findLessonIdsByTitle).toHaveBeenCalledWith(SCHOOL, "8Б");
    expect(repoMock.listRecordingsForSchool).toHaveBeenCalledWith(SCHOOL, {
      limit: 20,
      offset: 20,
      statuses: ["ready"],
      match: { lessonIds: [LESSON], userIds: [COLLEAGUE] },
    });
    expect(res.total).toBe(1);
  });

  it("у администратора запись подписана тем, кто её начал", async () => {
    repoMock.listRecordingsForSchool.mockResolvedValue({ rows: [theirs, mine], total: 2 });
    const { items } = await service.listAllRecordings(adminUser, { page: 1, pageSize: 20 });
    expect(items.map((i) => i.teacherName)).toEqual(["Второй", "Первый"]);
  });
});
