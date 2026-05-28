// Skein — Service Worker
// 消息路由、存储管理、支付集成

// ====== 消息路由框架 ======

const messageHandlers = {
  // 数据变更通知（storage.js 广播，无需额外处理）
  DATA_CHANGED: (payload, sender, sendResponse) => {
    sendResponse({ received: true });
  },

  // 阶段 3：content script 发来的对话列表 → 合并到 storage
  CONVERSATIONS_SYNC: (payload, sender, sendResponse) => {
    handleConvSync(payload).then(result => {
      sendResponse(result);
    }).catch(err => {
      sendResponse({ success: false, error: err.message });
    });
    return true; // 异步响应
  },

  // 阶段 4：搜索请求
  SEARCH: (payload, sender, sendResponse) => {
    // 待实现
    sendResponse({ results: [] });
  },

  // 阶段 5：导出请求
  EXPORT: (payload, sender, sendResponse) => {
    // 待实现（Pro 功能）
    sendResponse({ success: false, reason: 'not_implemented' });
  },

  // 获取当前设置
  GET_SETTINGS: (payload, sender, sendResponse) => {
    chrome.storage.local.get('settings', (data) => {
      sendResponse({ settings: data.settings || getDefaultSettings() });
    });
    return true; // 异步响应
  },

  // 更新设置
  UPDATE_SETTINGS: (payload, sender, sendResponse) => {
    chrome.storage.local.get('settings', (data) => {
      const settings = { ...data.settings, ...payload.settings };
      chrome.storage.local.set({ settings }, () => {
        sendResponse({ success: true });
      });
    });
    return true; // 异步响应
  }
};

// 默认设置
function getDefaultSettings() {
  return {
    isPro: false,
    theme: 'auto',
    defaultExportFormat: 'markdown',
    enabledPlatforms: ['chatgpt', 'claude', 'gemini']
  };
}

// 存储 key，与 lib/storage.js 一致
const STORAGE_KEY = 'chatfolder_data';

// 平台抓取状态记录
const platformStatus = {
  chatgpt: { success: false, lastSync: 0, count: 0 },
  claude: { success: false, lastSync: 0, count: 0 },
  gemini: { success: false, lastSync: 0, count: 0 }
};

// 黑名单 TTL（30 天，与 lib/storage.js 一致）
const DELETED_TTL = 30 * 24 * 60 * 60 * 1000;

