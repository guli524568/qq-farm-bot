<script setup lang="ts">
import type { ActivityDirectoryItemDto } from '@/stores/activity-center'
import { computed, onUnmounted, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import ActivityShell from '@/components/activity/ActivityShell.vue'
import { useAccountStore } from '@/stores/account'
import { createRequestGuard } from '@/utils/request-guard'

interface ShowcaseItem {
  id: string
  name: string
  count: string | null
  desc?: string
  image?: string
  owned?: boolean
}

interface ActivityGoods {
  goodsId: string
  name?: string
  item?: { name?: string, image?: string }
  cost?: { name?: string, count?: string, image?: string }
  owned?: boolean
}

interface ActivityRules {
  title?: string
  paragraphs?: string[]
}

interface ActivityNode {
  id?: string
  name?: string
  startTime?: number
  endTime?: number
  rules?: ActivityRules
  goods?: ActivityGoods[]
  children?: ActivityNode[]
}

const props = withDefaults(defineProps<{
  activity: ActivityDirectoryItemDto
  icon?: string
  space?: 'farm' | 'ranch'
}>(), {
  icon: '',
  space: 'farm',
})

const emit = defineEmits<{ back: [] }>()

const accountStore = useAccountStore()
const loading = ref(false)
const error = ref('')
const detail = ref<ActivityNode | null>(null)
const detailGuard = createRequestGuard({ accountId: () => accountStore.currentAccountId })

const dateTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

function formatSec(sec: number | null | undefined) {
  const n = Number(sec || 0)
  if (!Number.isFinite(n) || n <= 0)
    return ''
  return dateTimeFormatter.format(n * 1000)
}

function formatMs(ms: number | null | undefined) {
  const n = Number(ms || 0)
  if (!Number.isFinite(n) || n <= 0)
    return ''
  return dateTimeFormatter.format(n)
}

const backLabel = computed(() => props.space === 'ranch' ? '返回牧场活动' : '返回农场活动')
const title = computed(() => detail.value?.name || props.activity.name || `活动 ${props.activity.id}`)
const subtitle = computed(() => {
  const parts: string[] = [`编号 ${props.activity.id}`, '只读详情']
  const endSec = Number(detail.value?.endTime || 0)
  if (endSec > 0)
    parts.push(`结束 ${formatSec(endSec)}`)
  else if (props.activity.endTime)
    parts.push(`结束 ${formatMs(props.activity.endTime)}`)
  return parts.join(' · ')
})

const childNames = computed(() => (Array.isArray(detail.value?.children) ? detail.value.children : [])
  .map(child => String(child?.name || '').trim())
  .filter(Boolean))

const allGoods = computed(() => {
  const own = Array.isArray(detail.value?.goods) ? detail.value.goods : []
  const childGoods = (Array.isArray(detail.value?.children) ? detail.value.children : [])
    .flatMap(child => Array.isArray(child?.goods) ? child.goods : [])
  return [...own, ...childGoods]
})

const allRules = computed(() => {
  const list: Array<{ title: string, paragraphs: string[] }> = []
  if (detail.value?.rules?.paragraphs?.length)
    list.push({ title: detail.value.rules.title || '', paragraphs: detail.value.rules.paragraphs })
  for (const child of (Array.isArray(detail.value?.children) ? detail.value.children : [])) {
    if (child?.rules?.paragraphs?.length)
      list.push({ title: child.rules.title || child.name || '', paragraphs: child.rules.paragraphs })
  }
  return list
})

const showcaseItems = computed<ShowcaseItem[]>(() => Array.isArray((detail.value as any)?.showcaseItems) ? (detail.value as any).showcaseItems : [])
const ownedShowcaseCount = computed(() => showcaseItems.value.filter(item => item.owned).length)

async function load() {
  const accountId = String(accountStore.currentAccountId || '')
  const groupId = String(props.activity.id || '').trim()
  const ticket = detailGuard.next(accountId)
  error.value = ''
  if (!accountId || !groupId) {
    detailGuard.invalidate()
    detail.value = null
    loading.value = false
    return
  }
  loading.value = true
  try {
    const { data } = await api.get('/api/activity-center/group', {
      params: { groupId, scene: props.space === 'ranch' ? 2 : 1 },
      headers: { 'x-account-id': accountId },
      skipErrorToast: true,
    } as any)
    if (detailGuard.isStale(ticket))
      return
    if (!data?.ok)
      throw new Error(getApiErrorMessage(data, '读取活动详情失败'))
    detail.value = data.data || null
  }
  catch (cause) {
    if (!detailGuard.isStale(ticket)) {
      detail.value = null
      error.value = getApiErrorMessage(cause, '读取活动详情失败')
    }
  }
  finally {
    if (!detailGuard.isStale(ticket))
      loading.value = false
  }
}

watch(() => [accountStore.currentAccountId, props.activity.id, props.space], () => {
  void load()
}, { immediate: true })
onUnmounted(() => detailGuard.invalidate())
</script>

<template>
  <ActivityShell theme="day">
    <div class="activity-group-detail">
      <header class="activity-group-detail__head">
        <button type="button" class="activity-group-detail__back" :aria-label="backLabel" :title="backLabel" @click="emit('back')">
          <span />
        </button>
        <div class="activity-group-detail__title">
          <div class="activity-group-detail__title-line">
            <img v-if="icon" :src="icon" alt="" width="28" height="28">
            <h1>{{ title }}</h1>
            <span class="activity-group-detail__badge">只读</span>
          </div>
          <p>{{ subtitle }}</p>
        </div>
        <button type="button" class="activity-group-detail__refresh" :disabled="loading || !accountStore.currentAccountId" @click="load">
          {{ loading ? '刷新中…' : '刷新' }}
        </button>
      </header>

      <main class="activity-group-detail__body">
        <div v-if="!accountStore.currentAccountId" class="activity-group-detail__state">
          请先选择账号
        </div>
        <div v-else-if="loading && !detail" class="activity-group-detail__state">
          正在读取活动详情…
        </div>
        <div v-else-if="error && !detail" class="activity-group-detail__state activity-group-detail__state--error">
          <span>{{ error }}</span>
          <button type="button" @click="load">
            重试
          </button>
        </div>

        <template v-else>
          <div class="activity-group-detail__notice" role="note">
            <span class="i-carbon-information" aria-hidden="true" />
            <span>当前新活动尚未开放写入协议，本页为只读适配：展示活动规则、奖励、兑换清单与当前持有量，不会执行领取或抽奖。</span>
          </div>

          <div v-if="childNames.length" class="activity-group-detail__children">
            <span>包含子活动</span>
            <span v-for="name in childNames" :key="name" class="activity-group-detail__chip">{{ name }}</span>
          </div>

          <section v-if="showcaseItems.length" class="detail-section" aria-label="本期奖励与持有情况">
            <header class="detail-section__head">
              <div>
                <h3>本期奖励与道具</h3>
                <p>已持有 {{ ownedShowcaseCount }} / {{ showcaseItems.length }} 项</p>
              </div>
            </header>
            <div class="detail-grid">
              <div v-for="item in showcaseItems" :key="item.id" class="detail-card" :class="{ 'is-owned': item.owned }">
                <div class="detail-card__thumb">
                  <img v-if="item.image" :src="item.image" alt="" width="38" height="38" loading="lazy">
                  <span v-else class="i-carbon-gift" aria-hidden="true" />
                </div>
                <div class="detail-card__body">
                  <div class="detail-card__name">
                    <strong>{{ item.name }}</strong>
                    <span class="detail-card__badge" :class="{ 'is-owned': item.owned }">
                      {{ item.count === null ? '未同步' : (item.owned ? `持有 ×${item.count}` : '未持有') }}
                    </span>
                  </div>
                  <p v-if="item.desc" class="detail-card__desc">{{ item.desc }}</p>
                </div>
              </div>
            </div>
          </section>

          <section v-if="allGoods.length" class="detail-section" aria-label="活动兑换清单">
            <header class="detail-section__head">
              <div>
                <h3>活动兑换清单</h3>
                <p>共 {{ allGoods.length }} 件活动商品</p>
              </div>
            </header>
            <div class="detail-grid">
              <div v-for="(goods, index) in allGoods" :key="goods.goodsId || index" class="detail-card" :class="{ 'is-owned': goods.owned }">
                <div class="detail-card__thumb">
                  <img v-if="goods.item?.image" :src="goods.item.image" alt="" width="38" height="38" loading="lazy">
                  <span v-else class="i-carbon-shopping-bag" aria-hidden="true" />
                </div>
                <div class="detail-card__body">
                  <div class="detail-card__name">
                    <strong>{{ goods.name || goods.item?.name || '活动商品' }}</strong>
                    <span v-if="goods.owned" class="detail-card__badge is-owned">已拥有</span>
                  </div>
                  <p v-if="goods.cost?.name" class="detail-card__desc">
                    消耗 {{ goods.cost.name }} ×{{ goods.cost.count }}
                  </p>
                </div>
              </div>
            </div>
          </section>

          <section v-if="allRules.length" class="detail-section" aria-label="活动规则">
            <header class="detail-section__head">
              <h3>活动说明</h3>
            </header>
            <div class="detail-rules">
              <div v-for="(block, idx) in allRules" :key="idx" class="detail-rules__block">
                <h4 v-if="block.title">
                  {{ block.title }}
                </h4>
                <p v-for="(line, li) in block.paragraphs" :key="li">
                  {{ line }}
                </p>
              </div>
            </div>
          </section>

          <p v-if="!loading && !showcaseItems.length && !allGoods.length && !allRules.length" class="activity-group-detail__empty">
            当前活动暂无可展示内容。
          </p>
        </template>
      </main>
    </div>
  </ActivityShell>
</template>

<style scoped>
.activity-group-detail {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--ui-bg-soft);
  background: color-mix(in srgb, var(--ui-bg-soft) 62%, var(--ui-surface-solid));
}

