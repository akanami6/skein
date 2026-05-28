// Skein — ChatGPT 平台适配器
// ChatGPT: chat.openai.com / chatgpt.com

class ChatGPTAdapter extends PlatformAdapter {
  getPlatformName() {
    return 'chatgpt';
  }

  // ===================================================================
  //  核心入口：先抓 DOM → 再滚动锦上添花 → 合并返回
  //  原则："找不到滚动容器"绝不能成为"返回 0 条"的理由
  // ===================================================================

  async syncAllConversations() {
    // 第 1 步：无条件先抓取当前 DOM 里已有的对话
    let convMap = this._scrapeCurrentDOM();
    console.log(`Skein: 初始扫描找到 ${convMap.size} 条对话`);

    // 第 2 步：如果一条都没找到，尝试展开侧边栏后重试
    if (convMap.size === 0) {
      console.log('Skein: 未找到对话，尝试展开侧边栏');
      this._tryExpandSidebar();
      await this._sleep(500);
      convMap = this._scrapeCurrentDOM();
      console.log(`Skein: 展开侧边栏后找到 ${convMap.size} 条对话`);
    }

    // 第 3 步：如果已有对话，尝试滚动加载更多（锦上添花）
    if (convMap.size > 0) {
      const scrollCollected = await this._scrollToLoadAll();
      for (const item of scrollCollected) {
        if (!convMap.has(item.id)) {
          convMap.set(item.id, item);
        }
      }
      console.log(`Skein: 滚动合并后累计 ${convMap.size} 条对话`);
    }

    return Array.from(convMap.values());
  }

  // -------- 辅助：从当前 DOM 抓取对话 → Map --------

  _scrapeCurrentDOM() {
    const map = new Map();
    const elements = this.getConversationList();

    for (const el of elements) {
      const convId = this.getConversationId(el);
      if (!convId || map.has(convId)) continue;

      const title = this.getConversationTitle(el);
      if (!title || title.length < 2) continue;

      map.set(convId, {
        id: convId,
        title,
        url: this.getConversationUrl(el)
      });
    }

    return map;
  }

  // -------- 辅助：尝试展开可能折叠的侧边栏 --------

  _tryExpandSidebar() {
    // ChatGPT 侧边栏可能被折叠成汉堡菜单
    const toggleSelectors = [
      'button[aria-label="Open sidebar"]',
      'button[aria-label*="sidebar" i]',
      'button[aria-label*="navigation" i]',
      '[data-testid="open-sidebar-button"]',
      'button svg[class*="sidebar"]',
      'button:has(svg)'
    ];

    for (const selector of toggleSelectors) {
      try {
        const btn = document.querySelector(selector);
        if (btn && btn.offsetParent !== null) {
          btn.click();
          console.log(`Skein: 点击侧边栏展开按钮 "${selector}"`);
          return;
        }
      } catch (e) { /* continue */ }
    }

    console.log('Skein: 未找到侧边栏展开按钮');
  }

  // -------- 辅助：查找滚动容器 --------

  _findScrollContainer() {
    const candidates = document.querySelectorAll(
      'nav[aria-label="Chat history"] *, nav *, div[role="navigation"] *, aside *'
    );

    for (const el of candidates) {
      if (el.scrollHeight > el.clientHeight + 10 &&
          el.clientHeight > 100 &&
          el.scrollHeight > el.clientHeight * 1.5) {
        console.log(`Skein: 找到滚动容器 <${el.tagName.toLowerCase()}>, scrollH=${el.scrollHeight}, clientH=${el.clientHeight}`);
        return el;
      }
    }

    const nav = document.querySelector('nav');
    if (nav && nav.scrollHeight > nav.clientHeight + 10) {
      console.log(`Skein: 使用 <nav> 作为滚动容器`);
      return nav;
    }

    console.warn('Skein: 未找到可滚动容器，跳过虚拟滚动加载');
    return null;
  }

