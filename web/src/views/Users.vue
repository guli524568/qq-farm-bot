<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseInput from '@/components/ui/BaseInput.vue'
import { useToastStore } from '@/stores/toast'
import { useUserStore } from '@/stores/user'

interface OwnedAccount {
  id: string
  name: string
  platform: string
}

interface AdminUser {
  id: string
  username: string
  role: 'admin' | 'user'
  status: 'active' | 'disabled'
  accountQuota: number
  accountLimit?: number
  expiresAt: number | null
  isPermanent?: boolean
  cardCode?: string
  createdAt: number
  updatedAt: number
  lastLoginAt?: number
  mustChangePassword?: boolean
  accountCount: number
  accounts: OwnedAccount[]
}

interface CardKey {
  id: string
  code: string
  type: 'time' | 'quota'
  description?: string
  note?: string
  quota: number
  value?: number
  durationValue?: number
  durationUnit?: 'hour' | 'day'
  durationMs?: number | null
  days?: number
  isPermanent?: boolean
  enabled: boolean
  expiresAt: number | null
  createdAt: number
  createdBy?: string
  usedBy?: string
  usedByUsername?: string
  usedAt?: number
  status: 'unused' | 'used' | 'expired'
}

const toast = useToastStore()
const userStore = useUserStore()
const currentUserId = computed(() => String((userStore.userInfo as any)?.id || ''))

const activeTab = ref<'users' | 'cards'>('users')

// 用户管理
const users = ref<AdminUser[]>([])
const loadingUsers = ref(false)
const allowRegistration = ref(true)
const savingRegistration = ref(false)
const userSearch = ref('')
const createUserForm = reactive({ username: '', password: '' })
const creatingUser = ref(false)

const showEditModal = ref(false)
const editingUser = ref<AdminUser | null>(null)
const editSaving = ref(false)
const editForm = reactive({
  newUsername: '',
  password: '',
  accountQuota: 1,
  isPermanent: true,
  expiresAt: '',
})

const showRenewModal = ref(false)
const renewTarget = ref<AdminUser | null>(null)
const renewCode = ref('')
const renewing = ref(false)

// 卡密管理
const cardKeys = ref<CardKey[]>([])
const loadingCards = ref(false)
const cardSearch = ref('')
const cardTypeFilter = ref<'all' | 'time' | 'quota'>('all')
const cardStatusFilter = ref<'all' | 'unused' | 'used' | 'expired' | 'enabled' | 'disabled'>('all')
const selectedIds = ref<string[]>([])

const showCardModal = ref(false)
const creatingCard = ref(false)
const cardForm = reactive({
  type: 'time' as 'time' | 'quota',
  description: '',
  durationValue: 30,
  durationUnit: 'day' as 'hour' | 'day',
  isPermanent: false,
  quota: 1,
  value: 1,
  count: 1,
  expiresAt: '',
})

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function formatTime(value?: number | null): string {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return '—'
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

function toDateTimeLocal(value?: number | null): string {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

function formatNumber(value: any): string {
  const n = Number(value)
  if (!Number.isFinite(n)) return '—'
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)))
}

function isUserExpired(user: AdminUser): boolean {
  if (user.role === 'admin') return false
  return Boolean(user.expiresAt && user.expiresAt <= Date.now())
}

function formatUserExpiry(user: AdminUser): string {
  if (user.role === 'admin') return '不限'
  if (user.expiresAt === null || user.expiresAt === undefined) return '永久有效'
  return formatTime(user.expiresAt)
}

function userStatusInfo(user: AdminUser): { text: string; cls: string } {
  if (user.status === 'disabled') return { text: '已禁用', cls: 'badge-disabled' }
  if (isUserExpired(user)) return { text: '已过期', cls: 'badge-warn' }
  return { text: '正常', cls: 'badge-active' }
}

function cardTypeLabel(type: string): string {
  return type === 'quota' ? '额度卡' : '时间卡'
}

function formatCardDuration(card: CardKey): string {
  if (card.type === 'quota') return `+${formatNumber(card.value ?? card.quota)} 账号配额`
  if (card.isPermanent) return '永久有效'
  const unit = card.durationUnit === 'hour' ? '小时' : '天'
  return `${formatNumber(card.durationValue ?? card.days)} ${unit}`
}

function cardStatusBadge(card: CardKey): { text: string; cls: string } {
  if (!card.enabled) return { text: '已禁用', cls: 'badge-disabled' }
  if (card.status === 'used') return { text: '已使用', cls: 'badge-used' }
  if (card.status === 'expired') return { text: '已过期', cls: 'badge-warn' }
  return { text: '未使用', cls: 'badge-active' }
}

const adminUsers = computed(() => users.value.filter(u => u.role === 'admin').length)
const normalUsers = computed(() => users.value.filter(u => u.role !== 'admin').length)
const activeUsers = computed(() => users.value.filter(u => u.status === 'active' && !isUserExpired(u)).length)
const expiredUsers = computed(() => users.value.filter(u => isUserExpired(u)).length)
const totalAccounts = computed(() => users.value.reduce((sum, u) => sum + (u.accountCount || 0), 0))

const filteredUsers = computed(() => {
  const q = userSearch.value.trim().toLowerCase()
  if (!q) return users.value
  return users.value.filter(u =>
    u.username.toLowerCase().includes(q)
    || (u.accounts || []).some(a => a.name.toLowerCase().includes(q)),
  )
})

const unusedCardCount = computed(() => cardKeys.value.filter(c => c.enabled && c.status === 'unused').length)
const usedCardCount = computed(() => cardKeys.value.filter(c => c.status === 'used').length)
const enabledCardCount = computed(() => cardKeys.value.filter(c => c.enabled).length)

const filteredCards = computed(() => {
  let list = cardKeys.value
  if (cardTypeFilter.value !== 'all') list = list.filter(c => c.type === cardTypeFilter.value)
  if (cardStatusFilter.value === 'unused') list = list.filter(c => c.enabled && c.status === 'unused')
  else if (cardStatusFilter.value === 'used') list = list.filter(c => c.status === 'used')
  else if (cardStatusFilter.value === 'expired') list = list.filter(c => c.status === 'expired')
  else if (cardStatusFilter.value === 'enabled') list = list.filter(c => c.enabled)
  else if (cardStatusFilter.value === 'disabled') list = list.filter(c => !c.enabled)
  const q = cardSearch.value.trim().toLowerCase()
  if (q) {
    list = list.filter(c =>
      c.code.toLowerCase().includes(q)
      || (c.description || c.note || '').toLowerCase().includes(q)
      || (c.usedByUsername || '').toLowerCase().includes(q),
    )
  }
  return list
})

const allFilteredSelected = computed(() => {
  if (filteredCards.value.length === 0) return false
  const selected = new Set(selectedIds.value)
  return filteredCards.value.every(c => selected.has(c.id))
})

