import type { FastifyInstance } from "fastify";
import { canvasImageUploadResponseSchema } from "@school/shared";
import { setLogContext } from "../../plugins/logger.js";
import { UPLOAD_LIMITS, withBufferedUpload } from "../../plugins/uploads.js";
import { GUEST_COOKIE_NAME } from "../guests/service.js";
import { assertCanDrawForLesson, guestCanvasImageUploader } from "./hocuspocus.js";
import { uploadCanvasImage } from "./images.js";

/** Э3.10: загрузка изображений на доску урока. Монтируется под /api/v1 (см. server.ts), как и остальные lessons-роуты. */
export default async function canvasRoutes(app: FastifyInstance) {
  app.post<{ Params: { id: string } }>("/lessons/:id/canvas-images", async (request, reply) => {
    const lessonId = request.params.id;
    // Гость-ученик с правом рисовать (без access-токена, по куке урока).
    const guestToken = request.headers.authorization?.startsWith("Bearer ")
      ? undefined
      : request.cookies?.[GUEST_COOKIE_NAME];
    const guest = guestToken ? await guestCanvasImageUploader(guestToken, lessonId) : null;

    let schoolId: string;
    if (guest) {
      setLogContext({ participantId: guest.participantId, schoolId: guest.schoolId, lessonId });
      schoolId = guest.schoolId;
    } else {
      await app.authenticate(request, reply);
      await assertCanDrawForLesson(request.user, lessonId);
      schoolId = request.user.schoolId;
    }

    const result = await withBufferedUpload(request, UPLOAD_LIMITS.canvasImage, (file) =>
      uploadCanvasImage({ buffer: file.buffer, mimeType: file.mimetype, schoolId }),
    );
    return reply.send(canvasImageUploadResponseSchema.parse(result));
  });
}
