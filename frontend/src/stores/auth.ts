import { defineStore } from 'pinia';
import { ref } from 'vue';
import { apiRequest, getAuthToken, setAuthToken } from '../api/client';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'user';
  avatarUrl: string | null;
}

export const useAuthStore = defineStore('auth', () => {
  const user = ref<UserProfile | null>(null);
  const githubEnabled = ref(false);
  const loading = ref(false);

  async function init() {
    // Handle GitHub OAuth callback token from query params
    const params = new URLSearchParams(window.location.search);
    const oauthToken = params.get('oauth_token');
    if (oauthToken) {
      setAuthToken(oauthToken);
      params.delete('oauth_token');
      const cleanUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
      window.history.replaceState({}, '', cleanUrl);
    }

    await fetchProviders();
    if (getAuthToken()) {
      await fetchMe();
    }
  }

  async function fetchProviders() {
    try {
      const res = await apiRequest<{ github: { enabled: boolean } }>('/api/auth/providers');
      githubEnabled.value = res.github.enabled;
    } catch {
      githubEnabled.value = false;
    }
  }

  async function fetchMe() {
    try {
      const res = await apiRequest<{ user: UserProfile }>('/api/auth/me');
      user.value = res.user;
    } catch {
      setAuthToken(null);
      user.value = null;
    }
  }

  async function login(email: string, password: string) {
    loading.value = true;
    try {
      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setAuthToken(res.token);
      user.value = res.user;
    } finally {
      loading.value = false;
    }
  }

  async function register(name: string, email: string, password: string) {
    loading.value = true;
    try {
      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ name, email, password }),
      });
      setAuthToken(res.token);
      user.value = res.user;
    } finally {
      loading.value = false;
    }
  }

  function logout() {
    setAuthToken(null);
    user.value = null;
  }

  return {
    user,
    githubEnabled,
    loading,
    init,
    fetchProviders,
    fetchMe,
    login,
    register,
    logout,
  };
});