.activity-group-detail__head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 18px 10px;
  flex: none;
}

.activity-group-detail__back {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  flex: none;
  border: 1px solid var(--ui-border);
  border-radius: 9px;
  background: var(--ui-surface-solid);
  cursor: pointer;
}

.activity-group-detail__back span {
  width: 8px;
  height: 8px;
  margin-left: 3px;
  border-left: 1.6px solid var(--ui-ink);
  border-bottom: 1.6px solid var(--ui-ink);
  transform: rotate(45deg);
}

.activity-group-detail__back:hover {
  border-color: var(--ui-border-strong);
}

.activity-group-detail__title {
  flex: 1;
  min-width: 0;
}

.activity-group-detail__title-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.activity-group-detail__title-line img {
  flex: none;
  border-radius: 7px;
  object-fit: contain;
}

.activity-group-detail__title h1 {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 17px;
  font-weight: 700;
  color: var(--ui-ink);
}

.activity-group-detail__badge {
  flex: none;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--ui-warning-soft);
  color: var(--ui-warning);
  font-size: 10.5px;
  font-weight: 600;
}

.activity-group-detail__title p {
  margin: 2px 0 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  color: var(--ui-muted);
}

.activity-group-detail__refresh {
  padding: 6px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 11.5px;
  color: var(--ui-muted);
  background: var(--ui-surface-solid);
  cursor: pointer;
}

