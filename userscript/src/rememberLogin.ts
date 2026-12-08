import type { LoginCookie, LoginPersistenceActionResult, LoginPersistenceApi, LoginPersistenceStatus } from "./types";
import { isWeGameHost } from "./host";

export const LOGIN_RETENTION_DAYS = 30;
const retentionSeconds = LOGIN_RETENTION_DAYS * 24 * 60 * 60;
const delayedRecheckMs = 400;
const preferenceKey = "wegame-remember-login";

interface LoginPreference {
  accountId: string;
  expiresAtSeconds: number;
}

interface CookieChangeItemLike {
  name?: string;
  expires?: number | null;
}

interface CookieChangeEventLike {
  changed?: readonly CookieChangeItemLike[];
}

interface CookieStoreLike {
  addEventListener(type: "change", listener: (event: CookieChangeEventLike) => void): void;
  removeEventListener(type: "change", listener: (event: CookieChangeEventLike) => void): void;
}

// 只查询 WeGame 登录和官方战绩请求使用的字段。
const otherLoginNames = [
  "tgp_id", "skey", "p_skey", "pt2gguin", "pt4_token",
  "tgp_biz_ticket", "tgp_bind_ticket", "tgp_user_type", "tgp_env", "client_type", "region"
];
const watchedLoginCookieNames = new Set(["tgp_ticket", "uin", "p_uin", ...otherLoginNames]);
const sameSiteAttribute = { no_restriction: "None", strict: "Strict", lax: "Lax" };

export function canRememberLoginHere(): boolean {
  return isWeGameHost() && location.protocol === "https:" && window.top === window;
}

let lastRecheckError: string | null = null;

function readAccountIdFromDocumentCookie(): string | null {
  if (typeof document === "undefined" || typeof document.cookie !== "string") return null;
  for (const name of ["uin", "p_uin"]) {
    const match = document.cookie.match(new RegExp("(?:^|;\\s*)" + name + "=([^;]*)"));
    if (!match) continue;
    let raw = match[1];
    try { raw = decodeURIComponent(raw); } catch { /* 使用原值校验 */ }
    if (/^o?0*[1-9]\d*$/.test(raw)) return raw.replace(/^o?0*/, "");
  }
  return null;
}

async function readValidPreference(): Promise<LoginPreference | null> {
  if (!canRememberLoginHere() || typeof GM === "undefined" || !GM?.getValue) return null;
  const saved = await GM.getValue<LoginPreference | null>(preferenceKey, null);
  const now = Math.floor(Date.now() / 1000);
  if (!saved || typeof saved.accountId !== "string" || !/^[1-9]\d*$/.test(saved.accountId) ||
      !Number.isSafeInteger(saved.expiresAtSeconds) || saved.expiresAtSeconds <= now || saved.expiresAtSeconds > now + retentionSeconds) {
    if (saved) await GM.setValue?.(preferenceKey, null);
    return null;
  }
  return saved;
}

async function rememberLoginDetailed(): Promise<{ ok: boolean; message: string }> {
  if (!canRememberLoginHere()) return { ok: false, message: "请在 WeGame 官网打开此菜单。" };
  const expiresAtSeconds = Math.floor(Date.now() / 1000) + retentionSeconds;
  const result = await saveLoginUntil(expiresAtSeconds);
  if ("error" in result) {
    lastRecheckError = result.error;
    return { ok: false, message: result.error };
  }
  lastRecheckError = null;

  let message = "已在此浏览器保存当前 WeGame 登录，最多 " + LOGIN_RETENTION_DAYS + " 天。";
  if (result.earliestExpirySeconds < expiresAtSeconds) {
    const date = new Date(result.earliestExpirySeconds * 1000).toLocaleString("zh-CN");
    message += "部分已有登录 Cookie 最早于 " + date + " 到期，沿用其原有期限。";
  }
  const fallback = message + "管理器无法记住此设置，官网重新签发会话 Cookie 后请再次点选菜单。";
  if (typeof GM === "undefined" || !GM?.getValue || !GM.setValue) return { ok: true, message: fallback };
  try {
    await GM.setValue(preferenceKey, { accountId: result.accountId, expiresAtSeconds } satisfies LoginPreference);
  } catch {
    return { ok: true, message: fallback };
  }
  if (!startObservingLoginUpdates()) {
    return { ok: true, message: message + "当前浏览器仅在打开或切回页面时复查登录。官网提前使票据失效时需重新登录。" };
  }
  return { ok: true, message: message + "官方票据提前失效时需重新登录。" };
}

