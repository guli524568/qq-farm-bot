import type { LoginSettings } from '../../types/config';
export {};

const axios = require('axios').default;
const store = require('../../models/store');

const QQ_MINIAPP_APP_ID = '1112386029';
const REQUEST_TIMEOUT_MS = 120_000;

export type QqLoginTaskStatus
    = 'waiting_scan'
    | 'scanned'
    | 'confirmed'
    | 'cancelled'
    | 'expired'
    | 'failed';

export interface QqLoginTask {
    taskId: string;
    status: QqLoginTaskStatus;
    qrImage: string;
    expiresAt: number;
}

export interface QqMiniappLoginResult {
    code: string;
    nickname?: string;
}

function loginSettings(): LoginSettings {
    const settings = store.getLoginSettings();
    if (!settings?.qqQrLogin)
        throw new Error('QQ扫码登录未开启');
    if (!settings.napCatEndpoint || !settings.napCatSignature)
        throw new Error('请先配置 QQ 扫码服务地址和接口签名');
    return settings;
}

function apiUrl(endpoint: string, path: string): string {
    return `${endpoint.replace(/\/+$/, '')}${path}`;
}

function normalizeLoginServiceEndpoint(raw: unknown): string {
    const endpoint = String(raw || '').trim().replace(/\/+$/, '');
    if (!endpoint)
        throw new Error('请填写 QQ 扫码服务地址');
    let parsed: URL;
    try {
        parsed = new URL(endpoint);
    }
    catch {
        throw new Error('QQ 扫码服务地址格式不正确，请填写完整的 http:// 或 https:// 地址');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
        throw new Error('QQ 扫码服务地址需以 http:// 或 https:// 开头');
    return endpoint;
}

function napCatErrorMessage(data: any): string {
    const errorCode = String(data?.code || '').trim().toUpperCase();
    switch (errorCode) {
        case 'SIGNATURE_REQUIRED':
            return 'NapCat 接口签名缺失，请检查配置';
        case 'INVALID_SIGNATURE':
            return 'NapCat 接口签名无效，请检查配置';
        case 'WORKFLOW_BUSY':
            return 'NapCat 登录工作流繁忙，请稍后重试';
        case 'LOGIN_REQUIRED':
            return 'QQ 登录尚未确认，请先完成扫码确认';
        case 'LOGOUT_REQUIRED':
            return '上一位 QQ 登录尚未注销，请稍后重试';
        case 'TASK_EXPIRED':
            return 'QQ 登录任务已过期，请重新获取二维码';
        default:
            return `NapCat 接口返回失败${errorCode ? `（${errorCode}）` : ''}`;
    }
}

function normalizeTask(raw: any): QqLoginTask {
    const task = (raw?.task && typeof raw.task === 'object') ? raw.task : {};
    const taskId = String(task.id || '').trim();
    const status = String(task.status || '').trim() as QqLoginTaskStatus;
    const qrImage = String(task.qrImage || '').trim();
    const expiresAt = Number(task.expiresAt);
    if (!taskId)
        throw new Error('NapCat 返回的登录任务无效');
    if (!qrImage)
        throw new Error('NapCat 未返回登录二维码');
    return {
        taskId,
        status,
        qrImage,
        expiresAt: Number.isFinite(expiresAt) ? expiresAt : 0,
    };
}

async function requestNapCat(path: string, body: Record<string, unknown>, requireOk = true): Promise<any> {
    const settings = loginSettings();
    let response;
    try {
        response = await axios.post(apiUrl(settings.napCatEndpoint, path), body, {
            timeout: REQUEST_TIMEOUT_MS,
            validateStatus: status => status === 200,
            headers: {
                'Content-Type': 'application/json',
                'X-API-Signature': settings.napCatSignature,
            },
        });
    }
    catch (error: any) {
        if (error?.code === 'ECONNABORTED' || error?.message?.includes('timeout'))
            throw new Error('QQ 扫码服务请求超时，请检查服务状态');
        throw new Error('无法连接 QQ 扫码服务（qq-miniapp-auth），请检查地址和服务状态');
    }

    const data = response?.data;
    if (requireOk && (!data || typeof data !== 'object' || data.ok !== true)) {
        throw new Error(napCatErrorMessage(data));
    }
    return data;
}

async function createLoginTask(): Promise<QqLoginTask> {
    return normalizeTask(await requestNapCat('/api/qq/login/qrcode', {}));
}

async function queryLoginStatus(taskId: string): Promise<QqLoginTask> {
    const id = String(taskId || '').trim();
    if (!id)
        throw new Error('登录任务 ID 不能为空');
    return normalizeTask(await requestNapCat('/api/qq/login/status', {
        taskId: id,
        refresh: false,
    }));
}

async function getMiniappCode(taskId: string): Promise<QqMiniappLoginResult> {
    const id = String(taskId || '').trim();
    if (!id)
        throw new Error('登录任务 ID 不能为空');
    const data = await requestNapCat('/api/qq/miniapp/code', {
        taskId: id,
        appId: QQ_MINIAPP_APP_ID,
    });
    const code = String(data?.code || '').trim();
    if (!code)
        throw new Error('NapCat 未返回小程序授权 Code');
    const nickname = typeof data?.nickname === 'string' ? data.nickname.trim() : '';
    return nickname ? { code, nickname } : { code };
}

async function cancelLoginTask(taskId: string): Promise<void> {
    const id = String(taskId || '').trim();
    if (!id)
        throw new Error('登录任务 ID 不能为空');
    await requestNapCat('/api/qq/logout', {
        taskId: id,
    }, false);
}

/**
 * 测试 qq-miniapp-auth 服务是否可达、NapCat 配置是否完整、接口签名是否正确。
 * 不创建登录任务，不占用唯一的 NapCat 工作流。
 */
async function testLoginService(rawEndpoint: unknown, rawSignature: unknown): Promise<{ message: string }> {
    const endpoint = normalizeLoginServiceEndpoint(rawEndpoint);
    const signature = String(rawSignature || '').trim();
    if (!signature)
        throw new Error('请填写接口签名');

    try {
        const healthResponse = await axios.get(`${endpoint}/api/health`, {
            timeout: 10_000,
            validateStatus: () => true,
        });
        const health = healthResponse?.data;
        if (healthResponse?.status === 404) {
            throw new Error('地址可访问，但没有找到 /api/health；请确认填写的是 qq-miniapp-auth 服务地址，而不是 NapCat WebUI 地址（6099）');
        }
        if (healthResponse?.status !== 200 || !health || typeof health !== 'object' || health.ok !== true) {
            throw new Error(`QQ 扫码服务健康检查失败（HTTP ${healthResponse?.status || '无响应'}）`);
        }
        const missing: string[] = [];
        if (health.napcatConfigured === false) missing.push('NapCat OneBot');
        if (health.webUiConfigured === false) missing.push('NapCat WebUI');
        if (health.bridgeConfigured === false) missing.push('OpenAuth bridge');
        if (missing.length)
            throw new Error(`已连接 QQ 扫码服务，但服务端尚未配置：${missing.join('、')}`);

        const probeResponse = await axios.post(`${endpoint}/api/qq/login/status`, {
            taskId: '__qq_farm_connection_test__',
            refresh: false,
        }, {
            timeout: 10_000,
            validateStatus: () => true,
            headers: {
                'Content-Type': 'application/json',
                'X-API-Signature': signature,
            },
        });
        const probe = probeResponse?.data;
        if (probeResponse?.status === 404) {
            throw new Error('服务已连接，但没有找到 QQ 登录接口；请确认填写的是 qq-miniapp-auth 服务地址');
        }
        if (!probe || typeof probe !== 'object') {
            throw new Error('接口返回不是有效的 QQ 扫码服务响应，请检查服务地址');
        }
        const code = String(probe.code || '').trim().toUpperCase();
        if (code === 'SIGNATURE_REQUIRED' || code === 'INVALID_SIGNATURE')
            throw new Error(napCatErrorMessage(probe));
        // 任意非签名错误的业务响应（通常是 TASK_EXPIRED）都说明签名已通过校验。
        return { message: '连接成功，QQ 扫码服务和接口签名均正常' };
    }
    catch (error: any) {
        if (error?.isAxiosError || error?.code === 'ECONNABORTED' || error?.code === 'ECONNREFUSED' || error?.code === 'ENOTFOUND') {
            throw new Error('无法连接 QQ 扫码服务，请检查地址、容器状态和网络');
        }
        throw error;
    }
}

export {
    cancelLoginTask,
    createLoginTask,
    getMiniappCode,
    QQ_MINIAPP_APP_ID,
    queryLoginStatus,
    testLoginService,
};
