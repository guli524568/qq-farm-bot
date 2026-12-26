import assert from 'node:assert/strict'

import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = readFileSync(new URL('../src/components/ranch/RanchAutomationSettings.vue', import.meta.url), 'utf8')

test('牧场自动化好友页：随机放蚊子位于指定放蚊子上方', () => {
  const randomIndex = source.indexOf('key: \'friendMosquitoRandom\', name: \'自动在随机好友牧场放蚊子\'')
  const fixedIndex = source.indexOf('key: \'friendMosquito\', name: \'自动在指定好友牧场放蚊子\'')
  assert.ok(randomIndex > 0, '缺少随机放蚊子开关')
  assert.ok(fixedIndex > randomIndex, '随机放蚊子应排在指定好友之前')
  assert.match(source, /互动 · \$\{chosen\(friendActions\)\}\/\$\{friendActions\.length\}/, '好友页签计数应由 friendActions 自动计算')
})

test('牧场自动化好友页：随机与指定两种放蚊子模式互斥', () => {
  const handler = source.match(/function toggleFriendAction\([\s\S]*?\n\}/)?.[0] || ''
  assert.match(handler, /draft\.value\[key\] = checked/)
  assert.match(handler, /key === 'friendMosquitoRandom'[\s\S]*draft\.value\.friendMosquito = false/)
  assert.match(handler, /key === 'friendMosquito'[\s\S]*draft\.value\.friendMosquitoRandom = false/)
  assert.match(source, /:checked="draft\[action\.key\] === true"[\s\S]*@change="toggleFriendAction\(action\.key, \$event\)"/)
})

test('牧场自动化好友页：随机模式显示共用额度与随机说明，不显示 GID 输入', () => {
  assert.match(source, /v-if="draft\.friendMosquito \|\| draft\.friendMosquitoRandom" class="space-y-2"/)
  assert.match(source, /<label v-if="draft\.friendMosquito" class="automation-field">[\s\S]*?好友 GID/)
  assert.match(source, /friendMosquitoRandom:\s*value\.policy\.friendMosquitoRandom === true/)
  assert.match(source, /每次帮助时随机挑选一位可访问的好友牧场放一只/)
  assert.match(source, /暂无可放栏舍时会换人重试/)
})
