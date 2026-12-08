import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, ref } from "vue";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";
import FavoritesManager from "../src/components/FavoritesManager.vue";
import SettingsPanel from "../src/components/SettingsPanel.vue";
import { useFavorites } from "../src/composables/useFavorites";
import { useRecentPlayers } from "../src/composables/useRecentPlayers";
import { useSearchHistory } from "../src/composables/useSearchHistory";
import { registerLoginPersistenceApi, type LoginPersistenceApi, type LoginPersistenceStatus } from "../src/utils/loginPersistence";

async function mountPanel(options: { attachTo?: HTMLElement } = {}) {
  const wrapper = mount(SettingsPanel, options.attachTo ? { attachTo: options.attachTo } : undefined);
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  useFavorites().clear();
  useRecentPlayers().clear();
  useSearchHistory().clear();
  vi.restoreAllMocks();
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("SettingsPanel 设置与数据", () => {
  it("列出自管数据并单独清理搜索历史", async () => {
    useSearchHistory().remember("测试昵称");
    localStorage.setItem("unrelated-key", "keep");
    const wrapper = await mountPanel();

    expect(wrapper.text()).toContain("设置与数据");
    expect(wrapper.text()).toContain("搜索历史");
    expect(wrapper.text()).toContain("战绩内存缓存");

    const row = wrapper.findAll(".settings-row").find((item) => item.text().includes("搜索历史"));
    expect(row).toBeTruthy();
    const clear = row!.findAll("button").find((button) => button.text() === "清理");
    await clear!.trigger("click");
    await flushPromises();

    expect(localStorage.getItem("lol_tft:search-history")).toBeNull();
    expect(localStorage.getItem("unrelated-key")).toBe("keep");
    expect(wrapper.text()).toContain("已清空搜索历史");
    wrapper.unmount();
  });

  it("清理收藏通过行内确认执行，按 Esc 先取消确认且不关闭面板", async () => {
    const confirmSpy = vi.spyOn(window, "confirm");
    useFavorites().toggle({ name: "甲", area: 1, accountType: "2", id: "10" });
    const wrapper = await mountPanel({ attachTo: document.body });

    const favRow = wrapper.findAll(".settings-row").find((item) => item.text().includes("收藏玩家"));
    expect(favRow).toBeTruthy();
    const clearBtn = favRow!.findAll("button").find((button) => button.text() === "清理")!;
    clearBtn.element.focus();
    await clearBtn.trigger("click");
    await flushPromises();

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(wrapper.find(".inline-confirm[role='alertdialog']").exists()).toBe(true);
    expect(useFavorites().favorites.value).toHaveLength(1);
    expect(document.activeElement).toBe(wrapper.get(".inline-confirm-cancel").element);

    // 按 Esc 先取消行内确认，不关闭弹窗，焦点回到触发按钮
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await flushPromises();
    expect(wrapper.find(".inline-confirm").exists()).toBe(false);
    expect(wrapper.emitted("close")).toBeUndefined();
    expect(useFavorites().favorites.value).toHaveLength(1);
    expect(document.activeElement).toBe(clearBtn.element);

    // 再次点击并确认清空
    await clearBtn.trigger("click");
    await flushPromises();
    await wrapper.get(".inline-confirm-ok").trigger("click");
    await flushPromises();

    expect(wrapper.find(".inline-confirm").exists()).toBe(false);
    expect(useFavorites().favorites.value).toEqual([]);
    expect(localStorage.getItem("lol-tft-favorites")).toBeNull();
    expect(wrapper.text()).toContain("已清空收藏");
    wrapper.unmount();
  });

  it("清空全部通过行内确认删掉自管数据，但保留无关存储", async () => {
    const confirmSpy = vi.spyOn(window, "confirm");
    useFavorites().toggle({ name: "甲", area: 1, accountType: "2", id: "10" });
    useRecentPlayers().remember({ name: "乙", area: 1, accountType: "2", id: "11" });
    useSearchHistory().remember("丙");
    localStorage.setItem("lol_tft:last-area", "1");
    localStorage.setItem("unrelated-key", "keep");
    const wrapper = await mountPanel();

    const clearAll = wrapper.findAll("button").find((button) => button.text() === "清空全部本地数据")!;
    await clearAll.trigger("click");
    await flushPromises();

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(wrapper.find(".inline-confirm[role='alertdialog']").exists()).toBe(true);
    expect(useFavorites().favorites.value).toHaveLength(1);

    // 点击取消保留全部数据
    await wrapper.get(".inline-confirm-cancel").trigger("click");
    await flushPromises();
    expect(wrapper.find(".inline-confirm").exists()).toBe(false);
    expect(useFavorites().favorites.value).toHaveLength(1);

    // 再次触发并确认清空
    await clearAll.trigger("click");
    await flushPromises();
    await wrapper.get(".inline-confirm-ok").trigger("click");
    await flushPromises();

    expect(useFavorites().favorites.value).toEqual([]);
    expect(useRecentPlayers().recentPlayers.value).toEqual([]);
    expect(useSearchHistory().historyNames.value).toEqual([]);
    expect(localStorage.getItem("lol-tft-favorites")).toBeNull();
    expect(localStorage.getItem("lol_tft:recent-players")).toBeNull();
    expect(localStorage.getItem("lol_tft:last-area")).toBeNull();
    expect(localStorage.getItem("unrelated-key")).toBe("keep");
    expect(wrapper.text()).toContain("已清空全部本地数据");
    wrapper.unmount();
  });

  it("可以打开收藏管理并发出事件", async () => {
    const wrapper = await mountPanel();
    const button = wrapper.findAll("button").find((item) => item.text() === "打开收藏管理");
    await button!.trigger("click");
    expect(wrapper.emitted("openFavorites")).toHaveLength(1);
    wrapper.unmount();
  });

  it("Tab/Shift+Tab 在设置弹窗内循环，关闭后恢复触发按钮焦点", async () => {
    const opener = document.createElement("button");
    opener.type = "button";
    opener.textContent = "设置";
    document.body.appendChild(opener);
    opener.focus();

    const wrapper = await mountPanel({ attachTo: document.body });
    const closeBtn = wrapper.find<HTMLButtonElement>(".favorites-manager-close").element;
    const diagnosticPre = wrapper.find<HTMLElement>(".settings-diagnostic").element;

    expect(document.activeElement).toBe(closeBtn);

    closeBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(diagnosticPre);

    diagnosticPre.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(closeBtn);

    wrapper.unmount();
    expect(document.activeElement).toBe(opener);
  });

  it("从设置面板直接切换到收藏管理时焦点落入收藏管理，关闭后回到原设置按钮", async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: "/", name: "area", component: { template: "<div />" } },
        { path: "/summary/:area/:accountType/:id", name: "summary", component: { template: "<div />" } }
      ]
    });
    await router.push("/");
    await router.isReady();

    // 复刻 AppHeader 的兄弟顺序：FavoritesManager 在 SettingsPanel 之前
    const Host = defineComponent({
      components: { FavoritesManager, SettingsPanel },
      setup() {
        const managerOpen = ref(false);
        const settingsOpen = ref(false);
        function openFavoritesFromSettings() {
          settingsOpen.value = false;
          managerOpen.value = true;
        }
        return { managerOpen, settingsOpen, openFavoritesFromSettings };
      },
      template: `
        <div>
          <button type="button" class="open-settings" @click="settingsOpen = true">设置</button>
          <FavoritesManager v-if="managerOpen" @close="managerOpen = false" />
          <SettingsPanel v-if="settingsOpen" @close="settingsOpen = false" @open-favorites="openFavoritesFromSettings" />
        </div>
      `
    });

    const wrapper = mount(Host, { global: { plugins: [router] }, attachTo: document.body });
    const settingsBtn = wrapper.find<HTMLButtonElement>(".open-settings").element;
    settingsBtn.focus();
    await wrapper.find(".open-settings").trigger("click");
    await flushPromises();

    expect(document.activeElement).toBe(wrapper.find(".settings-panel .favorites-manager-close").element);

    const openFavBtn = wrapper.findAll("button").find((b) => b.text() === "打开收藏管理")!;
    openFavBtn.element.focus();
    await openFavBtn.trigger("click");
    await flushPromises();

    expect(wrapper.find(".settings-panel").exists()).toBe(false);
    expect(wrapper.find(".favorites-manager").exists()).toBe(true);
    expect(document.activeElement).toBe(wrapper.find(".favorites-manager .favorites-manager-close").element);

    // 关闭收藏管理后，焦点应回到最初打开设置面板的按钮
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await flushPromises();
    expect(wrapper.find(".favorites-manager").exists()).toBe(false);
    expect(document.activeElement).toBe(settingsBtn);

    wrapper.unmount();
  });

  it("传入登录持久化桥时，展示保持状态并支持在面板内开启与关闭", async () => {
    let status: LoginPersistenceStatus = {
      enabled: false,
      expiresAtMs: null,
      matchesCurrentAccount: false,
      lastError: null,
      retentionDays: 30
    };
    const api: LoginPersistenceApi = {
      getStatus: vi.fn(async () => status),
      enable: vi.fn(async () => {
        status = {
          enabled: true,
          expiresAtMs: Date.UTC(2027, 0, 15, 12, 0, 0),
          matchesCurrentAccount: true,
          lastError: null,
          retentionDays: 30
        };
        return { ok: true, message: "已在此浏览器保存当前 WeGame 登录，最多 30 天。", status };
      }),
      disable: vi.fn(async () => {
        status = {
          enabled: false,
          expiresAtMs: null,
          matchesCurrentAccount: false,
          lastError: null,
          retentionDays: 30
        };
        return { ok: true, message: "已关闭保持本机登录。", status };
      }),
      recheck: vi.fn(async () => undefined)
    };
    const unregister = registerLoginPersistenceApi(api);
    try {
      const wrapper = await mountPanel();
      expect(wrapper.text()).toContain("登录状态保持");
      expect(wrapper.text()).toContain("未开启");

      const enableBtn = wrapper.findAll("button").find((button) => button.text().includes("开启保持登录"))!;
      await enableBtn.trigger("click");
      await flushPromises();

      expect(api.enable).toHaveBeenCalledTimes(1);
      expect(wrapper.text()).toContain("已开启");
      expect(wrapper.text()).toContain("已在此浏览器保存当前 WeGame 登录");
      expect(wrapper.find(".settings-diagnostic").text()).toContain("保持本机登录: 已开启");

      const disableBtn = wrapper.findAll("button").find((button) => button.text() === "关闭保持")!;
      await disableBtn.trigger("click");
      await flushPromises();

      expect(api.disable).toHaveBeenCalledTimes(1);
      expect(wrapper.text()).toContain("未开启");
      expect(wrapper.text()).toContain("已关闭保持本机登录");
      wrapper.unmount();
    } finally {
      unregister();
    }
  });
});
