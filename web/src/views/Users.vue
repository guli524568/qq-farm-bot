<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseInput from '@/components/ui/BaseInput.vue'
import { useToastStore } from '@/stores/toast'
import { useUserStore } from '@/stores/user'

interface AdminUser {
  id: string
  username: string
  role: 'admin' | 'user'
  status: 'active' | 'disabled'
  accountQuota: number
  createdAt: number
  updatedAt: number
  lastLoginAt?: number
  mustChangePassword?: boolean
  accountCount: number
  accounts: Array<{ id: string, name: string, platform: string }>
}

interface CardKey {
  id: string
  code: string
  quota: number
  note?: string
  expiresAt: number | null
  createdAt: number
  usedBy?: string
  usedByUsername?: string
  usedAt?: number
  status: 'unused' | 'used' | 'expired'
}

const toast = useToastStore()
const userStore = useUserStore()
const loading = ref(false)
const users = ref<AdminUser[]>([])
const allowRegistration = ref(true)
const savingRegistration = ref(false)

const createForm = ref({ username: '', password: '' })
const creating = ref(false)

const cardKeys = ref<CardKey[]>([])
const cardKeysLoading = ref(false)
const creatingCard = ref(false)
const cardForm = ref({ quota: 1, expiresAt: '', note: '' })

const resetTarget = ref('')
const resetPassword = ref('')
const resetting = ref(false)

const activeUsers = computed(() => users.value.filter(user => user.status === 'active').length)
const availableCardCount = computed(() => cardKeys.value.filter(card => card.status === 'unused').length)
const totalAccounts = computed(() => users.value.reduce((sum, user) => sum + (user.accountCount || 0), 0))

function formatTime(value?: number) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

async function loadUsers(silent = false) {
  if (!userStore.isAdmin) return
  if (!silent) loading.value = true
  try {
    const res = await api.get('/api/admin/users')
    if (res.data.ok) {
      users.value = res.data.data.users || []
      allowRegistration.value = res.data.data.settings?.allowRegistration !== false
    }
    else {
      toast.error(res.data.error || '加载用户列表失败')
    }
  }
  catch (e: any) {
    toast.error(getApiErrorMessage(e, '加载用户列表失败'))
  }
  finally {
    loading.value = false
  }
}

async function loadCardKeys(silent = false) {
  if (!userStore.isAdmin) return
  if (!silent) cardKeysLoading.value = true
  try {
    const res = await api.get('/api/admin/card-keys')
    if (res.data.ok) {
      cardKeys.value = res.data.data.cards || []
    }
    else {
      toast.error(res.data.error || '加载卡密列表失败')
    }
  }
  catch (e: any) {
    toast.error(getApiErrorMessage(e, '加载卡密列表失败'))
  }
  finally {
    cardKeysLoading.value = false
  }
}

async function createCardKey() {
  if (creatingCard.value) return
  const quota = Number(cardForm.value.quota)
  if (!Number.isInteger(quota) || quota < 1 || quota > 999) {
    toast.warning('配额需为 1-999 的整数')
    return
  }
  let expiresAt: number | undefined
  if (cardForm.value.expiresAt) {
    const ts = new Date(cardForm.value.expiresAt).getTime()
    if (!Number.isFinite(ts)) {
      toast.warning('有效期时间无效')
      return
    }
    if (ts <= Date.now()) {
      toast.warning('有效期必须晚于当前时间')
      return
    }
    expiresAt = ts
  }
  creatingCard.value = true
  try {
    const res = await api.post('/api/admin/card-keys', {
      quota,
      expiresAt,
      note: cardForm.value.note.trim() || undefined,
    })
    if (res.data.ok) {
      toast.success(`卡密已生成：${res.data.data?.code || ''}`)
      cardForm.value = { quota: 1, expiresAt: '', note: '' }
      await loadCardKeys(true)
    }
    else {
      toast.error(res.data.error || '生成卡密失败')
    }
  }
  catch (e: any) {
    toast.error(getApiErrorMessage(e, '生成卡密失败'))
  }
  finally {
    creatingCard.value = false
  }
}

