<script setup lang="ts">
import type { Account } from '@/stores/account'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { getPlatformClass, getPlatformLabel, useAccountStore } from '@/stores/account'
import { useToastStore } from '@/stores/toast'

interface QqBotUser {
  openid: string
  nickname: string
  avatar: string
  lastSeenAt: number
}

interface CaptureState {
  active: boolean
  ownerIsMe: boolean
  busy: boolean
  expiresAt: number
  remainingSec: number
}

interface UserQqBotState {
  available: boolean
  connected: boolean
  users: QqBotUser[]
  defaultOpenid: string
  accountRoutes: Record<string, string[]>
  capture: CaptureState
}

function emptyState(): UserQqBotState {
  return {
    available: false,
    connected: false,
    users: [],
    defaultOpenid: '',
    accountRoutes: {},
    capture: { active: false, ownerIsMe: false, busy: false, expiresAt: 0, remainingSec: 0 },
  }
}

const accountStore = useAccountStore()
const toast = useToastStore()

const loading = ref(true)
const saving = ref(false)
const testing = ref(false)
const capturing = ref(false)
const state = ref<UserQqBotState>(emptyState())
const localRoutes = ref<Record<string, string[]>>({})
const dirty = ref(false)
const selectedOpenid = ref('')
const accountAvatarErrors = ref<Set<string>>(new Set())

const showDeleteConfirm = ref(false)
const userToDelete = ref('')
const deletingUser = ref(false)

const accounts = computed<Account[]>(() => accountStore.accounts || [])
const users = computed<QqBotUser[]>(() => state.value.users || [])
const selectedUser = computed(() => users.value.find(u => u.openid === selectedOpenid.value) || null)
const defaultOpenid = computed(() => state.value.defaultOpenid || '')

const statusText = computed(() => {
  if (!state.value.available)
    return '管理员未启用'
  if (state.value.connected)
    return '机器人已连接'
  if (!users.value.length)
    return '等待绑定 QQ'
  return '等待机器人连接'
})

const statusClass = computed(() => {
  if (!state.value.available)
    return 'text-[var(--muted-text)]'
  if (state.value.connected)
    return 'text-[var(--ui-success)]'
  return 'text-[var(--ui-warning)]'
})

function shortOpenid(openid: string) {
  if (!openid)
    return ''
  return openid.length > 12 ? `${openid.slice(0, 6)}...${openid.slice(-4)}` : openid
}

function syncState(next: UserQqBotState) {
  state.value = next
  localRoutes.value = Object.fromEntries(
    Object.entries(next.accountRoutes || {}).map(([k, v]) => [k, Array.isArray(v) ? [...v] : []]),
  )
  dirty.value = false
  const openids = (next.users || []).map(u => u.openid)
  if (!selectedOpenid.value || !openids.includes(selectedOpenid.value)) {
    selectedOpenid.value = next.defaultOpenid && openids.includes(next.defaultOpenid)
      ? next.defaultOpenid
      : (openids[0] || '')
  }
}

async function fetchState(options: { silent?: boolean } = {}) {
  if (!options.silent)
    loading.value = true
  try {
    const res = await api.get('/api/settings/qq-bot-push/my')
    if (res.data?.ok && res.data.data)
      syncState(res.data.data as UserQqBotState)
  }
  catch (e: any) {
    if (!options.silent)
      toast.error(getApiErrorMessage(e, '加载 QQ 机器人设置失败'))
  }
  finally {
    if (!options.silent)
      loading.value = false
  }
}

let captureTimer: any = null
let captureDeadline = 0

function stopCaptureWatch() {
  if (captureTimer) {
    clearInterval(captureTimer)
    captureTimer = null
  }
}

