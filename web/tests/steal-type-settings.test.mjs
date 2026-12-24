import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'

import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const webSrc = resolve(here, '../src')
const panel = readFileSync(join(webSrc, 'components/settings/AccountFeatureSettings.vue'), 'utf8')
const settings = readFileSync(join(webSrc, 'views/Settings.vue'), 'utf8')

test('偷菜弹窗提供全部/变异/黄金三种类型且可同时勾选变异与黄金', () => {
  assert.match(panel, /label="偷取全部作物"/)
  assert.match(panel, /automation\.automation\.friend_steal_only_mutant" label="只偷取变异作物"/)
  assert.match(panel, /automation\.automation\.friend_steal_only_golden" label="只偷取黄金作物"/)
  assert.match(panel, /两项可以同时开启/)
  assert.match(panel, /黄金作物单独识别/)
})

test('偷取全部作物与两个筛选互斥；筛选全关自动恢复全部作物', () => {
  assert.match(panel, /get: \(\) => !automation\.value\.automation\.friend_steal_only_mutant && !automation\.value\.automation\.friend_steal_only_golden/)
  assert.match(panel, /automation\.value\.automation\.friend_steal_only_mutant = false\s+automation\.value\.automation\.friend_steal_only_golden = false/)
  assert.match(panel, /return '全部作物'/)
  assert.match(panel, /return '变异\+黄金作物'/)
})

test('偷菜卡片摘要展示当前类型，旧配置默认不筛选', () => {
  assert.match(panel, /stealTypeLabel\.value/)
  assert.ok((settings.match(/friend_steal_only_mutant: false/g) || []).length >= 3)
  assert.ok((settings.match(/friend_steal_only_golden: false/g) || []).length >= 3)
})