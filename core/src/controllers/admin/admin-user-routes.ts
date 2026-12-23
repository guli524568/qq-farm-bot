import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

const userStore = require('../../models/user-store');
const store = require('../../models/store');
const { clearAccountRuntimeState } = require('../../services/account-runtime-state');
const { getCurrentAuth } = require('../../services/auth-context');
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
            // 管理端创建的用户固定为普通用户，默认配额 1，可在卡密管理中按需生成更高配额。
            const result = userStore.createUserByAdmin(String(username), String(password), quota);
            if (!result.ok) return res.status(400).json({ ok: false, error: result.error });
            res.status(201).json({ ok: true, data: result.data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/admin/users/clear-expired', requireAdmin, (req: Request, res: Response) => {
        try {
            const auth: any = (req as any).authUser || getCurrentAuth() || {};
            const result = userStore.clearExpiredUsers();
            if (result.ok && result.deletedCount > 0) {
                const adminId = String(auth.userId || 'admin');
                for (const userId of result.deletedUserIds || []) {
                    const targetId = String(userId || '');
                    if (!targetId) continue;
                    try {
                        store.transferAccountsOwnership(targetId, adminId);
                    } catch {
                        // 账号转交失败不阻断用户清理
                    }
                    revokeUserSessions(ctx, targetId);
                }
            }
            res.json(result);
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
            const before = userStore.getUserRecordById(targetId);
            if (!before) return res.status(404).json({ ok: false, error: '用户不存在' });
            const result = userStore.updateUserByAdmin(targetId, body);
            if (!result.ok) return res.status(400).json({ ok: false, error: result.error });
            const usernameChanged = body.newUsername !== undefined || body.username !== undefined;
            if (body.status === 'disabled' || body.password || usernameChanged) {
                revokeUserSessions(ctx, targetId);
            }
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

    app.post('/api/admin/users/:id/renew', requireAdmin, (req: Request, res: Response) => {
        try {
            const targetId = String(req.params.id || '');
            const { cardCode } = req.body || {};
            if (!cardCode) return res.status(400).json({ ok: false, error: '请输入续费卡密' });
            const result = userStore.renewUser(targetId, String(cardCode));
            if (!result.ok) return res.status(400).json({ ok: false, error: result.error });
            res.json({ ok: true, data: result.data });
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
            res.status(201).json({
                ok: true,
                data: result.data,
                batch: result.batch === true,
                count: result.count || 1,
            });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/admin/card-keys/batch-delete', requireAdmin, (req: Request, res: Response) => {
        try {
            const body = req.body || {};
            const ids = body.ids ?? body.codes;
            const result = userStore.deleteCardKeysBatch(ids);
            if (!result.ok) return res.status(400).json({ ok: false, error: result.error });
            res.json(result);
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.patch('/api/admin/card-keys/:id', requireAdmin, (req: Request, res: Response) => {
        try {
            const result = userStore.updateCardKeyByAdmin(String(req.params.id || ''), req.body || {});
            if (!result.ok) {
                const status = result.error === '卡密不存在' ? 404 : 400;
                return res.status(status).json({ ok: false, error: result.error });
            }
            res.json({ ok: true, data: result.data });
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
