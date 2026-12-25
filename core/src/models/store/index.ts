export {};
const globalConfig = require('./global-config');
const accountConfig = require('./account-config');
const accounts = require('./accounts');
const harvestLinks = require('./harvest-links');
const userNotifications = require('./user-notifications');
const userQqBot = require('./user-qq-bot');

function getOfflineReminderForUser(userId: unknown) {
    const key = String(userId || '').trim();
    if (!key || key === 'admin') return globalConfig.getOfflineReminder();
    return userNotifications.getUserOfflineReminder(key);
}

function setOfflineReminderForUser(userId: unknown, cfg: Record<string, any> = {}) {
    const key = String(userId || '').trim();
    if (!key) throw new Error('缺少用户信息');
    if (key === 'admin') return globalConfig.setOfflineReminder(cfg);
    return userNotifications.setUserOfflineReminder(key, cfg);
}

function getOfflineReminderForAccount(accountId: unknown) {
    const id = String(accountId || '').trim();
    if (!id) return globalConfig.getOfflineReminder();
    const all = accounts.getAccounts().accounts || [];
    const account = all.find((item: any) => String(item?.id || '') === id);
    const ownerId = String(account?.ownerId || 'admin').trim() || 'admin';
    return getOfflineReminderForUser(ownerId);
}

