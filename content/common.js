// Skein — 平台适配器基类 & 共享工具
// 每个 AI 平台继承此基类实现各自的 DOM 操作

class PlatformAdapter {
  // 返回平台名称标识
  getPlatformName() {
    throw new Error('子类必须实现 getPlatformName()');
  }

  // 返回侧边栏对话列表的 DOM 节点数组
  getConversationList() {
    throw new Error('子类必须实现 getConversationList()');
  }

  // 从对话 DOM 元素提取标题
  getConversationTitle(el) {
    throw new Error('子类必须实现 getConversationTitle()');
  }

  // 从对话 DOM 元素提取唯一 ID
  getConversationId(el) {
    throw new Error('子类必须实现 getConversationId()');
  }

  // 从对话 DOM 元素提取 URL
  getConversationUrl(el) {
    throw new Error('子类必须实现 getConversationUrl()');
  }

  // 获取当前对话 ID（从页面 URL 提取）
  getCurrentConversationId() {
    throw new Error('子类必须实现 getCurrentConversationId()');
  }

  // 获取当前对话标题
  getCurrentConversationTitle() {
    throw new Error('子类必须实现 getCurrentConversationTitle()');
  }

  // 获取对话内容的全部文本
  getConversationContent() {
    throw new Error('子类必须实现 getConversationContent()');
  }

  // 获取输入框 DOM 元素
  getInputBox() {
    throw new Error('子类必须实现 getInputBox()');
  }

  // 监听侧边栏 DOM 变化
  observeSidebarChanges(callback) {
    throw new Error('子类必须实现 observeSidebarChanges()');
  }

  // 辅助：等待元素出现
  waitForElement(selector, timeout = 10000) {
    return new Promise((resolve, reject) => {
      const el = document.querySelector(selector);
      if (el) return resolve(el);

      const observer = new MutationObserver(() => {
        const el = document.querySelector(selector);
        if (el) {
          observer.disconnect();
          resolve(el);
        }
      });

      observer.observe(document.body, {
        childList: true,
        subtree: true
      });

      setTimeout(() => {
        observer.disconnect();
        reject(new Error(`等待元素超时: ${selector}`));
      }, timeout);
    });
  }

  // 辅助：从链接列表中提取对话项
  extractFromLinks(linkSelector, urlPattern, titleSelector = '') {
    const links = document.querySelectorAll(linkSelector);
    const conversations = [];

    links.forEach((link, index) => {
      const href = link.getAttribute('href') || '';
      const match = href.match(urlPattern);
      if (match) {
        conversations.push({
          id: match[1],
          title: titleSelector
            ? (link.querySelector(titleSelector)?.textContent || link.textContent || '').trim()
            : (link.textContent || '').trim(),
          url: link.href || href,
          element: link
        });
      }
    });

    return conversations;
  }
}

// 检测当前平台
function detectPlatform() {
  const hostname = window.location.hostname;

  if (hostname.includes('chat.openai.com') || hostname.includes('chatgpt.com')) {
    return 'chatgpt';
  }
  if (hostname.includes('claude.ai')) {
    return 'claude';
  }
  if (hostname.includes('gemini.google.com')) {
    return 'gemini';
  }
  return null;
}

// 生成唯一对话 key
function buildConversationKey(platform, convId) {
  return `conv_${platform}_${convId}`;
}

// 发送消息给 service worker
function sendToBackground(type, payload) {
  chrome.runtime.sendMessage({ type, payload }).catch(err => {
    console.warn('Skein: sendToBackground failed', err);
  });
}

