import { onBeforeUnmount, onMounted } from "vue";
import type { Ref } from "vue";

export interface UseDialogFocusOptions {
  /** 对话框容器节点（通常是带 role="dialog" aria-modal="true" 的元素） */
  dialogRef: Readonly<Ref<HTMLElement | null>>;
  /** 打开时优先聚焦的节点；缺失或不可聚焦时回退到对话框内首个可聚焦元素 */
  initialFocusRef?: Readonly<Ref<HTMLElement | null>>;
  /** 按下 Escape 时的关闭回调 */
  onClose: () => void;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "summary",
  "[tabindex]:not([tabindex='-1'])",
  "[contenteditable]:not([contenteditable='false'])"
].join(",");

function safeFocus(el: HTMLElement | null): void {
  if (!el) return;
  try {
    el.focus();
  } catch {
    /* ignore */
  }
}

function getDeepActiveElement(root?: Node | null): HTMLElement | null {
  let active: Element | null =
    root && "activeElement" in root
      ? (root as Document | ShadowRoot).activeElement
      : null;
  if (!active && typeof document !== "undefined") {
    active = document.activeElement;
  }
  while (active?.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  return active instanceof HTMLElement ? active : null;
}

function hasNegativeTabIndex(el: HTMLElement): boolean {
  const raw = el.getAttribute("tabindex");
  return raw !== null && Number(raw) < 0;
}

function containsAcrossShadow(ancestor: Node, descendant: Node | null): boolean {
  let node: Node | null = descendant;
  while (node) {
    if (node === ancestor) return true;
    if (node.parentNode) {
      node = node.parentNode;
    } else if (typeof ShadowRoot !== "undefined" && node instanceof ShadowRoot) {
      node = node.host;
    } else {
      node = null;
    }
  }
  return false;
}

function findClosedDetailsSummary(el: HTMLElement): HTMLElement | null {
  const closedDetails = el.closest("details:not([open])");
  if (!closedDetails || el.closest("summary")) return null;
  for (const child of Array.from(closedDetails.children)) {
    if (child.tagName === "SUMMARY" && child instanceof HTMLElement) {
      return child;
    }
  }
  return null;
}

function isElementFocusable(el: HTMLElement, boundary: HTMLElement): boolean {
  if (hasNegativeTabIndex(el)) return false;
  if (el.hasAttribute("inert") || el.closest("[inert]")) return false;
  if (el.matches(":disabled")) return false;
  const closedDetails = el.closest("details:not([open])");
  if (closedDetails && !el.closest("summary")) return false;

  let current: HTMLElement | null = el;
  while (current) {
    if (current.hidden) return false;
    if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
      const style = window.getComputedStyle(current);
      if (style.display === "none") return false;
      if (current === el && (style.visibility === "hidden" || style.visibility === "collapse")) {
        return false;
      }
    }
    if (current === boundary) break;
    current = current.parentElement;
  }

  // 真实浏览器中对话框容器一定有布局盒；jsdom 无布局引擎时两者均为空，不误杀可见元素。
  if (boundary.getClientRects().length > 0 && el.getClientRects().length === 0) {
    return false;
  }
  return true;
}

export function getFocusableElements(dialogEl: HTMLElement): HTMLElement[] {
  const candidates = Array.from(dialogEl.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return candidates.filter((el) => isElementFocusable(el, dialogEl));
}

function resolveRestoreTarget(
  previousActive: HTMLElement | null,
  closingDialog: HTMLElement | null
): HTMLElement | null {
  if (!previousActive || !previousActive.isConnected) return null;
  if (closingDialog && closingDialog.contains(previousActive)) return null;
  if (
    typeof document !== "undefined" &&
    (previousActive === document.body || previousActive === document.documentElement)
  ) {
    return null;
  }

  const fallbackSummary = findClosedDetailsSummary(previousActive);
  const target = fallbackSummary ?? previousActive;
  if (!target.isConnected || target.hidden || target.matches(":disabled")) return null;
  return target;
}

/**
 * 为模态对话框提供焦点陷阱、Escape 关闭与关闭后焦点恢复，兼容 Shadow DOM。
 */
export function useDialogFocus(options: UseDialogFocusOptions): void {
  let previousActive: HTMLElement | null = null;
  let boundDialog: HTMLElement | null = null;
  let boundShadowRoot: ShadowRoot | null = null;
  let lastSeenEvent: KeyboardEvent | null = null;

  function onKeydown(event: KeyboardEvent): void {
    if (event === lastSeenEvent) return;
    lastSeenEvent = event;

    if (event.defaultPrevented || event.isComposing) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const dialogEl = options.dialogRef.value;
    if (!dialogEl) return;

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      options.onClose();
      return;
    }

    if (event.key !== "Tab") return;

    const items = getFocusableElements(dialogEl);
    if (items.length === 0) {
      event.preventDefault();
      if (dialogEl.getAttribute("tabindex") !== null) safeFocus(dialogEl);
      return;
    }

    const first = items[0];
    const last = items[items.length - 1];
    const active = getDeepActiveElement(dialogEl.getRootNode());
    const activeIndex = active ? items.indexOf(active) : -1;

    if (activeIndex === -1) {
      event.preventDefault();
      safeFocus(event.shiftKey ? last : first);
      return;
    }

    if (event.shiftKey && activeIndex === 0) {
      event.preventDefault();
      safeFocus(last);
    } else if (!event.shiftKey && activeIndex === items.length - 1) {
      event.preventDefault();
      safeFocus(first);
    }
  }

  onMounted(() => {
    const dialogEl = options.dialogRef.value;
    const root = dialogEl?.getRootNode() ?? null;
    previousActive = getDeepActiveElement(root);

    if (dialogEl) {
      boundDialog = dialogEl;
      dialogEl.addEventListener("keydown", onKeydown);
      if (typeof ShadowRoot !== "undefined" && root instanceof ShadowRoot) {
        boundShadowRoot = root;
        root.addEventListener("keydown", onKeydown as EventListener);
      }

      const preferred = options.initialFocusRef?.value ?? null;
      if (preferred && dialogEl.contains(preferred) && isElementFocusable(preferred, dialogEl)) {
        safeFocus(preferred);
      } else {
        const items = getFocusableElements(dialogEl);
        if (items.length > 0) safeFocus(items[0]);
        else if (dialogEl.getAttribute("tabindex") !== null) safeFocus(dialogEl);
      }
    }

    window.addEventListener("keydown", onKeydown);
  });

  onBeforeUnmount(() => {
    if (boundDialog) {
      boundDialog.removeEventListener("keydown", onKeydown);
    }
    if (boundShadowRoot) {
      boundShadowRoot.removeEventListener("keydown", onKeydown as EventListener);
    }
    window.removeEventListener("keydown", onKeydown);

    const closingDialog = boundDialog ?? options.dialogRef.value;
    const currentActive = getDeepActiveElement(closingDialog?.getRootNode() ?? null);
    const activeModal = currentActive?.closest("[aria-modal='true']");
    // 仅当焦点未切换到其他同级/新开模态框时恢复焦点，避免与新弹窗争抢焦点。
    const focusMovedToOtherModal = Boolean(
      activeModal &&
      activeModal !== closingDialog &&
      (!closingDialog || !containsAcrossShadow(activeModal, closingDialog))
    );

    if (!focusMovedToOtherModal) {
      safeFocus(resolveRestoreTarget(previousActive, closingDialog));
    }

    previousActive = null;
    boundDialog = null;
    boundShadowRoot = null;
    lastSeenEvent = null;
  });
}
