import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import test from 'node:test'

const settings = readFileSync(new URL('../src/views/Settings.vue', import.meta.url), 'utf8')
const accountPanel = readFileSync(new URL('../src/components/settings/AccountManagementPanel.vue', import.meta.url), 'utf8')
const pushChannels = readFileSync(new URL('../src/components/settings/PushChannelsManager.vue', import.meta.url), 'utf8')
const userQqBot = readFileSync(new URL('../src/components/settings/UserQqBotSettings.vue', import.meta.url), 'utf8')

test('普通用户隐藏版本更新入口，通知设置与连接设备保留入口，全局设置保留口令码兑换', () => {
  assert.match(settings, /const ADMIN_ONLY_TABS: SettingsTab\[\] = \['system-update'\]/)
  assert.match(settings, /const visibleTabs = computed\(\(\) => tabs\.filter\(tab => isTabAllowed\(tab\.key\)\)\)/)
  assert.match(settings, /v-for="tab in visibleTabs"/)
  assert.match(settings, /if \(isTabAllowed\(nextTab\) && nextTab !== activeTab\.value\)/)
  assert.match(settings, /isTabAllowed\(normalizedQueryTab\)/)
  assert.match(settings, /isTabAllowed\(normalizedStoredTab\)/)
  assert.match(settings, /<GiftCodeRedeemCard \/>/, '口令码兑换对普通用户保留')
  assert.doesNotMatch(settings, /通知设置仅管理员可配置。/, '普通用户也需要配置自己的通知，不能再显示权限占位')
  assert.match(settings, /v-else-if="activeTab === 'notification'"[\s\S]*?<PushChannelsManager/, '普通用户也要展示推送渠道与通知设置')
  assert.match(settings, /:allow-qq-bot="userStore\.isAdmin"/, '推送渠道列表里的 QQ 机器人入口仍仅管理员可见，普通用户使用独立绑定卡片')
  assert.match(settings, /<SmtpSettings v-if="userStore\.isAdmin" class="mt-4" \/>/, '全局 SMTP 发件箱仅管理员配置')
  assert.match(settings, /<div v-if="userStore\.isAdmin" ref="qqBotAnchor" class="scroll-mt-4">/, '管理员挂载全局 QQ 机器人设置卡片')
  assert.match(settings, /<div v-else ref="qqBotAnchor" class="scroll-mt-4">[\s\S]*?<UserQqBotSettings class="mt-4" \/>/, '普通用户挂载自己的 QQ 机器人绑定卡片')
  assert.match(settings, /连接设备仅管理员可配置。/)
  assert.match(settings, /v-else-if="activeTab === 'system'"[\s\S]*?<template v-if="userStore\.isAdmin">/, '连接设备入口保留，但管理员内容仅管理员挂载')
})

test('普通用户通知设置不显示 QQ 机器人渠道，也不请求管理员接口', () => {
  assert.match(pushChannels, /allowQqBot\?: boolean/)
  assert.match(pushChannels, /const showQqBot = computed\(\(\) => props\.allowQqBot !== false\)/)
  assert.match(pushChannels, /if \(showQqBot\.value && \(qqBotConfigured\.value \|\| qqBotActive\.value\)\)/)
  assert.match(pushChannels, /if \(showQqBot\.value && \(matches\('qq 机器人'\) \|\| matches\('qqbot'\)\)\)/)
  assert.match(pushChannels, /if \(showQqBot\.value\)\s+qqBotStore\.ensureLoaded\(\)/)
})

test('修改管理员密码、运行环境与官方资源同步仅管理员可见', () => {
  const adminSections = settings.match(/<section v-if="userStore\.isAdmin" class="farm-card rounded-lg p-4">/g) || []
  assert.equal(adminSections.length, 3, '运行环境、修改管理员密码、官方资源同步三块都应按管理员显示')
  for (const icon of ['i-carbon-settings-adjust text-xl', 'i-carbon-password text-xl', 'i-carbon-cloud-download text-xl']) {
    const iconIndex = settings.indexOf(icon)
    assert.notEqual(iconIndex, -1, `缺少 ${icon} 卡片`)
    const sectionStart = settings.lastIndexOf('<section', iconIndex)
    assert.match(settings.slice(sectionStart, sectionStart + 80), /v-if="userStore\.isAdmin"/, `${icon} 卡片应对普通用户隐藏`)
  }
  assert.match(settings, /userStore\.isAdmin \? '服务器连接、时区与客户端设备参数，保存后下次登录生效' : '输入游戏口令码兑换奖励'/)
})

test('普通用户进入设置页不再请求仅管理员可用的配置接口', () => {
  assert.match(settings, /if \(userStore\.isAdmin\)\s*await Promise\.all\(\[loadSystemConfig\(\), loadDevicePresets\(\)\]\)/)
  assert.match(accountPanel, /<AccountKeepAliveCard v-if="isAdmin" @notify="notify" \/>/)
})

test('普通用户 QQ 机器人卡片只调用自己的绑定接口并能捕获、设置路由和测试', () => {
  assert.match(userQqBot, /api\.get\('\/api\/settings\/qq-bot-push\/my'\)/)
  assert.match(userQqBot, /api\.post\('\/api\/settings\/qq-bot-push\/my\/capture'\)/)
  assert.match(userQqBot, /api\.post\('\/api\/settings\/qq-bot-push\/my\/default'/)
  assert.match(userQqBot, /api\.post\('\/api\/settings\/qq-bot-push\/my\/delete-user'/)
  assert.match(userQqBot, /api\.post\('\/api\/settings\/qq-bot-push\/my', \{/)
  assert.match(userQqBot, /api\.post\('\/api\/settings\/qq-bot-push\/my\/test'/)
  assert.doesNotMatch(userQqBot, /BaseInput|local\.appId|local\.appSecret/, '普通用户卡片不能展示或提交机器人凭据')
})
