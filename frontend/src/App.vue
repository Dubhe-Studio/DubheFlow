<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { darkTheme, enUS, zhCN, dateEnUS, dateZhCN } from 'naive-ui';
import { useAppStore } from './stores/app';
import { useAuthStore } from './stores/auth';
import WhiteboardView from './views/WhiteboardView.vue';

const appStore = useAppStore();
const authStore = useAuthStore();

const naiveTheme = computed(() => (appStore.isDark ? darkTheme : null));
const naiveLocale = computed(() => (appStore.locale === 'zh-CN' ? zhCN : enUS));
const naiveDateLocale = computed(() => (appStore.locale === 'zh-CN' ? dateZhCN : dateEnUS));

onMounted(async () => {
  await authStore.init();
});
</script>

<template>
  <n-config-provider
    :theme="naiveTheme"
    :locale="naiveLocale"
    :date-locale="naiveDateLocale"
    class="w-full h-full"
  >
    <n-message-provider>
      <WhiteboardView />
    </n-message-provider>
  </n-config-provider>
</template>