async function deleteCardKey(card: CardKey) {
  if (!window.confirm(`确定删除卡密「${card.code}」吗？${card.status === 'unused' ? '删除后将无法用于注册。' : '该卡密已使用，删除记录不影响已注册用户。'}`)) return
  try {
    const res = await api.delete(`/api/admin/card-keys/${encodeURIComponent(card.id)}`)
    if (res.data.ok) {
      toast.success('卡密已删除')
      await loadCardKeys(true)
    }
    else {
      toast.error(res.data.error || '删除卡密失败')
    }
  }
  catch (e: any) {
    toast.error(getApiErrorMessage(e, '删除卡密失败'))
  }
}

async function copyCardCode(code: string) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(code)
      toast.success('卡密已复制')
      return
    }
  }
  catch {
    // 非 HTTPS 局域网页面可能禁用 Clipboard API，回退到 execCommand。
  }
  const textarea = document.createElement('textarea')
  textarea.value = code
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  textarea.select()
  const copied = document.execCommand('copy')
  document.body.removeChild(textarea)
  if (copied) toast.success('卡密已复制')
  else toast.error('复制失败，请手动复制卡密')
}

function cardStatusLabel(card: CardKey) {
  if (card.status === 'used') return '已使用'
  if (card.status === 'expired') return '已过期'
  return '未使用'
}

async function toggleRegistration(event: Event) {
  const checked = (event.target as HTMLInputElement).checked
  savingRegistration.value = true
  try {
    const res = await api.post('/api/admin/registration-settings', { allowRegistration: checked })
    if (res.data.ok) {
      allowRegistration.value = res.data.data.allowRegistration !== false
      toast.success(allowRegistration.value ? '已开启新用户注册' : '已关闭新用户注册')
    }
  }
  catch (e: any) {
    allowRegistration.value = !checked
    toast.error(getApiErrorMessage(e, '保存注册开关失败'))
  }
  finally {
    savingRegistration.value = false
  }
}

async function createUser() {
  if (creating.value) return
  const username = createForm.value.username.trim()
  if (!username || !createForm.value.password) {
    toast.warning('请输入用户名和密码')
    return
  }
  creating.value = true
  try {
    const res = await api.post('/api/admin/users', {
      username,
      password: createForm.value.password,
    })
    if (res.data.ok) {
      toast.success(`已创建普通用户 ${username}，默认配额 1 个账号`)
      createForm.value = { username: '', password: '' }
      await loadUsers(true)
    }
    else {
      toast.error(res.data.error || '创建失败')
    }
  }
  catch (e: any) {
    toast.error(getApiErrorMessage(e, '创建失败'))
  }
  finally {
    creating.value = false
  }
}

async function updateUser(user: AdminUser, patch: { status?: 'active' | 'disabled' }) {
  try {
    const res = await api.patch(`/api/admin/users/${encodeURIComponent(user.id)}`, patch)
    if (res.data.ok) {
      toast.success('用户信息已更新')
      await loadUsers(true)
    }
    else {
      toast.error(res.data.error || '更新失败')
    }
  }
  catch (e: any) {
    toast.error(getApiErrorMessage(e, '更新失败'))
  }
}

function startReset(user: AdminUser) {
  resetTarget.value = user.id
  resetPassword.value = ''
}

async function submitReset() {
  if (!resetTarget.value || resetting.value) return
  if (!resetPassword.value) {
    toast.warning('请输入新密码')
    return
  }
  resetting.value = true
  try {
    const res = await api.post(`/api/admin/users/${encodeURIComponent(resetTarget.value)}/reset-password`, { newPassword: resetPassword.value })
    if (res.data.ok) {
      toast.success('密码已重置，该用户需要重新登录')
      resetTarget.value = ''
      resetPassword.value = ''
      await loadUsers(true)
    }
    else {
      toast.error(res.data.error || '重置密码失败')
    }
  }
  catch (e: any) {
    toast.error(getApiErrorMessage(e, '重置密码失败'))
  }
  finally {
    resetting.value = false
  }
}

