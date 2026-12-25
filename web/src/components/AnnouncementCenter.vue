<script setup lang="ts">
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import BaseTextarea from '@/components/ui/BaseTextarea.vue'
import { useAnnouncementStore } from '@/stores/announcement'
import { useToastStore } from '@/stores/toast'
import { useUserStore } from '@/stores/user'

const announcementStore = useAnnouncementStore()
const toast = useToastStore()
const userStore = useUserStore()

const showModal = ref(false)
const minimized = ref(false)
const publishing = ref(false)
const formError = ref('')
const formNotice = ref('')
const form = reactive({ title: '', content: '', loginPopup: false })
let pollTimer: ReturnType<typeof setInterval> | null = null

const isAdmin = computed(() => userStore.isAdmin)
const canPublish = computed(() => form.content.trim().length > 0 && !publishing.value)
const triggerHint = computed(() => announcementStore.hasUnread ? '查看公告（有新公告）' : '查看公告')

function formatTime(value?: number): string {
  if (!value)
    return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime()))
    return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

async function openModal() {
  formError.value = ''
  formNotice.value = ''
  minimized.value = false
  showModal.value = true
  await announcementStore.fetchAnnouncements()
  if (!announcementStore.error)
    announcementStore.markAllSeen()
}

function closeModal() {
  if (publishing.value)
    return
  showModal.value = false
  minimized.value = false
}

function minimizeModal() {
  if (publishing.value)
    return
  minimized.value = true
  showModal.value = false
}

function restoreModal() {
  minimized.value = false
  showModal.value = true
}

function onModalShowChange(value: boolean) {
  if (!value && !minimized.value)
    closeModal()
}

async function publish() {
  if (publishing.value)
    return
  formError.value = ''
  formNotice.value = ''
  const title = form.title.trim()
  const content = form.content.trim()
  if (!content) {
    formError.value = '请输入公告内容'
    return
  }
  publishing.value = true
  try {
    await announcementStore.publishAnnouncement({ title, content, loginPopup: form.loginPopup })
    form.title = ''
    form.content = ''
    form.loginPopup = false
    formNotice.value = '公告已发布'
    toast.success('公告已发布')
  }
  catch (cause: any) {
    formError.value = cause?.message || '发布公告失败，请稍后重试'
  }
  finally {
    publishing.value = false
  }
}

onMounted(() => {
  void announcementStore.fetchAnnouncements()
  pollTimer = setInterval(() => {
    if (document.visibilityState === 'visible' && !showModal.value)
      void announcementStore.fetchAnnouncements()
  }, 60_000)
})

onBeforeUnmount(() => {
  if (pollTimer)
    clearInterval(pollTimer)
})
</script>

