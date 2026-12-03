<template>
  <section class="panel">
    <header class="panel-title">
      <component :is="headingTag" class="panel-title-text">{{ title }}</component>
      <span class="panel-spacer"></span>
      <slot name="title-expand"></slot>
    </header>
    <div class="panel-content">
      <slot></slot>
    </div>
  </section>
</template>

<script setup lang="ts">
withDefaults(defineProps<{ title: string; headingTag?: "h2" | "h3" }>(), { headingTag: "h2" });
</script>
