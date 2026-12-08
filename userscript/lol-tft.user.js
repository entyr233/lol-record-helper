// ==UserScript==
// @name         LOL 战绩助手
// @namespace    mscststs
// @version      2.25.0
// @description  LOL 战绩助手：英雄联盟国服战绩查询，支持官方助手登录、大区切换与掌盟详情回退
// @author       mscststs
// @homepage     https://github.com/entyr233/lol-record-helper
// @homepageURL  https://github.com/entyr233/lol-record-helper
// @supportURL   https://github.com/entyr233/lol-record-helper/issues
// @source       https://github.com/entyr233/lol-record-helper
// @match        https://www.wegame.com.cn/*
// @match        https://wegame.com.cn/*
// @match        https://lol.qq.com/*
// @match        https://mlol.qt.qq.com/*
// @match        http://*/*
// @match        https://*/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=wegame.com.cn
// @license      ISC
// @grant        GM_xmlhttpRequest
// @grant        GM_getResourceText
// @grant        GM_registerMenuCommand
// @grant        GM.cookie
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        unsafeWindow
// @resource     lol-tft-ui https://github.com/entyr233/lol-record-helper/releases/download/v2.25.0/lol-tft-ui.js
// @connect      mlol.qt.qq.com
// @connect      lol.qq.com
// @connect      game.gtimg.cn
// @connect      www.wegame.com.cn
// @connect      wegame.com.cn
// @connect      data.dtodo.cn
// @connect      github.com
// @connect      objects.githubusercontent.com
// @connect      cdn.jsdelivr.net
// @connect      fastly.jsdelivr.net
// @connect      raw.githubusercontent.com
// @run-at       document-start
// @downloadURL  https://raw.githubusercontent.com/entyr233/lol-record-helper/master/userscript/lol-tft.user.js
// @updateURL    https://raw.githubusercontent.com/entyr233/lol-record-helper/master/userscript/lol-tft.user.js
// ==/UserScript==