<template>
  <div class="announcement-center">
    <button
      v-glide-tooltip="triggerHint"
      type="button"
      class="announcement-trigger"
      aria-label="查看公告"
      :aria-expanded="showModal"
      @click="openModal"
    >
      <span class="i-carbon-notification" aria-hidden="true" />
      <span v-if="announcementStore.hasUnread" class="announcement-trigger-dot" aria-hidden="true" />
    </button>

    <NModal
      :show="showModal"
      :mask-closable="!publishing"
      :close-on-esc="!publishing"
      @update:show="onModalShowChange"
    >
      <NCard
        class="announcement-card"
        title="公告"
        :bordered="false"
        :closable="!publishing"
        @close="closeModal"
      >
        <template #header-extra>
          <button
            type="button"
            class="announcement-minimize"
            aria-label="缩小公告"
            :disabled="publishing"
            @click="minimizeModal"
          >
            <span class="i-carbon-minimize" aria-hidden="true" />
            缩小
          </button>
        </template>
        <div class="announcement-body">
          <div v-if="!isAdmin" class="announcement-role-hint">
            历史公告记录 · 仅管理员可以发布公告
          </div>

          <section v-else class="announcement-composer" aria-label="发布公告">
            <div class="announcement-composer-head">
              <span class="i-carbon-send" aria-hidden="true" />
              <div>
                <p class="announcement-composer-title">
                  发布新公告
                </p>
                <p class="announcement-composer-subtitle">
                  发布后将进入历史公告，所有登录用户可见。
                </p>
              </div>
            </div>
            <BaseInput
              v-model="form.title"
              label="公告标题（选填）"
              placeholder="不填将显示为“系统公告”"
              :maxlength="100"
              :disabled="publishing"
              show-count
            />
            <BaseTextarea
              v-model="form.content"
              label="公告内容"
              placeholder="请输入公告内容…"
              :rows="4"
              :maxlength="5000"
              :disabled="publishing"
            />
            <div class="announcement-login-option">
              <div class="announcement-login-option-copy">
                <p class="announcement-login-option-title">
                  登录后弹窗提醒
                </p>
                <p class="announcement-login-option-desc">
                  开启后，用户登录进入界面时会自动弹出这条公告；用户可选择“今日不再提示”。
                </p>
              </div>
              <BaseSwitch v-model="form.loginPopup" :disabled="publishing" label="弹窗提醒" />
            </div>
            <div class="announcement-composer-footer">
              <span class="announcement-composer-count">{{ form.content.length }}/5000</span>
              <BaseButton variant="primary" size="sm" :loading="publishing" :disabled="!canPublish" @click="publish">
                发布公告
              </BaseButton>
            </div>
          </section>

          <p v-if="formNotice" class="announcement-feedback is-success" role="status">
            {{ formNotice }}
          </p>
          <p v-if="formError" class="announcement-feedback is-error" role="alert">
            {{ formError }}
          </p>

          <section class="announcement-history" aria-label="历史公告记录">
            <header class="announcement-history-head">
              <h3 class="announcement-history-title">
                历史公告
              </h3>
              <span v-if="announcementStore.loaded" class="announcement-history-count">
                {{ announcementStore.announcements.length }} 条
              </span>
            </header>

            <div v-if="announcementStore.loading && !announcementStore.announcements.length" class="announcement-state" role="status">
              <span class="announcement-state-icon i-svg-spinners-ring-resize" aria-hidden="true" />
              正在读取公告…
            </div>
            <div v-else-if="announcementStore.error && !announcementStore.announcements.length" class="announcement-state">
              <p>{{ announcementStore.error }}</p>
              <BaseButton variant="outline" size="sm" @click="announcementStore.fetchAnnouncements()">
                重新读取
              </BaseButton>
            </div>
            <div v-else-if="!announcementStore.announcements.length" class="announcement-state">
              暂无公告
            </div>

            <ul v-else class="announcement-list">
              <li v-for="(item, index) in announcementStore.announcements" :key="item.id" class="announcement-item">
                <div class="announcement-item-head">
                  <h4 class="announcement-item-title">
                    {{ item.title }}
                    <span v-if="index === 0" class="announcement-latest">最新</span>
                    <span v-if="item.loginPopup" class="announcement-login-flag">登录弹窗</span>
                  </h4>
                  <time v-if="item.createdAt" class="announcement-time" :datetime="new Date(item.createdAt).toISOString()">
                    {{ formatTime(item.createdAt) }}
                  </time>
                </div>
                <p class="announcement-content">
                  {{ item.content }}
                </p>
                <div class="announcement-meta">
                  {{ item.createdByName || '管理员' }} 发布
                </div>
              </li>
            </ul>

            <p v-if="announcementStore.error && announcementStore.announcements.length" class="announcement-feedback is-error" role="alert">
              刷新失败：{{ announcementStore.error }}
            </p>
          </section>
        </div>
      </NCard>
    </NModal>

    <Teleport to="body">
      <button
        v-if="minimized"
        type="button"
        class="announcement-restore"
        aria-label="展开公告"
        @click="restoreModal"
      >
        <span class="i-carbon-notification" aria-hidden="true" />
        <span>公告</span>
        <span v-if="announcementStore.hasUnread" class="announcement-restore-dot" aria-hidden="true" />
        <span class="i-carbon-maximize announcement-restore-icon" aria-hidden="true" />
      </button>
    </Teleport>
  </div>
</template>

