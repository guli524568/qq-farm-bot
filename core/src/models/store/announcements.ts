export {};
/**
 * 面板公告：管理员发布的全局公告记录，按发布时间倒序保存在本地 JSON。
 *
 * 公告是所有面板用户共享的内容，不绑定农场账号；数据目录沿用 runtime-paths，
 * 测试或多实例部署可通过 FARM_DATA_DIR 隔离。读取/写入都做规范化，
 * 文件损坏或字段缺失不会让接口崩溃。
 */
const crypto = require('node:crypto');
const { readJsonFileStrict, writeJsonFileAtomic, storageError } = require('../../services/json-db');

const MAX_TITLE_LENGTH = 100;
const MAX_CONTENT_LENGTH = 5000;
const MAX_HISTORY = 500;
const DEFAULT_TITLE = '系统公告';

let memoryData: any = null;

function announcementsFile(): string | null {
    const paths = require('../../config/runtime-paths');
    if (typeof paths.getDataFile !== 'function') return null;
    return paths.getDataFile('announcements.json');
}

function normalizeAnnouncements(input: any): any[] {
    const list = Array.isArray(input)
        ? input
        : (input && Array.isArray(input.announcements) ? input.announcements : []);
    const seen = new Set<string>();
    const out: any[] = [];
    for (const row of list) {
        if (!row || typeof row !== 'object') continue;
        const id = String(row.id || '').trim();
        const content = String(row.content || '').trim();
        if (!id || !content || seen.has(id)) continue;
        seen.add(id);
        const createdAt = Number(row.createdAt);
        out.push({
            id,
            title: String(row.title || '').trim() || DEFAULT_TITLE,
            content,
            createdAt: Number.isFinite(createdAt) && createdAt > 0 ? Math.floor(createdAt) : 0,
            createdBy: String(row.createdBy || '').trim(),
            createdByName: String(row.createdByName || '').trim(),
            loginPopup: row.loginPopup === true,
        });
    }
    return out.sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
}

function readAnnouncements(): any[] {
    try {
        const file = announcementsFile();
        if (!file) return normalizeAnnouncements(memoryData);
        const raw = readJsonFileStrict(file, () => ({ announcements: [] }));
        return normalizeAnnouncements(raw);
    } catch (error) {
        throw storageError('读取', announcementsFile() || 'announcements.json', error);
    }
}

function writeAnnouncements(list: any[]): void {
    try {
        const file = announcementsFile();
        const normalized = normalizeAnnouncements(list).slice(0, MAX_HISTORY);
        if (!file) {
            memoryData = normalized;
            return;
        }
        require('../../config/runtime-paths').ensureDataDir();
        writeJsonFileAtomic(file, { announcements: normalized });
    } catch (error) {
        throw storageError('保存', announcementsFile() || 'announcements.json', error);
    }
}

function getAnnouncements(): any[] {
    return readAnnouncements();
}

function createAnnouncement(input: any = {}): any {
    const title = String(input?.title ?? '').trim() || DEFAULT_TITLE;
    const content = String(input?.content ?? '').trim();
    if (!content) return { ok: false, error: '请输入公告内容' };
    if (title.length > MAX_TITLE_LENGTH) return { ok: false, error: `公告标题不能超过 ${MAX_TITLE_LENGTH} 个字符` };
    if (content.length > MAX_CONTENT_LENGTH) return { ok: false, error: `公告内容不能超过 ${MAX_CONTENT_LENGTH} 个字符` };
    const now = Date.now();
    const loginPopup = input?.loginPopup === true;
    const record = {
        id: `ann_${now}_${crypto.randomBytes(4).toString('hex')}`,
        title,
        content,
        createdAt: now,
        createdBy: String(input?.createdBy || '').trim(),
        createdByName: String(input?.createdByName || '').trim(),
        loginPopup,
    };
    const existing = readAnnouncements();
    writeAnnouncements([record, ...existing]);
    return { ok: true, data: record };
}

function deleteAnnouncement(idInput: any): any {
    const id = String(idInput || '').trim();
    if (!id) return { ok: false, status: 400, error: '缺少公告 ID' };
    const existing = readAnnouncements();
    const target = existing.find(item => item.id === id);
    if (!target) return { ok: false, status: 404, error: '公告不存在或已被删除' };
    writeAnnouncements(existing.filter(item => item.id !== id));
    return { ok: true, data: { id, deleted: true } };
}

module.exports = {
    MAX_TITLE_LENGTH,
    MAX_CONTENT_LENGTH,
    MAX_HISTORY,
    getAnnouncements,
    createAnnouncement,
    deleteAnnouncement,
    normalizeAnnouncements,
};