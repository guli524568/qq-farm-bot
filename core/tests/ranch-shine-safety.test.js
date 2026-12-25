const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const protobuf = require('protobufjs');

function harness({ auto, raw, inventory, balance, lab }) {
    const clock = { now: 1_000_000 };
    const quotes = [];
    const writes = [];
    const logs = [];
    const filename = require.resolve('../dist/services/ranch/automation');
    const realRequire = createRequire(filename);
    const modules = {
        '../../models/store': { getAutomation: () => auto },
        './operation-state': { forCurrentAccount: () => ({ reserved: () => 0n }) },
        './automation-settings': { ranchRemaining: () => 999999n, consumeRanchUsage: () => {} },
        './transport': { isUnlocked: () => true, inScene: fn => fn({}) },
        './state': {
            loadRaw: async () => raw,
            snapshot: () => ({ facilities: raw.cells.facilities, serverTime: clock.now }),
            inventory: () => inventory(),
            catalog: async () => ({ shopId: 5, goods: [] }),
            balance: (_bag, id) => balance(id),
        },
        './actions': {
            prepareAction: async (action, input) => {
                quotes.push({ action, input: { ...input } });
                return { expected: {}, label: action, costItems: [], rewards: action === 'research' ? [{ id: '67002' }] : [] };
            },
            operate: async (action, input) => {
                writes.push({ action, input: { ...input } });
                if (action === 'place') {
                    const pen = raw.cells.facilities.find(facility => String(facility.instance_id) === String(input.ranchId));
                    if (pen) pen.ranch.animal_count += input.count;
                    inventory.list.length = 0;
                }
                return { status: 'confirmed' };
            },
        },
        './context': { getAmbientSendContext: () => null, runWithSendContext: (_context, fn) => fn() },
        './daily': { markTasksChanged() {} },
        './friends': { getInteractionQuotaResetAt: () => 0 },
        '../../utils/utils': { log: (...args) => logs.push(args), getServerTimeSec: () => clock.now / 1000 },
        ...(lab ? { './lab': lab } : {}),
    };
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module, exports: module.exports, process: { env: { FARM_ACCOUNT_ID: '1' } },
        Date: class extends Date { static now() { return clock.now; } },
        require: key => Object.hasOwn(modules, key) ? modules[key] : realRequire(key),
    }, { filename });
    return { clock, quotes, writes, logs, routine: module.exports };
}

test('ranchpb 背包协议保留闪耀成体的 glow、shine_weight 与 shine_item', async () => {
    const root = new protobuf.Root();
    await root.load(path.join(__dirname, '../src/proto/ranchpb.proto'), { keepCase: true });
    const Item = root.lookupType('gamepb.ranchpb.Item');
    const bytes = Item.encode({
        id: 2060002, count: 1, uid: 9,
        item_detail: { ranch_product: {
            src_animal_id: 60002, glow: { active: 2, color: { id: 3, score: 45, tier: 2 } }, shine_weight: 50, shine_item: 67002,
        } },
    }).finish();
    const decoded = Item.toObject(Item.decode(bytes), { longs: Number });
    assert.equal(decoded.item_detail.ranch_product.glow.active, 2);
    assert.equal(decoded.item_detail.ranch_product.glow.color.id, 3);
    assert.equal(decoded.item_detail.ranch_product.shine_weight, 50);
    assert.equal(decoded.item_detail.ranch_product.shine_item, 67002);
});

test('自动出售全部时保留闪耀成体，普通成体与蛋照常出售', async () => {
    const actions = require('../dist/services/ranch/actions');
    const model = require('../dist/services/ranch/model');
    const show = { sell_cond: [], sells: [{ id: '1007', count: '2160' }] };
    const normal = { id: 2060002, uid: 1, count: 2, is_locked: false, show };
    const shine = { id: 2060002, uid: 2, count: 1, is_locked: false, show,
        item_detail: { ranch_product: { src_animal_id: 60002, glow: { active: 2 }, shine_item: 67002 } } };
    const egg = { id: 1060002, uid: 3, count: 30, is_locked: false, show: { sell_cond: [], sells: [{ id: '1007', count: '54' }] },
        item_detail: { ranch_product: { src_animal_id: 60002, glow: { active: 2 }, shine_item: 67002 } } };
    assert.equal(model.isShineAdult(shine), true);
    assert.equal(model.isShineAdult(normal), false);
    assert.equal(model.isShineAdult(egg), false, '蛋不是成体，不应被成体保护逻辑跳过');
    assert.equal(model.isShineAdult({ ...shine, item_detail: { ranch_product: { ...shine.item_detail.ranch_product, glow: { active: 0 } } } }), false);
    assert.equal(model.isShineAdult({ ...shine, item_detail: { ranch_product: { ...shine.item_detail.ranch_product, shine_item: 67003 } } }), false, '物种不匹配不能误判为闪耀鸭');

    const plan = await actions.planAction('sell', { all: true }, { bag: { physical_items: [normal, shine, egg], virtual_items: [] } });
    assert.deepEqual(plan.payload.items.map(item => `${item.id}:${item.uid}:${item.count}`), ['2060002:1:2', '1060002:3:30']);
    assert.equal(plan.count, 2);
});

