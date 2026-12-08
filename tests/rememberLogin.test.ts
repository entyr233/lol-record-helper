import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LoginCookie } from "../userscript/src/types";
import {
  disableLoginPersistence,
  enableLoginPersistence,
  getLoginPersistenceStatus,
  recheckRememberedLogin,
  rememberLogin
} from "../userscript/src/rememberLogin";

const origin = "https://www.wegame.com.cn";
const base: LoginCookie = { name: "tgp_ticket", value: "fixture", hostOnly: true, domain: "www.wegame.com.cn",
  path: "/", secure: true, httpOnly: true, session: true, sameSite: "unspecified" };
const account: LoginCookie = { ...base, name: "uin", value: "o010001", httpOnly: false };

beforeEach(() => vi.stubGlobal("location", new URL(origin)));
afterEach(async () => {
  await disableLoginPersistence();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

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

it("仅在已启用时响应 WeGame 自己的接口请求，检查期间的多个响应合并为一次复查", async () => {
  type Resource = { name: string; initiatorType: string };
  let notify!: (resources: Resource[]) => void;
  const observe = vi.fn();
  const disconnect = vi.fn();
  vi.stubGlobal("PerformanceObserver", class {
    static supportedEntryTypes = ["resource"];
    constructor(callback: (batch: { getEntries(): Resource[] }) => void) {
      notify = resources => callback({ getEntries: () => resources });
    }
    observe = observe;
    disconnect = disconnect;
  });
  const preference = { accountId: "10001", expiresAtSeconds: Math.floor(Date.now() / 1000) + 86400 };
  const getValue = vi.fn<() => Promise<typeof preference | null>>().mockResolvedValue(null);
  const list = vi.fn().mockResolvedValue([]);
  vi.stubGlobal("GM", { getValue, cookie: { list, set: vi.fn() } });
  await recheckRememberedLogin();
  expect(observe).not.toHaveBeenCalled();

  getValue.mockResolvedValue(preference);
  await recheckRememberedLogin();
  expect(observe).toHaveBeenCalledTimes(1);
  getValue.mockClear();
  notify([{ name: origin + "/image.png", initiatorType: "img" },
    { name: origin + ".example.test/api/test", initiatorType: "fetch" }]);
  expect(getValue).not.toHaveBeenCalled();

  let finishRead!: (value: typeof preference) => void;
  getValue.mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve; }));
  notify([{ name: origin + "/api/test", initiatorType: "fetch" }]);
  expect(getValue).toHaveBeenCalledTimes(1);
  const xhr = { name: origin + "/api/next", initiatorType: "xmlhttprequest" };
  notify([xhr]);
  notify([xhr]);
  finishRead(preference);
  await vi.waitFor(() => expect(getValue).toHaveBeenCalledTimes(2));

  getValue.mockResolvedValue(null);
  await recheckRememberedLogin();
  expect(disconnect).toHaveBeenCalledTimes(1);
});

it("同步保存 pt2gguin 与 pt4_token，并在同源接口后延迟复查异步写入的会话 Cookie", async () => {
  vi.useFakeTimers();
  type Resource = { name: string; initiatorType: string };
  let notify!: (resources: Resource[]) => void;
  vi.stubGlobal("PerformanceObserver", class {
    static supportedEntryTypes = ["resource"];
    constructor(callback: (batch: { getEntries(): Resource[] }) => void) {
      notify = resources => callback({ getEntries: () => resources });
    }
    observe = vi.fn();
    disconnect = vi.fn();
  });

  const now = Math.floor(Date.now() / 1000);
  vi.setSystemTime(now * 1000);
  const expiresAtSeconds = now + 30 * 24 * 60 * 60;
  const pt2: LoginCookie = { ...base, name: "pt2gguin", value: "o010001", httpOnly: false };
  const pt4: LoginCookie = { ...base, name: "pt4_token", value: "token-fixture", httpOnly: false };
  const biz: LoginCookie = { ...base, name: "tgp_biz_ticket", value: "biz-1", httpOnly: false, session: false, expirationDate: expiresAtSeconds };
  const cookies: LoginCookie[] = [{ ...base }, { ...account }, pt2, pt4, biz];

  const list = vi.fn(async ({ name }: { name: string }) => cookies.filter(cookie => cookie.name === name));
  const set = vi.fn(async (item: { name: string; expirationDate: number }) => {
    const target = cookies.find(cookie => cookie.name === item.name);
    if (target) {
      target.session = false;
      target.expirationDate = item.expirationDate;
    }
  });
  let storedPref: { accountId: string; expiresAtSeconds: number } | null = null;
  const getValue = vi.fn(async () => storedPref);
  const setValue = vi.fn(async (_key: string, value: typeof storedPref) => { storedPref = value; });
  vi.stubGlobal("GM", { cookie: { list, set }, getValue, setValue });

  const enabled = await enableLoginPersistence();
  expect(enabled.ok).toBe(true);
  expect(pt2.session).toBe(false);
  expect(pt4.session).toBe(false);
  expect(pt2.expirationDate).toBe(expiresAtSeconds);
  expect(pt4.expirationDate).toBe(expiresAtSeconds);

  // 模拟 WeGame SDK 在接口返回后异步用 document.cookie 将 tgp_biz_ticket 覆写回会话 Cookie
  notify([{ name: origin + "/api/forum/lua/tgpforum_auth_svr/checklogin", initiatorType: "xmlhttprequest" }]);
  await Promise.resolve();
  biz.session = true;
  biz.expirationDate = undefined;

  await vi.advanceTimersByTimeAsync(450);
  expect(biz.session).toBe(false);
  expect(biz.expirationDate).toBe(expiresAtSeconds);
});

