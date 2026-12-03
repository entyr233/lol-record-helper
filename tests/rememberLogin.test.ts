import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LoginCookie } from "../userscript/src/types";
import { recheckRememberedLogin, rememberLogin } from "../userscript/src/rememberLogin";

const origin = "https://www.wegame.com.cn";
const base: LoginCookie = { name: "tgp_ticket", value: "fixture", hostOnly: true, domain: "www.wegame.com.cn",
  path: "/", secure: true, httpOnly: true, session: true, sameSite: "unspecified" };
const account: LoginCookie = { ...base, name: "uin", value: "o010001", httpOnly: false };

beforeEach(() => vi.stubGlobal("location", new URL(origin)));
afterEach(() => vi.unstubAllGlobals());

it("菜单只在 WeGame HTTPS 页面处理登录 Cookie", async () => {
  const list = vi.fn();
  vi.stubGlobal("GM", { cookie: { list, set: vi.fn() } });
  for (const url of ["https://elsewhere.test", "http://www.wegame.com.cn"]) {
    vi.stubGlobal("location", new URL(url));
    expect(await rememberLogin()).toContain("官网");
  }
  expect(list).not.toHaveBeenCalled();
});

it("必要票据不可读时不持久化账号标识", async () => {
  const set = vi.fn();
  const list = async ({ name }: { name: string }) => name === "uin" ? [account] : [];
  vi.stubGlobal("GM", { cookie: { list, set } });
  expect(await rememberLogin()).toContain("未读到 WeGame 登录票据");
  expect(set).not.toHaveBeenCalled();
});

it("管理器忽略 SameSite 时不会重写受保护的票据", async () => {
  const set = vi.fn();
  const list = async ({ name }: { name: string }) => {
    if (name === "tgp_ticket") return [{ ...base, sameSite: "strict" }];
    if (name === "uin") return [account];
    return name.startsWith("__Host-") ? [{ ...base, name }] : [];
  };
  vi.stubGlobal("GM", { cookie: { list, set } });
  expect(await rememberLogin()).toContain("无法保留");
  expect(set).toHaveBeenCalledTimes(1);
  expect(set.mock.calls[0][0].name).toMatch(/^__Host-lol-tft-check-/);
});

it("写入被静默拒绝时不报告成功", async () => {
  const set = vi.fn();
  const list = async ({ name }: { name: string }) => [base, account].filter(cookie => cookie.name === name);
  vi.stubGlobal("GM", { cookie: { list, set } });
  expect(await rememberLogin()).toContain("未能完整保存");
});

it("新会话保存三十天，菜单提示已有七天票据的原到期时间", async () => {
  const now = Math.floor(Date.now() / 1000);
  vi.spyOn(Date, "now").mockReturnValue(now * 1000);
  const daySeconds = 24 * 60 * 60;
  const ticket = { ...base, session: false, expirationDate: now + 7 * daySeconds };
  const sessionAccount = { ...account };
  const cookies = [ticket, sessionAccount, { ...base, name: "tgp_id", session: false, expirationDate: now + 60 * daySeconds }];
  const list = async ({ name }: { name: string }) => cookies.filter(cookie => cookie.name === name);
  const set = vi.fn(async ({ expirationDate }: { expirationDate: number }) => {
    sessionAccount.session = false;
    sessionAccount.expirationDate = expirationDate;
  });
  const setValue = vi.fn();
  vi.stubGlobal("GM", { cookie: { list, set }, getValue: vi.fn(), setValue });
  const message = await rememberLogin();
  expect(message).toContain("30 天");
  expect(message).toContain(new Date(ticket.expirationDate * 1000).toLocaleString("zh-CN"));
  expect(set).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    name: "uin", httpOnly: false, secure: true, expirationDate: now + 30 * daySeconds
  }));
  expect(setValue).toHaveBeenCalledExactlyOnceWith(expect.any(String), { accountId: "10001", expiresAtSeconds: now + 30 * daySeconds });
});

it("保存途中官网注销时不会写回已删除的票据", async () => {
  let ticketReads = 0;
  const list = async ({ name }: { name: string }) => {
    if (name === "tgp_ticket" && ++ticketReads === 1) return [base];
    return name === "uin" ? [account] : [];
  };
  const set = vi.fn();
  const setValue = vi.fn();
  vi.stubGlobal("GM", { cookie: { list, set }, getValue: vi.fn(), setValue });
  expect(await rememberLogin()).toContain("已变化");
  expect(set).not.toHaveBeenCalled();
  expect(setValue).not.toHaveBeenCalled();
});

it("未启用或三十天已满时，打开页面不读取登录 Cookie", async () => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const list = vi.fn();
  const getValue = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({
    accountId: "10001", expiresAtSeconds: Math.floor(Date.now() / 1000)
  });
  const setValue = vi.fn();
  vi.stubGlobal("GM", { cookie: { list, set: vi.fn() }, getValue, setValue });
  await recheckRememberedLogin();
  await recheckRememberedLogin();
  expect(list).not.toHaveBeenCalled();
  expect(setValue).toHaveBeenCalledExactlyOnceWith(expect.any(String), null);
});

it("切换到另一个账号时，自动检查只核对账号，不读取或保存其票据", async () => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const list = vi.fn(async ({ name }: { name: string }) => [base, account].filter(cookie => cookie.name === name));
  const set = vi.fn();
  const getValue = vi.fn().mockResolvedValue({ accountId: "20002", expiresAtSeconds: Math.floor(Date.now() / 1000) + 86400 });
  vi.stubGlobal("GM", { cookie: { list, set }, getValue });
  await recheckRememberedLogin();
  expect(list.mock.calls.map(([filter]) => filter.name)).toEqual(["uin", "p_uin"]);
  expect(set).not.toHaveBeenCalled();
});
