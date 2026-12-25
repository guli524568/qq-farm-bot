'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const linked = require('../dist/services/linked-harvest');
const linkedSteal = require('../dist/services/linked-steal');
const store = require('../dist/models/store');
const { PlantPhase } = require('../dist/config/config');

const MAIN_ID = '1';
const SMALL_ID = '2';
const LINK_ID = 'link-deadlock';
const MAIN_GID = 100001;
const SMALL_GID = 200002;
const STAMP_FOR_1 = '1/0/1000';
const STAMP_FOR_2 = '2/0/1000';

function plant(overrides = {}) {
    return {
        id: 1,
        stealable: true,
        phases: [{ phase: PlantPhase.MATURE, begin_time: 1000 }],
        stealers: [],
        ...overrides,
    };
}

test('pickTargetLands: 未成熟即使 stealable=true 也不偷；pickAlreadyStolenLands 能识别大号已偷地块', () => {
    const wanted = new Map([[1, STAMP_FOR_1], [2, STAMP_FOR_2], [3, '3/0/1000'], [4, '4/0/1000']]);
    const lands = [
        // 1：成熟、服务端还没偷过 -> 目标
        { id: 1, plant: plant({ id: 1, phases: [{ phase: PlantPhase.MATURE, begin_time: 1000 }] }) },
        // 2：已经是大号偷过、仍为同一季 -> 死锁回执候选
        { id: 2, plant: plant({ id: 2, stealers: [String(MAIN_GID)], phases: [{ phase: PlantPhase.MATURE, begin_time: 1000 }] }) },
        // 3：已偷过但作物季次（begin_time）已变，不能当作「已处理」
        { id: 3, plant: plant({ id: 3, stealers: [String(MAIN_GID)], phases: [{ phase: PlantPhase.MATURE, begin_time: 2000 }] }) },
        // 4：stealable=true 但未成熟 -> 必须跳过
        { id: 4, plant: plant({ id: 4, phases: [{ phase: PlantPhase.GROWING, begin_time: 1000 }] }) },
    ];

    assert.deepEqual(linkedSteal.pickTargetLands(lands, wanted, MAIN_GID), [1]);
    assert.deepEqual(linkedSteal.pickAlreadyStolenLands(lands, wanted, MAIN_GID), [2]);
});

test('server evidence 兜底：小号记得受保护大号 GID 且服务端 stealers 命中时放行，不需要 actor 回执', async () => {
    const events = [];
    const svc = linked.createLinkedHarvest({
        getLink: () => ({ mainAccountId: MAIN_ID, linkId: LINK_ID, altAccountIds: [] }),
        now: () => Date.now(),
        send: () => {},
    });
    linked.setProtectedGids([MAIN_GID]);
    try {
        const waitingSnapshot = { lands: [{ id: 1, plant: plant({ id: 1, stealers: [] }) }] };
        const first = await svc.select(SMALL_ID, SMALL_GID, [1], async () => waitingSnapshot, () => true, () => {}, r => events.push(r));
        assert.deepEqual(first.ids, []);
        assert.deepEqual(first.waitingIds, [1]);
        assert.ok(events.length >= 1);

        // 下一轮（用新的 service 跳过 retryAt 冷却）服务端 stealers 已含大号 GID
        const svc2 = linked.createLinkedHarvest({
            getLink: () => ({ mainAccountId: MAIN_ID, linkId: LINK_ID, altAccountIds: [] }),
            now: () => Date.now(),
            send: () => {},
        });
        const approved = await svc2.select(SMALL_ID, SMALL_GID, [1],
            async () => ({ lands: [{ id: 1, plant: plant({ id: 1, stealers: [String(MAIN_GID)] }) }] }),
            () => true, () => {});
        assert.deepEqual(approved.ids, [1]);
        assert.deepEqual(approved.waitingIds, []);
        assert.equal(approved.crops[1], STAMP_FOR_1);
    } finally {
        linked.setProtectedGids([]);
    }
});

