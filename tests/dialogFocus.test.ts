import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, nextTick, ref } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";
import AppHeader from "../src/components/AppHeader.vue";
import FavoritesManager from "../src/components/FavoritesManager.vue";
import SettingsPanel from "../src/components/SettingsPanel.vue";
import { favoriteKey, useFavorites } from "../src/composables/useFavorites";
import { useDialogFocus } from "../src/composables/useDialogFocus";
import { createPanel } from "../userscript/src/overlay";

function createTestRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", name: "area", component: { template: "<div />" } },
      { path: "/summary/:area/:accountType/:id", name: "summary", component: { template: "<div />" } }
    ]
  });
}

function getDeepActiveElement(): HTMLElement | null {
  let active: Element | null = document.activeElement;
  while (active?.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  return active instanceof HTMLElement ? active : null;
}

describe("overlay 与 Shadow DOM 内层模态框焦点与 Esc 协作", () => {
  let panel: ReturnType<typeof createPanel> | null = null;
  let launcher: HTMLButtonElement;

  beforeEach(() => {
    localStorage.clear();
    useFavorites().clear();
    vi.stubGlobal("__VERSION__", "2.24.0");
    vi.stubGlobal("__REPO__", "entyr233/lol-record-helper");
    vi.stubGlobal("__UI_RESOURCE__", "lolTftUi");
    vi.stubGlobal("__UI_SHA256__", "test-sha");

    launcher = document.createElement("button");
    launcher.id = "lol-tft-launcher";
    launcher.type = "button";
    launcher.textContent = "LOL 战绩";
    document.body.appendChild(launcher);
    launcher.focus();
  });

  afterEach(() => {
    panel?.closePanel();
    panel = null;
    delete window.LolTft;
    document.body.innerHTML = "";
    document.head.innerHTML = "";
    document.documentElement.style.overflow = "";
    vi.unstubAllGlobals();
  });

  async function openOverlayWithShadowApp() {
    const router = createTestRouter();
    await router.push("/");
    await router.isReady();

    let shadowRootRef: ShadowRoot | null = null;
    const managerOpen = ref(false);
    const settingsOpen = ref(false);

    const ShadowApp = defineComponent({
      components: { FavoritesManager, SettingsPanel },
      setup() {
        const favoritesDetails = ref<HTMLDetailsElement | null>(null);
        return {
          favoritesDetails,
          managerOpen,
          settingsOpen,
          openManager() {
            if (favoritesDetails.value) favoritesDetails.value.open = false;
            managerOpen.value = true;
          },
          openFavoritesFromSettings() {
            settingsOpen.value = false;
            managerOpen.value = true;
          }
        };
      },
      template: `
        <div class="shadow-app">
          <details ref="favoritesDetails" class="header-favorites">
            <summary class="favorites-summary">收藏</summary>
            <button type="button" class="open-favorites" @click="openManager">管理收藏</button>
          </details>
          <button type="button" class="open-settings" @click="settingsOpen = true">设置</button>
          <FavoritesManager v-if="managerOpen" @close="managerOpen = false" />
          <SettingsPanel v-if="settingsOpen" @close="settingsOpen = false" @open-favorites="openFavoritesFromSettings" />
        </div>
      `
    });

    window.LolTft = {
      mountLolTft({ host }: { host: HTMLElement }) {
        const shadow = host.attachShadow({ mode: "open" });
        shadowRootRef = shadow;
        const container = document.createElement("div");
        shadow.appendChild(container);
        const app = createApp(ShadowApp);
        app.use(router);
        app.mount(container);
        return {
          unmount() {
            app.unmount();
            container.remove();
          }
        };
      }
    };

    panel = createPanel(vi.fn(), vi.fn());
    await panel.openPanel();
    await nextTick();
    return {
      shadowRoot: shadowRootRef!,
      managerOpen,
      settingsOpen
    };
  }

  it("Esc 逐层关闭：行内编辑 -> 内层模态框（含背景遮罩聚焦）-> 外层浮层并回到入口按钮", async () => {
    const { toggle, setGroup } = useFavorites();
    toggle({ name: "甲", area: 1, accountType: "2", id: "10" });
    setGroup([favoriteKey({ area: 1, accountType: "2", id: "10" })], "车队");

    const { shadowRoot } = await openOverlayWithShadowApp();

    // 从 Shadow DOM 内的「设置」按钮打开 SettingsPanel
    const settingsBtn = shadowRoot.querySelector<HTMLButtonElement>(".open-settings")!;
    settingsBtn.focus();
    settingsBtn.click();
    await nextTick();

    const settingsModal = shadowRoot.querySelector<HTMLElement>(".settings-panel");
    expect(settingsModal).not.toBeNull();
    expect(document.getElementById("lol-tft-overlay")).not.toBeNull();
    expect(getDeepActiveElement()).toBe(shadowRoot.querySelector(".settings-panel .favorites-manager-close"));

    // 焦点在遮罩层时按 Esc：只关 SettingsPanel，绝不关 #lol-tft-overlay，且恢复 Shadow DOM 内触发按钮焦点
    const backdrop = shadowRoot.querySelector<HTMLElement>(".favorites-manager-backdrop")!;
    backdrop.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true, cancelable: true }));
    await nextTick();
    expect(shadowRoot.querySelector(".settings-panel")).toBeNull();
    expect(document.getElementById("lol-tft-overlay")).not.toBeNull();
    expect(getDeepActiveElement()).toBe(settingsBtn);

    // 打开 FavoritesManager（经由关闭的 details 内按钮），测试三层 Esc：行内编辑 -> 弹窗 -> 浮层
    const details = shadowRoot.querySelector<HTMLDetailsElement>(".header-favorites")!;
    details.open = true;
    const openFavBtn = shadowRoot.querySelector<HTMLButtonElement>(".open-favorites")!;
    openFavBtn.focus();
    openFavBtn.click();
    await nextTick();
    expect(shadowRoot.querySelector(".favorites-manager")).not.toBeNull();

    // 打开备注行内编辑
    const noteBtn = Array.from(shadowRoot.querySelectorAll<HTMLButtonElement>(".favorites-manager-row button"))
      .find((b) => b.textContent === "备注")!;
    noteBtn.click();
    await nextTick();
    const inlineInput = shadowRoot.querySelector<HTMLInputElement>(".favorites-manager-inline-input")!;
    expect(getDeepActiveElement()).toBe(inlineInput);

    // 第 1 次 Esc：只取消行内编辑，内层模态框和外层浮层均保持打开
    inlineInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true, cancelable: true }));
    await nextTick();
    expect(shadowRoot.querySelector(".favorites-manager-inline-input")).toBeNull();
    expect(shadowRoot.querySelector(".favorites-manager")).not.toBeNull();
    expect(document.getElementById("lol-tft-overlay")).not.toBeNull();

    // 即使焦点落在外层浮层顶栏（Shadow DOM 之外），按 Esc 仍只关闭内层模态框
    const overlayCloseBtn = document.querySelector<HTMLButtonElement>(".lol-tft-overlay-close")!;
    overlayCloseBtn.focus();
    overlayCloseBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true, cancelable: true }));
    await nextTick();
    expect(shadowRoot.querySelector(".favorites-manager")).toBeNull();
    expect(document.getElementById("lol-tft-overlay")).not.toBeNull();
    // 原触发按钮位于已关闭的 <details> 内，焦点应回退到对应的 <summary>
    expect(getDeepActiveElement()).toBe(shadowRoot.querySelector(".favorites-summary"));

    // 第 3 次 Esc：已无内层模态框，关闭外层浮层并恢复焦点到入口按钮 #lol-tft-launcher
    shadowRoot.querySelector(".favorites-summary")!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true, cancelable: true })
    );
    expect(document.getElementById("lol-tft-overlay")).toBeNull();
    expect(document.activeElement).toBe(launcher);
  });

  it("内层模态框打开时 Tab 陷阱锁定在内层，不与 overlay Tab 陷阱冲突", async () => {
    const { shadowRoot } = await openOverlayWithShadowApp();

    const settingsBtn = shadowRoot.querySelector<HTMLButtonElement>(".open-settings")!;
    settingsBtn.focus();
    settingsBtn.click();
    await nextTick();

    const modalClose = shadowRoot.querySelector<HTMLButtonElement>(".settings-panel .favorites-manager-close")!;
    const modalLast = shadowRoot.querySelector<HTMLElement>(".settings-panel .settings-diagnostic")!;
    expect(getDeepActiveElement()).toBe(modalClose);

    // 内层首位按 Shift+Tab -> 内层末位（不会逃到 overlay 顶栏）
    modalClose.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, composed: true, cancelable: true }));
    expect(getDeepActiveElement()).toBe(modalLast);

    // 内层末位按 Tab -> 内层首位
    modalLast.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, composed: true, cancelable: true }));
    expect(getDeepActiveElement()).toBe(modalClose);

    // 若焦点落在外层浮层顶栏，按 Tab 应拉回内层模态框，overlay 不介入争抢
    const overlayClose = document.querySelector<HTMLButtonElement>(".lol-tft-overlay-close")!;
    overlayClose.focus();
    overlayClose.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, composed: true, cancelable: true }));
    expect(getDeepActiveElement()).toBe(modalClose);

    // 关闭内层模态框后，overlay 自身的 Tab 陷阱恢复生效
    modalClose.click();
    await nextTick();
    expect(shadowRoot.querySelector(".settings-panel")).toBeNull();

    const overlayFirst = document.querySelector<HTMLElement>("#lol-tft-overlay-head a")!;
    overlayFirst.focus();
    overlayFirst.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, composed: true, cancelable: true }));
    expect(getDeepActiveElement()).toBe(settingsBtn);
  });

  it("Shadow DOM 内从 SettingsPanel 直接切换到 FavoritesManager 时焦点平稳交接，关闭后回到原触发按钮", async () => {
    const { shadowRoot } = await openOverlayWithShadowApp();

    const settingsBtn = shadowRoot.querySelector<HTMLButtonElement>(".open-settings")!;
    settingsBtn.focus();
    settingsBtn.click();
    await nextTick();
    expect(getDeepActiveElement()).toBe(shadowRoot.querySelector(".settings-panel .favorites-manager-close"));

    const switchBtn = Array.from(shadowRoot.querySelectorAll<HTMLButtonElement>(".settings-panel button"))
      .find((b) => b.textContent === "打开收藏管理")!;
    switchBtn.focus();
    switchBtn.click();
    await nextTick();

    expect(shadowRoot.querySelector(".settings-panel")).toBeNull();
    expect(shadowRoot.querySelector(".favorites-manager")).not.toBeNull();
    expect(getDeepActiveElement()).toBe(shadowRoot.querySelector(".favorites-manager .favorites-manager-close"));

    getDeepActiveElement()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true, cancelable: true }));
    await nextTick();

    expect(shadowRoot.querySelector(".favorites-manager")).toBeNull();
    expect(document.getElementById("lol-tft-overlay")).not.toBeNull();
    expect(getDeepActiveElement()).toBe(settingsBtn);
  });

  it("IME 输入法组合态按 Escape 不关闭弹窗", async () => {
    const closed = vi.fn();
    const Dialog = defineComponent({
      setup() {
        const dialogRef = ref<HTMLElement | null>(null);
        const closeRef = ref<HTMLButtonElement | null>(null);
        useDialogFocus({ dialogRef, initialFocusRef: closeRef, onClose: closed });
        return { dialogRef, closeRef };
      },
      template: `<section ref="dialogRef" role="dialog" aria-modal="true"><button ref="closeRef" type="button">关闭</button></section>`
    });

    const host = document.createElement("div");
    document.body.appendChild(host);
    const app = createApp(Dialog);
    app.mount(host);
    await nextTick();

    const btn = host.querySelector("button")!;
    btn.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true }));
    expect(closed).not.toHaveBeenCalled();

    btn.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(closed).toHaveBeenCalledTimes(1);

    app.unmount();
  });

  it("Shadow DOM 内 AppHeader 收藏浮层支持外部点击与 Esc 收起，不误关外层浮层", async () => {
    useFavorites().toggle({ name: "甲", area: 1, accountType: "2", id: "10" });
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: "/", name: "bind-area", component: { template: "<div />" } },
        { path: "/area/:area", name: "area", component: { template: "<div />" } },
        { path: "/summary/:area/:accountType/:id", name: "summary", component: { template: "<div />" } },
        { path: "/aram", name: "aram", component: { template: "<div />" } },
        { path: "/search/:nickname", name: "search", component: { template: "<div />" } }
      ]
    });
    await router.push("/");
    await router.isReady();

    let shadowRoot: ShadowRoot | null = null;
    window.LolTft = {
      mountLolTft({ host }: { host: HTMLElement }) {
        const shadow = host.attachShadow({ mode: "open" });
        shadowRoot = shadow;
        const container = document.createElement("div");
        shadow.appendChild(container);
        const app = createApp(AppHeader);
        app.use(router);
        app.mount(container);
        return {
          unmount() {
            app.unmount();
            container.remove();
          }
        };
      }
    };

    panel = createPanel(vi.fn(), vi.fn());
    await panel.openPanel();
    await nextTick();

    const style = document.getElementById("lol-tft-entry-style")!.textContent!;
    expect(style).toContain("#lol-tft-overlay-head{display:flex;flex:none;align-items:center;gap:12px;padding:5px 14px;");
    expect(style).toContain(".lol-tft-overlay-close{padding:3px 10px;");

    const details = shadowRoot!.querySelector<HTMLDetailsElement>(".header-favorites")!;
    const summary = shadowRoot!.querySelector<HTMLElement>(".header-favorites > summary")!;
    const favOpenBtn = shadowRoot!.querySelector<HTMLButtonElement>(".favorite-open")!;
    const settingsBtn = shadowRoot!.querySelector<HTMLButtonElement>(".header-settings-link")!;

    // 展开后点击浮层内部保持打开
    details.open = true;
    favOpenBtn.dispatchEvent(new Event("pointerdown", { bubbles: true, composed: true }));
    await nextTick();
    expect(details.open).toBe(true);

    // 点击 Shadow DOM 内浮层外部，通过 composedPath 收起
    settingsBtn.dispatchEvent(new Event("pointerdown", { bubbles: true, composed: true }));
    await nextTick();
    expect(details.open).toBe(false);

    // 展开后按 Esc：只收起收藏浮层并将焦点还给 summary，外层 #lol-tft-overlay 保持打开
    details.open = true;
    favOpenBtn.focus();
    favOpenBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true, cancelable: true }));
    await nextTick();
    expect(details.open).toBe(false);
    expect(document.getElementById("lol-tft-overlay")).not.toBeNull();
    expect(getDeepActiveElement()).toBe(summary);

    // 再次按 Esc：收藏浮层已关闭，才关闭外层 #lol-tft-overlay 并回到入口按钮
    summary.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true, cancelable: true }));
    expect(document.getElementById("lol-tft-overlay")).toBeNull();
    expect(document.activeElement).toBe(launcher);
  });
});