export async function rememberLogin(): Promise<string> {
  return (await rememberLoginDetailed()).message;
}

export async function getLoginPersistenceStatus(): Promise<LoginPersistenceStatus> {
  const baseStatus: LoginPersistenceStatus = {
    enabled: false,
    expiresAtMs: null,
    matchesCurrentAccount: false,
    lastError: lastRecheckError,
    retentionDays: LOGIN_RETENTION_DAYS
  };
  try {
    const saved = await readValidPreference();
    if (!saved) {
      stopObservingLoginUpdates();
      return baseStatus;
    }
    let currentAccountId = readAccountIdFromDocumentCookie();
    if (!currentAccountId && typeof GM !== "undefined" && GM?.cookie?.list) {
      const url = location.origin + "/api/v1/wegame.pallas.game.LolBattle/GetSummonerInfo";
      const accountCookies = (await Promise.all([GM.cookie.list({ url, name: "uin" }), GM.cookie.list({ url, name: "p_uin" })])).flat();
      const account = accountCookies.find(cookie => /^o?0*[1-9]\d*$/.test(cookie.value));
      if (account) currentAccountId = account.value.replace(/^o?0*/, "");
    }
    return {
      enabled: true,
      expiresAtMs: saved.expiresAtSeconds * 1000,
      matchesCurrentAccount: currentAccountId !== null && currentAccountId === saved.accountId,
      lastError: lastRecheckError,
      retentionDays: LOGIN_RETENTION_DAYS
    };
  } catch {
    return baseStatus;
  }
}

export async function enableLoginPersistence(): Promise<LoginPersistenceActionResult> {
  const result = await rememberLoginDetailed();
  return { ok: result.ok, message: result.message, status: await getLoginPersistenceStatus() };
}

export async function disableLoginPersistence(): Promise<LoginPersistenceActionResult> {
  stopObservingLoginUpdates();
  lastRecheckError = null;
  if (typeof GM !== "undefined" && GM?.setValue) {
    try {
      await GM.setValue(preferenceKey, null);
    } catch {
      return {
        ok: false,
        message: "管理器存储不可用，未能关闭保持本机登录设置。",
        status: await getLoginPersistenceStatus()
      };
    }
  }
  return {
    ok: true,
    message: "已关闭保持本机登录。现有登录状态不会被清除，将在原期限或注销后失效。",
    status: await getLoginPersistenceStatus()
  };
}

export function createLoginPersistenceApi(): LoginPersistenceApi {
  return {
    getStatus: getLoginPersistenceStatus,
    enable: enableLoginPersistence,
    disable: disableLoginPersistence,
    recheck: recheckRememberedLogin
  };
}

let responseObserver: PerformanceObserver | undefined;
let messageListener: ((event: MessageEvent) => void) | undefined;
let cookieStoreListener: ((event: CookieChangeEventLike) => void) | undefined;
let observedCookieStore: CookieStoreLike | undefined;
let delayedRecheckTimer: ReturnType<typeof setTimeout> | undefined;

function getCookieStore(): CookieStoreLike | undefined {
  const candidate = (globalThis as unknown as { cookieStore?: CookieStoreLike }).cookieStore;
  if (candidate && typeof candidate.addEventListener === "function" && typeof candidate.removeEventListener === "function") {
    return candidate;
  }
  return undefined;
}

function scheduleDelayedRecheck(): void {
  if (delayedRecheckTimer !== undefined) clearTimeout(delayedRecheckTimer);
  delayedRecheckTimer = setTimeout(() => {
    delayedRecheckTimer = undefined;
    void recheckRememberedLogin();
  }, delayedRecheckMs);
}

function triggerObservedRecheck(): void {
  void recheckRememberedLogin();
  scheduleDelayedRecheck();
}

function stopObservingLoginUpdates(): void {
  if (delayedRecheckTimer !== undefined) {
    clearTimeout(delayedRecheckTimer);
    delayedRecheckTimer = undefined;
  }
  if (responseObserver) {
    responseObserver.disconnect();
    responseObserver = undefined;
  }
  if (messageListener && typeof window !== "undefined" && typeof window.removeEventListener === "function") {
    window.removeEventListener("message", messageListener);
    messageListener = undefined;
  }
  if (cookieStoreListener && observedCookieStore) {
    try { observedCookieStore.removeEventListener("change", cookieStoreListener); } catch { /* 忽略清理异常 */ }
    cookieStoreListener = undefined;
    observedCookieStore = undefined;
  }
}

