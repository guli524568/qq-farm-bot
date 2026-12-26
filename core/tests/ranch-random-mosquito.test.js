require('./helpers/isolate-data');

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { randomUUID } = require('node:crypto');

const codec = require('../dist/evolution-ranch/ranch-codec');
const model = require('../dist/evolution-ranch/ranch-model');
const policyTools = require('../dist/evolution-ranch/ranch-policy');
const { createRanchService } = require('../dist/evolution-ranch/ranch-service');

test('evolution 策略：随机好友放蚊子独立开关、互斥校验与许可', () => {
    const random = policyTools.normalizePolicy({ ...policyTools.DEFAULT_POLICY, enabled: true, friendMosquitoRandom: true });
    assert.equal(random.friendMosquitoRandom, true);
    assert.equal(random.friendMosquito, false);
    assert.equal(random.mosquitoTarget, '');
    const slot = policyTools.SLOTS.find(row => row.key === 'friendMosquito');
    const slotIndex = policyTools.SLOTS.indexOf(slot);
    assert.equal(policyTools.slotEnabled(random, slot), true);
    assert.throws(() => policyTools.normalizePolicy({
        ...policyTools.DEFAULT_POLICY, enabled: true, friendMosquito: true, friendMosquitoRandom: true, mosquitoTarget: '1',
    }), /只能选择一项/);
    const plan = { action: 'placeMosquito', payload: { host_gid: '202' }, count: 1, costItems: [] };
    assert.equal(policyTools.allowance(random, plan, {}, {}, slotIndex, 1800000000000), true);
    assert.equal(policyTools.allowance(random, { ...plan, payload: { host_gid: '' } }, {}, {}, slotIndex, 1800000000000), false);
    const fixed = policyTools.normalizePolicy({
        ...policyTools.DEFAULT_POLICY, enabled: true, friendMosquito: true, mosquitoTarget: '201',
    });
    assert.equal(policyTools.allowance(fixed, plan, {}, {}, slotIndex, 1800000000000), false);
    assert.equal(policyTools.allowance(fixed, { ...plan, payload: { host_gid: '201' } }, {}, {}, slotIndex, 1800000000000), true);
});

function randomMosquitoFixture(t, { random = () => 0.99, visits, fullHosts = new Set() } = {}) {
    const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ranch-random-mosquito-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 }));
    let current = 1800000000000;
    const file = path.join(dir, 'operations.json');
    const calls = [];
    let enteredHost = '';
    let putHost = '';
    const facility = {
        instance_id: '11', facility_id: 6001002, module_type: 6, state: 1, level: 2, capacity: 4,
        upgrade_state: 0, upgrade_end_time: '0',
    };
    const entryFor = (host, name) => ({
        basic: { gid: host, name }, is_tourist: false,
        homestead_cells: { grid_width: 10, grid_height: 10, facilities: [facility] },
    });
    const detail = host => {
        const hazards = fullHosts.has(host)
            ? [1, 2, 3].map(index => ({ hazard_id: String(8000 + index), owner: '42', hazard_type: 1 }))
            : putHost === host ? [{ hazard_id: '9001', owner: '42', hazard_type: 1 }] : [];
        return {
            ranches: [{
                ranch_inst_id: '11', capacity: 4, animal_count: 0, husbandry_type: 1, animals: [], shelves: [], hazards,
            }],
        };
    };
    const ws = {};
    const network = {
        getWs: () => ws,
        isConnected: () => true,
        getUserState: () => ({ gid: '42' }),
        withRanchScene: async callback => {
            const value = await callback({ assertCurrent() {} });
            return value && typeof value === 'object' ? { ...value, sceneRecoveryRequired: false } : value;
        },
        sendMsgAsync: async (service, method, wire) => {
            const route = Object.values(codec.ROUTES).find(row => row.service === service && row.method === method);
            if (!route) throw new Error(`unexpected route ${service}.${method}`);
            const request = codec.decode(route.request, wire);
            calls.push({ method, request });
            let reply;
            if (method === 'EnterHomestead') {
                enteredHost = request.host_gid;
                visits?.push(request.host_gid);
                reply = entryFor(request.host_gid, request.host_gid === '201' ? '好友甲' : '好友乙');
            } else if (method === 'GetRanchDetail') reply = detail(request.host_gid || enteredHost);
            else if (method === 'GetRanchOpTimes') {
                reply = { ops: [{ op_id: '11003', times_limit: '5', used_times: '0', remaining_times: '4' }] };
            } else if (method === 'PutHazard') {
                putHost = request.host_gid;
                reply = {
                    actual_count: '1', remaining_times: '3',
                    hazards: [{ hazard_id: '9001', owner: '42', hazard_type: 1 }], rewards: [],
                };
            } else if (method === 'LeaveHomestead') reply = {};
            else throw new Error(`unexpected ${method} ${JSON.stringify(request)}`);
            return { body: codec.encode(route.reply, reply) };
        },
    };
    const service = createRanchService({
        network, file: () => file,
        getFriendTargets: async () => ({
            friends: [{ gid: '201', name: '好友甲' }, { gid: '202', name: '好友乙' }, { gid: '203', name: '黑名单好友' }],
            knownOnly: false,
        }),
        now: () => current, quoteNow: () => current, wallNow: () => current,
        canAutomate: () => true,
        canVisitFriend: gid => gid === undefined || String(gid) !== '203',
        random,
    });
    return { service, calls, now: () => current, advance: ms => { current += ms; } };
}

