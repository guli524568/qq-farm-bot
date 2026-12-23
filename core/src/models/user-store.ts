export {};
const fs = require('node:fs');
const crypto = require('node:crypto');
const { getDataFile, ensureDataDir } = require('../config/runtime-paths');
const security = require('./auth-security');
const { writeJsonFileAtomic } = require('../services/json-db');

const USERS_FILE: string = getDataFile('users.json');
const ADMIN_FILE: string = getDataFile('admin.json');
const USERNAME_RE = /^[A-Za-z0-9_]{3,32}$/;
const DEFAULT_ADMIN_ID = 'admin';
const CARD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DEFAULT_ACCOUNT_QUOTA = 1;
const MAX_ACCOUNT_QUOTA = 999;

export interface UserRecord {
    id: string;
    username: string;
    password: string;
    role: 'admin' | 'user';
    status: 'active' | 'disabled';
    accountQuota: number;
    createdAt: number;
    updatedAt: number;
    lastLoginAt?: number;
    mustChangePassword?: boolean;
}

export interface CardKeyRecord {
    id: string;
    code: string;
    quota: number;
    note?: string;
    expiresAt: number | null;
    createdAt: number;
    createdBy?: string;
    usedBy?: string;
    usedByUsername?: string;
    usedAt?: number;
}

interface UsersData {
    version: number;
    settings: {
        allowRegistration: boolean;
    };
    users: UserRecord[];
    cardKeys: CardKeyRecord[];
}

let dataCache: UsersData | null = null;

function normalizeAccountQuota(value: any, fallback = DEFAULT_ACCOUNT_QUOTA): number {
    const quota = Number(value);
    if (!Number.isFinite(quota) || quota < 1) return fallback;
    return Math.min(MAX_ACCOUNT_QUOTA, Math.floor(quota));
}

function normalizeUser(raw: any): UserRecord | null {
    if (!raw || typeof raw !== 'object') return null;
    const id = String(raw.id || '').trim();
    const username = String(raw.username || '').trim();
    const password = String(raw.password || '');
    if (!id || !username || !password) return null;
    const role = raw.role === 'admin' ? 'admin' : 'user';
    return {
        id,
        username,
        password,
        role,
        status: raw.status === 'disabled' ? 'disabled' : 'active',
        accountQuota: normalizeAccountQuota(raw.accountQuota, role === 'admin' ? MAX_ACCOUNT_QUOTA : DEFAULT_ACCOUNT_QUOTA),
        createdAt: Number(raw.createdAt) || Date.now(),
        updatedAt: Number(raw.updatedAt) || Number(raw.createdAt) || Date.now(),
        ...(Number(raw.lastLoginAt) > 0 ? { lastLoginAt: Number(raw.lastLoginAt) } : {}),
        ...(raw.mustChangePassword === true ? { mustChangePassword: true } : {}),
    };
}

function normalizeCardKey(raw: any): CardKeyRecord | null {
    if (!raw || typeof raw !== 'object') return null;
    const id = String(raw.id || '').trim();
    const code = String(raw.code || '').trim().toUpperCase();
    if (!id || !code) return null;
    const expiresAtRaw = Number(raw.expiresAt);
    const expiresAt = Number.isFinite(expiresAtRaw) && expiresAtRaw > 0 ? expiresAtRaw : null;
    const note = String(raw.note || '').trim();
    const createdBy = String(raw.createdBy || '').trim();
    const usedBy = String(raw.usedBy || '').trim();
    const usedByUsername = String(raw.usedByUsername || '').trim();
    const usedAtRaw = Number(raw.usedAt);
    const createdAt = Number(raw.createdAt) || Date.now();
    return {
        id,
        code,
        quota: normalizeAccountQuota(raw.quota),
        ...(note ? { note } : {}),
        expiresAt,
        createdAt,
        ...(createdBy ? { createdBy } : {}),
        ...(usedBy ? { usedBy } : {}),
        ...(usedByUsername ? { usedByUsername } : {}),
        ...(Number.isFinite(usedAtRaw) && usedAtRaw > 0 ? { usedAt: usedAtRaw } : {}),
    };
}

