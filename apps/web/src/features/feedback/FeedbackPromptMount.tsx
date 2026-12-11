import { useEffect, useState } from "react";
import { feedbackPromptResponseSchema, type FeedbackPrompt } from "@school/shared";
import { apiFetch } from "@/shared/api-client";
import { FeedbackPromptDialog, type FeedbackAnswer } from "./FeedbackPromptDialog.js";

/**
 * Разовое окно «Как вам Матис?» в кабинете учителя. Кому его показать, решает
 * сервер (`GET /feedback-prompt`); любой ответ или закрытие уходит на сервер,
 * и окно больше не появляется. Ничего не храним в браузере (CLAUDE.md).
 */
export function FeedbackPromptMount() {
  const [prompt, setPrompt] = useState<FeedbackPrompt | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // Небольшая пауза: окно появляется после того, как кабинет отрисовался.
    const timer = window.setTimeout(() => {
      apiFetch<unknown>("/feedback-prompt")
        .then((raw) => {
          const parsed = feedbackPromptResponseSchema.safeParse(raw);
          if (cancelled || !parsed.success || !parsed.data.prompt) return;
          setPrompt(parsed.data.prompt);
          setOpen(true);
        })
        .catch(() => {
          /* окно необязательное: без ответа сервера просто не показываем */
        });
    }, 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  const answer = async (a: FeedbackAnswer) => {
    try {
      await apiFetch("/feedback-prompt/answer", { method: "POST", body: JSON.stringify(a) });
    } catch {
      /* не дошло — окно покажется при следующем входе, человек не теряет ответ навсегда */
    }
  };

  if (!prompt) return null;
  return <FeedbackPromptDialog prompt={prompt} open={open} onAnswer={answer} onClose={() => setOpen(false)} />;
}