async function loadUsers(silent = false) {
  if (!silent) loadingUsers.value = true
  try {
    const res: any = await api.get('/api/admin/users')
    users.value = res.data?.data?.users || []
    allowRegistration.value = res.data?.data?.settings?.allowRegistration !== false
  } catch (e: any) {
    toast.error(getApiErrorMessage(e, '加载用户列表失败'))
  } finally {
    loadingUsers.value = false
  }
}

async function loadCardKeys(silent = false) {
  if (!silent) loadingCards.value = true
  try {
    const res: any = await api.get('/api/admin/card-keys')
    cardKeys.value = res.data?.data?.cards || []
    const valid = new Set(cardKeys.value.map(c => c.id))
    selectedIds.value = selectedIds.value.filter(id => valid.has(id))
  } catch (e: any) {
    toast.error(getApiErrorMessage(e, '加载卡密列表失败'))
  } finally {
    loadingCards.value = false
  }
}

async function refreshAll(showToast = true) {
  await Promise.all([loadUsers(), loadCardKeys()])
  if (showToast) toast.info('已刷新')
}

async function toggleRegistration() {
  savingRegistration.value = true
  try {
    const res: any = await api.post('/api/admin/registration-settings', {
      allowRegistration: allowRegistration.value,
    })
    allowRegistration.value = res.data?.data?.allowRegistration !== false
    toast.success(allowRegistration.value ? '已开放注册' : '已关闭注册')
  } catch (e: any) {
    allowRegistration.value = !allowRegistration.value
    toast.error(getApiErrorMessage(e, '更新注册设置失败'))
  } finally {
    savingRegistration.value = false
  }
}

async function createUser() {
  const username = createUserForm.username.trim()
  const password = createUserForm.password
  if (!username) return toast.warning('请输入用户名')
  if (!password) return toast.warning('请输入初始密码')
  creatingUser.value = true
  try {
    await api.post('/api/admin/users', { username, password })
    toast.success(`已创建用户「${username}」（默认配额 1）`)
    createUserForm.username = ''
    createUserForm.password = ''
    await loadUsers(true)
  } catch (e: any) {
    toast.error(getApiErrorMessage(e, '创建用户失败'))
  } finally {
    creatingUser.value = false
  }
}

function openEditUser(user: AdminUser) {
  editingUser.value = user
  editForm.newUsername = user.username
  editForm.password = ''
  editForm.accountQuota = user.accountQuota || 1
  editForm.isPermanent = user.role === 'admin' || user.expiresAt === null || user.expiresAt === undefined
  editForm.expiresAt = user.expiresAt ? toDateTimeLocal(user.expiresAt) : ''
  showEditModal.value = true
}

function closeEditModal() {
  if (editSaving.value) return
  showEditModal.value = false
  editingUser.value = null
}

async function submitEditUser() {
  const target = editingUser.value
  if (!target) return
  const nextName = editForm.newUsername.trim()
  if (!nextName) return toast.warning('用户名不能为空')
  if (target.role !== 'admin' && nextName !== target.username && !/^[A-Za-z0-9_]{3,32}$/.test(nextName)) {
    return toast.warning('用户名需为 3-32 位字母、数字或下划线')
  }
  if (editForm.password && editForm.password.length < 6) {
    return toast.warning('新密码至少 6 位')
  }
  const payload: any = {}
  if (nextName !== target.username) payload.newUsername = nextName
  if (editForm.password) payload.password = editForm.password
  if (target.role !== 'admin') {
    const quota = Number(editForm.accountQuota)
    if (!Number.isInteger(quota) || quota < 1 || quota > 999) {
      return toast.warning('账号配额需为 1-999 的整数')
    }
    payload.accountQuota = quota
    if (editForm.isPermanent) {
      payload.isPermanent = true
      payload.expiresAt = null
    } else {
      if (!editForm.expiresAt) return toast.warning('请选择到期时间，或勾选永久有效')
      const ts = new Date(editForm.expiresAt).getTime()
      if (!Number.isFinite(ts) || ts <= 0) return toast.warning('到期时间无效')
      payload.isPermanent = false
      payload.expiresAt = ts
    }
  }
  editSaving.value = true
  try {
    await api.patch(`/api/admin/users/${target.id}`, payload)
    toast.success('用户信息已保存')
    editSaving.value = false
    closeEditModal()
    await loadUsers(true)
  } catch (e: any) {
    toast.error(getApiErrorMessage(e, '保存用户信息失败'))
  } finally {
    editSaving.value = false
  }
}

function openRenewUser(user: AdminUser) {
  renewTarget.value = user
  renewCode.value = ''
  showRenewModal.value = true
}

function closeRenewModal() {
  if (renewing.value) return
  showRenewModal.value = false
  renewTarget.value = null
}

async function submitRenewUser() {
  const target = renewTarget.value
  if (!target) return
  const code = renewCode.value.trim()
  if (!code) return toast.warning('请输入续费卡密')
  renewing.value = true
  try {
    const res: any = await api.post(`/api/admin/users/${target.id}/renew`, { cardCode: code })
    const data = res.data?.data || {}
    if (data.cardType === 'quota') {
      toast.success(`续费成功，账号配额已增加至 ${data.user?.accountQuota ?? target.accountQuota}`)
    } else {
      toast.success(`续费成功，有效期至 ${formatUserExpiry(data.user || target)}`)
    }
    renewing.value = false
    closeRenewModal()
    await Promise.all([loadUsers(true), loadCardKeys(true)])
  } catch (e: any) {
    toast.error(getApiErrorMessage(e, '续费失败'))
  } finally {
    renewing.value = false
  }
}

async function toggleUserStatus(user: AdminUser) {
  if (user.role === 'admin') return
  const next = user.status === 'disabled' ? 'active' : 'disabled'
  if (next === 'disabled' && !window.confirm(`确定禁用用户「${user.username}」吗？禁用后该用户的登录会话会立即失效。`)) return
  try {
    await api.patch(`/api/admin/users/${user.id}`, { status: next })
    toast.success(next === 'disabled' ? '用户已禁用' : '用户已启用')
    await loadUsers(true)
  } catch (e: any) {
    toast.error(getApiErrorMessage(e, '更新用户状态失败'))
  }
}

async function deleteUser(user: AdminUser) {
  if (user.role === 'admin') return
  const accountTip = user.accountCount > 0 ? `名下 ${user.accountCount} 个账号将转交给当前管理员。` : ''
  if (!window.confirm(`确定删除用户「${user.username}」吗？${accountTip}`)) return
  try {
    await api.delete(`/api/admin/users/${user.id}`)
    toast.success('用户已删除')
    await loadUsers(true)
  } catch (e: any) {
    toast.error(getApiErrorMessage(e, '删除用户失败'))
  }
}

