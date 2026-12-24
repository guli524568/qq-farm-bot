import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SRC = path.join(HERE, '..', 'src')
const panel = readFileSync(path.join(SRC, 'components/settings/AccountManagementPanel.vue'), 'utf8')

async function loadTs(relativePath) {
  const file = path.join(SRC, relativePath)
  const source = readFileSync(file, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      isolatedModules: true,
    },
  })
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`)
}

const { buildAccountGroups, filterAccountGroups } = await loadTs('utils/account-management.ts')

const accounts = [
  { id: '1', ownerId: 'admin', name: '没想好', uin: '10001', platform: 'qq' },
  { id: '2', ownerId: 'u1', name: '可啦思刻', nick: '小莉', qq: '20002', platform: 'wx' },
  { id: '3', ownerId: 'u1', name: '李文慧', uin: '20003', platform: 'wx' },
  { id: '4', ownerId: 'u2', name: 'luo', uin: '30001', platform: 'qq' },
  { id: '5', name: '老账号', uin: '10009', platform: 'qq' },
]
const profiles = {
  admin: { username: 'admin', role: 'admin' },
  u1: { username: '小李', role: 'user' },
  u2: { username: 'luo', role: 'user' },
}
const options = {
  profiles,
  order: ['admin', 'u1', 'u2'],
  selfOwnerId: 'admin',
  currentUsername: 'admin',
}

test('不同用户的账号按 ownerId 分组，不再混在同一片卡片网格里', () => {
  const groups = buildAccountGroups(accounts, options)
  assert.deepEqual(groups.map(group => group.key), ['admin', 'u1', 'u2'])
  assert.equal(groups[0].title, 'admin')
  assert.equal(groups[0].isSelf, true)
  assert.equal(groups[0].roleLabel, '管理员')
  assert.deepEqual(groups[0].accounts.map(acc => acc.id), ['1', '5'], '缺省 ownerId 的历史账号归管理员')

  assert.equal(groups[1].title, '小李')
  assert.equal(groups[1].roleLabel, '普通用户')
  assert.equal(groups[1].isSelf, false)
  assert.deepEqual(groups[1].accounts.map(acc => acc.id), ['2', '3'])

  assert.deepEqual(groups[2].accounts.map(acc => acc.id), ['4'])
})

test('未加载用户目录时仍按用户 ID 分开，并标出当前用户', () => {
  const groups = buildAccountGroups(accounts, {
    order: [],
    selfOwnerId: 'u1',
    currentUsername: '小李',
  })
  assert.deepEqual(groups.map(group => group.key), ['admin', 'u1', 'u2'])
  assert.equal(groups[0].title, '管理员')
  assert.equal(groups[1].title, '小李')
  assert.equal(groups[1].isSelf, true)
  assert.equal(groups[2].title, '用户 u2')
  assert.equal(groups[2].roleLabel, '普通用户')
})

test('搜索可命中账号备注、昵称、QQ 号、平台和所属用户', () => {
  const groups = buildAccountGroups(accounts, options)

  assert.deepEqual(filterAccountGroups(groups, '').map(group => group.visibleAccounts.length), [2, 2, 1])
  assert.deepEqual(filterAccountGroups(groups, '   ').map(group => group.visibleAccounts.length), [2, 2, 1])

  const byName = filterAccountGroups(groups, '可啦')
  assert.deepEqual(byName.map(group => group.key), ['u1'])
  assert.deepEqual(byName[0].visibleAccounts.map(acc => acc.id), ['2'])

  const byNick = filterAccountGroups(groups, '小莉')
  assert.deepEqual(byNick.map(group => group.key), ['u1'])
  assert.deepEqual(byNick[0].visibleAccounts.map(acc => acc.id), ['2'])

  const byQQ = filterAccountGroups(groups, '30001')
  assert.deepEqual(byQQ.map(group => group.key), ['u2'])
  assert.deepEqual(byQQ[0].visibleAccounts.map(acc => acc.id), ['4'])

  const byPlatform = filterAccountGroups(groups, 'qq')
  assert.deepEqual(byPlatform.map(group => group.key), ['admin', 'u2'])
  assert.deepEqual(byPlatform[0].visibleAccounts.map(acc => acc.id), ['1', '5'])
  assert.deepEqual(byPlatform[1].visibleAccounts.map(acc => acc.id), ['4'])

  const byOwner = filterAccountGroups(groups, '小李')
  assert.deepEqual(byOwner.map(group => group.key), ['u1'])
  assert.deepEqual(byOwner[0].visibleAccounts.map(acc => acc.id), ['2', '3'], '命中用户名时展示该用户全部账号')

  assert.deepEqual(filterAccountGroups(groups, '查无此人'), [])
})

test('搜索不修改分组原始数据', () => {
  const groups = buildAccountGroups(accounts, options)
  const before = JSON.stringify(groups)
  filterAccountGroups(groups, '小莉')
  assert.equal(JSON.stringify(groups), before)
})

test('账号管理面板接入分组、折叠与搜索交互', () => {
  assert.match(panel, /buildAccountGroups\(accounts\.value/)
  assert.match(panel, /filterAccountGroups\(groups\.value, searchQuery\.value\)/)
  assert.match(panel, /useStorage<string\[\]>\('account_management_collapsed_groups'/)
  assert.match(panel, /class="account-group-head"/)
  assert.match(panel, /:aria-expanded="isGroupExpanded\(group\)"/)
  assert.match(panel, /@click="toggleGroup\(group\)"/)
  assert.match(panel, /v-show="isGroupExpanded\(group\)"/)
  assert.match(panel, /v-model="searchQuery"/)
  assert.match(panel, /placeholder="搜索账号名称、昵称、QQ 号或所属用户"/)
  assert.match(panel, /没有找到匹配/)
  assert.match(panel, /class="account-group-badge"[^>]*>USER</)
})
