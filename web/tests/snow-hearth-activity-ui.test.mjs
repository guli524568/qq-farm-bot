import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'

const read = relative => readFileSync(new URL(relative, import.meta.url), 'utf8')

test('农场活动中心展示雪乡围炉入口并可打开完整玩法页', () => {
  const activity = read('../src/views/Activity.vue')
  assert.match(activity, /import WinterWishPage from '\.\/activity-center\/WinterWishPage\.vue'/)
  assert.match(activity, /activityCenterStore\.refresh/)
  assert.match(activity, /resolveActivityGameplay\(activity\)\?\.module\.key !== 'winterwish'/)
  assert.match(activity, /href="#winter-wish"/)
  assert.match(activity, /雪乡围炉/)
  assert.match(activity, /<WinterWishPage v-if="showWinterWish" @back="showWinterWish = false" \/>/)
})

test('活动中心目录与玩法映射接入雪乡围炉', () => {
  const center = read('../src/views/ActivityCenter.vue')
  assert.match(center, /import WinterWishPage from '\.\/activity-center\/WinterWishPage\.vue'/)
  assert.match(center, /selectedActivity === 'winterwish'/)
  const registry = read('../src/components/activity/gameplays/index.ts')
  assert.match(registry, /winterWishGameplay/)
  assert.match(registry, /2026122200/)
  assert.match(registry, /name\.includes\('雪乡围炉'\)/)
})

test('雪乡围炉玩法页与官方素材齐全', () => {
  const page = read('../src/views/activity-center/WinterWishPage.vue')
  assert.match(page, /\/api\/activity-center\/winter-wish/)
  assert.match(page, /\/api\/activities\/share-reward\/2026122204\/\$\{action\}/)
  assert.match(page, /\/api\/activities\/share-reward\/2026122204\/resolve/)
  // 有福同享的领取日志改为点击日志页签后加载，失败只停留在日志区内，不再污染整页错误条。
  assert.doesNotMatch(page, /function switchTab\([\s\S]{0,160}loadLogs\(\)/)
  assert.match(page, /const logsError = ref\(''\)/)
  assert.match(page, /logsError\.value = errorText\(err\)/)
  assert.match(page, /点击上方「我领取的」或「我分享的」查看记录/)
  // 同步 li 最新修复：单抽 10 券、十连 100 券，按可用有福同享礼包分享。
  assert.match(page, /祈愿券不足（单抽需 10 张）/)
  assert.match(page, /祈愿券不足（十连需 100 张）/)
  assert.match(page, /消耗祈愿券 ×10/)
  assert.match(page, /消耗祈愿券 ×100/)
  assert.match(page, /暂无可分享的有福同享礼包，每购买 50 张祈愿券可获得 1 个/)
  assert.match(page, /:disabled="!!shareDisabledReason \|\| pending\['share:share'\]"/)
  for (const asset of [
    '../public/activity-assets/qingmei/icon.png',
    '../public/activity-assets/chuanshu/icon.png',
    '../public/activity-assets/winter-wish/icon_skinLottery.png',
  ]) {
    assert.ok(existsSync(new URL(asset, import.meta.url)), `缺少活动图标 ${asset}`)
  }
  for (const asset of [
    'icon_skinLottery.png',
    'img_SkinLotteryCoreWinSure_title.png',
    'img_skinLotteryDraw_bg.png',
  ]) {
    assert.ok(existsSync(new URL(`../public/activity-assets/winter-wish/${asset}`, import.meta.url)), `缺少雪乡素材 ${asset}`)
  }
})
