import { useStorage } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed } from 'vue'
import api, { getApiErrorMessage } from '@/api'

export type UserRole = 'admin' | 'user'

export interface AdminInfo {
  id?: string
  username: string
  role: UserRole
  avatar?: string
  mustChangePassword?: boolean
}

export interface LoginResult {
  ok: boolean
  error?: string
  errorType?: 'rate_limit' | 'locked' | 'invalid_credentials' | 'disabled' | 'expired'
  remainingMs?: number
  /** 密码错误后还剩几次尝试；锁定 / 限流时没有这个字段。 */
  remainingAttempts?: number
  data?: {
    token: string
    role: UserRole
    user: { id?: string, username: string, role?: UserRole }
    mustChangePassword?: boolean
  }
}

export const useUserStore = defineStore('user', () => {
  const token = useStorage('admin_token', '')
  const userInfo = useStorage<AdminInfo | null>('user_info', null)
  const isLoggedIn = computed(() => !!token.value)
  const username = computed(() => userInfo.value?.username || '')
  const avatar = computed(() => userInfo.value?.avatar || '')
  // 兼容旧版本 localStorage：历史管理员记录没有 role 字段，按管理员处理；后端仍会校验权限。
  const isAdmin = computed(() => (userInfo.value?.role || 'admin') === 'admin')

  async function login(username: string, password: string): Promise<LoginResult> {
    try {
      const res = await api.post('/api/login', { username, password })
      if (res.data.ok) {
        token.value = res.data.data.token
        userInfo.value = {
          id: res.data.data.user?.id || '',
          username: res.data.data.user.username,
          role: res.data.data.role || res.data.data.user?.role || 'user',
          mustChangePassword: res.data.data.mustChangePassword,
        }
      }
      return res.data
    }
    catch (error: any) {
      const data = error.response?.data
      return data
        ? { ok: false, error: getApiErrorMessage(data, '网络错误'), errorType: data.errorType, remainingMs: data.remainingMs, remainingAttempts: data.remainingAttempts }
        : { ok: false, error: getApiErrorMessage(error, '网络错误') }
    }
  }

  async function logout() {
    try {
      await api.post('/api/logout')
    }
    finally {
      token.value = ''
      userInfo.value = null
    }
  }

  async function fetchUserInfo() {
    try {
      const res = await api.get('/api/user/me')
      if (res.data.ok)
        userInfo.value = res.data.data
      return res.data
    }
    catch {
      return { ok: false }
    }
  }

  async function changePassword(oldPassword: string, newPassword: string) {
    const res = await api.post('/api/user/change-password', { oldPassword, newPassword })
    return res.data
  }

  return {
    token,
    userInfo,
    isLoggedIn,
    isAdmin,
    username,
    avatar,
    login,
    logout,
    fetchUserInfo,
    changePassword,
  }
})