async function clearExpiredUsers() {
  if (expiredUsers.value === 0) return toast.info('当前没有已到期的用户')
  if (!window.confirm(`确定清理 ${expiredUsers.value} 个已到期用户吗？名下账号会转交给当前管理员，操作不可撤销。`)) return
  try {
    const res: any = await api.post('/api/admin/users/clear-expired')
    const count = res.data?.deletedCount ?? 0
    toast.success(`已清理 ${count} 个到期用户`)
    await loadUsers(true)
  } catch (e: any) {
    toast.error(getApiErrorMessage(e, '清理到期用户失败'))
  }
}

function openCreateCard() {
  cardForm.type = 'time'
  cardForm.description = ''
  cardForm.durationValue = 30
  cardForm.durationUnit = 'day'
  cardForm.isPermanent = false
  cardForm.quota = 1
  cardForm.value = 1
  cardForm.count = 1
  cardForm.expiresAt = ''
  showCardModal.value = true
}

function closeCardModal() {
  if (creatingCard.value) return
  showCardModal.value = false
}

function exportCards(cards: CardKey[], filename: string) {
  if (!cards.length) return
  const lines = [
    'QQ农场脚本 - 卡密导出',
    `导出时间：${formatTime(Date.now())}`,
    `数量：${cards.length}`,
    '',
  ]
  cards.forEach((card, idx) => {
    lines.push(`#${idx + 1}  ${card.code}`)
    lines.push(`类型：${cardTypeLabel(card.type)}`)
    lines.push(`描述：${card.description || card.note || '—'}`)
    lines.push(`权益：${formatCardDuration(card)}`)
    if (card.type === 'time') lines.push(`注册初始配额：${card.quota}`)
    if (card.expiresAt) lines.push(`兑换截止：${formatTime(card.expiresAt)}`)
    lines.push('')
  })
  const blob = new Blob([lines.join('\r\n')], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

async function submitCreateCard() {
  const description = cardForm.description.trim()
  if (!description) return toast.warning('请填写卡密描述，便于区分用途')
  const count = Number(cardForm.count)
  if (!Number.isInteger(count) || count < 1 || count > 100) {
    return toast.warning('生成数量需为 1-100 的整数')
  }
  let expiresAt: number | null = null
  if (cardForm.expiresAt) {
    const ts = new Date(cardForm.expiresAt).getTime()
    if (!Number.isFinite(ts) || ts <= Date.now()) return toast.warning('兑换截止时间必须晚于当前时间')
    expiresAt = ts
  }

  const payload: any = {
    type: cardForm.type,
    description,
    count,
    ...(expiresAt ? { expiresAt } : {}),
  }

  if (cardForm.type === 'time') {
    if (!cardForm.isPermanent) {
      const duration = Number(cardForm.durationValue)
      if (!Number.isFinite(duration) || duration <= 0) return toast.warning('时长必须大于 0')
    }
    const quota = Number(cardForm.quota)
    if (!Number.isInteger(quota) || quota < 1 || quota > 999) {
      return toast.warning('注册初始配额需为 1-999 的整数')
    }
    payload.durationValue = cardForm.isPermanent ? -1 : Number(cardForm.durationValue)
    payload.durationUnit = cardForm.durationUnit
    payload.isPermanent = cardForm.isPermanent
    payload.quota = quota
  } else {
    const value = Number(cardForm.value)
    if (!Number.isInteger(value) || value < 1 || value > 999) {
      return toast.warning('配额数量需为 1-999 的整数')
    }
    payload.value = value
  }

  creatingCard.value = true
  try {
    const res: any = await api.post('/api/admin/card-keys', payload)
    const created = res.data?.data
    const cards: CardKey[] = Array.isArray(created) ? created : [created].filter(Boolean)
    if (cards.length > 1) {
      exportCards(cards, `卡密批量导出_${description}_${Date.now()}.txt`)
      toast.success(`已生成 ${cards.length} 张卡密，并自动导出 TXT`)
    } else if (cards.length === 1) {
      toast.success(`卡密已生成：${cards[0]?.code}`)
    }
    creatingCard.value = false
    closeCardModal()
    await loadCardKeys(true)
  } catch (e: any) {
    toast.error(getApiErrorMessage(e, '创建卡密失败'))
  } finally {
    creatingCard.value = false
  }
}

async function copyText(text: string, successMessage = '已复制') {
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.select()
    document.execCommand('copy')
    document.body.removeChild(textarea)
  }
  toast.success(successMessage)
}

function toggleSelectCard(id: string) {
  if (selectedIds.value.includes(id)) {
    selectedIds.value = selectedIds.value.filter(item => item !== id)
  } else {
    selectedIds.value = [...selectedIds.value, id]
  }
}

function toggleSelectAll() {
  if (allFilteredSelected.value) {
    const visible = new Set(filteredCards.value.map(c => c.id))
    selectedIds.value = selectedIds.value.filter(id => !visible.has(id))
  } else {
    const merged = new Set([...selectedIds.value, ...filteredCards.value.map(c => c.id)])
    selectedIds.value = Array.from(merged)
  }
}

function clearSelection() {
  selectedIds.value = []
}

function selectedCards(): CardKey[] {
  const set = new Set(selectedIds.value)
  return cardKeys.value.filter(c => set.has(c.id))
}

function copySelectedCards() {
  const cards = selectedCards()
  if (!cards.length) return
  copyText(cards.map(c => c.code).join('\n'), `已复制 ${cards.length} 张卡密`)
}

function exportSelectedCards() {
  const cards = selectedCards()
  if (!cards.length) return
  exportCards(cards, `卡密导出_${Date.now()}.txt`)
}

async function toggleCardEnabled(card: CardKey) {
  const next = !card.enabled
  try {
    await api.patch(`/api/admin/card-keys/${card.id}`, { enabled: next })
    toast.success(next ? '卡密已启用' : '卡密已禁用')
    await loadCardKeys(true)
  } catch (e: any) {
    toast.error(getApiErrorMessage(e, '更新卡密状态失败'))
  }
}

async function deleteCard(card: CardKey) {
  const usedTip = card.status === 'used' ? '（该卡密已被使用，仅删除记录）' : ''
  if (!window.confirm(`确定删除卡密 ${card.code} 吗？${usedTip}`)) return
  try {
    await api.delete(`/api/admin/card-keys/${card.id}`)
    toast.success('卡密已删除')
    await loadCardKeys(true)
  } catch (e: any) {
    toast.error(getApiErrorMessage(e, '删除卡密失败'))
  }
}

async function batchDeleteCards() {
  if (selectedIds.value.length === 0) return toast.warning('请先勾选要删除的卡密')
  if (!window.confirm(`确定删除选中的 ${selectedIds.value.length} 张卡密吗？操作不可撤销。`)) return
  try {
    const res: any = await api.post('/api/admin/card-keys/batch-delete', { ids: selectedIds.value })
    const count = res.data?.deletedCount ?? 0
    toast.success(`已删除 ${count} 张卡密`)
    selectedIds.value = []
    await loadCardKeys(true)
  } catch (e: any) {
    toast.error(getApiErrorMessage(e, '批量删除卡密失败'))
  }
}

onMounted(async () => {
  if (!userStore.isAdmin) return
  await refreshAll(false)
})
</script>

<template>
  <div class="users-page">
    <header class="page-head">
      <div>
        <h1>用户与卡密管理</h1>
        <p>多用户注册、账号配额、使用有效期与卡密后台（参考 9527-bit 模板优化）</p>
      </div>
      <button class="btn btn-ghost btn-sm" :disabled="loadingUsers || loadingCards" @click="refreshAll()">
        <span class="i-carbon-renew" :class="{ spinning: loadingUsers || loadingCards }" />
        刷新
      </button>
    </header>

    <div v-if="!userStore.isAdmin" class="panel-card no-permission">
      <span class="i-carbon-locked text-2xl" />
      <p>仅管理员可以访问用户与卡密管理</p>
    </div>

    <template v-else>
      <nav class="tabs">
        <button class="tab-btn" :class="{ active: activeTab === 'users' }" @click="activeTab = 'users'">
          <span class="i-carbon-user-multiple" />
          用户管理
          <span class="tab-count">{{ users.length }}</span>
        </button>
        <button class="tab-btn" :class="{ active: activeTab === 'cards' }" @click="activeTab = 'cards'">
          <span class="i-carbon-ticket" />
          卡密后台
          <span class="tab-count">{{ cardKeys.length }}</span>
        </button>
      </nav>

      <!-- 用户管理 -->
      <template v-if="activeTab === 'users'">
        <section class="stats-grid">
          <div class="stat-card">
            <span class="stat-label">用户总数</span>
            <strong class="stat-value">{{ users.length }}</strong>
            <span class="stat-sub">普通用户 {{ normalUsers }} · 管理员 {{ adminUsers }}</span>
          </div>
          <div class="stat-card">
            <span class="stat-label">正常用户</span>
            <strong class="stat-value text-emerald">{{ activeUsers }}</strong>
            <span class="stat-sub">可正常登录使用</span>
          </div>
          <div class="stat-card">
            <span class="stat-label">已过期用户</span>
            <strong class="stat-value text-amber">{{ expiredUsers }}</strong>
            <span class="stat-sub">可一键清理并转交账号</span>
          </div>
          <div class="stat-card">
            <span class="stat-label">托管账号总数</span>
            <strong class="stat-value">{{ totalAccounts }}</strong>
            <span class="stat-sub">按用户配额隔离</span>
          </div>
        </section>

        <section class="panel-card setting-row">
          <div class="setting-copy">
            <div class="setting-title">
              <span class="i-carbon-user-follow" />
              开放新用户注册
            </div>
            <p>关闭后，注册接口会直接拒绝新用户；已有用户登录不受影响。新用户必须使用时间卡密注册。</p>
          </div>
          <button
            class="switch"
            :class="{ on: allowRegistration, busy: savingRegistration }"
            role="switch"
            :aria-checked="allowRegistration"
            :disabled="savingRegistration"
            @click="toggleRegistration"
          >
            <span class="switch-knob" />
          </button>
        </section>

        <section class="panel-card">
          <div class="section-head">
            <div>
              <h2>新建普通用户</h2>
              <p>管理端创建的用户固定为普通用户，默认账号配额为 1，可后续编辑或续费额度卡。</p>
            </div>
          </div>
          <form class="create-form" @submit.prevent="createUser">
            <BaseInput v-model="createUserForm.username" placeholder="用户名（3-32 位字母、数字或下划线）" autocomplete="off" />
            <BaseInput v-model="createUserForm.password" type="password" placeholder="初始密码（至少 6 位）" autocomplete="new-password" />
            <button class="btn btn-primary" type="submit" :disabled="creatingUser">
              {{ creatingUser ? '创建中…' : '创建用户' }}
            </button>
          </form>
        </section>

        <section class="panel-card">
          <div class="section-head">
            <div>
              <h2>用户列表</h2>
              <p>支持编辑用户名/密码/配额/有效期、卡密续费、禁用启用、删除与清理到期用户。</p>
            </div>
            <div class="toolbar">
              <input v-model="userSearch" class="input-control search-input" placeholder="搜索用户名或账号名称" />
              <button class="btn btn-danger-soft btn-sm" :disabled="expiredUsers === 0" @click="clearExpiredUsers">
                <span class="i-carbon-clean" />
                清理到期{{ expiredUsers ? ` (${expiredUsers})` : '' }}
              </button>
            </div>
          </div>

          <div v-if="loadingUsers" class="empty-state">加载中…</div>
          <div v-else-if="filteredUsers.length === 0" class="empty-state">
            {{ userSearch ? '没有匹配的用户' : '暂无用户' }}
          </div>
          <div v-else class="user-list">
            <article v-for="user in filteredUsers" :key="user.id" class="user-row">
              <div class="user-main">
                <div class="user-title-row">
                  <span class="user-avatar" :class="{ admin: user.role === 'admin' }">
                    <span :class="user.role === 'admin' ? 'i-carbon-user-admin' : 'i-carbon-user'" />
                  </span>
                  <div class="user-name-block">
                    <div class="user-name-line">
                      <strong>{{ user.username }}</strong>
                      <span class="badge" :class="user.role === 'admin' ? 'badge-admin' : 'badge-user'">
                        {{ user.role === 'admin' ? '管理员' : '普通用户' }}
                      </span>
                      <span class="badge" :class="userStatusInfo(user).cls">{{ userStatusInfo(user).text }}</span>
                      <span v-if="user.id === currentUserId" class="badge badge-current">当前账号</span>
                      <span v-if="user.mustChangePassword" class="badge badge-warn">需修改密码</span>
                    </div>
                    <div class="user-meta">
                      <span>注册 {{ formatTime(user.createdAt) }}</span>
                      <span>最近登录 {{ formatTime(user.lastLoginAt) }}</span>
                    </div>
                  </div>
                </div>

                <div class="user-facts">
                  <div class="fact-item">
                    <span class="fact-label">账号配额</span>
                    <span class="fact-value">
                      {{ user.accountCount || 0 }} / {{ user.role === 'admin' ? '不限' : (user.accountQuota || 1) }}
                    </span>
                  </div>
                  <div class="fact-item">
                    <span class="fact-label">有效期至</span>
                    <span class="fact-value" :class="{ 'text-amber': isUserExpired(user) }">
                      {{ formatUserExpiry(user) }}
                    </span>
                  </div>
                  <div v-if="user.cardCode" class="fact-item">
                    <span class="fact-label">最近卡密</span>
                    <span class="fact-value mono">{{ user.cardCode }}</span>
                  </div>
                </div>

                <div v-if="user.accounts?.length" class="account-chips">
                  <span v-for="acc in user.accounts" :key="acc.id" class="account-chip">
                    <span class="i-carbon-game-console" />
                    {{ acc.name || acc.id }}
                  </span>
                </div>
                <div v-else class="account-empty">尚未绑定托管账号</div>
              </div>

              <div class="user-actions">
                <button v-if="user.role !== 'admin'" class="btn btn-primary-soft btn-sm" @click="openRenewUser(user)">
                  <span class="i-carbon-ticket" />
                  续费
                </button>
                <button class="btn btn-ghost btn-sm" @click="openEditUser(user)">
                  <span class="i-carbon-edit" />
                  编辑
                </button>
                <button
                  v-if="user.role !== 'admin'"
                  class="btn btn-ghost btn-sm"
                  :class="{ 'text-amber': user.status !== 'disabled' }"
                  @click="toggleUserStatus(user)"
                >
                  <span :class="user.status === 'disabled' ? 'i-carbon-unlocked' : 'i-carbon-locked'" />
                  {{ user.status === 'disabled' ? '启用' : '禁用' }}
                </button>
                <button
                  v-if="user.role !== 'admin' && user.id !== currentUserId"
                  class="btn btn-danger-soft btn-sm"
                  @click="deleteUser(user)"
                >
                  <span class="i-carbon-trash-can" />
                  删除
                </button>
              </div>
            </article>
          </div>
        </section>
      </template>

      <!-- 卡密后台 -->
      <template v-else>
        <section class="stats-grid">
          <div class="stat-card">
            <span class="stat-label">卡密总数</span>
            <strong class="stat-value">{{ cardKeys.length }}</strong>
            <span class="stat-sub">时间卡 + 额度卡</span>
          </div>
          <div class="stat-card">
            <span class="stat-label">可用未使用</span>
            <strong class="stat-value text-emerald">{{ unusedCardCount }}</strong>
            <span class="stat-sub">已启用且未兑换</span>
          </div>
          <div class="stat-card">
            <span class="stat-label">已使用</span>
            <strong class="stat-value">{{ usedCardCount }}</strong>
            <span class="stat-sub">一次性核销</span>
          </div>
          <div class="stat-card">
            <span class="stat-label">已启用</span>
            <strong class="stat-value">{{ enabledCardCount }}</strong>
            <span class="stat-sub">禁用后无法兑换</span>
          </div>
        </section>

        <section class="panel-card">
          <div class="section-head">
            <div>
              <h2>卡密后台</h2>
              <p>时间卡用于注册或续期，可设置时长/永久及注册初始配额；额度卡用于续费增加账号配额。每张卡密只能使用一次。</p>
            </div>
            <div class="toolbar">
              <button class="btn btn-primary btn-sm" @click="openCreateCard">
                <span class="i-carbon-add" />
                创建卡密
              </button>
            </div>
          </div>

          <div class="filter-bar">
            <div class="segmented">
              <button :class="{ active: cardTypeFilter === 'all' }" @click="cardTypeFilter = 'all'">全部</button>
              <button :class="{ active: cardTypeFilter === 'time' }" @click="cardTypeFilter = 'time'">时间卡</button>
              <button :class="{ active: cardTypeFilter === 'quota' }" @click="cardTypeFilter = 'quota'">额度卡</button>
            </div>
            <select v-model="cardStatusFilter" class="input-control status-select">
              <option value="all">全部状态</option>
              <option value="unused">未使用</option>
              <option value="used">已使用</option>
              <option value="expired">已过期</option>
              <option value="enabled">已启用</option>
              <option value="disabled">已禁用</option>
            </select>
            <input v-model="cardSearch" class="input-control search-input card-search" placeholder="搜索卡密、描述或使用者" />
          </div>

          <div v-if="selectedIds.length > 0" class="bulk-bar">
            <span>已选择 <strong>{{ selectedIds.length }}</strong> 张卡密</span>
            <div class="bulk-actions">
              <button class="btn btn-ghost btn-xs" @click="copySelectedCards">
                <span class="i-carbon-copy" />
                复制卡密
              </button>
              <button class="btn btn-ghost btn-xs" @click="exportSelectedCards">
                <span class="i-carbon-download" />
                导出 TXT
              </button>
              <button class="btn btn-danger-soft btn-xs" @click="batchDeleteCards">
                <span class="i-carbon-trash-can" />
                批量删除
              </button>
              <button class="btn btn-ghost btn-xs" @click="clearSelection">取消选择</button>
            </div>
          </div>

          <div v-if="loadingCards" class="empty-state">加载中…</div>
          <div v-else-if="filteredCards.length === 0" class="empty-state">
            {{ cardKeys.length === 0 ? '还没有卡密，点击右上角「创建卡密」生成第一批' : '没有匹配的卡密' }}
          </div>
          <div v-else class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th class="col-check">
                    <input type="checkbox" :checked="allFilteredSelected" @change="toggleSelectAll" />
                  </th>
                  <th>卡密</th>
                  <th>类型</th>
                  <th>描述</th>
                  <th>权益</th>
                  <th>状态</th>
                  <th>使用者</th>
                  <th>兑换截止</th>
                  <th>生成时间</th>
                  <th class="col-actions">操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="card in filteredCards" :key="card.id" :class="{ selected: selectedIds.includes(card.id), muted: !card.enabled }">
                  <td class="col-check">
                    <input type="checkbox" :checked="selectedIds.includes(card.id)" @change="toggleSelectCard(card.id)" />
                  </td>
                  <td>
                    <button class="code-text" title="点击复制卡密" @click="copyText(card.code, '卡密已复制')">
                      {{ card.code }}
                    </button>
                  </td>
                  <td>
                    <span class="type-chip" :class="card.type">
                      <span :class="card.type === 'time' ? 'i-carbon-time' : 'i-carbon-user-multiple'" />
                      {{ cardTypeLabel(card.type) }}
                    </span>
                  </td>
                  <td class="desc-cell">{{ card.description || card.note || '—' }}</td>
                  <td class="benefit-cell">{{ formatCardDuration(card) }}</td>
                  <td>
                    <span class="badge" :class="cardStatusBadge(card).cls">{{ cardStatusBadge(card).text }}</span>
                  </td>
                  <td>
                    <template v-if="card.usedByUsername">
                      <div class="used-user">{{ card.usedByUsername }}</div>
                      <div class="sub-time">{{ formatTime(card.usedAt) }}</div>
                    </template>
                    <span v-else>—</span>
                  </td>
                  <td>{{ card.expiresAt ? formatTime(card.expiresAt) : '不限' }}</td>
                  <td>{{ formatTime(card.createdAt) }}</td>
                  <td class="col-actions">
                    <div class="row-actions">
                      <button class="icon-btn" title="复制卡密" @click="copyText(card.code, '卡密已复制')">
                        <span class="i-carbon-copy" />
                      </button>
                      <button class="icon-btn" :title="card.enabled ? '禁用卡密' : '启用卡密'" @click="toggleCardEnabled(card)">
                        <span :class="card.enabled ? 'i-carbon-view-off' : 'i-carbon-view'" />
                      </button>
                      <button class="icon-btn danger" title="删除卡密" @click="deleteCard(card)">
                        <span class="i-carbon-trash-can" />
                      </button>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </template>
    </template>

    <!-- 编辑用户弹窗 -->
    <div v-if="showEditModal && editingUser" class="modal-mask" @click.self="closeEditModal">
      <div class="modal-card">
        <div class="modal-head">
          <div>
            <h3>编辑用户</h3>
            <p>{{ editingUser.username }} · {{ editingUser.role === 'admin' ? '管理员' : '普通用户' }}</p>
          </div>
          <button class="icon-btn" :disabled="editSaving" @click="closeEditModal">
            <span class="i-carbon-close" />
          </button>
        </div>
        <div class="modal-body">
          <label class="form-field">
            <span>用户名</span>
            <BaseInput v-model="editForm.newUsername" :disabled="editingUser.role === 'admin'" placeholder="3-32 位字母、数字或下划线" />
            <small v-if="editingUser.role === 'admin'">管理员账号不支持改名</small>
          </label>
          <label class="form-field">
            <span>新密码</span>
            <BaseInput v-model="editForm.password" type="password" placeholder="留空则不修改密码" autocomplete="new-password" />
            <small>修改后该用户现有登录会话会失效，需要重新登录。</small>
          </label>
          <template v-if="editingUser.role !== 'admin'">
            <label class="form-field">
              <span>账号配额</span>
              <input v-model.number="editForm.accountQuota" type="number" min="1" max="999" step="1" class="input-control" />
              <small>该用户最多可绑定的农场账号数量（1-999），当前已绑定 {{ editingUser.accountCount }} 个。</small>
            </label>
            <div class="form-field">
              <span>账号有效期</span>
              <label class="check-line">
                <input v-model="editForm.isPermanent" type="checkbox" />
                永久有效（不限制到期时间）
              </label>
              <input
                v-if="!editForm.isPermanent"
                v-model="editForm.expiresAt"
                type="datetime-local"
                class="input-control"
              />
              <small v-if="!editForm.isPermanent">到期后该用户将无法登录，已有会话会在下一次请求时失效。</small>
            </div>
            <p v-if="editingUser.cardCode" class="modal-tip">
              最近使用的卡密：<span class="mono">{{ editingUser.cardCode }}</span>
            </p>
          </template>
        </div>
        <div class="modal-foot">
          <button class="btn btn-ghost" :disabled="editSaving" @click="closeEditModal">取消</button>
          <button class="btn btn-primary" :disabled="editSaving" @click="submitEditUser">
            {{ editSaving ? '保存中…' : '保存修改' }}
          </button>
        </div>
      </div>
    </div>

    <!-- 用户续费弹窗 -->
    <div v-if="showRenewModal && renewTarget" class="modal-mask" @click.self="closeRenewModal">
      <div class="modal-card modal-sm">
        <div class="modal-head">
          <div>
            <h3>卡密续费</h3>
            <p>{{ renewTarget.username }} · 当前配额 {{ renewTarget.accountQuota }}</p>
          </div>
          <button class="icon-btn" :disabled="renewing" @click="closeRenewModal">
            <span class="i-carbon-close" />
          </button>
        </div>
        <div class="modal-body">
          <div class="renew-summary">
            <div>
              <span>当前有效期</span>
              <strong :class="{ 'text-amber': isUserExpired(renewTarget) }">{{ formatUserExpiry(renewTarget) }}</strong>
            </div>
            <div>
              <span>当前账号配额</span>
              <strong>{{ renewTarget.accountQuota }}</strong>
            </div>
          </div>
          <label class="form-field">
            <span>续费卡密</span>
            <BaseInput v-model="renewCode" placeholder="输入时间卡密或额度卡密，例如 QF-XXXX-XXXX-XXXX" />
            <small>时间卡会增加有效期（永久卡直接变为永久有效）；额度卡会增加账号配额。卡密核销后不可重复使用。</small>
          </label>
        </div>
        <div class="modal-foot">
          <button class="btn btn-ghost" :disabled="renewing" @click="closeRenewModal">取消</button>
          <button class="btn btn-primary" :disabled="renewing" @click="submitRenewUser">
            {{ renewing ? '核销中…' : '确认续费' }}
          </button>
        </div>
      </div>
    </div>

    <!-- 创建卡密弹窗 -->
    <div v-if="showCardModal" class="modal-mask" @click.self="closeCardModal">
      <div class="modal-card">
        <div class="modal-head">
          <div>
            <h3>创建卡密</h3>
            <p>一次最多批量生成 100 张，批量生成后会自动导出 TXT 文件。</p>
          </div>
          <button class="icon-btn" :disabled="creatingCard" @click="closeCardModal">
            <span class="i-carbon-close" />
          </button>
        </div>
        <div class="modal-body">
          <div class="form-field">
            <span>卡密类型</span>
            <div class="type-options">
              <label class="type-option" :class="{ active: cardForm.type === 'time' }">
                <input v-model="cardForm.type" type="radio" value="time" />
                <span class="i-carbon-time" />
                <div>
                  <strong>时间卡</strong>
                  <small>用于注册或给用户增加有效期</small>
                </div>
              </label>
              <label class="type-option" :class="{ active: cardForm.type === 'quota' }">
                <input v-model="cardForm.type" type="radio" value="quota" />
                <span class="i-carbon-user-multiple" />
                <div>
                  <strong>额度卡</strong>
                  <small>用于续费增加账号配额</small>
                </div>
              </label>
            </div>
          </div>

          <label class="form-field">
            <span>卡密描述（必填）</span>
            <BaseInput v-model="cardForm.description" maxlength="120" placeholder="例如：新用户月卡 / 老用户续费 30 天" />
          </label>

          <template v-if="cardForm.type === 'time'">
            <div class="form-row">
              <label class="form-field">
                <span>使用时长</span>
                <div class="duration-row">
                  <input
                    v-model.number="cardForm.durationValue"
                    type="number"
                    min="0.5"
                    step="0.5"
                    class="input-control"
                    :disabled="cardForm.isPermanent"
                  />
                  <select v-model="cardForm.durationUnit" class="input-control unit-select" :disabled="cardForm.isPermanent">
                    <option value="day">天</option>
                    <option value="hour">小时</option>
                  </select>
                </div>
              </label>
              <label class="form-field">
                <span>注册初始配额</span>
                <input v-model.number="cardForm.quota" type="number" min="1" max="999" step="1" class="input-control" />
                <small>新用户用此卡注册时获得的账号配额，默认 1。</small>
              </label>
            </div>
            <label class="check-line">
              <input v-model="cardForm.isPermanent" type="checkbox" />
              永久有效（使用后账号不限制到期时间）
            </label>
          </template>

          <template v-else>
            <label class="form-field">
              <span>增加账号配额</span>
              <input v-model.number="cardForm.value" type="number" min="1" max="999" step="1" class="input-control" />
              <small>续费时增加到用户现有账号配额上，例如用户已有 1 个配额，核销 +2 额度卡后变为 3。</small>
            </label>
          </template>

          <div class="form-row">
            <label class="form-field">
              <span>生成数量</span>
              <input v-model.number="cardForm.count" type="number" min="1" max="100" step="1" class="input-control" />
            </label>
            <label class="form-field">
              <span>兑换截止时间（可选）</span>
              <input v-model="cardForm.expiresAt" type="datetime-local" class="input-control" />
              <small>留空表示卡密本身不限制兑换时间。</small>
            </label>
          </div>
        </div>
        <div class="modal-foot">
          <button class="btn btn-ghost" :disabled="creatingCard" @click="closeCardModal">取消</button>
          <button class="btn btn-primary" :disabled="creatingCard" @click="submitCreateCard">
            {{ creatingCard ? '生成中…' : `创建 ${Number(cardForm.count) || 1} 张卡密` }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.users-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding-bottom: 32px;
}

.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.page-head h1 {
  font-size: 22px;
  font-weight: 700;
  color: var(--text-primary);
  margin: 0 0 6px;
}

.page-head p {
  margin: 0;
  font-size: 13px;
  color: var(--text-secondary);
}

.tabs {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px;
  border-radius: 12px;
  background: var(--bg-subtle, rgba(120, 120, 120, 0.08));
  align-self: flex-start;
}

.tab-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 8px 18px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.16s ease;
}

