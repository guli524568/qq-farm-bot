export {};

/**
 * 普通用户的 QQ 机器人接收绑定。
 *
 * 管理员仍维护唯一的机器人应用凭据（AppID / AppSecret）与全局事件配置；
 * 每个普通用户在这里保存自己绑定的 QQ openid、默认接收 QQ 与账号路由。
 * 发送时按农场账号的 ownerId 决定走管理员全局配置还是普通用户的绑定。
 */
const { getDataFile, ensureDataDir } = require('../../config/runtime-paths');
const { readJsonFileStrict, writeJsonFileAtomic } = require('../../services/json-db');

const FILE_NAME = 'user-qq-bot.json';

interface StoredQqBotUser {
    openid: string;
    nickname: string;
    avatar: string;
    lastSeenAt: number;
}

interface StoredUserQqBotBinding {
    users: StoredQqBotUser[];
    defaultOpenid: string;
    accountRoutes: Record<string, string[]>;
    updatedAt: number;
}

interface UserQqBotData {
    version: number;
    users: Record<string, StoredUserQqBotBinding>;
}

let dataCache: UserQqBotData | null = null;

function normalizeUserId(userId: unknown): string {
    return String(userId || '').trim();
}

function normalizeOpenid(openid: unknown): string {
    return String(openid || '').trim();
}

function normalizeQqBotUser(input: any): StoredQqBotUser | null {
    const openid = normalizeOpenid(input && input.openid);
    if (!openid) return null;
    return {
        openid,
        nickname: String((input && input.nickname) || '').trim(),
        avatar: String((input && input.avatar) || '').trim(),
        lastSeenAt: Number(input && input.lastSeenAt) || Date.now(),
    };
}

function normalizeAccountRoutes(input: unknown, boundOpenids?: Set<string>): Record<string, string[]> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
    const routes: Record<string, string[]> = {};
    for (const [rawAccountId, rawList] of Object.entries(input as Record<string, unknown>)) {
        const accountId = String(rawAccountId || '').trim();
        if (!accountId || !Array.isArray(rawList)) continue;
        const list: string[] = [];
        for (const rawOpenid of rawList) {
            const openid = normalizeOpenid(rawOpenid);
            if (!openid || list.includes(openid)) continue;
            if (boundOpenids && !boundOpenids.has(openid)) continue;
            list.push(openid);
        }
        // 保留空数组：表示用户明确关闭了这个账号的推送。
        routes[accountId] = list;
    }
    return routes;
}

function normalizeBinding(input: any): StoredUserQqBotBinding {
    const src = input && typeof input === 'object' ? input : {};
    const users: StoredQqBotUser[] = [];
    const seen = new Set<string>();
    for (const raw of Array.isArray(src.users) ? src.users : []) {
        const user = normalizeQqBotUser(raw);
        if (!user || seen.has(user.openid)) continue;
        seen.add(user.openid);
        users.push(user);
    }
    users.sort((a, b) => Number(b.lastSeenAt || 0) - Number(a.lastSeenAt || 0));
    if (users.length > 50) users.length = 50;
    const bound = new Set(users.map(u => u.openid));
    let defaultOpenid = normalizeOpenid(src.defaultOpenid);
    if (!defaultOpenid || !bound.has(defaultOpenid)) defaultOpenid = users[0]?.openid || '';
    return {
        users,
        defaultOpenid,
        accountRoutes: normalizeAccountRoutes(src.accountRoutes, bound),
        updatedAt: Number(src.updatedAt) || 0,
    };
}

function loadData(): UserQqBotData {
    if (dataCache) return dataCache;
    ensureDataDir();
    const raw = readJsonFileStrict(getDataFile(FILE_NAME), () => ({ version: 1, users: {} }));
    const users = raw && raw.users && typeof raw.users === 'object' && !Array.isArray(raw.users)
        ? raw.users
        : {};
    dataCache = { version: 1, users };
    return dataCache;
}

function saveData(data: UserQqBotData): void {
    ensureDataDir();
    writeJsonFileAtomic(getDataFile(FILE_NAME), { version: 1, users: data.users });
    dataCache = data;
}

function cloneBinding(binding: StoredUserQqBotBinding): StoredUserQqBotBinding {
    return {
        users: binding.users.map(u => ({ ...u })),
        defaultOpenid: binding.defaultOpenid,
        accountRoutes: Object.fromEntries(Object.entries(binding.accountRoutes).map(([k, v]) => [k, [...v]])),
        updatedAt: binding.updatedAt,
    };
}

