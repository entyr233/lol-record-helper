import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent } from "vue";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";
import AppHeader from "../src/components/AppHeader.vue";
import BindAreaView from "../src/views/BindAreaView.vue";
import { favoriteKey, useFavorites } from "../src/composables/useFavorites";

let wrapper: VueWrapper | undefined;

async function renderHeaderAndLanding() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", name: "bind-area", component: BindAreaView },
      { path: "/area/:area", name: "area", component: { template: "<div>area</div>" } },
      { path: "/summary/:area/:accountType/:id", name: "summary", component: { template: "<div>summary</div>" } },
      { path: "/aram", name: "aram", component: { template: "<div>aram</div>" } },
      { path: "/search/:nickname", name: "search", component: { template: "<div>search</div>" } }
    ]
  });
  await router.push("/");
  await router.isReady();
  const Host = defineComponent({
    components: { AppHeader },
    template: "<div><AppHeader /><router-view /></div>"
  });
  wrapper = mount(Host, {
    global: { plugins: [router] },
    attachTo: document.body
  });
  await flushPromises();
  return router;
}

beforeEach(() => {
  localStorage.clear();
  useFavorites().clear();
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  document.body.innerHTML = "";
});

describe("AppHeader 区服同步与收藏交互", () => {
  it("未选大区时「我的战绩」带提示，从落地页选区后顶部同步启用并在切换海克斯页后保持", async () => {
    const router = await renderHeaderAndLanding();
    const selfBtn = wrapper!.findAll("button").find((b) => b.text() === "我的战绩")!;
    expect(selfBtn.attributes("disabled")).toBeDefined();
    expect(selfBtn.attributes("title")).toBe("请先选择大区");

    // 在 BindAreaView 中点击「黑色玫瑰」(14)
    const roseChip = wrapper!.findAll(".landing-area-chip").find((b) => b.text() === "黑色玫瑰")!;
    await roseChip.trigger("click");
    await flushPromises();

    expect(selfBtn.attributes("disabled")).toBeUndefined();
    expect(selfBtn.attributes("title")).toBeUndefined();
    expect((wrapper!.get(".area-select").element as HTMLSelectElement).value).toBe("14");

    // 跳转到无 area 参数的 /aram 路由后，preferredArea 仍保持为 14
    await router.push({ name: "aram" });
    await flushPromises();
    expect(selfBtn.attributes("disabled")).toBeUndefined();
    expect((wrapper!.get(".area-select").element as HTMLSelectElement).value).toBe("14");
  });

  it("顶部收藏浮层行内备注按 Esc 取消编辑且阻止冒泡，不影响外层监听", async () => {
    const { toggle, update } = useFavorites();
    toggle({ name: "甲", area: 1, accountType: "2", id: "10" });
    update(favoriteKey({ area: 1, accountType: "2", id: "10" }), { note: "原备注" });

    await renderHeaderAndLanding();
    const details = wrapper!.get<HTMLDetailsElement>(".header-favorites").element;
    details.open = true;

    const docKeydown = vi.fn();
    document.addEventListener("keydown", docKeydown);
    try {
      await wrapper!.get(".favorite-note-edit").trigger("click");
      await flushPromises();
      const input = wrapper!.get<HTMLInputElement>(".favorite-note-input");
      expect(document.activeElement).toBe(input.element);
      await input.setValue("临时修改");

      // IME 组合态按 Esc：阻止冒泡但不取消编辑
      input.element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true }));
      await flushPromises();
      expect(wrapper!.find(".favorite-note-input").exists()).toBe(true);
      expect(docKeydown).not.toHaveBeenCalled();

      // 正常按 Esc：取消编辑、不保存草稿、不冒泡到 document，且焦点回到编辑按钮
      input.element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await flushPromises();
      expect(wrapper!.find(".favorite-note-input").exists()).toBe(false);
      expect(docKeydown).not.toHaveBeenCalled();
      expect(useFavorites().favorites.value[0]?.note).toBe("原备注");
      expect(document.activeElement).toBe(wrapper!.get(".favorite-note-edit").element);
    } finally {
      document.removeEventListener("keydown", docKeydown);
    }
  });

  it("从顶部收藏菜单打开收藏管理弹窗，关闭后焦点稳定回到收藏 summary", async () => {
    useFavorites().toggle({ name: "甲", area: 1, accountType: "2", id: "10" });
    await renderHeaderAndLanding();

    const details = wrapper!.get<HTMLDetailsElement>(".header-favorites").element;
    const summary = wrapper!.get<HTMLElement>(".header-favorites > summary").element;
    details.open = true;
    const manageBtn = wrapper!.get<HTMLButtonElement>(".favorites-manage-button");
    manageBtn.element.focus();
    await manageBtn.trigger("click");
    await flushPromises();

    expect(details.open).toBe(false);
    expect(wrapper!.find(".favorites-manager").exists()).toBe(true);
    expect(document.activeElement).toBe(wrapper!.get(".favorites-manager-close").element);

    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await flushPromises();
    expect(wrapper!.find(".favorites-manager").exists()).toBe(false);
    expect(document.activeElement).toBe(summary);
  });

  it("点击外部关闭收藏浮层，点击内部保持展开；按 Esc 逐层收起且焦点回到 summary", async () => {
    const { toggle, update } = useFavorites();
    toggle({ name: "甲", area: 1, accountType: "2", id: "10" });
    update(favoriteKey({ area: 1, accountType: "2", id: "10" }), { note: "原备注" });

    await renderHeaderAndLanding();
    const details = wrapper!.get<HTMLDetailsElement>(".header-favorites").element;
    const summary = wrapper!.get<HTMLElement>(".header-favorites > summary").element;
    details.open = true;

    // 点击浮层内部不关闭
    wrapper!.get(".favorite-open").element.dispatchEvent(new Event("pointerdown", { bubbles: true, composed: true }));
    await flushPromises();
    expect(details.open).toBe(true);

    // 点击外部关闭收藏浮层
    wrapper!.get(".header-settings-link").element.dispatchEvent(new Event("pointerdown", { bubbles: true, composed: true }));
    await flushPromises();
    expect(details.open).toBe(false);

    // 再次展开并进入备注编辑：第 1 次 Esc 只退出编辑，第 2 次 Esc 收起浮层并聚焦 summary，均不冒泡到 document
    details.open = true;
    const docKeydown = vi.fn();
    document.addEventListener("keydown", docKeydown);
    try {
      await wrapper!.get(".favorite-note-edit").trigger("click");
      await flushPromises();
      const input = wrapper!.get<HTMLInputElement>(".favorite-note-input").element;
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await flushPromises();
      expect(wrapper!.find(".favorite-note-input").exists()).toBe(false);
      expect(details.open).toBe(true);
      expect(docKeydown).not.toHaveBeenCalled();

      wrapper!.get(".favorite-note-edit").element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await flushPromises();
      expect(details.open).toBe(false);
      expect(document.activeElement).toBe(summary);
      expect(docKeydown).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("keydown", docKeydown);
    }
  });

  it("搜索框关键字随路由同步：进入搜索页回填，离开搜索页清空", async () => {
    const router = await renderHeaderAndLanding();
    const searchInput = wrapper!.get<HTMLInputElement>(".header-search input[type='search']");

    await searchInput.setValue("测试玩家");
    await wrapper!.get(".header-search").trigger("submit");
    await flushPromises();
    expect(router.currentRoute.value.name).toBe("search");
    expect(searchInput.element.value).toBe("测试玩家");

    await router.push({ name: "search", params: { nickname: "另一位玩家" } });
    await flushPromises();
    expect(searchInput.element.value).toBe("另一位玩家");

    await router.push({ name: "aram" });
    await flushPromises();
    expect(searchInput.element.value).toBe("");
  });
});
