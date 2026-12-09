#!/usr/bin/env node
// Сравнение экрана приложения с эталоном из design/reference-html.
//
// Установка (один раз, в корне репозитория):
//   pnpm add -D -w playwright pixelmatch pngjs && pnpm exec playwright install chromium
//
// Запуск:
//   node docs/design-v2/design/tools/visual-diff.mjs \
//     --ref docs/design-v2/design/reference-html/01-today.html \
//     --url "http://localhost:5173/backoffice?fixture=demo" \
//     --out docs/design-v2/report/01-today \
//     [--storage-state auth.json] [--steps "hover:.a;click:.b"] [--threshold 2] [--ignore 760,40,360,220]
//
// Что делает: открывает эталон и приложение в Chromium 1440×900, останавливает все
// анимации в конечном состоянии, снимает оба экрана, считает долю отличающихся
// пикселей и сравнивает видимые тексты. Пишет в --out:
//   ref.png, actual.png, diff.png (красным — отличия), side.png (эталон | результат),
//   result.json { mismatchPct, missingTexts, extraTexts, pass }.
// Код выхода 0 — совпало (mismatchPct ≤ threshold и все тексты эталона на месте), иначе 1.

import { chromium } from 'playwright';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]);
    return acc;
  }, []),
);
if (!args.ref || !args.url || !args.out) {
  console.error('нужны --ref <html> --url <адрес экрана> --out <папка>');
  process.exit(2);
}
const W = Number(args.width || 1440), H = Number(args.height || 900);
const threshold = Number(args.threshold ?? 2); // % пикселей
const ignore = (args.ignore ? String(args.ignore).split(';') : []).map((r) => r.split(',').map(Number));
fs.mkdirSync(args.out, { recursive: true });

// Все анимации — сразу в конечный кадр, бесконечные — выключены; переходы и каретка — выключены.
const FREEZE = `*,*::before,*::after{animation-delay:-60s!important;animation-iteration-count:1!important;
  transition:none!important;caret-color:transparent!important}`;

// --steps "hover:<css>;click:<css>" — действия над приложением (не над эталоном) перед снимком: состояния 01b, 01c.
const steps = args.steps ? String(args.steps).split(";").map((x) => x.trim()).filter(Boolean) : [];

async function shoot(browser, url, file, storageState, actions = []) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, storageState, reducedMotion: 'no-preference' });
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: 'networkidle' });
  for (const step of actions) {
    const at = step.indexOf(':'), kind = step.slice(0, at), selector = step.slice(at + 1);
    if (kind === 'hover') await page.hover(selector); else if (kind === 'click') await page.click(selector);
    await page.waitForTimeout(250);
  }
  await page.addStyleTag({ content: FREEZE });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
  await page.screenshot({ path: file });
  const texts = await page.evaluate(() =>
    [...new Set(document.body.innerText.split('\n').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean))],
  );
  await ctx.close();
  return texts;
}

const browser = await chromium.launch();
const refUrl = pathToFileURL(path.resolve(args.ref)).href;
const refTexts = await shoot(browser, refUrl, path.join(args.out, 'ref.png'));
const actTexts = await shoot(browser, args.url, path.join(args.out, 'actual.png'), args['storage-state'] || undefined, steps);
await browser.close();

const a = PNG.sync.read(fs.readFileSync(path.join(args.out, 'ref.png')));
const b = PNG.sync.read(fs.readFileSync(path.join(args.out, 'actual.png')));
for (const img of [a, b]) for (const [x, y, w, h] of ignore)
  for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) {
    const i = (yy * img.width + xx) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = 0; img.data[i + 3] = 255;
  }
const diff = new PNG({ width: W, height: H });
const bad = pixelmatch(a.data, b.data, diff.data, W, H, { threshold: 0.15, includeAA: false });
fs.writeFileSync(path.join(args.out, 'diff.png'), PNG.sync.write(diff));

const side = new PNG({ width: W * 2 + 16, height: H });
side.data.fill(255);
PNG.bitblt(a, side, 0, 0, W, H, 0, 0);
PNG.bitblt(b, side, 0, 0, W, H, W + 16, 0);
fs.writeFileSync(path.join(args.out, 'side.png'), PNG.sync.write(side));

const actSet = new Set(actTexts);
const refSet = new Set(refTexts);
const missingTexts = refTexts.filter((t) => !actSet.has(t));
const extraTexts = actTexts.filter((t) => !refSet.has(t));
const mismatchPct = +((bad / (W * H)) * 100).toFixed(2);
const pass = mismatchPct <= threshold && missingTexts.length === 0;
const result = { ref: args.ref, url: args.url, viewport: `${W}x${H}`, mismatchPct, threshold, missingTexts, extraTexts, pass };
fs.writeFileSync(path.join(args.out, 'result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ mismatchPct, missing: missingTexts.length, extra: extraTexts.length, pass }));
if (missingTexts.length) console.log('Нет в результате:\n  ' + missingTexts.slice(0, 40).join('\n  '));
process.exit(pass ? 0 : 1);