function readLegacyAdmin(): UserRecord {
    let username = 'admin';
    let password = security.hashPassword('admin');
    let createdAt = Date.now();
    let mustChangePassword = true;
    try {
        if (fs.existsSync(ADMIN_FILE)) {
            const raw = JSON.parse(fs.readFileSync(ADMIN_FILE, 'utf8'));
            const admin = raw && typeof raw === 'object' ? (raw.admin || raw) : null;
            if (admin && String(admin.password || '').trim()) {
                username = String(admin.username || 'admin').trim() || 'admin';
                password = String(admin.password);
                createdAt = Number(admin.createdAt) || Date.now();
                mustChangePassword = admin.mustChangePassword === true;
            }
        }
    } catch {
        // admin.json 不可读时回落到默认管理员；首次登录后会被要求改密。
    }
    return {
        id: DEFAULT_ADMIN_ID,
        username,
        password,
        role: 'admin',
        status: 'active',
        accountQuota: MAX_ACCOUNT_QUOTA,
        createdAt,
        updatedAt: createdAt,
        ...(mustChangePassword ? { mustChangePassword: true } : {}),
    };
}

function loadData(): UsersData {
    ensureDataDir();
    if (dataCache) return dataCache;
    let loaded: UsersData | null = null;
    let corruptReason = '';
    if (fs.existsSync(USERS_FILE)) {
        try {
            const raw = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
            const users = Array.isArray(raw?.users)
                ? raw.users.map(normalizeUser).filter(Boolean) as UserRecord[]
                : [];
            const cardKeys = Array.isArray(raw?.cardKeys)
                ? raw.cardKeys.map(normalizeCardKey).filter(Boolean) as CardKeyRecord[]
                : [];
            if (users.length > 0) {
                loaded = {
                    version: 1,
                    settings: {
                        allowRegistration: raw?.settings?.allowRegistration !== false,
                    },
                    users,
                    cardKeys,
                };
            } else {
                corruptReason = 'users.json 里没有有效用户';
            }
        } catch (e: any) {
            corruptReason = String((e && e.message) || e);
        }
    }
    if (!loaded) {
        if (corruptReason) {
            try {
                fs.copyFileSync(USERS_FILE, `${USERS_FILE}.corrupt-${Date.now()}`);
            } catch {
                // 只读卷下无法留档时继续用 admin.json 重建
            }
            console.error(`[用户] users.json 损坏（${corruptReason}），已留档并从管理员配置恢复`);
        }
        loaded = {
            version: 1,
            settings: { allowRegistration: true },
            users: [readLegacyAdmin()],
            cardKeys: [],
        };
        persistData(loaded);
    }
    if (!loaded.users.some((user: UserRecord) => user.role === 'admin')) {
        loaded.users.unshift(readLegacyAdmin());
        persistData(loaded);
    }
    dataCache = loaded;
    return loaded;
}

function persistData(next: UsersData): void {
    ensureDataDir();
    writeJsonFileAtomic(USERS_FILE, next);
    dataCache = next;
}

function publicUser(user: UserRecord): any {
    return {
        id: user.id,
        username: user.username,
        role: user.role,
        status: user.status,
        accountQuota: user.accountQuota,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
        ...(user.lastLoginAt ? { lastLoginAt: user.lastLoginAt } : {}),
        ...(user.mustChangePassword ? { mustChangePassword: true } : {}),
    };
}

function listUsers(): any[] {
    const list = loadData().users || [];
    return list
        .slice()
        .sort((a: UserRecord, b: UserRecord) => {
            if (a.role !== b.role) return a.role === 'admin' ? -1 : 1;
            return a.createdAt - b.createdAt;
        })
        .map(publicUser);
}

function getUserRecordById(id: string): UserRecord | null {
    const key = String(id || '').trim();
    if (!key) return null;
    return loadData().users.find((user: UserRecord) => user.id === key) || null;
}

function getUserByUsername(username: string): UserRecord | null {
    const key = String(username || '').trim().toLowerCase();
    if (!key) return null;
    return loadData().users.find((user: UserRecord) => user.username.toLowerCase() === key) || null;
}

function getUserInfo(userId: string): any {
    const user = getUserRecordById(userId);
    return user ? publicUser(user) : null;
}

function getUserQuota(userId: string): number {
    const user = getUserRecordById(userId);
    if (!user) return DEFAULT_ACCOUNT_QUOTA;
    if (user.role === 'admin') return MAX_ACCOUNT_QUOTA;
    return normalizeAccountQuota(user.accountQuota);
}

