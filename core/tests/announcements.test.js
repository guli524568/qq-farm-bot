require('./helpers/isolate-data');

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { tempData } = require('./helpers/isolate-data');
const announcements = require('../dist/models/store/announcements');
const { mountAnnouncementRoutes } = require('../dist/controllers/admin/announcement-routes');

const DATA_FILE = path.join(tempData, 'announcements.json');

function resetStore() {
    fs.rmSync(DATA_FILE, { force: true });
}

function setupRoutes() {
    const routes = new Map();
    const app = {
        get(routePath, ...handlers) { routes.set(`GET ${routePath}`, handlers); },
        post(routePath, ...handlers) { routes.set(`POST ${routePath}`, handlers); },
        delete(routePath, ...handlers) { routes.set(`DELETE ${routePath}`, handlers); },
    };
    mountAnnouncementRoutes(app);
    return { routes };
}

function makeRes() {
    return {
        statusCode: 200,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; },
    };
}

function makeReq(overrides = {}) {
    return { headers: {}, body: {}, ...overrides };
}

async function postAnnouncement(routes, req) {
    const handlers = routes.get('POST /api/announcements');
    assert.ok(Array.isArray(handlers) && handlers.length === 2, 'POST /api/announcements 必须先过 requireAdmin');
    const res = makeRes();
    let nextCalled = false;
    handlers[0](req, res, () => { nextCalled = true; });
    if (!nextCalled) return res;
    await handlers[1](req, res);
    return res;
}

async function deleteAnnouncement(routes, req) {
    const handlers = routes.get('DELETE /api/announcements/:id');
    assert.ok(Array.isArray(handlers) && handlers.length === 2, 'DELETE /api/announcements/:id 必须先过 requireAdmin');
    const res = makeRes();
    let nextCalled = false;
    handlers[0](req, res, () => { nextCalled = true; });
    if (!nextCalled) return res;
    await handlers[1](req, res);
    return res;
}

test('公告模型：发布、校验并持久化到 announcements.json，历史按时间倒序返回', async () => {
    resetStore();
    assert.deepEqual(announcements.getAnnouncements(), []);

    const first = announcements.createAnnouncement({
        title: '', content: '  欢迎使用面板  ', createdBy: 'admin', createdByName: '管理员',
    });
    assert.equal(first.ok, true);
    assert.equal(first.data.title, '系统公告');
    assert.equal(first.data.content, '欢迎使用面板');
    assert.equal(first.data.createdBy, 'admin');
    assert.equal(first.data.createdByName, '管理员');
    assert.equal(first.data.loginPopup, false, '未勾选登录弹窗的公告默认不弹');
    assert.ok(first.data.createdAt > 0);

    await new Promise(resolve => setTimeout(resolve, 5));
    const second = announcements.createAnnouncement({
        title: '维护通知', content: '今晚 23:00 维护', createdBy: 'admin2', createdByName: '超管', loginPopup: true,
    });
    assert.equal(second.ok, true);
    assert.equal(second.data.loginPopup, true);

    const list = announcements.getAnnouncements();
    assert.equal(list.length, 2);
    assert.deepEqual(list.map(item => item.id), [second.data.id, first.data.id]);
    assert.equal(list[0].loginPopup, true);
    assert.equal(list[1].loginPopup, false);

    const saved = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    assert.equal(saved.announcements.length, 2);
    assert.equal(saved.announcements[0].title, '维护通知');
    assert.equal(saved.announcements[0].loginPopup, true);

    // 校验失败不写入
    assert.equal(announcements.createAnnouncement({ content: '   ' }).ok, false);
    assert.equal(announcements.createAnnouncement({ content: 'x'.repeat(announcements.MAX_CONTENT_LENGTH + 1) }).ok, false);
    assert.equal(announcements.createAnnouncement({ title: 'x'.repeat(announcements.MAX_TITLE_LENGTH + 1), content: '内容' }).ok, false);
    assert.equal(announcements.getAnnouncements().length, 2);

    // 旧数据没有 loginPopup 字段时归一为 false，字符串等非布尔值也不会误开启弹窗。
    fs.writeFileSync(DATA_FILE, JSON.stringify({ announcements: [
        { id: 'legacy', title: '旧公告', content: '旧数据', createdAt: 1 },
        { id: 'truthy', title: '非布尔', content: '字符串', createdAt: 2, loginPopup: 'yes' },
    ] }));
    const legacy = announcements.getAnnouncements();
    assert.equal(legacy.length, 2);
    assert.equal(legacy[0].loginPopup, false);
    assert.equal(legacy[1].loginPopup, false);
    resetStore();
});

