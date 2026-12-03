<template>
  <header class="app-header">
    <span class="header-brand"><span aria-hidden="true" class="header-brand-mark">L</span> 战绩助手</span>
    <nav class="header-nav" aria-label="主要页面">
      <button type="button" class="header-button" :class="{ 'header-button--active': route.name === 'summary' }"
        :disabled="!currentArea || loggingIn" :title="!currentArea ? '请先选择大区' : undefined" @click="goSelf">我的战绩</button>
      <router-link class="header-button" :to="{ name: 'aram' }" title="海克斯大乱斗数据（ARAMGG）">海克斯数据</router-link>
    </nav>
    <form class="header-search" @submit.prevent="search">
      <select :value="selectedArea" class="area-select" aria-label="选择区服" @change="selectArea">
        <option value="" disabled>选择区服</option>
        <option v-for="area in areas" :key="area.value" :value="area.value">{{ area.label }}</option>
      </select>
      <input v-model.trim="keyword" type="search" placeholder="搜索召唤师" aria-label="搜索召唤师" />
      <button type="submit" class="header-search-submit" aria-label="提交召唤师搜索" title="搜索">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>
      </button>
    </form>

    <details ref="favoritesDetails" class="header-favorites" @keydown="handleFavoritesEscape">
      <summary>收藏 {{ favorites.length }}</summary>
      <div class="favorites-pop">
        <p v-if="!favorites.length" class="favorites-empty">还没有收藏玩家</p>
        <template v-else>
          <div v-for="group in favoriteGroups" :key="group.name" class="favorite-group">
            <p class="favorite-group-title">{{ group.name }}</p>
            <div
              v-for="f in group.entries"
              :key="favoriteKey(f)"
              class="favorite-row"
              :class="{ 'favorite-row--dragging': draggingKey === favoriteKey(f) }"
              draggable="true"
              @dragstart="startDrag(f, $event)"
              @dragend="endDrag"
              @dragover.prevent
              @drop="dropOn(f, $event)"
            >
              <button type="button" class="favorite-open" @click="openFavorite(f)">
                <span class="favorite-name">{{ f.name }}</span>
                <span class="favorite-area">
                  {{ getAreaName(f.area) }}
                  <template v-if="f.lastRank"> · {{ f.lastRank }}</template>
                </span>
                <span v-if="f.note" class="favorite-note">{{ f.note }}</span>
              </button>
              <input
                v-if="noteEditingKey === favoriteKey(f)"
                class="favorite-note-input"
                :aria-label="'备注：' + f.name"
                :value="f.note"
                placeholder="备注（回车保存）"
                @input="noteDraft = ($event.target as HTMLInputElement).value"
                @keydown.enter.prevent="saveNote(f)"
                @keydown.esc.stop.prevent="cancelNote($event)"
                @blur="saveNote(f)"
              />
              <button v-else type="button" class="favorite-note-edit" title="编辑备注" aria-label="编辑备注" @click="startEditNote(f)">
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="M4 20h4.2L19 9.2 14.8 5 4 15.8V20Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" />
                  <path d="m12.9 6.9 4.2 4.2" fill="none" stroke="currentColor" stroke-width="1.7" />
                </svg>
              </button>
              <button type="button" class="favorite-remove" :title="'取消收藏：' + f.name" @click="removeFavorite(f)">×</button>
            </div>
          </div>
        </template>
        <button type="button" class="favorites-manage-button" @click="openManager">管理收藏…</button>
      </div>
    </details>

    <span class="header-spacer"></span>

    <button v-if="loggedIn" type="button" class="header-link" @click="handleLogout">注销</button>
    <button v-else type="button" class="header-button header-button--login" :disabled="loggingIn" @click="handleLogin">
      {{ loggingIn ? "等待登录…" : "登录" }}
    </button>
    <button type="button" class="header-link header-settings-link" title="设置与数据" @click="openSettings">设置</button>
    <div v-if="loginError || loggingIn" class="header-login-status" role="status">
      <span v-if="loginError" role="alert" class="login-error">{{ loginError }}</span>
      <button v-if="loggingIn" type="button" class="header-button" @click="cancel">取消等待</button>
      <button type="button" class="header-button" @click="openLink(LOGIN_PAGE_URL)">去官网登录页 ↗</button>
    </div>

    <FavoritesManager v-if="managerOpen" @close="managerOpen = false" />
    <SettingsPanel v-if="settingsOpen" @close="settingsOpen = false" @open-favorites="openFavoritesFromSettings" />
  </header>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { areas, getAreaName } from "../const/areas";
