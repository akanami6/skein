// Skein — Gemini 平台适配器
// Gemini: gemini.google.com

class GeminiAdapter extends PlatformAdapter {
  getPlatformName() {
    return 'gemini';
  }

  // ===================================================================
  //  核心入口：等待渲染 → 再抓 DOM → 侧边栏展开重试 → 返回结果
  // ===================================================================

  async syncAllConversations() {
    // 等待 Gemini 侧边栏渲染出对话链接
    const hasLinks = await this._waitForConversationLinks();
    if (!hasLinks) {
      console.log('Skein: Gemini 等待 10 秒后仍无对话链接，尝试展开侧边栏');
      this._tryExpandSidebar();
      await this._sleep(1000);
    }

    let convMap = this._scrapeCurrentDOM();
    console.log(`Skein: Gemini 初始扫描找到 ${convMap.size} 条对话`);

    if (convMap.size === 0) {
      console.log('Skein: Gemini 未找到对话，尝试展开侧边栏');
      this._tryExpandSidebar();
      await this._sleep(500);
      convMap = this._scrapeCurrentDOM();
      console.log(`Skein: Gemini 展开侧边栏后找到 ${convMap.size} 条对话`);
    }

    return Array.from(convMap.values());
  }

  // -------- 轮询等待对话链接出现 --------

  async _waitForConversationLinks(maxWaitMs = 10000) {
    const pollInterval = 300;
    const start = Date.now();

    while (Date.now() - start < maxWaitMs) {
      const links = this.getConversationList();
      if (links.length > 0) {
        console.log(`Skein: Gemini ${Date.now() - start}ms 后检测到 ${links.length} 个对话链接`);
        return true;
      }
      await this._sleep(pollInterval);
    }

    return false;
  }

  // -------- 从当前 DOM 抓取对话 → Map --------

  _scrapeCurrentDOM() {
    const map = new Map();
    const elements = this.getConversationList();

    for (const el of elements) {
      const convId = this.getConversationId(el);
      if (!convId || map.has(convId)) continue;

      const title = this.getConversationTitle(el);
      // 跳过占位文本
      if (!title || /^(New chat|新对话|新聊天|untitled)$/i.test(title.trim())) continue;

      map.set(convId, {
        id: convId,
        title,
        url: this.getConversationUrl(el)
      });
    }

    return map;
  }

  // -------- 展开可能折叠的侧边栏 --------

  _tryExpandSidebar() {
    const selectors = [
      'button[aria-label*="menu" i]',
      'button[aria-label*="Main menu" i]',
      'button[aria-label*="navigation" i]',
      'button[aria-label*="sidebar" i]',
      'button[data-testid="menu-toggle"]',
      'button[mattooltip*="menu" i]',
      'button:has([class*="menu"])'
    ];

    for (const selector of selectors) {
      try {
        const btn = document.querySelector(selector);
        if (btn && btn.offsetParent !== null) {
          btn.click();
          console.log(`Skein: Gemini 点击侧边栏展开按钮 "${selector}"`);
          return;
        }
      } catch (e) { /* continue */ }
    }

    console.log('Skein: Gemini 未找到侧边栏展开按钮');
  }

  _sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  // ===================================================================
  //  DOM 选择器 & 信息提取
  // ===================================================================

  getConversationList() {
    // 策略 A：URL 规则识别 — 匹配 /app/{conversation_id} 格式的链接
    const allLinks = document.querySelectorAll('a[href]');

    const convLinks = Array.from(allLinks).filter(el => {
      const href = el.getAttribute('href') || '';

      // 精确匹配 /app/{hex_id} 格式（主页 /app 不匹配，因为 + 要求至少一个字符）
      if (/\/app\/[a-f0-9]+$/.test(href)) return true;

      // 宽松匹配：/app/{id} 含字母数字
      if (/\/app\/[a-zA-Z0-9_-]+$/.test(href)) return true;

      return false;
    });

    if (convLinks.length > 0) {
      console.log(`Skein: Gemini URL 规则匹配到 ${convLinks.length} 个链接`);
      return convLinks;
    }

    // 策略 B：传统 selector fallback
    const selectors = [
      'aside a[href*="/app/"]',
      'nav a[href*="/app/"]',
      'div[role="navigation"] a[href*="/app/"]',
      '[class*="conversation"] a[href*="/app/"]',
      '[class*="chat-history"] a[href*="/app/"]',
      'a[href*="/app/"][class*="history"]',
      'a[href*="/app/"][class*="conversation"]'
    ];

    for (const selector of selectors) {
      try {
        const elements = document.querySelectorAll(selector);
        const filtered = Array.from(elements).filter(el => {
          const href = el.getAttribute('href') || '';
          // 排除主页链接 /app（无对话 ID）
          if (href === '/app' || href.endsWith('/app')) return false;
          return true;
        });
        if (filtered.length > 0) {
          console.log(`Skein: Gemini selector 命中 "${selector}" → ${filtered.length} 个对话`);
          return filtered;
        }
      } catch (e) { /* continue */ }
    }

    // 打印调试信息
    console.warn('Skein: Gemini 对话列表未找到');
    console.warn('Skein: Gemini 页面 URL:', window.location.href);
    console.warn('Skein: Gemini 页面中 a[href*="/app/"]:', document.querySelectorAll('a[href*="/app/"]').length);
    if (allLinks.length > 0) {
      const sample = Array.from(allLinks).slice(0, 5).map(a => a.getAttribute('href'));
      console.warn('Skein: Gemini 页面链接示例:', sample);
    }
    return [];
  }

