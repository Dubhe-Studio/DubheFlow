<script setup lang="ts">
import { ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useMessage } from 'naive-ui';
import { apiRequest } from '../api/client';
import { useAuthStore } from '../stores/auth';

const show = defineModel<boolean>('show', { required: true });

const { t } = useI18n();
const message = useMessage();
const authStore = useAuthStore();

const enabled = ref(false);
const clientId = ref('');
const clientSecret = ref('');
const callbackUrl = ref('');
const saving = ref(false);

watch(show, async (val) => {
  if (!val) return;
  try {
    const res = await apiRequest<{
      enabled: boolean;
      clientId: string;
      clientSecretConfigured: boolean;
      callbackUrl: string;
    }>('/api/admin/settings/github-oauth');
    enabled.value = res.enabled;
    clientId.value = res.clientId;
    clientSecret.value = '';
    callbackUrl.value = res.callbackUrl;
  } catch (err) {
    message.error((err as Error).message);
  }
});

async function handleSave() {
  saving.value = true;
  try {
    await apiRequest('/api/admin/settings/github-oauth', {
      method: 'PUT',
      body: JSON.stringify({
        enabled: enabled.value,
        clientId: clientId.value,
        clientSecret: clientSecret.value || undefined,
        callbackUrl: callbackUrl.value,
      }),
    });
    await authStore.fetchProviders();
    message.success(t('admin.saved'));
    show.value = false;
  } catch (err) {
    message.error((err as Error).message);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <n-modal v-model:show="show" preset="card" :title="t('admin.title')" class="max-w-md">
    <div class="space-y-4">
      <div class="flex items-center justify-between">
        <span class="text-sm font-medium">{{ t('admin.enableGithub') }}</span>
        <n-switch v-model:value="enabled" />
      </div>

      <div class="space-y-1">
        <div class="text-xs text-slate-500">{{ t('admin.clientId') }}</div>
        <n-input v-model:value="clientId" placeholder="Ov23li..." />
      </div>

      <div class="space-y-1">
        <div class="text-xs text-slate-500">{{ t('admin.clientSecret') }}</div>
        <n-input
          v-model:value="clientSecret"
          type="password"
          show-password-on="click"
          :placeholder="t('admin.clientSecretHint')"
        />
      </div>

      <div class="space-y-1">
        <div class="text-xs text-slate-500">{{ t('admin.callbackUrl') }}</div>
        <n-input v-model:value="callbackUrl" placeholder="https://your-domain/api/auth/github/callback" />
      </div>

      <n-button type="primary" block :loading="saving" @click="handleSave">
        {{ t('admin.save') }}
      </n-button>
    </div>
  </n-modal>
</template>
