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
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MAX_CARD_BATCH = 100;

export type CardType = 'time' | 'quota';
export type DurationUnit = 'hour' | 'day';

export interface UserRecord {
    id: string;
    username: string;
    password: string;
    role: 'admin' | 'user';
    status: 'active' | 'disabled';
    accountQuota: number;
    expiresAt: number | null;
    cardCode?: string;
    createdAt: number;
    updatedAt: number;
    lastLoginAt?: number;
    mustChangePassword?: boolean;
}

export interface CardKeyRecord {
    id: string;
    code: string;
    type: CardType;
    description?: string;
    quota: number;
    value?: number;
    durationValue?: number;
    durationUnit?: DurationUnit;
    durationMs?: number | null;
    days?: number;
    isPermanent?: boolean;
    enabled: boolean;
    /** 卡密本身的可兑换截止时间；null 表示不限制兑换时间。 */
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

interface NormalizedDuration {
    days: number;
    durationValue: number;
    durationUnit: DurationUnit;
    durationMs: number | null;
    isPermanent: boolean;
}

let dataCache: UsersData | null = null;

function normalizeAccountQuota(value: any, fallback = DEFAULT_ACCOUNT_QUOTA): number {
    const quota = Number(value);
    if (!Number.isFinite(quota) || quota < 1) return fallback;
    return Math.min(MAX_ACCOUNT_QUOTA, Math.floor(quota));
}

function normalizeExpiresAt(value: any): number | null {
    if (value === null || value === undefined || value === '') return null;
    const ts = Number(value);
    if (!Number.isFinite(ts) || ts <= 0) return null;
    return Math.floor(ts);
}

function normalizeDurationUnit(unit: any): DurationUnit {
    return unit === 'hour' ? 'hour' : 'day';
}

function normalizeTimeDuration(input: any = {}): NormalizedDuration | null {
    const isPermanent = input.isPermanent === true
        || Number(input.durationValue) === -1
        || Number(input.days) === -1;
    if (isPermanent) {
        return {
            days: -1,
            durationValue: -1,
            durationUnit: 'day',
            durationMs: null,
            isPermanent: true,
        };
    }

    const rawMs = Number(input.durationMs);
    if (Number.isFinite(rawMs) && rawMs > 0) {
        const durationUnit = normalizeDurationUnit(input.durationUnit);
        const rawValue = Number(input.durationValue);
        return {
            days: rawMs / DAY_MS,
            durationValue: Number.isFinite(rawValue) && rawValue > 0
                ? rawValue
                : rawMs / (durationUnit === 'hour' ? HOUR_MS : DAY_MS),
            durationUnit,
            durationMs: rawMs,
            isPermanent: false,
        };
    }

    const rawValue = input.durationValue !== undefined ? input.durationValue : input.days;
    const durationValue = Number(rawValue);
    if (!Number.isFinite(durationValue) || durationValue <= 0) return null;
    const durationUnit = normalizeDurationUnit(input.durationUnit);
    const durationMs = durationUnit === 'hour' ? durationValue * HOUR_MS : durationValue * DAY_MS;
    return {
        days: durationMs / DAY_MS,
        durationValue,
        durationUnit,
        durationMs,
        isPermanent: false,
    };
}

function normalizeUser(raw: any): UserRecord | null {
    if (!raw || typeof raw !== 'object') return null;
    const id = String(raw.id || '').trim();
    const username = String(raw.username || '').trim();
    const password = String(raw.password || '');
    if (!id || !username || !password) return null;
    const role = raw.role === 'admin' ? 'admin' : 'user';
    const expiresAt = role === 'admin'
        ? null
        : normalizeExpiresAt(raw.expiresAt ?? raw.card?.expiresAt);
    const cardCode = String(raw.cardCode || raw.card?.code || '').trim();
    return {
        id,
        username,
        password,
        role,
        status: raw.status === 'disabled' ? 'disabled' : 'active',
        accountQuota: normalizeAccountQuota(raw.accountQuota ?? raw.accountLimit, role === 'admin' ? MAX_ACCOUNT_QUOTA : DEFAULT_ACCOUNT_QUOTA),
        expiresAt,
        ...(cardCode ? { cardCode } : {}),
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

    const description = String(raw.description ?? raw.note ?? '').trim().slice(0, 120);
    const enabled = raw.enabled !== false;
    const expiresAt = normalizeExpiresAt(raw.expiresAt);
    const createdBy = String(raw.createdBy || '').trim();
    const usedBy = String(raw.usedBy || '').trim();
    const usedByUsername = String(raw.usedByUsername || '').trim();
    const usedAtRaw = Number(raw.usedAt);
    const createdAt = Number(raw.createdAt) || Date.now();
    const base: any = {
        id,
        code,
        ...(description ? { description } : {}),
        enabled,
        expiresAt,
        createdAt,
        ...(createdBy ? { createdBy } : {}),
        ...(usedBy ? { usedBy } : {}),
        ...(usedByUsername ? { usedByUsername } : {}),
        ...(Number.isFinite(usedAtRaw) && usedAtRaw > 0 ? { usedAt: usedAtRaw } : {}),
    };

    const hasExplicitType = raw.type === 'time' || raw.type === 'quota';
    const hasDurationFields = raw.durationValue !== undefined
        || raw.durationUnit !== undefined
        || raw.isPermanent !== undefined
        || raw.durationMs !== undefined
        || raw.days !== undefined;

    // 旧版卡密没有 type/duration 字段，只有 quota + expiresAt（卡密本身截止时间）。
    // 迁移为“永久时间卡”，保留注册赠送配额，避免已有未使用卡密失效。
    if (!hasExplicitType && !hasDurationFields && raw.quota !== undefined) {
        return {
            ...base,
            type: 'time',
            quota: normalizeAccountQuota(raw.quota),
            durationValue: -1,
            durationUnit: 'day',
            durationMs: null,
            days: -1,
            isPermanent: true,
        };
    }

    const type: CardType = raw.type === 'quota' ? 'quota' : 'time';
    if (type === 'quota') {
        const quota = normalizeAccountQuota(raw.value ?? raw.quota ?? raw.days);
        return {
            ...base,
            type,
            quota,
            value: quota,
        };
    }

    const duration = normalizeTimeDuration(raw) || {
        days: -1,
        durationValue: -1,
        durationUnit: 'day' as DurationUnit,
        durationMs: null,
        isPermanent: true,
    };
    return {
        ...base,
        type,
        quota: normalizeAccountQuota(raw.quota, DEFAULT_ACCOUNT_QUOTA),
        days: duration.days,
        durationValue: duration.durationValue,
        durationUnit: duration.durationUnit,
        durationMs: duration.durationMs,
        isPermanent: duration.isPermanent,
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
        expiresAt: null,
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
                    version: 2,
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
            version: 2,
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
    const accountQuota = normalizeAccountQuota(
        user.accountQuota,
        user.role === 'admin' ? MAX_ACCOUNT_QUOTA : DEFAULT_ACCOUNT_QUOTA,
    );
    const expiresAt = user.role === 'admin' ? null : (user.expiresAt ?? null);
    return {
        id: user.id,
        username: user.username,
        role: user.role,
        status: user.status,
        accountQuota,
        accountLimit: accountQuota,
        expiresAt,
        isPermanent: expiresAt === null,
        ...(user.cardCode ? { cardCode: user.cardCode } : {}),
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

function isUserExpired(user: UserRecord | null | undefined, now: number = Date.now()): boolean {
    if (!user || user.role === 'admin') return false;
    return Boolean(user.expiresAt && user.expiresAt <= now);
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

function publicCardKey(card: CardKeyRecord, data: UsersData = loadData()): any {
    const usedUser = card.usedBy
        ? data.users.find((user: UserRecord) => user.id === card.usedBy)
        : null;
    const description = card.description || '';
    const base: any = {
        id: card.id,
        code: card.code,
        type: card.type,
        ...(description ? { description, note: description } : {}),
        quota: normalizeAccountQuota(card.quota),
        enabled: card.enabled !== false,
        expiresAt: card.expiresAt ?? null,
        createdAt: card.createdAt,
        ...(card.createdBy ? { createdBy: card.createdBy } : {}),
        ...(card.usedBy ? { usedBy: card.usedBy } : {}),
        usedByUsername: card.usedByUsername || (usedUser ? usedUser.username : ''),
        ...(card.usedAt ? { usedAt: card.usedAt } : {}),
        status: getCardKeyStatus(card),
    };
    if (card.type === 'quota') {
        const value = normalizeAccountQuota(card.value ?? card.quota);
        base.value = value;
        base.quota = value;
        return base;
    }
    const duration = normalizeTimeDuration(card) || {
        days: -1,
        durationValue: -1,
        durationUnit: 'day' as DurationUnit,
        durationMs: null,
        isPermanent: true,
    };
    return {
        ...base,
        ...duration,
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

function parseCardExpiresAt(value: any): { ok: boolean; error?: string; value?: number | null } {
    if (value === undefined || value === null || value === '') return { ok: true, value: null };
    const ts = Number(value);
    if (!Number.isFinite(ts) || ts <= 0) return { ok: false, error: '卡密兑换截止时间无效' };
    if (ts <= Date.now()) return { ok: false, error: '卡密兑换截止时间必须晚于当前时间' };
    return { ok: true, value: Math.floor(ts) };
}

function parseCardCreateInput(input: any): { ok: boolean; error?: string; count?: number; data?: any } {
    const body = input && typeof input === 'object' ? input : {};
    const rawCount = Number.parseInt(body.count, 10);
    const count = Number.isFinite(rawCount) && rawCount > 0
        ? Math.min(rawCount, MAX_CARD_BATCH)
        : 1;
    const description = String(body.description ?? body.note ?? '').trim().slice(0, 120);
    const rawType = body.type;
    const type: CardType = rawType === 'quota' ? 'quota' : 'time';
    const expiresParsed = parseCardExpiresAt(body.expiresAt);
    if (!expiresParsed.ok) return { ok: false, error: expiresParsed.error };

    const base: any = {
        type,
        ...(description ? { description } : {}),
        expiresAt: expiresParsed.value ?? null,
    };

    if (type === 'quota') {
        const rawValue = body.value ?? body.quota ?? body.days;
        const value = Number(rawValue);
        if (!Number.isInteger(value) || value < 1 || value > MAX_ACCOUNT_QUOTA) {
            return { ok: false, error: `配额数量需为 1-${MAX_ACCOUNT_QUOTA} 的整数` };
        }
        base.quota = value;
        base.value = value;
        return { ok: true, count, data: base };
    }

    const legacyMode = rawType === undefined
        && body.durationValue === undefined
        && body.durationUnit === undefined
        && body.isPermanent === undefined
        && body.durationMs === undefined
        && body.days === undefined;
    const duration: NormalizedDuration | null = legacyMode
        ? { days: -1, durationValue: -1, durationUnit: 'day', durationMs: null, isPermanent: true }
        : normalizeTimeDuration(body);
    if (!duration) {
        return { ok: false, error: '时间卡时长需大于 0，或选择永久有效' };
    }

    const rawQuota = body.quota ?? body.initialQuota;
    const quota = rawQuota === undefined || rawQuota === null || rawQuota === ''
        ? DEFAULT_ACCOUNT_QUOTA
        : Number(rawQuota);
    if (!Number.isInteger(quota) || quota < 1 || quota > MAX_ACCOUNT_QUOTA) {
        return { ok: false, error: `注册初始配额需为 1-${MAX_ACCOUNT_QUOTA} 的整数` };
    }

    base.quota = quota;
    base.days = duration.days;
    base.durationValue = duration.durationValue;
    base.durationUnit = duration.durationUnit;
    base.durationMs = duration.durationMs;
    base.isPermanent = duration.isPermanent;
    return { ok: true, count, data: base };
}

function createCardKeyByAdmin(input: any, createdBy: string = DEFAULT_ADMIN_ID): { ok: boolean; error?: string; data?: any; batch?: boolean; count?: number } {
    const parsed = parseCardCreateInput(input);
    if (!parsed.ok || !parsed.data) return { ok: false, error: parsed.error || '卡密参数无效' };
    const data = loadData();
    const createdAt = Date.now();
    const created: CardKeyRecord[] = [];
    for (let i = 0; i < (parsed.count || 1); i++) {
        const card: CardKeyRecord = {
            id: `ck_${crypto.randomBytes(6).toString('hex')}`,
            code: generateCardCode(data),
            ...parsed.data,
            enabled: true,
            createdAt,
            createdBy: String(createdBy || DEFAULT_ADMIN_ID),
        };
        data.cardKeys.push(card);
        created.push(card);
    }
    persistData(data);
    const publicCards = created.map((card: CardKeyRecord) => publicCardKey(card, data));
    const batch = created.length > 1;
    return {
        ok: true,
        data: batch ? publicCards : publicCards[0],
        batch,
        count: created.length,
    };
}

function findCardKey(data: UsersData, idOrCode: string): CardKeyRecord | null {
    const key = String(idOrCode || '').trim();
    if (!key) return null;
    const upper = key.toUpperCase();
    return data.cardKeys.find((card: CardKeyRecord) => card.id === key || card.code === upper) || null;
}

function updateCardKeyByAdmin(idOrCode: string, updates: any): { ok: boolean; error?: string; data?: any } {
    const data = loadData();
    const card = findCardKey(data, idOrCode);
    if (!card) return { ok: false, error: '卡密不存在' };
    const patch = updates && typeof updates === 'object' ? updates : {};
    if (patch.description !== undefined || patch.note !== undefined) {
        card.description = String(patch.description ?? patch.note ?? '').trim().slice(0, 120);
    }
    if (patch.enabled !== undefined) {
        card.enabled = patch.enabled === true;
    }
    if (patch.expiresAt !== undefined) {
        const parsed = parseCardExpiresAt(patch.expiresAt);
        if (!parsed.ok) return { ok: false, error: parsed.error };
        card.expiresAt = parsed.value ?? null;
    }
    persistData(data);
    return { ok: true, data: publicCardKey(card, data) };
}

function deleteCardKeyByAdmin(idOrCode: string): { ok: boolean; error?: string; data?: any } {
    const data = loadData();
    const idx = data.cardKeys.findIndex((card: CardKeyRecord) => {
        const key = String(idOrCode || '').trim();
        return card.id === key || card.code === key.toUpperCase();
    });
    if (idx < 0) return { ok: false, error: '卡密不存在' };
    const [removed] = data.cardKeys.splice(idx, 1);
    persistData(data);
    return { ok: true, data: publicCardKey(removed, data) };
}

function deleteCardKeysBatch(idsOrCodes: any): { ok: boolean; error?: string; deletedCount?: number; notFoundCount?: number; notFound?: string[] } {
    if (!Array.isArray(idsOrCodes) || idsOrCodes.length === 0) {
        return { ok: false, error: '请提供要删除的卡密列表' };
    }
    const data = loadData();
    const keys = Array.from(new Set(idsOrCodes.map((item: any) => String(item || '').trim()).filter(Boolean)));
    if (keys.length === 0) return { ok: false, error: '请提供要删除的卡密列表' };
    let deletedCount = 0;
    const notFound: string[] = [];
    for (const key of keys) {
        const upper = key.toUpperCase();
        const idx = data.cardKeys.findIndex((card: CardKeyRecord) => card.id === key || card.code === upper);
        if (idx < 0) {
            notFound.push(key);
            continue;
        }
        data.cardKeys.splice(idx, 1);
        deletedCount++;
    }
    if (deletedCount > 0) persistData(data);
    return {
        ok: true,
        deletedCount,
        notFoundCount: notFound.length,
        ...(notFound.length > 0 ? { notFound } : {}),
    };
}

function applyCardToUser(user: UserRecord, card: CardKeyRecord, now: number): void {
    if (card.type === 'quota') {
        const add = normalizeAccountQuota(card.value ?? card.quota);
        user.accountQuota = Math.min(MAX_ACCOUNT_QUOTA, normalizeAccountQuota(user.accountQuota) + add);
    } else if (card.isPermanent) {
        user.expiresAt = null;
    } else if (user.expiresAt !== null && user.expiresAt !== undefined) {
        const durationMs = Number(card.durationMs) || 0;
        if (durationMs > 0) {
            user.expiresAt = Math.max(now, Number(user.expiresAt)) + durationMs;
        }
    }
    user.cardCode = card.code;
}

function getUsableCard(data: UsersData, cardKey: string, now: number = Date.now()): { ok: boolean; error?: string; card?: CardKeyRecord } {
    const key = String(cardKey || '').trim().toUpperCase();
    if (!key) return { ok: false, error: '请输入卡密' };
    const card = data.cardKeys.find((item: CardKeyRecord) => item.code === key);
    if (!card) return { ok: false, error: '卡密无效，请检查后重试' };
    if (card.enabled === false) return { ok: false, error: '该卡密已被禁用' };
    if (card.usedBy || card.usedAt) return { ok: false, error: '该卡密已被使用' };
    if (card.expiresAt && card.expiresAt <= now) return { ok: false, error: '该卡密已过期' };
    return { ok: true, card };
}

function markCardUsed(card: CardKeyRecord, user: UserRecord, now: number): void {
    card.usedBy = user.id;
    card.usedByUsername = user.username;
    card.usedAt = now;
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

    const now = Date.now();
    const cardResult = getUsableCard(data, cardKey, now);
    if (!cardResult.ok || !cardResult.card) return { ok: false, error: cardResult.error };
    const card = cardResult.card;
    if (card.type !== 'time') {
        return { ok: false, error: '注册只能使用时间卡密，额度卡密请在续费中使用' };
    }

    const expiresAt = card.isPermanent ? null : now + (Number(card.durationMs) || DAY_MS);
    const user: UserRecord = {
        id: `u_${crypto.randomBytes(6).toString('hex')}`,
        username: name,
        password: security.hashPassword(pwd),
        role: 'user',
        status: 'active',
        accountQuota: normalizeAccountQuota(card.quota),
        expiresAt,
        cardCode: card.code,
        createdAt: now,
        updatedAt: now,
    };
    markCardUsed(card, user, now);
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
        expiresAt: null,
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
    if (isUserExpired(user)) {
        security.clearFailedAttempts(key);
        return { error: 'expired', message: '账号已过期，请续费后重新登录' };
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
    const body = patch && typeof patch === 'object' ? patch : {};

    if (body.status !== undefined) {
        if (body.status !== 'active' && body.status !== 'disabled') return { ok: false, error: '用户状态无效' };
        if (user.role === 'admin' && body.status === 'disabled') return { ok: false, error: '不能禁用管理员账号' };
        user.status = body.status;
    }

    if (body.newUsername !== undefined || body.username !== undefined) {
        const nextName = String(body.newUsername ?? body.username ?? '').trim();
        if (nextName && nextName !== user.username) {
            if (user.role === 'admin') return { ok: false, error: '管理员账号不支持改名' };
            const usernameError = validateUsername(nextName);
            if (usernameError) return { ok: false, error: usernameError };
            if (getUserByUsername(nextName)) return { ok: false, error: '用户名已存在' };
            user.username = nextName;
        }
    }

    if (body.password !== undefined && String(body.password).trim() !== '') {
        const pwd = String(body.password);
        const validation = security.validatePasswordStrength(pwd);
        if (!validation.valid) return { ok: false, error: validation.errors.join('；') };
        user.password = security.hashPassword(pwd);
        user.mustChangePassword = body.forcePasswordChange === true ? true : undefined;
    }

    if (body.accountQuota !== undefined || body.accountLimit !== undefined) {
        const raw = body.accountQuota !== undefined ? body.accountQuota : body.accountLimit;
        const quota = Number(raw);
        if (!Number.isInteger(quota) || quota < 1 || quota > MAX_ACCOUNT_QUOTA) {
            return { ok: false, error: `配额需为 1-${MAX_ACCOUNT_QUOTA} 的整数` };
        }
        if (user.role !== 'admin') user.accountQuota = quota;
    }

    if (body.isPermanent === true) {
        if (user.role !== 'admin') user.expiresAt = null;
    } else if (body.expiresAt !== undefined) {
        if (body.expiresAt === null || body.expiresAt === '') {
            if (user.role !== 'admin') user.expiresAt = null;
        } else {
            const ts = Number(body.expiresAt);
            if (!Number.isFinite(ts) || ts <= 0) return { ok: false, error: '有效期时间无效' };
            if (user.role !== 'admin') user.expiresAt = Math.floor(ts);
        }
    }

    // 角色不再允许通过管理端修改：注册和创建的用户一律为普通用户。
    user.updatedAt = Date.now();
    persistData(data);
    return { ok: true, data: publicUser(user) };
}

function renewUserInternal(
    finder: (data: UsersData) => UserRecord | undefined,
    cardCode: string,
): { ok: boolean; error?: string; data?: any } {
    const data = loadData();
    const user = finder(data);
    if (!user) return { ok: false, error: '用户不存在' };
    if (user.role === 'admin') return { ok: false, error: '管理员账号无需续费' };
    const now = Date.now();
    const cardResult = getUsableCard(data, cardCode, now);
    if (!cardResult.ok || !cardResult.card) return { ok: false, error: cardResult.error };
    const card = cardResult.card;
    applyCardToUser(user, card, now);
    markCardUsed(card, user, now);
    user.updatedAt = now;
    persistData(data);
    return {
        ok: true,
        data: {
            user: publicUser(user),
            card: publicCardKey(card, data),
            cardType: card.type,
        },
    };
}

function renewUser(userId: string, cardCode: string): { ok: boolean; error?: string; data?: any } {
    return renewUserInternal(
        (data: UsersData) => data.users.find((user: UserRecord) => user.id === String(userId || '')),
        cardCode,
    );
}

function renewUserByUsername(username: string, cardCode: string): { ok: boolean; error?: string; data?: any } {
    const key = String(username || '').trim().toLowerCase();
    return renewUserInternal(
        (data: UsersData) => data.users.find((user: UserRecord) => user.username.toLowerCase() === key),
        cardCode,
    );
}

function verifyCardOwnership(username: string, cardCode: string): { ok: boolean; error?: string; data?: any } {
    const data = loadData();
    const user = getUserByUsername(username);
    if (!user) return { ok: false, error: '用户名或卡密错误' };
    const card = findCardKey(data, cardCode);
    if (!card) return { ok: false, error: '用户名或卡密错误' };
    const belongs = card.usedBy === user.id
        || String(card.usedByUsername || '').toLowerCase() === user.username.toLowerCase();
    if (!belongs) return { ok: false, error: '卡密不属于该用户' };
    return { ok: true, data: { user: publicUser(user), card: publicCardKey(card, data) } };
}

function resetPasswordByCard(username: string, cardCode: string, newPassword: string): { ok: boolean; error?: string; message?: string; data?: any } {
    const ownership = verifyCardOwnership(username, cardCode);
    if (!ownership.ok) return ownership;
    const data = loadData();
    const user = data.users.find((item: UserRecord) => item.id === String(ownership.data?.user?.id || ''));
    if (!user) return { ok: false, error: '用户不存在' };
    const validation = security.validatePasswordStrength(String(newPassword || ''));
    if (!validation.valid) return { ok: false, error: validation.errors.join('；') };
    user.password = security.hashPassword(String(newPassword || ''));
    user.mustChangePassword = undefined;
    user.updatedAt = Date.now();
    security.clearFailedAttempts(attemptKey(user.id));
    persistData(data);
    return { ok: true, message: '密码重置成功', data: { user: publicUser(user) } };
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

function clearExpiredUsers(): { ok: boolean; deletedCount: number; deletedUsers: string[]; deletedUserIds: string[] } {
    const data = loadData();
    const now = Date.now();
    const deleted: UserRecord[] = [];
    data.users = data.users.filter((user: UserRecord) => {
        if (isUserExpired(user, now)) {
            deleted.push(user);
            return false;
        }
        return true;
    });
    if (deleted.length > 0) persistData(data);
    return {
        ok: true,
        deletedCount: deleted.length,
        deletedUsers: deleted.map((user: UserRecord) => user.username),
        deletedUserIds: deleted.map((user: UserRecord) => user.id),
    };
}

function checkRateLimit(ip: string): { allowed: boolean; remainingMs?: number; message?: string } {
    return security.checkRateLimit(ip);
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
    isUserExpired,
    getRegistrationSettings,
    setRegistrationSettings,
    validateLogin,
    registerUser,
    createUserByAdmin,
    listCardKeys,
    createCardKeyByAdmin,
    updateCardKeyByAdmin,
    deleteCardKeyByAdmin,
    deleteCardKeysBatch,
    renewUser,
    renewUserByUsername,
    verifyCardOwnership,
    resetPasswordByCard,
    changePassword,
    resetPasswordByAdmin,
    updateUserByAdmin,
    deleteUserByAdmin,
    clearExpiredUsers,
    checkRateLimit,
    isDefaultAdmin,
    markPasswordChanged,
    DEFAULT_ADMIN_ID,
    DEFAULT_ACCOUNT_QUOTA,
};