import { favoriteKey, useFavorites } from "../composables/useFavorites";
import type { FavoriteEntry } from "../composables/useFavorites";
import FavoritesManager from "./FavoritesManager.vue";
import SettingsPanel from "./SettingsPanel.vue";
import { readStorage, writeStorage } from "../utils/storage";
import { getLoginUser, getSelfUinFromCookie, hasLoginState, logout, triggerLogin, waitForLogin } from "../utils/wegameLogin";
import { useLoginAction } from "../composables/useLoginAction";

const LOGIN_PAGE_URL = "https://www.wegame.com.cn/home/";

const route = useRoute();
const router = useRouter();

function readPreferredArea(): string {
  return String(readStorage<string>("last-area", "") || readStorage<number>("area", 0) || "");
}

const selectedArea = ref<number | "">("");
const preferredArea = ref(readPreferredArea());
const keyword = ref("");
const loggedIn = ref(false);
const { pending: loggingIn, loginError, run, cancel } = useLoginAction();

// 常驻收藏入口：与各页面共用同一份 useFavorites 单例数据
const favoritesDetails = ref<HTMLDetailsElement | null>(null);
const managerOpen = ref(false);
const settingsOpen = ref(false);
const { favorites, remove: removeFavoriteEntry, update: updateFavorite, move: moveFavorite } = useFavorites();

/** 未设置 group 的条目统一落在这个分组里，并排在所有自定义分组之后 */
const UNGROUPED_LABEL = "未分组";

interface FavoriteGroup {
  name: string;
  entries: FavoriteEntry[];
}

/** 分组展示顺序：自定义分组按首次出现顺序，未分组放最后 */
const favoriteGroups = computed<FavoriteGroup[]>(() => {
  const named = new Map<string, FavoriteEntry[]>();
  const ungrouped: FavoriteEntry[] = [];
  for (const entry of favorites.value) {
    const group = (entry.group || "").trim();
    if (!group) {
      ungrouped.push(entry);
      continue;
    }
    const list = named.get(group);
    if (list) list.push(entry);
    else named.set(group, [entry]);
  }
  const groups: FavoriteGroup[] = Array.from(named, ([name, entries]) => ({ name, entries }));
  if (ungrouped.length) groups.push({ name: UNGROUPED_LABEL, entries: ungrouped });
  for (const group of groups) {
    group.entries.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  }
  return groups;
});

// 备注行内编辑：同一时间只展开一行
const noteEditingKey = ref("");
const noteDraft = ref("");

function startEditNote(entry: FavoriteEntry): void {
  noteEditingKey.value = favoriteKey(entry);
  noteDraft.value = entry.note || "";
  void nextTick(() => {
    favoritesDetails.value?.querySelector<HTMLInputElement>(".favorite-note-input")?.focus();
  });
}

function cancelNote(event?: Event): void {
  if (event instanceof KeyboardEvent && event.isComposing) return;
  const row = (event?.currentTarget as HTMLElement | null)?.closest<HTMLElement>(".favorite-row") ?? null;
  noteEditingKey.value = "";
  noteDraft.value = "";
  void nextTick(() => {
    row?.querySelector<HTMLElement>(".favorite-note-edit")?.focus();
  });
}

function saveNote(entry: FavoriteEntry): void {
  const key = favoriteKey(entry);
  // 回车收起后紧跟的 blur 不再重复写入
  if (noteEditingKey.value !== key) return;
  noteEditingKey.value = "";
  updateFavorite(key, { note: noteDraft.value });
  noteDraft.value = "";
}

// 拖拽排序：dragstart 记录来源 key，drop 到目标行时调用 move
const draggingKey = ref("");

function startDrag(entry: FavoriteEntry, event: DragEvent): void {
  draggingKey.value = favoriteKey(entry);
  // Firefox 等浏览器只有 setData 后才真正开始拖拽
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", draggingKey.value);
  }
}

function endDrag(): void {
  draggingKey.value = "";
}

function dropOn(entry: FavoriteEntry, event: DragEvent): void {
  const fromKey = draggingKey.value || event.dataTransfer?.getData("text/plain") || "";
  draggingKey.value = "";
  if (!fromKey) return;
  moveFavorite(fromKey, favoriteKey(entry));
}

function closeFavorites(): void {
  noteEditingKey.value = "";
  noteDraft.value = "";
  if (favoritesDetails.value) favoritesDetails.value.open = false;
}

function onDocumentPointerdown(event: Event): void {
  const details = favoritesDetails.value;
  if (!details?.open) return;
  const path = typeof event.composedPath === "function" ? event.composedPath() : [];
  if (path.includes(details)) return;
  if (event.target instanceof Node && details.contains(event.target)) return;
  closeFavorites();
}

function handleFavoritesEscape(event: KeyboardEvent): void {
  if (event.key !== "Escape") return;
  if (event.defaultPrevented || event.isComposing) return;
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const details = favoritesDetails.value;
  if (!details?.open || noteEditingKey.value) return;
  event.preventDefault();
  event.stopPropagation();
  closeFavorites();
  details.querySelector<HTMLElement>("summary")?.focus();
}