// 处理对话同步：合并 + 去重 + 过滤黑名单 + 源平台删除检测 + 广播
async function handleConvSync(payload) {
  const { platform, conversations, timestamp, fullSync } = payload;

  // 关键诊断日志（无条件打印）
  console.log(`Skein SW: 收到 [${platform}] ${fullSync ? '全量' : '增量'} 同步, 扫到 ${conversations.length} 条`);

  // 读取当前数据
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const data = result[STORAGE_KEY] || {
    folders: {},
    conversations: {},
    deletedConversations: {},
    prompts: {},
    settings: getDefaultSettings()
  };

  // 清理过期的用户黑名单
  const now = Date.now();
  const deleted = data.deletedConversations || {};
  for (const key of Object.keys(deleted)) {
    if (now - deleted[key] > DELETED_TTL) delete deleted[key];
  }

  let added = 0;
  let updated = 0;
  let skipped = 0;
  let sourceDeleted = 0;

  // ====== 源平台删除检测（仅全量同步时执行） ======
  if (fullSync) {
    // 该平台在 storage 中现有的所有 convKey
    const storedKeys = Object.keys(data.conversations)
      .filter(k => data.conversations[k].platform === platform);
    // 本次扫到的 convKey 集合
    const scrapedKeys = new Set(conversations.map(c => c.convKey));
    // 差集 = storage 中有但本次没扫到的 → 疑似已被源平台删除
    const deletedKeys = storedKeys.filter(k => !scrapedKeys.has(k));
    const gap = deletedKeys.length;

    // 诊断日志
    console.log(`Skein SW: 全量同步对比 - 存储中 ${storedKeys.length} 条, 本次扫到 ${scrapedKeys.size} 条, 差集 ${gap} 条`);

    // ===== 安全护栏 =====
    if (conversations.length === 0) {
      // 护栏1：本次扫到 0 条，几乎一定是抓取失败/页面未加载，绝不删除
      console.warn(`Skein SW: [${platform}] 本次扫到 0 条, 判定为抓取失败, 跳过删除`);
    } else if (gap > 5 && gap > storedKeys.length * 0.2) {
      // 护栏2：差集过大（>5条 且 >存储量20%），疑似 DOM 未加载全，跳过删除
      console.warn(`Skein SW: [${platform}] 差集 ${gap} 条过大(存储 ${storedKeys.length}), 疑似未加载全, 跳过删除防误删`);
    } else {
      // 通过护栏 → 正常执行删除
      for (const key of deletedKeys) {
        console.log(`Skein SW: 删除已不存在的对话 ${key} (${data.conversations[key]?.title})`);
        delete data.conversations[key];
        sourceDeleted++;
      }
    }
  }

  // ====== 合并抓取结果（全量和增量都执行） ======
  for (const conv of conversations) {
    // 跳过用户手动删除的黑名单
    if (deleted[conv.convKey]) {
      skipped++;
      continue;
    }

    const existing = data.conversations[conv.convKey];

    if (!existing) {
      data.conversations[conv.convKey] = {
        id: conv.convKey,
        title: conv.title,
        platform: conv.platform,
        folderId: null,
        tags: [],
        url: conv.url,
        lastUpdated: conv.lastUpdated || timestamp,
        snippet: conv.snippet || ''
      };
      added++;
    } else {
      data.conversations[conv.convKey] = {
        ...existing,
        title: conv.title || existing.title,
        url: conv.url || existing.url,
        snippet: conv.snippet || existing.snippet,
        lastUpdated: conv.lastUpdated || timestamp
      };
      updated++;
    }
  }

  // 写入存储
  await chrome.storage.local.set({ [STORAGE_KEY]: data });

  // 更新平台状态
  if (platformStatus[platform]) {
    platformStatus[platform].success = true;
    platformStatus[platform].lastSync = timestamp;
    platformStatus[platform].count = conversations.length;
  }

  // 广播变更给 sidepanel
  chrome.runtime.sendMessage({ type: 'DATA_CHANGED', payload: {} }).catch(() => {});

  const parts = [`新增 ${added}`, `更新 ${updated}`];
  if (skipped > 0) parts.push(`跳过黑名单 ${skipped}`);
  if (sourceDeleted > 0) parts.push(`源平台删除 ${sourceDeleted}`);
  parts.push(`总计 ${Object.keys(data.conversations).length}`);
  console.log(`Skein SW: [${platform}] ${fullSync ? '全量' : '增量'}同步完成 — ${parts.join(', ')}`);
  return { success: true, added, updated, skipped, sourceDeleted, total: Object.keys(data.conversations).length };
}

// 初始化存储
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(STORAGE_KEY, (result) => {
    if (!result[STORAGE_KEY]) {
      const defaults = {
        folders: {},
        conversations: {},
        deletedConversations: {},
        prompts: {},
        settings: getDefaultSettings(),
        _initialized: true
      };
      chrome.storage.local.set({ [STORAGE_KEY]: defaults });
    }
  });
});

// 消息监听：统一路由
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handler = messageHandlers[message.type];

  if (handler) {
    try {
      return handler(message.payload, sender, sendResponse);
    } catch (err) {
      console.error('Skein: 消息处理错误', message.type, err);
      sendResponse({ success: false, error: err.message });
    }
  } else {
    console.warn('Skein: 未知消息类型', message.type);
    sendResponse({ success: false, error: 'unknown_message_type' });
  }
});

// ====== 扩展图标点击 → 打开 Side Panel ======

chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ windowId: tab.windowId });
});
