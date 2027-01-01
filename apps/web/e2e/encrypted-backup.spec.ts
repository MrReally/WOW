import { expect, test } from "@playwright/test";
import { constants, createDecipheriv, generateKeyPairSync, privateDecrypt } from "node:crypto";
import { readFile } from "node:fs/promises";
test("authorized settings downloads ciphertext only, rejecting invalid recipient before requesting archive", async ({ page }) => {
  test.setTimeout(120000);
  const key = generateKeyPairSync("rsa", { modulusLength: 3072 });
  const plain = Buffer.from("PGDMP synthetic fixture only, no actual database");
  let requests = 0;
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    expect(route.request().method()).toBe("GET");
    if (path === "/api/people/me") return route.fulfill({ json: { user: { id:"demo",displayName:"QA",mustChangePassword:false }, permissions: ["backoffice.access","people.view","data.backup"], isOwner:false } });
    if (path === "/api/admin/backup-status") return route.fulfill({ json:{available:true,restoreAvailable:false,reason:null,restoreReason:null,maxRestoreBytes:1000000} });
    if (path === "/api/admin/backup") {
      requests++;
      return route.fulfill({ status: 200, body:plain, headers:{"content-type":"application/octet-stream","content-disposition":"attachment; filename=synthetic.dump","cache-control":"no-store"} });
    }
    if (path === "/api/notifications/unread-count") return route.fulfill({json:{count:0}});
    if (path === "/api/app-settings/date-time") return route.fulfill({json:{dateFormat:"DD.MM.YYYY",timeFormat:"24h"}});
    return route.fulfill({json:[]});
  });
  await page.goto((page.viewportSize()?.width ?? 1440) < 1200 ? "/settings" : "/backoffice-v2/settings",{waitUntil:"domcontentloaded",timeout:90000});
  await page.getByRole("button",{name:/^Данные(?:\s*›)?$/}).click();
  const keyInput = page.getByLabel("Открытый ключ для резервной копии");
  const button = page.getByRole("button",{name:"Скачать зашифрованную копию"});
  await expect(button).toBeDisabled();
  await keyInput.fill("invalid");
  await button.click();
  await expect(page.getByText("Не удалось создать защищённую копию. Проверьте ключ и повторите.")).toBeVisible();
  expect(requests).toBe(0);
  await keyInput.fill(key.publicKey.export({type:"spki",format:"pem"}).toString());
  const downloading = page.waitForEvent("download");
  await button.click();
  const file=await downloading;
  expect(file.suggestedFilename()).toBe("synthetic.dump.severbk");
  const filePath=await file.path();
  if(!filePath) throw new Error("missing encrypted download");
  const buf=await readFile(filePath);
  expect(buf.subarray(0,8).toString()).toBe("SEVERBK1");
  expect(buf.includes(plain)).toBe(false);
  const end=22+buf.readUInt16BE(8);
  const raw=privateDecrypt({key:key.privateKey,oaepHash:"sha256",padding:constants.RSA_PKCS1_OAEP_PADDING},buf.subarray(22,end));
  const decipher=createDecipheriv("aes-256-gcm",raw,buf.subarray(10,22));
  decipher.setAAD(buf.subarray(0,end));decipher.setAuthTag(buf.subarray(-16));
  expect(Buffer.concat([decipher.update(buf.subarray(end,-16)),decipher.final()])).toEqual(plain);
  expect(requests).toBe(1);
});