function openManager(): void {
  const summary = favoritesDetails.value?.querySelector<HTMLElement>("summary") ?? null;
  closeFavorites();
  // 收起 <details> 会隐藏内部按钮导致焦点丢失；先落焦到可见的 <summary>，弹窗关闭时即可稳定恢复。
  summary?.focus();
  managerOpen.value = true;
}

function openSettings(): void {
  closeFavorites();
  settingsOpen.value = true;
}

function openFavoritesFromSettings(): void {
  settingsOpen.value = false;
  managerOpen.value = true;
}

function openFavorite(entry: FavoriteEntry): void {
  closeFavorites();
  updateFavorite(favoriteKey(entry), { lastSeenAt: Date.now() });
  void router.push({
    name: "summary",
    params: { area: String(entry.area), accountType: entry.accountType || "2", id: entry.id }
  });
}

function removeFavorite(entry: FavoriteEntry): void {
  removeFavoriteEntry(favoriteKey(entry));
}

const currentArea = computed(() => preferredArea.value || String(route.params.area || ""));

function syncPreferredArea(): void {
  const stored = readPreferredArea();
  if (stored) preferredArea.value = stored;
  selectedArea.value = Number(route.params.area || preferredArea.value) || "";
}

onMounted(() => {
  window.addEventListener("lol-tft:preferred-area-change", syncPreferredArea);
  document.addEventListener("pointerdown", onDocumentPointerdown, true);
  document.addEventListener("keydown", handleFavoritesEscape, true);
  // 登录状态以 cookie 为准。
  loggedIn.value = hasLoginState();
  // 记住过区服且登录态在 → 直接落地自己的战绩页（刷新后不再退回「请先选择区服」）
  const lastArea = preferredArea.value;
  if (lastArea && !route.params.area && hasLoginState()) {
    void router.push({ name: "area", params: { area: lastArea } });
  }
  const fromRoute = route.params.area;
  if (fromRoute) {
    selectedArea.value = Number(fromRoute) || 0;
    return;
  }
  selectedArea.value = Number(preferredArea.value) || "";
});

onBeforeUnmount(() => {
  window.removeEventListener("lol-tft:preferred-area-change", syncPreferredArea);
  document.removeEventListener("pointerdown", onDocumentPointerdown, true);
  document.removeEventListener("keydown", handleFavoritesEscape, true);
});

/** 只有用户主动选择大区时才更新个人常驻大区。 */
function selectArea(event: Event): void {
  const area = (event.target as HTMLSelectElement).value;
  selectedArea.value = Number(area);
  preferredArea.value = area;
  writeStorage("area", Number(area));
  writeStorage("last-area", area);
  void router.replace({ name: "area", params: { area } });
}

watch(() => route.params.area, (value) => {
  const stored = readPreferredArea();
  if (stored) preferredArea.value = stored;
  selectedArea.value = Number(value || preferredArea.value) || "";
  loggedIn.value = hasLoginState();
});

watch(
  () => [route.name, route.params.nickname] as const,
  ([name, nickname]) => {
    const value = Array.isArray(nickname) ? nickname[0] : nickname;
    keyword.value = name === "search" ? String(value || "") : "";
  },
  { immediate: true }
);

function search(): void {
  if (!keyword.value) return;
  void router.push({ name: "search", params: { nickname: keyword.value } });
}

async function showSelf(user: { uin: string }, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return;
  loggedIn.value = true;
  if (currentArea.value) {
    await router.replace({ name: "summary", params: { area: currentArea.value, accountType: "1", id: user.uin } });
  }
}

function goSelf(): Promise<void> {
  const area = currentArea.value;
  if (!area) return Promise.resolve();
  // cookie 直达（不碰 SDK）；cookie 缺失才走 SDK 解析（fallback 恢复场景）
  const cookieUin = getSelfUinFromCookie();
  if (cookieUin) {
    return router.push({ name: "summary", params: { area, accountType: "1", id: cookieUin } }).then(() => undefined);
  }
  return run(async (signal) => {
    const user = await getLoginUser({ signal });
    if (signal.aborted) return;
    loggedIn.value = true;
    await router.replace({ name: "summary", params: { area, accountType: "1", id: user.uin } });
  });
}

function handleLogin(): Promise<void> {
  return run(async (signal) => {
    await triggerLogin({ signal });
    const user = await waitForLogin({ signal });
    await showSelf(user, signal);
  });
}

function handleLogout(): void {
  logout();
  window.setTimeout(() => window.location.reload(), 300);
}

function openLink(url: string): void {
  window.open(url, "_blank", "noopener");
}
</script>
