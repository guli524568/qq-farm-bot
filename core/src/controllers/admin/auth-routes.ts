import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

const { version } = require('../../../package.json');
const path = require('node:path');
const { getRuntimeConfig } = require('../../config/config');
const { getSchedulerRegistrySnapshot } = require('../../services/scheduler');
const { createModuleLogger } = require('../../services/logger');
const { readRepoVersion } = require('../../services/web-build-info');
const userStore = require('../../models/user-store');

const {
    getClientIp,
    findSession,
    createSession,
    revokeUserSessions,
    createAuthRequired,
    getAccId,
    handleApiError,
} = require('./middleware');

const adminLogger = createModuleLogger('admin');

function mountAuthRoutes(app: Application, ctx: AdminContext): void {
    const authRequired = createAuthRequired(ctx);

    app.get('/api/auth/registration-config', (_req: Request, res: Response) => {
        res.json({ ok: true, data: userStore.getRegistrationSettings() });
    });

    app.post('/api/register', (req: Request, res: Response) => {
        const { username, password, cardKey } = req.body || {};
        if (!username || !password || !cardKey) {
            return res.status(400).json({ ok: false, error: '请输入用户名、密码和卡密' });
        }
        const result = userStore.registerUser(String(username), String(password), String(cardKey));
        if (!result.ok) return res.status(400).json({ ok: false, error: result.error });
        adminLogger.info('新用户注册', { username: result.data?.username, ip: getClientIp(req) });
        return res.status(201).json({ ok: true, data: result.data, message: '注册成功，请登录' });
    });

    app.post('/api/login', (req: Request, res: Response) => {
        const { username, password } = req.body || {};
        if (!username || !password) {
            return res.status(401).json({ ok: false, error: '请输入用户名和密码' });
        }

        const clientIp = getClientIp(req);
        const result = userStore.validateLogin(String(username), String(password), clientIp);
        if (result?.error) {
            const statusCode = result.error === 'rate_limit' ? 429
                : result.error === 'locked' ? 423
                    : result.error === 'disabled' || result.error === 'expired' ? 403 : 401;
            adminLogger.warn('登录失败', { username, error: result.error, ip: clientIp });
            return res.status(statusCode).json({
                ok: false,
                error: result.message,
                errorType: result.error,
                remainingMs: result.remainingMs,
                remainingAttempts: result.remainingAttempts,
            });
        }

        const session = createSession(ctx, result);
        adminLogger.info(result.role === 'admin' ? '管理员登录成功' : '用户登录成功', {
            username: result.username,
            role: result.role,
            ip: clientIp,
        });
        return res.json({
            ok: true,
            data: {
                token: session.token,
                role: session.role,
                user: { id: session.userId, username: session.username, role: session.role },
                mustChangePassword: result.mustChangePassword === true,
            },
        });
    });

    app.post('/api/user/change-password', authRequired, (req: Request, res: Response) => {
        const { oldPassword, newPassword } = req.body || {};
        if (!oldPassword || !newPassword) {
            return res.status(400).json({ ok: false, error: '请提供原密码和新密码' });
        }
        const authUser: any = (req as any).authUser || {};
        const result = userStore.changePassword(String(authUser.userId || ''), String(oldPassword), String(newPassword));
        if (result.ok) {
            revokeUserSessions(ctx, String(authUser.userId || ''));
            ctx.tokens.clear();
        }
        return res.json(result);
    });

    app.post('/api/user/renew', authRequired, (req: Request, res: Response) => {
        try {
            const authUser: any = (req as any).authUser || {};
            const { cardCode } = req.body || {};
            if (!cardCode) return res.status(400).json({ ok: false, error: '请输入续费卡密' });
            const result = userStore.renewUser(String(authUser.userId || ''), String(cardCode));
            if (!result.ok) return res.status(400).json({ ok: false, error: result.error });
            return res.json({ ok: true, data: result.data });
        } catch (e: any) {
            return handleApiError(res, e);
        }
    });

    app.post('/api/public/renew', (req: Request, res: Response) => {
        try {
            const ip = getClientIp(req);
            const rateLimit = userStore.checkRateLimit(ip);
            if (!rateLimit.allowed) {
                return res.status(429).json({
                    ok: false,
                    error: rateLimit.message,
                    errorType: 'rate_limit',
                    remainingMs: rateLimit.remainingMs,
                });
            }
            const { username, cardCode } = req.body || {};
            if (!username) return res.status(400).json({ ok: false, error: '请输入用户名' });
            if (!cardCode) return res.status(400).json({ ok: false, error: '请输入续费卡密' });
            const result = userStore.renewUserByUsername(String(username), String(cardCode));
            if (!result.ok) return res.status(400).json({ ok: false, error: result.error });
            adminLogger.info('公开续费成功', {
                username: String(username || ''),
                cardType: result.data?.cardType || null,
                ip,
            });
            return res.json({ ok: true, data: result.data });
        } catch (e: any) {
            return handleApiError(res, e);
        }
    });

    app.post('/api/public/reset-password/verify', (req: Request, res: Response) => {
        try {
            const ip = getClientIp(req);
            const rateLimit = userStore.checkRateLimit(ip);
            if (!rateLimit.allowed) {
                return res.status(429).json({
                    ok: false,
                    error: rateLimit.message,
                    errorType: 'rate_limit',
                    remainingMs: rateLimit.remainingMs,
                });
            }
            const { username, cardCode } = req.body || {};
            if (!username || !cardCode) return res.status(400).json({ ok: false, error: '请提供用户名和卡密' });
            const result = userStore.verifyCardOwnership(String(username), String(cardCode));
            if (!result.ok) return res.status(400).json({ ok: false, error: result.error });
            return res.json({ ok: true });
        } catch (e: any) {
            return handleApiError(res, e);
        }
    });

    app.post('/api/public/reset-password/confirm', (req: Request, res: Response) => {
        try {
            const ip = getClientIp(req);
            const rateLimit = userStore.checkRateLimit(ip);
            if (!rateLimit.allowed) {
                return res.status(429).json({
                    ok: false,
                    error: rateLimit.message,
                    errorType: 'rate_limit',
                    remainingMs: rateLimit.remainingMs,
                });
            }
            const { username, cardCode, newPassword } = req.body || {};
            if (!username || !cardCode || !newPassword) {
                return res.status(400).json({ ok: false, error: '请提供用户名、卡密和新密码' });
            }
            const result = userStore.resetPasswordByCard(String(username), String(cardCode), String(newPassword));
            if (!result.ok) return res.status(400).json({ ok: false, error: result.error });
            const userId = String(result.data?.user?.id || '');
            if (userId) revokeUserSessions(ctx, userId);
            adminLogger.info('找回密码重置成功', { username: String(username || ''), ip });
            return res.json({ ok: true, message: result.message || '密码重置成功' });
        } catch (e: any) {
            return handleApiError(res, e);
        }
    });

    app.use('/api', (req: Request, res: Response, next: any) => {
        if (
            req.path === '/login'
            || req.path === '/register'
            || req.path === '/auth/registration-config'
            || req.path === '/public/renew'
            || req.path === '/public/reset-password/verify'
            || req.path === '/public/reset-password/confirm'
            || req.path === '/game-version'
            || req.path === '/version'
        ) return next();
        return authRequired(req, res, next);
    });

    app.get('/api/ping', (_req: Request, res: Response) => {
        res.json({ ok: true, data: { ok: true, uptime: process.uptime(), version } });
    });

    /**
     * 面板版本号：读仓库根 `version.json`，**不信构建期常量**。
     */
    app.get('/api/version', (_req: Request, res: Response) => {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        const candidates = [
            process.env.FARM_REPO_ROOT,
            path.join(__dirname, '..', '..', '..', '..'),
            path.join(__dirname, '..', '..'),
        ].filter(Boolean) as string[];
        let info = null;
        for (const dir of candidates) {
            info = readRepoVersion(dir);
            if (info) break;
        }
        res.json({ ok: true, data: info || { version: '', build: 0, label: '', updatedAt: '' } });
    });

    app.get('/api/game-version', (_req: Request, res: Response) => {
        const { clientVersion, wxClientVersion } = getRuntimeConfig();
        res.json({ ok: true, clientVersion, wxClientVersion, botVersion: version });
    });

    app.get('/api/auth/validate', (req: Request, res: Response) => {
        const authUser: any = (req as any).authUser || {};
        res.json({ ok: true, data: { valid: true, user: userStore.getUserInfo(authUser.userId) } });
    });

    app.get('/api/scheduler', async (req: Request, res: Response) => {
        try {
            const id = getAccId(ctx, req);
            if (ctx.provider && typeof ctx.provider.getSchedulerStatus === 'function') {
                const data = await ctx.provider.getSchedulerStatus(id);
                return res.json({ ok: true, data });
            }
            return res.json({
                ok: true,
                data: {
                    runtime: getSchedulerRegistrySnapshot(),
                    worker: null,
                    workerError: 'DataProvider does not support scheduler status',
                },
            });
        } catch (e: any) {
            return handleApiError(res, e);
        }
    });

    app.post('/api/logout', (req: Request, res: Response) => {
        const token = (req as any).adminToken;
        if (token) {
            ctx.tokens.delete(token);
            if (ctx.sessions && typeof ctx.sessions.delete === 'function') ctx.sessions.delete(token);
        }
        if (ctx.io && token) {
            for (const socket of ctx.io.sockets.sockets.values()) {
                if (String((socket.data as any).adminToken || '') === String(token)) socket.disconnect(true);
            }
        }
        res.json({ ok: true });
    });

    app.get('/api/user/me', (req: Request, res: Response) => {
        const authUser: any = (req as any).authUser || findSession(ctx, String(req.headers['x-admin-token'] || '')) || {};
        const info = userStore.getUserInfo(String(authUser.userId || '')) || {
            id: authUser.userId || '',
            username: authUser.username || '',
            role: authUser.role || 'user',
        };
        res.json({ ok: true, data: info });
    });
}

module.exports = { mountAuthRoutes };