async function deleteUser(user: AdminUser) {
  if (!window.confirm(`确定删除用户「${user.username}」吗？\n\n该用户名下的 ${user.accountCount} 个农场账号会转交给当前管理员，不会删除。`)) return
  try {
    const res = await api.delete(`/api/admin/users/${encodeURIComponent(user.id)}`)
    if (res.data.ok) {
      toast.success('用户已删除，名下账号已转交管理员')
      await loadUsers(true)
    }
    else {
      toast.error(res.data.error || '删除失败')
    }
  }
  catch (e: any) {
    toast.error(getApiErrorMessage(e, '删除失败'))
  }
}

onMounted(() => {
  loadUsers()
  loadCardKeys()
})
</script>

<template>
  <div class="users-page">
    <header class="page-head">
      <div class="page-head-main">
        <div class="page-head-art" aria-hidden="true">
          <svg viewBox="0 0 96 96" fill="none" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <linearGradient id="users-hero-gradient" x1="14" y1="8" x2="82" y2="88" gradientUnits="userSpaceOnUse">
                <stop stop-color="#60A5FA" />
                <stop offset="1" stop-color="#8B5CF6" />
              </linearGradient>
            </defs>
            <rect x="4" y="4" width="88" height="88" rx="24" fill="url(#users-hero-gradient)" fill-opacity="0.12" />
            <circle cx="36" cy="35" r="11" fill="url(#users-hero-gradient)" />
            <path d="M17 70c0-10.5 8.5-19 19-19s19 8.5 19 19" fill="url(#users-hero-gradient)" fill-opacity="0.86" />
            <circle cx="64" cy="39" r="8.5" fill="#60A5FA" fill-opacity="0.7" />
            <path d="M48 70c0-8.8 6.3-16 14.5-16S77 61.2 77 70" fill="#8B5CF6" fill-opacity="0.62" />
            <circle cx="76" cy="24" r="3" fill="#8B5CF6" fill-opacity="0.55" />
            <path d="M14 24h7M17.5 20.5v7" stroke="#60A5FA" stroke-width="2.2" stroke-linecap="round" />
          </svg>
        </div>
        <div>
          <h1>用户管理</h1>
          <p>创建和管理面板用户及注册卡密；普通用户只能看到并管理自己名下的农场账号。</p>
        </div>
      </div>
      <button class="btn btn-ghost" type="button" :disabled="loading" @click="loadUsers(); loadCardKeys()">
        <span class="i-carbon-renew" /> 刷新
      </button>
    </header>

    <div v-if="!userStore.isAdmin" class="no-permission">
      <span class="i-carbon-locked" />
      <h2>需要管理员权限</h2>
      <p>当前账号不是管理员，无法访问用户管理。</p>
    </div>

    <template v-else>
      <section class="stats-row">
        <div class="stat-card">
          <span class="stat-label">用户总数</span>
          <strong>{{ users.length }}</strong>
        </div>
        <div class="stat-card">
          <span class="stat-label">正常用户</span>
          <strong>{{ activeUsers }}</strong>
        </div>
        <div class="stat-card">
          <span class="stat-label">可用卡密</span>
          <strong>{{ availableCardCount }}</strong>
        </div>
        <div class="stat-card">
          <span class="stat-label">托管账号</span>
          <strong>{{ totalAccounts }}</strong>
        </div>
      </section>

      <section class="panel-card settings-card">
        <div>
          <h2>开放注册</h2>
          <p>关闭后，登录页的注册入口仍会显示，但新用户无法提交注册。新用户注册必须填写下方生成的卡密。</p>
        </div>
        <label class="switch-wrap">
          <input type="checkbox" :checked="allowRegistration" :disabled="savingRegistration" @change="toggleRegistration">
          <span>{{ allowRegistration ? '已开启' : '已关闭' }}</span>
        </label>
      </section>

      <section class="panel-card">
        <h2>新建用户</h2>
        <p>管理端直接创建的用户固定为普通用户，默认配额 1 个农场账号。</p>
        <form class="create-form" @submit.prevent="createUser">
          <div class="create-field">
            <span>用户名</span>
            <BaseInput v-model="createForm.username" placeholder="3-32 位字母、数字或下划线" autocomplete="off" />
          </div>
          <div class="create-field">
            <span>初始密码</span>
            <BaseInput v-model="createForm.password" type="password" placeholder="字母+数字，至少 6 位" autocomplete="new-password" />
          </div>
          <button class="btn btn-primary" type="submit" :disabled="creating">
            <span class="i-carbon-add" /> {{ creating ? '创建中…' : '创建用户' }}
          </button>
        </form>
      </section>

      <section class="panel-card">
        <div class="section-head">
          <div>
            <h2>卡密管理</h2>
            <p>用户注册时必须填写卡密，每张卡密仅可使用一次；注册成功后自动获得卡密对应的账号配额。</p>
          </div>
          <span class="muted">可用 {{ availableCardCount }} 张</span>
        </div>
        <form class="card-form" @submit.prevent="createCardKey">
          <div class="create-field">
            <span>配额（可添加账号数）</span>
            <input v-model.number="cardForm.quota" type="number" min="1" max="999" class="select-input" required>
          </div>
          <div class="create-field">
            <span>有效期至（留空永久有效）</span>
            <input v-model="cardForm.expiresAt" type="datetime-local" class="select-input">
          </div>
          <div class="create-field">
            <span>备注（可选）</span>
            <BaseInput v-model="cardForm.note" placeholder="例如：月卡 / 朋友账号" autocomplete="off" />
          </div>
          <button class="btn btn-primary" type="submit" :disabled="creatingCard">
            <span class="i-carbon-add" /> {{ creatingCard ? '生成中…' : '生成卡密' }}
          </button>
        </form>

        <div v-if="cardKeysLoading" class="empty">加载中…</div>
        <div v-else-if="cardKeys.length === 0" class="empty">暂无卡密，点击上方生成一张</div>
        <div v-else class="card-list">
          <article v-for="card in cardKeys" :key="card.id" class="card-row">
            <div class="card-main">
              <div class="card-code-line">
                <code class="card-code">{{ card.code }}</code>
                <span class="badge" :class="card.status === 'unused' ? 'badge-active' : card.status === 'expired' ? 'badge-warn' : 'badge-self'">
                  {{ cardStatusLabel(card) }}
                </span>
                <span class="badge badge-quota">配额 {{ card.quota }}</span>
              </div>
              <div class="user-meta">
                <span>生成：{{ formatTime(card.createdAt) }}</span>
                <span>有效期：{{ card.expiresAt ? formatTime(card.expiresAt) : '永久有效' }}</span>
                <span v-if="card.note">备注：{{ card.note }}</span>
                <span v-if="card.usedByUsername">使用者：{{ card.usedByUsername }} · {{ formatTime(card.usedAt) }}</span>
              </div>
            </div>
            <div class="user-actions">
              <button class="btn btn-ghost btn-sm" type="button" @click="copyCardCode(card.code)">
                复制
              </button>
              <button class="btn btn-danger btn-sm" type="button" @click="deleteCardKey(card)">
                删除
              </button>
            </div>
          </article>
        </div>
      </section>

      <section class="panel-card">
        <div class="section-head">
          <h2>用户列表</h2>
          <span v-if="loading" class="muted">加载中…</span>
        </div>

        <div v-if="!loading && users.length === 0" class="empty">
          暂无用户
        </div>

        <div class="user-list">
          <article v-for="user in users" :key="user.id" class="user-row">
            <div class="user-main">
              <div class="user-title">
                <strong>{{ user.username }}</strong>
                <span class="badge" :class="user.role === 'admin' ? 'badge-admin' : 'badge-user'">
                  {{ user.role === 'admin' ? '管理员' : '普通用户' }}
                </span>
                <span class="badge" :class="user.status === 'active' ? 'badge-active' : 'badge-disabled'">
                  {{ user.status === 'active' ? '正常' : '已禁用' }}
                </span>
                <span v-if="user.mustChangePassword" class="badge badge-warn">需修改密码</span>
                <span v-if="user.id === userStore.userInfo?.id" class="badge badge-self">当前账号</span>
              </div>
              <div class="user-meta">
                <span>注册：{{ formatTime(user.createdAt) }}</span>
                <span>最近登录：{{ formatTime(user.lastLoginAt) }}</span>
                <span>名下账号：{{ user.accountCount }} / {{ user.role === 'admin' ? '不限' : (user.accountQuota || 1) }}</span>
              </div>
              <div v-if="user.accountCount > 0" class="account-chips">
                <span v-for="account in user.accounts" :key="account.id" class="account-chip">
                  #{{ account.id }} {{ account.name || '未备注' }} · {{ account.platform === 'wx' ? '微信' : 'QQ' }}
                </span>
              </div>
              <div v-if="resetTarget === user.id" class="reset-row">
                <BaseInput v-model="resetPassword" type="password" placeholder="输入新密码（字母+数字，至少 6 位）" autocomplete="new-password" />
                <button class="btn btn-primary btn-sm" type="button" :disabled="resetting" @click="submitReset">
                  {{ resetting ? '保存中…' : '确认重置' }}
                </button>
                <button class="btn btn-ghost btn-sm" type="button" @click="resetTarget = ''">
                  取消
                </button>
              </div>
            </div>

            <div class="user-actions">
              <button
                v-if="user.role !== 'admin'"
                class="btn btn-ghost btn-sm"
                type="button"
                @click="updateUser(user, { status: user.status === 'active' ? 'disabled' : 'active' })"
              >
                {{ user.status === 'active' ? '禁用' : '启用' }}
              </button>
              <button class="btn btn-ghost btn-sm" type="button" @click="startReset(user)">
                重置密码
              </button>
              <button
                v-if="user.role !== 'admin'"
                class="btn btn-danger btn-sm"
                type="button"
                @click="deleteUser(user)"
              >
                删除
              </button>
            </div>
          </article>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.users-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 20px;
  color: var(--theme-text);
}

