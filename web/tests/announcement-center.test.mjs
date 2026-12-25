import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = relative => readFileSync(new URL(relative, import.meta.url), 'utf8')
const center = read('../src/components/AnnouncementCenter.vue')
const store = read('../src/stores/announcement.ts')
const layout = read('../src/layouts/DefaultLayout.vue')
const topMenu = read('../src/components/TopAccountMenu.vue')

test('右上角头像旁挂载公告按钮（桌面端与移动端）', () => {
  assert.match(layout, /import AnnouncementCenter from '@\/components\/AnnouncementCenter\.vue'/)
  assert.equal((layout.match(/<AnnouncementCenter\s*\/>/g) || []).length, 2, '桌面与移动端账号区各有一个公告按钮')
  assert.match(layout, /<AnnouncementCenter\s*\/>\s*<TopAccountMenu\s*\/>/, '公告按钮必须紧挨头像账号菜单')
  assert.match(center, /class="announcement-trigger"/)
  assert.match(center, /aria-label="查看公告"/)
  assert.match(center, /i-carbon-notification/)
})

test('公告弹窗展示历史公告，仅管理员看到并调用发布入口', () => {
  assert.match(center, /const isAdmin = computed\(\(\) => userStore\.isAdmin\)/)
  assert.match(center, /<section v-else class="announcement-composer" aria-label="发布公告">/)
  assert.match(center, /历史公告记录 · 仅管理员可以发布公告/, '非管理员明确提示只读')
  assert.match(center, /aria-label="历史公告记录"/)
  assert.match(center, /v-for="\(item, index\) in announcementStore\.announcements"/)
  assert.match(center, /store\.publishAnnouncement|announcementStore\.publishAnnouncement/)
  assert.match(center, /:loading="publishing"/)
})

test('公告 store 走真实接口并区分最新公告未读状态', () => {
  assert.match(store, /api\.get\('\/api\/announcements'/)
  assert.match(store, /api\.post\('\/api\/announcements'/)
  assert.match(store, /const hasUnread = computed\(\(\) => latestAt\.value > Number\(lastSeenAt\.value \|\| 0\)\)/)
  assert.match(store, /function markAllSeen\(\)/)
})

test('右上角优先显示管理员登录账号：头像与下拉顶部均展示登录身份', () => {
  assert.match(topMenu, /useUserStore/)
  assert.match(topMenu, /const showLoginIdentity = computed\(\(\) => userStore\.isAdmin && loginAccountName\.value !== '未登录'\)/)
  assert.match(topMenu, /v-if="showLoginIdentity"[^>]*class="account-avatar-initial account-avatar-initial--admin"/)
  assert.match(topMenu, /class="account-menu-login account-menu-stagger"/)
  assert.match(topMenu, /管理员登录账号/)
  assert.match(topMenu, /管理员：\$\{loginAccountName\.value\}/)
  // 保留原有账号菜单交互与测试依赖的无障碍标签
  assert.match(topMenu, /aria-label="选择和管理账号"/)
})
