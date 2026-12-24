import { Readable } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";

const jobs = vi.hoisted(() => ({ runChatFileJob: vi.fn() }));
const storage = vi.hoisted(() => ({
  uploadFile: vi.fn(),
  deleteFile: vi.fn().mockResolvedValue(undefined),
  newFileKey: vi.fn(() => "school/clean.jpg"),
  statFile: vi.fn(),
  getSignedFileUrl: (key: string) => `/files/${key}?sig=x`,
}));
const repo = vi.hoisted(() => ({
  insertChatFile: vi.fn(),
  findUnsentChatFile: vi.fn(),
  findSentChatFile: vi.fn(),
  listOrphanChatFiles: vi.fn(),
  listExpiredChatFiles: vi.fn(),
  deleteChatFile: vi.fn(),
  markChatFileRemoved: vi.fn(),
}));
vi.mock("../jobs/service.js", () => jobs);
vi.mock("../storage/service.js", () => storage);
vi.mock("./repo.js", () => repo);

const chatFiles = await import("./chat-files.js");

const upload = (over: Partial<Parameters<typeof chatFiles.acceptUpload>[0]> = {}) =>
  chatFiles.acceptUpload({
    schoolId: "school",
    lessonId: "lesson",
    uploaderId: "me",
    stream: Readable.from(["x"]),
    mimeType: "image/png",
    filename: "Тетрадь.png",
    ...over,
  });

beforeEach(() => {
  vi.clearAllMocks();
  storage.uploadFile.mockResolvedValue({ storageKey: "school/raw.bin", sizeBytes: 1000 });
  repo.insertChatFile.mockImplementation(async (v: object) => ({ id: "f1", removedAt: null, createdAt: new Date(), ...v }));
});

describe("файлы чата", () => {
  it("фото: классу достаётся пересобранный файл, исходник удаляется", async () => {
    jobs.runChatFileJob.mockResolvedValue({ sizeBytes: 500, width: 800, height: 600 });
    const file = await upload();
    expect(storage.uploadFile.mock.calls[0]![0].suggestedName).toBe("chat.bin");
    expect(file).toMatchObject({ kind: "photo", name: "Тетрадь.jpg", sizeBytes: 500, width: 800, url: "/files/school/clean.jpg?sig=x", previewUrl: "/files/school/clean-s.jpg?sig=x" });
    expect(storage.deleteFile.mock.calls).toEqual([["school/raw.bin"]]);
  });

  it.each([
    ["virus", 422, "chat_file_rejected"],
    ["password", 422, "chat_file_rejected"],
    ["Job wait timed out", 503, "chat_file_unavailable"],
  ])("проверка не прошла (%s): файла нет ни в базе, ни на диске", async (message, statusCode, code) => {
    storage.uploadFile.mockResolvedValue({ storageKey: "school/doc.pdf", sizeBytes: 1000 });
    jobs.runChatFileJob.mockRejectedValue(new Error(message));
    await expect(upload({ mimeType: "application/pdf", filename: "a.pdf" })).rejects.toMatchObject({ statusCode, code });
    expect(repo.insertChatFile).not.toHaveBeenCalled();
    expect(storage.deleteFile).toHaveBeenCalledWith("school/doc.pdf");
  });

  it.each(["image/svg+xml", "text/html", "application/zip", "application/x-msdownload", "image/gif"])("%s не принимается и на диск не пишется", async (mimeType) => {
    await expect(upload({ mimeType })).rejects.toMatchObject({ statusCode: 400 });
    expect(storage.uploadFile).not.toHaveBeenCalled();
  });

  it("фото больше предела не обрабатывается", async () => {
    storage.uploadFile.mockResolvedValue({ storageKey: "school/raw.bin", sizeBytes: 11 * 1024 * 1024 });
    await expect(upload()).rejects.toMatchObject({ statusCode: 413 });
    expect(jobs.runChatFileJob).not.toHaveBeenCalled();
    expect(storage.deleteFile).toHaveBeenCalledWith("school/raw.bin");
  });

  it("имя: без пути, скрытых символов и чужого расширения", () => {
    expect(chatFiles.safeFileName("../../etc/passwd", "pdf")).toBe("passwd.pdf");
    expect(chatFiles.safeFileName("C:\\x\\отчёт\u202Efdp.exe", "pdf")).toBe("отчётfdp.pdf");
    expect(chatFiles.safeFileName("\u0000.png", "photo")).toBe("Фото.jpg");
    expect(chatFiles.safeFileName("а".repeat(500) + ".pdf", "pdf")).toHaveLength(104);
  });

  it("страница PDF рисуется один раз, чужая и несуществующая — 404", async () => {
    repo.findSentChatFile.mockResolvedValue({ id: "f1", kind: "pdf", storageKey: "school/doc.pdf", pages: 3, removedAt: null });
    storage.statFile.mockResolvedValueOnce(null).mockResolvedValueOnce({ sizeBytes: 5 });
    jobs.runChatFileJob.mockResolvedValue({});
    expect(await chatFiles.getPage("lesson", "f1", 2)).toEqual({ url: "/files/school/doc-p2.jpg?sig=x" });
    await chatFiles.getPage("lesson", "f1", 2);
    expect(jobs.runChatFileJob).toHaveBeenCalledTimes(1);
    await expect(chatFiles.getPage("lesson", "f1", 4)).rejects.toMatchObject({ statusCode: 404 });
    repo.findSentChatFile.mockResolvedValue(null);
    await expect(chatFiles.getPage("other", "f1", 1)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("зачистка: ненужные файлы — целиком, по сроку — только с диска", async () => {
    const pdf = { id: "a", kind: "pdf", storageKey: "school/a.pdf", pages: 2, removedAt: null };
    const photo = { id: "b", kind: "photo", storageKey: "school/b.jpg", pages: null, removedAt: null };
    repo.listOrphanChatFiles.mockResolvedValue([pdf]);
    repo.listExpiredChatFiles.mockResolvedValue([photo]);
    expect(await chatFiles.sweepOnce()).toBe(2);
    expect(storage.deleteFile.mock.calls.flat()).toEqual(["school/a.pdf", "school/a-p1.jpg", "school/a-p2.jpg", "school/b.jpg", "school/b-s.jpg"]);
    expect(repo.deleteChatFile.mock.calls).toEqual([["a"]]);
    expect(repo.markChatFileRemoved.mock.calls[0]![0]).toBe("b");
  });
});
