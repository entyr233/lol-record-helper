import { readFileSync } from "node:fs";
import { chromium, expect, test } from "@playwright/test";

const origin = "https://www.wegame.com.cn";
const shell = readFileSync("userscript/lol-tft.user.js", "utf8");
const daySeconds = 24 * 60 * 60;
const menuTitle = "保持本机登录（最多 30 天）";

for (const mode of ["脚本菜单", "专用窗口"]) test(mode + "：重开后仍能认证，注销后保持退出", async ({ browserName, channel }, testInfo) => {
  test.skip(browserName !== "chromium", "此测试覆盖 Chromium 浏览器进程重启");
  test.setTimeout(90_000);
  const profile = testInfo.outputPath("profile");
  const startSeconds = Math.floor(Date.now() / 1000);
  const accountExpiry = startSeconds + 7 * daySeconds;
  const monthlyExpiry = startSeconds + 30 * daySeconds;
  let validTicket = "fixture-only";
  let renewals = 0;

  for (const step of ["登录", "重开", "注销后重开"]) {
    const context = await chromium.launchPersistentContext(profile, {
      channel: channel ?? "chromium",
      // 恢复标签页可能早于拦截器注册。测试期间禁止外部域名解析。
      args: [...(mode === "专用窗口" ? ["--restore-last-session"] : []), "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND"]
    });
    try {
      await context.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === "/account" || url.pathname === "/rotate") {
          const cookies = await route.request().headerValue("cookie");
          const fields = cookies?.split(/;\s*/) ?? [];
          const valid = fields.includes("tgp_ticket=" + validTicket) && fields.includes("p_uin=o10001");
          if (!valid || url.pathname === "/account") return route.fulfill({ status: valid ? 200 : 401, body: "" });
          validTicket = "fixture-reissued-" + ++renewals;
          return route.fulfill({ headers: { "set-cookie": "tgp_ticket=" + validTicket + "; Path=/; Secure; HttpOnly" }, body: "" });
        }
        if (url.pathname === "/logout") {
          return route.fulfill({ headers: { "set-cookie": "tgp_ticket=; Path=/; Secure; HttpOnly; Max-Age=0" }, body: "" });
        }
        return route.fulfill({ contentType: "text/html", body: "<html><body></body></html>" });
      });

      if (step === "登录") {
        await context.addCookies([
          { url: origin, name: "tgp_ticket", value: "fixture-only", secure: true, httpOnly: true },
          { url: origin, name: "p_uin", value: "o10001", secure: true, sameSite: "Strict",
            ...(mode === "专用窗口" ? { expires: accountExpiry } : {}) },
          { url: origin, name: "unrelated", value: "session-only", secure: true }
        ]);
      }
      const page = await context.newPage();
      if (mode === "脚本菜单") {
        // 管理器接口使用测试替身，Cookie 的落盘、发送、注销与进程重启由浏览器执行。
        await page.clock.setFixedTime(new Date((startSeconds + (step === "登录" ? 0 : 8 * daySeconds)) * 1000));
        await page.exposeFunction("listFixture", async ({ name }: { name: string }) => {
          if (!["tgp_ticket", "p_uin"].includes(name)) return [];
          return (await context.cookies(origin)).filter(item => item.name === name).map(item => ({
            ...item, hostOnly: true, session: item.expires < 0, expirationDate: item.expires,
            sameSite: name === "p_uin" ? item.sameSite.toLowerCase() : "unspecified"
          }));
        });
        await page.exposeFunction("setFixture", async (item: { name: string; value: string; expirationDate: number; httpOnly: boolean; secure: boolean }) => {
          expect(item).toMatchObject({ name: "tgp_ticket", value: validTicket, httpOnly: true, secure: true, path: "/" });
          await context.addCookies([{ url: origin, name: item.name, value: item.value, expires: item.expirationDate, httpOnly: item.httpOnly, secure: item.secure }]);
        });
        await page.addInitScript({ content: `
          window.GM = {
            cookie: { list: listFixture, set: setFixture },
            getValue: async (key, fallback) => JSON.parse(localStorage.getItem("fixture:" + key)) ?? fallback,
            setValue: async (key, value) => localStorage.setItem("fixture:" + key, JSON.stringify(value))
          };
          window.GM_registerMenuCommand = (title, action) => {
            document.addEventListener("DOMContentLoaded", () => {
              const button = document.createElement("button");
              button.textContent = title;
              button.onclick = action;
              document.body.append(button);
            }, { once: true });
          };
        ` + shell });
      } else {
        await page.addInitScript({ content: shell });
      }
      await page.goto(origin + "/helper/lol/");
      if (mode === "脚本菜单" && step === "登录") {
        const dialog = page.waitForEvent("dialog").then(async dialog => {
          const message = dialog.message();
          await dialog.accept();
          expect(message).toContain("已在此浏览器保存");
        });
        await page.getByRole("button", { name: menuTitle }).click();
        await dialog;
        expect((await context.cookies(origin)).find(item => item.name === "tgp_ticket")?.expires).toBe(monthlyExpiry);

        await page.clock.setFixedTime(new Date((startSeconds + 8 * daySeconds) * 1000));
      }
      if (mode === "脚本菜单" && step !== "注销后重开") {
        // 手动启用的页面和重启后的新页面都能处理原地换票，全程不刷新或切换标签页。
        expect(await page.evaluate(async () => (await fetch("/rotate")).status)).toBe(200);
        await expect.poll(async () => {
          const ticket = (await context.cookies(origin)).find(item => item.name === "tgp_ticket");
          return ticket?.value === validTicket ? ticket.expires : null;
        }, { message: "本页新签发的会话应在关闭前保存到原定截止日期", timeout: 5000 }).toBe(monthlyExpiry);

        // 模拟 WeGame SDK 异步通过 document.cookie 将登录 Cookie 写回会话 Cookie，以及弹窗 iframe 发送 wegame_login_finish。
        await page.evaluate(() => {
          document.cookie = "p_uin=o10001; Path=/; Secure; SameSite=Strict";
          window.postMessage("wegame_login_finish", location.origin);
        });
        await expect.poll(async () => {
          const account = (await context.cookies(origin)).find(item => item.name === "p_uin");
          return account?.expires ?? null;
        }, { message: "被 SDK 改回会话的 Cookie 应在关闭前恢复为原定截止日期", timeout: 5000 }).toBe(monthlyExpiry);
      }
      if (mode === "脚本菜单" && step === "重开") {
        expect((await context.cookies(origin)).some(item => item.name === "unrelated")).toBe(false);
      }
      const accountCookie = (await context.cookies(origin)).find(cookie => cookie.name === "p_uin");
      if (step === "注销后重开") {
        expect(accountCookie).toBeUndefined();
        expect(await page.evaluate(() => window.TGP?.status?.uin)).toBeUndefined();
      } else {
        expect(accountCookie?.expires).toBe(mode === "脚本菜单" ? monthlyExpiry : accountExpiry);
        expect(accountCookie?.sameSite).toBe("Strict");
        expect(accountCookie?.secure).toBe(true);
        expect(await page.evaluate(() => window.TGP?.status?.uin)).toBe("10001");
      }
      expect(await page.evaluate(() => document.cookie)).not.toContain("tgp_ticket");
      expect(await page.evaluate(async () => (await fetch("/account")).status))
        .toBe(step === "注销后重开" ? 401 : 200);
      if (step === "重开") {
        await page.evaluate(async () => {
          await fetch("/logout");
          document.cookie = "p_uin=; Path=/; Secure; Max-Age=0";
        });
      }
    } finally {
      await context.close();
    }
  }
});