.activity-group-detail__refresh:hover:not(:disabled) {
  color: var(--ui-ink);
  border-color: var(--ui-border-strong);
}

.activity-group-detail__refresh:disabled {
  opacity: 0.6;
  cursor: default;
}

.activity-group-detail__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 4px 18px 22px;
}

.activity-group-detail__state {
  display: flex;
  min-height: 220px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  font-size: 12.5px;
  color: var(--ui-muted);
}

.activity-group-detail__state--error {
  color: var(--ui-danger);
}

.activity-group-detail__state button {
  padding: 6px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  color: var(--ui-ink);
  background: var(--ui-surface-solid);
  cursor: pointer;
}

.activity-group-detail__notice {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin: 4px 0 12px;
  padding: 9px 11px;
  border: 1px solid color-mix(in srgb, var(--ui-warning) 22%, var(--ui-border));
  border-radius: 10px;
  color: var(--ui-muted);
  background: var(--ui-warning-soft);
  font-size: 12px;
  line-height: 1.55;
}

.activity-group-detail__notice > :first-child {
  flex: none;
  margin-top: 1px;
  font-size: 14px;
  color: var(--ui-warning);
}

.activity-group-detail__children {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-bottom: 12px;
  color: var(--ui-muted);
  font-size: 12px;
}

.activity-group-detail__chip {
  padding: 2px 8px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  color: var(--ui-ink);
  background: var(--ui-surface-solid);
}

.detail-section {
  margin: 0 0 14px;
  padding: 14px;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  background: var(--ui-surface-solid);
}

.detail-section__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 10px;
}

.detail-section__head h3 {
  margin: 0;
  font-size: 13.5px;
  font-weight: 650;
  color: var(--ui-ink);
}

.detail-section__head p {
  margin: 3px 0 0;
  font-size: 11.5px;
  color: var(--ui-muted);
}

.detail-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(260px, 100%), 1fr));
  gap: 9px;
}

.detail-card {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px;
  border: 1px solid var(--ui-border);
  border-radius: 11px;
  background: var(--ui-bg-soft);
  min-width: 0;
}

.detail-card.is-owned {
  border-color: color-mix(in srgb, var(--ui-primary) 35%, var(--ui-border));
  background: color-mix(in srgb, var(--ui-primary-soft) 35%, var(--ui-bg-soft));
}

.detail-card__thumb {
  width: 42px;
  height: 42px;
  flex: none;
  display: grid;
  place-items: center;
  border: 1px solid var(--ui-border);
  border-radius: 9px;
  background: var(--ui-surface-solid);
  overflow: hidden;
  color: var(--ui-muted);
  font-size: 18px;
}

.detail-card__thumb img {
  width: 36px;
  height: 36px;
  object-fit: contain;
}

.detail-card__body {
  min-width: 0;
  flex: 1;
}

.detail-card__name {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.detail-card__name strong {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  color: var(--ui-ink);
}

.detail-card__badge {
  flex: none;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  font-size: 10.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.detail-card__badge.is-owned {
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
}

.detail-card__desc {
  margin: 4px 0 0;
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--ui-muted);
}

.detail-rules {
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.detail-rules__block h4 {
  margin: 0 0 4px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ui-ink);
}

.detail-rules__block p {
  margin: 0 0 4px;
  font-size: 12px;
  line-height: 1.65;
  color: var(--ui-muted);
  white-space: pre-wrap;
}

.activity-group-detail__empty {
  margin: 24px 0;
  text-align: center;
  font-size: 12.5px;
  color: var(--ui-muted);
}

@media (max-width: 640px) {
  .activity-group-detail__head {
    align-items: flex-start;
    padding: 10px 12px 8px;
    gap: 8px;
  }

  .activity-group-detail__body {
    padding: 4px 12px 18px;
  }

  .activity-group-detail__refresh {
    padding: 5px 10px;
  }

  .detail-section {
    padding: 12px;
  }
}
</style>
