<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useMessage } from 'naive-ui';
import { Github } from 'lucide-vue-next';
import { useAuthStore } from '../stores/auth';
import { useBoardStore } from '../stores/board';

const show = defineModel<boolean>('show', { required: true });

const { t } = useI18n();
const message = useMessage();
const authStore = useAuthStore();
const boardStore = useBoardStore();

const tab = ref<'login' | 'register'>('login');
const email = ref('');
const password = ref('');
const name = ref('');

async function handleSubmit() {
  try {
    if (tab.value === 'login') {
      await authStore.login(email.value, password.value);
    } else {
      await authStore.register(name.value, email.value, password.value);
    }
    show.value = false;
    await boardStore.loadBoards();
    message.success('Signed in');
  } catch (err) {
    message.error((err as Error).message);
  }
}

function handleGithubLogin() {
  window.location.href = '/api/auth/github';
}
</script>

<template>
  <n-modal v-model:show="show" preset="card" title="DubheFlow Account" class="max-w-sm">
    <n-tabs v-model:value="tab" type="segment" animated>
      <n-tab-pane name="login" :tab="t('auth.login')">
        <div class="space-y-3 pt-2">
          <n-input v-model:value="email" :placeholder="t('auth.email')" />
          <n-input
            v-model:value="password"
            type="password"
            show-password-on="click"
            :placeholder="t('auth.password')"
            @keyup.enter="handleSubmit"
          />
          <n-button type="primary" block :loading="authStore.loading" @click="handleSubmit">
            {{ t('auth.submitLogin') }}
          </n-button>
        </div>
      </n-tab-pane>

      <n-tab-pane name="register" :tab="t('auth.register')">
        <div class="space-y-3 pt-2">
          <n-input v-model:value="name" :placeholder="t('auth.name')" />
          <n-input v-model:value="email" :placeholder="t('auth.email')" />
          <n-input
            v-model:value="password"
            type="password"
            show-password-on="click"
            :placeholder="t('auth.password')"
            @keyup.enter="handleSubmit"
          />
          <n-button type="primary" block :loading="authStore.loading" @click="handleSubmit">
            {{ t('auth.submitRegister') }}
          </n-button>
        </div>
      </n-tab-pane>
    </n-tabs>

    <template v-if="authStore.githubEnabled">
      <n-divider>{{ t('auth.or') }}</n-divider>
      <n-button block secondary @click="handleGithubLogin">
        <template #icon><Github class="w-4 h-4" /></template>
        {{ t('auth.githubLogin') }}
      </n-button>
    </template>
  </n-modal>
</template>