.tab-btn:hover {
  color: var(--text-primary);
}

.tab-btn.active {
  background: var(--bg-card, #fff);
  color: var(--text-primary);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
}

.tab-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(120, 120, 120, 0.14);
  font-size: 11px;
  font-weight: 600;
}

.panel-card {
  background: var(--bg-card, #fff);
  border: 1px solid var(--border-subtle, rgba(120, 120, 120, 0.16));
  border-radius: 14px;
  padding: 18px 20px;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.02);
}

.no-permission {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 40px 20px;
  color: var(--text-secondary);
}

.stats-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

.stat-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  background: var(--bg-card, #fff);
  border: 1px solid var(--border-subtle, rgba(120, 120, 120, 0.16));
  border-radius: 14px;
  padding: 14px 16px;
}

.stat-label {
  font-size: 12px;
  color: var(--text-secondary);
}

.stat-value {
  font-size: 24px;
  line-height: 1.2;
  font-weight: 700;
  color: var(--text-primary);
}

.stat-sub {
  font-size: 11px;
  color: var(--text-tertiary, var(--text-secondary));
}

.text-emerald {
  color: #10b981;
}

.text-amber {
  color: #d97706;
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
}

.setting-title {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 14px;
  font-weight: 700;
  color: var(--text-primary);
  margin-bottom: 4px;
}