function startObservingLoginUpdates(): boolean {
  let hasResourceObserver = Boolean(responseObserver);
  if (!responseObserver && typeof PerformanceObserver !== "undefined" && PerformanceObserver.supportedEntryTypes?.includes("resource") !== false) {
    const originPrefix = location.origin + "/";
    // 同源接口响应可能重新签发会话 Cookie，且 WeGame SDK 会在响应后异步通过 document.cookie 写入。
    try {
      const observer = new PerformanceObserver(batch => {
        const hasWeGameResponse = batch.getEntries().some(entry => {
          const { initiatorType, name } = entry as PerformanceResourceTiming;
          return (initiatorType === "fetch" || initiatorType === "xmlhttprequest") && name.startsWith(originPrefix);
        });
        if (hasWeGameResponse) triggerObservedRecheck();
      });
      observer.observe({ entryTypes: ["resource"] });
      responseObserver = observer;
      hasResourceObserver = true;
    } catch {
      // 管理器无法提供资源计时时，继续使用其他事件与页面生命周期复查。
    }
  }

  // WeGame 弹窗 iframe 完成登录后由同源 third_callback.html 向顶层发送 wegame_login_finish。
  if (!messageListener && typeof window !== "undefined" && typeof window.addEventListener === "function") {
    messageListener = (event: MessageEvent) => {
      if (event.origin === location.origin && event.data === "wegame_login_finish") {
        triggerObservedRecheck();
      }
    };
    window.addEventListener("message", messageListener);
  }

  // Chromium/Edge 的 CookieStore 能直接捕获同域及 iframe 写入的会话登录 Cookie，避免与 SDK 异步写 Cookie 竞态。
  let hasCookieStoreObserver = Boolean(cookieStoreListener);
  if (!cookieStoreListener) {
    const store = getCookieStore();
    if (store) {
      try {
        const listener = (event: CookieChangeEventLike) => {
          const hasSessionLoginCookie = event.changed?.some(
            cookie => typeof cookie.name === "string" && watchedLoginCookieNames.has(cookie.name) && cookie.expires == null
          );
          if (hasSessionLoginCookie) void recheckRememberedLogin();
        };
        store.addEventListener("change", listener);
        cookieStoreListener = listener;
        observedCookieStore = store;
        hasCookieStoreObserver = true;
      } catch {
        // 不支持 CookieStore 监听时退回资源计时与生命周期复查。
      }
    }
  }

  return hasResourceObserver || hasCookieStoreObserver;
}

let rechecking = false;
let recheckPending = false;
export async function recheckRememberedLogin(): Promise<void> {
  if (!canRememberLoginHere() || typeof GM === "undefined" || !GM?.getValue) return;
  if (rechecking) {
    recheckPending = true;
    return;
  }
  rechecking = true;
  try {
    do {
      recheckPending = false;
      const saved = await readValidPreference();
      if (!saved) {
        stopObservingLoginUpdates();
        lastRecheckError = null;
        continue;
      }
      startObservingLoginUpdates();
      const result = await saveLoginUntil(saved.expiresAtSeconds, saved.accountId);
      lastRecheckError = "error" in result ? result.error : null;
      // 若检查过程中又收到接口响应，合并为一次复查，读取浏览器此刻的登录状态。
    } while (recheckPending);
  } catch {
    // 管理器存储不可用时，浏览器仍按已写入的期限保留 Cookie。
  } finally {
    rechecking = false;
  }
}

function matchesLoginCookie(original: LoginCookie, current: LoginCookie): boolean {
  return current.name === original.name && current.value === original.value && current.path === original.path &&
    current.domain === original.domain && current.hostOnly === original.hostOnly && current.secure === original.secure &&
    current.httpOnly === original.httpOnly && current.sameSite === original.sameSite && !current.partitionKey && !current.firstPartyDomain;
}

