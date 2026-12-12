/**
 * Тексты разового окна «Как вам Матис?» (декабрь 2026). Окно получают только
 * люди, которым 07.12 ушли письма с просьбой об отзыве: почту не читают,
 * поэтому спрашиваем ещё раз — при входе в кабинет, один раз.
 *
 * Вариант и факты (сколько учеников, есть ли подарок) приходят с сервера —
 * здесь только слова.
 */

import type { FeedbackPrompt } from "@school/shared";

export type { FeedbackPrompt, FeedbackVariant } from "@school/shared";

export interface FeedbackCopy {
  /** Заголовок в две строки, как имя в «Личном кабинете»: обращение тёмным, вопрос — серым. */
  title: string;
  question: string;
  /** Подарок за ответ: крупно и мелко. */
  giftTitle: string;
  giftNote: string;
  lead: string;
  /** Быстрые ответы на шаге отзыва — по желанию, можно несколько. */
  reviewChips: string[];
  reviewPlaceholder: string;
}

export const LEAVING_CHIPS = [
  "Не хватило функций",
  "Неудобно пользоваться",
  "Дорого",
  "Пользуюсь другой платформой",
  "Сейчас нет учеников",
];

function students(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} учеником`;
  return `${n} учениками`;
}

export function feedbackCopy(prompt: FeedbackPrompt): FeedbackCopy {
  const name = prompt.firstName;
  const gift =
    prompt.variant === "tried_gifted"
      ? { giftTitle: "Ещё месяц «Репетитора»", giftNote: "Продлим бесплатно за любой ответ" }
      : { giftTitle: "Месяц «Репетитора»", giftNote: "Бесплатно за любой ответ" };
  switch (prompt.variant) {
    case "active":
      return {
        title: `${name},`,
        question: "как вам Матис?",
        ...gift,
        lead: `Вы уже провели уроки с ${students(prompt.students ?? 0)} — спасибо, что выбрали нас. Расскажите, что мешает и чего не хватает: это поправим первым.`,
        reviewChips: ["Доска", "Видео и звук", "Задания", "Запись уроков", "Вход учеников"],
        reviewPlaceholder: "Что нравится, что раздражает, что приходится делать в обход?",
      };
    case "active_payment":
      return {
        title: `${name},`,
        question: "как вам Матис?",
        ...gift,
        lead: `Вы уже провели уроки с ${students(prompt.students ?? 0)} и заглядывали в оплату «Репетитора». Расскажите, что нравится, а что мешает, — в том числе с оплатой.`,
        reviewChips: ["Доска", "Видео и звук", "Задания", "Оплата", "Цена"],
        reviewPlaceholder: "Что нравится, что мешает, что остановило с оплатой?",
      };
    case "payment":
      return {
        title: `${name},`,
        question: "что помешало с оплатой?",
        ...gift,
        lead: "Вы открывали оплату тарифа «Репетитор», но не завершили. Подскажите, что пошло не так, — это займёт минуту.",
        reviewChips: ["Дорого", "Неудобная оплата", "Непонятно, что входит", "Ещё присматриваюсь"],
        reviewPlaceholder: "Что было непонятно или неудобно?",
      };
    case "tried":
    case "tried_gifted":
      return {
        title: `${name},`,
        question: "чего не хватило?",
        ...gift,
        lead: prompt.students
          ? "Вы провели в Матисе урок, но потом не возвращались. Расскажите, что пошло не так, — так мы поймём, что исправить."
          : "Вы заглядывали в Матис, но уроков пока не было. Расскажите почему — так мы поймём, что исправить.",
        reviewChips: ["Не разобрался(ась)", "Не хватило функций", "Не было времени", "Нет учеников"],
        reviewPlaceholder: "Что помешало начать? Чего не хватило?",
      };
    case "gift_recording":
      return {
        title: `${name},`,
        question: "спасибо, что вы с нами!",
        giftTitle: "Месяц «Репетитора»",
        giftNote: "Уже включён, карта не нужна",
        lead: "Вы недавно в Матисе, а уже ведёте урок за уроком. Нам очень приятно! В благодарность дарим вам запись занятий.",
        reviewChips: [],
        reviewPlaceholder: "",
      };
  }
}