.page-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.page-head-main {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}

.page-head-art {
  width: 64px;
  height: 64px;
  flex: none;
  overflow: hidden;
  border: 1px solid var(--surface-border);
  border-radius: 18px;
  background: var(--surface-1);
  box-shadow: var(--glass-edge);
}

.page-head-art svg {
  display: block;
  width: 100%;
  height: 100%;
}

.page-head h1 {
  margin: 0 0 6px;
  font-size: 22px;
}

.page-head p {
  margin: 0;
  color: var(--muted-text);
  font-size: 13px;
  line-height: 1.6;
}

.stats-row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 12px;
}

.stat-card,
.panel-card,
.no-permission {
  border: 1px solid var(--surface-border);
  border-radius: var(--ui-radius-card, 14px);
  background: var(--surface-1);
  box-shadow: var(--glass-edge);
}

.stat-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 16px;
}

.stat-label {
  color: var(--muted-text);
  font-size: 12px;
}

.stat-card strong {
  font-size: 24px;
  line-height: 1;
}

.panel-card {
  padding: 18px;
}

.panel-card h2 {
  margin: 0 0 4px;
  font-size: 16px;
}

.panel-card p {
  margin: 0;
  color: var(--muted-text);
  font-size: 13px;
  line-height: 1.6;
}

