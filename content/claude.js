// Skein — Claude 平台适配器
// Claude: claude.ai

class ClaudeAdapter extends PlatformAdapter {
  getPlatformName() {
    return 'claude';
  }

  getConversationList() {
    // Claude 对话列表在侧边栏
    // TODO: 需要在阶段 3 根据实际 DOM 结构调整 selector
    const selectors = [
      'nav a[href*="/chat/"]',
      'aside a[href*="/chat/"]',
      '[data-testid="sidebar"] a[href*="/chat/"]',
      'div[role="navigation"] a[href*="/chat/"]'
    ];

    for (const selector of selectors) {
      const elements = document.querySelectorAll(selector);
      if (elements.length > 0) {
        return Array.from(elements);
      }
    }

    console.warn('Skein: Claude 对话列表未找到 (selector 需要更新)');
    return [];
  }

  getConversationTitle(el) {
    return (
      el.querySelector('[class*="title"], [class*="name"]')?.textContent ||
      el.getAttribute('title') ||
      el.textContent ||
      'Untitled'
    ).trim();
  }

  getConversationId(el) {
    const href = el.getAttribute('href') || '';
    const match = href.match(/\/chat\/([a-zA-Z0-9_-]+)/);
    return match ? match[1] : null;
  }

  getConversationUrl(el) {
    const href = el.getAttribute('href') || '';
    if (href.startsWith('/')) {
      return window.location.origin + href;
    }
    return href;
  }

  getCurrentConversationId() {
    const pathname = window.location.pathname;
    const match = pathname.match(/\/chat\/([a-zA-Z0-9_-]+)/);
    return match ? match[1] : null;
  }

  getCurrentConversationTitle() {
    const selectors = [
      '[data-testid="chat-title"]',
      '.chat-title',
      'h1',
      'title'
    ];

    for (const selector of selectors) {
      const el = document.querySelector(selector);
      if (el && el.textContent.trim()) {
        const text = el.textContent.trim();
        if (selector === 'title') {
          return text.replace(/ - Claude$|^Claude - /, '');
        }
        return text;
      }
    }

    return 'Untitled';
  }

  getConversationContent() {
    const messages = [];

    // TODO: Claude 消息 selector 需实测微调
    // Claude 用 data-testid 或 class 区分 user/assistant
    const msgSelectors = [
      '[data-testid="user-message"], [data-testid="assistant-message"]',
      'div[class*="font-human"], div[class*="font-claude"]',
      '[data-test-render-count]'
    ];
    let msgElements = null;
    for (const sel of msgSelectors) {
      const els = document.querySelectorAll(sel);
      if (els.length > 0) { msgElements = els; break; }
    }
    if (!msgElements || msgElements.length === 0) {
      // 回退：从主内容区找所有文本块
      const main = document.querySelector('main, [role="main"]');
      if (!main) {
        console.warn('Skein: Claude getConversationContent 未找到主内容区');
        return { messages: [] };
      }
      msgElements = main.querySelectorAll('[data-test-render-count], .prose, [class*="message"]');
    }

    msgElements.forEach(el => {
      let role = 'assistant';
      const testid = el.getAttribute('data-testid') || '';
      const cls = el.className || '';
      const parentCls = (el.parentElement && el.parentElement.className) || '';

      if (testid.includes('user') || cls.includes('human') || parentCls.includes('human')) {
        role = 'user';
      }
      // 跳过非消息的杂项元素
      if (el.querySelector('button, [role="button"]') && !el.textContent.trim()) return;

      const content = el.textContent.trim();
      if (content && content.length > 2) {
        messages.push({ role, content });
      }
    });

    console.log(`Skein: Claude 抓取到 ${messages.length} 条消息`);
    return { messages };
  }

  getInputBox() {
    return document.querySelector('[contenteditable="true"], textarea[placeholder*="Message"], [data-testid="chat-input"]');
  }

  observeSidebarChanges(callback) {
    const selectors = [
      'nav',
      'aside',
      '[data-testid="sidebar"]',
      'div[role="navigation"]'
    ];

    let sidebar = null;
    for (const selector of selectors) {
      sidebar = document.querySelector(selector);
      if (sidebar) break;
    }

    if (!sidebar) {
      console.warn('Skein: Claude 侧边栏未找到，MutationObserver 未启动');
      return () => {};
    }

    const observer = new MutationObserver(() => {
      callback();
    });

    observer.observe(sidebar, {
      childList: true,
      subtree: true
    });

    return () => observer.disconnect();
  }
}

// 适配器由 common.js 自动检测平台后实例化
initSkein();
