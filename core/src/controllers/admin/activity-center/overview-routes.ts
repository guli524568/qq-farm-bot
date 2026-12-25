import type { Request } from 'express';
import type { ActivityRouteContext } from './types';

export function mountActivityOverviewRoutes({ app, ctx, withAccount, mountGet }: ActivityRouteContext): void {
    mountGet('/api/activity-center/activities', 'getActivityDirectorySnapshot');
    mountGet('/api/activity-center/ranch-activities', 'getRanchActivityDirectorySnapshot');
    mountGet('/api/activity-center/snapshot', 'getActivityCenterSnapshot');
    app.get('/api/activity-center/group', withAccount((accountId: string, req: Request) => {
        const groupId = String(req.query.groupId ?? req.query.group_id ?? '').trim();
        const scene = req.query.scene ?? req.query.gameSceneId ?? 1;
        return ctx.provider.getActivityGroupDetail(accountId, groupId, scene);
    }));
}
