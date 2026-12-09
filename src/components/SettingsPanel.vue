<template>
  <div class="favorites-manager-backdrop" role="presentation" @click.self="close">
    <section
      ref="dialogRef"
      class="favorites-manager settings-panel"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-panel-title"
    >
      <div class="favorites-manager-head">
        <div>
          <h2 id="settings-panel-title">设置与数据</h2>
          <p class="favorites-manager-count">
            v{{ version }}
            <span class="favorites-manager-hint">只管理本机浏览器中的数据</span>
          </p>
        </div>
        <button ref="closeRef" type="button" class="favorites-manager-close" title="关闭" aria-label="关闭设置" @click="close">×</button>
      </div>

      <div class="settings-body">
        <div v-if="pendingConfirm" class="inline-confirm" role="alertdialog" :aria-label="pendingConfirm.message">
          <span class="inline-confirm-text">{{ pendingConfirm.message }}</span>
          <span class="inline-confirm-actions">
            <button type="button" class="favorites-manager-mini inline-confirm-ok" @click="confirmPending">{{ pendingConfirm.confirmLabel }}</button>
            <button ref="confirmCancelRef" type="button" class="favorites-manager-mini inline-confirm-cancel" @click="cancelPending">取消</button>
          </span>
        </div>

        <p v-if="notice" class="favorites-manager-notice" role="status">{{ notice }}</p>

        <section v-if="loginPersistence" class="settings-section">
          <div class="settings-section-head">
            <h3>登录状态保持</h3>
            <span class="settings-status-badge" :class="{ 'settings-status-badge--active': persistenceStatus?.enabled && persistenceStatus.matchesCurrentAccount }">
              {{ persistenceBadgeText }}
            </span>
          </div>
          <p class="settings-hint">{{ persistenceSummaryText }}</p>
          <p v-if="persistenceStatus?.lastError" class="settings-error" role="alert">最近状态：{{ persistenceStatus.lastError }}</p>
          <div class="settings-actions">
            <button
              type="button"
              class="favorites-manager-action"
              :disabled="persistenceBusy"
              @click="enablePersistence"
            >{{ persistenceEnableLabel }}</button>
            <button
              v-if="persistenceStatus?.enabled"
              type="button"
              class="favorites-manager-action"
              :disabled="persistenceBusy"
              @click="disablePersistence"
            >关闭保持</button>
          </div>
        </section>

        <section class="settings-section">
          <div class="settings-section-head">
            <h3>本机数据</h3>
            <span>约 {{ formatBytes(totalBytes) }}</span>
          </div>
          <p class="settings-hint">清理缓存不会退出登录，也不会修改 WeGame 账号数据。</p>
          <div v-for="category in categories" :key="category.id" class="settings-row">
            <div class="settings-meta">
              <strong>{{ category.label }}</strong>
              <small>{{ category.description }}</small>
              <small>{{ categoryMeta(category) }} · {{ formatBytes(category.bytes) }}</small>
            </div>
            <button
              type="button"
              class="favorites-manager-mini"
              :disabled="category.id === 'battle' ? false : category.keys.length === 0"
              @click="clearCategory(category)"
            >清理</button>
          </div>
        </section>

        <section class="settings-section">
          <div class="settings-section-head">
            <h3>收藏与诊断</h3>
          </div>
          <div class="settings-actions">
            <button type="button" class="favorites-manager-action" @click="emit('openFavorites')">打开收藏管理</button>
            <button type="button" class="favorites-manager-action" @click="copyDiagnostics">复制诊断信息</button>
            <button type="button" class="favorites-manager-action favorites-manager-danger" @click="clearAll">清空全部本地数据</button>
          </div>
        </section>

        <section class="settings-section">
          <div class="settings-section-head">
            <h3>诊断信息</h3>
          </div>
          <pre class="settings-diagnostic" tabindex="0" aria-label="诊断信息">{{ diagnostics }}</pre>
        </section>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { clearAramggApiKey, clearAramggCache, hasAramggApiKey, isAramggApiKeySessionOnly } from "../api/aramgg";
