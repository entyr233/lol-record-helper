<template>
  <div class="page page--landing">
    <h1 class="page-title">{{ selectedArea && hasLogin() ? "英雄联盟战绩查询" : "请先选择区服" }}</h1>
    <p class="landing-sub">选择大区后查看自己的战绩，或直接进入收藏和最近查看的玩家</p>

    <div class="landing-area-picker">
      <div class="landing-area-controls">
        <select
          v-model="selectedArea"
          class="landing-area-select"
          aria-label="选择游戏大区"
          @change="chooseArea(selectedArea)"
        >
          <option value="" disabled>请选择大区</option>
          <option v-for="area in areas" :key="area.value" :value="String(area.value)">{{ area.label }}</option>
        </select>
        <button type="button" class="landing-primary" :disabled="!selectedArea" @click="goSelf">查看我的战绩</button>
      </div>
      <div class="landing-area-quick" role="group" aria-label="常用大区">
        <span class="landing-area-quick-label">常用大区：</span>
        <button
          v-for="item in QUICK_AREAS"
          :key="item.value"
          type="button"
          class="landing-area-chip"
          :class="{ 'landing-area-chip--cur': selectedArea === String(item.value) }"
          :aria-pressed="selectedArea === String(item.value)"
          @click="chooseArea(String(item.value))"
        >
          {{ item.label }}
        </button>
      </div>
    </div>

    <div v-if="favorites.length" class="landing-section">
      <p class="landing-label">收藏</p>
      <div class="landing-chips">
        <button v-for="f in favorites" :key="favoriteKey(f)" type="button" class="landing-chip landing-chip--fav" @click="openFavorite(f)">
          <span class="landing-chip-star"><StarIcon filled /></span>
          <span class="landing-chip-name">{{ f.name }}</span>
          <span class="landing-chip-area">{{ getAreaName(f.area) }}</span>
        </button>
      </div>
    </div>

    <div v-if="recentPlayers.length" class="landing-section">
      <p class="landing-label">最近查看</p>
      <div class="landing-chips">
        <button v-for="player in recentPlayers" :key="recentPlayerKey(player)" type="button" class="landing-chip" @click="openRecentPlayer(player)">
          <span class="landing-chip-name">{{ player.name }}</span>
          <span class="landing-chip-area">{{ getAreaName(player.area) }}</span>
        </button>
      </div>
    </div>

    <div v-if="recentNames.length" class="landing-section">
      <p class="landing-label">最近搜索</p>
      <div class="landing-chips">
        <button v-for="name in recentNames" :key="name" type="button" class="landing-chip" @click="searchName(name)">{{ name }}</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import StarIcon from "../components/StarIcon.vue";
import { readStorage, writeStorage } from "../utils/storage";
import { areas, getAreaName } from "../const/areas";
import type { AreaOption } from "../const/areas";
import { favoriteKey, useFavorites } from "../composables/useFavorites";
import type { FavoriteEntry } from "../composables/useFavorites";
import { recentPlayerKey, useRecentPlayers } from "../composables/useRecentPlayers";
import type { RecentPlayer } from "../composables/useRecentPlayers";
import { getSelfUinFromCookie, hasLoginState } from "../utils/wegameLogin";
import { useSearchHistory } from "../composables/useSearchHistory";

const QUICK_AREAS: AreaOption[] = [
  { label: "艾欧尼亚", value: 1 },
  { label: "祖安", value: 3 },
  { label: "德玛西亚", value: 6 },
  { label: "黑色玫瑰", value: 14 },
  { label: "均衡教派", value: 19 },
  { label: "男爵领域", value: 30 }
];

const router = useRouter();
const selectedArea = ref(String(readStorage<string>("last-area", "") || readStorage<number>("area", 0) || ""));
const { favorites } = useFavorites();
const { recentPlayers } = useRecentPlayers();
const { historyNames: recentSearches } = useSearchHistory();

/** 最近搜索只展示没有收藏的同名项，避免两个区域重复。 */
const recentNames = computed(() => {
  const favoriteNames = new Set(favorites.value.map((entry) => entry.name));
  return recentSearches.value.filter((name) => !favoriteNames.has(name));
});

function hasLogin(): boolean {
  return Boolean(getSelfUinFromCookie()) && hasLoginState();
}

function chooseArea(area: string): void {
  const normalized = area.trim();
  if (!normalized) return;
  selectedArea.value = normalized;
  writeStorage("area", Number(normalized));
  writeStorage("last-area", normalized);
  window.dispatchEvent(new Event("lol-tft:preferred-area-change"));
}

function goSelf(): void {
  const area = selectedArea.value;
  if (!area) return;
  writeStorage("area", Number(area));
  writeStorage("last-area", area);
  const cookieUin = getSelfUinFromCookie();
  if (cookieUin) {
    void router.push({ name: "summary", params: { area, accountType: "1", id: cookieUin } });
    return;
  }
  void router.push({ name: "area", params: { area } });
}

function openFavorite(f: FavoriteEntry): void {
  void router.push({ name: "summary", params: { area: String(f.area), accountType: f.accountType || "2", id: f.id } });
}

function openRecentPlayer(player: RecentPlayer): void {
  void router.push({ name: "summary", params: { area: String(player.area), accountType: player.accountType || "2", id: player.id } });
}

function searchName(name: string): void {
  void router.push({ name: "search", params: { nickname: name } });
}
</script>