.settings-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
}

.switch-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.switch-wrap input {
  width: 18px;
  height: 18px;
  cursor: pointer;
}

.create-form {
  display: grid;
  grid-template-columns: minmax(160px, 1.2fr) minmax(180px, 1.4fr) auto;
  gap: 12px;
  align-items: end;
  margin-top: 14px;
}

.card-form {
  display: grid;
  grid-template-columns: 150px 210px minmax(160px, 1fr) auto;
  gap: 12px;
  align-items: end;
  margin-top: 14px;
}

.create-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
  color: var(--muted-text);
}

.select-input {
  height: 36px;
  padding: 0 10px;
  border: 1px solid var(--surface-border);
  border-radius: 10px;
  background: var(--surface-2);
  color: var(--theme-text);
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.muted {
  color: var(--muted-text);
  font-size: 12px;
}

.user-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.user-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 14px;
  border: 1px solid var(--surface-border);
  border-radius: 12px;
  background: var(--surface-2);
}

.user-main {
  min-width: 0;
  flex: 1;
}

.user-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.user-title strong {
  font-size: 15px;
}

.badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  line-height: 1.6;
  background: var(--surface-3);
  color: var(--muted-text);
}

.badge-admin {
  background: rgba(59, 130, 246, 0.14);
  color: #2563eb;
}

