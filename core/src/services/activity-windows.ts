import type { ActivityWindow, SellConditionContext } from '../config/sell-conditions';

export {};

const { sendMsgAsync, networkEvents } = require('../utils/network');
const { types } = require('../utils/proto');
const { getServerTimeSec, logWarn, toNum } = require('../utils/utils');

const CACHE_TTL_MS = 5 * 60 * 1000;
const RETRY_LOG_INTERVAL_MS = 60 * 1000;

let activityWindows: ReadonlyMap<string, ActivityWindow> = new Map();
let loadedAt = 0;
let pendingRefresh: Promise<ReadonlyMap<string, ActivityWindow>> | null = null;
let lastFailureLogAt = 0;

function decodeActivityWindows(reply: any): ReadonlyMap<string, ActivityWindow> {
    const rows: any[] = Array.isArray(reply?.activity_windows) ? reply.activity_windows : [];
    const windows = new Map<string, ActivityWindow>();
    const addWindow = (idValue: any, nameValue: any, beginValue: any, endValue: any) => {
        const id = String(toNum(idValue) || '').trim();
        if (!id || windows.has(id)) return;
        windows.set(id, {
            id,
            name: String(nameValue || ''),
            beginTime: toNum(beginValue),
            endTime: toNum(endValue),
        });
    };
    for (const row of rows) {
        addWindow(row?.id, row?.name, row?.begin_time, row?.end_time);
    }
    // 新版活动（例如雪乡围炉）可能只出现在 activities 活动组里，没有同步进
    // activity_windows 时间表。目录卡片和历史只读活动中心都依赖这份窗口表，
    // 因此把 activity_windows 缺失的活动组及子活动按时间补进来；已有时间窗口
    // 的 ID 仍以官方 activity_windows 为准，不覆盖原值。
    const visitActivity = (entry: any) => {
        if (!entry || typeof entry !== 'object') return;
        const activity = entry.activity || {};
        addWindow(
            activity.activity_id,
            activity.name,
            activity.begin_time,
            activity.end_time,
        );
        const children = Array.isArray(entry.children) ? entry.children : [];
        for (const child of children) visitActivity(child);
    };
    const activities = Array.isArray(reply?.activities) ? reply.activities : [];
    for (const entry of activities) visitActivity(entry);
    return windows;
}

async function refreshActivityWindows(): Promise<ReadonlyMap<string, ActivityWindow>> {
    if (pendingRefresh) return pendingRefresh;
    pendingRefresh = (async () => {
        const body: Uint8Array = types.ActivityListRequest.encode(
            types.ActivityListRequest.create({ game_scene_id: 1 })
        ).finish();
        const { body: replyBody } = await sendMsgAsync(
            'gamepb.activitypb.ActivityService',
            'List',
            body
        );
        const reply = types.ActivityListReply.decode(replyBody);
        const nextWindows = decodeActivityWindows(reply);
        if (nextWindows.size === 0) {
            throw new Error('活动列表回包未包含时间配置');
        }
        activityWindows = nextWindows;
        loadedAt = Date.now();
        return activityWindows;
    })();
    try {
        return await pendingRefresh;
    } finally {
        pendingRefresh = null;
    }
}

async function getActivityWindows(): Promise<ReadonlyArray<ActivityWindow>> {
    const fresh = loadedAt > 0 && Date.now() - loadedAt < CACHE_TTL_MS;
    if (!fresh) {
        try {
            await refreshActivityWindows();
        } catch (error) {
            if (activityWindows.size === 0) throw error;
        }
    }
    return Array.from(activityWindows.values(), window => ({ ...window }));
}

function invalidateActivityWindows(): void {
    loadedAt = 0;
}

/**
 * 只读缓存：拿不到（从未加载过）时返回 loaded=false。
 *
 * 活动自动化用它做「过期活动直接不发请求」的前置闸门：这是本地缓存，
 * 不产生额外网络请求，也不需要为每个活动再拉一次状态。
 */
function getActivityWindowCache(): { loaded: boolean, windows: ReadonlyMap<string, ActivityWindow> } {
    return { loaded: loadedAt > 0, windows: activityWindows };
}

async function getSellConditionContext(): Promise<SellConditionContext> {
    const fresh = loadedAt > 0 && Date.now() - loadedAt < CACHE_TTL_MS;
    if (!fresh) {
        try {
            await refreshActivityWindows();
        } catch (error: any) {
            const now = Date.now();
            if (now - lastFailureLogAt >= RETRY_LOG_INTERVAL_MS) {
                lastFailureLogAt = now;
                logWarn('仓库', `活动时间同步失败: ${error?.message || error}`);
            }
        }
    }
    return {
        nowSec: getServerTimeSec(),
        activityWindows,
        activityWindowsLoaded: loadedAt > 0,
    };
}

networkEvents.on('activitiesChanged', invalidateActivityWindows);
networkEvents.on('disconnected', invalidateActivityWindows);

module.exports = {
    refreshActivityWindows,
    getActivityWindows,
    getActivityWindowCache,
    invalidateActivityWindows,
    getSellConditionContext,
};