test('培育所自动培育只传免费松果策略，点券档不进入自动报价', async () => {
    const lab = require('../dist/services/ranch/lab');
    const freeOnly = lab.researchCostItems({ product_item: { id: 2060002 } },
        { remaining: 3, freeRemaining: 0, paidRemaining: 3, paidPrice: 30 }, { pineconeOnly: true });
    assert.deepEqual(freeOnly, []);
    const free = lab.researchCostItems({ product_item: { id: 2060002 } },
        { remaining: 3, freeRemaining: 1, paidRemaining: 3, paidPrice: 30 }, { pineconeOnly: true });
    assert.deepEqual(free.map(item => `${item.id}:${item.count}`), ['1008:1000', '1007:1080']);

    const actions = require('../dist/services/ranch/actions');
    const original = lab.prepareResearch;
    const captured = [];
    lab.prepareResearch = async (_raw, animalId, options) => {
        captured.push({ animalId, options });
        return { payload: { animal_id: animalId }, label: '培育闪耀鸭', costItems: [], expectedRewards: [], marker: { remaining: 1 } };
    };
    try {
        await actions.planAction('research', { animalId: 60002, pineconeOnly: true }, {});
        await actions.planAction('research', { animalId: 60002 }, {});
    } finally {
        lab.prepareResearch = original;
    }
    assert.deepEqual(captured, [{ animalId: 60002, options: { pineconeOnly: true } }, { animalId: 60002, options: { pineconeOnly: false } }]);
});

test('自动培育在免费松果用完后直接停止，不再向点券档发自动报价', async () => {
    const raw = { cells: { facilities: [] }, bag: {} };
    const plan = [{ id: 60002, shineItemId: 67002 }, { id: 60002, shineItemId: 67002 }, { id: 60002, shineItemId: 67002 }];
    const paidOnly = harness({
        auto: { ranch_lab_auto: true, ranch_check_minutes: 30 }, raw, inventory: () => [], balance: () => ({ total: '0', locked: '0' }),
        lab: {
            getLabInfo: async () => ({ active: true, remaining: 3, freeRemaining: 0, paidRemaining: 3, freeUsed: 3, freeTotal: 3, resetTimeMs: 1 }),
            buildLabAutoPlan: () => plan,
        },
    });
    await paidOnly.routine.run();
    assert.deepEqual(paidOnly.quotes, []);

    const free = harness({
        auto: { ranch_lab_auto: true, ranch_check_minutes: 30 }, raw, inventory: () => [], balance: () => ({ total: '0', locked: '0' }),
        lab: {
            getLabInfo: async () => ({ active: true, remaining: 4, freeRemaining: 1, paidRemaining: 3, freeUsed: 2, freeTotal: 3, resetTimeMs: 1 }),
            buildLabAutoPlan: () => plan,
        },
    });
    await free.routine.run();
    assert.deepEqual(free.quotes, [{ action: 'research', input: { animalId: 60002, pineconeOnly: true } }]);
});

test('自动放养闪耀幼崽由独立开关控制，并放入空栏', async () => {
    const raw = {
        cells: { facilities: [{ instance_id: '11', state: 1, ranch: { husbandry_type: 1, capacity: 4, animal_count: 3, animals: [], shelves: [] } }] },
        bag: {},
    };
    const inventory = { list: [{ id: 67002, uid: '1', animalId: 60002, shineCub: true, husbandryType: '窝', count: '1', locked: false }] };
    const h = harness({
        auto: { ranch_shine_stock: true, ranch_check_minutes: 30 }, raw, inventory: () => inventory.list,
        balance: id => ({ total: id === 67002 ? '1' : '0', locked: '0' }),
    });
    await h.routine.run();
    assert.deepEqual(h.quotes, [{ action: 'place', input: { ranchId: '11', itemId: 67002, count: 1 } }]);
    assert.deepEqual(h.writes.map(row => row.input), [{ ranchId: '11', itemId: 67002, count: 1, expected: {} }]);
    assert.equal(raw.cells.facilities[0].ranch.animal_count, 4);
});

test('普通自动补栏不会使用背包里的闪耀幼崽', async () => {
    const raw = {
        cells: { facilities: [{ instance_id: '11', state: 1, ranch: { husbandry_type: 1, capacity: 4, animal_count: 3, animals: [], shelves: [] } }] },
        bag: {},
    };
    const inventory = { list: [{ id: 67002, uid: '1', animalId: 60002, shineCub: true, husbandryType: '窝', count: '1', locked: false }] };
    const h = harness({
        auto: { ranch_buy: true, ranch_check_minutes: 30, ranch_strategy: 'bag_priority', ranch_bag_fallback: 'level' },
        raw, inventory: () => inventory.list,
        balance: id => ({ total: id === 67002 ? '1' : '0', locked: '0' }),
    });
    await h.routine.run();
    assert.deepEqual(h.quotes, [], '普通补栏既不应放养闪耀幼崽，也不应在测试商店为空时购买');
    assert.deepEqual(h.writes, []);
});