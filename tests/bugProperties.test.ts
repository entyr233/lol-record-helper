import { readFileSync } from "node:fs";
import { defineComponent, ref } from "vue";
import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BattleDetailPlayer, { DAMAGE_LEGEND } from "../src/components/BattleDetailPlayer.vue";
import BattleListItem from "../src/components/BattleListItem.vue";
import { useDialogFocus } from "../src/composables/useDialogFocus";
import { favoriteKey, MAX_FAVORITES, useFavorites, type FavoriteEntry } from "../src/composables/useFavorites";
import { barPercent, kdaRatio } from "../src/utils/format";
import AramView from "../src/views/AramView.vue";
import { __setAramggOverviewForTest } from "../src/composables/useAramgg";
import type { AramggAugment, AramggOverview } from "../src/api/aramgg";
import type { BattleSummary, PlayerDetail } from "../src/api/types";
import { useBattleList } from "../src/composables/useBattleList";
import { clearBattleFeedCache } from "../src/composables/useBattleFeed";
import {
  disableLoginPersistence,
  enableLoginPersistence,
  recheckRememberedLogin,
  rememberLogin
} from "../userscript/src/rememberLogin";
import type { LoginCookie } from "../userscript/src/types";

const mockGetBattleList = vi.hoisted(() => vi.fn());
vi.mock("../src/api/client", () => ({ lolBattleApi: { getBattleList: mockGetBattleList } }));
vi.mock("../src/api/staticData", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api/staticData")>();
  return {
    ...actual,
    championName: (id: number) => "英雄" + id,
    ensureChampionNames: async () => undefined
  };
});

/** 确定性伪随机数（Mulberry32），避免引入第三方属性测试库并保证每次 CI 失败可复现。 */
function createPrng(seed: number) {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int(min: number, max: number): number {
      return min + Math.floor(next() * (max - min + 1));
    },
    bool(prob = 0.5): boolean {
      return next() < prob;
    },
    pick<T>(items: readonly T[]): T {
      return items[Math.floor(next() * items.length)];
    },
    subset<T>(items: readonly T[], prob = 0.5): T[] {
      return items.filter(() => next() < prob);
    }
  };
}