  // -------- 辅助：滚动加载全部对话（边滚边收集）--------

  async _scrollToLoadAll() {
    const container = this._findScrollContainer();
    if (!container) return [];  // 找不到就返回空，不影响已有结果

    const maxScrolls = 50;
    const collected = new Map();
    let prevCount = 0;
    let unchangedStreak = 0;

    for (let i = 1; i <= maxScrolls; i++) {
      // 收集当前可见的对话
      const currentItems = this.getConversationList();
      for (const el of currentItems) {
        const convId = this.getConversationId(el);
        if (convId && !collected.has(convId)) {
          const title = this.getConversationTitle(el);
          if (title && title.length >= 2) {
            collected.set(convId, {
              id: convId,
              title,
              url: this.getConversationUrl(el)
            });
          }
        }
      }

      console.log(`Skein: ChatGPT 滚动加载 第 ${i} 次, DOM 可见 ${currentItems.length} 条, 累计收集 ${collected.size} 条`);

      // 滚动到底部
      container.scrollTop = container.scrollHeight;
      await this._sleep(500);

      // 判断是否到底
      if (currentItems.length === prevCount) {
        unchangedStreak++;
        if (unchangedStreak >= 2) {
          console.log(`Skein: 连续 ${unchangedStreak} 次数量不变，已到底部`);
          break;
        }
      } else {
        unchangedStreak = 0;
      }
      prevCount = currentItems.length;
    }

    // 最后一轮收集
    const finalItems = this.getConversationList();
    for (const el of finalItems) {
      const convId = this.getConversationId(el);
      if (convId && !collected.has(convId)) {
        const title = this.getConversationTitle(el);
        if (title && title.length >= 2) {
          collected.set(convId, {
            id: convId,
            title,
            url: this.getConversationUrl(el)
          });
        }
      }
    }

    // 恢复滚动位置
    container.scrollTop = 0;

    const result = Array.from(collected.values());
    console.log(`Skein: 滚动加载完成, 收集 ${result.length} 条`);
    return result;
  }

  _sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  // ===================================================================
  //  DOM 选择器 & 信息提取（阶段 1-3 已验证能抓到 29 条的基础逻辑）
  // ===================================================================

  getConversationList() {
    const selectors = [
      'nav[aria-label="Chat history"] a[href*="/c/"]',
      'nav[aria-label="Chat history"] a[href*="/chat/"]',
      'nav a[href*="/c/"]',
      'nav a[href*="/chat/"]',
      'div[role="navigation"] a[href*="/c/"]',
      'div[role="navigation"] a[href*="/chat/"]',
      'ol li a[href*="/c/"]',
      'ol li a[href*="/chat/"]',
      'aside a[href*="/c/"]',
      'aside a[href*="/chat/"]'
    ];

    for (const selector of selectors) {
      try {
        const all = document.querySelectorAll(selector);
        const filtered = Array.from(all).filter(el => {
          const href = el.getAttribute('href') || '';
          const text = (el.textContent || '').trim();
          if (!text || text.length < 2) return false;
          if (/upgrade|settings?|log.?out|pricing|help/i.test(text)) return false;
          if (/\/settings|\/upgrade|\/logout|\/pricing|\/help/i.test(href)) return false;
          return true;
        });
        if (filtered.length > 0) return filtered;
      } catch (e) { /* continue */ }
    }

    // 终极 fallback
    const allLinks = document.querySelectorAll('a[href]');
    return Array.from(allLinks).filter(el => {
      const href = el.getAttribute('href') || '';
      const idMatch = href.match(/\/(c|chat)\/([a-zA-Z0-9_-]{10,})/);
      if (!idMatch) return false;
      const text = (el.textContent || '').trim();
      return text.length >= 2 && text.length < 300;
    });
  }

