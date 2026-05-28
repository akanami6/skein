// Skein — 数据层：封装 chrome.storage.local 操作
// 所有方法返回 Promise，写入后自动广播变更事件
//
// 关键约定：conversation.id === conversation 在 storage 中的 key === convKey
// convKey 格式: "conv_{platform}_{rawId}"（由 content/common.js buildConversationKey 生成）

const ChatStorage = (() => {
  const STORAGE_KEY = 'chatfolder_data';
  const DELETED_TTL = 30 * 24 * 60 * 60 * 1000; // 黑名单 30 天过期
  const FREE_PROMPT_LIMIT = 5; // 免费版提示词数量上限（与文件夹的 5 个保持一致；超出引导升级 Pro）

  // 默认数据结构
  function getDefaults() {
    return {
      folders: {},
      conversations: {},
      deletedConversations: {},  // { convKey: deletedTimestamp }
      prompts: {},
      settings: {
        isPro: false,
        theme: 'auto',
        defaultExportFormat: 'markdown',
        enabledPlatforms: ['chatgpt', 'claude', 'gemini']
      }
    };
  }

  // 清理过期的黑名单条目
  function purgeExpiredDeleted(data) {
    const now = Date.now();
    const deleted = data.deletedConversations || {};
    for (const key of Object.keys(deleted)) {
      if (now - deleted[key] > DELETED_TTL) {
        delete deleted[key];
      }
    }
    data.deletedConversations = deleted;
  }

  // 读取全部数据
  function readAll() {
    return new Promise((resolve) => {
      chrome.storage.local.get(STORAGE_KEY, (result) => {
        if (result[STORAGE_KEY]) {
          const data = result[STORAGE_KEY];
          purgeExpiredDeleted(data);
          resolve(data);
        } else {
          resolve(getDefaults());
        }
      });
    });
  }

  // 写入全部数据并广播
  function writeAll(data) {
    return new Promise((resolve) => {
      chrome.storage.local.set({ [STORAGE_KEY]: data }, () => {
        // 广播变更事件给 sidepanel
        chrome.runtime.sendMessage({ type: 'DATA_CHANGED', payload: {} }).catch(() => {});
        resolve();
      });
    });
  }

  // 生成唯一 ID
  function generateId(prefix = '') {
    return `${prefix}${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  }

  // ====== 公开 API ======

  // 初始化存储（仅在首次安装时调用）
  async function initStorage() {
    const data = await readAll();
    if (!data._initialized) {
      data._initialized = true;
      await writeAll(data);
    }
    return data;
  }

  // 获取所有文件夹（树形结构）
  async function getFolders() {
    const data = await readAll();
    const folders = data.folders || {};
    const conversations = data.conversations || {};

    // 构建树：先找顶级文件夹，再挂子级
    const folderList = Object.values(folders);

    // 计算每个文件夹的对话数量（含子文件夹）
    function countConversations(folderId) {
      let count = 0;
      // 直接属于此文件夹的对话
      for (const conv of Object.values(conversations)) {
        if (conv.folderId === folderId) count++;
      }
      // 属于子文件夹的对话
      for (const child of folderList) {
        if (child.parentId === folderId) {
          count += countConversations(child.id);
        }
      }
      return count;
    }

    // 构建树节点
    function buildNode(folder) {
      const children = folderList
        .filter(f => f.parentId === folder.id)
        .sort((a, b) => (a.order || 0) - (b.order || 0))
        .map(buildNode);

      return {
        ...folder,
        children,
        conversationCount: countConversations(folder.id)
      };
    }

    // 顶级文件夹
    const roots = folderList
      .filter(f => !f.parentId)
      .sort((a, b) => (a.order || 0) - (b.order || 0))
      .map(buildNode);

    // 未被分类的对话数
    const uncategorizedCount = Object.values(conversations).filter(c => !c.folderId).length;

    return { roots, uncategorizedCount, total: folderList.length };
  }

  // 创建文件夹
  async function createFolder(name, parentId = null) {
    if (!name || !name.trim()) {
      throw new Error('文件夹名称不能为空');
    }

    const data = await readAll();
    const folders = data.folders || {};

    // 检查免费版限制
    const settings = data.settings || getDefaults().settings;
    if (!settings.isPro) {
      const count = Object.keys(folders).length;
      if (count >= 5) {
        throw new Error('FREE_LIMIT');
      }
    }

    // 如果指定了 parentId，确保父文件夹存在
    if (parentId && !folders[parentId]) {
      throw new Error('父文件夹不存在');
    }

    const id = generateId('folder_');
    const maxOrder = Object.values(folders)
      .filter(f => f.parentId === parentId)
      .reduce((max, f) => Math.max(max, f.order || 0), -1);

    folders[id] = {
      id,
      name: name.trim(),
      parentId: parentId || null,
      order: maxOrder + 1,
      createdAt: Date.now()
    };

    data.folders = folders;
    await writeAll(data);
    return folders[id];
  }

  // 重命名文件夹
  async function renameFolder(id, newName) {
    if (!newName || !newName.trim()) {
      throw new Error('文件夹名称不能为空');
    }

    const data = await readAll();
    if (!data.folders[id]) {
      throw new Error('文件夹不存在');
    }

    data.folders[id].name = newName.trim();
    await writeAll(data);
    return data.folders[id];
  }

  // 删除文件夹（将其中的对话移到"未分类"）
  async function deleteFolder(id) {
    const data = await readAll();
    if (!data.folders[id]) {
      throw new Error('文件夹不存在');
    }

    // 递归收集所有子文件夹 ID
    function collectDescendants(folderId) {
      const ids = [folderId];
      for (const f of Object.values(data.folders)) {
        if (f.parentId === folderId) {
          ids.push(...collectDescendants(f.id));
        }
      }
      return ids;
    }

    const idsToDelete = collectDescendants(id);

    // 把这些文件夹下的对话移到未分类
    for (const conv of Object.values(data.conversations)) {
      if (conv.folderId && idsToDelete.includes(conv.folderId)) {
        conv.folderId = null;
      }
    }

    // 删除文件夹
    for (const fid of idsToDelete) {
      delete data.folders[fid];
    }

    await writeAll(data);
    return { deleted: idsToDelete.length };
  }

  // 调整文件夹排序
  async function reorderFolder(id, newOrder) {
    const data = await readAll();
    if (!data.folders[id]) {
      throw new Error('文件夹不存在');
    }

    data.folders[id].order = newOrder;
    await writeAll(data);
    return data.folders[id];
  }

  // 将对话移入文件夹
  async function moveConversation(convId, folderId) {
    const data = await readAll();

    if (folderId && !data.folders[folderId]) {
      throw new Error('目标文件夹不存在');
    }

    if (!data.conversations[convId]) {
      // 对话尚不存在，创建空记录
      data.conversations[convId] = {
        id: convId,
        title: '未知对话',
        platform: 'unknown',
        folderId: folderId,
        tags: [],
        url: '',
        lastUpdated: Date.now(),
        snippet: ''
      };
    } else {
      data.conversations[convId].folderId = folderId;
      data.conversations[convId].lastUpdated = Date.now();
    }

    await writeAll(data);
    return data.conversations[convId];
  }

  // 删除对话（移入黑名单，防止下次同步回魂）
  async function deleteConversation(convId) {
    const data = await readAll();
    if (!data.conversations[convId]) {
      throw new Error('对话不存在');
    }
    // 加入黑名单
    if (!data.deletedConversations) data.deletedConversations = {};
    data.deletedConversations[convId] = Date.now();
    // 删除
    delete data.conversations[convId];
    await writeAll(data);
    return true;
  }

  // 检查对话是否在黑名单中
  async function isDeleted(convKey) {
    const data = await readAll();
    purgeExpiredDeleted(data);
    return !!data.deletedConversations[convKey];
  }

  // 获取某文件夹下的对话列表
  async function getConversationsByFolder(folderId) {
    const data = await readAll();
    const conversations = data.conversations || {};

    // 递归收集子文件夹
    function collectChildFolderIds(parentId) {
      const ids = [parentId];
      for (const f of Object.values(data.folders)) {
        if (f.parentId === parentId) {
          ids.push(...collectChildFolderIds(f.id));
        }
      }
      return ids;
    }

    const folderIds = folderId ? collectChildFolderIds(folderId) : [null];

    const result = Object.values(conversations)
      .filter(c => folderIds.includes(c.folderId))
      .sort((a, b) => (b.lastUpdated || 0) - (a.lastUpdated || 0));

    return result;
  }

  // 搜索对话（按标题）
  async function searchConversations(query) {
    if (!query || !query.trim()) {
      return [];
    }

    const data = await readAll();
    const conversations = Object.values(data.conversations || {});
    const q = query.toLowerCase().trim();

    return conversations
      .filter(c => (c.title || '').toLowerCase().includes(q))
      .sort((a, b) => (b.lastUpdated || 0) - (a.lastUpdated || 0));
  }

  // 获取设置
  async function getSettings() {
    const data = await readAll();
    return data.settings || getDefaults().settings;
  }

  // 更新设置
  async function updateSettings(partial) {
    const data = await readAll();
    data.settings = { ...data.settings, ...partial };
    await writeAll(data);
    return data.settings;
  }

  // 检查是否为 Pro 用户
  async function isPro() {
    const settings = await getSettings();
    return settings.isPro === true;
  }

  // ====== 提示词库（阶段五） ======
  // 数据形状: prompts[id] = { id, title, body, order, createdAt, updatedAt }
  // body 中可含 {{变量}} 占位符，插入时由 UI 弹表单逐个填写后替换

  // 获取所有提示词（按 order 升序，order 相同则按更新时间倒序）
  async function getPrompts() {
    const data = await readAll();
    const prompts = data.prompts || {};
    return Object.values(prompts).sort((a, b) => {
      const oa = a.order || 0;
      const ob = b.order || 0;
      if (oa !== ob) return oa - ob;
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });
  }

  // 创建提示词（免费版受 FREE_PROMPT_LIMIT 限制）
  async function createPrompt({ title, body }) {
    const t = (title || '').trim();
    const b = (body || '').trim();
    if (!t) throw new Error('提示词标题不能为空');
    if (!b) throw new Error('提示词内容不能为空');

    const data = await readAll();
    const prompts = data.prompts || {};

    // 免费版数量上限（与 createFolder 同套路，抛 FREE_LIMIT 由 UI 捕获后引导升级）
    const settings = data.settings || getDefaults().settings;
    if (!settings.isPro && Object.keys(prompts).length >= FREE_PROMPT_LIMIT) {
      throw new Error('FREE_LIMIT');
    }

    const id = generateId('prompt_');
    const maxOrder = Object.values(prompts)
      .reduce((max, p) => Math.max(max, p.order || 0), -1);

    prompts[id] = {
      id,
      title: t,
      body: b,
      order: maxOrder + 1,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };

    data.prompts = prompts;
    await writeAll(data);
    return prompts[id];
  }

  // 更新提示词（title / body 任意可选）
  async function updatePrompt(id, { title, body } = {}) {
    const data = await readAll();
    const prompts = data.prompts || {};
    if (!prompts[id]) throw new Error('提示词不存在');

    if (title !== undefined) {
      const t = title.trim();
      if (!t) throw new Error('提示词标题不能为空');
      prompts[id].title = t;
    }
    if (body !== undefined) {
      const b = body.trim();
      if (!b) throw new Error('提示词内容不能为空');
      prompts[id].body = b;
    }
    prompts[id].updatedAt = Date.now();

    data.prompts = prompts;
    await writeAll(data);
    return prompts[id];
  }

  // 删除提示词
  async function deletePrompt(id) {
    const data = await readAll();
    const prompts = data.prompts || {};
    if (!prompts[id]) throw new Error('提示词不存在');
    delete prompts[id];
    data.prompts = prompts;
    await writeAll(data);
    return true;
  }

  // 暴露免费上限，供 UI 显示 "x/5" 与升级文案
  function getFreePromptLimit() {
    return FREE_PROMPT_LIMIT;
  }

  // ====== 公开导出 ======
  return {
    initStorage,
    getFolders,
    createFolder,
    renameFolder,
    deleteFolder,
    reorderFolder,
    moveConversation,
    deleteConversation,
    isDeleted,
    getConversationsByFolder,
    searchConversations,
    getSettings,
    updateSettings,
    isPro,
    getPrompts,
    createPrompt,
    updatePrompt,
    deletePrompt,
    getFreePromptLimit,
    readAll
  };
})();