function getRegistrationSettings(): { allowRegistration: boolean } {
    return { allowRegistration: loadData().settings.allowRegistration !== false };
}

function setRegistrationSettings(input: any): { allowRegistration: boolean } {
    const data = loadData();
    data.settings.allowRegistration = input?.allowRegistration !== false;
    persistData(data);
    return getRegistrationSettings();
}

function validateUsername(username: string): string {
    const name = String(username || '').trim();
    if (!USERNAME_RE.test(name)) return '用户名需为 3-32 位字母、数字或下划线';
    return '';
}

function getCardKeyStatus(card: CardKeyRecord, now: number = Date.now()): 'unused' | 'used' | 'expired' {
    if (card.usedBy || card.usedAt) return 'used';
    if (card.expiresAt && card.expiresAt <= now) return 'expired';
    return 'unused';
}

function publicCardKey(card: CardKeyRecord, data: UsersData): any {
    const usedUser = card.usedBy
        ? data.users.find((user: UserRecord) => user.id === card.usedBy)
        : null;
    return {
        id: card.id,
        code: card.code,
        quota: card.quota,
        ...(card.note ? { note: card.note } : {}),
        expiresAt: card.expiresAt,
        createdAt: card.createdAt,
        ...(card.createdBy ? { createdBy: card.createdBy } : {}),
        ...(card.usedBy ? { usedBy: card.usedBy } : {}),
        usedByUsername: card.usedByUsername || (usedUser ? usedUser.username : ''),
        ...(card.usedAt ? { usedAt: card.usedAt } : {}),
        status: getCardKeyStatus(card),
    };
}

function listCardKeys(): any[] {
    const data = loadData();
    return data.cardKeys
        .slice()
        .sort((a: CardKeyRecord, b: CardKeyRecord) => b.createdAt - a.createdAt)
        .map((card: CardKeyRecord) => publicCardKey(card, data));
}