  getConversationTitle(el) {
    const candidates = [
      el.querySelector('[class*="truncate"]'),
      el.querySelector('[class*="overflow"]'),
      el.querySelector('[class*="title"]'),
      el.querySelector('[class*="name"]'),
      el.querySelector('span'),
      el
    ];

    for (const candidate of candidates) {
      if (!candidate) continue;
      const text = (candidate.textContent || '').trim();
      if (text && text.length > 2 && text.length < 300) {
        return text.replace(/^ChatGPT\s*[-–—]\s*/, '').replace(/^New Chat$/i, 'New Chat').trim();
      }
    }

    return (el.getAttribute('title') || el.getAttribute('aria-label') || el.textContent || 'Untitled').trim().substring(0, 200);
  }

  getConversationId(el) {
    const href = el.getAttribute('href') || '';
    const match = href.match(/\/(c|chat)\/([a-zA-Z0-9_-]+)/);
    if (match) return match[2];

    const dataId = el.getAttribute('data-conversation-id') || el.getAttribute('data-id') || el.getAttribute('data-testid');
    if (dataId) return dataId;

    const li = el.closest('li');
    if (li) {
      const liDataId = li.getAttribute('data-id') || li.getAttribute('data-conversation-id');
      if (liDataId) return liDataId;
    }

    return null;
  }

  getConversationUrl(el) {
    const href = el.getAttribute('href') || el.closest('a')?.getAttribute('href') || '';
    if (!href) return '';
    if (href.startsWith('/')) return window.location.origin + href;
    if (href.startsWith('http')) return href;
    return window.location.origin + '/' + href;
  }

  getCurrentConversationId() {
    const match = window.location.pathname.match(/\/(c|chat)\/([a-zA-Z0-9_-]+)/);
    return match ? match[2] : null;
  }

  getCurrentConversationTitle() {
    for (const selector of ['h1', '[data-testid="chat-title"]', '.chat-title', 'title']) {
      const el = document.querySelector(selector);
      if (el && el.textContent.trim()) {
        if (selector === 'title') {
          return el.textContent.trim().replace(/ - ChatGPT$|^ChatGPT - /, '').replace(/^New Chat/, '');
        }
        return el.textContent.trim();
      }
    }
    return 'Untitled';
  }

  async getConversationContent() {
    // 1. 定位滚动容器：从消息节点往上找
    const msgSample = document.querySelector('[data-message-author-role]');
    let container = null;
    if (msgSample) {
      let el = msgSample.parentElement;
      while (el && el !== document.body && el !== document.documentElement) {
        const style = window.getComputedStyle(el);
        if (el.scrollHeight > el.clientHeight + 5 &&
            (style.overflowY === 'auto' || style.overflowY === 'scroll')) {
          container = el;
          break;
        }
        el = el.parentElement;
      }
    }
    if (!container) {
      container = document.scrollingElement || document.documentElement;
      console.warn('Skein: 未找到消息滚动容器, fallback 到 document.scrollingElement');
    }
    console.log(`Skein: 导出使用滚动容器 <${container.tagName || 'document'}>`);

    // 2. 保存当前滚动位置（结束后还原）
    const savedScrollTop = container.scrollTop;

    // 注入导出遮罩，挡住滚动过程
    this._showExportOverlay();

    try {
      // 3. 滚到顶加载全部早期消息 + 记录此时最顶端的 msgId
      await this._scrollToTopUntilStable(container);
      const initialTopId = this._getTopMessageId();

      // 4. 逐步下滚收集（防虚拟滚动卸载，可靠抓全）
      let msgs = await this._collectAllMessages(container);

      console.log(`Skein: 首轮抓到 ${msgs.length} 条`);

      // 报告进度给 sidepanel
      try {
        chrome.runtime.sendMessage({
          type: 'EXPORT_PROGRESS',
          payload: { attempt: 1, count: msgs.length }
        }).catch(() => {});
      } catch (_) { /* ignore */ }

      // 5. 轻量复核：滚回顶，看顶部 msgId 是否比之前更早（说明还有没加载的）
      container.scrollTop = 0;
      await this._sleep(800);
      const verifyTopId = this._getTopMessageId();
      if (verifyTopId && initialTopId && verifyTopId !== initialTopId) {
        console.log(`Skein: 复核发现顶部有新消息 (${verifyTopId} ≠ ${initialTopId}), 补抓一轮`);
        await this._scrollToTopUntilStable(container);
        msgs = await this._collectAllMessages(container);
        console.log(`Skein: 补抓后 ${msgs.length} 条`);

        try {
          chrome.runtime.sendMessage({
            type: 'EXPORT_PROGRESS',
            payload: { attempt: 2, count: msgs.length }
          }).catch(() => {});
        } catch (_) { /* ignore */ }
      }

      console.log(`Skein: ChatGPT 导出抓取完成, ${msgs.length} 条消息`);
      return { messages: msgs };
    } finally {
      // 移除遮罩 + 还原滚动位置
      this._removeExportOverlay();
      container.scrollTop = savedScrollTop;
    }
  }

