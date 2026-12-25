const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

// store 的路径在 require 时按 FARM_DATA_DIR 定型，所以必须在加载前设好。
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'user-offline-reminder-'));
process.env.FARM_DATA_DIR = dataDir;

const store = require('../dist/models/store');

function webhook(endpoint) {
    return {
        channel: 'webhook',
        endpoint,
        token: '',
        secret: '',
        enabled: true,
    };
}

test('普通用户的通知配置独立保存，不继承也不覆盖管理员全局配置', () => {
    const adminSaved = store.setOfflineReminder({
        channels: [webhook('https://admin.example/hook')],
        title: '管理员提醒',
        notificationTypes: { offline: true, mysteryArrival: false },
    });
    assert.equal(adminSaved.channels[0].endpoint, 'https://admin.example/hook');

    const userDefault = store.getOfflineReminderForUser('user-a');
    assert.equal(userDefault.channels.length, 0, '普通用户不能继承管理员配置里的推送凭据');
    assert.equal(userDefault.title, '账号下线提醒');

    const userSaved = store.setOfflineReminderForUser('user-a', {
        channels: [webhook('https://user-a.example/hook')],
        title: '我的提醒',
        msg: '我的账号离线了',
        offlineDeleteSec: 180,
        notificationTypes: { offline: false, mysteryArrival: true },
    });
    assert.equal(userSaved.channels[0].endpoint, 'https://user-a.example/hook');
    assert.equal(userSaved.title, '我的提醒');
    assert.equal(userSaved.offlineDeleteSec, 180);
    assert.equal(userSaved.notificationTypes.offline, false);
    assert.equal(userSaved.notificationTypes.mysteryArrival, true);

    assert.equal(store.getOfflineReminder().channels[0].endpoint, 'https://admin.example/hook', '管理员全局配置不受普通用户修改影响');
    assert.equal(store.getOfflineReminder().title, '管理员提醒');
    assert.equal(store.getOfflineReminderForUser('user-b').channels.length, 0, '不同普通用户之间配置隔离');

    // 单渠道表单局部更新也要落到当前用户，而不是全局。
    const patched = store.setOfflineReminderForUser('user-a', {
        channel: 'dingtalk',
        endpoint: 'https://oapi.dingtalk.com/robot/send?access_token=user-a-token',
        enabled: true,
        title: '改后的提醒',
    });
    assert.equal(patched.channels.some(item => item.channel === 'dingtalk' && item.enabled), true);
    assert.equal(store.getOfflineReminderForUser('user-a').title, '改后的提醒');
    assert.equal(store.getOfflineReminder().channels[0].channel, 'webhook');

    const doc = JSON.parse(fs.readFileSync(path.join(dataDir, 'user-notifications.json'), 'utf8'));
    assert.equal(doc.users['user-a'].title, '改后的提醒');
    assert.equal(doc.users['user-b'], undefined);
});

test('按账号归属解析通知配置：普通账号读所属用户，管理员账号读全局', () => {
    store.setOfflineReminder({ channels: [webhook('https://global.example/hook')], title: '全局提醒' });
    store.setOfflineReminderForUser('user-c', { channels: [webhook('https://user-c.example/hook')], title: '用户C提醒' });
    const adminData = store.addOrUpdateAccount({ ownerId: 'admin', name: '管理员账号' });
    const userData = store.addOrUpdateAccount({ ownerId: 'user-c', name: '用户C账号' });
    const adminAccount = adminData.accounts.find(item => item.ownerId === 'admin');
    const userAccount = userData.accounts.find(item => item.ownerId === 'user-c');

    assert.equal(store.getOfflineReminderForAccount(adminAccount.id).channels[0].endpoint, 'https://global.example/hook');
    assert.equal(store.getOfflineReminderForAccount(userAccount.id).channels[0].endpoint, 'https://user-c.example/hook');
    assert.equal(store.getOfflineReminderForAccount(userAccount.id).title, '用户C提醒');
});

test('通知设置接口不再整段拦截普通用户，并按请求用户读写配置', () => {
    const index = fs.readFileSync(path.join(__dirname, '../src/controllers/admin/index.ts'), 'utf8');
    const routes = fs.readFileSync(path.join(__dirname, '../src/controllers/admin/account-routes.ts'), 'utf8');
    assert.doesNotMatch(index, /['"]\/api\/settings\/offline-reminder['"]/, '离线提醒接口不能继续放在管理员专属前缀里');
    assert.match(routes, /store\.getOfflineReminderForUser\(String\(auth\.userId \|\| ''\)\)/);
    assert.match(routes, /store\.setOfflineReminderForUser\(String\(auth\.userId \|\| ''\), body\)/);
    assert.match(routes, /setOfflineReminderForRequest\(req, body\)/);
    assert.match(routes, /getOfflineReminderForRequest\(req\)/);
    assert.match(index, /'\/api\/settings\/qq-bot-push'/, '全局 QQ 机器人配置仍归管理员');
    assert.match(index, /'\/api\/admin\/'/, '全局 SMTP 配置仍归管理员');
});

test.after(() => {
    try {
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
    catch {}
});