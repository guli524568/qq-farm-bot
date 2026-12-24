export interface AccountOwnerProfile {
  username: string
  role: 'admin' | 'user'
}

export interface ManagedAccountGroup {
  key: string
  title: string
  roleLabel: string
  isSelf: boolean
  accounts: any[]
}

export interface ManagedAccountGroupView extends ManagedAccountGroup {
  visibleAccounts: any[]
}

export interface AccountGroupBuildOptions {
  profiles?: Record<string, AccountOwnerProfile>
  order?: string[]
  selfOwnerId?: string
  currentUsername?: string
}

function platformLabel(platform?: string) {
  if (platform === 'qq')
    return 'QQ'
  if (platform === 'wx')
    return '微信'
  return ''
}

function hasText(value: unknown) {
  return value !== undefined && value !== null && String(value).trim() !== ''
}

export function resolveAccountOwnerKey(account: any) {
  return String(account?.ownerId || 'admin')
}

/** 按 ownerId 把账号分组，避免管理员的多个用户账号混在同一片网格里。 */
export function buildAccountGroups(accounts: any[], options: AccountGroupBuildOptions = {}): ManagedAccountGroup[] {
  const profiles = options.profiles || {}
  const order = Array.isArray(options.order) ? options.order : []
  const selfOwnerId = String(options.selfOwnerId || '')
  const buckets = new Map<string, any[]>()
  for (const account of Array.isArray(accounts) ? accounts : []) {
    const ownerKey = resolveAccountOwnerKey(account)
    const list = buckets.get(ownerKey) || []
    list.push(account)
    buckets.set(ownerKey, list)
  }
  const orderedKeys = [
    ...order.filter(key => buckets.has(key)),
    ...Array.from(buckets.keys()).filter(key => !order.includes(key)),
  ]
  return orderedKeys.map((ownerKey) => {
    const profile = profiles[ownerKey]
    const isSelf = !!selfOwnerId && ownerKey === selfOwnerId
    let title = profile?.username || ''
    if (!title) {
      if (isSelf && options.currentUsername)
        title = String(options.currentUsername)
      else if (ownerKey === 'admin')
        title = '管理员'
      else
        title = `用户 ${ownerKey}`
    }
    const role = profile?.role || (ownerKey === 'admin' ? 'admin' : 'user')
    return {
      key: ownerKey,
      title,
      roleLabel: role === 'admin' ? '管理员' : '普通用户',
      isSelf,
      accounts: buckets.get(ownerKey) || [],
    }
  })
}

/**
 * 搜索账号：命中账号名称 / 昵称 / QQ / ID / 平台，或命中所属用户（用户名 / 角色）时展示该用户全部账号。
 * 不修改原始分组，空组会被过滤。
 */
export function filterAccountGroups(groups: ManagedAccountGroup[], rawQuery: string): ManagedAccountGroupView[] {
  const query = String(rawQuery || '').trim().toLowerCase()
  if (!query)
    return groups.map(group => ({ ...group, visibleAccounts: group.accounts }))
  return groups
    .map((group) => {
      const ownerHaystack = [group.title, group.key, group.roleLabel]
        .filter(hasText)
        .join(' ')
        .toLowerCase()
      if (ownerHaystack.includes(query))
        return { ...group, visibleAccounts: group.accounts }
      const visibleAccounts = group.accounts.filter((account) => {
        const accountHaystack = [
          account?.name,
          account?.nick,
          account?.uin,
          account?.qq,
          account?.id,
          platformLabel(account?.platform),
        ]
          .filter(hasText)
          .join(' ')
          .toLowerCase()
        return accountHaystack.includes(query)
      })
      return { ...group, visibleAccounts }
    })
    .filter(group => group.visibleAccounts.length > 0)
}