  // 取当前 DOM 中第一条消息的 data-message-id
  _getTopMessageId() {
    const first = document.querySelector('[data-message-author-role]');
    if (!first) return '';
    return first.getAttribute('data-message-id') || '';
  }

  // 滚到顶 + 等顶部消息 data-message-id 稳定 = 早期消息加载完毕
  async _scrollToTopUntilStable(container) {
    container.scrollTop = 0;
    await this._sleep(800);

    let topId = this._getTopMessageId();
    if (!topId) return; // 没有消息

    let stableCount = 1;
    const maxLoops = 80;
    const startTime = Date.now();
    const maxTime = 60000;

    for (let i = 0; i < maxLoops; i++) {
      if (Date.now() - startTime > maxTime) {
        console.warn('Skein: 加载超时（60s），可能未完全加载');
        break;
      }

      await this._sleep(800);

      // 检查顶部是否有加载指示器（spinner），有就等它消失
      const spinner = document.querySelector(
        '[data-testid="chat-spinner"], .loading-spinner, [role="progressbar"], [aria-label*="loading" i]'
      );
      if (spinner && spinner.offsetParent !== null) {
        stableCount = 0;
        continue;
      }

      const currentTopId = this._getTopMessageId();
      if (!currentTopId) break;

      if (currentTopId === topId) {
        stableCount++;
        if (stableCount >= 4) break;   // 连续 4 次顶部消息不变 ≈ 3s 无新内容
      } else {
        topId = currentTopId;
        stableCount = 1;
      }
    }

    if (stableCount < 4) {
      console.warn('Skein: 对话过长/加载未完成，导出可能仍不完整');
    }
  }

  // 从顶部逐步向下滚动，边滚边收集（防虚拟滚动卸载）
  async _collectAllMessages(container) {
    const messageMap = new Map();   // key → { role, content, order }

    const collectFromDOM = () => {
      const articles = document.querySelectorAll('[data-message-author-role]');
      for (const el of articles) {
        const role = el.getAttribute('data-message-author-role');
        if (!role) continue;

        // dedup key: data-message-id 优先，否则 role + 前 40 字
        const msgId = el.getAttribute('data-message-id') || '';
        let key = msgId;
        if (!key) {
          const contentEl = el.querySelector('.markdown') || el;
          key = role + '_' + (contentEl.textContent || '').trim().substring(0, 40);
        }
        if (messageMap.has(key)) continue;

        const contentEl = el.querySelector('.markdown') || el;
        const content = contentEl.textContent.trim();
        if (!content) continue;

        // order: 优先取 conversation-turn-{N} 中的数字
        let order = messageMap.size;
        const turnEl = el.closest('[data-testid^="conversation-turn-"]');
        if (turnEl) {
          const turnId = turnEl.getAttribute('data-testid') || '';
          const m = turnId.match(/(\d+)/);
          if (m) order = parseInt(m[1], 10);
        }

        messageMap.set(key, { role, content, order });
      }
    };

    // 从顶部开始
    container.scrollTop = 0;
    await this._sleep(300);

    while (true) {
      collectFromDOM();
      this._updateOverlayCount(messageMap.size);

      const newTop = container.scrollTop + container.clientHeight * 0.8;
      if (newTop + container.clientHeight >= container.scrollHeight + 50) {
        // 到底了，最终轮收集
        collectFromDOM();
        this._updateOverlayCount(messageMap.size);
        break;
      }
      container.scrollTop = newTop;
      await this._sleep(300);
    }

    return Array.from(messageMap.values())
      .sort((a, b) => a.order - b.order)
      .map(({ role, content }) => ({ role, content }));
  }

