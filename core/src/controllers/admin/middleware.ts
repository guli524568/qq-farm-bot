import type { NextFunction, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

const crypto = require('node:crypto');
const store = require('../../models/store');
const userStore = require('../../models/user-store');
const { normalizeAccountRef, resolveAccountId } = require('../../services/account-resolver');
const authContext = require('../../services/auth-context');
const { runWithAuth, getCurrentAuth, isAdminAuth, filterAccountsForAuth, createForbiddenError } = authContext;

interface AuthenticatedRequest extends Request {
    adminToken?: string;
    authUser?: any;
}

function getClientIp(req: Request): string {
    const cfIp = req.headers['cf-connecting-ip'];
    if (cfIp) return String(cfIp).trim();
    const realIp = req.headers['x-real-ip'];
    if (realIp) return String(realIp).trim();
    const forwarded = req.headers['x-forwarded-for'];
    if (forwarded) {
        const first = String(forwarded).split(',').map(item => item.trim()).find(Boolean);
        if (first) return first;
    }
    const address = req.ip || (req as any).connection?.remoteAddress || req.socket?.remoteAddress;
    return String(address || 'unknown').replace(/^::ffff:/, '');
}

const issueToken = (): string => crypto.randomBytes(24).toString('hex');

function findSession(ctx: AdminContext, token: string): any {
    if (!token) return null;
    if (ctx.sessions && typeof ctx.sessions.get === 'function') {
        const existing = ctx.sessions.get(token);
        if (existing) return existing;
    }
    // 兼容旧代码/测试只往 tokens 里塞字符串的场景：无会话记录时按管理员会话处理。
    if (ctx.tokens.has(token)) {
        const legacy = { token, userId: 'admin', username: 'admin', role: 'admin', createdAt: Date.now() };
        if (ctx.sessions && typeof ctx.sessions.set === 'function') ctx.sessions.set(token, legacy);
        return legacy;
    }
    return null;
}

function createSession(ctx: AdminContext, user: any): any {
    const token = issueToken();
    const session = {
        token,
        userId: String(user.id || user.userId || ''),
        username: String(user.username || ''),
        role: user.role === 'admin' ? 'admin' : 'user',
        createdAt: Date.now(),
    };
    ctx.tokens.add(token);
    if (ctx.sessions && typeof ctx.sessions.set === 'function') ctx.sessions.set(token, session);
    return session;
}

function revokeUserSessions(ctx: AdminContext, userId: string, keepToken = ''): number {
    let revoked = 0;
    const uid = String(userId || '');
    if (ctx.sessions && typeof ctx.sessions.entries === 'function') {
        for (const [token, session] of ctx.sessions.entries()) {
            if (token === keepToken) continue;
            if (String(session?.userId || '') === uid) {
                ctx.sessions.delete(token);
                ctx.tokens.delete(token);
                revoked++;
                if (ctx.io) {
                    for (const socket of ctx.io.sockets.sockets.values()) {
                        if (String((socket.data as any).adminToken || '') === token || String((socket.data as any).userId || '') === uid) {
                            socket.disconnect(true);
                        }
                    }
                }
            }
        }
    }
    return revoked;
}

function disconnectTokenSockets(ctx: AdminContext, token: string): void {
    if (!ctx.io || !token) return;
    for (const socket of ctx.io.sockets.sockets.values()) {
        if (String((socket.data as any).adminToken || '') === token) {
            socket.disconnect(true);
        }
    }
}

function invalidateSessionToken(ctx: AdminContext, token: string): void {
    if (!token) return;
    ctx.tokens.delete(token);
    if (ctx.sessions && typeof ctx.sessions.delete === 'function') ctx.sessions.delete(token);
    disconnectTokenSockets(ctx, token);
}

function getSessionRejection(session: any): { status: number; error: string; reason?: string } | null {
    if (!session) return { status: 401, error: 'Unauthorized', reason: 'missing_session' };
    const user = userStore.getUserRecordById(String(session.userId || ''));
    if (!user) return { status: 401, error: '登录状态已失效，请重新登录', reason: 'user_missing' };
    if (user.status === 'disabled') {
        return { status: 403, error: '账号已被禁用，请联系管理员', reason: 'disabled' };
    }
    if (user.role !== 'admin' && user.expiresAt && user.expiresAt <= Date.now()) {
        return { status: 403, error: '账号已过期，请续费后重新登录', reason: 'expired' };
    }
    return null;
}

function createAuthRequired(ctx: AdminContext) {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
        const token = String(req.headers['x-admin-token'] || '');
        const session = findSession(ctx, token);
        if (!token || !session) {
            res.status(401).json({ ok: false, error: 'Unauthorized' });
            return;
        }
        const rejection = getSessionRejection(session);
        if (rejection) {
            invalidateSessionToken(ctx, token);
            res.status(rejection.status).json({ ok: false, error: rejection.error, errorType: rejection.reason });
            return;
        }
        const liveUser = userStore.getUserRecordById(String(session.userId || ''));
        if (liveUser) {
            session.username = liveUser.username;
            session.role = liveUser.role;
        }
        req.adminToken = token;
        req.authUser = session;
        runWithAuth(session, () => next());
    };
}

