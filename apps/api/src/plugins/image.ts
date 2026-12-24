import sharp from "sharp";
import { AppError } from "./errors.js";

/**
 * Единственный вход в sharp для загруженных людьми картинок. Тип, который
 * прислал браузер, ничего не доказывает: под видом PNG можно отдать AVIF, TIFF
 * или SVG, и sharp выберет декодер по содержимому. Поэтому запрещены все
 * декодеры, кроме трёх нужных: уязвимости остальных (GHSA-f88m-g3jw-g9cj,
 * GHSA-rgj7-g3m4-5g8c) до нас не доходят. Настройка sharp общая на процесс.
 */
sharp.block({ operation: ["VipsForeignLoad"] });
sharp.unblock({
  operation: ["VipsForeignLoadJpegBuffer", "VipsForeignLoadPngBuffer", "VipsForeignLoadWebpBuffer"],
});

export { sharp };

/** Обработка загруженной картинки: чужой формат или битый файл — ответ 400, а не 500. */
export async function processUploadedImage<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch {
    throw new AppError(400, "invalid_image", "Не удалось прочитать картинку. Подойдут PNG, JPEG и WebP");
  }
}