  // ===== 导出遮罩 =====

  _showExportOverlay() {
    if (document.getElementById('chatfolder-export-overlay')) return;

    const overlay = document.createElement('div');
    overlay.id = 'chatfolder-export-overlay';
    overlay.innerHTML = `
      <div style="
        position:fixed;inset:0;z-index:2147483647;
        background:rgba(0,0,0,0.55);
        display:flex;align-items:center;justify-content:center;
        pointer-events:all;
        font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;
      ">
        <div style="
          background:#1e1e2e;color:#cdd6f4;
          border-radius:16px;padding:36px 44px;max-width:420px;
          text-align:center;box-shadow:0 8px 32px rgba(0,0,0,0.4);
        ">
          <div style="
            width:40px;height:40px;margin:0 auto 20px;
            border:3px solid #45475a;border-top-color:#89b4fa;
            border-radius:50%;
            animation:cf-export-spin 0.8s linear infinite;
          "></div>
          <div style="font-size:18px;font-weight:600;margin-bottom:8px;">
            Skein · Exporting full conversation
          </div>
          <div style="font-size:13px;color:#a6adc8;margin-bottom:20px;line-height:1.5;">
            Scrolling through history to capture all messages. Please don't interact with this page...
          </div>
          <div style="font-size:14px;color:#89b4fa;font-weight:500;" id="chatfolder-export-count">
            0 messages loaded
          </div>
        </div>
      </div>
      <style>
        @keyframes cf-export-spin { to { transform:rotate(360deg); } }
      </style>
    `;
    document.body.appendChild(overlay);
  }

  _updateOverlayCount(n) {
    const el = document.getElementById('chatfolder-export-count');
    if (el) el.textContent = `${n} messages loaded`;
  }

  _removeExportOverlay() {
    const overlay = document.getElementById('chatfolder-export-overlay');
    if (overlay) overlay.remove();
  }

  getInputBox() {
    return document.querySelector('#prompt-textarea, textarea[placeholder*="Message"], [contenteditable="true"]');
  }

  // ===================================================================
  //  MutationObserver（增量监听，不触发滚动）
  // ===================================================================

  observeSidebarChanges(callback) {
    let attempts = 0;
    let observer = null;

    function tryObserve() {
      const selectors = [
        'nav[aria-label="Chat history"]', 'div[role="navigation"]',
        'nav', 'aside', '[class*="sidebar"]', '[class*="side-bar"]'
      ];

      for (const selector of selectors) {
        const sidebar = document.querySelector(selector);
        if (sidebar) {
          observer = new MutationObserver(() => callback());
          observer.observe(sidebar, { childList: true, subtree: true });
          console.log('Skein: MutationObserver 已启动，监听', sidebar.tagName);
          return true;
        }
      }

      attempts++;
      if (attempts >= 5) {
        console.warn('Skein: 使用 document.body 作为 MutationObserver fallback');
        observer = new MutationObserver(() => callback());
        observer.observe(document.body, { childList: true, subtree: true });
        return true;
      }
      console.warn(`Skein: 侧边栏未找到，${attempts}/5 次重试...`);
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