function generateCardCode(data: UsersData): string {
    const block = () => {
        const bytes = crypto.randomBytes(4);
        let out = '';
        for (let i = 0; i < 4; i++) out += CARD_ALPHABET[bytes[i] % CARD_ALPHABET.length];
        return out;
    };
    for (let attempt = 0; attempt < 50; attempt++) {
        const code = `QF-${block()}-${block()}-${block()}`;
        if (!data.cardKeys.some((card: CardKeyRecord) => card.code === code)) return code;
    }
    return `QF-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
}

function createCardKeyByAdmin(input: any, createdBy: string = DEFAULT_ADMIN_ID): { ok: boolean; error?: string; data?: any } {
    const data = loadData();
    const quotaInput = input?.quota;
    const quota = quotaInput === undefined || quotaInput === null || quotaInput === ''
        ? DEFAULT_ACCOUNT_QUOTA
        : Number(quotaInput);
    if (!Number.isInteger(quota) || quota < 1 || quota > MAX_ACCOUNT_QUOTA) {
        return { ok: false, error: `配额需为 1-${MAX_ACCOUNT_QUOTA} 的整数` };
    }
    const expiresInput = input?.expiresAt;
    let expiresAt: number | null = null;
    if (expiresInput !== undefined && expiresInput !== null && expiresInput !== '') {
        const ts = Number(expiresInput);
        if (!Number.isFinite(ts) || ts <= 0) return { ok: false, error: '有效期时间无效' };
        if (ts <= Date.now()) return { ok: false, error: '有效期必须晚于当前时间' };
        expiresAt = Math.floor(ts);
    }
    const note = String(input?.note || '').trim().slice(0, 80);
    const now = Date.now();
    const card: CardKeyRecord = {
        id: `ck_${crypto.randomBytes(6).toString('hex')}`,
        code: generateCardCode(data),
        quota,
        ...(note ? { note } : {}),
        expiresAt,
        createdAt: now,
        createdBy: String(createdBy || DEFAULT_ADMIN_ID),
    };
    data.cardKeys.push(card);
    persistData(data);
    return { ok: true, data: publicCardKey(card, data) };
}

function deleteCardKeyByAdmin(id: string): { ok: boolean; error?: string; data?: any } {
    const data = loadData();
    const idx = data.cardKeys.findIndex((card: CardKeyRecord) => card.id === String(id || ''));
    if (idx < 0) return { ok: false, error: '卡密不存在' };
    const [removed] = data.cardKeys.splice(idx, 1);
    persistData(data);
    return { ok: true, data: publicCardKey(removed, data) };
}

function registerUser(username: string, password: string, cardKey: string): { ok: boolean; error?: string; data?: any; card?: any } {
    const data = loadData();
    if (data.settings.allowRegistration === false) {
        return { ok: false, error: '当前已关闭新用户注册，请联系管理员' };
    }
    const name = String(username || '').trim();
    const usernameError = validateUsername(name);
    if (usernameError) return { ok: false, error: usernameError };
    if (getUserByUsername(name)) return { ok: false, error: '用户名已存在' };
    const pwd = String(password || '');
    const validation = security.validatePasswordStrength(pwd);
    if (!validation.valid) return { ok: false, error: validation.errors.join('；') };

    const key = String(cardKey || '').trim().toUpperCase();
    if (!key) return { ok: false, error: '请输入卡密' };
    const card = data.cardKeys.find((item: CardKeyRecord) => item.code === key);
    if (!card) return { ok: false, error: '卡密无效，请检查后重试' };
    if (card.usedBy || card.usedAt) return { ok: false, error: '该卡密已被使用' };
    const now = Date.now();
    if (card.expiresAt && card.expiresAt <= now) return { ok: false, error: '该卡密已过期' };

    const user: UserRecord = {
        id: `u_${crypto.randomBytes(6).toString('hex')}`,
        username: name,
        password: security.hashPassword(pwd),
        role: 'user',
        status: 'active',
        accountQuota: normalizeAccountQuota(card.quota),
        createdAt: now,
        updatedAt: now,
    };
    card.usedBy = user.id;
    card.usedByUsername = user.username;
    card.usedAt = now;
    data.users.push(user);
    persistData(data);
    return { ok: true, data: publicUser(user), card: publicCardKey(card, data) };
}

function createUserByAdmin(username: string, password: string, quotaInput: any = DEFAULT_ACCOUNT_QUOTA): { ok: boolean; error?: string; data?: any } {
    const data = loadData();
    const name = String(username || '').trim();
    const usernameError = validateUsername(name);
    if (usernameError) return { ok: false, error: usernameError };
    if (getUserByUsername(name)) return { ok: false, error: '用户名已存在' };
    const pwd = String(password || '');
    const validation = security.validatePasswordStrength(pwd);
    if (!validation.valid) return { ok: false, error: validation.errors.join('；') };
    const quota = quotaInput === undefined || quotaInput === null || quotaInput === ''
        ? DEFAULT_ACCOUNT_QUOTA
        : Number(quotaInput);
    if (!Number.isInteger(quota) || quota < 1 || quota > MAX_ACCOUNT_QUOTA) {
        return { ok: false, error: `配额需为 1-${MAX_ACCOUNT_QUOTA} 的整数` };
    }
    const now = Date.now();
    const user: UserRecord = {
        id: `u_${crypto.randomBytes(6).toString('hex')}`,
        username: name,
        password: security.hashPassword(pwd),
        role: 'user',
        status: 'active',
        accountQuota: quota,
        createdAt: now,
        updatedAt: now,
    };
    data.users.push(user);
    persistData(data);
    return { ok: true, data: publicUser(user) };
}

function attemptKey(userId: string): string {
    return userId === DEFAULT_ADMIN_ID ? 'admin' : `user:${userId}`;
}

function validateLogin(username: string, password: string, ip: string = 'unknown'): any {
    security.loadLoginAttempts();
    const rateLimit = security.checkRateLimit(ip);
    if (!rateLimit.allowed) return { error: 'rate_limit', ...rateLimit };

    const name = String(username || '').trim().toLowerCase();
    const user = getUserByUsername(name);
    const key = user ? attemptKey(user.id) : `user:missing:${name || 'empty'}`;
    const lockout = security.checkAdminLockout(key);
    if (lockout.locked) return { error: 'locked', ...lockout };

    if (!user || !security.verifyPassword(String(password || ''), user.password)) {
        const attempt = security.recordFailedAttempt(key);
        if (attempt.locked) {
            return { error: 'locked', message: attempt.message, remainingMs: attempt.remainingMs };
        }
        return {
            error: 'invalid_credentials',
            message: `用户名或密码错误，剩余尝试次数: ${attempt.remainingAttempts}`,
            remainingAttempts: attempt.remainingAttempts,
        };
    }

    if (user.status === 'disabled') {
        return { error: 'disabled', message: '账号已被禁用，请联系管理员' };
    }

    security.clearFailedAttempts(key);
    const data = loadData();
    const current = data.users.find((item: UserRecord) => item.id === user.id);
    if (!current) return { error: 'invalid_credentials', message: '用户名或密码错误' };
    if (security.needsRehash(current.password)) {
        current.password = security.hashPassword(String(password || ''));
    }
    current.lastLoginAt = Date.now();
    current.updatedAt = Date.now();
    persistData(data);
    return {
        ...publicUser(current),
        username: current.username,
        role: current.role,
        mustChangePassword: current.mustChangePassword === true,
    };
}

function changePassword(userId: string, oldPassword: string, newPassword: string): { ok: boolean; error?: string; message?: string } {
    const data = loadData();
    const user = data.users.find((item: UserRecord) => item.id === String(userId || ''));
    if (!user) return { ok: false, error: '用户不存在' };
    if (!security.verifyPassword(String(oldPassword || ''), user.password)) {
        return { ok: false, error: '当前密码错误' };
    }
    const validation = security.validatePasswordStrength(String(newPassword || ''));
    if (!validation.valid) return { ok: false, error: validation.errors.join('；') };
    user.password = security.hashPassword(String(newPassword || ''));
    user.mustChangePassword = undefined;
    user.updatedAt = Date.now();
    persistData(data);
    return { ok: true, message: '密码修改成功' };
}

function resetPasswordByAdmin(userId: string, newPassword: string): { ok: boolean; error?: string; message?: string } {
    const data = loadData();
    const user = data.users.find((item: UserRecord) => item.id === String(userId || ''));
    if (!user) return { ok: false, error: '用户不存在' };
    const validation = security.validatePasswordStrength(String(newPassword || ''));
    if (!validation.valid) return { ok: false, error: validation.errors.join('；') };
    user.password = security.hashPassword(String(newPassword || ''));
    user.mustChangePassword = true;
    user.updatedAt = Date.now();
    persistData(data);
    return { ok: true, message: '密码已重置' };
}

function updateUserByAdmin(userId: string, patch: any): { ok: boolean; error?: string; data?: any } {
    const data = loadData();
    const user = data.users.find((item: UserRecord) => item.id === String(userId || ''));
    if (!user) return { ok: false, error: '用户不存在' };
    if (patch.status !== undefined) {
        if (patch.status !== 'active' && patch.status !== 'disabled') return { ok: false, error: '用户状态无效' };
        if (user.role === 'admin' && patch.status === 'disabled') return { ok: false, error: '不能禁用管理员账号' };
        user.status = patch.status;
    }
    // 角色不再允许通过管理端修改：注册和创建的用户一律为普通用户。
    user.updatedAt = Date.now();
    persistData(data);
    return { ok: true, data: publicUser(user) };
}

function deleteUserByAdmin(userId: string): { ok: boolean; error?: string; data?: any } {
    const data = loadData();
    const idx = data.users.findIndex((item: UserRecord) => item.id === String(userId || ''));
    if (idx < 0) return { ok: false, error: '用户不存在' };
    const user = data.users[idx];
    if (user.role === 'admin') return { ok: false, error: '不能删除管理员账号' };
    data.users.splice(idx, 1);
    persistData(data);
    return { ok: true, data: publicUser(user) };
}

function isDefaultAdmin(userId: string): boolean {
    return String(userId || '') === DEFAULT_ADMIN_ID;
}

function markPasswordChanged(userId: string): void {
    const data = loadData();
    const user = data.users.find((item: UserRecord) => item.id === String(userId || ''));
    if (user) {
        user.mustChangePassword = undefined;
        user.updatedAt = Date.now();
        persistData(data);
    }
}

loadData();

module.exports = {
    listUsers,
    getUserRecordById,
    getUserByUsername,
    getUserInfo,
    getUserQuota,
    getRegistrationSettings,
    setRegistrationSettings,
    validateLogin,
    registerUser,
    createUserByAdmin,
    listCardKeys,
    createCardKeyByAdmin,
    deleteCardKeyByAdmin,
    changePassword,
    resetPasswordByAdmin,
    updateUserByAdmin,
    deleteUserByAdmin,
    isDefaultAdmin,
    markPasswordChanged,
    DEFAULT_ADMIN_ID,
};