async function saveLoginUntil(expirationDate: number, expectedAccountId?: string): Promise<{ accountId: string; earliestExpirySeconds: number } | { error: string }> {
  const api = typeof GM === "undefined" ? undefined : GM?.cookie;
  if (!api?.list || !api.set) return { error: "当前脚本管理器未提供 Cookie 权限，请检查此脚本的授权。" };
  const url = location.origin + "/api/v1/wegame.pallas.game.LolBattle/GetSummonerInfo";
  try {
    const read = (name: string) => api.list({ url, name });
    const accountCookies = (await Promise.all([read("uin"), read("p_uin")])).flat();
    const account = accountCookies.find(cookie => /^o?0*[1-9]\d*$/.test(cookie.value));
    if (!account) return { error: "未读到当前账号，请完成 WeGame 登录后再试。" };
    const accountId = account.value.replace(/^o?0*/, "");
    if (expectedAccountId && expectedAccountId !== accountId) {
      return { error: "当前账号已切换，请在新账号下选择保持本机登录。" };
    }
    const tickets = await read("tgp_ticket");
    if (!tickets.some(cookie => cookie.value)) {
      return { error: "未读到 WeGame 登录票据。请先登录，并确认脚本管理器允许访问 WeGame 的 HttpOnly Cookie。" };
    }
    const cookies = tickets.concat(accountCookies, ...await Promise.all(otherLoginNames.map(read)));
    // 浏览器关闭时会清除会话 Cookie。已有明确到期时间的票据沿用签发时的期限。
    const pending = cookies.filter(cookie => cookie.value && cookie.session);
    let earliestExpirySeconds = expirationDate;
    for (const cookie of cookies) {
      if (cookie.value && !cookie.session && cookie.expirationDate !== undefined) {
        earliestExpirySeconds = Math.min(earliestExpirySeconds, cookie.expirationDate);
      }
    }
    // 部分管理器会忽略 SameSite。先用无凭证、短时有效的测试 Cookie 核对写入能力。
    const checked = new Set<LoginCookie["sameSite"]>();
    for (const cookie of pending) {
      if (cookie.partitionKey || cookie.firstPartyDomain ||
          (cookie.sameSite !== "unspecified" && !(cookie.sameSite in sameSiteAttribute))) {
        return { error: "当前票据的保护属性无法完整保留，此次未修改登录 Cookie。" };
      }
      if (cookie.httpOnly && cookie.sameSite !== "unspecified" && !checked.has(cookie.sameSite)) {
        const name = "__Host-lol-tft-check-" + crypto.randomUUID();
        await api.set({ url, name, value: "1", path: "/", httpOnly: true, secure: true,
          sameSite: cookie.sameSite, expirationDate: Math.floor(Date.now() / 1000) + 15 });
        if (!(await read(name)).some(item => item.httpOnly && item.sameSite === cookie.sameSite)) {
          return { error: "当前脚本管理器无法保留 HttpOnly 票据的 SameSite 属性，此次未修改登录 Cookie。" };
        }
        checked.add(cookie.sameSite);
      }
    }
    const written: LoginCookie[] = [];
    for (const cookie of pending) {
      // 授权弹窗打开期间可能已经注销或换票，仅调整浏览器中仍存在的同一枚 Cookie。
      const current = (await read(cookie.name)).find(item => matchesLoginCookie(cookie, item));
      if (!current || expirationDate <= Date.now() / 1000) return { error: "登录状态或保存期限已变化，请确认当前账号后重试。" };
      if (!current.session) {
        earliestExpirySeconds = Math.min(earliestExpirySeconds, current.expirationDate ?? expirationDate);
        continue;
      }
      const { name, value, path, httpOnly, secure } = cookie;
      const domain = cookie.hostOnly ? undefined : cookie.domain;
      if (httpOnly || cookie.sameSite === "unspecified") {
        await api.set({ url, name, value, path, domain, httpOnly, secure, expirationDate, sameSite: cookie.sameSite });
      } else {
        document.cookie = name + "=" + value + "; Path=" + path + "; Expires=" + new Date(expirationDate * 1000).toUTCString() +
          "; SameSite=" + sameSiteAttribute[cookie.sameSite] + (domain ? "; Domain=" + domain : "") + (secure ? "; Secure" : "");
      }
      written.push(cookie);
    }
    // 部分管理器静默忽略写入。重新读取后才报告成功。
    const saved: LoginCookie[] = (await Promise.all([...new Set(written.map(cookie => cookie.name))].map(read))).flat();
    if (!written.every(cookie => saved.some(item => matchesLoginCookie(cookie, item) && !item.session &&
        item.expirationDate !== undefined && Math.abs(item.expirationDate - expirationDate) <= 1))) {
      return { error: "未能完整保存登录状态，请检查脚本的 WeGame Cookie 权限。" };
    }
    return { accountId, earliestExpirySeconds };
  } catch {
    return { error: "未能确认登录状态已保存，请检查脚本的 WeGame Cookie 权限后重试。" };
  }
}
