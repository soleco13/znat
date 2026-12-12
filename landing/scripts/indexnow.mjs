/**
 * IndexNow: сообщить Яндексу и Bing
 * об изменившихся страницах. Запускать ПОСЛЕ выкатки, только для страниц, где
 * поменялся текст. Протокол: https://www.indexnow.org/documentation
 *
 *   node scripts/indexnow.mjs https://matis-edu.ru /doska /pricing
 *
 * Без путей отправляет все адреса из sitemap.xml. Ключ — файл
 * public/<ключ>.txt, он открыт по протоколу и секретом не является.
 */
import { readdirSync } from "node:fs";

const [site, ...paths] = process.argv.slice(2);
if (!site) throw new Error("Первый аргумент — адрес сайта");
const key = readdirSync(new URL("../public/", import.meta.url))
  .map((f) => /^([0-9a-f]{32})\.txt$/.exec(f)?.[1])
  .find(Boolean);
if (!key) throw new Error("Нет public/<ключ>.txt");

const served = await fetch(`${site}/${key}.txt`).then((r) => r.text());
if (served.trim() !== key) throw new Error("Ключ не открывается на сайте — проверьте Caddyfile");

const urlList = paths.length
  ? paths.map((p) => site + p)
  : [...(await fetch(`${site}/sitemap.xml`).then((r) => r.text())).matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);

for (const host of ["yandex.com", "www.bing.com"]) {
  const res = await fetch(`https://${host}/indexnow`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ host: new URL(site).host, key, keyLocation: `${site}/${key}.txt`, urlList }),
  });
  console.log(host, res.status, (await res.text()).slice(0, 200), `адресов: ${urlList.length}`);
}
