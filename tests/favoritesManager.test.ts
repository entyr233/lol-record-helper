import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";
import FavoritesManager from "../src/components/FavoritesManager.vue";
import { favoriteKey, useFavorites } from "../src/composables/useFavorites";

function createTestRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", name: "area", component: { template: "<div />" } },
      { path: "/summary/:area/:accountType/:id", name: "summary", component: { template: "<div />" } }
    ]
  });
}

async function mountManager(options: { attachTo?: HTMLElement } = {}) {
  const router = createTestRouter();
  await router.push("/");
  await router.isReady();
  const wrapper = mount(FavoritesManager, {
    global: { plugins: [router] },
    ...(options.attachTo ? { attachTo: options.attachTo } : {})
  });
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  localStorage.clear();
  useFavorites().clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("FavoritesManager 收藏管理", () => {
  it("支持分组、置顶、搜索、排序和批量删除", async () => {
    const { favorites, toggle } = useFavorites();
    toggle({ name: "甲", area: 1, accountType: "2", id: "10" });
    toggle({ name: "乙", area: 2, accountType: "1", id: "11" });
    expect(favorites.value).toHaveLength(2);

    const wrapper = await mountManager();
    expect(wrapper.text()).toContain("收藏管理");
    expect(wrapper.findAll(".favorites-manager-row")).toHaveLength(2);

    // 给「甲」设置分组，分组标题应立即出现
    const firstRow = wrapper.findAll(".favorites-manager-row").find((row) => row.text().includes("甲"));
    expect(firstRow).toBeTruthy();
    const groupButton = firstRow!.findAll("button").find((button) => button.text() === "分组");
    expect(groupButton).toBeTruthy();
    await groupButton!.trigger("click");
    const groupInput = firstRow!.find(".favorites-manager-inline-input");
    await groupInput.setValue("车队");
    await groupInput.trigger("keydown", { key: "Enter" });
    await flushPromises();
    expect(wrapper.text()).toContain("车队");
    expect(favorites.value.find((entry) => entry.name === "甲")?.group).toBe("车队");

    // 置顶（分组后 DOM 重新渲染，重新取行）
    const pinnedRow = wrapper.findAll(".favorites-manager-row").find((row) => row.text().includes("甲"));
    expect(pinnedRow).toBeTruthy();
    const pinButton = pinnedRow!.findAll("button").find((button) => button.text() === "置顶");
    await pinButton!.trigger("click");
    expect(favorites.value.find((entry) => entry.name === "甲")?.pinned).toBe(true);
    expect(wrapper.find(".favorites-manager-pin").exists()).toBe(true);

    // 搜索无结果
    await wrapper.find(".favorites-manager-search").setValue("不存在");
    expect(wrapper.text()).toContain("没有匹配的收藏");
    await wrapper.find(".favorites-manager-search").setValue("");

    // 排序不崩溃
    await wrapper.find(".favorites-manager-select").setValue("recent");
    expect(wrapper.findAll(".favorites-manager-row")).toHaveLength(2);

    // 全选后批量删除
    await wrapper.find(".favorites-manager-select-all input").setValue(true);
    const removeSelected = wrapper.findAll(".favorites-manager-foot button").find((button) => button.text().includes("删除选中"));
    await removeSelected!.trigger("click");
    expect(favorites.value).toEqual([]);

    wrapper.unmount();
  });

  it("搜索匹配备注和大区名，关闭按钮发出 close", async () => {
    const { favorites, toggle, update } = useFavorites();
    toggle({ name: "甲", area: 1, accountType: "2", id: "10" });
    update(favoriteKey({ area: 1, accountType: "2", id: "10" }), { note: "固定双排" });
    expect(favorites.value).toHaveLength(1);

    const wrapper = await mountManager();
    await wrapper.find(".favorites-manager-search").setValue("固定双排");
    expect(wrapper.findAll(".favorites-manager-row")).toHaveLength(1);

    await wrapper.find(".favorites-manager-close").trigger("click");
    expect(wrapper.emitted("close")).toHaveLength(1);

    wrapper.unmount();
  });

  it("行内编辑按 Escape 只取消编辑并恢复焦点，不关闭对话框", async () => {
    const { toggle, setGroup } = useFavorites();
    toggle({ name: "甲", area: 1, accountType: "2", id: "10" });
    setGroup([favoriteKey({ area: 1, accountType: "2", id: "10" })], "车队");

    const wrapper = await mountManager({ attachTo: document.body });

    // 1. 重命名分组行内输入按 Esc
    const renameButton = wrapper.findAll(".favorites-manager-group-head button").find((b) => b.text() === "重命名");
    await renameButton!.trigger("click");
    await flushPromises();
    const renameInput = wrapper.find(".favorites-manager-inline-input");
    expect(document.activeElement).toBe(renameInput.element);
    await renameInput.trigger("keydown", { key: "Escape" });
    await flushPromises();
    expect(wrapper.find(".favorites-manager-inline-input").exists()).toBe(false);
    expect(wrapper.emitted("close")).toBeUndefined();
    expect((document.activeElement as HTMLElement | null)?.textContent).toBe("重命名");

    // 2. 设置分组行内输入按 Esc
    const groupButton = wrapper.findAll(".favorites-manager-row button").find((b) => b.text() === "分组");
    await groupButton!.trigger("click");
    await flushPromises();
    const groupInput = wrapper.find(".favorites-manager-inline-input");
    expect(document.activeElement).toBe(groupInput.element);
    await groupInput.trigger("keydown", { key: "Escape" });
    await flushPromises();
    expect(wrapper.find(".favorites-manager-inline-input").exists()).toBe(false);
    expect(wrapper.emitted("close")).toBeUndefined();
    expect((document.activeElement as HTMLElement | null)?.textContent).toBe("分组");

    // 3. 备注行内输入按 Esc
    const noteButton = wrapper.findAll(".favorites-manager-row button").find((b) => b.text() === "备注");
    await noteButton!.trigger("click");
    await flushPromises();
    const noteInput = wrapper.find(".favorites-manager-inline-input");
    expect(document.activeElement).toBe(noteInput.element);
    await noteInput.trigger("keydown", { key: "Escape" });
    await flushPromises();
    expect(wrapper.find(".favorites-manager-inline-input").exists()).toBe(false);
    expect(wrapper.emitted("close")).toBeUndefined();
    expect((document.activeElement as HTMLElement | null)?.textContent).toBe("备注");

    // 4. 退出行内编辑后再按 Esc 正常关闭弹窗
    await wrapper.find("section.favorites-manager").trigger("keydown", { key: "Escape" });
    expect(wrapper.emitted("close")).toHaveLength(1);

    wrapper.unmount();
  });

  it("Tab/Shift+Tab 在对话框内循环，并跳过隐藏与禁用控件，关闭时恢复原焦点", async () => {
    const opener = document.createElement("button");
    opener.type = "button";
    opener.textContent = "打开收藏";
    document.body.appendChild(opener);
    opener.focus();

    const wrapper = await mountManager({ attachTo: document.body });
    const closeBtn = wrapper.find<HTMLButtonElement>(".favorites-manager-close").element;
    // 空收藏状态下底部的全选/删除选中/清空全部均为 disabled，最后一个可聚焦控件是导入方式下拉框
    const selects = wrapper.findAll<HTMLSelectElement>(".favorites-manager-select");
    const lastFocusable = selects[selects.length - 1].element;

    expect(document.activeElement).toBe(closeBtn);

    // 首位按 Shift+Tab 回到末位
    closeBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(lastFocusable);

    // 末位按 Tab 回到首位（不会逃到 opener 或 hidden file input）
    lastFocusable.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(closeBtn);

    wrapper.unmount();
    expect(document.activeElement).toBe(opener);
  });

  it("动态控件变化时（行内输入、折叠分组、禁用排序按钮）焦点列表实时更新", async () => {
    const { toggle, setGroup } = useFavorites();
    toggle({ name: "甲", area: 1, accountType: "2", id: "10" });
    setGroup([favoriteKey({ area: 1, accountType: "2", id: "10" })], "车队");

    const wrapper = await mountManager({ attachTo: document.body });
    const dialog = wrapper.find<HTMLElement>("section.favorites-manager").element;

    // 默认手动顺序下，行内 ↑/↓ 按钮可用；切到按最近查看排序后变为 disabled
    await wrapper.find(".favorites-manager-select").setValue("recent");
    await flushPromises();
    const disabledArrows = wrapper.findAll<HTMLButtonElement>(".favorites-manager-row-action")
      .filter((b) => b.text() === "↑" || b.text() === "↓");
    expect(disabledArrows.every((b) => b.element.disabled)).toBe(true);

    // 折叠分组后（v-show=false），组内行按钮不可聚焦
    await wrapper.find(".favorites-manager-group-toggle").trigger("click");
    await flushPromises();
    const { getFocusableElements } = await import("../src/composables/useDialogFocus");
    const collapsedFocusables = getFocusableElements(dialog);
    expect(collapsedFocusables.some((el) => el.classList.contains("favorites-manager-row-action"))).toBe(false);
    expect(collapsedFocusables.some((el) => el.classList.contains("favorites-manager-file"))).toBe(false);

    // 展开分组并开启行内备注编辑：行内输入框加入可聚焦列表，原禁用箭头不在列表中
    await wrapper.find(".favorites-manager-group-toggle").trigger("click");
    await flushPromises();
    const noteBtn = wrapper.findAll(".favorites-manager-row button").find((b) => b.text() === "备注")!;
    await noteBtn.trigger("click");
    await flushPromises();
    const editingFocusables = getFocusableElements(dialog);
    expect(editingFocusables.some((el) => el.classList.contains("favorites-manager-inline-input"))).toBe(true);
    expect(editingFocusables.some((el) => disabledArrows.some((d) => d.element === el))).toBe(false);

    wrapper.unmount();
  });

  it("清空全部与解散分组采用行内确认且按 Esc 先取消确认不关闭弹窗", async () => {
    const confirmSpy = vi.spyOn(window, "confirm");
    const { favorites, toggle, setGroup } = useFavorites();
    toggle({ name: "甲", area: 1, accountType: "2", id: "10" });
    setGroup([favoriteKey({ area: 1, accountType: "2", id: "10" })], "车队");

    const wrapper = await mountManager({ attachTo: document.body });

    // 解散分组触发行内确认
    const dissolveBtn = wrapper.findAll<HTMLButtonElement>(".favorites-manager-group-head button").find((b) => b.text() === "解散分组")!;
    dissolveBtn.element.focus();
    await dissolveBtn.trigger("click");
    await flushPromises();

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(wrapper.find(".inline-confirm[role='alertdialog']").exists()).toBe(true);
    expect(favorites.value[0]?.group).toBe("车队");
    expect(document.activeElement).toBe(wrapper.get(".inline-confirm-cancel").element);

    // 按 Esc 先取消行内确认，不关闭收藏管理弹窗
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await flushPromises();
    expect(wrapper.find(".inline-confirm").exists()).toBe(false);
    expect(wrapper.emitted("close")).toBeUndefined();
    expect(favorites.value[0]?.group).toBe("车队");
    expect(document.activeElement).toBe(dissolveBtn.element);

    // 确认解散分组
    await dissolveBtn.trigger("click");
    await flushPromises();
    await wrapper.get(".inline-confirm-ok").trigger("click");
    await flushPromises();
    expect(wrapper.find(".inline-confirm").exists()).toBe(false);
    expect(favorites.value[0]?.group).toBeUndefined();

    // 清空全部触发行内确认，取消保留数据，确认后清空
    const clearAllBtn = wrapper.findAll(".favorites-manager-foot button").find((b) => b.text() === "清空全部")!;
    await clearAllBtn.trigger("click");
    await flushPromises();
    expect(wrapper.find(".inline-confirm[role='alertdialog']").exists()).toBe(true);

    await wrapper.get(".inline-confirm-cancel").trigger("click");
    await flushPromises();
    expect(favorites.value).toHaveLength(1);

    await clearAllBtn.trigger("click");
    await flushPromises();
    await wrapper.get(".inline-confirm-ok").trigger("click");
    await flushPromises();
    expect(favorites.value).toEqual([]);
    expect(wrapper.text()).toContain("已清空全部收藏");

    wrapper.unmount();
  });

  it("批量删除提供 5 秒内撤销，恢复原有分组/备注/置顶，超时后按钮消失", async () => {
    vi.useFakeTimers();
    const { favorites, toggle, update } = useFavorites();
    toggle({ name: "甲", area: 1, accountType: "2", id: "10" });
    update(favoriteKey({ area: 1, accountType: "2", id: "10" }), { group: "车队", note: "双排", pinned: true });
    toggle({ name: "乙", area: 2, accountType: "1", id: "11" });

    const wrapper = await mountManager({ attachTo: document.body });

    await wrapper.find(".favorites-manager-select-all input").setValue(true);
    const removeSelected = wrapper.findAll(".favorites-manager-foot button").find((b) => b.text().includes("删除选中"))!;
    await removeSelected.trigger("click");
    await flushPromises();

    expect(favorites.value).toEqual([]);
    const undoBtn = wrapper.find(".favorites-manager-notice .inline-undo-btn");
    expect(undoBtn.exists()).toBe(true);

    // 5 秒内点击撤销，完整恢复两条收藏及其元数据
    await undoBtn.trigger("click");
    await flushPromises();
    expect(wrapper.find(".inline-undo-btn").exists()).toBe(false);
    expect(favorites.value).toHaveLength(2);
    expect(favorites.value.find((entry) => entry.name === "甲")).toMatchObject({
      group: "车队",
      note: "双排",
      pinned: true
    });

    // 再次批量删除并超过 5 秒：撤销按钮自动消失
    await wrapper.find(".favorites-manager-select-all input").setValue(true);
    await removeSelected.trigger("click");
    await flushPromises();
    expect(wrapper.find(".inline-undo-btn").exists()).toBe(true);

    vi.advanceTimersByTime(5000);
    await flushPromises();
    expect(wrapper.find(".inline-undo-btn").exists()).toBe(false);

    wrapper.unmount();
  });
});
