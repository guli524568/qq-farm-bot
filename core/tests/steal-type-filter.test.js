const assert = require('node:assert/strict');
const test = require('node:test');

const {
    getPlantStealTypeInfo,
    matchesStealTypeFilter,
    analyzeFriendLands,
} = require('../dist/services/friend/visit-strategy');
const {
    DEFAULT_ACCOUNT_CONFIG,
    normalizeAccountConfig,
} = require('../dist/models/store/shared-state');

function matureLand(landId, mutantIds = [], extra = {}) {
    return {
        id: landId,
        unlocked: true,
        level: 1,
        plant: {
            id: 1020112,
            phases: [{ phase: 6, begin_time: Math.floor(Date.now() / 1000) - 60 }],
            stealable: true,
            mutant_config_ids: mutantIds,
            ...extra,
        },
    };
}

function plant(mutantIds = [], extra = {}) {
    return {
        id: 1020112,
        phases: [{ phase: 6, begin_time: 0, mutant_config_ids: undefined }],
        mutant_config_ids: mutantIds,
        ...extra,
    };
}

test('变异/黄金作物识别：普通、非黄金变异、纯黄金、黄金+其他变异', () => {
    assert.deepEqual(getPlantStealTypeInfo(plant([])), {
        mutantConfigIds: [],
        isMutant: false,
        isGolden: false,
    });

    const frozen = getPlantStealTypeInfo(plant([1]));
    assert.equal(frozen.isMutant, true);
    assert.equal(frozen.isGolden, false);

    const golden = getPlantStealTypeInfo(plant([5]));
    assert.equal(golden.isMutant, false, '纯黄金作物单独归到黄金筛选，不算非黄金变异');
    assert.equal(golden.isGolden, true);

    const combo = getPlantStealTypeInfo(plant([5, 12]));
    assert.equal(combo.isMutant, true);
    assert.equal(combo.isGolden, true);
    assert.deepEqual(combo.mutantConfigIds, [5, 12]);
});

test('阶段 mutants 里的变异记录与黄金变体名称也能识别', () => {
    const phaseGolden = getPlantStealTypeInfo({
        id: 1020112,
        phases: [
            { phase: 5, mutants: [] },
            { phase: 6, mutants: [{ mutant_config_id: 5 }] },
        ],
    });
    assert.equal(phaseGolden.isGolden, true);
    assert.equal(phaseGolden.isMutant, false);

    const namedGolden = getPlantStealTypeInfo(plant([], { name: '黄金·雷击木' }));
    assert.equal(namedGolden.isGolden, true);
    assert.equal(namedGolden.isMutant, false);
});

test('筛选组合：全选/变异/黄金/同时开启时的并集行为', () => {
    const plain = getPlantStealTypeInfo(plant([]));
    const mutant = getPlantStealTypeInfo(plant([4]));
    const golden = getPlantStealTypeInfo(plant([5]));
    const combo = getPlantStealTypeInfo(plant([5, 12]));

    for (const info of [plain, mutant, golden, combo]) {
        assert.equal(matchesStealTypeFilter(info, null), true);
        assert.equal(matchesStealTypeFilter(info, {}), true);
        assert.equal(matchesStealTypeFilter(info, { onlyMutant: false, onlyGolden: false }), true);
    }

    assert.equal(matchesStealTypeFilter(plain, { onlyMutant: true }), false);
    assert.equal(matchesStealTypeFilter(mutant, { onlyMutant: true }), true);
    assert.equal(matchesStealTypeFilter(golden, { onlyMutant: true }), false);
    assert.equal(matchesStealTypeFilter(combo, { onlyMutant: true }), true);

    assert.equal(matchesStealTypeFilter(plain, { onlyGolden: true }), false);
    assert.equal(matchesStealTypeFilter(mutant, { onlyGolden: true }), false);
    assert.equal(matchesStealTypeFilter(golden, { onlyGolden: true }), true);
    assert.equal(matchesStealTypeFilter(combo, { onlyGolden: true }), true);

    // 同时开启两个筛选 = 变异作物 OR 黄金作物
    assert.equal(matchesStealTypeFilter(plain, { onlyMutant: true, onlyGolden: true }), false);
    assert.equal(matchesStealTypeFilter(mutant, { onlyMutant: true, onlyGolden: true }), true);
    assert.equal(matchesStealTypeFilter(golden, { onlyMutant: true, onlyGolden: true }), true);
    assert.equal(matchesStealTypeFilter(combo, { onlyMutant: true, onlyGolden: true }), true);
});

test('analyzeFriendLands 按类型筛选可偷地块', () => {
    const lands = [
        matureLand(1, []),
        matureLand(2, [4]),
        matureLand(3, [5]),
        matureLand(4, [5, 12]),
    ];

    assert.deepEqual(analyzeFriendLands(lands, 1000).stealable, [1, 2, 3, 4]);
    assert.deepEqual(
        analyzeFriendLands(lands, 1000, '', { stealTypeFilter: { onlyMutant: true } }).stealable,
        [2, 4],
    );
    assert.deepEqual(
        analyzeFriendLands(lands, 1000, '', { stealTypeFilter: { onlyGolden: true } }).stealable,
        [3, 4],
    );
    assert.deepEqual(
        analyzeFriendLands(lands, 1000, '', { stealTypeFilter: { onlyMutant: true, onlyGolden: true } }).stealable,
        [2, 3, 4],
    );
});

test('自动化配置默认偷全部作物，两个筛选字段可同时保存为 true', () => {
    assert.equal(DEFAULT_ACCOUNT_CONFIG.automation.friend_steal_only_mutant, false);
    assert.equal(DEFAULT_ACCOUNT_CONFIG.automation.friend_steal_only_golden, false);

    const legacy = normalizeAccountConfig({}).automation;
    assert.equal(legacy.friend_steal_only_mutant, false);
    assert.equal(legacy.friend_steal_only_golden, false);

    const saved = normalizeAccountConfig({
        automation: {
            friend_steal_only_mutant: true,
            friend_steal_only_golden: true,
        },
    }).automation;
    assert.equal(saved.friend_steal_only_mutant, true);
    assert.equal(saved.friend_steal_only_golden, true);
});
test('好友页手动偷取同样套用当前偷菜类型筛选', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'services', 'friend', 'visit-strategy.ts'), 'utf8');
    const manualStart = source.indexOf('export async function doFriendOperation');
    const manualSection = source.slice(manualStart, manualStart + 2500);
    assert.match(manualSection, /stealTypeFilter:\s*getConfiguredStealTypeFilter\(\)/);
});