function hexLuminance(hex: string): number {
  const channels = [1, 3, 5].map((offset) => {
    const channel = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = hexLuminance(fgHex);
  const l2 = hexLuminance(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const WEGAME_ORIGIN = "https://www.wegame.com.cn";
const ALL_OPTIONAL_LOGIN_COOKIES = [
  "tgp_id", "skey", "p_skey", "pt2gguin", "pt4_token",
  "tgp_biz_ticket", "tgp_bind_ticket", "tgp_user_type", "tgp_env", "client_type", "region"
] as const;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  useFavorites().clear();
  clearBattleFeedCache();
  mockGetBattleList.mockReset();
  vi.restoreAllMocks();
});

afterEach(async () => {
  await disableLoginPersistence();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("已修缺陷属性测试（Property-Based Tests）", () => {
  it("属性 1（v2.24.0 / v2.25.0 登录持久化）：任意登录 Cookie 子集与无关 Cookie 混合时，只持久化白名单会话项、保留已有到期时间且不触碰无关项", async () => {
    const rng = createPrng(2026120901);
    const daySeconds = 24 * 60 * 60;

    for (let trial = 0; trial < 50; trial += 1) {
      vi.stubGlobal("location", new URL(WEGAME_ORIGIN));
      const now = 1_800_000_000 + trial * 1000;
      vi.spyOn(Date, "now").mockReturnValue(now * 1000);
      const targetExpiry = now + 30 * daySeconds;
      const accountDigits = String(rng.int(10000, 999_999_999));

      const makeCookie = (name: string, session: boolean, expirationDate?: number, httpOnly = false): LoginCookie => ({
        name,
        value: name === "uin" || name === "p_uin" ? "o0" + accountDigits : "val-" + name + "-" + trial,
        hostOnly: true,
        domain: "www.wegame.com.cn",
        path: "/",
        secure: true,
        httpOnly,
        session,
        expirationDate,
        sameSite: "unspecified"
      });

      const store: LoginCookie[] = [];
      const ticketSession = rng.bool();
      const ticketExpiry = ticketSession ? undefined : now + rng.int(1, 60) * daySeconds;
      store.push(makeCookie("tgp_ticket", ticketSession, ticketExpiry, true));
      store.push(makeCookie(rng.bool() ? "uin" : "p_uin", rng.bool(), undefined, false));
      if (!store[1].session) store[1].expirationDate = now + rng.int(1, 45) * daySeconds;

      for (const name of rng.subset(ALL_OPTIONAL_LOGIN_COOKIES, 0.6)) {
        const isSession = rng.bool();
        store.push(makeCookie(name, isSession, isSession ? undefined : now + rng.int(1, 50) * daySeconds));
      }

      const unrelatedNames = Array.from({ length: rng.int(1, 4) }, (_, idx) => `unrelated_${trial}_${idx}`);
      for (const name of unrelatedNames) {
        store.push(makeCookie(name, true));
      }

      const originalNonSessionExpiries = new Map<string, number>();
      let expectedEarliest = targetExpiry;
      for (const cookie of store) {
        if (!unrelatedNames.includes(cookie.name) && !cookie.session && cookie.expirationDate !== undefined) {
          originalNonSessionExpiries.set(cookie.name, cookie.expirationDate);
          expectedEarliest = Math.min(expectedEarliest, cookie.expirationDate);
        }
      }

      const queriedNames = new Set<string>();
      const writtenNames = new Set<string>();
      const list = vi.fn(async ({ name }: { name: string }) => {
        queriedNames.add(name);
        return store.filter((cookie) => cookie.name === name).map((cookie) => ({ ...cookie }));
      });
      const set = vi.fn(async (item: { name: string; expirationDate: number }) => {
        writtenNames.add(item.name);
        const match = store.find((cookie) => cookie.name === item.name);
        if (match) {
          match.session = false;
          match.expirationDate = item.expirationDate;
        }
      });
      vi.stubGlobal("GM", { cookie: { list, set }, getValue: vi.fn(), setValue: vi.fn() });

      const message = await rememberLogin();
      expect(message).toContain("已在此浏览器保存当前 WeGame 登录");

      // 不变量 1：所有白名单会话项全部转为持久化并设为 30 天；非会话项保留原到期时间
      for (const cookie of store) {
        if (unrelatedNames.includes(cookie.name)) {
          expect(cookie.session).toBe(true);
          expect(queriedNames.has(cookie.name)).toBe(false);
          expect(writtenNames.has(cookie.name)).toBe(false);
        } else if (originalNonSessionExpiries.has(cookie.name)) {
          expect(cookie.expirationDate).toBe(originalNonSessionExpiries.get(cookie.name));
          expect(writtenNames.has(cookie.name)).toBe(false);
        } else {
          expect(cookie.session).toBe(false);
          expect(cookie.expirationDate).toBe(targetExpiry);
        }
      }

      // 不变量 2：若有早于 30 天的已有期限，提示必须包含精确最早日期
      if (expectedEarliest < targetExpiry) {
        expect(message).toContain(new Date(expectedEarliest * 1000).toLocaleString("zh-CN"));
      }
      await disableLoginPersistence();
    }
  });

  it("属性 2（v2.25.0 事件与账号隔离）：跨域消息/非会话 CookieStore/切换账号永不越权改写，同源登录与会话重写必恢复，关闭永不删 Cookie", async () => {
    const rng = createPrng(2026120902);
    const foreignOrigins = ["https://evil.example", "http://www.wegame.com.cn", "https://xui.ptlogin2.qq.com"];

    for (let trial = 0; trial < 30; trial += 1) {
      vi.stubGlobal("location", new URL(WEGAME_ORIGIN));
      const now = 1_800_100_000 + trial * 1000;
      vi.spyOn(Date, "now").mockReturnValue(now * 1000);
      const accountA = String(rng.int(10000, 499_999));
      const accountB = String(rng.int(500_000, 999_999));
      const watchedName = rng.pick(ALL_OPTIONAL_LOGIN_COOKIES);

      const listeners: Array<(event: { changed?: Array<{ name?: string; expires?: number | null }> }) => void> = [];
      vi.stubGlobal("cookieStore", {
        addEventListener: (_type: string, fn: (event: { changed?: Array<{ name?: string; expires?: number | null }> }) => void) => listeners.push(fn),
        removeEventListener: (_type: string, fn: (event: { changed?: Array<{ name?: string; expires?: number | null }> }) => void) => {
          const i = listeners.indexOf(fn);
          if (i >= 0) listeners.splice(i, 1);
        }
      });

      const store: LoginCookie[] = [
        { name: "tgp_ticket", value: "tk-" + trial, hostOnly: true, domain: "www.wegame.com.cn", path: "/", secure: true, httpOnly: true, session: true, sameSite: "unspecified" },
        { name: "uin", value: "o" + accountA, hostOnly: true, domain: "www.wegame.com.cn", path: "/", secure: true, httpOnly: false, session: true, sameSite: "unspecified" },
        { name: watchedName, value: "w-" + trial, hostOnly: true, domain: "www.wegame.com.cn", path: "/", secure: true, httpOnly: false, session: true, sameSite: "unspecified" }
      ];
      let pref: { accountId: string; expiresAtSeconds: number } | null = null;
      const list = vi.fn(async ({ name }: { name: string }) => store.filter((c) => c.name === name).map((c) => ({ ...c })));
      const set = vi.fn(async (item: { name: string; expirationDate: number }) => {
        const target = store.find((c) => c.name === item.name);
        if (target) {
          target.session = false;
          target.expirationDate = item.expirationDate;
        }
      });
      vi.stubGlobal("GM", {
        cookie: { list, set },
        getValue: vi.fn(async () => pref),
        setValue: vi.fn(async (_k: string, v: typeof pref) => { pref = v; })
      });

      const enabled = await enableLoginPersistence();
      expect(enabled.ok).toBe(true);
      expect(listeners).toHaveLength(1);

      // 跨域消息、非登录事件、已有 expires 的 CookieStore 变更均不得触发写入
      set.mockClear();
      window.dispatchEvent(new MessageEvent("message", { origin: rng.pick(foreignOrigins), data: "wegame_login_finish" }));
      window.dispatchEvent(new MessageEvent("message", { origin: WEGAME_ORIGIN, data: "other_event" }));
      listeners[0]({ changed: [{ name: watchedName, expires: Date.now() + 60_000 }, { name: "other_cookie", expires: null }] });
      await flushPromises();
      expect(set).not.toHaveBeenCalled();

      // 同源登录完成与会话 CookieStore 变更必须恢复持久化
      store[0].session = true;
      store[0].expirationDate = undefined;
      window.dispatchEvent(new MessageEvent("message", { origin: WEGAME_ORIGIN, data: "wegame_login_finish" }));
      await flushPromises();
      expect(store[0].session).toBe(false);

      store[2].session = true;
      store[2].expirationDate = undefined;
      listeners[0]({ changed: [{ name: watchedName, expires: null }] });
      await flushPromises();
      expect(store[2].session).toBe(false);

      // 切换账号后绝不读取 tgp_ticket 或写入任何 Cookie
      list.mockClear();
      set.mockClear();
      store[1].value = "o" + accountB;
      store[0].session = true;
      await recheckRememberedLogin();
      expect(list.mock.calls.map(([filter]) => filter.name)).toEqual(["uin", "p_uin"]);
      expect(set).not.toHaveBeenCalled();

      // 关闭保持登录：移除监听、清除偏好，绝不删除现有 Cookie
      const beforeCount = store.length;
      const disabled = await disableLoginPersistence();
      expect(disabled.ok).toBe(true);
      expect(listeners).toHaveLength(0);
      expect(store).toHaveLength(beforeCount);
    }
  });

  it("属性 3（v2.24.1 P0 弹窗焦点与 Esc）：任意按钮数与干扰节点、任意 Tab/Shift+Tab/Esc 序列下焦点永不逃逸且关闭必恢复焦点", async () => {
    const rng = createPrng(2026120903);

    for (let trial = 0; trial < 35; trial += 1) {
      const opener = document.createElement("button");
      opener.type = "button";
      opener.textContent = "opener-" + trial;
      document.body.appendChild(opener);
      opener.focus();

      const enabledCount = rng.int(1, 7);
      const disabledCount = rng.int(0, 3);
      const closed = vi.fn();

      const Dialog = defineComponent({
        setup() {
          const dialogRef = ref<HTMLElement | null>(null);
          const firstRef = ref<HTMLButtonElement | null>(null);
          useDialogFocus({ dialogRef, initialFocusRef: firstRef, onClose: closed });
          return { dialogRef, firstRef, enabledCount, disabledCount };
        },
        template: `
          <div ref="dialogRef" role="dialog" aria-modal="true">
            <button ref="firstRef" type="button" class="en-0">btn-0</button>
            <button v-for="i in enabledCount - 1" :key="'e' + i" type="button" :class="'en-' + i">btn-{{ i }}</button>
            <button v-for="j in disabledCount" :key="'d' + j" type="button" disabled>dis-{{ j }}</button>
            <button type="button" hidden>hid</button>
          </div>
        `
      });

      const wrapper = mount(Dialog, { attachTo: document.body });
      await flushPromises();

      const focusables = Array.from(
        (wrapper.element as HTMLElement).querySelectorAll<HTMLButtonElement>("button:not([disabled]):not([hidden])")
      );
      expect(focusables).toHaveLength(enabledCount);
      expect(document.activeElement).toBe(focusables[0]);

      // 模拟随机步数的 Tab / Shift+Tab 边界回绕：焦点始终停留在有效集合内
      for (let step = 0; step < 12; step += 1) {
        const shiftKey = rng.bool();
        const atBoundary = shiftKey ? focusables[0] : focusables[focusables.length - 1];
        atBoundary.focus();
        const ev = new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
        atBoundary.dispatchEvent(ev);
        expect(ev.defaultPrevented).toBe(true);
        const expected = shiftKey ? focusables[focusables.length - 1] : focusables[0];
        expect(document.activeElement).toBe(expected);
        expect(focusables.includes(document.activeElement as HTMLButtonElement)).toBe(true);
      }

      // 带修饰键或已被消费的 Escape 不得触发关闭
      const parentEsc = vi.fn();
      document.addEventListener("keydown", parentEsc);
      try {
        focusables[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", ctrlKey: true, bubbles: true, cancelable: true }));
        expect(closed).not.toHaveBeenCalled();

        // 正常 Escape 只触发一次 onClose 且阻止继续冒泡到外层浮层
        parentEsc.mockClear();
        const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
        focusables[rng.int(0, focusables.length - 1)].dispatchEvent(esc);
        expect(closed).toHaveBeenCalledTimes(1);
        expect(esc.defaultPrevented).toBe(true);
        expect(parentEsc).not.toHaveBeenCalled();
      } finally {
        document.removeEventListener("keydown", parentEsc);
      }

      wrapper.unmount();
      expect(document.activeElement).toBe(opener);
      opener.remove();
    }
  });

  it("属性 4（v2.24.1 P1 对比度 & 样式变量完整性）：所有 CSS var 引用均已定义，所有语义前景/背景色组合均满足 WCAG AA (>= 4.5:1)", () => {
    const css = readFileSync("src/styles/app.css", "utf8");
    const definedVars = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
    const referencedWithoutFallback = [...css.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)].map((m) => m[1]);
    const undefinedRefs = [...new Set(referencedWithoutFallback.filter((name) => !definedVars.has(name)))];
    expect(undefinedRefs).toEqual([]);

    const hostBlock = css.match(/:host\s*\{([\s\S]*?)\}/)?.[1] ?? "";
    const palette: Record<string, string> = {};
    for (const match of hostBlock.matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) {
      palette[match[1]] = match[2];
    }

    const backgrounds = ["--bg-page", "--bg-panel", "--bg-hover", "--bg-input", "--bg-elevated", "--bg-deep"];
    const foregrounds = ["--text-primary", "--text-secondary", "--text-muted", "--accent", "--accent-bright", "--win", "--loss", "--danger"];
    for (const fg of foregrounds) {
      for (const bg of backgrounds) {
        expect(contrastRatio(palette[fg], palette[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }

    // 伤害图例固定四色且均在主面板背景上可读（>= 4.5:1）
    expect(new Set(DAMAGE_LEGEND.map((item) => item.key)).size).toBe(4);
    expect(new Set(DAMAGE_LEGEND.map((item) => item.color)).size).toBe(4);
    for (const bar of DAMAGE_LEGEND) {
      expect(contrastRatio(bar.color, palette["--bg-panel"]), `${bar.key} legend color`).toBeGreaterThanOrEqual(4.5);
    }

    // 桌面中宽 1101px-1360px 防裁切媒体查询契约仍保留
    expect(css).toContain("max-width: 1360px");
  });

  it("属性 5（v2.24.2 KDA / Perfect & v2.24.1 伤害条百分比）：任意非负 K/D/A 均满足 Perfect 判定、有限性与单调性，barPercent 恒落 [0%, 100%]", () => {
    const rng = createPrng(2026120905);

    for (let trial = 0; trial < 100; trial += 1) {
      const k = rng.int(0, 40);
      const d = rng.bool(0.25) ? 0 : rng.int(1, 30);
      const a = rng.int(0, 50);

      const ratio = kdaRatio(k, d, a);
      expect(Number.isFinite(ratio)).toBe(true);
      expect(ratio).toBeGreaterThanOrEqual(0);
      expect(kdaRatio(k + 1, d, a)).toBeGreaterThanOrEqual(ratio);
      expect(kdaRatio(k, d, a + 1)).toBeGreaterThanOrEqual(ratio);
      if (d >= 1) expect(kdaRatio(k, d + 1, a)).toBeLessThanOrEqual(ratio);

      // 抽样挂载 BattleListItem 验证渲染口径与 Perfect 不变量
      if (trial < 25) {
        const wrapper = mount(BattleListItem, {
          props: {
            index: trial,
            battle: {
              game_id: "g" + trial,
              game_start_time: "1700000000000",
              game_time_played: 1500,
              game_queue_id: 420,
              champion_id: 1,
              win: "Win",
              kills: k,
              deaths: d,
              assists: a
            }
          }
        });
        const sub = wrapper.get(".battle-kda-sub").text();
        expect(sub).not.toContain("Infinity");
        expect(sub).not.toContain("NaN");
        if (d === 0 && k + a > 0) expect(sub).toBe("Perfect");
        else expect(sub).toBe(ratio.toFixed(2) + " KDA");
        wrapper.unmount();
      }

      // barPercent 对任意数值（含负数、超上限、0、NaN、Infinity）均输出合法 [0%, 100%]
      const rawValue = rng.pick([-50, 0, rng.int(1, 50000), Number.NaN, Number.POSITIVE_INFINITY]);
      const rawMax = rng.pick([-10, 0, rng.int(1, 40000), Number.NaN, Number.POSITIVE_INFINITY]);
      const pct = barPercent(rawValue, rawMax);
      expect(pct).toMatch(/^\d+(\.\d+)?%$/);
      const numeric = parseFloat(pct);
      expect(numeric).toBeGreaterThanOrEqual(0);
      expect(numeric).toBeLessThanOrEqual(100);
    }
  });

  it("属性 6（v2.24.2 海克斯榜单排序）：任意随机胜率/选取率/强度（含缺失值）在三列升降序下均为严格置换、单调有序且缺失值恒沉底", async () => {
    const rng = createPrng(2026120906);
    const sortButtons = [
      { label: "胜率", key: "winRate" as const, initialDir: "desc" as const },
      { label: "选取率", key: "pickRate" as const, initialDir: "desc" as const },
      { label: "强度", key: "tier" as const, initialDir: "asc" as const }
    ];

    for (let trial = 0; trial < 20; trial += 1) {
      const count = rng.int(3, 12);
      const augments: AramggAugment[] = Array.from({ length: count }, (_, idx) => ({
        id: 1000 + idx,
        name: `强化_${trial}_${idx}`,
        rarity: (idx % 3) as 0 | 1 | 2,
        rarityName: (["silver", "gold", "prismatic"] as const)[idx % 3],
        rarityDisplayName: (["白银", "黄金", "棱彩"] as const)[idx % 3],
        iconUrl: null,
        description: "desc",
        tooltip: "",
        stats: {
          tier: rng.bool(0.2) ? null : rng.int(1, 5),
          wins: null,
          games: null,
          winRate: rng.bool(0.2) ? null : Number((0.4 + rng.next() * 0.25).toFixed(4)),
          pickRate: rng.bool(0.2) ? null : Number((0.01 + rng.next() * 0.3).toFixed(4)),
          gamePatch: "16.21",
          date: "2026-10-23",
          source: "tencent",
          region: "CN"
        },
        topChampions: []
      }));
      const byName = new Map(augments.map((item) => [item.name, item]));
      const overview: AramggOverview = {
        dataVersion: "16.21.2",
        gamePatch: "16.21",
        generatedAt: "2026-10-24T00:00:00Z",
        augments,
        champions: []
      };
      __setAramggOverviewForTest(overview);

      const wrapper = mount(AramView);
      await flushPromises();

      const assertOrder = (key: "winRate" | "pickRate" | "tier", dir: "asc" | "desc") => {
        const renderedNames = wrapper.findAll(".aram-row .aram-name b").map((node) => node.text());
        // 不变量 1：精确置换（无丢失无重复）
        expect([...renderedNames].sort()).toEqual([...byName.keys()].sort());
        // 不变量 2：按排序键单调且缺失值恒在非缺失值之后
        const values = renderedNames.map((name) => byName.get(name)!.stats?.[key] ?? null);
        let seenNull = false;
        for (let i = 0; i < values.length; i += 1) {
          const cur = values[i];
          if (cur === null) {
            seenNull = true;
            continue;
          }
          expect(seenNull).toBe(false);
          if (i > 0 && values[i - 1] !== null) {
            const prev = values[i - 1]!;
            if (dir === "desc") expect(prev).toBeGreaterThanOrEqual(cur);
            else expect(prev).toBeLessThanOrEqual(cur);
          }
        }
      };

      // 依次测试每列的默认方向与翻转方向
      for (const column of sortButtons) {
        const btn = wrapper.findAll(".aram-sort-btn").find((b) => b.text().startsWith(column.label))!;
        // 默认已是 winRate desc：点一次会翻转，先点另一列切回或在循环中记录当前方向
        await btn.trigger("click");
        const firstDir: "asc" | "desc" = btn.text().includes("↑") ? "asc" : "desc";
        assertOrder(column.key, firstDir);

        await btn.trigger("click");
        const secondDir: "asc" | "desc" = btn.text().includes("↑") ? "asc" : "desc";
        expect(secondDir).not.toBe(firstDir);
        assertOrder(column.key, secondDir);
      }

      wrapper.unmount();
    }
  });

  it("属性 7（v2.24.2 常用英雄筛选对合律）：对任意对局列表，选中英雄只保留该英雄对局，再次取消必还原完整集合", async () => {
    const rng = createPrng(2026120907);
    const champPool = [1, 17, 64, 157, 222];

    for (let trial = 0; trial < 25; trial += 1) {
      clearBattleFeedCache();
      const total = rng.int(1, 10);
      const battles: BattleSummary[] = Array.from({ length: total }, (_, idx) => ({
        game_id: `t${trial}_g${idx}`,
        game_start_time: String(Date.now() - idx * 3_600_000),
        game_time_played: 1600,
        game_queue_id: 420,
        champion_id: rng.pick(champPool),
        win: rng.bool() ? "Win" : "Fail",
        kills: rng.int(0, 20),
        deaths: rng.int(0, 15),
        assists: rng.int(0, 20)
      }));
      mockGetBattleList.mockResolvedValue(battles);

      const state = useBattleList(() => ({ area: 1, account_type: 2, id: "p-" + trial, from_src: "lol_helper" }));
      await state.goToPage(1);
      const baselineIds = state.battles.value.map((b) => b.game_id);
      const targetChamp = Number(battles[0].champion_id);

      // 选中英雄：结果严格等于该英雄的对局子集
      await state.setFilter({ champion: targetChamp });
      const filtered = state.battles.value;
      expect(filtered.every((b) => Number(b.champion_id) === targetChamp)).toBe(true);
      expect(filtered.map((b) => b.game_id)).toEqual(
        battles.filter((b) => Number(b.champion_id) === targetChamp).map((b) => b.game_id)
      );

      // 再次点击取消（对合律）：严格还原原始列表
      await state.setFilter({ champion: null });
      expect(state.battles.value.map((b) => b.game_id)).toEqual(baselineIds);
      state.dispose();
    }
  });

  it("属性 8（v2.24.2 收藏批量删除撤销与导入去重）：任意收藏集与删除子集，删除后导入快照必无损还原且永不越界重复", () => {
    const rng = createPrng(2026120908);
    const fav = useFavorites();

    for (let trial = 0; trial < 40; trial += 1) {
      fav.clear();
      const count = rng.int(2, 18);
      for (let i = 0; i < count; i += 1) {
        fav.toggle({
          name: `玩家_${trial}_${i}`,
          area: rng.int(1, 20),
          accountType: "2",
          id: `id_${trial}_${i}`,
          group: rng.bool(0.5) ? `组${rng.int(1, 3)}` : undefined,
          note: rng.bool(0.5) ? `备注${i}` : undefined,
          pinned: rng.bool(0.3)
        });
      }
      const snapshot = fav.exportData();
      const beforeEntries: FavoriteEntry[] = fav.favorites.value.map((item) => ({ ...item }));
      const beforeKeys = new Set(beforeEntries.map(favoriteKey));

      const toDelete = rng.subset(beforeEntries, 0.5).map(favoriteKey);
      if (toDelete.length === 0) toDelete.push(favoriteKey(beforeEntries[0]));
      for (const key of toDelete) fav.remove(key);

      expect(fav.favorites.value).toHaveLength(beforeEntries.length - toDelete.length);
      for (const key of toDelete) {
        expect(fav.favorites.value.some((item) => favoriteKey(item) === key)).toBe(false);
      }

      // 通过导入快照还原（模拟批量删除撤销与导出/导入往返）
      const restored = fav.importData(snapshot, "replace");
      expect(restored.error).toBeUndefined();
      expect(fav.favorites.value.length).toBeLessThanOrEqual(MAX_FAVORITES);
      const afterKeys = new Set(fav.favorites.value.map(favoriteKey));
      expect(afterKeys).toEqual(beforeKeys);
      expect(afterKeys.size).toBe(fav.favorites.value.length);
    }
  });

  it("属性 9（v2.24.2 技能页签移除 cast-order）：任意技能施放次数下均不渲染 .cast-order 且 Q/W/E/R 键位完整", () => {
    const rng = createPrng(2026120909);
    for (let trial = 0; trial < 25; trial += 1) {
      const player: PlayerDetail = {
        openid: "u-" + trial,
        name: "测试玩家" + trial,
        teamId: "100",
        battleHonour: {},
        championId: rng.int(1, 200),
        level: rng.int(1, 18),
        championsKilled: rng.int(0, 20),
        numDeaths: rng.int(0, 15),
        assists: rng.int(0, 25),
        minionsKilled: rng.int(0, 300),
        goldEarned: rng.int(3000, 25000),
        totalDamageToChampions: rng.int(0, 80000),
        magicDamageToChampions: rng.int(0, 40000),
        physicalDamageToChampions: rng.int(0, 40000),
        trueDemageToChampions: rng.int(0, 15000),
        totalDamageTaken: rng.int(0, 60000),
        summonSpell1Id: 4,
        summonSpell2Id: 14,
        summonSpell1Cast: rng.bool(0.2) ? undefined : rng.int(0, 20),
        summonSpell2Cast: rng.bool(0.2) ? undefined : rng.int(0, 20),
        spell1Cast: rng.bool(0.2) ? undefined : rng.int(0, 200),
        spell2Cast: rng.bool(0.2) ? undefined : rng.int(0, 150),
        spell3Cast: rng.bool(0.2) ? undefined : rng.int(0, 150),
        spell4Cast: rng.bool(0.2) ? undefined : rng.int(0, 40),
        gameScore: rng.int(50000, 150000)
      };

      const wrapper = mount(BattleDetailPlayer, {
        props: { player, players: [player], mode: "技能" }
      });
      expect(wrapper.findAll(".cast-order")).toHaveLength(0);
      expect(wrapper.findAll(".cast-key").map((node) => node.text())).toEqual(["被", "Q", "W", "E", "R"]);
      wrapper.unmount();
    }
  });
});
