import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = relative => readFileSync(new URL(relative, import.meta.url), 'utf8')
const settings = read('../src/views/Settings.vue')
const accountPanel = read('../src/components/settings/AccountManagementPanel.vue')

test('普通用户进入账号设置不再请求管理员专属设置接口', () => {
  assert.match(settings, /const ADMIN_ONLY_TABS: SettingsTab\[\] = \['notification', 'system-settings', 'system', 'system-update'\]/)
  assert.match(settings, /if \(userStore\.isAdmin\)/)
  assert.match(settings, /await Promise\.all\(\[loadSystemConfig\(\), loadDevicePresets\(\)\]\)/, '非管理员跳过系统配置和设备预设请求')
  assert.match(settings, /const visibleTabs = computed\(\(\) => tabs\.filter\(tab => isTabAllowed\(tab\.key\)\)\)/)
  assert.match(settings, /v-for="tab in visibleTabs"/)
  assert.match(settings, /if \(nextTab && isTabAllowed\(nextTab\) && nextTab !== activeTab\.value\)/, '外部链接切到管理员标签时也要阻止')
})

test('普通用户在账号管理页不挂载管理员全局账号在线配置卡片', () => {
  assert.match(accountPanel, /<AccountKeepAliveCard v-if="isAdmin" @notify="notify" \/>/)
})