import { clearStaticDataCache } from "../api/staticData";
import { clearBattleFeedCache } from "../composables/useBattleFeed";
import { clearBattleDetailCache } from "../composables/useBattleDetail";
import { useDialogFocus } from "../composables/useDialogFocus";
import { useFavorites } from "../composables/useFavorites";
import { useRecentPlayers } from "../composables/useRecentPlayers";
import { useSearchHistory } from "../composables/useSearchHistory";
import { formatPersistenceDeadline, getLoginPersistenceApi, type LoginPersistenceStatus } from "../utils/loginPersistence";
import { getPersistedBattleDetailStats, type PersistedBattleDetailStats } from "../utils/battleDetailStore";
import {
  MEMORY_ONLY_CATEGORY,
  formatBytes,
  listLocalDataCategories,
  removeAllLocalData,
  removeLocalDataCategory
} from "../utils/localData";
import type { LocalDataCategoryId } from "../utils/localData";

type SettingsCategoryId = LocalDataCategoryId | "battle";

interface SettingsCategory {
  id: SettingsCategoryId;
  label: string;
  description: string;
  keys: string[];
  bytes: number;
}

interface PendingConfirm {
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
}

const emit = defineEmits<{ close: []; openFavorites: [] }>();
const version = __APP_VERSION__;
const dialogRef = ref<HTMLElement | null>(null);
const closeRef = ref<HTMLButtonElement | null>(null);
const confirmCancelRef = ref<HTMLButtonElement | null>(null);
const notice = ref("");
const pendingConfirm = ref<PendingConfirm | null>(null);
const inventoryVersion = ref(0);
let confirmTrigger: HTMLElement | null = null;
const loginPersistence = getLoginPersistenceApi();
const persistenceStatus = ref<LoginPersistenceStatus | null>(null);
const persistenceBusy = ref(false);
const battleDetailStats = ref<PersistedBattleDetailStats>({ count: 0, bytes: 0 });
let isUnmounted = false;

const persistenceBadgeText = computed(() => {
  if (!persistenceStatus.value) return "检查中…";
  if (!persistenceStatus.value.enabled) return "未开启";
  return persistenceStatus.value.matchesCurrentAccount ? "已开启" : "其他账号已开启";
});

const persistenceSummaryText = computed(() => {
  const status = persistenceStatus.value;
  if (!status) return "正在读取当前浏览器的保持本机登录状态…";
  const days = status.retentionDays;
  if (status.enabled && status.matchesCurrentAccount) {
    return `已为当前账号开启保持本机登录，截止时间：${formatPersistenceDeadline(status.expiresAtMs)}。WeGame 更新会话 Cookie 时会自动续写（若官方票据提前失效或浏览器设置了关闭时清除 Cookie，仍需重新登录）。`;
  }
  if (status.enabled) {
    return `已为其他账号开启保持本机登录（截止：${formatPersistenceDeadline(status.expiresAtMs)}）；当前未登录或已切换账号，可为当前账号重新保存 ${days} 天。`;
  }
  return `WeGame 默认使用会话 Cookie，关闭浏览器或关机后会退出登录。开启后可将当前账号会话延长至最多 ${days} 天。`;
});

const persistenceEnableLabel = computed(() => {
  const days = persistenceStatus.value?.retentionDays ?? 30;
  if (persistenceBusy.value) return "保存中…";
  if (persistenceStatus.value?.enabled && persistenceStatus.value.matchesCurrentAccount) {
    return `重新保存 ${days} 天`;
  }
  return `开启保持登录（${days} 天）`;
});

async function refreshPersistenceStatus(): Promise<void> {
  if (!loginPersistence) return;
  try {
    const status = await loginPersistence.getStatus();
    if (!isUnmounted) persistenceStatus.value = status;
  } catch {
    if (!isUnmounted) {
      persistenceStatus.value = {
        enabled: false,
        expiresAtMs: null,
        matchesCurrentAccount: false,
        lastError: "读取保持登录状态失败，请检查脚本管理器存储权限。",
        retentionDays: 30
      };
    }
  }
}