<style scoped>
.announcement-center {
  display: inline-flex;
  flex: none;
}
.announcement-trigger {
  position: relative;
  display: inline-grid;
  place-items: center;
  width: 38px;
  height: 38px;
  flex: none;
  padding: 0;
  border: 0;
  border-radius: 999px;
  color: var(--muted-text);
  background: var(--surface-3);
  font-size: var(--text-title, 20px);
  transition:
    color 150ms,
    background 150ms;
}
.announcement-trigger:hover,
.announcement-trigger:focus-visible {
  color: var(--theme-primary);
  background: var(--surface-2);
}
.announcement-trigger:focus-visible {
  outline: 2px solid var(--theme-primary);
  outline-offset: 2px;
}
.announcement-trigger-dot {
  position: absolute;
  top: 7px;
  right: 7px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--ui-danger);
  box-shadow: 0 0 0 2px var(--surface-1);
}
.announcement-card {
  width: min(680px, calc(100vw - 32px));
  max-height: min(86vh, 760px);
  max-height: min(86dvh, 760px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-sizing: border-box;
}
.announcement-card > :deep(.n-card__header) {
  flex: none;
  align-items: center;
  gap: 8px;
}
.announcement-card > :deep(.n-card__content) {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-top: 8px;
}
.announcement-card :deep(.n-card-header__extra) {
  display: inline-flex;
  align-items: center;
}
.announcement-minimize {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--surface-border);
  border-radius: 999px;
  color: var(--muted-text);
  background: var(--surface-2);
  font-size: var(--text-caption, 12px);
  cursor: pointer;
  transition:
    color 150ms,
    border-color 150ms,
    background 150ms;
}
.announcement-minimize:hover:not(:disabled),
.announcement-minimize:focus-visible {
  color: var(--theme-primary);
  border-color: var(--theme-primary);
  background: var(--surface-1);
}
.announcement-minimize:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.announcement-login-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--surface-border);
  border-radius: 10px;
  background: var(--surface-1);
}
.announcement-login-option-copy {
  min-width: 0;
}
.announcement-login-option-title {
  margin: 0;
  color: var(--theme-text);
  font-size: var(--text-footnote, 13px);
  font-weight: 600;
}
.announcement-login-option-desc {
  margin: 3px 0 0;
  color: var(--muted-text);
  font-size: var(--text-caption, 12px);
  line-height: 1.5;
}
.announcement-login-option :deep(.base-switch) {
  flex: none;
}
.announcement-restore {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 1200;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 42px;
  padding: 0 14px;
  border: 1px solid var(--surface-border);
  border-radius: 999px;
  color: var(--theme-text);
  background: var(--surface-1);
  box-shadow: var(--surface-shadow);
  font-size: var(--text-footnote, 13px);
  font-weight: 600;
  cursor: pointer;
}
.announcement-restore:hover,
.announcement-restore:focus-visible {
  color: var(--theme-primary);
  border-color: var(--theme-primary);
}
.announcement-restore-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--ui-danger);
}
.announcement-restore-icon {
  color: var(--muted-text);
  font-size: 15px;
}
.announcement-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.announcement-role-hint {
  padding: 10px 12px;
  border: 1px solid var(--surface-border);
  border-radius: 10px;
  color: var(--muted-text);
  background: var(--surface-2);
  font-size: var(--text-footnote, 13px);
  line-height: 1.5;
}
.announcement-composer {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px;
  border: 1px solid var(--surface-border);
  border-radius: 12px;
  background: var(--surface-2);
}
.announcement-composer-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}
.announcement-composer-head > span {
  margin-top: 2px;
  color: var(--theme-primary);
  font-size: var(--text-title, 20px);
}
.announcement-composer-title {
  margin: 0;
  color: var(--theme-text);
  font-size: var(--text-subhead, 15px);
  font-weight: 650;
}
.announcement-composer-subtitle {
  margin: 2px 0 0;
  color: var(--muted-text);
  font-size: var(--text-caption, 12px);
  line-height: 1.5;
}
.announcement-composer-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.announcement-composer-count {
  color: var(--muted-text);
  font-size: var(--text-caption, 12px);
  font-variant-numeric: tabular-nums;
}
.announcement-feedback {
  margin: 0;
  padding: 8px 10px;
  border-radius: 8px;
  font-size: var(--text-footnote, 13px);
  line-height: 1.5;
}
.announcement-feedback.is-success {
  color: var(--theme-primary);
  background: color-mix(in srgb, var(--theme-primary) 12%, transparent);
}
.announcement-feedback.is-error {
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
}
.announcement-history {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.announcement-history-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.announcement-history-title {
  margin: 0;
  color: var(--theme-text);
  font-size: var(--text-subhead, 15px);
  font-weight: 650;
}
.announcement-history-count {
  color: var(--muted-text);
  font-size: var(--text-caption, 12px);
}
.announcement-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 110px;
  padding: 18px 12px;
  border: 1px dashed var(--surface-border-strong);
  border-radius: 12px;
  color: var(--muted-text);
  font-size: var(--text-footnote, 13px);
  text-align: center;
}
.announcement-state p {
  margin: 0;
}
.announcement-state-icon {
  font-size: var(--text-title, 20px);
}
.announcement-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.announcement-item {
  padding: 12px 14px;
  border: 1px solid var(--surface-border);
  border-radius: 12px;
  background: var(--surface-1);
}
.announcement-item-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}
.announcement-item-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: var(--theme-text);
  font-size: var(--text-subhead, 15px);
  font-weight: 650;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.announcement-latest {
  padding: 1px 5px;
  border-radius: 4px;
  color: var(--theme-primary);
  background: color-mix(in srgb, var(--theme-primary) 14%, transparent);
  font-size: var(--text-caption, 12px);
  font-weight: 500;
}
.announcement-login-flag {
  padding: 1px 5px;
  border-radius: 4px;
  color: var(--ui-warning, #b07a32);
  background: var(--ui-warning-soft, #fbf2e3);
  font-size: var(--text-caption, 12px);
  font-weight: 500;
}
.announcement-time {
  flex: none;
  color: var(--muted-text);
  font-size: var(--text-caption, 12px);
  font-variant-numeric: tabular-nums;
  line-height: 1.6;
  white-space: nowrap;
}
.announcement-content {
  margin: 8px 0 0;
  color: var(--theme-text);
  font-size: var(--text-footnote, 13px);
  line-height: 1.7;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.announcement-meta {
  margin-top: 8px;
  color: var(--muted-text);
  font-size: var(--text-caption, 12px);
}
@media (max-width: 1023px) {
  .announcement-restore {
    right: 12px;
    bottom: calc(76px + env(safe-area-inset-bottom, 0px));
  }
}
@media (max-width: 639px) {
  .announcement-trigger {
    width: 36px;
    height: 36px;
  }
  .announcement-item-head {
    flex-direction: column;
    gap: 4px;
  }
  .announcement-login-option {
    align-items: flex-start;
    flex-direction: column;
  }
}
</style>