  getConversationTitle(el) {
    const text = (el.textContent || '').trim();

    // 过滤占位文本
    if (/^(New chat|新对话|新聊天|untitled|Chat)$/i.test(text)) {
      return 'Untitled';
    }

    if (text && text.length >= 2 && text.length < 300) {
      return text;
    }

    // fallback：找内部标题元素
    const inner = el.querySelector('[class*="title"], [class*="name"], span');
    if (inner) {
      const innerText = inner.textContent.trim();
      if (innerText && innerText.length >= 2) return innerText;
    }

    return text || 'Untitled';
  }

  getConversationId(el) {
    const href = el.getAttribute('href') || '';
    const match = href.match(/\/app\/([a-zA-Z0-9_-]+)/);
    return match ? match[1] : null;
  }

  getConversationUrl(el) {
    const href = el.getAttribute('href') || '';
    if (!href) return '';
    if (href.startsWith('/')) return window.location.origin + href;
    if (href.startsWith('http')) return href;
    return window.location.origin + '/' + href;
  }

  getCurrentConversationId() {
    const match = window.location.pathname.match(/\/app\/([a-zA-Z0-9_-]+)/);
    return match ? match[1] : null;
  }

  getCurrentConversationTitle() {
    for (const selector of ['h1', '[data-testid="chat-title"]', '.chat-title', 'title']) {
      const el = document.querySelector(selector);
      if (el && el.textContent.trim()) {
        const text = el.textContent.trim();
        if (selector === 'title') {
          return text.replace(/ - Gemini$|^Gemini - /, '');
        }
        return text;
      }
    }
    return 'Untitled';
  }

  getConversationContent() {
    const messages = [];

    // TODO: Gemini 消息 selector 需实测微调
    // Gemini 用 .user-query 和 .model-query / .assistant-query 区分
    const userEls = document.querySelectorAll('.user-query, [data-testid="user-query"], [data-role="user"]');
    const modelEls = document.querySelectorAll('.model-query, .assistant-query, [data-testid="model-query"], [data-role="model"]');

    if (userEls.length > 0 || modelEls.length > 0) {
      // 方案 A：分别用 user/model query 选择器
      userEls.forEach(el => {
        const content = el.textContent.trim();
        if (content) messages.push({ role: 'user', content });
      });
      modelEls.forEach(el => {
        const content = el.textContent.trim();
        if (content) messages.push({ role: 'assistant', content });
      });
      // 按 DOM 顺序排序
    } else {
      // 方案 B：回退 — 遍历主内容区的消息容器
      const container = document.querySelector('main, [role="main"], .conversation-container');
      if (!container) {
        console.warn('Skein: Gemini getConversationContent 未找到主内容区');
        return { messages: [] };
      }
      const children = container.querySelectorAll('[data-testid], [role], .query, [class*="turn"]');
      children.forEach(el => {
        const testid = (el.getAttribute('data-testid') || '').toLowerCase();
        const roleAttr = (el.getAttribute('role') || '').toLowerCase();
        let role = 'assistant';
        if (testid.includes('user') || roleAttr.includes('user') ||
            el.className.includes('user') || el.querySelector('.user-query')) {
          role = 'user';
        } else if (testid.includes('model') || roleAttr.includes('model') ||
                   el.className.includes('model')) {
          role = 'assistant';
        }
        const content = el.textContent.trim();
        if (content && content.length > 2) {
          messages.push({ role, content });
        }
      });
    }

    console.log(`Skein: Gemini 抓取到 ${messages.length} 条消息`);
    return { messages };
  }

  getInputBox() {
    return document.querySelector('textarea, [contenteditable="true"], [data-testid="input-box"], [role="textbox"]');
  }

  // ===================================================================
  //  MutationObserver：从对话链接向上找公共祖先来监听
  // ===================================================================

  observeSidebarChanges(callback) {
    let attempts = 0;
    let observer = null;

    function tryObserve() {
      // 先尝试找所有对话链接的共同祖先
      const convLinks = document.querySelectorAll('a[href*="/app/"]');
      if (convLinks.length > 0) {
        // 从第一个链接向上找容器
        let ancestor = convLinks[0].parentElement;
        for (let i = 0; i < 8 && ancestor; i++) {
          if (ancestor.querySelectorAll('a[href*="/app/"]').length >= convLinks.length) {
            break;
          }
          ancestor = ancestor.parentElement;
        }
        const target = ancestor || document.body;
        observer = new MutationObserver(() => callback());
        observer.observe(target, { childList: true, subtree: true });
        console.log('Skein: Gemini MutationObserver 已启动，监听', target.tagName);
        return true;
      }

      // fallback：找侧边栏容器
      const selectors = ['aside', 'nav', 'div[role="navigation"]', '[class*="sidebar"]', '[class*="drawer"]'];
      for (const selector of selectors) {
        const sidebar = document.querySelector(selector);
        if (sidebar) {
          observer = new MutationObserver(() => callback());
          observer.observe(sidebar, { childList: true, subtree: true });
          console.log('Skein: Gemini MutationObserver 监听', selector);
          return true;
        }
      }

      attempts++;
      if (attempts >= 5) {
        console.warn('Skein: Gemini 使用 document.body 作为 MutationObserver fallback');
        observer = new MutationObserver(() => callback());
        observer.observe(document.body, { childList: true, subtree: true });
        return true;
      }
      return false;
    }

    if (tryObserve()) return () => observer.disconnect();

    const retryTimer = setInterval(() => {
      if (tryObserve()) clearInterval(retryTimer);
    }, 2000);

    return () => {
      clearInterval(retryTimer);
      if (observer) observer.disconnect();
    };
  }
}

initSkein();
