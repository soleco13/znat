import { ArrowRight } from "lucide-react";

import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { Reveal } from "@/components/Reveal";
import { useMedia } from "@/hooks/useMedia";
import { DESKTOP_H, DESKTOP_W, FitBox, PHONE_H, PHONE_W, PhoneWindow, RoomWindow } from "@/lesson/RoomWindow";
import { Layout } from "@/site/Layout";
import { APP, ARTICLES } from "@/lib/site";
import { PLANS, rub } from "@/lib/plans";

/**
 * Онлайн-доска (/doska) — под запросы «онлайн доска для репетитора», «доска
 * онлайн для уроков» (docs/seo/02-demand-map.md) и вопросы, с которыми
 * репетиторы приходят из ChatGPT: сколько стоит, нужна ли регистрация, чем
 * заменить Zoom с отдельной доской (docs/seo/08-geo-aeo-strategy.md). Условия
 * стоят в начале прямым текстом. Только то, что есть в уроке:
 * apps/web/src/features/canvas (листы, фоны, слайды, фото, права).
 */
export function DoskaPage() {
  return (
    <Layout page="doska">
      <Hero />
      <Board />
      <Terms />
      <OneTab />
      <Tools />
      <Steps />
      <Subjects />
      <Questions />
      <Closing />
    </Layout>
  );
}

const link =
  "font-semibold text-foreground underline decoration-border decoration-2 underline-offset-4 transition-colors hover:decoration-primary";

const START = PLANS.find((p) => p.id === "start")!;
const TUTOR = PLANS.find((p) => p.id === "tutor")!;

function Hero() {
  return (
    <section className="pb-14 pt-12 sm:pb-20 sm:pt-20">
      <div className="container-l">
        <div className="hero-in max-w-[760px]">
          <h1 className="text-hero text-foreground"><span className="whitespace-nowrap">Онлайн-доска</span> для репетитора с&nbsp;видеосвязью</h1>
          <p className="mt-6 max-w-[40em] text-body text-text-2 sm:text-lead">
            Матис — сервис для онлайн-уроков, в котором доска и видеозвонок открыты в одной вкладке браузера. Ученик
            переходит по ссылке, вводит имя и рисует вместе с вами.
          </p>
          <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-6">
            <a data-umami-event="Начать бесплатно" data-umami-event-place="доска, первый экран" href={APP.register} className={cn(buttonVariants({ size: "cta" }), "group")}>
              Начать бесплатно
              <ArrowRight className="transition-transform duration-150 group-hover:translate-x-0.5" aria-hidden />
            </a>
            <a href="/pricing" className={cn(buttonVariants({ variant: "quiet", size: "cta" }), "self-start px-0 sm:self-auto")}>
              Тарифы
            </a>
          </div>
          <p className="mt-6 max-w-[44em] text-small text-text-3">
            Бесплатно и без срока — до {START.studentsPerLesson} учеников в уроке. Ученику не нужны регистрация и
            установка.
          </p>
        </div>
      </div>
    </section>
  );
}

/** Та же доска, что в уроке, — копия интерфейса (src/lesson/*), сцена «Доска». */
function Board() {
  const desktop = useMedia("(min-width: 768px)", true);
  return (
    <section aria-label="Доска в уроке" className="border-t border-border bg-card py-14 sm:py-20">
      <div className="container-l">
        <div className="overflow-hidden rounded-lg border border-border bg-background shadow-md" aria-hidden data-nosnippet>
          {desktop ? (
            <FitBox width={DESKTOP_W} height={DESKTOP_H} maxScale={1}>
              <RoomWindow scene="board" />
            </FitBox>
          ) : (
            <FitBox width={PHONE_W} height={PHONE_H}>
              <PhoneWindow scene="board" />
            </FitBox>
          )}
        </div>
        <p className="mt-5 max-w-[60ch] text-small text-text-2">
          Интерфейс урока без монтажа: видео учеников сбоку, доска в центре, инструменты слева.
        </p>
      </div>
    </section>
  );
}

