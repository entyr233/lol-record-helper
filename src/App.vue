<template>
  <div class="lol-tft-app">
    <AppHeader />
    <section class="lol-tft-main" aria-label="战绩内容">
      <router-view v-slot="{ Component, route }">
        <component :is="Component" :key="route.fullPath" />
      </router-view>
    </section>
    <component :is="devOverlay" v-if="devOverlay" />
  </div>
</template>

<script setup lang="ts">
import type { Component as VueComponent } from "vue";
import AppHeader from "./components/AppHeader.vue";

defineProps<{
  devOverlay?: VueComponent;
}>();
</script>