async function handleCapture() {
  if (capturing.value)
    return
  if (!state.value.available) {
    toast.warning('管理员尚未启用 QQ 机器人推送')
    return
  }
  capturing.value = true
  const before = new Set(state.value.users.map(u => u.openid))
  try {
    const res = await api.post('/api/settings/qq-bot-push/my/capture')
    if (!res.data?.ok)
      throw new Error(res.data?.error || '启动捕获失败')
    captureDeadline = Date.now() + 125000
    toast.info('请用要接收通知的 QQ 给机器人发一条消息，2 分钟内有效')
    stopCaptureWatch()
    captureTimer = setInterval(async () => {
      try {
        const poll = await api.get('/api/settings/qq-bot-push/my')
        if (poll.data?.ok && poll.data.data) {
          const next = poll.data.data as UserQqBotState
          syncState(next)
          const newUser = (next.users || []).find(u => !before.has(u.openid))
          if (newUser) {
            stopCaptureWatch()
            capturing.value = false
            selectedOpenid.value = newUser.openid
            toast.success(`已绑定 QQ：${newUser.nickname || shortOpenid(newUser.openid)}`)
            return
          }
        }
      }
      catch {}
      if (Date.now() > captureDeadline || !state.value.capture.active) {
        stopCaptureWatch()
        capturing.value = false
        if (Date.now() > captureDeadline)
          toast.warning('未捕获到 QQ 用户，请确认已给机器人发消息后重试')
      }
    }, 2000)
  }
  catch (e: any) {
    capturing.value = false
    toast.error(e?.response?.data?.error || e?.message || '启动捕获失败')
  }
}

async function handleSetDefault(openid: string) {
  try {
    const res = await api.post('/api/settings/qq-bot-push/my/default', { openid })
    if (!res.data?.ok)
      throw new Error(res.data?.error || '设置默认 QQ 失败')
    syncState(res.data.data as UserQqBotState)
    selectedOpenid.value = openid
    toast.success('已设为默认接收 QQ')
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '设置默认 QQ 失败')
  }
}

function askDeleteUser(openid: string) {
  userToDelete.value = openid
  showDeleteConfirm.value = true
}

async function confirmDeleteUser() {
  if (!userToDelete.value || deletingUser.value)
    return
  deletingUser.value = true
  try {
    const res = await api.post('/api/settings/qq-bot-push/my/delete-user', { openid: userToDelete.value })
    if (!res.data?.ok)
      throw new Error(res.data?.error || '解绑失败')
    syncState(res.data.data as UserQqBotState)
    if (selectedOpenid.value === userToDelete.value)
      selectedOpenid.value = ''
    toast.success('已解除 QQ 绑定')
    showDeleteConfirm.value = false
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '解绑失败')
  }
  finally {
    deletingUser.value = false
  }
}

function accountHasUser(accountId: string, openid: string): boolean {
  const routes = localRoutes.value || {}
  if (Object.prototype.hasOwnProperty.call(routes, accountId) && Array.isArray(routes[accountId]))
    return routes[accountId].includes(openid)
  return !!defaultOpenid.value && defaultOpenid.value === openid
}

function toggleAccountUser(accountId: string, openid: string, checked: boolean) {
  const routes = { ...(localRoutes.value || {}) }
  let list: string[]
  if (Object.prototype.hasOwnProperty.call(routes, accountId) && Array.isArray(routes[accountId])) {
    list = [...routes[accountId]]
  }
  else {
    list = defaultOpenid.value ? [defaultOpenid.value] : []
  }
  if (checked && !list.includes(openid))
    list.push(openid)
  if (!checked)
    list = list.filter(o => o !== openid)
  routes[accountId] = list
  localRoutes.value = routes
  dirty.value = true
}

async function handleSave() {
  saving.value = true
  try {
    const res = await api.post('/api/settings/qq-bot-push/my', {
      accountRoutes: localRoutes.value,
    })
    if (!res.data?.ok)
      throw new Error(res.data?.error || '保存失败')
    syncState(res.data.data as UserQqBotState)
    toast.success('QQ 机器人设置已保存')
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '保存失败')
  }
  finally {
    saving.value = false
  }
}

async function handleTest() {
  if (!selectedOpenid.value) {
    toast.warning('请先绑定要接收通知的 QQ')
    return
  }
  testing.value = true
  try {
    const res = await api.post('/api/settings/qq-bot-push/my/test', { openid: selectedOpenid.value })
    if (!res.data?.ok)
      throw new Error(res.data?.error || '测试发送失败')
    toast.success('测试消息已发送到 QQ')
  }
  catch (e: any) {
    toast.error(e?.response?.data?.error || e?.message || '测试发送失败')
  }
  finally {
    testing.value = false
  }
}

function accountAvatar(acc: Account): string {
  return String(acc.avatar || '').trim()
}
function canShowAccountAvatar(acc: Account): boolean {
  return !!accountAvatar(acc) && !accountAvatarErrors.value.has(String(acc.id))
}
function onAccountAvatarError(acc: Account) {
  accountAvatarErrors.value.add(String(acc.id))
}