it("响应同源 wegame_login_finish 消息与 CookieStore 会话变更，关闭后移除监听且不删 Cookie", async () => {
  const listeners: Array<(event: { changed?: Array<{ name?: string; expires?: number | null }> }) => void> = [];
  const addEventListener = vi.fn((_type: string, fn: (event: { changed?: Array<{ name?: string; expires?: number | null }> }) => void) => {
    listeners.push(fn);
  });
  const removeEventListener = vi.fn((_type: string, fn: (event: { changed?: Array<{ name?: string; expires?: number | null }> }) => void) => {
    const index = listeners.indexOf(fn);
    if (index >= 0) listeners.splice(index, 1);
  });
  vi.stubGlobal("cookieStore", { addEventListener, removeEventListener });

  const now = Math.floor(Date.now() / 1000);
  const expiresAtSeconds = now + 86400;
  let storedPref: { accountId: string; expiresAtSeconds: number } | null = { accountId: "10001", expiresAtSeconds };
  const ticket: LoginCookie = { ...base };
  const acct: LoginCookie = { ...account };
  const list = vi.fn(async ({ name }: { name: string }) => [ticket, acct].filter(cookie => cookie.name === name));
  const set = vi.fn(async (item: { name: string; expirationDate: number }) => {
    const target = item.name === "tgp_ticket" ? ticket : acct;
    target.session = false;
    target.expirationDate = item.expirationDate;
  });
  const getValue = vi.fn(async () => storedPref);
  const setValue = vi.fn(async (_key: string, value: typeof storedPref) => { storedPref = value; });
  vi.stubGlobal("GM", { cookie: { list, set }, getValue, setValue });

  await recheckRememberedLogin();
  expect(addEventListener).toHaveBeenCalledTimes(1);
  expect(ticket.session).toBe(false);

  // 忽略跨域消息与非会话/无关 Cookie 变更
  getValue.mockClear();
  window.dispatchEvent(new MessageEvent("message", { origin: "https://evil.example", data: "wegame_login_finish" }));
  listeners[0]({ changed: [{ name: "tgp_biz_ticket", expires: Date.now() + 86400_000 }, { name: "unrelated", expires: null }] });
  expect(getValue).not.toHaveBeenCalled();

  // 同源 iframe 登录完成消息应立即复查新签发的会话票据
  ticket.session = true;
  ticket.expirationDate = undefined;
  window.dispatchEvent(new MessageEvent("message", { origin, data: "wegame_login_finish" }));
  await vi.waitFor(() => expect(ticket.session).toBe(false));

  // CookieStore 捕获到登录 Cookie 被写回会话 Cookie 时立即复查
  acct.session = true;
  acct.expirationDate = undefined;
  listeners[0]({ changed: [{ name: "uin", expires: null }] });
  await vi.waitFor(() => expect(acct.session).toBe(false));

  const statusBefore = await getLoginPersistenceStatus();
  expect(statusBefore.enabled).toBe(true);
  expect(statusBefore.matchesCurrentAccount).toBe(true);

  const disabled = await disableLoginPersistence();
  expect(disabled.ok).toBe(true);
  expect(disabled.status.enabled).toBe(false);
  expect(removeEventListener).toHaveBeenCalledTimes(1);
  expect(storedPref).toBeNull();

  // 未启用状态下查询状态不读取登录 Cookie
  list.mockClear();
  const statusAfter = await getLoginPersistenceStatus();
  expect(statusAfter.enabled).toBe(false);
  expect(list).not.toHaveBeenCalled();
});