// ====== 提示词插入（阶段五） ======
// 把文本写入 AI 平台的输入框。需兼容两类输入框：
//   1) 原生 <textarea>（React 受控组件，必须用原生 value setter + input 事件，
//      否则框架内部 state 不会更新，发送时会丢内容）
//   2) contenteditable 富文本编辑器（ChatGPT 的 ProseMirror / Claude 的 Lexical 等，
//      execCommand('insertText') 仍是触发其内部输入处理最稳的方式）
function insertTextIntoInput(el, text) {
  if (!el || typeof text !== 'string' || !text) return false;

  el.focus();
  const tag = (el.tagName || '').toLowerCase();

  if (tag === 'textarea' || tag === 'input') {
    const proto = tag === 'textarea'
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;

    const cur = el.value || '';
    const start = (el.selectionStart != null) ? el.selectionStart : cur.length;
    const end = (el.selectionEnd != null) ? el.selectionEnd : cur.length;
    const next = cur.slice(0, start) + text + cur.slice(end);

    setter.call(el, next);
    el.dispatchEvent(new Event('input', { bubbles: true }));

    const caret = start + text.length;
    try { el.setSelectionRange(caret, caret); } catch (e) { /* ignore */ }
    return true;
  }

  if (el.isContentEditable) {
    const ok = document.execCommand('insertText', false, text);
    if (!ok) {
      // 退路：极少数编辑器禁用 execCommand 时，手动补一段并派发 InputEvent
      el.textContent = (el.textContent || '') + text;
      el.dispatchEvent(new InputEvent('input', {
        bubbles: true, cancelable: true, data: text, inputType: 'insertText'
      }));
    }
    return true;
  }

  return false;
}

// ====== 抓取引擎 ======

function scrapeConversations(adapter) {
  try {
    const elements = adapter.getConversationList();
    const platform = adapter.getPlatformName();
    const conversations = [];

    for (const el of elements) {
      const convId = adapter.getConversationId(el);
      if (!convId) continue;

      const title = adapter.getConversationTitle(el);
      if (!title || title.length < 2) continue;

      const url = adapter.getConversationUrl(el);
      const convKey = buildConversationKey(platform, convId);

      // 尝试获取摘要（前 200 字），失败则留空
      let snippet = '';
      try {
        const text = el.textContent || '';
        snippet = text.trim().substring(0, 200);
      } catch (e) { /* ignore */ }

      conversations.push({
        convKey,
        id: convId,
        title,
        platform,
        url,
        snippet,
        lastUpdated: Date.now()
      });
    }

    return conversations;
  } catch (err) {
    console.warn(`Skein: ${adapter.getPlatformName()} 抓取失败`, err);
    return [];
  }
}

// 占位标题列表（新对话尚未发消息时的临时标题）
const PLACEHOLDER_TITLES = /^(新对话|New chat|New Chat|untitled|)$/i;

function hasPlaceholderTitles(conversations) {
  return conversations.some(c => PLACEHOLDER_TITLES.test(c.title || ''));
}

function syncConversations(adapter) {
  const platform = adapter.getPlatformName();
  const conversations = scrapeConversations(adapter);

  sendToBackground('CONVERSATIONS_SYNC', {
    platform,
    conversations,
    timestamp: Date.now(),
    isFullSync: false
  });

  console.log(`Skein: [${platform}] 增量同步 ${conversations.length} 个对话`);

  // 新对话标题重试：如果发现占位标题，延迟再抓
  if (hasPlaceholderTitles(conversations)) {
    console.log('Skein: 发现占位标题，3 秒后重试...');
    setTimeout(() => {
      const retryConvs = scrapeConversations(adapter);
      if (hasPlaceholderTitles(retryConvs)) {
        console.log('Skein: 仍有占位标题，5 秒后最后一次重试...');
        setTimeout(() => {
          const finalConvs = scrapeConversations(adapter);
          sendToBackground('CONVERSATIONS_SYNC', {
            platform,
            conversations: finalConvs,
            timestamp: Date.now(),
            isFullSync: false
          });
          console.log(`Skein: [${platform}] 重试同步 ${finalConvs.length} 个对话`);
        }, 5000);
      } else {
        sendToBackground('CONVERSATIONS_SYNC', {
          platform,
          conversations: retryConvs,
          timestamp: Date.now(),
          isFullSync: false
        });
        console.log(`Skein: [${platform}] 重试同步 ${retryConvs.length} 个对话`);
      }
    }, 3000);
  }
}

