const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const CORE_DIR = path.join(ROOT, 'core');

test('雪乡围炉官方物品、变异、展台与图标资源齐全', () => {
    const items = JSON.parse(fs.readFileSync(path.join(CORE_DIR, 'src/gameConfig/ItemInfo.json'), 'utf8'));
    const mcItems = JSON.parse(fs.readFileSync(path.join(CORE_DIR, 'src/gameConfig/ranch/MCItemInfo.json'), 'utf8'));
    const mutants = JSON.parse(fs.readFileSync(path.join(CORE_DIR, 'src/gameConfig/MutantEffect.json'), 'utf8'));
    const pedestals = JSON.parse(fs.readFileSync(path.join(CORE_DIR, 'src/gameConfig/collections/CollectionPedestal.json'), 'utf8'));

    const expectedIds = [
        200000, 610314, 101628, 1059, 10024, 10025, 2170, 401014, 501001,
        201014, 202014, 203014, 204014, 205014, 206014, 207014, 208014, 209003,
        1055, 1056,
    ];
    for (const id of expectedIds) {
        assert.ok(items.some(item => Number(item.id) === id), `ItemInfo 缺少 ${id}`);
        assert.ok(mcItems.some(item => Number(item.id) === id), `MCItemInfo 缺少 ${id}`);
        const png = path.join(CORE_DIR, 'src/gameConfig/seed_images_named/seed_images', `${id}.png`);
        assert.ok(fs.existsSync(png) && fs.statSync(png).size > 100, `缺少物品图片 ${id}.png`);
    }
    const snowMutant = mutants.find(mutant => Number(mutant.id) === 19);
    assert.ok(snowMutant && snowMutant.name === '雪乡', '缺少第 19 号雪乡变异');
    assert.ok(fs.existsSync(path.join(CORE_DIR, 'src/gameConfig/seed_images_named/mutant/19.png')));
    assert.ok(pedestals.some(row => Number(row.pedestal_id) === 610314), '缺少雪落琉璃展台 610314');

    for (const icon of ['icon.png', 'wish-ticket.png', 'bless.png', 'mutant.png']) {
        const file = path.join(ROOT, 'web/public/activity-assets/snow-hearth', icon);
        assert.ok(fs.existsSync(file) && fs.statSync(file).size > 100, `缺少活动图标 ${icon}`);
    }
    assert.equal(items.find(item => Number(item.id) === 1056)?.name, '祈愿券');
    assert.equal(items.find(item => Number(item.id) === 610314)?.name, '雪落琉璃');
});

test('活动组只读详情接口已接入 HTTP、数据提供器与 Worker RPC', () => {
    const service = require('../dist/services/activity-center');
    assert.equal(typeof service.getActivityGroupDetail, 'function');
    const routeSrc = fs.readFileSync(path.join(CORE_DIR, 'src/controllers/admin/activity-center/overview-routes.ts'), 'utf8');
    const providerSrc = fs.readFileSync(path.join(CORE_DIR, 'src/runtime/data-provider.ts'), 'utf8');
    const workerSrc = fs.readFileSync(path.join(CORE_DIR, 'src/core/worker.ts'), 'utf8');
    assert.match(routeSrc, /\/api\/activity-center\/group/);
    assert.match(routeSrc, /getActivityGroupDetail/);
    assert.match(providerSrc, /getActivityGroupDetail:/);
    assert.match(workerSrc, /case 'getActivityGroupDetail':/);
});