test('evolution 自动化：随机好友放蚊子会避开黑名单并随机选中一位好友执行 PutHazard', async t => {
    const visits = [];
    const fixture = randomMosquitoFixture(t, { visits });
    const saved = await fixture.service.setAutomation({
        ...policyTools.DEFAULT_POLICY,
        enabled: true, harvest: false, produce: false, clean: false, tasks: false,
        friendMosquitoRandom: true,
    });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    assert.equal(fixture.service.schedule().help, true, '随机放蚊子需要进入好友帮助时段');
    const run = await fixture.service.automate('help');
    assert.equal(run.ok, true, JSON.stringify(run));
    assert.equal(run.data.outcome, 'confirmed');
    assert.equal(run.data.completed, 1);
    assert.deepEqual(visits, ['202'], '应避开黑名单 203，并按随机结果选择 202');
    const put = fixture.calls.find(row => row.method === 'PutHazard');
    assert.ok(put, '应发出 PutHazard 请求');
    assert.equal(put.request.host_gid, '202');
    assert.equal(put.request.op_id, '11003');
    assert.equal(put.request.count, '1');
    const automation = await fixture.service.getAutomation();
    assert.equal(automation.ok, true, JSON.stringify(automation));
    assert.equal(automation.data.usage.mosquito, '1');
    assert.equal(model.ranchDay(fixture.now()), automation.data.day);
});

test('evolution 自动化：随机到无空位好友后会记冷却并在下次换人', async t => {
    const visits = [];
    const fixture = randomMosquitoFixture(t, { visits, random: () => 0, fullHosts: new Set(['201']) });
    const saved = await fixture.service.setAutomation({
        ...policyTools.DEFAULT_POLICY,
        enabled: true, harvest: false, produce: false, clean: false, tasks: false,
        friendMosquitoRandom: true,
    });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const first = await fixture.service.automate('help');
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.data.skipped, true, '201 没有空位时本轮应跳过');
    assert.equal(fixture.calls.some(row => row.method === 'PutHazard'), false);
    assert.deepEqual(visits, ['201']);
    fixture.advance(10 * 60_000);
    const second = await fixture.service.automate('help');
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.equal(second.data.outcome, 'confirmed');
    assert.deepEqual(visits, ['201', '202'], '201 冷却期间应换下一位可访问好友');
    assert.equal(fixture.calls.find(row => row.method === 'PutHazard').request.host_gid, '202');
});