.setting-copy p {
  margin: 0;
  font-size: 12px;
  color: var(--text-secondary);
}

.switch {
  position: relative;
  width: 48px;
  height: 26px;
  flex: 0 0 auto;
  border: 0;
  border-radius: 999px;
  background: rgba(120, 120, 120, 0.28);
  cursor: pointer;
  transition: background 0.18s ease;
}

.switch.on {
  background: #10b981;
}

.switch:disabled {
  opacity: 0.6;
  cursor: wait;
}

.switch-knob {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.25);
  transition: transform 0.18s ease;
}

.switch.on .switch-knob {
  transform: translateX(22px);
}

.section-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 14px;
  flex-wrap: wrap;
}

.section-head h2 {
  margin: 0 0 4px;
  font-size: 15px;
  font-weight: 700;
  color: var(--text-primary);
}

.section-head p {
  margin: 0;
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.55;
}

.toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.create-form {
  display: grid;
  grid-template-columns: 1fr 1fr auto;
  gap: 10px;
  align-items: center;
}

.input-control {
  width: 100%;
  height: 36px;
  padding: 0 10px;
  border: 1px solid var(--border-subtle, rgba(120, 120, 120, 0.25));
  border-radius: 9px;
  background: var(--bg-input, transparent);
  color: var(--text-primary);
  font-size: 13px;
  outline: none;
  box-sizing: border-box;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.input-control:focus {
  border-color: #3b82f6;
  box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.12);
}