test('server evidence 兜底不放行普通好友 GID', async () => {
    const svc = linked.createLinkedHarvest({
        getLink: () => ({ mainAccountId: MAIN_ID, linkId: LINK_ID, altAccountIds: [] }),
        now: () => Date.now(),
        send: () => {},
    });
    linked.setProtectedGids([]);
    try {
        const result = await svc.select(SMALL_ID, SMALL_GID, [1],
            async () => ({ lands: [{ id: 1, plant: plant({ id: 1, stealers: ['999999'] }) }] }),
            () => true, () => {});
        assert.deepEqual(result.ids, []);
        assert.deepEqual(result.waitingIds, [1]);
    } finally {
        linked.setProtectedGids([]);
    }
});

test('currentReadyDelivery 从大号侧核对 mainId、epoch 与双方会话代际', () => {
    const originalEpoch = process.env.FARM_SESSION_EPOCH;
    const originalGetHarvestLink = store.getHarvestLink;
    const originalGetAccounts = store.getAccounts;
    process.env.FARM_SESSION_EPOCH = 'epoch-main';
    store.getHarvestLink = (id) => String(id) === SMALL_ID
        ? { mainAccountId: MAIN_ID, linkId: LINK_ID, altAccountIds: [] }
        : { mainAccountId: null, linkId: null, altAccountIds: [] };
    store.getAccounts = () => ({
        accounts: [
            { id: MAIN_ID, sessionGeneration: 'gen-main', autoLogin: true },
            { id: SMALL_ID, sessionGeneration: 'gen-small', autoLogin: true },
        ],
    });
    try {
        const msg = {
            type: 'linked_harvest_ready', mainId: MAIN_ID, smallId: SMALL_ID, linkId: LINK_ID,
            at: Date.now(), sourceEpoch: 'epoch-small', targetEpoch: 'epoch-main',
            smallGeneration: 'gen-small', mainGeneration: 'gen-main',
        };
        assert.equal(linked.currentReadyDelivery(msg, MAIN_ID), true);
        assert.equal(linked.currentReadyDelivery(msg, SMALL_ID), false);
        assert.equal(linked.currentReadyDelivery({ ...msg, targetEpoch: 'epoch-old' }, MAIN_ID), false);
        assert.equal(linked.currentReadyDelivery({ ...msg, mainGeneration: 'gen-old' }, MAIN_ID), false);
    } finally {
        if (originalEpoch === undefined) delete process.env.FARM_SESSION_EPOCH;
        else process.env.FARM_SESSION_EPOCH = originalEpoch;
        store.getHarvestLink = originalGetHarvestLink;
        store.getAccounts = originalGetAccounts;
    }
});

test('relay: 跨 owner 的关联消息必须拒绝转发', () => {
    const originalGetHarvestLink = store.getHarvestLink;
    const originalGetAccounts = store.getAccounts;
    const sent = [];
    const workers = {
        [SMALL_ID]: {
            process: { send: payload => { sent.push(payload); return true; }, connected: true },
            status: { status: { gid: SMALL_GID } },
            startedAt: 1, sessionEpoch: 'epoch-small', stopping: false, terminalHandled: false,
        },
        [MAIN_ID]: {
            process: { send: payload => { sent.push(payload); return true; }, connected: true },
            status: { status: { gid: MAIN_GID } },
            startedAt: 1, sessionEpoch: 'epoch-main', stopping: false, terminalHandled: false,
        },
    };
    const msg = {
        type: 'linked_harvest_ready', mainId: MAIN_ID, linkId: LINK_ID, at: Date.now(),
        sourceEpoch: 'epoch-small', smallGid: SMALL_GID, landIds: [1], crops: { 1: STAMP_FOR_1 },
    };
    store.getHarvestLink = () => ({ mainAccountId: MAIN_ID, linkId: LINK_ID, altAccountIds: [] });
    try {
        store.getAccounts = () => ({
            accounts: [
                { id: MAIN_ID, sessionGeneration: 'gen-main', ownerId: 'u1', autoLogin: true },
                { id: SMALL_ID, sessionGeneration: 'gen-small', ownerId: 'u2', autoLogin: true },
            ],
        });
        const reasons = [];
        assert.equal(linked.relayLinkedHarvest(SMALL_ID, msg, workers, r => reasons.push(r)), false);
        assert.equal(sent.length, 0);
        assert.ok(reasons.some(r => r.includes('owner')));

        store.getAccounts = () => ({
            accounts: [
                { id: MAIN_ID, sessionGeneration: 'gen-main', ownerId: 'u1', autoLogin: true },
                { id: SMALL_ID, sessionGeneration: 'gen-small', ownerId: 'u1', autoLogin: true },
            ],
        });
        assert.equal(linked.relayLinkedHarvest(SMALL_ID, msg, workers), true);
        assert.equal(sent.length, 1);
        assert.equal(sent[0].targetEpoch, 'epoch-main');
    } finally {
        store.getHarvestLink = originalGetHarvestLink;
        store.getAccounts = originalGetAccounts;
    }
});