async function enablePersistence(): Promise<void> {
  if (!loginPersistence || persistenceBusy.value) return;
  persistenceBusy.value = true;
  try {
    const result = await loginPersistence.enable();
    if (isUnmounted) return;
    persistenceStatus.value = result.status;
    setNotice(result.message);
  } catch {
    if (!isUnmounted) setNotice("保存登录状态失败，请检查脚本的 WeGame Cookie 权限。");
  } finally {
    if (!isUnmounted) persistenceBusy.value = false;
  }
}

async function disablePersistence(): Promise<void> {
  if (!loginPersistence || persistenceBusy.value) return;
  persistenceBusy.value = true;
  try {
    const result = await loginPersistence.disable();
    if (isUnmounted) return;
    persistenceStatus.value = result.status;
    setNotice(result.message);
  } catch {
    if (!isUnmounted) setNotice("关闭保持本机登录失败，请重试。");
  } finally {
    if (!isUnmounted) persistenceBusy.value = false;
  }
}

async function refreshBattleDetailStats(): Promise<void> {
  const stats = await getPersistedBattleDetailStats();
  if (!isUnmounted) battleDetailStats.value = stats;
}

onMounted(() => {
  void refreshPersistenceStatus();
  void refreshBattleDetailStats();
});

onBeforeUnmount(() => {
  isUnmounted = true;
});

const { favorites, clear: clearFavorites } = useFavorites();
const { recentPlayers, clear: clearRecentPlayers } = useRecentPlayers();
const { historyNames, clear: clearSearchHistory } = useSearchHistory();

const categories = computed<SettingsCategory[]>(() => {
  void inventoryVersion.value;
  void favorites.value.length;
  void recentPlayers.value.length;
  void historyNames.value.length;
  return [
    { ...MEMORY_ONLY_CATEGORY, keys: [], bytes: battleDetailStats.value.bytes },
    ...listLocalDataCategories()
  ];
});

const totalBytes = computed(() => categories.value.reduce((sum, category) => sum + category.bytes, 0));

const diagnostics = computed(() => {
  const lines = [
    "LOL 战绩助手 v" + version,
    "URL: " + location.href,
    "UA: " + navigator.userAgent
  ];
  if (loginPersistence) {
    const status = persistenceStatus.value;
    const summary = !status
      ? "检查中"
      : status.enabled
        ? (status.matchesCurrentAccount ? "已开启" : "其他账号已开启") + "（至 " + formatPersistenceDeadline(status.expiresAtMs) + "）"
        : "未开启";
    lines.push("保持本机登录: " + summary);
  }
  lines.push("本地数据:");
  for (const category of categories.value) {
    lines.push("- " + category.label + ": " + formatBytes(category.bytes) + " / " + category.keys.length + " 个键");
  }
  return lines.join("\n");
});

function categoryMeta(category: SettingsCategory): string {
  switch (category.id) {
    case "battle":
      return battleDetailStats.value.count > 0
        ? `内存 + 本机已缓存 ${battleDetailStats.value.count} 局详情`
        : "内存缓存";
    case "favorites":
      return favorites.value.length + " 位玩家";
    case "recent":
      return recentPlayers.value.length + " 位玩家";
    case "search":
      return historyNames.value.length + " 条昵称";
    case "aramgg-cache":
      return category.keys.length + " 个缓存键";
    case "aramgg-key":
      return hasAramggApiKey() ? (isAramggApiKeySessionOnly() ? "已配置（仅本次会话）" : "已配置") : "未配置";
    case "static":
      return category.keys.length + " 项";
    case "preferences":
      return category.keys.length + " 项";
    default:
      return category.keys.length + " 个键";
  }
}

function setNotice(message: string): void {
  notice.value = message;
}