.input-control:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.search-input {
  width: 210px;
}

.status-select {
  width: 120px;
}

.card-search {
  width: 240px;
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 36px;
  padding: 0 14px;
  border: 1px solid transparent;
  border-radius: 9px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
  white-space: nowrap;
}

.btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.btn-sm {
  height: 32px;
  padding: 0 11px;
  font-size: 12px;
}

.btn-xs {
  height: 27px;
  padding: 0 9px;
  font-size: 11px;
  border-radius: 7px;
}

.btn-primary {
  background: #2563eb;
  color: #fff;
}

.btn-primary:hover:not(:disabled) {
  background: #1d4ed8;
}

.btn-primary-soft {
  background: rgba(37, 99, 235, 0.1);
  color: #2563eb;
}

.btn-primary-soft:hover:not(:disabled) {
  background: rgba(37, 99, 235, 0.16);
}

.btn-ghost {
  background: transparent;
  color: var(--text-secondary);
  border-color: var(--border-subtle, rgba(120, 120, 120, 0.24));
}

.btn-ghost:hover:not(:disabled) {
  color: var(--text-primary);
  background: rgba(120, 120, 120, 0.08);
}

.btn-danger-soft {
  background: rgba(239, 68, 68, 0.09);
  color: #dc2626;
}

