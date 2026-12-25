import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = relative => readFileSync(new URL(relative, import.meta.url), 'utf8')
const center = read('../src/components/AnnouncementCenter.vue')
const loginPopup = read('../src/components/LoginAnnouncementPopup.vue')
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

test('公告弹窗展示历史公告，仅管理员看到并调用发布与删除入口', () => {
  assert.match(center, /const isAdmin = computed\(\(\) => userStore\.isAdmin\)/)
  assert.match(center, /<section v-else class="announcement-composer" aria-label="发布公告">/)
  assert.match(center, /历史公告记录 · 仅管理员可以发布和删除公告/, '非管理员明确提示只读')
  assert.match(center, /aria-label="历史公告记录"/)
  assert.match(center, /v-for="\(item, index\) in announcementStore\.announcements"/)
  assert.match(center, /store\.publishAnnouncement|announcementStore\.publishAnnouncement/)
  assert.match(center, /:loading="publishing"/)
})

test('管理员可删除历史公告：二次确认、删除中禁用关闭并调用删除接口', () => {
  assert.match(store, /async function deleteAnnouncement\(id: string\)/)
  assert.match(store, /api\.delete\(`\/api\/announcements\/\$\{encodeURIComponent\(targetId\)\}`/)
  assert.match(store, /announcements\.value = announcements\.value\.filter\(item => item\.id !== targetId\)/)
  assert.match(store, /deleteAnnouncement,/)
  assert.match(center, /const pendingDeleteId = ref\(''\)/)
  assert.match(center, /const deletingId = ref\(''\)/)
  assert.match(center, /function askDeleteAnnouncement\(id: string\)/)
  assert.match(center, /function cancelDeleteAnnouncement\(\)/)
  assert.match(center, /async function deleteAnnouncement\(item: Announcement\)/)
  assert.match(center, /announcementStore\.deleteAnnouncement\(item\.id\)/)
  assert.match(center, /<div v-if="isAdmin" class="announcement-item-actions">/)
  assert.match(center, /:aria-label="`删除公告：\$\{item\.title\}`"/)
  assert.match(center, /pendingDeleteId === item\.id/)
  assert.match(center, /@click="cancelDeleteAnnouncement"/)
  assert.match(center, /@click="deleteAnnouncement\(item\)"/)
})

test('公告 store 走真实接口并区分最新公告未读状态', () => {
  assert.match(store, /api\.get\('\/api\/announcements'/)
  assert.match(store, /api\.post\('\/api\/announcements'/)
  assert.match(store, /const hasUnread = computed\(\(\) => latestAt\.value > Number\(lastSeenAt\.value \|\| 0\)\)/)
  assert.match(store, /function markAllSeen\(\)/)
})

test('公告弹窗限制在视口内且历史内容区域可上下滚动', () => {
  assert.match(center, /max-height: min\(86vh, 760px\)/, '为不支持 dvh 的浏览器保留 vh 回退，避免弹窗超出窗口')
  assert.match(center, /max-height: min\(86dvh, 760px\)/)
  assert.match(center, /overflow: hidden;/)
  assert.match(center, /\.announcement-card > :deep\(\.n-card-content\)/, 'Naive UI 实际内容区类名是 n-card-content')
  assert.match(center, /overflow-y: auto;/)
  assert.match(center, /-webkit-overflow-scrolling: touch;/)
  assert.doesNotMatch(center, /\.n-card__content|\.n-card__header/, '不能写错 Naive UI 类名导致滚动样式不生效')
  assert.match(loginPopup, /\.announcement-login-card > :deep\(\.n-card-content\)/)
  assert.doesNotMatch(loginPopup, /\.n-card__content|\.n-card__header/)
  assert.doesNotMatch(center, /class="announcement-minimize"|class="announcement-restore"/, '缩小按钮不在弹窗右上角，而是挂在历史公告单条内容旁')
})

test('历史公告内容旁提供类似 Token 卡片的收起/展开按钮', () => {
  assert.match(center, /const expandedAnnouncementIds = ref<Record<string, boolean>>\(\{\}\)/)
  assert.match(center, /function isLongAnnouncement\(content: string\): boolean/)
  assert.match(center, /function isAnnouncementCollapsed\(id: string\): boolean/)
  assert.match(center, /function toggleAnnouncementContent\(id: string\)/)
  assert.match(center, /class="announcement-item-toggle"/)
  assert.match(center, /@click="toggleAnnouncementContent\(item\.id\)"/)
  assert.match(center, /isAnnouncementCollapsed\(item\.id\) \? '展开' : '收起'/)
  assert.match(center, /i-carbon-chevron-down|i-carbon-chevron-up/)
  assert.match(center, /class="announcement-content-wrap"/)
  assert.match(center, /\.announcement-content-wrap\.is-collapsed \.announcement-content/)
})

test('管理员发布公告时可选择登录弹窗提醒', () => {
  assert.match(center, /const form = reactive\(\{ title: '', content: '', loginPopup: false \}\)/)
  assert.match(center, /BaseSwitch v-model="form\.loginPopup"/)
  assert.match(center, /登录后弹窗提醒/)
  assert.match(center, /publishAnnouncement\(\{ title, content, loginPopup: form\.loginPopup \}\)/)
})

test('登录进入界面后按公告标记自动弹窗，支持今日不再提示', () => {
  assert.match(layout, /import LoginAnnouncementPopup from '@\/components\/LoginAnnouncementPopup\.vue'/)
  assert.equal((layout.match(/<LoginAnnouncementPopup\s*\/>/g) || []).length, 1, '登录公告弹窗全局只挂一份')
  assert.match(loginPopup, /await announcementStore\.fetchAnnouncements\(\)/)
  assert.match(loginPopup, /maybeShowLoginPopup\(\)/)
  assert.match(loginPopup, /announcementStore\.isLoginPopupMutedToday\(\)/)
  assert.match(loginPopup, /announcementStore\.muteLoginPopupToday\(\)/)
  assert.match(loginPopup, /今日不再提示/)
  assert.match(loginPopup, /我知道了/)
  assert.match(store, /loginPopup: row\.loginPopup === true/)
  assert.match(store, /const latestLoginPopup = computed\(\(\) => announcements\.value\.find\(item => item\.loginPopup\) \|\| null\)/)
  assert.match(store, /loginPopupMutedDate/)
  assert.match(store, /isLoginPopupMutedToday/)
  assert.match(store, /muteLoginPopupToday/)
  assert.match(store, /if \(fetchPromise\)/, '公告按钮与登录弹窗并发读取时共享同一个请求')
  assert.match(store, /return fetchPromise/)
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

test('管理员账号下拉优先显示管理员自己的游戏账号，其他用户账号排在其后', () => {
  assert.match(topMenu, /const menuAccounts = computed\(\(\) => \{/)
  assert.match(topMenu, /const adminIds = new Set\(\['admin'\]\)/)
  assert.match(topMenu, /const selfId = cleanText\(userStore\.userInfo\?\.id\)/)
  assert.match(topMenu, /const owner = cleanText\(acc\.ownerId\)/)
  assert.match(topMenu, /own\.push\(acc\)/, '管理员自己的账号进入优先组')
  assert.match(topMenu, /others\.push\(acc\)/, '其他用户账号进入后置组')
  assert.match(topMenu, /return \[\.\.\.own, \.\.\.others\]/, '优先组必须排在其他用户账号前')
  assert.match(topMenu, /v-for="\(acc, index\) in menuAccounts"/, '下拉列表模板必须渲染排序后的 menuAccounts')
  assert.match(topMenu, /v-if="menuAccounts\.length > 0"/)
  assert.doesNotMatch(topMenu, /v-for="\(acc, index\) in accounts"/, '不能直接渲染未排序的 accounts')
})
