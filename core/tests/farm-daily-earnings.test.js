const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const statsFile = path.resolve(__dirname, '../dist/services/stats.js');
const statsSource = fs.readFileSync(statsFile, 'utf8');
const actualRequire = createRequire(statsFile);

function makeDataDir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-earnings-yesterday-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
}

/** 每个用例一份独立的 stats 模块实例，日期与落盘定时器都可控。 */
function loadStats(dataDir, dayRef) {
    const customRequire = (id) => {
        if (id === '../config/runtime-paths') {
            return {
                getDataDir: () => dataDir,
                getDataFile: filename => path.join(dataDir, filename),
                ensureDataDir: () => {
                    fs.mkdirSync(dataDir, { recursive: true });
                    return dataDir;
                },
            };
        }
        if (id === '../utils/utils') {
            return { getSystemDateKey: () => dayRef.day };
        }
        return actualRequire(id);
    };
    const box = { exports: {} };
    vm.runInNewContext(statsSource, {
        module: box,
        exports: box.exports,
        require: customRequire,
        Date,
        setTimeout: (fn) => {
            fn();
            return 0;
        },
        clearTimeout: () => {},
        process: { env: {}, pid: 12345, uptime: () => 90000 },
        console: { warn: () => {}, log: () => {} },
    });
    return box.exports;
}

function writeSaved(dataDir, accountId, payload) {
    const dir = path.join(dataDir, 'stats');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${accountId}.json`), JSON.stringify(payload), 'utf8');
}

function readSaved(dataDir, accountId) {
    return JSON.parse(fs.readFileSync(path.join(dataDir, 'stats', `${accountId}.json`), 'utf8'));
}

const yesterdayAmounts = { exp: 120, gold: 340, coupon: 56, goldBean: 78 };
const plain = value => JSON.parse(JSON.stringify(value));

test('跨日后重启：正确恢复昨天的收益，不再因日期差一天显示横线', (t) => {
    const dataDir = makeDataDir(t);
    const dayRef = { day: '2026-12-24' };
    const api = loadStats(dataDir, dayRef);
    writeSaved(dataDir, 'acc-1', {
        date: '2026-12-23',
        operations: {},
        ranchOperations: {},
        initialState: {},
        earnings: yesterdayAmounts,
    });

    api.initStatsWithPersistence('acc-1', 1000, 600, 60, 14);
    const snapshot = api.getStats({}, { gold: 1000, exp: 600, coupon: 60, goldBean: 14 }, true, {});

    assert.deepEqual(plain(snapshot.farmDailyEarnings.amounts), { exp: 0, gold: 0, coupon: 0, goldBean: 0 });
    assert.equal(snapshot.farmDailyEarnings.yesterday?.day, '2026-12-23');
    assert.deepEqual(plain(snapshot.farmDailyEarnings.yesterday?.amounts), yesterdayAmounts);
});

test('跨月与跨年边界：昨天日期按日历日回退而不是固定减两天', (t) => {
    for (const [today, yesterday] of [
        ['2026-03-01', '2026-02-28'],
        ['2026-01-01', '2025-12-31'],
        ['2027-01-01', '2026-12-31'],
    ]) {
        const dataDir = makeDataDir(t);
        const dayRef = { day: today };
        const api = loadStats(dataDir, dayRef);
        writeSaved(dataDir, 'acc-boundary', {
            date: yesterday,
            operations: {},
            ranchOperations: {},
            initialState: {},
            earnings: yesterdayAmounts,
        });
        api.initStatsWithPersistence('acc-boundary', 1000, 600, 60, 14);
        const snapshot = api.getStats({}, { gold: 1000, exp: 600, coupon: 60, goldBean: 14 }, true, {});
        assert.equal(snapshot.farmDailyEarnings.yesterday?.day, yesterday, `${today} 应回看到 ${yesterday}`);
        assert.deepEqual(plain(snapshot.farmDailyEarnings.yesterday?.amounts), yesterdayAmounts);
    }
});

test('运行中跨天：昨日归档为上一自然日、今日归零，并立即落盘', (t) => {
    const dataDir = makeDataDir(t);
    const dayRef = { day: '2026-12-23' };
    const api = loadStats(dataDir, dayRef);
    api.initStatsWithPersistence('acc-2', 1000, 500, 10, 5);

    const today = api.getStats({}, { gold: 1100, exp: 550, coupon: 12, goldBean: 6 }, true, {});
    assert.deepEqual(plain(today.farmDailyEarnings.amounts), { exp: 50, gold: 100, coupon: 2, goldBean: 1 });

    dayRef.day = '2026-12-24';
    const nextDay = api.getStats({}, { gold: 1100, exp: 550, coupon: 12, goldBean: 6 }, true, {});
    assert.equal(nextDay.farmDailyEarnings.day, '2026-12-24');
    assert.deepEqual(plain(nextDay.farmDailyEarnings.amounts), { exp: 0, gold: 0, coupon: 0, goldBean: 0 });
    assert.equal(nextDay.farmDailyEarnings.yesterday?.day, '2026-12-23');
    assert.deepEqual(plain(nextDay.farmDailyEarnings.yesterday?.amounts), { exp: 50, gold: 100, coupon: 2, goldBean: 1 });

    const saved = readSaved(dataDir, 'acc-2');
    assert.equal(saved.date, '2026-12-24');
    assert.equal(saved.yesterday?.day, '2026-12-23');
    assert.deepEqual(saved.yesterday?.amounts, { exp: 50, gold: 100, coupon: 2, goldBean: 1 });

    // 当天再重启时，昨日归档也能从同日存档继续恢复。
    const restarted = loadStats(dataDir, dayRef);
    restarted.initStatsWithPersistence('acc-2', 1100, 550, 12, 6);
    const afterRestart = restarted.getStats({}, { gold: 1100, exp: 550, coupon: 12, goldBean: 6 }, true, {});
    assert.equal(afterRestart.farmDailyEarnings.yesterday?.day, '2026-12-23');
    assert.deepEqual(plain(afterRestart.farmDailyEarnings.yesterday?.amounts), { exp: 50, gold: 100, coupon: 2, goldBean: 1 });
});

test('中间断档超过一天时不把旧记录误当成昨天', (t) => {
    const dataDir = makeDataDir(t);
    const dayRef = { day: '2026-12-24' };
    const api = loadStats(dataDir, dayRef);
    writeSaved(dataDir, 'acc-gap', {
        date: '2026-12-22',
        operations: {},
        ranchOperations: {},
        initialState: {},
        earnings: yesterdayAmounts,
    });
    api.initStatsWithPersistence('acc-gap', 1000, 600, 60, 14);
    const snapshot = api.getStats({}, { gold: 1000, exp: 600, coupon: 60, goldBean: 14 }, true, {});
    assert.equal(snapshot.farmDailyEarnings.yesterday, null);
});