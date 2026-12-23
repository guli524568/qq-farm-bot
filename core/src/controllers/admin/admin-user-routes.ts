import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

const userStore = require('../../models/user-store');
const store = require('../../models/store');
const { clearAccountRuntimeState } = require('../../services/account-runtime-state');
const { getCurrentAuth, createForbiddenError } = require('../../services/auth-context');
const { handleApiError, revokeUserSessions, requireAdmin } = require('./middleware');

function mountAdminUserRoutes(app: Application, ctx: AdminContext): void {
    app.get('/api/admin/users', requireAdmin, (_req: Request, res: Response) => {
        try {
            const accounts = Array.isArray(store.getAccounts()?.accounts) ? store.getAccounts().accounts : [];
            const byOwner = new Map<string, any[]>();
            for (const account of accounts) {
                const owner = String(account.ownerId || 'admin');
                if (!byOwner.has(owner)) byOwner.set(owner, []);
                byOwner.get(owner)!.push({ id: String(account.id), name: String(account.name || ''), platform: String(account.platform || '') });
            }
            const users = userStore.listUsers().map((user: any) => {
                const owned = byOwner.get(String(user.id || '')) || [];
                return { ...user, accountCount: owned.length, accounts: owned };
            });
            res.json({ ok: true, data: { users, settings: userStore.getRegistrationSettings() } });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/admin/users', requireAdmin, (req: Request, res: Response) => {
        try {
            const { username, password, quota } = req.body || {};
            if (!username || !password) return res.status(400).json({ ok: false, error: '请输入用户名和密码' });
            // 管理端创建的用户固定为普通用户，配额默认 1，可在卡密管理中按需生成更高配额。
            const result = userStore.createUserByAdmin(String(username), String(password), quota);
            if (!result.ok) return res.status(400).json({ ok: false, error: result.error });
            res.status(201).json({ ok: true, data: result.data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.patch('/api/admin/users/:id', requireAdmin, (req: Request, res: Response) => {
        try {
            const targetId = String(req.params.id || '');
            const auth: any = (req as any).authUser || getCurrentAuth() || {};
            const body = req.body || {};
            if (targetId === String(auth.userId || '') && body.status === 'disabled') {
                return res.status(400).json({ ok: false, error: '不能禁用当前登录的管理员账号' });
            }
            const result = userStore.updateUserByAdmin(targetId, body);
            if (!result.ok) return res.status(400).json({ ok: false, error: result.error });
            if (body.status === 'disabled') revokeUserSessions(ctx, targetId);
            res.json({ ok: true, data: result.data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/admin/users/:id/reset-password', requireAdmin, (req: Request, res: Response) => {
        try {
            const targetId = String(req.params.id || '');
            const { newPassword } = req.body || {};
            if (!newPassword) return res.status(400).json({ ok: false, error: '请输入新密码' });
            const result = userStore.resetPasswordByAdmin(targetId, String(newPassword));
            if (!result.ok) return res.status(400).json({ ok: false, error: result.error });
            revokeUserSessions(ctx, targetId);
            res.json({ ok: true, message: result.message || '密码已重置' });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.delete('/api/admin/users/:id', requireAdmin, (req: Request, res: Response) => {
        try {
            const targetId = String(req.params.id || '');
            const auth: any = (req as any).authUser || getCurrentAuth() || {};
            if (targetId === String(auth.userId || '')) {
                return res.status(400).json({ ok: false, error: '不能删除当前登录的账号' });
            }
            const target = userStore.getUserRecordById(targetId);
            if (!target) return res.status(404).json({ ok: false, error: '用户不存在' });
            if (target.role === 'admin') return res.status(400).json({ ok: false, error: '不能删除管理员账号' });
            const deleteAccounts = String(req.query.deleteAccounts || '') === '1' || req.body?.deleteAccounts === true;
            const owned = (store.getAccounts()?.accounts || []).filter((account: any) => String(account.ownerId || '') === targetId);
            if (deleteAccounts) {
                for (const account of owned) {
                    try {
                        if (ctx.provider && typeof ctx.provider.stopAccount === 'function') ctx.provider.stopAccount(account.id);
                        store.deleteAccount(account.id);
                        clearAccountRuntimeState(account.id);
                    } catch {
                        // 单个账号清理失败不阻断用户删除，后面仍会转交剩余账号
                    }
                }
            }
            const result = userStore.deleteUserByAdmin(targetId);
            if (!result.ok) return res.status(400).json({ ok: false, error: result.error });
            const moved = store.transferAccountsOwnership(targetId, String(auth.userId || 'admin'));
            revokeUserSessions(ctx, targetId);
            res.json({ ok: true, data: { user: result.data, deletedAccounts: deleteAccounts ? owned.length : 0, transferredAccounts: moved } });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.get('/api/admin/card-keys', requireAdmin, (_req: Request, res: Response) => {
        try {
            res.json({ ok: true, data: { cards: userStore.listCardKeys() } });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/admin/card-keys', requireAdmin, (req: Request, res: Response) => {
        try {
            const auth: any = (req as any).authUser || getCurrentAuth() || {};
            const result = userStore.createCardKeyByAdmin(req.body || {}, String(auth.userId || 'admin'));
            if (!result.ok) return res.status(400).json({ ok: false, error: result.error });
            res.status(201).json({ ok: true, data: result.data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.delete('/api/admin/card-keys/:id', requireAdmin, (req: Request, res: Response) => {
        try {
            const result = userStore.deleteCardKeyByAdmin(String(req.params.id || ''));
            if (!result.ok) return res.status(404).json({ ok: false, error: result.error });
            res.json({ ok: true, data: result.data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.get('/api/admin/registration-settings', requireAdmin, (_req: Request, res: Response) => {
        res.json({ ok: true, data: userStore.getRegistrationSettings() });
    });

    app.post('/api/admin/registration-settings', requireAdmin, (req: Request, res: Response) => {
        try {
            const data = userStore.setRegistrationSettings(req.body || {});
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });
}

module.exports = { mountAdminUserRoutes };
