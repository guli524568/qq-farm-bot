<script setup lang="ts">
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'
import { computed, onMounted, ref } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAnnouncementStore } from '@/stores/announcement'
import { useUserStore } from '@/stores/user'

const announcementStore = useAnnouncementStore()
const userStore = useUserStore()

const showPopup = ref(false)
const popup = computed(() => announcementStore.latestLoginPopup)
let closedThisSession = false

function formatTime(value?: number): string {
  if (!value)
    return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime()))
    return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function maybeShowLoginPopup() {
  if (!userStore.isLoggedIn || closedThisSession || !popup.value)
    return
  if (announcementStore.isLoginPopupMutedToday())
    return
  showPopup.value = true
}

function acknowledge() {
  closedThisSession = true
  showPopup.value = false
}

function muteToday() {
  announcementStore.muteLoginPopupToday()
  closedThisSession = true
  showPopup.value = false
}

function onModalShowChange(value: boolean) {
  if (!value)
    acknowledge()
}

onMounted(async () => {
  await announcementStore.fetchAnnouncements()
  maybeShowLoginPopup()
})
</script>

<template>
  <NModal
    :show="showPopup"
    :mask-closable="true"
    :close-on-esc="true"
    @update:show="onModalShowChange"
  >
    <NCard
      class="announcement-login-card"
      title="公告提醒"
      :bordered="false"
      closable
      @close="acknowledge"
    >
      <div v-if="popup" class="announcement-login-body">
        <div class="announcement-login-head">
          <div class="announcement-login-badges">
            <span class="announcement-login-badge">公告</span>
            <span v-if="popup.loginPopup" class="announcement-login-badge is-login">登录提醒</span>
          </div>
          <time v-if="popup.createdAt" class="announcement-login-time" :datetime="new Date(popup.createdAt).toISOString()">
            {{ formatTime(popup.createdAt) }}
          </time>
        </div>
        <h3 class="announcement-login-title">
          {{ popup.title }}
        </h3>
        <div class="announcement-login-content">
          {{ popup.content }}
        </div>
        <div class="announcement-login-meta">
          {{ popup.createdByName || '管理员' }} 发布
        </div>
        <footer class="announcement-login-footer">
          <BaseButton variant="outline" size="sm" @click="muteToday">
            今日不再提示
          </BaseButton>
          <BaseButton variant="primary" size="sm" @click="acknowledge">
            我知道了
          </BaseButton>
        </footer>
      </div>
    </NCard>
  </NModal>
</template>

<style scoped>
.announcement-login-card {
  width: min(560px, calc(100vw - 32px));
  max-height: min(80vh, 640px);
  max-height: min(80dvh, 640px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-sizing: border-box;
}
.announcement-login-card > :deep(.n-card-header) {
  flex: none;
}
.announcement-login-card > :deep(.n-card-content) {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
}
.announcement-login-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.announcement-login-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.announcement-login-badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.announcement-login-badge {
  padding: 2px 7px;
  border-radius: 999px;
  color: var(--theme-primary);
  background: color-mix(in srgb, var(--theme-primary) 12%, transparent);
  font-size: var(--text-caption, 12px);
  font-weight: 600;
}
.announcement-login-badge.is-login {
  color: var(--ui-warning, #b07a32);
  background: var(--ui-warning-soft, #fbf2e3);
}
.announcement-login-time {
  flex: none;
  color: var(--muted-text);
  font-size: var(--text-caption, 12px);
  font-variant-numeric: tabular-nums;
}
.announcement-login-title {
  margin: 0;
  color: var(--theme-text);
  font-size: var(--text-headline, 17px);
  font-weight: 700;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.announcement-login-content {
  color: var(--theme-text);
  font-size: var(--text-footnote, 14px);
  line-height: 1.75;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.announcement-login-meta {
  color: var(--muted-text);
  font-size: var(--text-caption, 12px);
}
.announcement-login-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--surface-border);
}
@media (max-width: 639px) {
  .announcement-login-head {
    align-items: flex-start;
    flex-direction: column;
    gap: 6px;
  }
}
</style>