.badge-active {
  background: rgba(22, 163, 74, 0.14);
  color: #15803d;
}

.badge-disabled {
  background: rgba(220, 38, 38, 0.12);
  color: #b91c1c;
}

.badge-warn {
  background: rgba(245, 158, 11, 0.16);
  color: #b45309;
}

.badge-self {
  background: rgba(139, 92, 246, 0.14);
  color: #6d28d9;
}

.badge-quota {
  background: rgba(59, 130, 246, 0.10);
  color: #2563eb;
}

.card-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 14px;
}

.card-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 13px 14px;
  border: 1px solid var(--surface-border);
  border-radius: 12px;
  background: var(--surface-2);
}

.card-main {
  min-width: 0;
  flex: 1;
}

.card-code-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.card-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 14px;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: var(--theme-text);
  word-break: break-all;
}

.user-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  color: var(--muted-text);
  font-size: 12px;
}

.account-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 9px;
}

.account-chip {
  padding: 3px 8px;
  border-radius: 8px;
  background: var(--surface-1);
  border: 1px solid var(--surface-border);
  font-size: 12px;
  color: var(--muted-text);
}

.user-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
  flex-shrink: 0;
}

.reset-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 36px;
  padding: 0 14px;
  border: 1px solid var(--surface-border);
  border-radius: 10px;
  background: var(--surface-1);
  color: var(--theme-text);
  font-size: 13px;
  cursor: pointer;
}

.btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.btn-sm {
  height: 30px;
  padding: 0 10px;
  font-size: 12px;
}

.btn-primary {
  border-color: transparent;
  background: var(--ui-primary, #3b82f6);
  color: #fff;
  font-weight: 600;
}

.btn-danger {
  border-color: rgba(220, 38, 38, 0.35);
  color: #b91c1c;
}

.btn-ghost {
  background: var(--surface-1);
}

.empty,
.no-permission {
  padding: 28px;
  text-align: center;
  color: var(--muted-text);
  font-size: 13px;
}

.no-permission {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.no-permission h2 {
  margin: 0;
  font-size: 17px;
  color: var(--theme-text);
}

.no-permission p {
  margin: 0;
}

@media (max-width: 820px) {
  .create-form,
  .card-form {
    grid-template-columns: 1fr;
  }

  .settings-card,
  .user-row,
  .card-row {
    flex-direction: column;
  }

  .user-actions {
    justify-content: flex-start;
  }
}
</style>
