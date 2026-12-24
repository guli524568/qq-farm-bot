const assert = require('node:assert/strict');
const test = require('node:test');

const { resolveRecipientsForAccount } = require('../dist/services/qq-bot-push');

test('显式关闭的账号不再回退推送给默认用户', () => {
    const config = {
        openid: 'default-openid',
        accountRoutes: {
            'acc-off': [],
            'acc-on': ['default-openid'],
        },
    };
    assert.deepEqual(resolveRecipientsForAccount(config, 'acc-off'), []);
    assert.deepEqual(resolveRecipientsForAccount(config, 'acc-on'), ['default-openid']);
});

test('未配置路由的新账号仍回退给默认用户', () => {
    const config = {
        openid: 'default-openid',
        accountRoutes: { 'acc-off': [] },
    };
    assert.deepEqual(resolveRecipientsForAccount(config, 'acc-new'), ['default-openid']);
    assert.deepEqual(resolveRecipientsForAccount({ openid: '', accountRoutes: {} }, 'acc-new'), []);
});

test('已指定接收用户的账号不推送给默认用户', () => {
    const config = {
        openid: 'default-openid',
        accountRoutes: { 'acc-a': ['user-a'] },
    };
    assert.deepEqual(resolveRecipientsForAccount(config, 'acc-a'), ['user-a']);
});

test('过滤空 openid 并兼容异常路由值', () => {
    const config = {
        openid: 'default-openid',
        accountRoutes: { 'acc-a': ['user-a', '', null], 'acc-b': null },
    };
    assert.deepEqual(resolveRecipientsForAccount(config, 'acc-a'), ['user-a']);
    assert.deepEqual(resolveRecipientsForAccount(config, 'acc-b'), []);
});