module.exports = {
    // Account config
    getConfigSnapshot: accountConfig.getConfigSnapshot,
    applyConfigSnapshot: accountConfig.applyConfigSnapshot,
    getAutomation: accountConfig.getAutomation,
    setAutomation: accountConfig.setAutomation,
    isAutomationOn: accountConfig.isAutomationOn,
    getPreferredSeed: accountConfig.getPreferredSeed,
    getCapitalMode: accountConfig.getCapitalMode,
    setCapitalMode: accountConfig.setCapitalMode,
    getRanchPolicyState: accountConfig.getRanchPolicyState,
    setRanchPolicyState: accountConfig.setRanchPolicyState,
    getPetTravelPolicyState: accountConfig.getPetTravelPolicyState,
    setPetTravelPolicyState: accountConfig.setPetTravelPolicyState,
    getPlantingStrategy: accountConfig.getPlantingStrategy,
    getBagSeedPriority: accountConfig.getBagSeedPriority,
    getBagSeedMultiLandReservationEnabled: accountConfig.getBagSeedMultiLandReservationEnabled,
    getBagSeedLandTypes: accountConfig.getBagSeedLandTypes,
    getBagSeedFallbackStrategy: accountConfig.getBagSeedFallbackStrategy,
    getPrioritize2x2Crops: accountConfig.getPrioritize2x2Crops,
    getIntervals: accountConfig.getIntervals,
    getFriendQuietHours: accountConfig.getFriendQuietHours,
    getKnownFriendGids: accountConfig.getKnownFriendGids,
    setKnownFriendGids: accountConfig.setKnownFriendGids,
    getWatchlistFriendGids: accountConfig.getWatchlistFriendGids,
    getWatchlistResetMeta: accountConfig.getWatchlistResetMeta,
    setWatchlistConfig: accountConfig.setWatchlistConfig,
    readWatchlistStateMirror: accountConfig.readWatchlistStateMirror,
    writeWatchlistStateMirror: accountConfig.writeWatchlistStateMirror,
    getKnownFriendGidSyncCooldownSec: accountConfig.getKnownFriendGidSyncCooldownSec,
    setKnownFriendGidSyncCooldownSec: accountConfig.setKnownFriendGidSyncCooldownSec,
    getFriendsListCacheTtlSec: accountConfig.getFriendsListCacheTtlSec,
    setFriendsListCacheTtlSec: accountConfig.setFriendsListCacheTtlSec,
    getFriendBlacklist: accountConfig.getFriendBlacklist,
    setFriendBlacklist: accountConfig.setFriendBlacklist,
    addFriendToBlacklist: accountConfig.addFriendToBlacklist,
    getRanchFriendBlacklist: accountConfig.getRanchFriendBlacklist,
    setRanchFriendBlacklist: accountConfig.setRanchFriendBlacklist,
    addRanchFriendToBlacklist: accountConfig.addRanchFriendToBlacklist,
    getStealDelaySeconds: accountConfig.getStealDelaySeconds,
    getPlantOrderRandom: accountConfig.getPlantOrderRandom,
    getPlantDelaySeconds: accountConfig.getPlantDelaySeconds,
    getFertilizerBuyOrganicCount: accountConfig.getFertilizerBuyOrganicCount,
    getFertilizerBuyOrganicThresholdHours: accountConfig.getFertilizerBuyOrganicThresholdHours,
    getFertilizerBuyNormalCount: accountConfig.getFertilizerBuyNormalCount,
    getFertilizerBuyNormalThresholdHours: accountConfig.getFertilizerBuyNormalThresholdHours,
    getFertilizerBuyCheckIntervalMinutes: accountConfig.getFertilizerBuyCheckIntervalMinutes,
    getAutoAcceptFriendMinLevel: accountConfig.getAutoAcceptFriendMinLevel,
    getAutoAcceptRequireOwnLevel: accountConfig.getAutoAcceptRequireOwnLevel,
    getAutoAcceptHarvestStealEnabled: accountConfig.getAutoAcceptHarvestStealEnabled,
    getAutoAcceptHarvestStealHarvest: accountConfig.getAutoAcceptHarvestStealHarvest,
    getAutoAcceptHarvestStealSteal: accountConfig.getAutoAcceptHarvestStealSteal,
    getPlantBlacklist: accountConfig.getPlantBlacklist,
    setPlantBlacklist: accountConfig.setPlantBlacklist,
    getDefaultAccountConfig: accountConfig.getDefaultAccountConfig,
    getUserDefaultAccountPlan: accountConfig.getUserDefaultAccountPlan,
    setUserDefaultAccountPlan: accountConfig.setUserDefaultAccountPlan,
    applyUserDefaultAccountPlan: accountConfig.applyUserDefaultAccountPlan,

    // Global config
    getUI: globalConfig.getUI,
    setUITheme: globalConfig.setUITheme,
    getLoginSettings: globalConfig.getLoginSettings,
    setLoginSettings: globalConfig.setLoginSettings,
    getOfflineReminder: globalConfig.getOfflineReminder,
    setOfflineReminder: globalConfig.setOfflineReminder,
    getOfflineReminderForUser,
    setOfflineReminderForUser,
    getOfflineReminderForAccount,
    getQqBotPush: globalConfig.getQqBotPush,
    setQqBotPush: globalConfig.setQqBotPush,
    getUserQqBotBinding: userQqBot.getUserQqBotBinding,
    bindQqBotUser: userQqBot.bindQqBotUser,
    setUserQqBotDefault: userQqBot.setUserQqBotDefault,
    deleteUserQqBotOpenid: userQqBot.deleteUserQqBotOpenid,
    setUserQqBotRouting: userQqBot.setUserQqBotRouting,
    listUserQqBotBindings: userQqBot.listUserQqBotBindings,
    getSmtp: globalConfig.getSmtp,
    setSmtp: globalConfig.setSmtp,

    // Accounts
    getAccounts: accounts.getAccounts,
    addOrUpdateAccount: accounts.addOrUpdateAccount,
    deleteAccount: accounts.deleteAccount,
    transferAccountsOwnership: accounts.transferAccountsOwnership,
    getHarvestLink: harvestLinks.getHarvestLink,
    getHarvestLinkSettings: harvestLinks.getHarvestLinkSettings,
    setHarvestLink: harvestLinks.setHarvestLink,
    removeHarvestLinksForAccount: harvestLinks.removeHarvestLinksForAccount,
    clearHarvestLinkIfIdentityChanged: harvestLinks.clearHarvestLinkIfIdentityChanged,

    // System config
    getSystemConfig: globalConfig.getSystemConfig,
    setSystemConfig: globalConfig.setSystemConfig,
};
