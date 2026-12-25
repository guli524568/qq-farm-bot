'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const linksPath = require.resolve('../dist/models/store/harvest-links');
const accountsPath = require.resolve('../dist/models/store/accounts');
const pathsPath = require.resolve('../dist/config/runtime-paths');

/** 用指定账号集合加载一份干净的内存版 harvest-links，避免污染真实数据文件。 */
function loadHarvestLinks(getAccounts) {
    const saved = new Map([linksPath, accountsPath, pathsPath].map(key => [key, require.cache[key]]));
    require.cache[accountsPath] = {
        id: accountsPath, filename: accountsPath, loaded: true, children: [], paths: [],
        exports: { getAccounts: () => ({ accounts: getAccounts() }) },
    };
    // 仅提供 ensureDataDir，没有 getDataFile -> 模块退回内存存储
    require.cache[pathsPath] = {
        id: pathsPath, filename: pathsPath, loaded: true, children: [], paths: [],
        exports: { ensureDataDir() {} },
    };
    delete require.cache[linksPath];
    const mod = require(linksPath);
    return {
        ...mod,
        restore() {
            for (const [key, cached] of saved) {
                if (cached) require.cache[key] = cached;
                else delete require.cache[key];
            }
        },
    };
}

function qq(id, ownerId, uin) {
    return { id, platform: 'qq', ownerId, username: `u-${id}`, uin: String(uin), qq: String(uin) };
}

test('多用户隔离：跨用户的关联会被过滤，候选与保存也只允许同 owner', () => {
    const accounts = [
        qq('1', 'u1', 10001),
        qq('2', 'u1', 10002),
        qq('3', 'u1', 10003),
        qq('4', 'u2', 10004),
    ];
    const links = loadHarvestLinks(() => accounts);
    try {
        assert.deepEqual(links.normalizeHarvestLinks([
            { altAccountId: '2', mainAccountId: '1', linkId: 'ok' },
            { altAccountId: '3', mainAccountId: '4', linkId: 'cross-owner' },
        ], accounts), [{ altAccountId: '2', mainAccountId: '1', linkId: 'ok' }]);

        // 普通用户 u1 的账号 3：候选里不能看到 u2 的账号 4
        const settings3 = links.getHarvestLinkSettings('3');
        assert.deepEqual(settings3.eligibleMainAccountIds, ['1', '2']);
        // 保存跨用户关联必须被拒绝
        const rejected = links.setHarvestLink('3', '4');
        assert.equal(rejected.status, 409);
        assert.equal(links.getHarvestLink('3').mainAccountId, null);
    } finally {
        links.restore();
    }
});

test('多小号：同一大号可关联多个小号，候选不再排除已是别人大号的账号，重复保存保留 linkId', () => {
    const accounts = [
        qq('1', 'u1', 10001),
        qq('2', 'u1', 10002),
        qq('3', 'u1', 10003),
    ];
    const links = loadHarvestLinks(() => accounts);
    try {
        const first = links.setHarvestLink('2', '1');
        assert.equal(first.status, undefined);
        const firstLinkId = first.data.linkId;
        assert.ok(firstLinkId);

        // 账号 3 的候选里仍应包含大号 1（不能因为 1 已经是别人的大号就被排除）
        assert.deepEqual(links.getHarvestLinkSettings('3').eligibleMainAccountIds, ['1']);
        const second = links.setHarvestLink('3', '1');
        assert.equal(second.status, undefined);
        assert.deepEqual(links.getHarvestLink('1').altAccountIds.sort(), ['2', '3']);
        assert.equal(links.getHarvestLink('1').linkId, null);

        // 重复保存同一个关联：幂等返回，原 linkId 不能变化/被解除
        const again = links.setHarvestLink('2', '1');
        assert.equal(again.status, undefined);
        assert.equal(again.data.linkId, firstLinkId);
        assert.equal(again.data.mainAccountId, '1');
        assert.deepEqual(links.getHarvestLink('1').altAccountIds.sort(), ['2', '3']);
    } finally {
        links.restore();
    }
});

test('多用户隔离：不同用户的账号即使模板相同也不能建立关联', () => {
    const accounts = [
        qq('1', 'u1', 10001),
        qq('2', 'u2', 10002),
    ];
    const links = loadHarvestLinks(() => accounts);
    try {
        const result = links.setHarvestLink('2', '1');
        assert.equal(result.status, 409);
        assert.deepEqual(links.getHarvestLink('2').altAccountIds, []);
        assert.equal(links.getHarvestLink('2').mainAccountId, null);
    } finally {
        links.restore();
    }
});