.btn-danger-soft:hover:not(:disabled) {
  background: rgba(239, 68, 68, 0.16);
}

.empty-state {
  padding: 32px 16px;
  text-align: center;
  color: var(--text-secondary);
  font-size: 13px;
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
  gap: 18px;
  padding: 14px;
  border: 1px solid var(--border-subtle, rgba(120, 120, 120, 0.16));
  border-radius: 12px;
  background: var(--bg-subtle, rgba(120, 120, 120, 0.035));
}

.user-main {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.user-title-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.user-avatar {
  width: 34px;
  height: 34px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 10px;
  background: rgba(59, 130, 246, 0.12);
  color: #2563eb;
  font-size: 17px;
  flex: 0 0 auto;
}

.user-avatar.admin {
  background: rgba(139, 92, 246, 0.13);
  color: #7c3aed;
}

.user-name-block {
  min-width: 0;
}

.user-name-line {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.user-name-line strong {
  font-size: 14px;
  color: var(--text-primary);
}

.user-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 4px;
  font-size: 11px;
  color: var(--text-secondary);
}

.badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
}

.badge-active {
  background: rgba(16, 185, 129, 0.12);
  color: #059669;
}

.badge-warn {
  background: rgba(245, 158, 11, 0.14);
  color: #b45309;
}

.badge-disabled {
  background: rgba(239, 68, 68, 0.12);
  color: #dc2626;
}

.badge-used {
  background: rgba(107, 114, 128, 0.14);
  color: #4b5563;
}

.badge-admin {
  background: rgba(139, 92, 246, 0.12);
  color: #7c3aed;
}

.badge-user {
  background: rgba(59, 130, 246, 0.1);
  color: #2563eb;
}

