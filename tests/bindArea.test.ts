import { mount, flushPromises } from "@vue/test-utils";
import { ref } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BindAreaView from "../src/views/BindAreaView.vue";
import Panel from "../src/components/Panel.vue";
import type { FavoriteEntry } from "../src/composables/useFavorites";
import { getSelfUinFromCookie, hasLoginState } from "../src/utils/wegameLogin";

const favorites = ref<FavoriteEntry[]>([]);
const historyNames = ref<string[]>([]);
vi.mock("../src/composables/useFavorites", () => ({
  useFavorites: () => ({ favorites }), favoriteKey: (entry: FavoriteEntry) => entry.id
}));
vi.mock("../src/composables/useSearchHistory", () => ({ useSearchHistory: () => ({ historyNames }) }));
vi.mock("../src/utils/wegameLogin", () => ({ getSelfUinFromCookie: vi.fn(), hasLoginState: vi.fn() }));

let wrapper: ReturnType<typeof mount> | undefined;
async function render() {
  const empty = { template: "<span />" };
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: "/", component: BindAreaView },
    { path: "/area/:area", name: "area", component: empty },
    { path: "/summary/:area/:accountType/:id", name: "summary", component: empty },
    { path: "/search/:nickname", name: "search", component: empty }
  ] });
  await router.push("/");
  wrapper = mount(BindAreaView, { global: { plugins: [router] } });
  return router;
}

beforeEach(() => {
  localStorage.clear();
  favorites.value = [];
  historyNames.value = [];
  vi.mocked(getSelfUinFromCookie).mockReturnValue(null);
  vi.mocked(hasLoginState).mockReturnValue(false);
});
afterEach(() => wrapper?.unmount());

describe("绑定大区入口", () => {
  it("未选择大区时禁用个人战绩入口，并展示内置大区选择与常用大区快捷按钮", async () => {
    await render();
    expect(wrapper!.get(".page-title").element.tagName).toBe("H1");
    expect(wrapper!.get(".landing-primary").attributes("disabled")).toBeDefined();
    expect((wrapper!.get(".landing-area-select").element as HTMLSelectElement).value).toBe("");
    expect(wrapper!.text()).toContain("请选择大区");
    const quickChips = wrapper!.findAll(".landing-area-chip");
    expect(quickChips.length).toBeGreaterThanOrEqual(5);
    expect(quickChips.every((chip) => chip.attributes("aria-pressed") === "false")).toBe(true);
  });

  it("通过内置下拉框选择大区后立即启用入口、写入存储并可跳转", async () => {
    const router = await render();
    await wrapper!.get(".landing-area-select").setValue("14");
    await flushPromises();

    expect(wrapper!.get(".landing-primary").attributes("disabled")).toBeUndefined();
    expect(localStorage.getItem("lol_tft:area")).toBe("14");
    expect(localStorage.getItem("lol_tft:last-area")).toBe('"14"');
    const roseChip = wrapper!.findAll(".landing-area-chip").find((c) => c.text() === "黑色玫瑰");
    expect(roseChip?.classes()).toContain("landing-area-chip--cur");
    expect(roseChip?.attributes("aria-pressed")).toBe("true");

    await wrapper!.get(".landing-primary").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.name).toBe("area");
    expect(router.currentRoute.value.params).toMatchObject({ area: "14" });
  });

  it("点击常用大区快捷按钮立即同步下拉框、写入存储，并按登录态进入个人战绩", async () => {
    vi.mocked(getSelfUinFromCookie).mockReturnValue("10001");
    vi.mocked(hasLoginState).mockReturnValue(true);
    const router = await render();

    const ioniaChip = wrapper!.findAll(".landing-area-chip").find((c) => c.text() === "艾欧尼亚");
    expect(ioniaChip).toBeTruthy();
    await ioniaChip!.trigger("click");
    await flushPromises();

    expect(ioniaChip!.classes()).toContain("landing-area-chip--cur");
    expect(ioniaChip!.attributes("aria-pressed")).toBe("true");
    expect((wrapper!.get(".landing-area-select").element as HTMLSelectElement).value).toBe("1");
    expect(localStorage.getItem("lol_tft:area")).toBe("1");
    expect(localStorage.getItem("lol_tft:last-area")).toBe('"1"');
    expect(wrapper!.get(".page-title").text()).toBe("英雄联盟战绩查询");
    expect(wrapper!.get(".landing-primary").attributes("disabled")).toBeUndefined();

    await wrapper!.get(".landing-primary").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.name).toBe("summary");
    expect(router.currentRoute.value.params).toMatchObject({ area: "1", accountType: "1", id: "10001" });
  });

  it.each([true, false])("保存大区后根据 cookie 账号跳转（cookie=%s）", async (loggedIn) => {
    localStorage.setItem("lol_tft:last-area", JSON.stringify("3"));
    vi.mocked(getSelfUinFromCookie).mockReturnValue(loggedIn ? "10001" : null);
    vi.mocked(hasLoginState).mockReturnValue(loggedIn);
    const router = await render();
    expect(wrapper!.get(".page-title").text()).toBe(loggedIn ? "英雄联盟战绩查询" : "请先选择区服");
    expect((wrapper!.get(".landing-area-select").element as HTMLSelectElement).value).toBe("3");
    await wrapper!.get(".landing-primary").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.name).toBe(loggedIn ? "summary" : "area");
    expect(router.currentRoute.value.params).toMatchObject(loggedIn
      ? { area: "3", accountType: "1", id: "10001" } : { area: "3" });
  });

  it("常看玩家按收藏去重，收藏与搜索分别进入对应路由", async () => {
    favorites.value = [{ name: "玩家甲", area: 1, accountType: "2", id: "player-a", savedAt: 1 }];
    historyNames.value = ["玩家甲", "玩家乙"];
    const router = await render();
    const chips = wrapper!.findAll(".landing-chip");
    expect(chips).toHaveLength(2);
    await chips[0].trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.params).toEqual({ area: "1", accountType: "2", id: "player-a" });
    await chips[1].trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.name).toBe("search");
    expect(router.currentRoute.value.params.nickname).toBe("玩家乙");
  });

  it("Panel 标题默认渲染语义化 h2，并支持切换 h3", () => {
    const defaultPanel = mount(Panel, { props: { title: "玩家总览" } });
    expect(defaultPanel.get(".panel-title-text").element.tagName).toBe("H2");
    expect(defaultPanel.get(".panel-title-text").text()).toBe("玩家总览");
    defaultPanel.unmount();

    const subPanel = mount(Panel, { props: { title: "次级区块", headingTag: "h3" } });
    expect(subPanel.get(".panel-title-text").element.tagName).toBe("H3");
    subPanel.unmount();
  });
});
