import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import test from 'node:test'

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const manager = read('../src/components/settings/PushChannelsManager.vue')
const qqBot = read('../src/components/settings/QQBotPushSettings.vue')
const settings = read('../src/views/Settings.vue')

test('推送渠道弹窗包含 QQ 机器人渠道，且复用 QQ 机器人配置卡片', () => {
  assert.match(manager, /label: 'QQ 机器人'/, '推送渠道列表必须包含 QQ 机器人')
  assert.match(manager, /special: 'qqbot'/, 'QQ 机器人渠道需要走专属开关逻辑')
  assert.match(manager, /emit\('configureQqBot'\)/, '点击 QQ 机器人应跳转到配置卡片')
  assert.match(manager, /channelEnabled: enabled/, '推送渠道开关需要同步渠道总开关')
  assert.doesNotMatch(manager, /请先在 QQ 机器人推送卡片中完成配置后再启用/, '开启渠道不应反过来要求先配置')
  assert.match(settings, /@configure-qq-bot="scrollToQqBotCard"/, '设置页需要接收跳转事件')
  assert.match(settings, /ref="qqBotAnchor"/, '设置页需要提供 QQ 机器人卡片锚点')
})

test('QQ 机器人卡片保存开关与推送渠道开关保持一致，并迁移旧配置', () => {
  assert.match(qqBot, /channelEnabled: Boolean\(enabled\)/, '保存卡片开关时需同步 channelEnabled')
  assert.match(qqBot, /store\.config\.enabled && !store\.config\.channelEnabled/, '旧配置需补齐 channelEnabled')
})

test('从消息捕获和测试发送前会自动保存表单并启用渠道，不产生先后互斥', () => {
  const captureBlock = qqBot.slice(qqBot.indexOf('async function handleCapture()'), qqBot.indexOf('async function handleSelectUser'))
  const testBlock = qqBot.slice(qqBot.indexOf('async function handleTest()'), qqBot.indexOf('async function handleCapture()'))
  assert.match(captureBlock, /await saveLocalConfig\(true\)/, '捕获前需自动保存并开启渠道')
  assert.match(captureBlock, /store\.capture\(\)/, '保存成功后再调用捕获接口')
  assert.ok(captureBlock.indexOf('saveLocalConfig(true)') < captureBlock.indexOf('store.capture()'), '先保存开启，再捕获')
  assert.match(testBlock, /await saveLocalConfig\(true\)/, '测试前需自动保存并开启渠道')
  assert.ok(testBlock.indexOf('saveLocalConfig(true)') < testBlock.indexOf('store.testSend()'), '先保存开启，再测试')
})