// 全量同步：适配器自行处理滚动 + 抓取（ChatGPT 虚拟滚动等场景）
async function fullSync(adapter) {
  const platform = adapter.getPlatformName();
  let conversations = [];

  if (typeof adapter.syncAllConversations === 'function') {
    // 适配器自己管理完整流程：先抓 DOM → 再滚动 → 合并
    const collected = await adapter.syncAllConversations();
    conversations = collected.map(item => ({
      convKey: buildConversationKey(platform, item.id),
      id: item.id,
      title: item.title,
      platform,
      url: item.url,
      snippet: (item.title || '').substring(0, 200),
      lastUpdated: Date.now()
    }));
  } else {
    // 无自定义同步逻辑的平台：直接抓取 DOM
    conversations = scrapeConversations(adapter);
  }

  sendToBackground('CONVERSATIONS_SYNC', {
    platform,
    conversations,
    timestamp: Date.now(),
    fullSync: true
  });

  console.log(`Skein: [${platform}] 全量同步完成, 共 ${conversations.length} 条对话`);
}

// 平台自动检测与初始化（由各适配器文件末尾调用）
function initSkein() {
  const platform = detectPlatform();
  if (!platform) return;

  console.log(`Skein: 检测到平台 ${platform}，启动抓取引擎`);

  let adapter;
  try {
    switch (platform) {
      case 'chatgpt':
        adapter = new ChatGPTAdapter();
        break;
      case 'claude':
        adapter = new ClaudeAdapter();
        break;
      case 'gemini':
        adapter = new GeminiAdapter();
        break;
      default:
        return;
    }
  } catch (err) {
    console.error('Skein: 适配器实例化失败', err);
    return;
  }

  // 标记是否已完成首次全量加载
  let initialFullSyncDone = false;

  // 首次延迟 2 秒等页面渲染完毕后 → 全量加载
  setTimeout(async () => {
    await fullSync(adapter);
    initialFullSyncDone = true;

    // 监听侧边栏变化：增量同步（即时响应，不滚动）
    const cleanup = adapter.observeSidebarChanges(() => {
      if (initialFullSyncDone) {
        syncConversations(adapter);
      }
    });

    // 每 3 分钟全量同步（源平台新增/删除检测兜底）
    const fullSyncIntervalId = setInterval(() => {
      if (initialFullSyncDone) {
        console.log(`Skein: [${platform}] 3 分钟定时全量同步`);
        fullSync(adapter);
      }
    }, 3 * 60 * 1000);

    // 页面离开时清理
    window.addEventListener('beforeunload', () => {
      clearInterval(fullSyncIntervalId);
      if (cleanup) cleanup();
    });
  }, 2000);

  // 监听来自 sidepanel 的 REFRESH 消息（手动触发全量重新扫描）
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === 'TRIGGER_FULL_SYNC' && message.platform === platform) {
      console.log(`Skein: 收到手动刷新请求 [${platform}]`);
      fullSync(adapter).then(() => {
        sendResponse({ success: true });
      }).catch(err => {
        sendResponse({ success: false, error: err.message });
      });
      return true; // 异步响应
    }

    // 阶段五：把提示词插入当前页面的输入框
    if (message.type === 'INSERT_PROMPT') {
      try {
        const el = adapter.getInputBox();
        if (!el) {
          console.warn('Skein: 未找到输入框，无法插入提示词');
          sendResponse({ success: false, error: 'no_input_box' });
          return true;
        }
        const ok = insertTextIntoInput(el, message.payload && message.payload.text);
        sendResponse({ success: !!ok });
      } catch (err) {
        console.warn('Skein: INSERT_PROMPT 处理失败', err);
        sendResponse({ success: false, error: err.message });
      }
      return true; // 异步响应
    }

    // 导出：抓取当前页面对话正文（ChatGPT 异步滚动加载，Claude/Gemini 同步）
    if (message.type === 'EXPORT_CURRENT_CONVERSATION') {
      (async () => {
        try {
          const content = await adapter.getConversationContent();
          const title = adapter.getCurrentConversationTitle();
          const convId = adapter.getCurrentConversationId();
          sendResponse({
            success: true,
            data: {
              title: title || 'Untitled',
              platform,
              convId: convId || '',
              messages: content.messages || []
            }
          });
        } catch (err) {
          console.warn('Skein: EXPORT_CURRENT_CONVERSATION 处理失败', err);
          sendResponse({ success: false, error: err.message });
        }
      })();
      return true;
    }
    // 不处理其他消息，让其他 listener 处理
  });
}
