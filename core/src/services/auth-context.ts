export {};
const { AsyncLocalStorage } = require('node:async_hooks') as typeof import('node:async_hooks');

export interface AuthSession {
    token: string;
    userId: string;
    username: string;
    role: 'admin' | 'user';
    createdAt: number;
}

const storage = new AsyncLocalStorage<any>();

function runWithAuth<T>(auth: any, fn: () => T): T {
    return storage.run(auth || null, fn);
}

function getCurrentAuth(): any {
    return storage.getStore() || null;
}

function isAdminAuth(auth: any = getCurrentAuth()): boolean {
    return !auth || auth.role === 'admin';
}

function getCurrentUserId(): string {
    const auth = getCurrentAuth();
    return auth ? String(auth.userId || '') : '';
}

function isOwnedByAuth(account: any, auth: any = getCurrentAuth()): boolean {
    if (!account) return false;
    if (isAdminAuth(auth)) return true;
    return String(account.ownerId || '') === String(auth.userId || '');
}

function filterAccountsForAuth<T extends any[]>(accounts: T): T {
    const auth = getCurrentAuth();
    if (!auth || auth.role === 'admin') return accounts;
    return accounts.filter((account: any) => isOwnedByAuth(account, auth)) as T;
}

function createForbiddenError(message = '无权访问该账号'): Error {
    const error: any = new Error(message);
    error.status = 403;
    return error;
}

module.exports = {
    runWithAuth,
    getCurrentAuth,
    isAdminAuth,
    getCurrentUserId,
    isOwnedByAuth,
    filterAccountsForAuth,
    createForbiddenError,
};
