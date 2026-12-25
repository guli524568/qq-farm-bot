<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ActivityHeader from '@/components/activity/ActivityCenterHeader.vue'
import FestivalSignInPanel from '@/components/activity/FestivalSignInPanel.vue'
import { resolveActivityGameplay } from '@/components/activity/gameplays'
import GameUpdatePanel from '@/components/activity/GameUpdatePanel.vue'
import PetTravelPanel from '@/components/activity/PetTravelPanel.vue'
import QingmeiActivityPanel from '@/components/activity/QingmeiActivityPanel.vue'
import { useAccountStore } from '@/stores/account'
import { useActivityStore } from '@/stores/activity'
import { useActivityCenterStore } from '@/stores/activity-center'
import { useStatusStore } from '@/stores/status'
import WinterWishPage from './activity-center/WinterWishPage.vue'

const accountStore = useAccountStore()
const activityStore = useActivityStore()
const activityCenterStore = useActivityCenterStore()
const statusStore = useStatusStore()
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const { activities: directoryActivities, serverClockOffset } = storeToRefs(activityCenterStore)
const travelPanel = ref<InstanceType<typeof PetTravelPanel> | null>(null)
const plumPanel = ref<InstanceType<typeof QingmeiActivityPanel> | null>(null)
const plumSeason = ref(false)
const showWinterWish = ref(false)
const winterWishActivity = computed(() => {
  const now = Date.now() + serverClockOffset.value
  return directoryActivities.value.find((activity) => {
    if (resolveActivityGameplay(activity)?.module.key !== 'winterwish')
      return false
    const endTime = Number(activity.endTime || 0)
    return !endTime || now < endTime
  }) || null
})
let boundaryTimer: ReturnType<typeof setTimeout> | undefined
function updatePlumSeason() {
  const now = Date.now()
  const start = 1797573600000
  const end = 1798214400000
  plumSeason.value = now >= start && now < end
  if (now >= end)
    return
  const nextMidnight = Math.floor((now + 28800000) / 86400000 + 1) * 86400000 - 28800000
  const next = now < start ? start : Math.min(end, nextMidnight)
  boundaryTimer = setTimeout(() => {
    updatePlumSeason()
    if (plumSeason.value)
      void plumPanel.value?.refresh()
  }, Math.min(next - now, 86400000))
}
function refreshDirectory() {
  const accountId = String(currentAccountId.value || '')
  if (accountId)
    void activityCenterStore.refresh(accountId)
}
updatePlumSeason()
onMounted(refreshDirectory)
onBeforeUnmount(() => clearTimeout(boundaryTimer))
function refreshActivities() {
  void plumPanel.value?.refresh()
  void travelPanel.value?.refresh()
  refreshDirectory()
}
onBeforeUnmount(() => activityStore.cancelActivityReads())
watch(currentAccountId, () => {
  activityStore.clearActivityData()
  showWinterWish.value = false
}, { flush: 'sync' })
watch(currentAccountId, () => refreshDirectory())
</script>

<template>
  <WinterWishPage v-if="showWinterWish" @back="showWinterWish = false" />
  <section v-else class="activity-page space-y-4">
    <ActivityHeader
      :account-name="currentAccount?.name"
      :busy="travelPanel?.busy"
      :disabled="!currentAccountId"
      @refresh="refreshActivities"
    />
    <div v-if="!currentAccountId" class="rounded-lg bg-white p-10 text-center text-sm text-gray-500 shadow dark:bg-gray-800">
      请先选择账号，再查看活动数据。
    </div>
    <template v-else>
      <nav class="activity-nav" aria-label="活动快速导航">
        <a href="#pet-travel"><span class="i-fas-paw mr-1.5 text-amber-600" />宠物游历</a>
        <a v-if="winterWishActivity" href="#winter-wish" @click.prevent="showWinterWish = true">
          <img class="activity-nav__icon" src="/activity-assets/snow-hearth/icon.png" alt="">雪乡围炉
        </a>
        <a v-if="plumSeason" href="#qingmei">琼酿换万金（黑布林）</a>
        <a href="#festival-sign-in">节日签到与节令日历</a>
      </nav>
      <section v-if="winterWishActivity" id="winter-wish" class="winter-wish-entry">
        <div class="winter-wish-entry__main">
          <span class="winter-wish-entry__tag">限时活动</span>
          <div class="winter-wish-entry__title">
            <img src="/activity-assets/snow-hearth/icon.png" alt="">
            <div>
              <h2>{{ winterWishActivity.name || '雪乡围炉' }}</h2>
              <p>雪乡祈愿、兑换商店与有福同享</p>
            </div>
          </div>
        </div>
        <button type="button" class="winter-wish-entry__btn" @click="showWinterWish = true">
          进入活动 <span class="i-carbon-arrow-right" />
        </button>
      </section>
      <PetTravelPanel :key="`travel-${currentAccountId}`" ref="travelPanel" :account-id="String(currentAccountId)" />
      <QingmeiActivityPanel
        v-if="plumSeason" ref="plumPanel" :key="`qingmei-${currentAccountId}`" :account-id="String(currentAccountId)"
        :receipt-at="statusStore.statusAccountId === String(currentAccountId) ? statusStore.status?.qingmeiReceiptAt : undefined"
        :harvest-at="statusStore.statusAccountId === String(currentAccountId) ? statusStore.status?.qingmeiHarvestAt : undefined"
      />
      <GameUpdatePanel :key="`update-${currentAccountId}`" :open-guard-dog="$route?.query.panel === 'dog'" :account-id="String(currentAccountId || '')" />
      <FestivalSignInPanel :key="`festival-${currentAccountId}`" :account-id="String(currentAccountId)" />
    </template>
  </section>
</template>

<style scoped>
.activity-page {
  min-width: 0;
}
.activity-nav {
  display: flex;
  flex-wrap: wrap;
  gap: 9px;
}
.activity-nav a {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 8px 12px;
  border: 1px solid var(--surface-border, #dbe3ec);
  border-radius: 9px;
  color: inherit;
  background: var(--surface-1, #fff);
  font-size: 13px;
}
.activity-nav__icon {
  width: 18px;
  height: 18px;
  margin-right: 6px;
  object-fit: contain;
}
.winter-wish-entry {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 16px 18px;
  border: 1px solid #f0dfc8;
  border-radius: 14px;
  background: linear-gradient(135deg, #fff9ef 0%, #f4f8ff 100%);
  box-shadow: 0 8px 22px rgba(155, 118, 72, 0.08);
}
.winter-wish-entry__main {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}
.winter-wish-entry__tag {
  flex: none;
  padding: 4px 9px;
  border-radius: 999px;
  color: #9a5a20;
  background: #ffe7c7;
  font-size: 12px;
  font-weight: 600;
}
.winter-wish-entry__title {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.winter-wish-entry__title img {
  width: 44px;
  height: 44px;
  flex: none;
  object-fit: contain;
}
.winter-wish-entry__title h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  color: #3f2d1c;
}
.winter-wish-entry__title p {
  margin: 3px 0 0;
  font-size: 13px;
  color: #8c7760;
}
.winter-wish-entry__btn {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 40px;
  padding: 0 16px;
  border: 0;
  border-radius: 10px;
  color: #fff;
  background: linear-gradient(135deg, #e69c3e, #d97a2c);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
@media (max-width: 720px) {
  .winter-wish-entry {
    align-items: stretch;
    flex-direction: column;
  }
  .winter-wish-entry__btn {
    justify-content: center;
  }
}
.activity-page :deep(button) {
  min-height: 44px;
}
.activity-page .text-xs {
  overflow-wrap: anywhere;
}
</style>
