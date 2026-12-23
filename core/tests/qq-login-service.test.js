/**
 * QQ 扫码面板连接测试：只使用模拟 axios，不发起真实网络请求。
 * 重点锁住：健康检查不通过 / 签名错误 / 正常服务三种诊断结论，
 * 以及测试请求不创建登录任务、不占用 NapCat 工作流。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const { after } = require('node:test');
const Module = require('node:module');

const mocks = {
    settings: { qqQrLogin: true, napCatEndpoint: 'http://qq-auth.local:8787', napCatSignature: 'sig' },
    getResponse: null,
    postResponses: [],
    calls: [],
};

const storeMock = {
    getLoginSettings: () => mocks.settings,
};

const axiosMock = {
    default: {
        get: async (url, options) => {
            mocks.calls.push({ method: 'get', url, options });
            const next = mocks.getResponse;
            if (next instanceof Error) throw next;
            return next;
        },
        post: async (url, body, options) => {
            mocks.calls.push({ method: 'post', url, body, options });
            if (url.endsWith('/api/qq/login/qrcode'))
                return { status: 200, data: { ok: true, task: { id: 'probe-task', status: 'waiting_scan', qrImage: 'data:image/png;base64,AA', expiresAt: 1 } } };
            const next = mocks.postResponses.length > 1 ? mocks.postResponses.shift() : mocks.postResponses[0];
            if (next instanceof Error) throw next;
            return next;
        },
    },
};

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
    if (request === 'axios') return axiosMock;
    if (request === '../../models/store') return storeMock;
    return originalLoad.call(this, request, parent, isMain);
};

const {
    createLoginTask,
    testLoginService,
} = require('../dist/services/qq-login/service');

after(() => {
    Module._load = originalLoad;
});

function reset() {
    mocks.settings = { qqQrLogin: true, napCatEndpoint: 'http://qq-auth.local:8787', napCatSignature: 'sig' };
    mocks.getResponse = { status: 200, data: { ok: true, napcatConfigured: true, webUiConfigured: true, bridgeConfigured: true } };
    mocks.postResponses = [];
    mocks.calls = [];
}

test('服务地址必须是完整的 http/https URL', async () => {
    reset();
    await assert.rejects(() => testLoginService('qq-auth.local:8787', 'sig'), /http:\/\/ 或 https:\/\//);
    await assert.rejects(() => testLoginService('ftp://qq-auth.local', 'sig'), /http:\/\/ 或 https:\/\/|以 http/);
    assert.equal(mocks.calls.length, 0);
});

test('填成 NapCat WebUI（6099）时给出明确指引', async () => {
    reset();
    mocks.getResponse = { status: 404, data: '' };
    await assert.rejects(() => testLoginService('http://napcat.local:6099', 'sig'), /qq-miniapp-auth|NapCat WebUI/);
    assert.ok(mocks.calls.some(call => call.method === 'get' && call.url === 'http://napcat.local:6099/api/health'));
});

test('健康检查通过但 NapCat 未配置完整时返回缺失项', async () => {
    reset();
    mocks.getResponse = { status: 200, data: { ok: true, napcatConfigured: false, webUiConfigured: true, bridgeConfigured: false } };
    await assert.rejects(() => testLoginService('http://qq-auth.local:8787', 'sig'), /NapCat OneBot.*OpenAuth bridge/);
});

test('接口签名错误时不谎报连接成功', async () => {
    reset();
    mocks.postResponses = [{ status: 200, data: { ok: false, code: 'INVALID_SIGNATURE' } }];
    await assert.rejects(() => testLoginService('http://qq-auth.local:8787', 'wrong'), /签名无效/);
    const post = mocks.calls.find(call => call.method === 'post');
    assert.equal(post.url, 'http://qq-auth.local:8787/api/qq/login/status');
    assert.equal(post.options.headers['X-API-Signature'], 'wrong');
});

test('健康检查和签名都通过时返回成功，且不会请求创建登录二维码', async () => {
    reset();
    mocks.postResponses = [{ status: 200, data: { ok: false, code: 'TASK_EXPIRED', status: 'expired' } }];
    const result = await testLoginService('http://qq-auth.local:8787/', 'sig');
    assert.match(result.message, /连接成功/);
    assert.equal(mocks.calls.filter(call => call.url.endsWith('/api/qq/login/qrcode')).length, 0);
    assert.equal(mocks.calls.find(call => call.method === 'get').url, 'http://qq-auth.local:8787/api/health');
});

test('未开启 QQ 扫码时创建任务被拒绝', async () => {
    reset();
    mocks.settings = { qqQrLogin: false, napCatEndpoint: '', napCatSignature: '' };
    await assert.rejects(() => createLoginTask(), /QQ扫码登录未开启/);
});