test('公告模型：删除历史公告会持久化移除，重复删除返回不存在', () => {
    resetStore();
    const first = announcements.createAnnouncement({ title: '保留', content: '第一条' });
    const second = announcements.createAnnouncement({ title: '删除我', content: '第二条' });
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);

    const deleted = announcements.deleteAnnouncement(second.data.id);
    assert.equal(deleted.ok, true);
    assert.deepEqual(deleted.data, { id: second.data.id, deleted: true });
    assert.deepEqual(announcements.getAnnouncements().map(item => item.id), [first.data.id]);
    const saved = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    assert.deepEqual(saved.announcements.map(item => item.id), [first.data.id]);

    const again = announcements.deleteAnnouncement(second.data.id);
    assert.equal(again.ok, false);
    assert.equal(again.status, 404);
    assert.equal(announcements.deleteAnnouncement('   ').status, 400);
    assert.deepEqual(announcements.getAnnouncements().map(item => item.id), [first.data.id]);
    resetStore();
});

test('公告接口：普通用户可读历史，但发布被 403 拒绝', async () => {
    // 路由挂载顺序：公告路由必须在全局鉴权中间件之后，GET 历史才会继承登录校验。
    const indexSource = fs.readFileSync(path.join(__dirname, '../src/controllers/admin/index.ts'), 'utf8');
    const authMountAt = indexSource.indexOf('mountAuthRoutes(app, ctx);');
    const announcementMountAt = indexSource.indexOf('mountAnnouncementRoutes(app);');
    assert.ok(authMountAt > 0 && announcementMountAt > authMountAt, '公告路由必须挂在 auth-routes 之后');

    resetStore();
    const { routes } = setupRoutes();

    const readRes = makeRes();
    await routes.get('GET /api/announcements')[0](makeReq(), readRes);
    assert.equal(readRes.statusCode, 200);
    assert.deepEqual(readRes.body, { ok: true, data: [] });

    const forbidden = await postAnnouncement(routes, makeReq({
        authUser: { userId: 'u1', username: 'normal', role: 'user' },
        body: { title: '越权公告', content: '普通用户不能发布' },
    }));
    assert.equal(forbidden.statusCode, 403);
    assert.equal(forbidden.body.ok, false);
    assert.match(forbidden.body.error, /管理员/);
    assert.deepEqual(announcements.getAnnouncements(), []);
});

test('公告接口：管理员发布成功并可被所有登录用户读取', async () => {
    resetStore();
    const { routes } = setupRoutes();

    const created = await postAnnouncement(routes, makeReq({
        authUser: { userId: 'admin', username: 'admin', role: 'admin' },
        body: { title: '活动通知', content: '今晚开启新活动', loginPopup: true },
    }));
    assert.equal(created.statusCode, 201);
    assert.equal(created.body.ok, true);
    assert.equal(created.body.data.title, '活动通知');
    assert.equal(created.body.data.createdByName, 'admin');
    assert.equal(created.body.data.loginPopup, true);

    const readRes = makeRes();
    await routes.get('GET /api/announcements')[0](makeReq(), readRes);
    assert.equal(readRes.body.ok, true);
    assert.equal(readRes.body.data.length, 1);
    assert.equal(readRes.body.data[0].content, '今晚开启新活动');
    assert.equal(readRes.body.data[0].loginPopup, true);

    const invalid = await postAnnouncement(routes, makeReq({
        authUser: { userId: 'admin', username: 'admin', role: 'admin' },
        body: { title: '空内容', content: '   ' },
    }));
    assert.equal(invalid.statusCode, 400);
    assert.equal(invalid.body.ok, false);
});

test('公告接口：仅管理员可删除历史公告，普通用户 403，缺失公告 404', async () => {
    resetStore();
    const { routes } = setupRoutes();
    const created = announcements.createAnnouncement({ title: '待删除', content: '删除测试', createdByName: 'admin' });
    assert.equal(created.ok, true);

    const forbidden = await deleteAnnouncement(routes, makeReq({
        authUser: { userId: 'u1', username: 'normal', role: 'user' },
        params: { id: created.data.id },
    }));
    assert.equal(forbidden.statusCode, 403);
    assert.equal(forbidden.body.ok, false);
    assert.match(forbidden.body.error, /管理员/);
    assert.equal(announcements.getAnnouncements().length, 1);

    const removed = await deleteAnnouncement(routes, makeReq({
        authUser: { userId: 'admin', username: 'admin', role: 'admin' },
        params: { id: created.data.id },
    }));
    assert.equal(removed.statusCode, 200);
    assert.deepEqual(removed.body, { ok: true, data: { id: created.data.id, deleted: true } });
    assert.deepEqual(announcements.getAnnouncements(), []);

    const missing = await deleteAnnouncement(routes, makeReq({
        authUser: { userId: 'admin', username: 'admin', role: 'admin' },
        params: { id: created.data.id },
    }));
    assert.equal(missing.statusCode, 404);
    assert.equal(missing.body.ok, false);
});