const TERMS: { label: string; start: string; tutor: string }[] = [
  { label: "Цена", start: "0 ₽, без срока", tutor: `${rub(TUTOR.monthly)} в месяц` },
  { label: "Учеников в уроке", start: `до ${START.studentsPerLesson}`, tutor: `до ${TUTOR.studentsPerLesson}` },
  { label: "Длительность урока", start: "без ограничений", tutor: "без ограничений" },
  { label: "Доска и видеосвязь", start: "есть", tutor: "есть" },
  { label: "Слайды из PDF и PowerPoint", start: "есть", tutor: "есть" },
  { label: "Показ экрана", start: "есть", tutor: "есть" },
  { label: "Запись уроков", start: "нет", tutor: `${TUTOR.recordingHours} ч в месяц, хранится ${TUTOR.retentionDays} дней` },
];

const th = "py-3 pr-4 align-bottom font-bold text-foreground";
const td = "py-4 pr-4 text-text-2";

/** Условия — сразу после показа доски: за ними приходят из поиска и ИИ-ответов. */
function Terms() {
  return (
    <section aria-labelledby="terms-title" className="py-20 sm:py-28">
      <div className="container-l grid gap-10 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-20">
        <div>
          <h2 id="terms-title" className="max-w-[14ch] text-h2 text-foreground">
            Что можно бесплатно
          </h2>
          <p className="mt-5 max-w-[40ch] text-body text-text-2">
            Доска на бесплатном тарифе та же, что на платном. Платят за большую группу и запись уроков. Ученики не платят
            никогда.
          </p>
        </div>
        <div>
          <table className="w-full border-collapse text-left text-small">
            <caption className="sr-only">Условия тарифов «Старт» и «Репетитор»</caption>
            <thead>
              <tr className="border-b border-foreground">
                <th scope="col" className={th}>
                  <span className="sr-only">Условие</span>
                </th>
                <th scope="col" className={th}>
                  «Старт»
                </th>
                <th scope="col" className={th}>
                  «Репетитор»
                </th>
              </tr>
            </thead>
            <tbody>
              {TERMS.map((r) => (
                <tr key={r.label} className="border-b border-border align-top">
                  <th scope="row" className="py-4 pr-4 font-semibold text-foreground">
                    {r.label}
                  </th>
                  <td className={td}>{r.start}</td>
                  <td className={td}>{r.tutor}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <a href="/pricing" className={cn(link, "mt-6 inline-block text-small")}>
            Сравнить тарифы
          </a>
        </div>
      </div>
    </section>
  );
}

const ONE_TAB = [
  { label: "Ссылки для ученика", apart: "две: на звонок и на доску", matis: "одна" },
  { label: "На телефоне ученика", apart: "видно либо вас, либо доску", matis: "доска и видео на одном экране" },
  { label: "Материалы", apart: "файл в чате или показ экрана", matis: "страница PDF лежит на доске, на ней можно писать" },
  { label: "Кто рисует", apart: "настраивается в отдельной доске", matis: "разрешаете прямо в уроке: всем или одному" },
];

/** «Чем заменить Zoom и отдельную доску» — прямой ответ на вопрос репетитора. */
function OneTab() {
  return (
    <section aria-labelledby="onetab-title" className="border-t border-border bg-card py-20 sm:py-28">
      <div className="container-l">
        <h2 id="onetab-title" className="max-w-[20ch] text-h2 text-foreground">
          Вместо Zoom и&nbsp;отдельной доски
        </h2>
        <p className="mt-5 max-w-[60ch] text-body text-text-2">
          Если вы созваниваетесь в Zoom или Телемосте, а пишете на доске в соседней вкладке, Матис заменит оба сервиса.
        </p>
        <table className="mt-10 w-full max-w-[920px] border-collapse text-left text-small">
          <caption className="sr-only">Звонок с отдельной доской и урок в Матисе</caption>
          <thead>
            <tr className="border-b border-foreground">
              <th scope="col" className={th}>
                <span className="sr-only">Что сравниваем</span>
              </th>
              <th scope="col" className={th}>
                Звонок и отдельная доска
              </th>
              <th scope="col" className={th}>
                Матис
              </th>
            </tr>
          </thead>
          <tbody>
            {ONE_TAB.map((r) => (
              <tr key={r.label} className="border-b border-border align-top">
                <th scope="row" className="py-4 pr-4 font-semibold text-foreground">
                  {r.label}
                </th>
                <td className={td}>{r.apart}</td>
                <td className="py-4 text-foreground">{r.matis}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-6 max-w-[60ch] text-small text-text-2">
          Нужно бесконечное поле с шаблонами для командных схем? Его в Матисе нет, посмотрите другие доски в{" "}
          <a href="/blog/onlajn-doski-dlya-repetitora" className={link}>
            сравнении онлайн-досок
          </a>
          .
        </p>
      </div>
    </section>
  );
}

const TOOLS = [
  {
    title: "Несколько листов",
    text: "Новый лист — для новой задачи. Прошлые остаются рядом. Доска сохраняется в уроке: откроете его в следующий раз — листы на месте.",
  },
  {
    title: "Клетка, линейка, координаты, ноты",
    text: "Фон выбирается для каждого листа: пустой, в клетку, в линейку, координатная плоскость или нотный стан.",
  },
  {
    title: "Слайды из PDF и PowerPoint",
    text: "Загрузите презентацию или PDF — каждый слайд станет листом доски, и на нём можно рисовать. По слайдам работает поиск.",
  },
  {
    title: "Фото на доску",
    text: "Снимок страницы учебника или тетради ученика ложится на лист. Подходят PNG, JPEG и WebP.",
  },
  {
    title: "Карандаш, фигуры, текст",
    text: "Линии, стрелки, прямоугольники, эллипсы, текст, ластик. Ошибку можно отменить, лист — сдвинуть рукой.",
  },
  {
    title: "Рисует тот, кому вы разрешили",
    text: "Сначала рисует только учитель. Одной кнопкой откройте доску всем или ученику, который решает.",
  },
  {
    title: "Ученик видит тот же лист",
    text: "В меню доски есть режим «Следовать за учителем»: вы переходите на другой лист, и у ученика открывается он же.",
  },
];

function Tools() {
  return (
    <section aria-labelledby="tools-title" className="py-20 sm:py-28">
      <div className="container-l grid gap-12 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-20">
        <h2 id="tools-title" className="max-w-[14ch] text-h2 text-foreground lg:sticky lg:top-28 lg:self-start">
          Что есть на&nbsp;доске
        </h2>
        <ul className="border-t border-foreground">
          {TOOLS.map((t, i) => (
            <Reveal as="li" key={t.title} delay={i * 60} className="grid gap-3 border-b border-border py-8 sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] sm:gap-10">
              <h3 className="text-[22px] font-bold leading-tight tracking-[-0.02em] text-foreground">{t.title}</h3>
              <p className="text-body text-text-2">{t.text}</p>
            </Reveal>
          ))}
        </ul>
      </div>
    </section>
  );
}

const STEPS = [
  { title: "Зарегистрируйтесь", text: "Нужны почта и пара минут. Регистрируется только учитель." },
  { title: "Загрузите материал", text: "Страница учебника, карточка или презентация: PDF, PowerPoint, фото. Можно начать и с чистого листа." },
  { title: "Отправьте ученику ссылку", text: "Он откроет её в браузере, введёт имя, проверит камеру и микрофон и увидит вас и доску." },
];

function Steps() {
  return (
    <section aria-labelledby="steps-title" className="border-t border-border bg-card py-20 sm:py-28">
      <div className="container-l">
        <h2 id="steps-title" className="text-h2 text-foreground">
          Как начать урок
        </h2>
        <ol className="mt-12 grid gap-10 md:grid-cols-3 md:gap-16">
          {STEPS.map((st) => (
            <li key={st.title}>
              <h3 className="text-[22px] font-bold leading-tight tracking-[-0.02em] text-foreground">{st.title}</h3>
              <p className="mt-3 max-w-[40ch] text-body text-text-2">{st.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

const SUBJECTS = [
  { title: "Математика и физика", href: "/blog/onlajn-uroki-po-matematike", more: "Как построить урок математики", text: "Клетка для вычислений, координатная плоскость для графиков, фото задачи из учебника." },
  { title: "Языки", href: "/blog/onlajn-uroki-anglijskogo", more: "Как построить урок английского", text: "Лист в линейку для письма, слайды с упражнениями из PowerPoint, текст прямо на слайде." },
  { title: "Музыка", text: "Нотный стан как фон листа: ноты, пометки и разбор фразы рисуются прямо поверх линеек." },
];

function Subjects() {
  return (
    <section aria-labelledby="subjects-title" className="py-20 sm:py-28">
      <div className="container-l">
        <h2 id="subjects-title" className="text-h2 text-foreground">
          Для каких предметов
        </h2>
        <ul className="mt-12 grid gap-x-16 gap-y-10 border-t border-border pt-10 md:grid-cols-3">
          {SUBJECTS.map((s) => (
            <li key={s.title} className="max-w-[34ch]">
              <h3 className="text-[22px] font-bold leading-tight tracking-[-0.02em] text-foreground">{s.title}</h3>
              <p className="mt-3 text-body text-text-2">{s.text}</p>
              {s.href ? (
                <a href={s.href} className={cn(link, "mt-3 block w-fit text-small")}>
                  {s.more}
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Questions() {
  const guide = ARTICLES.find((a) => a.id === "guide")!;
  const items = [
    {
      q: "Нужно ли ученику регистрироваться?",
      a: <>Нет. Ученик открывает ссылку на урок, вводит имя и сразу видит доску. Аккаунт и установка не нужны.</>,
    },
    {
      q: "Работает ли доска в России без VPN?",
      a: <>Да. Доска и видеосвязь работают в обычном браузере без VPN. Аккаунты Zoom или Miro не нужны.</>,
    },
    {
      q: "Сохраняется ли доска после урока?",
      a: <>Да. Листы остаются в уроке: откройте его снова и продолжайте с того же места.</>,
    },
    {
      q: "Работает ли доска на планшете и телефоне?",
      a: <>Да, урок открывается в браузере на компьютере, планшете и телефоне. На телефоне инструменты собраны в панель сбоку.</>,
    },
    {
      q: "Нужен ли графический планшет?",
      a: <>Для математики и физики желателен: формулы мышью писать медленно. Хватит самого простого, без экрана. Для языков достаточно клавиатуры.</>,
    },
    {
      q: "Можно ли вести группу?",
      a: (
        <>
          Да. На бесплатном тарифе в уроке до {START.studentsPerLesson} учеников, на «Репетиторе» — до{" "}
          {TUTOR.studentsPerLesson}.
        </>
      ),
    },
    {
      q: "Как подготовить первый онлайн-урок?",
      a: (
        <>
          Собрали советы о технике, материалах и первом занятии в статье{" "}
          <a href={guide.href} className={link}>
            «{guide.label}»
          </a>
          .
        </>
      ),
    },
  ];
  return (
    <section aria-labelledby="faq-title" className="border-t border-border pb-20 pt-20 sm:pb-28 sm:pt-28">
      <div className="container-l">
        <h2 id="faq-title" className="text-h2 text-foreground">
          Частые вопросы
        </h2>
        <div className="mt-12 max-w-[760px] border-t border-foreground">
          {items.map((n) => (
            <div key={n.q} className="grid gap-2 border-b border-border py-7 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] md:gap-10">
              <h3 className="font-bold text-foreground">{n.q}</h3>
              <p className="text-small text-text-2">{n.a}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Closing() {
  return (
    <section aria-labelledby="closing-title" className="border-t border-border bg-card py-20 sm:py-28">
      <div className="container-l flex flex-col gap-10 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-[620px]">
          <h2 id="closing-title" className="text-h2 text-foreground">
            Попробуйте доску на&nbsp;следующем уроке
          </h2>
          <p className="mt-5 text-body text-text-2">
            Регистрация — пара минут. Затем отправьте ученику постоянную ссылку на урок.
          </p>
        </div>
        <a data-umami-event="Начать бесплатно" data-umami-event-place="доска, конец" href={APP.register} className={cn(buttonVariants({ size: "cta" }), "shrink-0 self-start lg:self-auto")}>
          Начать бесплатно
        </a>
      </div>
    </section>
  );
}