(() => {
  // userscript/src/host.ts
  function isWeGameHost() {
    return /^(www\.)?wegame\.com\.cn$/.test(location.hostname);
  }
  function canUsePanelHere() {
    return isWeGameHost() || /^lol\.qq\.com$/.test(location.hostname);
  }
  function isHelperPage() {
    return /^\/helper\/lol(?:\/|$)/.test(location.pathname);
  }

  // userscript/src/rememberLogin.ts
  var LOGIN_RETENTION_DAYS = 30;
  var retentionSeconds = LOGIN_RETENTION_DAYS * 24 * 60 * 60;
  var delayedRecheckMs = 400;
  var preferenceKey = "wegame-remember-login";
  var otherLoginNames = [
    "tgp_id",
    "skey",
    "p_skey",
    "pt2gguin",
    "pt4_token",
    "tgp_biz_ticket",
    "tgp_bind_ticket",
    "tgp_user_type",
    "tgp_env",
    "client_type",
    "region"
  ];
  var watchedLoginCookieNames = /* @__PURE__ */ new Set(["tgp_ticket", "uin", "p_uin", ...otherLoginNames]);
  var sameSiteAttribute = { no_restriction: "None", strict: "Strict", lax: "Lax" };
  function canRememberLoginHere() {
    return isWeGameHost() && location.protocol === "https:" && window.top === window;
  }
  var lastRecheckError = null;
  function readAccountIdFromDocumentCookie() {
    if (typeof document === "undefined" || typeof document.cookie !== "string") return null;
    for (const name of ["uin", "p_uin"]) {
      const match = document.cookie.match(new RegExp("(?:^|;\\s*)" + name + "=([^;]*)"));
      if (!match) continue;
      let raw = match[1];
      try {
        raw = decodeURIComponent(raw);
      } catch (e) {
      }
      if (/^o?0*[1-9]\d*$/.test(raw)) return raw.replace(/^o?0*/, "");
    }
    return null;
  }
  async function readValidPreference() {
    var _a;
    if (!canRememberLoginHere() || typeof GM === "undefined" || !(GM == null ? void 0 : GM.getValue)) return null;
    const saved = await GM.getValue(preferenceKey, null);
    const now = Math.floor(Date.now() / 1e3);
    if (!saved || typeof saved.accountId !== "string" || !/^[1-9]\d*$/.test(saved.accountId) || !Number.isSafeInteger(saved.expiresAtSeconds) || saved.expiresAtSeconds <= now || saved.expiresAtSeconds > now + retentionSeconds) {
      if (saved) await ((_a = GM.setValue) == null ? void 0 : _a.call(GM, preferenceKey, null));
      return null;
    }
    return saved;
  }
  async function rememberLoginDetailed() {
    if (!canRememberLoginHere()) return { ok: false, message: "请在 WeGame 官网打开此菜单。" };
    const expiresAtSeconds = Math.floor(Date.now() / 1e3) + retentionSeconds;
    const result = await saveLoginUntil(expiresAtSeconds);
    if ("error" in result) {
      lastRecheckError = result.error;
      return { ok: false, message: result.error };
    }
    lastRecheckError = null;
    let message = "已在此浏览器保存当前 WeGame 登录，最多 " + LOGIN_RETENTION_DAYS + " 天。";
    if (result.earliestExpirySeconds < expiresAtSeconds) {
      const date = new Date(result.earliestExpirySeconds * 1e3).toLocaleString("zh-CN");
      message += "部分已有登录 Cookie 最早于 " + date + " 到期，沿用其原有期限。";
    }
    const fallback = message + "管理器无法记住此设置，官网重新签发会话 Cookie 后请再次点选菜单。";
    if (typeof GM === "undefined" || !(GM == null ? void 0 : GM.getValue) || !GM.setValue) return { ok: true, message: fallback };
    try {
      await GM.setValue(preferenceKey, { accountId: result.accountId, expiresAtSeconds });
    } catch (e) {
      return { ok: true, message: fallback };
    }
    if (!startObservingLoginUpdates()) {
      return { ok: true, message: message + "当前浏览器仅在打开或切回页面时复查登录。官网提前使票据失效时需重新登录。" };
    }
    return { ok: true, message: message + "官方票据提前失效时需重新登录。" };
  }
  async function rememberLogin() {
    return (await rememberLoginDetailed()).message;
  }
  async function getLoginPersistenceStatus() {
    var _a;
    const baseStatus = {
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
      if (!currentAccountId && typeof GM !== "undefined" && ((_a = GM == null ? void 0 : GM.cookie) == null ? void 0 : _a.list)) {
        const url = location.origin + "/api/v1/wegame.pallas.game.LolBattle/GetSummonerInfo";
        const accountCookies = (await Promise.all([GM.cookie.list({ url, name: "uin" }), GM.cookie.list({ url, name: "p_uin" })])).flat();
        const account = accountCookies.find((cookie) => /^o?0*[1-9]\d*$/.test(cookie.value));
        if (account) currentAccountId = account.value.replace(/^o?0*/, "");
      }
      return {
        enabled: true,
        expiresAtMs: saved.expiresAtSeconds * 1e3,
        matchesCurrentAccount: currentAccountId !== null && currentAccountId === saved.accountId,
        lastError: lastRecheckError,
        retentionDays: LOGIN_RETENTION_DAYS
      };
    } catch (e) {
      return baseStatus;
    }
  }
  async function enableLoginPersistence() {
    const result = await rememberLoginDetailed();
    return { ok: result.ok, message: result.message, status: await getLoginPersistenceStatus() };
  }
  async function disableLoginPersistence() {
    stopObservingLoginUpdates();
    lastRecheckError = null;
    if (typeof GM !== "undefined" && (GM == null ? void 0 : GM.setValue)) {
      try {
        await GM.setValue(preferenceKey, null);
      } catch (e) {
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
  function createLoginPersistenceApi() {
    return {
      getStatus: getLoginPersistenceStatus,
      enable: enableLoginPersistence,
      disable: disableLoginPersistence,
      recheck: recheckRememberedLogin
    };
  }
  var responseObserver;
  var messageListener;
  var cookieStoreListener;
  var observedCookieStore;
  var delayedRecheckTimer;
  function getCookieStore() {
    const candidate = globalThis.cookieStore;
    if (candidate && typeof candidate.addEventListener === "function" && typeof candidate.removeEventListener === "function") {
      return candidate;
    }
    return void 0;
  }
  function scheduleDelayedRecheck() {
    if (delayedRecheckTimer !== void 0) clearTimeout(delayedRecheckTimer);
    delayedRecheckTimer = setTimeout(() => {
      delayedRecheckTimer = void 0;
      void recheckRememberedLogin();
    }, delayedRecheckMs);
  }
  function triggerObservedRecheck() {
    void recheckRememberedLogin();
    scheduleDelayedRecheck();
  }
  function stopObservingLoginUpdates() {
    if (delayedRecheckTimer !== void 0) {
      clearTimeout(delayedRecheckTimer);
      delayedRecheckTimer = void 0;
    }
    if (responseObserver) {
      responseObserver.disconnect();
      responseObserver = void 0;
    }
    if (messageListener && typeof window !== "undefined" && typeof window.removeEventListener === "function") {
      window.removeEventListener("message", messageListener);
      messageListener = void 0;
    }
    if (cookieStoreListener && observedCookieStore) {
      try {
        observedCookieStore.removeEventListener("change", cookieStoreListener);
      } catch (e) {
      }
      cookieStoreListener = void 0;
      observedCookieStore = void 0;
    }
  }
  function startObservingLoginUpdates() {
    var _a;
    let hasResourceObserver = Boolean(responseObserver);
    if (!responseObserver && typeof PerformanceObserver !== "undefined" && ((_a = PerformanceObserver.supportedEntryTypes) == null ? void 0 : _a.includes("resource")) !== false) {
      const originPrefix = location.origin + "/";
      try {
        const observer = new PerformanceObserver((batch) => {
          const hasWeGameResponse = batch.getEntries().some((entry) => {
            const { initiatorType, name } = entry;
            return (initiatorType === "fetch" || initiatorType === "xmlhttprequest") && name.startsWith(originPrefix);
          });
          if (hasWeGameResponse) triggerObservedRecheck();
        });
        observer.observe({ entryTypes: ["resource"] });
        responseObserver = observer;
        hasResourceObserver = true;
      } catch (e) {
      }
    }
    if (!messageListener && typeof window !== "undefined" && typeof window.addEventListener === "function") {
      messageListener = (event) => {
        if (event.origin === location.origin && event.data === "wegame_login_finish") {
          triggerObservedRecheck();
        }
      };
      window.addEventListener("message", messageListener);
    }
    let hasCookieStoreObserver = Boolean(cookieStoreListener);
    if (!cookieStoreListener) {
      const store = getCookieStore();
      if (store) {
        try {
          const listener = (event) => {
            var _a2;
            const hasSessionLoginCookie = (_a2 = event.changed) == null ? void 0 : _a2.some(
              (cookie) => typeof cookie.name === "string" && watchedLoginCookieNames.has(cookie.name) && cookie.expires == null
            );
            if (hasSessionLoginCookie) void recheckRememberedLogin();
          };
          store.addEventListener("change", listener);
          cookieStoreListener = listener;
          observedCookieStore = store;
          hasCookieStoreObserver = true;
        } catch (e) {
        }
      }
    }
    return hasResourceObserver || hasCookieStoreObserver;
  }
  var rechecking = false;
  var recheckPending = false;
  async function recheckRememberedLogin() {
    if (!canRememberLoginHere() || typeof GM === "undefined" || !(GM == null ? void 0 : GM.getValue)) return;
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
      } while (recheckPending);
    } catch (e) {
    } finally {
      rechecking = false;
    }
  }
  function matchesLoginCookie(original, current) {
    return current.name === original.name && current.value === original.value && current.path === original.path && current.domain === original.domain && current.hostOnly === original.hostOnly && current.secure === original.secure && current.httpOnly === original.httpOnly && current.sameSite === original.sameSite && !current.partitionKey && !current.firstPartyDomain;
  }
  async function saveLoginUntil(expirationDate, expectedAccountId) {
    var _a;
    const api = typeof GM === "undefined" ? void 0 : GM == null ? void 0 : GM.cookie;
    if (!(api == null ? void 0 : api.list) || !api.set) return { error: "当前脚本管理器未提供 Cookie 权限，请检查此脚本的授权。" };
    const url = location.origin + "/api/v1/wegame.pallas.game.LolBattle/GetSummonerInfo";
    try {
      const read = (name) => api.list({ url, name });
      const accountCookies = (await Promise.all([read("uin"), read("p_uin")])).flat();
      const account = accountCookies.find((cookie) => /^o?0*[1-9]\d*$/.test(cookie.value));
      if (!account) return { error: "未读到当前账号，请完成 WeGame 登录后再试。" };
      const accountId = account.value.replace(/^o?0*/, "");
      if (expectedAccountId && expectedAccountId !== accountId) {
        return { error: "当前账号已切换，请在新账号下选择保持本机登录。" };
      }
      const tickets = await read("tgp_ticket");
      if (!tickets.some((cookie) => cookie.value)) {
        return { error: "未读到 WeGame 登录票据。请先登录，并确认脚本管理器允许访问 WeGame 的 HttpOnly Cookie。" };
      }
      const cookies = tickets.concat(accountCookies, ...await Promise.all(otherLoginNames.map(read)));
      const pending = cookies.filter((cookie) => cookie.value && cookie.session);
      let earliestExpirySeconds = expirationDate;
      for (const cookie of cookies) {
        if (cookie.value && !cookie.session && cookie.expirationDate !== void 0) {
          earliestExpirySeconds = Math.min(earliestExpirySeconds, cookie.expirationDate);
        }
      }
      const checked = /* @__PURE__ */ new Set();
      for (const cookie of pending) {
        if (cookie.partitionKey || cookie.firstPartyDomain || cookie.sameSite !== "unspecified" && !(cookie.sameSite in sameSiteAttribute)) {
          return { error: "当前票据的保护属性无法完整保留，此次未修改登录 Cookie。" };
        }
        if (cookie.httpOnly && cookie.sameSite !== "unspecified" && !checked.has(cookie.sameSite)) {
          const name = "__Host-lol-tft-check-" + crypto.randomUUID();
          await api.set({
            url,
            name,
            value: "1",
            path: "/",
            httpOnly: true,
            secure: true,
            sameSite: cookie.sameSite,
            expirationDate: Math.floor(Date.now() / 1e3) + 15
          });
          if (!(await read(name)).some((item) => item.httpOnly && item.sameSite === cookie.sameSite)) {
            return { error: "当前脚本管理器无法保留 HttpOnly 票据的 SameSite 属性，此次未修改登录 Cookie。" };
          }
          checked.add(cookie.sameSite);
        }
      }
      const written = [];
      for (const cookie of pending) {
        const current = (await read(cookie.name)).find((item) => matchesLoginCookie(cookie, item));
        if (!current || expirationDate <= Date.now() / 1e3) return { error: "登录状态或保存期限已变化，请确认当前账号后重试。" };
        if (!current.session) {
          earliestExpirySeconds = Math.min(earliestExpirySeconds, (_a = current.expirationDate) != null ? _a : expirationDate);
          continue;
        }
        const { name, value, path, httpOnly, secure } = cookie;
        const domain = cookie.hostOnly ? void 0 : cookie.domain;
        if (httpOnly || cookie.sameSite === "unspecified") {
          await api.set({ url, name, value, path, domain, httpOnly, secure, expirationDate, sameSite: cookie.sameSite });
        } else {
          document.cookie = name + "=" + value + "; Path=" + path + "; Expires=" + new Date(expirationDate * 1e3).toUTCString() + "; SameSite=" + sameSiteAttribute[cookie.sameSite] + (domain ? "; Domain=" + domain : "") + (secure ? "; Secure" : "");
        }
        written.push(cookie);
      }
      const saved = (await Promise.all([...new Set(written.map((cookie) => cookie.name))].map(read))).flat();
      if (!written.every((cookie) => saved.some((item) => matchesLoginCookie(cookie, item) && !item.session && item.expirationDate !== void 0 && Math.abs(item.expirationDate - expirationDate) <= 1))) {
        return { error: "未能完整保存登录状态，请检查脚本的 WeGame Cookie 权限。" };
      }
      return { accountId, earliestExpirySeconds };
    } catch (e) {
      return { error: "未能确认登录状态已保存，请检查脚本的 WeGame Cookie 权限后重试。" };
    }
  }

  // userscript/src/menu.ts
  var PROJECT_HOME = "https://github.com/entyr233/lol-record-helper";
  var OFFICIAL_HELPER_URL = "https://www.wegame.com.cn/helper/lol/";
  var PANEL_HOME_URL = "https://www.wegame.com.cn/?lol_tft_panel=1";
  function openProjectUrl(url) {
    try {
      window.open(url, "_blank", "noopener");
    } catch (e) {
    }
  }
  function registerMenuCommands(openPanel) {
    function openSelfPanelFromMenu() {
      if (isWeGameHost() && window.top === window) {
        void openPanel();
        return;
      }
      openProjectUrl(PANEL_HOME_URL);
    }
    const commands = [
      { title: "打开自建战绩面板", run: openSelfPanelFromMenu },
      { title: "打开官方助手页", run: function() {
        openProjectUrl(OFFICIAL_HELPER_URL);
      } },
      { title: "打开项目主页", run: function() {
        openProjectUrl(PROJECT_HOME);
      } },
      { title: "反馈 / 问题", run: function() {
        openProjectUrl(PROJECT_HOME + "/issues");
      } }
    ];
    if (canRememberLoginHere()) {
      commands.push({ title: "保持本机登录（最多 " + LOGIN_RETENTION_DAYS + " 天）", run: async () => {
        window.alert(await rememberLogin());
      } });
    }
    try {
      if (typeof GM_registerMenuCommand === "function") {
        commands.forEach(function(command) {
          GM_registerMenuCommand(command.title, command.run);
        });
        return;
      }
      if (typeof GM !== "undefined" && GM && typeof GM.registerMenuCommand === "function") {
        const register = GM.registerMenuCommand;
        commands.forEach(function(command) {
          register(command.title, command.run);
        });
      }
    } catch (e) {
    }
  }

  // userscript/src/bridge.ts
  function installHelperTgpBridge() {
    try {
      if (!/^(www\.)?wegame\.com\.cn$/.test(location.hostname)) return;
      if (!/^\/helper\/lol(?:\/|$)/.test(location.pathname)) return;
      const cookies = document.cookie;
      const uinMatch = cookies.match(/(?:^|;\s*)(?:p_)?uin=(o?[0-9]+)/);
      const uin = uinMatch ? String(Number(uinMatch[1].replace(/^o/, ""))) : "";
      if (uin && !/(?:^|;\s*)p_uin=/.test(cookies)) {
        try {
          document.cookie = "p_uin=o" + uin + "; path=/";
        } catch (e) {
        }
      }
      let area = 0;
      try {
        area = Number(localStorage.getItem("lol_tft:lol-tft-helper-area") || 0) || Number(localStorage.getItem("lol_tft:last-area") || 0) || 0;
      } catch (e) {
      }
      const topWin = window.top;
      if (!topWin) return;
      topWin.TGP = topWin.TGP || {};
      topWin.TGP.status = topWin.TGP.status || {};
      if (area) topWin.TGP.status.aid = area;
      if (uin) topWin.TGP.status.uin = uin;
    } catch (e) {
    }
  }
  function isLolQqBridgeHost() {
    return location.hostname === "lol.qq.com" || location.hostname === "mlol.qt.qq.com";
  }
  function installBridge() {
    const wegameOriginRe = /^https:\/\/(www\.)?wegame\.com\.cn$/;
    globalThis.addEventListener("message", function(event) {
      if (!wegameOriginRe.test(event.origin)) return;
      if (!event.source) return;
      const data = event.data;
      if (!data || typeof data !== "object" || !("type" in data) || data.type !== "lol-tft-detail-request") return;
      const request = data;
      if (typeof request.id !== "string" || !request.id) return;
      const source = event.source;
      const url = "https://mlol.qt.qq.com/go/battle_info/get_battle_detail_h5";
      const form = new FormData();
      form.append("uuid", String(request.uuid || ""));
      form.append("area_id", String(request.areaId || ""));
      form.append("game_id", String(request.gameId || ""));
      form.append("start_time", String(request.startTime || ""));
      const opt = { method: "POST", credentials: "include", body: form };
      fetch(url, opt).then(function(r) {
        return r.text().then(function(text) {
          return { text, status: r.status };
        });
      }).then(function(res) {
        source.postMessage({ type: "lol-tft-mlol-response", id: request.id, text: res.text, status: res.status }, event.origin);
      }).catch(function(error) {
        source.postMessage({ type: "lol-tft-mlol-response", id: request.id, error: String(error && error.message || error) }, event.origin);
      });
    });
    notifyReady();
    [500, 1500, 3e3].forEach(function(delay) {
      setTimeout(notifyReady, delay);
    });
    function notifyReady() {
      try {
        if (window.parent && window.parent !== window) {
          let targetOrigin = "*";
          try {
            if (document.referrer) targetOrigin = new URL(document.referrer).origin;
          } catch (e) {
          }
          window.parent.postMessage({ type: "lol-tft-bridge-ready" }, targetOrigin);
        }
      } catch (e) {
      }
    }
  }

  // userscript/src/loader.ts
  function normalizeUiText(text) {
    return String(text != null ? text : "").replace(/\r\n/g, "\n");
  }
  function buildUiUrls(repo, version) {
    return [
      "https://github.com/" + repo + "/releases/download/" + version + "/lol-tft-ui.js",
      "https://cdn.jsdelivr.net/gh/" + repo + "@ui/versions/" + version + "/lol-tft-ui.js",
      "https://fastly.jsdelivr.net/gh/" + repo + "@ui/versions/" + version + "/lol-tft-ui.js"
    ];
  }
  function sha256Hex(text) {
    const cryptoApi = globalThis.crypto;
    if (!(cryptoApi == null ? void 0 : cryptoApi.subtle) || typeof TextEncoder === "undefined") {
      return Promise.reject(new Error("当前浏览器不支持 UI 完整性校验（缺少 WebCrypto）"));
    }
    return cryptoApi.subtle.digest("SHA-256", new TextEncoder().encode(normalizeUiText(text))).then((buffer) => {
      return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");
    });
  }
  function diagnosticsText(input) {
    var _a;
    const message = input.error instanceof Error ? input.error.message : String((_a = input.error) != null ? _a : "");
    return [
      "LOL 战绩助手 v" + input.version,
      "UI SHA-256: " + input.sha256,
      "URL: " + input.href,
      "UA: " + input.userAgent,
      "错误: " + message
    ].join("\n");
  }
  function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
  }
  function createUiLoader(warn) {
    const UI_RESOURCE = "lol-tft-ui";
    const UI_TAG = "v2.25.0";
    const UI_URLS = buildUiUrls("entyr233/lol-record-helper", UI_TAG);
    const UI_URL = UI_URLS[0];
    const UI_SHA256 = "240458178fb0c4ec608e9276464ddc051fe652cec3d88b64c38191670fd33fa0";
    let libCache = null;
    let libPromise = null;
    function verifyAndEvaluate(text) {
      return sha256Hex(text).then(function(hash) {
        if (!UI_SHA256 || hash !== UI_SHA256) {
          throw new Error("UI 资源完整性校验失败（可能被篡改或版本不匹配），已拒绝执行");
        }
        return evaluateLib(normalizeUiText(text));
      });
    }
    function getLib() {
      if (libCache) return libCache;
      try {
        if (typeof LolTft !== "undefined" && LolTft && typeof LolTft.mountLolTft === "function") return LolTft;
      } catch (e) {
      }
      try {
        if (typeof unsafeWindow !== "undefined" && unsafeWindow && unsafeWindow.LolTft) return unsafeWindow.LolTft;
      } catch (e) {
      }
      try {
        if (window.LolTft && typeof window.LolTft.mountLolTft === "function") return window.LolTft;
      } catch (e) {
      }
      return null;
    }
    function evaluateLib(text) {
      try {
        const factory = new Function(text + "\n;return (typeof LolTft !== 'undefined' ? LolTft : null);");
        const evaluated = factory();
        if (evaluated && typeof evaluated.mountLolTft === "function") return evaluated;
      } catch (error) {
        warn("new Function 执行 UI 失败，尝试页面注入：", error);
      }
      const script = document.createElement("script");
      script.textContent = text;
      (document.head || document.documentElement).appendChild(script);
      script.remove();
      let pageLib = null;
      try {
        pageLib = typeof unsafeWindow !== "undefined" && unsafeWindow && unsafeWindow.LolTft || window.LolTft || null;
      } catch (e) {
      }
      if (pageLib && typeof pageLib.mountLolTft === "function") return pageLib;
      throw new Error("UI bundle 无法执行（可能被页面 CSP 拦截）");
    }
    function requestUiTextFrom(url) {
      return new Promise(function(resolve, reject) {
        if (typeof GM_xmlhttpRequest === "function") {
          GM_xmlhttpRequest({
            method: "GET",
            url,
            timeout: 3e4,
            onload: function(response) {
              if (response.status >= 200 && response.status < 300 && response.responseText) resolve(response.responseText);
              else reject(new Error("HTTP " + response.status + "：" + url));
            },
            onerror: function() {
              reject(new Error("网络错误：" + url));
            },
            ontimeout: function() {
              reject(new Error("请求超时：" + url));
            }
          });
          return;
        }
        if (typeof fetch === "function") {
          fetch(url, { credentials: "omit" }).then(function(response) {
            if (!response.ok) throw new Error("HTTP " + response.status + "：" + url);
            return response.text();
          }).then(resolve, function(error) {
            reject(error && error.message ? error : new Error("网络错误：" + url));
          });
          return;
        }
        reject(new Error("当前环境无法加载 UI bundle"));
      });
    }
    function requestUiText() {
      const failures = [];
      function tryAt(index) {
        if (index >= UI_URLS.length) {
          return Promise.reject(new Error("全部 UI 源加载失败：" + failures.join("；")));
        }
        return requestUiTextFrom(UI_URLS[index]).then(verifyAndEvaluate).catch(function(error) {
          failures.push(errorMessage(error));
          return tryAt(index + 1);
        });
      }
      return tryAt(0);
    }
    function ensureLib() {
      const current = getLib();
      if (current) return Promise.resolve(current);
      if (libPromise) return libPromise;
      let resourceText = "";
      try {
        if (typeof GM_getResourceText === "function") resourceText = GM_getResourceText(UI_RESOURCE) || "";
      } catch (e) {
      }
      let task;
      if (resourceText) {
        task = verifyAndEvaluate(resourceText).catch(function(error) {
          warn("内置 UI 校验/解析失败，尝试从固定 tag 的 CDN 重新下载：", error);
          return requestUiText().catch(function(remoteError) {
            const first = errorMessage(error);
            const second = errorMessage(remoteError);
            throw new Error("内置 UI 校验失败：" + first + "；远端重试失败：" + second);
          });
        });
      } else {
        task = requestUiText();
      }
      libPromise = task.then(function(loaded) {
        libCache = loaded;
        return loaded;
      });
      libPromise.then(function() {
        libPromise = null;
      }, function() {
        libPromise = null;
      });
      return libPromise;
    }
    return { getLib, ensureLib, UI_URL, UI_SHA256 };
  }

  // userscript/src/overlay.ts
  function createPanel(log, warn, loginPersistence) {
    const VERSION = "2.25.0";
    const Z = "2147483000";
    const STYLE_ID = "lol-tft-entry-style";
    function officialHelperUrl() {
      let area = "";
      try {
        area = String(localStorage.getItem("lol_tft:last-area") || "").trim();
      } catch (e) {
      }
      if (!area) return "https://www.wegame.com.cn/helper/lol/#/info/selection";
      const match = document.cookie.match(/(?:^|;\s*)(?:uin|p_uin)=([^;]*)/);
      const raw = match ? decodeURIComponent(match[1]) : "";
      const uin = raw.replace(/^o/, "").replace(/\D/g, "");
      const query = new URLSearchParams();
      if (uin) query.set("uin", String(Number(uin)));
      query.set("area_id", area);
      query.set("account_type", "1");
      return "https://www.wegame.com.cn/helper/lol/#/life/overview?" + query.toString();
    }
    let mounted = null;
    let overlay = null;
    let loading = false;
    let generation = 0;
    let lastFocused = null;
    const { getLib, ensureLib, UI_URL, UI_SHA256 } = createUiLoader(warn);
    function clearHelperLoadError() {
      const existing = document.getElementById("lol-tft-helper-error");
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
    }
    function showHelperLoadError(error) {
      if (!isHelperPage() || document.getElementById("lol-tft-helper-error")) return;
      const box = document.createElement("div");
      box.id = "lol-tft-helper-error";
      box.setAttribute("role", "alert");
      box.style.cssText = [
        "position:fixed;right:18px;bottom:18px;z-index:2147483000;max-width:min(360px,calc(100vw - 36px));",
        "display:flex;flex-direction:column;gap:6px;padding:10px 12px;color:#ddd;background:#1a2026;",
        "border:1px solid #4c463d;border-radius:8px;box-shadow:0 6px 18px rgba(0,0,0,.35);",
        "font:12px/1.6 -apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei',sans-serif;"
      ].join("");
      const title = document.createElement("strong");
      title.textContent = "LOL 助手增强加载失败";
      title.style.color = "#d8bd7e";
      const detail = document.createElement("span");
      detail.textContent = "请检查网络或脚本管理器的资源权限，也可以打开 UI 资源地址后再重试。";
      const row = document.createElement("div");
      row.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;";
      const retry = document.createElement("button");
      retry.type = "button";
      retry.textContent = "重试";
      retry.style.cssText = "padding:4px 10px;color:#d8bd7e;background:#242c37;border:1px solid #4c463d;border-radius:4px;cursor:pointer;";
      retry.addEventListener("click", function() {
        clearHelperLoadError();
        mountHelperPanel();
      });
      const link = document.createElement("a");
      link.href = UI_URL;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "打开 UI 资源";
      link.style.color = "#b59758";
      row.appendChild(retry);
      row.appendChild(link);
      row.appendChild(createCopyDiagnosticsButton(error));
      box.appendChild(title);
      box.appendChild(detail);
      box.appendChild(row);
      if (error) console.warn("[lol-tft] 助手面板加载失败：", error);
      (document.body || document.documentElement).appendChild(box);
    }
    function mountHelperPanel() {
      if (!isHelperPage()) return;
      const current = getLib();
      if (current && typeof current.mountHelperLogin === "function") {
        clearHelperLoadError();
        current.mountHelperLogin(loginPersistence ? { loginPersistence } : void 0);
        return;
      }
      ensureLib().then(function(loaded) {
        clearHelperLoadError();
        if (loaded && typeof loaded.mountHelperLogin === "function") {
          loaded.mountHelperLogin(loginPersistence ? { loginPersistence } : void 0);
        }
      }).catch(function(error) {
        warn("助手面板 UI 加载失败：", error);
        showHelperLoadError(error);
      });
    }
    function injectStyle() {
      if (document.getElementById(STYLE_ID)) return;
      const style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = [
        "#lol-tft-launcher{position:fixed;right:18px;bottom:18px;z-index:" + Z + ";",
        "padding:9px 15px;border-radius:20px;border:1px solid #4c463d;background:#1a2026;color:#b59758;",
        "font:13px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei',sans-serif;",
        "cursor:pointer;box-shadow:0 6px 18px rgba(0,0,0,.35);}",
        "#lol-tft-launcher:hover{background:#232c36;}",
        "#lol-tft-overlay{position:fixed;inset:0;z-index:" + Z + ";display:flex;flex-direction:column;",
        "background:#19212b;color:#ddd;}",
        "#lol-tft-overlay-head{display:flex;flex:none;align-items:center;gap:12px;padding:5px 14px;",
        "background:#1a2026;border-bottom:1px solid #24292e;color:#b59758;",
        "font:12px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei',sans-serif;}",
        ".lol-tft-overlay-links{margin-left:auto;display:flex;align-items:center;gap:12px;",
        "font:12px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei',sans-serif;}",
        ".lol-tft-overlay-links a{color:#9aa4b2;text-decoration:none;white-space:nowrap;}",
        ".lol-tft-overlay-links a:hover{color:#e6c37a;}",
        ".lol-tft-overlay-version{color:#9aa4b2;white-space:nowrap;font:11px/1.4 Consolas,Monaco,monospace;}",
        "#lol-tft-overlay-host{flex:1 1 auto;overflow:auto;}",
        ".lol-tft-overlay-close{padding:3px 10px;border:1px solid #3a4350;border-radius:4px;",
        "background:transparent;color:#b59758;cursor:pointer;font:12px/1.4 inherit;}",
        ".lol-tft-overlay-close:hover{background:rgba(255,255,255,.07);}",
        "@media(max-width:600px){.lol-tft-overlay-links{gap:8px}.lol-tft-overlay-version{display:none}}"
      ].join("");
      (document.head || document.documentElement).appendChild(style);
    }
    function closePanel() {
      generation += 1;
      loading = false;
      document.removeEventListener("keydown", onKeydown);
      if (mounted) {
        try {
          mounted.unmount();
        } catch (e) {
          console.warn("[lol-tft]", e);
        }
        mounted = null;
      }
      if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
      overlay = null;
      document.documentElement.style.overflow = "";
      const launcher = document.getElementById("lol-tft-launcher");
      if (launcher) launcher.style.display = "";
      if (lastFocused && lastFocused.isConnected && typeof lastFocused.focus === "function") {
        try {
          lastFocused.focus();
        } catch (e) {
        }
      }
      lastFocused = null;
    }
    function panelDiagnostics(error) {
      return diagnosticsText({
        version: VERSION,
        sha256: UI_SHA256,
        href: location.href,
        userAgent: navigator.userAgent,
        error
      });
    }
    function copyText(text) {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        return navigator.clipboard.writeText(text);
      }
      return new Promise(function(resolve, reject) {
        try {
          const area = document.createElement("textarea");
          area.value = text;
          area.style.cssText = "position:fixed;left:-9999px;top:0;";
          (document.body || document.documentElement).appendChild(area);
          area.select();
          const ok = document.execCommand("copy");
          area.remove();
          if (ok) resolve();
          else reject(new Error("copy failed"));
        } catch (error) {
          reject(error);
        }
      });
    }
    function createCopyDiagnosticsButton(error) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "复制诊断信息";
      button.style.cssText = "margin-top:6px;padding:4px 10px;color:#d8bd7e;background:#242c37;border:1px solid #4c463d;border-radius:4px;cursor:pointer;font:12px/1.5 inherit;";
      button.addEventListener("click", function() {
        copyText(panelDiagnostics(error)).then(function() {
          button.textContent = "已复制";
          setTimeout(function() {
            button.textContent = "复制诊断信息";
          }, 1500);
        }, function() {
          button.textContent = "复制失败";
          setTimeout(function() {
            button.textContent = "复制诊断信息";
          }, 1500);
        });
      });
      return button;
    }
    async function openPanel() {
      if (loading || overlay) return;
      loading = true;
      lastFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const currentGeneration = ++generation;
      injectStyle();
      const launcher = document.getElementById("lol-tft-launcher");
      if (launcher) launcher.style.display = "none";
      overlay = document.createElement("div");
      const currentOverlay = overlay;
      overlay.id = "lol-tft-overlay";
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.setAttribute("aria-label", "LOL 战绩助手");
      const head = document.createElement("div");
      head.id = "lol-tft-overlay-head";
      const title = document.createElement("span");
      title.textContent = "LOL 战绩助手";
      const links = document.createElement("div");
      links.className = "lol-tft-overlay-links";
      const githubLink = document.createElement("a");
      githubLink.href = "https://github.com/entyr233/lol-record-helper";
      githubLink.target = "_blank";
      githubLink.rel = "noopener noreferrer";
      githubLink.tabIndex = 0;
      githubLink.textContent = "GitHub ↗";
      const helperLink = document.createElement("a");
      helperLink.href = officialHelperUrl();
      helperLink.target = "_blank";
      helperLink.rel = "noopener noreferrer";
      helperLink.tabIndex = 0;
      helperLink.textContent = "官方助手 ↗";
      const version = document.createElement("span");
      version.className = "lol-tft-overlay-version";
      version.textContent = "v" + VERSION;
      links.appendChild(githubLink);
      links.appendChild(helperLink);
      links.appendChild(version);
      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "lol-tft-overlay-close";
      closeBtn.setAttribute("aria-label", "关闭战绩面板");
      closeBtn.textContent = "✕ 关闭 (Esc)";
      closeBtn.addEventListener("click", closePanel);
      head.appendChild(title);
      head.appendChild(links);
      head.appendChild(closeBtn);
      const host = document.createElement("div");
      host.id = "lol-tft-overlay-host";
      host.setAttribute("role", "status");
      host.setAttribute("aria-live", "polite");
      overlay.appendChild(head);
      overlay.appendChild(host);
      document.body.appendChild(overlay);
      document.addEventListener("keydown", onKeydown);
      document.documentElement.style.overflow = "hidden";
      host.textContent = "正在加载战绩界面…";
      try {
        closeBtn.focus();
      } catch (e) {
      }
      let lib;
      try {
        lib = await ensureLib();
      } catch (error) {
        if (currentGeneration !== generation || overlay !== currentOverlay || !host.isConnected) return;
        host.textContent = "战绩界面加载失败：" + errorMessage(error);
        host.appendChild(createCopyDiagnosticsButton(error));
        console.error("[lol-tft]", error);
        if (currentGeneration === generation) loading = false;
        return;
      }
      try {
        if (currentGeneration !== generation || overlay !== currentOverlay || !host.isConnected) return;
        host.textContent = "";
        mounted = lib.mountLolTft(loginPersistence ? { host, loginPersistence } : { host });
        log("面板已挂载");
      } catch (error) {
        if (currentGeneration !== generation || overlay !== currentOverlay || !host.isConnected) return;
        host.textContent = "加载失败：" + errorMessage(error);
        host.appendChild(createCopyDiagnosticsButton(error));
        console.error("[lol-tft]", error);
      } finally {
        if (currentGeneration === generation) loading = false;
      }
    }
    function hasInnerModal(root) {
      if (root.querySelector("[aria-modal='true']:not([hidden])")) return true;
      const all = root.querySelectorAll("*");
      for (let i = 0; i < all.length; i++) {
        const shadow = all[i].shadowRoot;
        if (shadow && hasInnerModal(shadow)) return true;
      }
      return false;
    }
    function collectFocusable(root, requireRects) {
      const selector = "button:not([disabled]),a[href],input:not([disabled]):not([type='hidden']),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex='-1'])";
      const hasLayout = requireRects != null ? requireRects : root instanceof Element && root.getClientRects().length > 0;
      let result = Array.from(root.querySelectorAll(selector));
      const all = root.querySelectorAll("*");
      for (let i = 0; i < all.length; i++) {
        const shadow = all[i].shadowRoot;
        if (shadow) result = result.concat(collectFocusable(shadow, hasLayout));
      }
      return result.filter(function(el) {
        if (el.hidden || el.closest("[hidden]")) return false;
        const tabIndex = el.getAttribute("tabindex");
        if (tabIndex !== null && Number(tabIndex) < 0) return false;
        if (hasLayout && el.getClientRects().length === 0) return false;
        return true;
      });
    }
    function onKeydown(event) {
      var _a;
      if (!overlay || !overlay.isConnected) return;
      if (event.defaultPrevented || event.isComposing) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (hasInnerModal(overlay)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        closePanel();
        return;
      }
      if (event.key !== "Tab") return;
      const items = collectFocusable(overlay);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      let active = document.activeElement;
      while ((_a = active == null ? void 0 : active.shadowRoot) == null ? void 0 : _a.activeElement) active = active.shadowRoot.activeElement;
      if (!items.includes(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }
    return { openPanel, closePanel, injectStyle, mountHelperPanel };
  }

  // userscript/src/launcher.ts
  function mountLauncher(panel, log, warn) {
    const { openPanel, injectStyle, mountHelperPanel } = panel;
    if (!canUsePanelHere()) {
      log("非 WeGame 页面：仅注册脚本菜单，不注入悬浮按钮");
      return;
    }
    if (document.getElementById("lol-tft-launcher")) return;
    try {
      injectStyle();
      const parent = document.body || document.documentElement;
      if (!parent) {
        warn("document.body 还不存在，稍后重试");
        setTimeout(() => mountLauncher(panel, log, warn), 800);
        return;
      }
      mountHelperPanel();
      if (isHelperPage()) {
        log("助手页使用内嵌面板，跳过悬浮按钮");
        return;
      }
      const launcher = document.createElement("button");
      launcher.id = "lol-tft-launcher";
      launcher.type = "button";
      launcher.setAttribute("aria-label", "打开 LOL 战绩助手");
      launcher.textContent = "LOL 战绩助手";
      launcher.title = "打开 LOL 战绩助手（同源请求，自动使用当前登录态）";
      launcher.addEventListener("click", () => {
        launcher.focus();
        void openPanel();
      });
      parent.appendChild(launcher);
      log("入口按钮已挂载", parent === document.body ? "body" : "html");
    } catch (error) {
      warn("入口按钮挂载失败：", error);
    }
  }

  // userscript/src/shell.ts
  function startShell() {
    const VERSION = "2.25.0";
    registerMenuCommands(() => openPanel());
    installHelperTgpBridge();
    if (isLolQqBridgeHost()) {
      installBridge();
      return;
    }
    if (window.top !== window) return;
    const loginPersistence = canRememberLoginHere() ? createLoginPersistenceApi() : void 0;
    if (loginPersistence) {
      window.addEventListener("pageshow", recheckRememberedLogin);
      window.addEventListener("pagehide", () => {
        void recheckRememberedLogin();
      });
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") void recheckRememberedLogin();
      });
      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", () => {
          void recheckRememberedLogin();
        }, { once: true });
      } else {
        void recheckRememberedLogin();
      }
    }
    const log = (...args) => console.log("[lol-tft] v" + VERSION, ...args);
    const warn = (...args) => console.warn("[lol-tft] v" + VERSION, ...args);
    const panel = createPanel(log, warn, loginPersistence);
    const { openPanel, closePanel } = panel;
    function expose() {
      const api = { version: VERSION, open: openPanel, close: closePanel };
      try {
        if (typeof unsafeWindow !== "undefined" && unsafeWindow) unsafeWindow.__LOL_TFT__ = api;
      } catch (e) {
      }
      try {
        window.__LOL_TFT__ = api;
      } catch (e) {
      }
    }
    function consumePanelParam() {
      try {
        const search = location.search || "";
        if (search.indexOf("lol_tft_panel=1") < 0) return false;
        try {
          const url = new URL(location.href);
          url.searchParams.delete("lol_tft_panel");
          history.replaceState(null, "", url.pathname + url.search + url.hash);
        } catch (e) {
        }
        return true;
      } catch (e) {
        return false;
      }
    }
    function bootstrap() {
      try {
        expose();
        const autoOpen = canUsePanelHere() && consumePanelParam();
        const start = function() {
          mountLauncher(panel, log, warn);
          if (autoOpen) void openPanel();
        };
        if (!document.body) {
          warn("body 尚未就绪，等待 DOMContentLoaded");
          document.addEventListener("DOMContentLoaded", start, { once: true });
          return;
        }
        start();
      } catch (error) {
        warn("初始化失败：", error);
      }
    }
    log("脚本已注入", location.href);
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", bootstrap, { once: true });
    } else {
      bootstrap();
    }
  }
  startShell();
})();