function getUserQqBotBinding(userId: unknown): StoredUserQqBotBinding {
    const key = normalizeUserId(userId);
    if (!key) return normalizeBinding({});
    const stored = loadData().users[key];
    return cloneBinding(normalizeBinding(stored || {}));
}

function bindQqBotUser(userId: unknown, input: any): StoredUserQqBotBinding {
    const key = normalizeUserId(userId);
    if (!key) throw new Error('缺少用户信息');
    const user = normalizeQqBotUser(input);
    if (!user) throw new Error('缺少 QQ 用户 openid');
    const data = loadData();
    const current = normalizeBinding(data.users[key] || {});
    const idx = current.users.findIndex(item => item.openid === user.openid);
    if (idx >= 0) current.users[idx] = { ...current.users[idx], ...user };
    else current.users.push(user);
    current.users.sort((a, b) => Number(b.lastSeenAt || 0) - Number(a.lastSeenAt || 0));
    if (current.users.length > 50) current.users.length = 50;
    const bound = new Set(current.users.map(u => u.openid));
    if (!current.defaultOpenid || !bound.has(current.defaultOpenid)) {
        current.defaultOpenid = user.openid;
    }
    current.accountRoutes = normalizeAccountRoutes(current.accountRoutes, bound);
    current.updatedAt = Date.now();
    data.users[key] = current;
    saveData(data);
    return cloneBinding(current);
}

function setUserQqBotDefault(userId: unknown, openid: unknown): StoredUserQqBotBinding {
    const key = normalizeUserId(userId);
    if (!key) throw new Error('缺少用户信息');
    const target = normalizeOpenid(openid);
    if (!target) throw new Error('openid 不能为空');
    const data = loadData();
    const current = normalizeBinding(data.users[key] || {});
    if (!current.users.some(user => user.openid === target)) {
        throw new Error('只能将自己已绑定的 QQ 设为默认');
    }
    current.defaultOpenid = target;
    current.updatedAt = Date.now();
    data.users[key] = current;
    saveData(data);
    return cloneBinding(current);
}

function deleteUserQqBotOpenid(userId: unknown, openid: unknown): StoredUserQqBotBinding {
    const key = normalizeUserId(userId);
    if (!key) throw new Error('缺少用户信息');
    const target = normalizeOpenid(openid);
    if (!target) throw new Error('openid 不能为空');
    const data = loadData();
    const current = normalizeBinding(data.users[key] || {});
    const before = current.users.length;
    current.users = current.users.filter(user => user.openid !== target);
    if (current.users.length === before) throw new Error('未找到该 QQ 用户');
    const bound = new Set(current.users.map(u => u.openid));
    current.accountRoutes = normalizeAccountRoutes(current.accountRoutes, bound);
    if (current.defaultOpenid === target || !bound.has(current.defaultOpenid)) {
        current.defaultOpenid = current.users[0]?.openid || '';
    }
    current.updatedAt = Date.now();
    data.users[key] = current;
    saveData(data);
    return cloneBinding(current);
}

function setUserQqBotRouting(userId: unknown, patch: {
    defaultOpenid?: string;
    accountRoutes?: Record<string, string[]>;
} = {}): StoredUserQqBotBinding {
    const key = normalizeUserId(userId);
    if (!key) throw new Error('缺少用户信息');
    const data = loadData();
    const current = normalizeBinding(data.users[key] || {});
    const bound = new Set(current.users.map(u => u.openid));
    if (patch.defaultOpenid !== undefined) {
        const nextDefault = normalizeOpenid(patch.defaultOpenid);
        if (nextDefault && !bound.has(nextDefault)) {
            throw new Error('只能将自己已绑定的 QQ 设为默认');
        }
        current.defaultOpenid = nextDefault;
    }
    if (patch.accountRoutes !== undefined) {
        current.accountRoutes = normalizeAccountRoutes(patch.accountRoutes, bound);
    }
    current.updatedAt = Date.now();
    data.users[key] = current;
    saveData(data);
    return cloneBinding(current);
}

function listUserQqBotBindings(): Array<StoredUserQqBotBinding & { userId: string }> {
    const data = loadData();
    return Object.entries(data.users)
        .map(([userId, value]) => ({ userId, ...cloneBinding(normalizeBinding(value)) }))
        .filter(item => item.users.length > 0 || Object.keys(item.accountRoutes).length > 0)
        .sort((a, b) => a.userId.localeCompare(b.userId));
}

module.exports = {
    getUserQqBotBinding,
    bindQqBotUser,
    setUserQqBotDefault,
    deleteUserQqBotOpenid,
    setUserQqBotRouting,
    listUserQqBotBindings,
};