.badge-current {
  background: rgba(20, 184, 166, 0.13);
  color: #0d9488;
}

.user-facts {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.fact-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 9px;
  border-radius: 8px;
  background: var(--bg-card, #fff);
  border: 1px solid var(--border-subtle, rgba(120, 120, 120, 0.12));
  font-size: 11px;
}

.fact-label {
  color: var(--text-secondary);
}

.fact-value {
  font-weight: 600;
  color: var(--text-primary);
}

.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

.account-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.account-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 7px;
  background: rgba(59, 130, 246, 0.07);
  color: var(--text-secondary);
  font-size: 11px;
}

.account-empty {
  font-size: 11px;
  color: var(--text-secondary);
}

.user-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
  flex: 0 0 auto;
  max-width: 250px;
}

.filter-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.segmented {
  display: inline-flex;
  padding: 3px;
  border-radius: 9px;
  background: var(--bg-subtle, rgba(120, 120, 120, 0.08));
}

.segmented button {
  border: 0;
  background: transparent;
  padding: 5px 11px;
  border-radius: 7px;
  font-size: 12px;
  color: var(--text-secondary);
  cursor: pointer;
}

.segmented button.active {
  background: var(--bg-card, #fff);
  color: var(--text-primary);
  font-weight: 600;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.08);
}

.bulk-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 8px 12px;
  margin-bottom: 10px;
  border-radius: 9px;
  background: rgba(37, 99, 235, 0.07);
  font-size: 12px;
  color: var(--text-secondary);
}

.bulk-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.table-wrap {
  width: 100%;
  overflow-x: auto;
  border: 1px solid var(--border-subtle, rgba(120, 120, 120, 0.14));
  border-radius: 11px;
}

.data-table {
  width: 100%;
  min-width: 1080px;
  border-collapse: collapse;
  font-size: 12px;
}

.data-table th {
  text-align: left;
  padding: 10px 10px;
  background: var(--bg-subtle, rgba(120, 120, 120, 0.06));
  color: var(--text-secondary);
  font-weight: 600;
  white-space: nowrap;
  border-bottom: 1px solid var(--border-subtle, rgba(120, 120, 120, 0.14));
}

.data-table td {
  padding: 10px 10px;
  border-bottom: 1px solid var(--border-subtle, rgba(120, 120, 120, 0.1));
  color: var(--text-primary);
  vertical-align: middle;
}

.data-table tr:last-child td {
  border-bottom: 0;
}

.data-table tr.selected {
  background: rgba(37, 99, 235, 0.045);
}

.data-table tr.muted {
  opacity: 0.62;
}

.col-check {
  width: 36px;
  text-align: center !important;
}

.col-actions {
  width: 112px;
  white-space: nowrap;
}

.code-text {
  border: 0;
  background: transparent;
  padding: 0;
  color: #2563eb;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  cursor: pointer;
  text-align: left;
}

.code-text:hover {
  text-decoration: underline;
}

.type-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}

.type-chip.time {
  background: rgba(59, 130, 246, 0.1);
  color: #2563eb;
}

.type-chip.quota {
  background: rgba(16, 185, 129, 0.11);
  color: #059669;
}

.desc-cell {
  max-width: 190px;
  overflow-wrap: anywhere;
}

.benefit-cell {
  white-space: nowrap;
  font-weight: 600;
}

.used-user {
  font-weight: 600;
}

.sub-time {
  font-size: 10px;
  color: var(--text-secondary);
  margin-top: 2px;
}

.row-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.icon-btn {
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  transition: all 0.15s ease;
}

.icon-btn:hover:not(:disabled) {
  background: rgba(120, 120, 120, 0.1);
  color: var(--text-primary);
}

.icon-btn.danger:hover {
  background: rgba(239, 68, 68, 0.1);
  color: #dc2626;
}

.icon-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.modal-mask {
  position: fixed;
  inset: 0;
  z-index: 120;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(15, 23, 42, 0.48);
  backdrop-filter: blur(2px);
}

.modal-card {
  width: min(560px, 100%);
  max-height: 88vh;
  display: flex;
  flex-direction: column;
  border-radius: 16px;
  background: var(--bg-card, #fff);
  color: var(--text-primary);
  box-shadow: 0 24px 70px rgba(0, 0, 0, 0.28);
  overflow: hidden;
}

.modal-card.modal-sm {
  width: min(460px, 100%);
}

.modal-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
  padding: 18px 20px 12px;
  border-bottom: 1px solid var(--border-subtle, rgba(120, 120, 120, 0.12));
}

.modal-head h3 {
  margin: 0 0 4px;
  font-size: 16px;
  font-weight: 700;
}

.modal-head p {
  margin: 0;
  font-size: 12px;
  color: var(--text-secondary);
}

.modal-body {
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 13px;
  overflow-y: auto;
}

.modal-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 20px 16px;
  border-top: 1px solid var(--border-subtle, rgba(120, 120, 120, 0.12));
}

.form-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
  color: var(--text-secondary);
}

.form-field > span {
  font-weight: 600;
  color: var(--text-primary);
}

.form-field small {
  font-size: 11px;
  line-height: 1.5;
  color: var(--text-secondary);
}

.form-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.duration-row {
  display: grid;
  grid-template-columns: 1fr 92px;
  gap: 8px;
}

.check-line {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  color: var(--text-primary);
  cursor: pointer;
}

.type-options {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.type-option {
  position: relative;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 11px;
  border: 1px solid var(--border-subtle, rgba(120, 120, 120, 0.22));
  border-radius: 11px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.type-option input {
  position: absolute;
  opacity: 0;
  pointer-events: none;
}

.type-option.active {
  border-color: #2563eb;
  background: rgba(37, 99, 235, 0.055);
}

.type-option > span {
  font-size: 18px;
  color: #2563eb;
}

.type-option strong {
  display: block;
  font-size: 13px;
  color: var(--text-primary);
}

.type-option small {
  display: block;
  margin-top: 2px;
  font-size: 10px;
  color: var(--text-secondary);
}

.modal-tip {
  margin: 0;
  font-size: 11px;
  color: var(--text-secondary);
}

.renew-summary {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.renew-summary > div {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--bg-subtle, rgba(120, 120, 120, 0.06));
}

.renew-summary span {
  font-size: 11px;
  color: var(--text-secondary);
}

.renew-summary strong {
  font-size: 13px;
  color: var(--text-primary);
}

.spinning {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 900px) {
  .stats-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .create-form {
    grid-template-columns: 1fr;
  }

  .user-row {
    flex-direction: column;
  }

  .user-actions {
    max-width: none;
    justify-content: flex-start;
  }

  .search-input,
  .card-search {
    width: 100%;
  }
}

@media (max-width: 600px) {
  .stats-grid,
  .form-row,
  .type-options,
  .renew-summary {
    grid-template-columns: 1fr;
  }

  .setting-row {
    align-items: flex-start;
  }
}
</style>
