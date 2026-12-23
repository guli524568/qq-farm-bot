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

export interface UserRecord {
    id: string;
    username: string;
    password: string;
    role: 'admin' | 'user';
    status: 'active' | 'disabled';
    createdAt: number;
    updatedAt: number;
    lastLoginAt?: number;
    mustChangePassword?: boolean;
}

interface UsersData {
    version: number;
    settings: {
        allowRegistration: boolean;
    };
    users: UserRecord[];
}

let dataCache: UsersData | null = null;

function normalizeUser(raw: any): UserRecord | null {
    if (!raw || typeof raw !== 'object') return null;
    const id = String(raw.id || '').trim();
    const username = String(raw.username || '').trim();
    const password = String(raw.password || '');
    if (!id || !username || !password) return null;
    return {
        id,
        username,
        password,
        role: raw.role === 'admin' ? 'admin' : 'user',
        status: raw.status === 'disabled' ? 'disabled' : 'active',
        createdAt: Number(raw.createdAt) || Date.now(),
        updatedAt: Number(raw.updatedAt) || Number(raw.createdAt) || Date.now(),
        ...(Number(raw.lastLoginAt) > 0 ? { lastLoginAt: Number(raw.lastLoginAt) } : {}),
        ...(raw.mustChangePassword === true ? { mustChangePassword: true } : {}),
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
            if (users.length > 0) {
                loaded = {
                    version: 1,
                    settings: {
                        allowRegistration: raw?.settings?.allowRegistration !== false,
                    },
                    users,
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

function registerUser(username: string, password: string): { ok: boolean; error?: string; data?: any } {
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
    const now = Date.now();
    const user: UserRecord = {
        id: `u_${crypto.randomBytes(6).toString('hex')}`,
        username: name,
        password: security.hashPassword(pwd),
        role: 'user',
        status: 'active',
        createdAt: now,
        updatedAt: now,
    };
    data.users.push(user);
    persistData(data);
    return { ok: true, data: publicUser(user) };
}

function createUserByAdmin(username: string, password: string, role: 'admin' | 'user' = 'user'): { ok: boolean; error?: string; data?: any } {
    const data = loadData();
    const name = String(username || '').trim();
    const usernameError = validateUsername(name);
    if (usernameError) return { ok: false, error: usernameError };
    if (getUserByUsername(name)) return { ok: false, error: '用户名已存在' };
    const pwd = String(password || '');
    const validation = security.validatePasswordStrength(pwd);
    if (!validation.valid) return { ok: false, error: validation.errors.join('；') };
    const now = Date.now();
    const user: UserRecord = {
        id: `u_${crypto.randomBytes(6).toString('hex')}`,
        username: name,
        password: security.hashPassword(pwd),
        role: role === 'admin' ? 'admin' : 'user',
        status: 'active',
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
    if (patch.role !== undefined) {
        if (patch.role !== 'admin' && patch.role !== 'user') return { ok: false, error: '角色无效' };
        if (user.role === 'admin' && patch.role !== 'admin') {
            const adminCount = data.users.filter((item: UserRecord) => item.role === 'admin' && item.status === 'active').length;
            if (adminCount <= 1) return { ok: false, error: '至少保留一个管理员账号' };
        }
        user.role = patch.role;
    }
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
    getRegistrationSettings,
    setRegistrationSettings,
    validateLogin,
    registerUser,
    createUserByAdmin,
    changePassword,
    resetPasswordByAdmin,
    updateUserByAdmin,
    deleteUserByAdmin,
    isDefaultAdmin,
    markPasswordChanged,
    DEFAULT_ADMIN_ID,
};
