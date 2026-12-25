import type { OfflineReminder } from '../../types/config';
export {};

/**
 * 每个面板用户自己的下线提醒 / 事件推送配置。
 *
 * 管理员继续使用 globalConfig.offlineReminder（兼容旧数据与现有推送），
 * 普通用户的配置独立存放，互不覆盖，也不会继承管理员配置里的凭据。
 */
const { getDataFile, ensureDataDir } = require('../../config/runtime-paths');
const { readJsonFileStrict, writeJsonFileAtomic } = require('../../services/json-db');
const { applyOfflineReminderPatch, normalizeOfflineReminder } = require('./global-config');

const FILE_NAME = 'user-notifications.json';

interface UserNotificationsData {
    version: number;
    users: Record<string, any>;
}

let dataCache: UserNotificationsData | null = null;

function loadData(): UserNotificationsData {
    if (dataCache) return dataCache;
    ensureDataDir();
    const raw = readJsonFileStrict(getDataFile(FILE_NAME), () => ({ version: 1, users: {} }));
    const users = raw && raw.users && typeof raw.users === 'object' && !Array.isArray(raw.users)
        ? raw.users
        : {};
    dataCache = { version: 1, users };
    return dataCache;
}

function saveData(data: UserNotificationsData): void {
    ensureDataDir();
    writeJsonFileAtomic(getDataFile(FILE_NAME), { version: 1, users: data.users });
    dataCache = data;
}

function normalizeUserId(userId: unknown): string {
    return String(userId || '').trim();
}

function getUserOfflineReminder(userId: unknown): OfflineReminder {
    const key = normalizeUserId(userId);
    if (!key) return normalizeOfflineReminder({});
    const stored = loadData().users[key];
    return normalizeOfflineReminder(stored || {});
}

function setUserOfflineReminder(userId: unknown, cfg: Record<string, any> = {}): OfflineReminder {
    const key = normalizeUserId(userId);
    if (!key) throw new Error('缺少用户信息');
    const data = loadData();
    const current = normalizeOfflineReminder(data.users[key] || {});
    const next = applyOfflineReminderPatch(current, cfg);
    data.users[key] = next;
    saveData(data);
    return getUserOfflineReminder(key);
}

module.exports = {
    getUserOfflineReminder,
    setUserOfflineReminder,
};