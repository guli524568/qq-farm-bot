import type { Application, Request, Response } from 'express';
export {};

const announcements = require('../../models/store/announcements');
const { requireAdmin } = require('./middleware');
const { createModuleLogger } = require('../../services/logger');

const logger = createModuleLogger('admin');

/**
 * 面板公告接口。
 *
 * GET  /api/announcements 所有登录用户都可读历史记录（全局鉴权中间件在 auth-routes 注册）。
 * POST /api/announcements 仅管理员可发布，路由内显式再挂 requireAdmin 双重保险。
 * DELETE /api/announcements/:id 仅管理员可删除历史公告。
 */
function mountAnnouncementRoutes(app: Application): void {
    app.get('/api/announcements', (_req: Request, res: Response) => {
        try {
            res.json({ ok: true, data: announcements.getAnnouncements() });
        } catch (error: any) {
            logger.error('读取公告失败', { error: String(error?.message || error) });
            res.status(500).json({ ok: false, error: '读取公告失败，请稍后重试' });
        }
    });

    app.post('/api/announcements', requireAdmin, (req: Request, res: Response) => {
        const authUser: any = (req as any).authUser || {};
        const result = announcements.createAnnouncement({
            title: req.body?.title,
            content: req.body?.content,
            loginPopup: req.body?.loginPopup === true,
            createdBy: authUser.userId || '',
            createdByName: authUser.username || '',
        });
        if (!result.ok) {
            res.status(400).json({ ok: false, error: result.error });
            return;
        }
        res.status(201).json({ ok: true, data: result.data });
    });

    app.delete('/api/announcements/:id', requireAdmin, (req: Request, res: Response) => {
        try {
            const result = announcements.deleteAnnouncement(req.params?.id);
            if (!result.ok) {
                res.status(result.status || 400).json({ ok: false, error: result.error });
                return;
            }
            res.json({ ok: true, data: result.data });
        } catch (error: any) {
            logger.error('删除公告失败', { error: String(error?.message || error) });
            res.status(500).json({ ok: false, error: '删除公告失败，请稍后重试' });
        }
    });
}

module.exports = { mountAnnouncementRoutes };