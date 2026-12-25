const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

// store 的路径在 require 时按 FARM_DATA_DIR 定型，所以必须在加载前设好。
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'user-qq-bot-'));
process.env.FARM_DATA_DIR = dataDir;

const store = require('../dist/models/store');
const { createQqBotPushService } = require('../dist/services/qq-bot-push');

test('普通用户 QQ 绑定独立保存，默认 QQ 与账号路由互不影响', () => {
    const a1 = store.bindQqBotUser('user-a', { openid: 'qq-a1', nickname: 'A1', avatar: 'ava1', lastSeenAt: 100 });
    assert.equal(a1.defaultOpenid, 'qq-a1', '首个绑定的 QQ 自动成为默认');
    const a2 = store.bindQqBotUser('user-a', { openid: 'qq-a2', nickname: 'A2', avatar: '', lastSeenAt: 200 });
    assert.equal(a2.users.length, 2);
    assert.equal(a2.defaultOpenid, 'qq-a1', '新增绑定不覆盖已选默认');

    store.setUserQqBotDefault('user-a', 'qq-a2');
    const routed = store.setUserQqBotRouting('user-a', {
        accountRoutes: {
            'acc-1': ['qq-a1', 'qq-a2', 'not-bound'],
            'acc-off': [],
        },
    });
    assert.deepEqual(routed.accountRoutes['acc-1'], ['qq-a1', 'qq-a2'], '未绑定的 openid 不能写入路由');
    assert.deepEqual(routed.accountRoutes['acc-off'], [], '显式关闭保留为空数组');

    const userB = store.getUserQqBotBinding('user-b');
    assert.deepEqual(userB, { users: [], defaultOpenid: '', accountRoutes: {}, updatedAt: 0 } );
    assert.equal(store.getUserQqBotBinding('user-a').defaultOpenid, 'qq-a2');

    const deleted = store.deleteUserQqBotOpenid('user-a', 'qq-a2');
    assert.equal(deleted.defaultOpenid, 'qq-a1', '删除默认 QQ 后回退到剩余 QQ');
    assert.deepEqual(deleted.accountRoutes['acc-1'], ['qq-a1'], '删除 QQ 时同步清理路由引用');

    const list = store.listUserQqBotBindings();
    assert.equal(list.length, 1);
    assert.equal(list[0].userId, 'user-a');

    const doc = JSON.parse(fs.readFileSync(path.join(dataDir, 'user-qq-bot.json'), 'utf8'));
    assert.equal(doc.users['user-a'].users.length, 1);
    assert.equal(doc.users['user-b'], undefined);
});

test('按账号归属解析 QQ 接收用户：管理员走全局，普通用户只走自己的绑定', () => {
    const bindings = {
        'user-a': {
            users: [{ openid: 'qq-a1', nickname: 'A1', avatar: '', lastSeenAt: 100 }],
            defaultOpenid: 'qq-a1',
            accountRoutes: { 'acc-a-off': [], 'acc-a-only': ['qq-a1'] },
        },
    };
    const accounts = {
        'admin-acc': { id: 'admin-acc', ownerId: 'admin', name: '管理员账号' },
        'acc-admin-default': { id: 'acc-admin-default', ownerId: 'admin', name: '管理员默认账号' },
        'acc-a-default': { id: 'acc-a-default', ownerId: 'user-a', name: 'A 默认账号' },
        'acc-a-off': { id: 'acc-a-off', ownerId: 'user-a', name: 'A 关闭账号' },
        'acc-a-only': { id: 'acc-a-only', ownerId: 'user-a', name: 'A 指定账号' },
        'acc-b-default': { id: 'acc-b-default', ownerId: 'user-b', name: 'B 默认账号' },
    };
    const svc = createQqBotPushService({
        store: {
            getQqBotPush: () => ({
                channelEnabled: false,
                enabled: false,
                openid: 'qq-admin',
                accountRoutes: {
                    'acc-admin-default': ['qq-admin'],
                    'acc-a-default': ['qq-admin'],
                },
            }),
            setQqBotPush: () => {},
            getUserQqBotBinding: (userId) => bindings[userId] || { users: [], defaultOpenid: '', accountRoutes: {} },
        },
        getAccount: (id) => accounts[id] || null,
        log: () => {},
    });

    assert.deepEqual(svc.getRecipientsForAccount('admin-acc'), ['qq-admin'], '管理员账号未配置时回退管理员默认 QQ');
    assert.deepEqual(svc.getRecipientsForAccount('acc-admin-default'), ['qq-admin']);
    assert.deepEqual(svc.getRecipientsForAccount('acc-a-default'), ['qq-a1'], '普通用户未配置的账号走自己的默认 QQ');
    assert.deepEqual(svc.getRecipientsForAccount('acc-a-off'), [], '普通用户显式关闭的账号不推送');
    assert.deepEqual(svc.getRecipientsForAccount('acc-a-only'), ['qq-a1']);
    assert.deepEqual(svc.getRecipientsForAccount('acc-b-default'), [], '未绑定 QQ 的普通用户不会回退到管理员默认 QQ');
});

test('QQ 机器人普通用户接口与前端只读写当前登录用户的绑定', () => {
    const index = fs.readFileSync(path.join(__dirname, '../src/controllers/admin/index.ts'), 'utf8');
    const routes = fs.readFileSync(path.join(__dirname, '../src/controllers/admin/account-routes.ts'), 'utf8');
    assert.match(index, /isUserQqBotPath/);
    assert.match(index, /reqPath === '\/api\/settings\/qq-bot-push\/my'/);
    assert.match(routes, /app\.get\('\/api\/settings\/qq-bot-push\/my'/);
    assert.match(routes, /app\.post\('\/api\/settings\/qq-bot-push\/my\/capture'/);
    assert.match(routes, /app\.post\('\/api\/settings\/qq-bot-push\/my\/test'/);
    assert.match(routes, /store\.getUserQqBotBinding\(userId\)/);
    assert.match(routes, /store\.setUserQqBotRouting\(userId, patch\)/);
    assert.match(routes, /store\.deleteUserQqBotOpenid\(userId, openid\)/);
    assert.match(routes, /getOwnedAccountIdsForUser\(userId\)/, '普通用户保存路由时必须校验账号归属');
    assert.match(routes, /app\.post\('\/api\/settings\/qq-bot-push\/my\/test'/);
});

test.after(() => {
    try {
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
    catch {}
});