onMounted(async () => {
  await Promise.all([
    fetchState(),
    accountStore.fetchAccounts().catch(() => {}),
  ])
})

onUnmounted(() => {
  stopCaptureWatch()
})
</script>

<template>
  <section class="farm-card rounded-lg p-3">
    <div class="mb-3 flex items-start gap-2.5">
      <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-[var(--ui-blue-soft)] text-[var(--ui-blue)]">
        <span class="i-carbon-chat text-xl" />
      </div>
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h4 class="text-base text-[var(--theme-text)] font-bold">
            QQ 机器人推送
          </h4>
          <span class="text-xs font-medium" :class="statusClass">{{ statusText }}</span>
        </div>
        <p class="mt-0.5 text-xs text-[var(--muted-text)]">
          使用管理员统一配置的 QQ 机器人，绑定自己的 QQ 接收自己农场账号的通知
        </p>
      </div>
    </div>

    <div v-if="loading" class="py-6 text-center text-sm text-[var(--muted-text)]">
      加载中…
    </div>

    <template v-else>
      <div
        v-if="!state.available"
        class="mb-3 border border-[var(--surface-border)] rounded-lg bg-[var(--surface-2)] px-3 py-3 text-xs text-[var(--muted-text)] leading-relaxed"
      >
        管理员尚未启用 QQ 机器人推送（需要先配置 AppID / AppSecret 并开启服务）。启用后即可在这里绑定自己的 QQ。
      </div>

      <div class="border border-[var(--surface-border)] rounded-lg p-3">
        <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h5 class="text-sm text-[var(--theme-text)] font-bold">
              我的接收 QQ
            </h5>
            <p class="mt-0.5 text-xs text-[var(--muted-text)]">
              捕获后自动绑定到当前登录账号，仅用于接收你自己账号的通知
            </p>
          </div>
          <BaseButton
            variant="primary"
            size="sm"
            :loading="capturing"
            :disabled="!state.available || state.capture.busy"
            @click="handleCapture"
          >
            {{ capturing ? '等待 QQ 消息中…' : '捕获我的 QQ' }}
          </BaseButton>
        </div>

        <div v-if="users.length" class="flex flex-wrap gap-2">
          <button
            v-for="u in users"
            :key="u.openid"
            type="button"
            class="flex items-center gap-2 border rounded-full py-1 pl-1 pr-3 text-left transition-colors"
            :class="selectedOpenid === u.openid
              ? 'border-[color-mix(in_srgb,var(--ui-blue)_40%,transparent)] bg-[var(--ui-blue-soft)]'
              : 'border-[var(--surface-border)] hover:border-[var(--surface-border)]'"
            @click="selectedOpenid = u.openid"
          >
            <img
              v-if="u.avatar"
              :src="u.avatar"
              alt=""
              class="h-7 w-7 shrink-0 rounded-full object-cover"
            >
            <span v-else class="h-7 w-7 flex shrink-0 items-center justify-center rounded-full bg-[var(--surface-3)] text-[var(--muted-text)]">
              <span class="i-carbon-user-avatar text-base" />
            </span>
            <span class="max-w-28 truncate text-sm text-[var(--theme-text)]">{{ u.nickname || shortOpenid(u.openid) }}</span>
            <span
              v-if="defaultOpenid === u.openid"
              class="rounded bg-[var(--ui-blue-soft)] px-1.5 py-0.5 text-[10px] text-[var(--ui-blue)]"
            >默认</span>
            <span
              role="button"
              tabindex="0"
              :title="`解绑 ${u.nickname || shortOpenid(u.openid)}`"
              class="i-carbon-trash-can text-sm text-[var(--muted-text)] hover:text-[var(--ui-danger)]"
              @click.stop="askDeleteUser(u.openid)"
            />
          </button>
        </div>
        <div v-else class="border border-[var(--surface-border)] rounded-lg border-dashed px-3 py-5 text-center text-sm text-[var(--muted-text)]">
          还没有绑定 QQ。点击「捕获我的 QQ」，再用要接收通知的 QQ 给机器人发一条消息。
        </div>

        <p v-if="capturing" class="mt-2 text-xs text-[var(--ui-blue)]">
          正在等待你的 QQ 给机器人发消息…请确保该 QQ 已加入机器人内部体验名单，并在机器人资料卡打开「允许主动消息」。
        </p>
        <p v-else-if="state.capture.busy" class="mt-2 text-xs text-[var(--ui-warning)]">
          其他用户正在绑定 QQ，请稍后再试。
        </p>

        <div v-if="selectedUser && users.length > 1 && selectedOpenid !== defaultOpenid" class="mt-2">
          <BaseButton variant="text" size="sm" @click="handleSetDefault(selectedUser.openid)">
            设为默认接收 QQ
          </BaseButton>
        </div>
      </div>

      <div v-if="selectedUser" class="mt-3 border border-[var(--surface-border)] rounded-lg p-3">
        <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 text-sm text-[var(--theme-text)]">
            <span class="font-bold">推送账号</span>
            <span class="text-[var(--muted-text)]">· {{ selectedUser.nickname || shortOpenid(selectedUser.openid) }}</span>
          </div>
        </div>
        <div v-if="accounts.length" class="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          <div
            v-for="acc in accounts"
            :key="acc.id"
            class="flex items-center gap-2 border border-[var(--surface-border)] rounded-lg px-2.5 py-1.5"
          >
            <img
              v-if="canShowAccountAvatar(acc)"
              :src="accountAvatar(acc)"
              :alt="acc.name || acc.id"
              class="h-7 w-7 shrink-0 rounded-full object-cover"
              @error="onAccountAvatarError(acc)"
            >
            <span v-else class="h-7 w-7 flex shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--muted-text)]">
              <span class="i-carbon-user text-base" />
            </span>
            <div class="min-w-0 flex-1">
              <div class="truncate text-sm text-[var(--theme-text)]">
                {{ acc.name || acc.nick || acc.id }}
              </div>
              <div class="flex items-center gap-1.5">
                <span
                  v-if="acc.platform"
                  class="rounded px-1 py-0.5 text-[10px] leading-tight font-medium"
                  :class="getPlatformClass(acc.platform)"
                >{{ getPlatformLabel(acc.platform) }}</span>
                <span class="truncate text-xs text-[var(--muted-text)]">{{ acc.uin || acc.id }}</span>
              </div>
            </div>
            <BaseSwitch
              :model-value="accountHasUser(acc.id, selectedUser.openid)"
              @update:model-value="toggleAccountUser(acc.id, selectedUser.openid, !!$event)"
            />
          </div>
        </div>
        <div v-else class="text-xs text-[var(--muted-text)]">
          暂无农场账号，请先在「账号管理」添加账号。
        </div>
        <p class="mt-2 text-xs text-[var(--muted-text)]">
          开启表示该账号的通知推送给此 QQ。未单独设置的账号默认推送给「默认」QQ；关闭后可选择不推送。
        </p>
      </div>

      <div class="mt-3 flex flex-wrap gap-2">
        <BaseButton variant="secondary" size="sm" :loading="testing" :disabled="!state.available || !selectedUser" @click="handleTest">
          测试通知
        </BaseButton>
        <BaseButton variant="primary" size="sm" :loading="saving" @click="handleSave">
          保存 QQ 机器人设置
        </BaseButton>
        <span v-if="dirty" class="self-center text-xs text-[var(--ui-warning)]">有未保存的账号开关修改</span>
      </div>

      <p class="mt-3 text-xs text-[var(--muted-text)] leading-relaxed">
        使用提示：先让管理员把你的 QQ 加入机器人内部体验名单，并在机器人资料卡打开「允许主动消息」。点击「捕获我的 QQ」后，用该 QQ 给机器人发送任意一条消息即可完成绑定。推送事件类型与机器人应用由管理员统一配置；你在「通知设置」里保存的推送渠道、通知类型仍可独立使用。
      </p>
    </template>

    <ConfirmModal
      :show="showDeleteConfirm"
      :loading="deletingUser"
      title="解除 QQ 绑定"
      :message="`确定要解除 ${users.find(u => u.openid === userToDelete)?.nickname || shortOpenid(userToDelete)} 的绑定吗？该 QQ 将不再接收你的账号通知。`"
      confirm-text="解绑"
      type="danger"
      @close="!deletingUser && (showDeleteConfirm = false)"
      @cancel="!deletingUser && (showDeleteConfirm = false)"
      @confirm="confirmDeleteUser"
    />
  </section>
</template>
