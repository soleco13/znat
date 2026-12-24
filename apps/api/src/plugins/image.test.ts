import { describe, expect, it } from "vitest";
import { processUploadedImage, sharp } from "./image.js";

const blank = () => sharp({ create: { width: 8, height: 8, channels: 3, background: "#c00" } });
const decode = (buffer: Buffer) => processUploadedImage(() => sharp(buffer).webp().toBuffer());

describe("plugins/image", () => {
  it.each(["png", "jpeg", "webp"] as const)("принимает %s", async (format) => {
    const out = await decode(await blank().toFormat(format).toBuffer());
    expect((await sharp(out).metadata()).format).toBe("webp");
  });

  it.each(["avif", "tiff", "gif"] as const)("не декодирует %s, каким бы типом его ни назвали", async (format) => {
    const buffer = await blank().toFormat(format).toBuffer();
    await expect(decode(buffer)).rejects.toMatchObject({ statusCode: 400, code: "invalid_image" });
  });

  it("не декодирует SVG", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>');
    await expect(decode(svg)).rejects.toMatchObject({ statusCode: 400 });
  });
});