test('runner 解死锁：大号已偷过但小号未收到回执时补发 actor 回执，不重复偷取', async () => {
    const { onLinkedHarvestReady } = require('../dist/services/linked-steal-runner');
    const originalEpoch = process.env.FARM_SESSION_EPOCH;
    const originalGetHarvestLink = store.getHarvestLink;
    const originalGetAccounts = store.getAccounts;
    process.env.FARM_SESSION_EPOCH = 'epoch-main';
    store.getHarvestLink = (id) => String(id) === SMALL_ID
        ? { mainAccountId: MAIN_ID, linkId: LINK_ID, altAccountIds: [] }
        : { mainAccountId: null, linkId: null, altAccountIds: [] };
    store.getAccounts = () => ({
        accounts: [
            { id: MAIN_ID, sessionGeneration: 'gen-main', autoLogin: true },
            { id: SMALL_ID, sessionGeneration: 'gen-small', autoLogin: true },
        ],
    });
    let stealCalled = false;
    let left = false;
    const sent = [];
    const msg = {
        type: 'linked_harvest_ready', mainId: MAIN_ID, smallId: SMALL_ID, linkId: LINK_ID,
        at: Date.now(), sourceEpoch: 'epoch-small', targetEpoch: 'epoch-main',
        smallGeneration: 'gen-small', mainGeneration: 'gen-main',
        smallGid: SMALL_GID, mainGid: MAIN_GID,
        landIds: [2], crops: { 2: STAMP_FOR_2 },
    };
    try {
        await onLinkedHarvestReady(msg, {
            accountId: MAIN_ID,
            getGid: () => MAIN_GID,
            isAlive: () => true,
            getAutomation: () => ({ friend: true, friend_steal: true }),
            enterFriendFarm: async () => ({
                lands: [{ id: 2, plant: plant({ id: 2, stealers: [String(MAIN_GID)], phases: [{ phase: PlantPhase.MATURE, begin_time: 1000 }] }) }],
            }),
            leaveFriendFarm: async () => { left = true; },
            stealHarvest: async () => { stealCalled = true; return {}; },
            log: () => {}, logWarn: () => {}, sendToMaster: m => sent.push(m),
        });
        assert.equal(stealCalled, false);
        assert.equal(left, true);
        assert.equal(sent.length, 1);
        assert.equal(sent[0].type, 'linked_harvest_actor');
        assert.deepEqual(sent[0].landIds, [2]);
        assert.equal(sent[0].mainGid, MAIN_GID);
        assert.equal(sent[0].linkId, LINK_ID);
    } finally {
        if (originalEpoch === undefined) delete process.env.FARM_SESSION_EPOCH;
        else process.env.FARM_SESSION_EPOCH = originalEpoch;
        store.getHarvestLink = originalGetHarvestLink;
        store.getAccounts = originalGetAccounts;
    }
});