function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
    const auth = req.authUser || getCurrentAuth();
    if (!auth || auth.role !== 'admin') {
        res.status(403).json({ ok: false, error: '需要管理员权限' });
        return;
    }
    next();
}

function getAccountList(ctx: AdminContext): any[] {
    let accounts: any[] = [];
    try {
        if (ctx.provider && typeof ctx.provider.getAccounts === 'function') {
            const data = ctx.provider.getAccounts();
            if (Array.isArray(data?.accounts)) accounts = data.accounts;
            else accounts = fallbackAccountList();
        } else {
            accounts = fallbackAccountList();
        }
    } catch {
        accounts = fallbackAccountList();
    }
    return filterAccountsForAuth(accounts);
}

function fallbackAccountList(): any[] {
    const data = store.getAccounts ? store.getAccounts() : { accounts: [] };
    return Array.isArray(data.accounts) ? data.accounts : [];
}

function getAccountIds(ctx: AdminContext): string[] {
    return getAccountList(ctx).map((account: any) => String(account.id || '')).filter(Boolean);
}

const isSoftRuntimeError = (err: any): boolean => {
    const message = String(typeof err === 'string' ? err : err?.message || '');
    return message === '账号未运行' || message === 'API Timeout';
};

function isGatewayProtocolError(err: any): boolean {
    const message = String(typeof err === 'string' ? err : err?.message || '').trim();
    return String(err?.name || '') === 'GatewayError'
        || typeof err?.errorMessage === 'string'
        || typeof err?.error_message === 'string'
        || /^(?:[\w-]+\.)+[\w-]+(?:\s+(?:\S.*?)??)?\bcode=\d+(?:\s|$)/.test(message);
}

function getProtocolErrorMessage(err: any): string {
    const direct = String(err?.errorMessage || err?.error_message || '').trim();
    if (direct) return direct;

    const message = String(typeof err === 'string' ? err : err?.message || '').trim();
    if (!isGatewayProtocolError(err)) return '';
    return message.match(/\bcode=\d+\b([^\n]*)$/)?.[1]?.trim() || '';
}

function handleApiError(res: Response, err: any): void {
    const protocolMessage = getProtocolErrorMessage(err);
    const payload: any = {
        ok: false,
        error: protocolMessage || (typeof err === 'string' ? err : err?.message) || 'Unknown error',
    };
    if (protocolMessage) payload.errorMessage = protocolMessage;
    const errorCode = Number(err?.code);
    if (Number.isFinite(errorCode) && errorCode !== 0) payload.errorCode = errorCode;
    const status = Number(err?.status || err?.statusCode || 0);
    if (Number.isFinite(status) && status >= 400 && status < 500) {
        res.status(status).json(payload);
        return;
    }
    if (isSoftRuntimeError(err) || isGatewayProtocolError(err)) {
        res.json(payload);
        return;
    }
    res.status(500).json(payload);
}

function resolveAccId(ctx: AdminContext, rawRef: any): string {
    const input = normalizeAccountRef(rawRef);
    if (!input) return '';
    const auth = getCurrentAuth();
    const admin = isAdminAuth(auth);
    if (admin && ctx.provider && typeof ctx.provider.resolveAccountId === 'function') {
        const resolvedByProvider = normalizeAccountRef(ctx.provider.resolveAccountId(input));
        if (resolvedByProvider) return resolvedByProvider;
    }
    const resolved = resolveAccountId(getAccountList(ctx), input);
    if (!admin) {
        if (!resolved) throw createForbiddenError('账号不存在或无权访问');
        return normalizeAccountRef(resolved);
    }
    return normalizeAccountRef(resolved) || input;
}

function getAccId(ctx: AdminContext, req: Request): string {
    return resolveAccId(ctx, req.headers['x-account-id']);
}

function buildKnownFriendGidSettings(accountId: string): {
    knownFriendGids: any[];
    knownFriendGidSyncCooldownSec: number;
    friendsListCacheTtlSec: number;
} {
    return {
        knownFriendGids: store.getKnownFriendGids(accountId),
        knownFriendGidSyncCooldownSec: store.getKnownFriendGidSyncCooldownSec(accountId),
        friendsListCacheTtlSec: store.getFriendsListCacheTtlSec(accountId),
    };
}

module.exports = {
    getClientIp,
    issueToken,
    findSession,
    createSession,
    revokeUserSessions,
    invalidateSessionToken,
    getSessionRejection,
    createAuthRequired,
    requireAdmin,
    getAccountList,
    getAccountIds,
    isSoftRuntimeError,
    isGatewayProtocolError,
    getProtocolErrorMessage,
    handleApiError,
    resolveAccId,
    getAccId,
    buildKnownFriendGidSettings,
    getCurrentAuth,
    isAdminAuth,
    filterAccountsForAuth,
    createForbiddenError,
};
