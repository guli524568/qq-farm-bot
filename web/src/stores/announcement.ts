import { useStorage } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'

export interface Announcement {
  id: string
  title: string
  content: string
  createdAt: number
  createdBy?: string
  createdByName?: string
}

function normalizeList(raw: unknown): Announcement[] {
  const rows = Array.isArray(raw)
    ? raw
    : (raw && typeof raw === 'object' && Array.isArray((raw as any).announcements) ? (raw as any).announcements : [])
  return (rows as any[])
    .filter((row: any) => row && typeof row.id === 'string' && typeof row.content === 'string')
    .map((row: any): Announcement => ({
      id: String(row.id),
      title: String(row.title || '').trim() || '系统公告',
      content: String(row.content || ''),
      createdAt: Number(row.createdAt) || 0,
      createdBy: String(row.createdBy || ''),
      createdByName: String(row.createdByName || ''),
    }))
    .sort((a: Announcement, b: Announcement) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
}

export const useAnnouncementStore = defineStore('announcement', () => {
  const announcements = ref<Announcement[]>([])
  const loading = ref(false)
  const loaded = ref(false)
  const error = ref('')
  const lastSeenAt = useStorage<number>('announcement_last_seen_at', 0)

  const latestAt = computed(() => announcements.value[0]?.createdAt || 0)
  const hasUnread = computed(() => latestAt.value > Number(lastSeenAt.value || 0))

  async function fetchAnnouncements() {
    if (loading.value)
      return
    loading.value = true
    error.value = ''
    try {
      const res = await api.get('/api/announcements', { errorFeedback: 'consumer' })
      if (res.data?.ok) {
        announcements.value = normalizeList(res.data.data)
        loaded.value = true
      }
      else {
        error.value = getApiErrorMessage(res.data, '读取公告失败')
      }
    }
    catch (cause) {
      error.value = getApiErrorMessage(cause, '读取公告失败')
    }
    finally {
      loading.value = false
    }
  }

  async function publishAnnouncement(payload: { title: string, content: string }) {
    const res = await api.post('/api/announcements', payload, { errorFeedback: 'consumer' })
    if (!res.data?.ok)
      throw new Error(getApiErrorMessage(res.data, '发布公告失败'))
    const created = normalizeList([res.data.data])[0]
    if (!created)
      throw new Error('发布公告失败')
    announcements.value = [created, ...announcements.value.filter(item => item.id !== created.id)]
    loaded.value = true
    markAllSeen()
    return created
  }

  function markAllSeen() {
    lastSeenAt.value = Math.max(Date.now(), latestAt.value)
  }

  return {
    announcements,
    loading,
    loaded,
    error,
    lastSeenAt,
    hasUnread,
    fetchAnnouncements,
    publishAnnouncement,
    markAllSeen,
  }
})
