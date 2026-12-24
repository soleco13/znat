import { emailSchema } from "@school/shared";

/** Отдельным куском: библиотека схем весит больше самой страницы входа, а нужна только при отправке. */
export const checkEmail = (email: string) => emailSchema.safeParse(email);