function getActiveElement(): HTMLElement | null {
  const root = dialogRef.value?.getRootNode();
  let active: Element | null =
    root && "activeElement" in root
      ? (root as Document | ShadowRoot).activeElement
      : document.activeElement;
  while (active?.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  return active instanceof HTMLElement ? active : null;
}

function requestConfirm(config: PendingConfirm): void {
  confirmTrigger = getActiveElement();
  pendingConfirm.value = config;
  void nextTick(() => {
    confirmCancelRef.value?.focus();
  });
}

function restoreConfirmFocus(): void {
  const target = confirmTrigger;
  confirmTrigger = null;
  void nextTick(() => {
    const canFocus = Boolean(
      target &&
      target.isConnected &&
      dialogRef.value?.contains(target) &&
      !target.matches(":disabled")
    );
    (canFocus ? target : closeRef.value)?.focus();
  });
}

function cancelPending(): void {
  if (!pendingConfirm.value) return;
  pendingConfirm.value = null;
  restoreConfirmFocus();
}

function confirmPending(): void {
  const current = pendingConfirm.value;
  if (!current) return;
  pendingConfirm.value = null;
  current.onConfirm();
  restoreConfirmFocus();
}

function close(): void {
  pendingConfirm.value = null;
  emit("close");
}

function handleDialogEscape(): void {
  if (pendingConfirm.value) {
    cancelPending();
    return;
  }
  close();
}

function clearCategory(category: SettingsCategory): void {
  if (category.id === "favorites") {
    requestConfirm({
      message: `确定清空全部 ${favorites.value.length} 位收藏？此操作不可撤销。`,
      confirmLabel: "确认清空",
      onConfirm: () => {
        clearFavorites();
        removeLocalDataCategory("favorites");
        inventoryVersion.value += 1;
        setNotice("已清空收藏");
      }
    });
    return;
  }
  pendingConfirm.value = null;
  switch (category.id) {
    case "battle":
      clearBattleFeedCache();
      clearBattleDetailCache();
      battleDetailStats.value = { count: 0, bytes: 0 };
      setNotice("已清理战绩缓存");
      break;
    case "recent":
      clearRecentPlayers();
      removeLocalDataCategory("recent");
      setNotice("已清空最近查看");
      break;
    case "search":
      clearSearchHistory();
      removeLocalDataCategory("search");
      setNotice("已清空搜索历史");
      break;
    case "aramgg-cache":
      clearAramggCache();
      setNotice("已清理海克斯数据缓存");
      break;
    case "aramgg-key":
      clearAramggApiKey();
      setNotice("已清除海克斯 API Key");
      break;
    case "static":
      clearStaticDataCache();
      setNotice("已清理静态资料缓存");
      break;
    case "preferences":
      removeLocalDataCategory("preferences");
      setNotice("已清理界面偏好，刷新页面后部分状态会重置");
      break;
  }
  inventoryVersion.value += 1;
}

function clearAll(): void {
  requestConfirm({
    message: "确定清空全部本地数据？收藏、最近查看、搜索历史和缓存都会删除，且不可撤销。",
    confirmLabel: "确认清空",
    onConfirm: () => {
      clearBattleFeedCache();
      clearBattleDetailCache();
      battleDetailStats.value = { count: 0, bytes: 0 };
      clearAramggCache();
      clearAramggApiKey();
      clearStaticDataCache();
      clearFavorites();
      clearRecentPlayers();
      clearSearchHistory();
      removeAllLocalData();
      inventoryVersion.value += 1;
      setNotice("已清空全部本地数据");
    }
  });
}

async function copyDiagnostics(): Promise<void> {
  try {
    await navigator.clipboard.writeText(diagnostics.value);
    setNotice("诊断信息已复制");
  } catch {
    setNotice("复制失败，请检查浏览器剪贴板权限");
  }
}

useDialogFocus({
  dialogRef,
  initialFocusRef: closeRef,
  onClose: handleDialogEscape
});
</script>
