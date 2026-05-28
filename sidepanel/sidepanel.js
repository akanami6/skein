// Skein Sidepanel — 文件夹树 UI + 交互
// 阶段 2 + 3：数据层 + 文件夹 CRUD + 平台对话显示

const GUIDE_FLAG_KEY = 'chatfolder_first_use_guide_shown';

document.addEventListener('DOMContentLoaded', async () => {
  await ChatStorage.initStorage();
  await renderAll();
  await initGuideTip();
  initSearch();
  initButtons();
  initContextMenu();
  initPlatformSections();
  initMessageListener();
  initPromptLibrary();
  showDiagnostics();
});

async function renderAll() {
  await renderFolderTree();
  await renderPlatformConversations();
}

// ====== 智能打开对话 URL ======
function openConvUrl(url) {
  if (!url) return;
  try {
    const targetHost = new URL(url).hostname;
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (!tabs[0]) {
        chrome.tabs.create({ url, active: true });
        return;
      }
      const currentHost = new URL(tabs[0].url).hostname;
      if (currentHost === targetHost) {
        chrome.tabs.update(tabs[0].id, { url, active: true });
      } else {
        chrome.tabs.create({ url, active: true });
      }
    });
  } catch (e) {
    chrome.tabs.create({ url, active: true });
  }
}

// ====== 状态 ======
let contextTargetId = null;     // 右键菜单目标的 ID（文件夹或对话 key）
let contextType = 'folder';     // 'folder' | 'conversation'
let modalMode = null;
let modalParentId = null;
let dragConvId = null;          // 当前拖拽中的对话 key
const expandedPlatforms = new Set(); // Show all的平台名

// ====== 渲染文件夹树（含对话） ======
async function renderFolderTree() {
  const container = document.getElementById('folderTree');
  const uncatPanel = document.getElementById('uncategorizedPanel');
  const { roots, uncategorizedCount } = await ChatStorage.getFolders();
  const data = await ChatStorage.readAll();
  const allConvs = data.conversations || {};

  // —— 自定义文件夹 ——
  let folderHtml = '';
  roots.forEach(folder => {
    folderHtml += renderFolderNode(folder, 0, allConvs);
  });
  if (roots.length === 0) {
    folderHtml = `
      <div class="empty-state" id="emptyState">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--text-secondary)" stroke-width="1" opacity="0.5">
          <path d="M2 6C2 4.89543 2.89543 4 4 4H9.17157C9.70201 4 10.2107 4.21071 10.5858 4.58579L12 6H20C21.1046 6 22 6.89543 22 8V18C22 19.1046 21.1046 20 20 20H4C2.89543 20 2 19.1046 2 18V6Z"/>
        </svg>
        <p class="empty-text">No folders yet</p>
        <p class="empty-subtext">Click "New Folder" below to get started</p>
      </div>`;
  }
  container.innerHTML = folderHtml;

  // —— Uncategorized区域（独立滚动容器） ——
  const uncategorizedConvs = Object.values(allConvs)
    .filter(c => !c.folderId)
    .sort((a, b) => (b.lastUpdated || 0) - (a.lastUpdated || 0));

  let uncatHtml = '';
  if (uncategorizedConvs.length > 0) {
    uncatHtml = `
      <div class="uncategorized-section" id="uncategorizedSection"
           data-drop-zone="true" data-folder-id="">
        <div class="uncategorized-header" id="uncategorizedHeader" style="cursor:pointer;">
          <span class="folder-toggle expanded">▶</span>
          <span class="folder-icon">📁</span> Uncategorized <span class="folder-count">${uncategorizedConvs.length}</span>
        </div>
        <div class="folder-children expanded" id="uncategorizedConvs">`;

    for (const conv of uncategorizedConvs) {
      uncatHtml += renderConvItem(conv, 20);
    }

    uncatHtml += `</div></div>`;
  }
  uncatPanel.innerHTML = uncatHtml;

  bindTreeEvents();
  initDragAndDrop();

  // 应用持久化的折叠状态
  applyCollapsedState();
}

function renderFolderNode(folder, depth, allConvs) {
  const hasChildren = folder.children && folder.children.length > 0;
  const paddingLeft = 12 + depth * 16;

  let html = `
    <div class="folder-item" data-folder-id="${folder.id}" data-drop-zone="true">
      <div class="folder-item-header" data-folder-id="${folder.id}" style="padding-left:${paddingLeft}px;">
        <span class="folder-toggle ${hasChildren ? '' : 'empty'} expanded">▶</span>
        <span class="folder-icon">📁</span>
        <span class="folder-name">${escapeHtml(folder.name)}</span>
        <span class="folder-count">${folder.conversationCount || 0}</span>
      </div>
      <div class="folder-children expanded" data-parent="${folder.id}">`;

  // 子文件夹
  if (hasChildren) {
    folder.children.forEach(child => {
      html += renderFolderNode(child, depth + 1, allConvs);
    });
  }

  // 该文件夹下的对话
  const folderConvs = Object.values(allConvs)
    .filter(c => c.folderId === folder.id)
    .sort((a, b) => (b.lastUpdated || 0) - (a.lastUpdated || 0));

  for (const conv of folderConvs) {
    html += renderConvItem(conv, paddingLeft + 16);
  }

  html += `</div></div>`;
  return html;
}

function renderConvItem(conv, indent) {
  const timeStr = formatRelativeTime(conv.lastUpdated);
  const platformLabel = { chatgpt: 'GPT', claude: 'Claude', gemini: 'Gem' }[conv.platform] || '';
  const deletedClass = conv.sourceDeleted ? ' conv-source-deleted' : '';
  const deletedBadge = conv.sourceDeleted ? ' <span style="font-size:10px;color:var(--danger);">[Deleted]</span>' : '';
  return `
    <div class="conv-in-folder${deletedClass}" draggable="true"
         data-conv-id="${escapeHtml(conv.id || '')}"
         data-url="${escapeHtml(conv.url || '')}"
         style="padding-left:${indent}px;">
      <span class="conversation-platform-badge">${platformLabel}</span>
      ${escapeHtml(conv.title || 'Untitled')}${deletedBadge}
      <span style="float:right;font-size:10px;color:var(--text-secondary);">${timeStr}</span>
    </div>`;
}

function bindTreeEvents() {
  const container = document.getElementById('folderTree');

  // 文件夹头点击 → 展开/折叠
  container.querySelectorAll('.folder-item-header').forEach(header => {
    header.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleFolder(header.dataset.folderId);
    });
    header.addEventListener('contextmenu', (e) => {
      e.preventDefault(); e.stopPropagation();
      contextType = 'folder';
      contextTargetId = header.dataset.folderId;
      showContextMenu(e.clientX, e.clientY);
    });
  });

  // Uncategorized头点击 → 展开/折叠
  const uncatHeader = document.getElementById('uncategorizedHeader');
  if (uncatHeader) {
    uncatHeader.addEventListener('click', () => {
      const convsDiv = document.getElementById('uncategorizedConvs');
      const toggle = uncatHeader.querySelector('.folder-toggle');
      const icon = uncatHeader.querySelector('.folder-icon');
      if (!convsDiv) return;
      const isExpanded = convsDiv.classList.contains('expanded');
      if (isExpanded) {
        convsDiv.classList.remove('expanded');
        if (toggle) toggle.classList.remove('expanded');
        if (icon) icon.textContent = '📁';
        setFolderCollapsed('__uncategorized__', true);
      } else {
        convsDiv.classList.add('expanded');
        if (toggle) toggle.classList.add('expanded');
        if (icon) icon.textContent = '📂';
        setFolderCollapsed('__uncategorized__', false);
      }
    });
  }

  // 对话项（树内 + Uncategorized内）点击 → 打开 / 右键
  const bindConvItem = (item) => {
    item.addEventListener('click', () => {
      openConvUrl(item.dataset.url);
    });
    item.addEventListener('contextmenu', (e) => {
      e.preventDefault(); e.stopPropagation();
      contextType = 'conversation';
      contextTargetId = item.dataset.convId;
      console.log('Skein: 右键对话 contextTargetId =', contextTargetId);
      showContextMenu(e.clientX, e.clientY);
    });
  };

  container.querySelectorAll('.conv-in-folder').forEach(bindConvItem);
  const uncatPanel = document.getElementById('uncategorizedPanel');
  if (uncatPanel) uncatPanel.querySelectorAll('.conv-in-folder').forEach(bindConvItem);
}

function toggleFolder(folderId) {
  const container = document.querySelector(`.folder-children[data-parent="${folderId}"]`);
  const toggle = document.querySelector(`.folder-item-header[data-folder-id="${folderId}"] .folder-toggle`);
  if (!container) return;

  const isExpanded = container.classList.contains('expanded');
  if (isExpanded) {
    container.classList.remove('expanded');
    if (toggle) toggle.classList.remove('expanded');
    updateFolderIcon(folderId, '📁');
    setFolderCollapsed(folderId, true);
  } else {
    container.classList.add('expanded');
    if (toggle) toggle.classList.add('expanded');
    updateFolderIcon(folderId, '📂');
    setFolderCollapsed(folderId, false);
  }
}

function updateFolderIcon(folderId, icon) {
  const header = document.querySelector(`.folder-item-header[data-folder-id="${folderId}"]`);
  if (header) {
    const iconEl = header.querySelector('.folder-icon');
    if (iconEl) iconEl.textContent = icon;
  }
}

// ====== 按平台显示对话 ======
async function renderPlatformConversations() {
  const data = await ChatStorage.readAll();
  const conversations = Object.values(data.conversations || {});
  console.log(`Skein Sidepanel: 读取到 ${conversations.length} 个对话`, conversations.slice(0, 3));

  // 按平台分组
  const groups = { chatgpt: [], claude: [], gemini: [] };
  for (const conv of conversations) {
    if (groups[conv.platform]) {
      groups[conv.platform].push(conv);
    }
  }

  // 每个平台按最后更新时间倒序
  for (const platform of Object.keys(groups)) {
    groups[platform].sort((a, b) => (b.lastUpdated || 0) - (a.lastUpdated || 0));
  }

  // 渲染每个平台的内容区
  for (const platform of ['chatgpt', 'claude', 'gemini']) {
    const contentEl = document.getElementById(`${platform}Content`);
    const countEl = document.getElementById(`${platform}Count`);
    if (!contentEl || !countEl) continue;

    const list = groups[platform];
    countEl.textContent = list.length;

    if (list.length === 0) {
      contentEl.innerHTML = `
        <div style="padding:8px 12px;font-size:12px;color:var(--text-secondary);font-style:italic;">
          No chats
        </div>`;
      continue;
    }

    const isExpanded = expandedPlatforms.has(platform);
    const displayList = isExpanded ? list : list.slice(0, 20);
    let html = '';

    for (const conv of displayList) {
      const timeStr = formatRelativeTime(conv.lastUpdated);
      const isInFolder = conv.folderId ? true : false;
      const deletedBadge = conv.sourceDeleted ? ' <span style="font-size:10px;color:var(--danger);">[Deleted]</span>' : '';
      html += `
        <div class="conversation-item${conv.sourceDeleted ? ' conv-source-deleted' : ''}" draggable="true"
             data-url="${escapeHtml(conv.url || '')}"
             data-conv-id="${escapeHtml(conv.id || '')}">
          <span style="display:flex;align-items:center;gap:4px;">
            ${isInFolder ? '<span style="font-size:10px;">📁</span>' : ''}
            <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(conv.title || 'Untitled')}${deletedBadge}</span>
            <span style="font-size:10px;color:var(--text-secondary);flex-shrink:0;">${timeStr}</span>
          </span>
        </div>`;
    }

    if (list.length > 20) {
      const remaining = list.length - 20;
      html += isExpanded
        ? `<div class="show-more-btn" data-platform="${platform}">Collapse</div>`
        : `<div class="show-more-btn" data-platform="${platform}">Show all (${remaining} )</div>`;
    }

    contentEl.innerHTML = html;
  }

  // "Show all"按钮事件
  document.querySelectorAll('.show-more-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const platform = btn.dataset.platform;
      if (expandedPlatforms.has(platform)) {
        expandedPlatforms.delete(platform);
      } else {
        expandedPlatforms.add(platform);
      }
      renderPlatformConversations();
    });
  });

  // 平台对话：点击打开、右键菜单、拖拽
  document.querySelectorAll('.platform-content .conversation-item').forEach(item => {
    item.addEventListener('click', () => {
      openConvUrl(item.dataset.url);
    });

    item.addEventListener('contextmenu', (e) => {
      e.preventDefault(); e.stopPropagation();
      contextType = 'conversation';
      contextTargetId = item.dataset.convId;
      showContextMenu(e.clientX, e.clientY);
    });
  });

  // 统一绑定拖拽到平台对话项
  document.querySelectorAll('.platform-content').forEach(el => bindDragHandlers(el));
}

function formatRelativeTime(timestamp) {
  if (!timestamp) return '';
  const now = Date.now();
  const diff = now - timestamp;
  const seconds = Math.floor(diff / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (seconds < 60) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days < 7) return `${days}d ago`;
  if (days < 30) return `${Math.floor(days / 7)}w ago`;
  return `${Math.floor(days / 30)}mo ago`;
}

// ====== 搜索 ======
function debounce(fn, delay) {
  let timer;
  return function (...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), delay);
  };
}

function initSearch() {
  const input = document.getElementById('searchInput');
  const searchResults = document.getElementById('searchResults');
  const folderTree = document.getElementById('folderTree');

  const debouncedSearch = debounce(async (query) => {
    if (!query || !query.trim()) {
      // 清空搜索 → 恢复文件夹树
      searchResults.style.display = 'none';
      folderTree.classList.remove('search-mode');
      return;
    }

    const results = await ChatStorage.searchConversations(query);
    displaySearchResults(results, query);

    // 搜索模式下降低文件夹树透明度
    folderTree.classList.add('search-mode');
  }, 300);

  input.addEventListener('input', () => {
    debouncedSearch(input.value);
  });
}

function clearSearch() {
  const input = document.getElementById('searchInput');
  input.value = '';
  document.getElementById('searchResults').style.display = 'none';
  document.getElementById('folderTree').classList.remove('search-mode');
}

function displaySearchResults(results, query) {
  const container = document.getElementById('searchResults');

  if (results.length === 0) {
    container.style.display = 'block';
    container.innerHTML = `
      <div class="search-results-header">No matching chats</div>`;
    return;
  }

  let html = `<div class="search-results-header">🔍 Found ${results.length} result(s)</div>`;

  results.forEach(conv => {
    const platformLabel = { chatgpt: 'GPT', claude: 'Claude', gemini: 'Gem' }[conv.platform] || '';
    const highlightedTitle = highlightMatch(conv.title, query);
    html += `
      <div class="conversation-item" draggable="true"
           data-url="${escapeHtml(conv.url || '')}"
           data-conv-id="${escapeHtml(conv.id || '')}">
        <span class="conversation-platform-badge">${platformLabel}</span>
        ${highlightedTitle}
      </div>`;
  });

  container.innerHTML = html;
  container.style.display = 'block';

  // 点击搜索结果 → 跳转 + 清空搜索
  container.querySelectorAll('.conversation-item').forEach(item => {
    item.addEventListener('click', () => {
      openConvUrl(item.dataset.url);
      clearSearch();
    });
  });

  // 绑定拖拽到搜索结果项
  bindDragHandlers(container);
}

function highlightMatch(text, query) {
  const q = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(${q})`, 'gi');
  return escapeHtml(text).replace(re, '<mark style="background:var(--accent);color:#000;padding:0 1px;border-radius:2px;">$1</mark>');
}

// ====== 按钮事件 ======
function initButtons() {
  document.getElementById('btnNewFolder').addEventListener('click', () => {
    openModal('create', null);
  });

  document.getElementById('btnPromptLib').addEventListener('click', () => {
    openPromptLibrary();
  });

  document.getElementById('btnUpgrade').addEventListener('click', () => {
    showUpgradeDialog();
  });

  document.getElementById('btnExportBackup').addEventListener('click', () => {
    exportBackup();
  });

  // 刷新按钮：向当前活跃 tab 的 content script 发送全量同步指令
  document.getElementById('btnRefresh').addEventListener('click', async () => {
    const btn = document.getElementById('btnRefresh');
    btn.style.animation = 'spin 0.6s linear';
    showToast('Refreshing...');

    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      for (const tab of tabs) {
        if (tab.url && (tab.url.includes('chatgpt.com') || tab.url.includes('chat.openai.com'))) {
          chrome.tabs.sendMessage(tab.id, { type: 'TRIGGER_FULL_SYNC', platform: 'chatgpt' }, (resp) => {
            if (chrome.runtime.lastError) {
              console.warn('刷新消息发送失败:', chrome.runtime.lastError.message);
              showToast('Open a ChatGPT tab first', 'warning');
            } else {
              showToast('Refresh triggered. Syncing...');
            }
          });
          break;
        } else if (tab.url && tab.url.includes('claude.ai')) {
          chrome.tabs.sendMessage(tab.id, { type: 'TRIGGER_FULL_SYNC', platform: 'claude' });
          break;
        } else if (tab.url && tab.url.includes('gemini.google.com')) {
          chrome.tabs.sendMessage(tab.id, { type: 'TRIGGER_FULL_SYNC', platform: 'gemini' });
          break;
        }
      }
    } catch (e) {
      showToast('Refresh failed', 'error');
    }

    setTimeout(() => { btn.style.animation = ''; }, 600);
  });

  // 弹窗按钮
  document.getElementById('btnModalCancel').addEventListener('click', closeModal);
  document.getElementById('btnModalConfirm').addEventListener('click', handleModalConfirm);

  // Enter 确认
  document.getElementById('modalInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleModalConfirm();
    if (e.key === 'Escape') closeModal();
  });

  // 点击遮罩关闭
  document.getElementById('modalOverlay').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeModal();
  });
}

// ====== 弹窗操作 ======
function openModal(mode, parentId, existingName = '') {
  modalMode = mode;
  modalParentId = parentId;

  const overlay = document.getElementById('modalOverlay');
  const title = document.getElementById('modalTitle');
  const input = document.getElementById('modalInput');

  if (mode === 'create') {
    title.textContent = parentId ? 'New Subfolder' : 'New Folder';
  } else if (mode === 'rename') {
    title.textContent = 'Rename Folder';
  }

  input.value = existingName;
  overlay.style.display = 'flex';
  setTimeout(() => input.focus(), 100);
}

function closeModal() {
  const overlay = document.getElementById('modalOverlay');
  overlay.style.display = 'none';
  // 若 .modal-dialog 被换成了自定义内容（提示词Edit器/变量表单/确认/升级框），
  // 点遮罩关闭时还原默认结构，避免下次 openModal 找不到 #modalTitle/#modalInput 而报错
  const input = document.getElementById('modalInput');
  if (!input) {
    const dialog = overlay.querySelector('.modal-dialog');
    dialog.innerHTML = defaultModalHTML;
    rebindModalButtons();
  } else {
    input.value = '';
  }
  modalMode = null;
  modalParentId = null;
}

async function handleModalConfirm() {
  const input = document.getElementById('modalInput');
  const name = input.value.trim();

  if (!name) {
    showToast('Enter a folder name', 'warning');
    return;
  }

  try {
    if (modalMode === 'create') {
      await ChatStorage.createFolder(name, modalParentId);
      showToast('Folder created');
    } else if (modalMode === 'rename') {
      await ChatStorage.renameFolder(contextTargetId, name);
      showToast('Renamed');
      contextTargetId = null;
    }

    closeModal();
    await renderFolderTree();
  } catch (err) {
    if (err.message === 'FREE_LIMIT') {
      closeModal();
      showUpgradeDialog();
    } else {
      showToast(err.message || 'Operation failed', 'error');
    }
  }
}

// ====== 拖拽 ======
// 统一拖拽绑定（给任意容器内的 [draggable] 元素绑定 dragstart/dragend）
function bindDragHandlers(container) {
  container.querySelectorAll('[draggable]').forEach(item => {
    item.addEventListener('dragstart', (e) => {
      dragConvId = item.dataset.convId;
      item.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', dragConvId);
    });

    item.addEventListener('dragend', () => {
      item.classList.remove('dragging');
      dragConvId = null;
      document.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
      document.querySelectorAll('.uncategorized-section.drag-over').forEach(el => el.classList.remove('drag-over'));
    });
  });
}

function initDragAndDrop() {
  const tree = document.getElementById('folderTree');
  const uncatPanel = document.getElementById('uncategorizedPanel');

  const bindDragStart = (item) => {
    item.addEventListener('dragstart', (e) => {
      dragConvId = item.dataset.convId;
      item.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', dragConvId);
    });
    item.addEventListener('dragend', () => {
      item.classList.remove('dragging');
      dragConvId = null;
      document.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
    });
  };

  // dragstart：对话项开始拖拽（文件夹树 + Uncategorized面板）
  tree.querySelectorAll('.conv-in-folder[draggable]').forEach(bindDragStart);
  if (uncatPanel) uncatPanel.querySelectorAll('.conv-in-folder[draggable]').forEach(bindDragStart);

  const bindDropZone = (zone) => {
    zone.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      zone.classList.add('drag-over');
    });
    zone.addEventListener('dragleave', () => {
      zone.classList.remove('drag-over');
    });
    zone.addEventListener('drop', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      zone.classList.remove('drag-over');
      if (!dragConvId) return;
      const folderId = zone.dataset.folderId || null;
      try {
        await ChatStorage.moveConversation(dragConvId, folderId);
        showToast(folderId ? 'Moved to folder' : 'Removed from folder');
        await renderAll();
      } catch (err) {
        showToast('Move failed', 'error');
      }
    });
  };

  // dragover + drop：文件夹节点和Uncategorized区域
  tree.querySelectorAll('[data-drop-zone]').forEach(bindDropZone);
  if (uncatPanel) uncatPanel.querySelectorAll('[data-drop-zone]').forEach(bindDropZone);
}

// ====== 右键菜单 ======
function initContextMenu() {
  const menu = document.getElementById('contextMenu');

  document.addEventListener('click', () => {
    menu.style.display = 'none';
    document.getElementById('folderSubmenu').style.display = 'none';
  });

  // 文件夹树空白区域右键 → 创建顶级文件夹
  document.getElementById('folderTree').addEventListener('contextmenu', (e) => {
    if (e.target.closest('.folder-item-header, .conv-in-folder')) return;
    e.preventDefault();
    contextType = 'folder';
    contextTargetId = null;
    showContextMenu(e.clientX, e.clientY);
  });

  menu.querySelectorAll('.context-menu-item').forEach(item => {
    item.addEventListener('click', async () => {
      const action = item.dataset.action;
      menu.style.display = 'none';
      document.getElementById('folderSubmenu').style.display = 'none';

      if (action === 'moveToFolder') {
        showFolderSubmenu();
        return;
      }

      if (action === 'newSubfolder') {
        openModal('create', contextTargetId);
        return;
      }

      if (action === 'rename') {
        if (contextTargetId) {
          const data = await ChatStorage.readAll();
          const folder = data.folders[contextTargetId];
          openModal('rename', null, folder ? folder.name : '');
        }
        return;
      }

      if (action === 'exportConversation') {
        if (contextType === 'conversation' && contextTargetId) {
          exportCurrentConversation(contextTargetId);
        }
        return;
      }

      if (action === 'delete') {
        console.log('Skein: Delete操作 type=', contextType, 'id=', contextTargetId);
        if (contextType === 'folder' && contextTargetId) {
          confirmDeleteFolder(contextTargetId);
        } else if (contextType === 'conversation' && contextTargetId) {
          confirmDeleteConversation(contextTargetId);
        } else {
          showToast('Cannot delete', 'error');
        }
        return;
      }
    });
  });
}

async function showFolderSubmenu() {
  const submenu = document.getElementById('folderSubmenu');
  const data = await ChatStorage.readAll();
  const folders = Object.values(data.folders || {}).sort((a, b) => (a.order || 0) - (b.order || 0));

  // 构建文件夹层级子菜单
  let html = `<div class="context-menu-item" data-action="moveToFolderTarget" data-folder-id="">📂 Uncategorized</div>`;
  for (const folder of folders) {
    html += `<div class="context-menu-item" data-action="moveToFolderTarget" data-folder-id="${folder.id}">📁 ${escapeHtml(folder.name)}</div>`;
  }

  submenu.innerHTML = html;
  submenu.style.display = 'block';

  submenu.querySelectorAll('.context-menu-item').forEach(item => {
    item.addEventListener('click', async () => {
      const folderId = item.dataset.folderId || null;
      submenu.style.display = 'none';
      document.getElementById('contextMenu').style.display = 'none';

      if (contextTargetId) {
        await ChatStorage.moveConversation(contextTargetId, folderId);
        showToast(folderId ? 'Moved' : 'Removed from folder');
        await renderAll();
      }
    });
  });
}

function showContextMenu(x, y) {
  const menu = document.getElementById('contextMenu');
  const submenu = document.getElementById('folderSubmenu');
  submenu.style.display = 'none';

  // 根据上下文显示/隐藏菜单项
  const folderOnlyItems = menu.querySelectorAll('.ctx-folder-only');
  const convOnlyItems = menu.querySelectorAll('.ctx-conv-only');
  const moveItem = menu.querySelector('[data-action="moveToFolder"]');
  const deleteItem = menu.querySelector('[data-action="delete"]');

  folderOnlyItems.forEach(el => el.style.display = contextType === 'folder' ? '' : 'none');
  convOnlyItems.forEach(el => el.style.display = contextType === 'conversation' ? '' : 'none');

  if (contextType === 'folder') {
    deleteItem.textContent = '🗑️ Delete Folder';
  } else {
    deleteItem.textContent = '🗑️ Delete Chat';
  }

  // 如果没有 contextTargetId（空白区域右键），只显示New Folder
  if (contextType === 'folder' && !contextTargetId) {
    folderOnlyItems.forEach(el => el.style.display = 'none');
    deleteItem.style.display = 'none';
    menu.querySelector('[data-action="newSubfolder"]').style.display = '';
    menu.querySelector('[data-action="newSubfolder"]').textContent = '📁 New Folder';
    moveItem.style.display = 'none';
  }

  menu.style.left = x + 'px';
  menu.style.top = y + 'px';
  menu.style.display = 'block';

  const rect = menu.getBoundingClientRect();
  if (rect.right > window.innerWidth) {
    menu.style.left = (x - rect.width) + 'px';
  }
  if (rect.bottom > window.innerHeight) {
    menu.style.top = (y - rect.height) + 'px';
  }
}

// Save默认弹窗 HTML，以便升级弹窗关闭后恢复
const defaultModalHTML = `
  <h3 class="modal-title" id="modalTitle">New Folder</h3>
  <input type="text" class="modal-input" id="modalInput" placeholder="Folder name..." maxlength="50">
  <div class="modal-actions">
    <button class="btn-modal btn-cancel" id="btnModalCancel">Cancel</button>
    <button class="btn-modal btn-confirm" id="btnModalConfirm">OK</button>
  </div>`;

// ====== 升级提示 ======
function showUpgradeDialog() {
  const overlay = document.getElementById('modalOverlay');
  const dialog = overlay.querySelector('.modal-dialog');

  dialog.innerHTML = `
    <div class="upgrade-dialog">
      <div class="upgrade-icon">🚀</div>
      <div class="upgrade-title">Skein Pro — Coming Soon</div>
      <div class="upgrade-text">Pro features are on the way. Stay tuned.</div>
      <ul class="upgrade-features">
        <li>📁 Unlimited folders &amp; nested subfolders</li>
        <li>📋 Unlimited prompts (free tier: 5, with {{variable}} support)</li>
        <li>📥 Full conversation export</li>
      </ul>
      <button class="btn-modal btn-confirm" style="margin-top:8px;width:100%;" id="btnUpgradeClose">Got it</button>
    </div>`;

  overlay.style.display = 'flex';

  document.getElementById('btnUpgradeClose').addEventListener('click', () => {
    overlay.style.display = 'none';
    dialog.innerHTML = defaultModalHTML;
    rebindModalButtons();
  });
}

// ====== Delete确认弹窗 ======

async function confirmDeleteFolder(folderId) {
  const data = await ChatStorage.readAll();
  const folder = data.folders[folderId];
  if (!folder) return;

  // 递归计算该文件夹（含子文件夹）下的对话总数
  function countFolderConvs(fid) {
    let c = 0;
    for (const conv of Object.values(data.conversations || {})) {
      if (conv.folderId === fid) c++;
    }
    for (const child of Object.values(data.folders || {})) {
      if (child.parentId === fid) c += countFolderConvs(child.id);
    }
    return c;
  }
  const n = countFolderConvs(folderId);

  showConfirmDialog(
    `Delete folder "${folder.name}"?<br><br>${n} chats inside will be moved to Uncategorized.<br>This cannot be undone.`,
    async () => {
      await ChatStorage.deleteFolder(folderId);
      showToast('Folder deleted');
      contextTargetId = null;
      await renderAll();
    }
  );
}

async function confirmDeleteConversation(convId) {
  const data = await ChatStorage.readAll();
  const conv = data.conversations[convId];

  // Uncategorized的对话直接删，不确认
  if (!conv || !conv.folderId) {
    await ChatStorage.deleteConversation(convId);
    showToast('Chat deleted');
    contextTargetId = null;
    await renderAll();
    return;
  }

  const folder = data.folders[conv.folderId];
  const folderName = folder ? folder.name : 'Unknown folder';

  showConfirmDialog(
    `Delete "${conv.title || 'Untitled'}"?<br><br>It's currently in "${folderName}". This cannot be undone.`,
    async () => {
      await ChatStorage.deleteConversation(convId);
      showToast('Chat deleted');
      contextTargetId = null;
      await renderAll();
    }
  );
}

function showConfirmDialog(messageHtml, onConfirm) {
  const overlay = document.getElementById('modalOverlay');
  const dialog = overlay.querySelector('.modal-dialog');

  dialog.innerHTML = `
    <div class="confirm-dialog">
      <p class="confirm-text">${messageHtml}</p>
      <div class="modal-actions">
        <button class="btn-modal btn-cancel" id="btnConfirmCancel">Cancel</button>
        <button class="btn-modal btn-confirm btn-danger-confirm" id="btnConfirmOk">Delete</button>
      </div>
    </div>`;

  overlay.style.display = 'flex';

  document.getElementById('btnConfirmCancel').addEventListener('click', () => {
    overlay.style.display = 'none';
    dialog.innerHTML = defaultModalHTML;
    rebindModalButtons();
  });

  document.getElementById('btnConfirmOk').addEventListener('click', async () => {
    overlay.style.display = 'none';
    dialog.innerHTML = defaultModalHTML;
    rebindModalButtons();
    await onConfirm();
  });
}

function rebindModalButtons() {
  document.getElementById('btnModalCancel').addEventListener('click', closeModal);
  document.getElementById('btnModalConfirm').addEventListener('click', handleModalConfirm);
  document.getElementById('modalInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleModalConfirm();
    if (e.key === 'Escape') closeModal();
  });
}

function showUpgradeToast(message) {
  showToast(message, 'warning');
}

// ====== Toast 提示 ======
function showToast(message, type = '') {
  // 移除已有 toast（但不移除 persistent toast）
  const existing = document.querySelector('.toast:not(.toast-persistent)');
  if (existing) existing.remove();

  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  document.body.appendChild(toast);

  setTimeout(() => toast.remove(), 2100);
}

// 持久化 toast：不自动消失，用于长耗时操作（如导出）
function showPersistentToast(message) {
  removePersistentToast();
  const toast = document.createElement('div');
  toast.className = 'toast toast-persistent';
  toast.id = 'persistentToast';
  toast.textContent = message;
  document.body.appendChild(toast);
  return toast;
}

function updatePersistentToast(message) {
  const toast = document.getElementById('persistentToast');
  if (toast) toast.textContent = message;
}

function removePersistentToast() {
  const toast = document.getElementById('persistentToast');
  if (toast) toast.remove();
}

// ====== 平台分组折叠 ======
function initPlatformSections() {
  document.querySelectorAll('.platform-header').forEach(header => {
    header.addEventListener('click', () => {
      const section = header.parentElement;
      section.classList.toggle('collapsed');
      const platform = header.dataset.platform;
      if (platform) setPlatformCollapsed(platform, section.classList.contains('collapsed'));
    });
  });
  // 默认展开（applyCollapsedState 会覆盖需要折叠的）
  document.querySelectorAll('.platform-section').forEach(s => {
    s.classList.remove('collapsed');
  });
}

// ====== 消息监听 ======
function initMessageListener() {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    console.log('Sidepanel 收到消息:', message.type, message.payload);
    if (message.type === 'DATA_CHANGED') {
      renderAll();
    }
    if (message.type === 'EXPORT_PROGRESS') {
      const { attempt, count } = message.payload || {};
      updatePersistentToast(`Loading full conversation... (round ${attempt}, ${count} collected)`);
    }
    sendResponse({ received: true });
  });
}

// ====== 首次使用引导提示 ======
async function initGuideTip() {
  // 已关闭过则不再显示
  const result = await chrome.storage.local.get(GUIDE_FLAG_KEY);
  if (result[GUIDE_FLAG_KEY]) return;

  // 检查 ChatGPT 对话数量
  const data = await ChatStorage.readAll();
  const chatgptConvs = Object.values(data.conversations || {}).filter(c => c.platform === 'chatgpt');
  if (chatgptConvs.length >= 50) return;

  // 显示提示卡片
  const tip = document.getElementById('guideTip');
  if (tip) {
    tip.style.display = 'flex';
    console.log(`Skein: 显示首次使用引导 (ChatGPT ${chatgptConvs.length} 条 < 50)`);
  }

  // 关闭按钮
  document.getElementById('btnGuideClose').addEventListener('click', async () => {
    tip.style.display = 'none';
    await chrome.storage.local.set({ [GUIDE_FLAG_KEY]: true });
  });
}

// ====== 诊断信息 ======
async function showDiagnostics() {
  const data = await ChatStorage.readAll();
  const convs = Object.values(data.conversations || {});
  const folders = Object.values(data.folders || {});
  const byPlatform = { chatgpt: 0, claude: 0, gemini: 0 };
  convs.forEach(c => { if (byPlatform[c.platform] !== undefined) byPlatform[c.platform]++; });

  const msg = [
    `Chats: ${convs.length} | Folders: ${folders.length}`,
    `ChatGPT: ${byPlatform.chatgpt} | Claude: ${byPlatform.claude} | Gemini: ${byPlatform.gemini}`,
    `Storage key: chatfolder_data`
  ].join('\n');

  console.log('Skein diagnostics:\n' + msg);
  showToast(`Chats: GPT ${byPlatform.chatgpt} / Claude ${byPlatform.claude} / Gemini ${byPlatform.gemini}`);
}

// ====== 工具函数 ======
function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// ====== UI 状态持久化（折叠状态等） ======
const UI_STATE_KEY = 'chatfolder_ui_state';

async function loadUIState() {
  return new Promise((resolve) => {
    chrome.storage.local.get(UI_STATE_KEY, (result) => {
      resolve(result[UI_STATE_KEY] || { collapsedFolders: {}, collapsedPlatforms: {} });
    });
  });
}

async function saveUIState(state) {
  return new Promise((resolve) => {
    chrome.storage.local.set({ [UI_STATE_KEY]: state }, resolve);
  });
}

async function setFolderCollapsed(folderId, collapsed) {
  const state = await loadUIState();
  if (collapsed) {
    state.collapsedFolders[folderId] = true;
  } else {
    delete state.collapsedFolders[folderId];
  }
  await saveUIState(state);
}

async function setPlatformCollapsed(platform, collapsed) {
  const state = await loadUIState();
  if (collapsed) {
    state.collapsedPlatforms[platform] = true;
  } else {
    delete state.collapsedPlatforms[platform];
  }
  await saveUIState(state);
}

async function applyCollapsedState() {
  const state = await loadUIState();
  const collapsedFolders = state.collapsedFolders || {};

  // 自定义文件夹
  for (const folderId of Object.keys(collapsedFolders)) {
    if (folderId === '__uncategorized__') continue;
    const container = document.querySelector(`.folder-children[data-parent="${folderId}"]`);
    const toggle = document.querySelector(`.folder-item-header[data-folder-id="${folderId}"] .folder-toggle`);
    if (container) {
      container.classList.remove('expanded');
      if (toggle) toggle.classList.remove('expanded');
      updateFolderIcon(folderId, '📁');
    }
  }

  // Uncategorized
  if (collapsedFolders['__uncategorized__']) {
    const convsDiv = document.getElementById('uncategorizedConvs');
    const toggle = document.querySelector('#uncategorizedHeader .folder-toggle');
    const icon = document.querySelector('#uncategorizedHeader .folder-icon');
    if (convsDiv) {
      convsDiv.classList.remove('expanded');
      if (toggle) toggle.classList.remove('expanded');
      if (icon) icon.textContent = '📁';
    }
  }

  // 平台折叠
  const collapsedPlatforms = state.collapsedPlatforms || {};
  for (const platform of Object.keys(collapsedPlatforms)) {
    const section = document.getElementById(`platform${platform.charAt(0).toUpperCase() + platform.slice(1)}`);
    if (section) section.classList.add('collapsed');
  }
}

// ====== 提示词库（阶段五） ======
// 决定 A：免费可用，超过 5 条引导升级 Pro（沿用 createFolder 的 FREE_LIMIT 套路）
// 决定 B：Insert前若含 {{变量}}，弹小表单逐个填写后再替换Insert

function initPromptLibrary() {
  document.getElementById('btnPromptClose').addEventListener('click', closePromptLibrary);
  document.getElementById('btnPromptNew').addEventListener('click', () => openPromptEditor(null));
  // 点遮罩空白处关闭
  document.getElementById('promptOverlay').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closePromptLibrary();
  });
}

async function openPromptLibrary() {
  await renderPromptList();
  document.getElementById('promptOverlay').style.display = 'flex';
}

function closePromptLibrary() {
  document.getElementById('promptOverlay').style.display = 'none';
}

// 提取 body 中的 {{变量}}（去重、保持出现顺序）
function extractPromptVariables(body) {
  const re = /\{\{\s*([^{}]+?)\s*\}\}/g;
  const seen = [];
  let m;
  while ((m = re.exec(body || '')) !== null) {
    const name = m[1].trim();
    if (name && !seen.includes(name)) seen.push(name);
  }
  return seen;
}

// 用 values 替换 body 中的 {{变量}}；未提供的变量保持原样
function fillPromptVariables(body, values) {
  return (body || '').replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (full, name) => {
    const key = name.trim();
    return Object.prototype.hasOwnProperty.call(values, key) ? values[key] : full;
  });
}

async function renderPromptList() {
  const listEl = document.getElementById('promptList');
  const countEl = document.getElementById('promptCount');

  const [prompts, settings] = await Promise.all([
    ChatStorage.getPrompts(),
    ChatStorage.getSettings()
  ]);
  const limit = ChatStorage.getFreePromptLimit();

  countEl.textContent = settings.isPro
    ? `(${prompts.length})`
    : `(${prompts.length}/${limit})`;

  if (prompts.length === 0) {
    listEl.innerHTML = `
      <div class="prompt-empty">
        <div class="prompt-empty-icon">📝</div>
        <p>No prompts yet</p>
        <p class="prompt-empty-sub">Save your go-to prompts and insert them with one click.<br>Use {{variable}} placeholders — fill them in right before inserting.</p>
      </div>`;
    return;
  }

  let html = '';
  for (const p of prompts) {
    const vars = extractPromptVariables(p.body);
    const varBadge = vars.length
      ? `<span class="prompt-var-badge" title="${vars.length} variable(s)">{{ }} ${vars.length}</span>`
      : '';
    const flat = (p.body || '').replace(/\s+/g, ' ').trim();
    const preview = escapeHtml(flat.slice(0, 80)) + (flat.length > 80 ? '…' : '');
    html += `
      <div class="prompt-card">
        <div class="prompt-card-main" data-action="insert" data-id="${escapeHtml(p.id)}">
          <div class="prompt-card-title">${escapeHtml(p.title)}${varBadge}</div>
          <div class="prompt-card-body">${preview}</div>
        </div>
        <div class="prompt-card-actions">
          <button class="btn-prompt-insert" data-action="insert" data-id="${escapeHtml(p.id)}" title="Insert into chat">Insert</button>
          <button class="btn-prompt-icon" data-action="edit" data-id="${escapeHtml(p.id)}" title="Edit">✏️</button>
          <button class="btn-prompt-icon" data-action="del" data-id="${escapeHtml(p.id)}" title="Delete">🗑️</button>
        </div>
      </div>`;
  }
  listEl.innerHTML = html;

  listEl.querySelectorAll('[data-action]').forEach(el => {
    el.addEventListener('click', async (e) => {
      e.stopPropagation();
      const action = el.dataset.action;
      const id = el.dataset.id;
      const all = await ChatStorage.getPrompts();
      const prompt = all.find(p => p.id === id);
      if (!prompt) return;
      if (action === 'insert') startInsertPrompt(prompt);
      else if (action === 'edit') openPromptEditor(prompt);
      else if (action === 'del') confirmDeletePrompt(prompt);
    });
  });
}

// 新建 / Edit Prompt（复用 #modalOverlay）
function openPromptEditor(prompt) {
  const isEdit = !!prompt;
  const overlay = document.getElementById('modalOverlay');
  const dialog = overlay.querySelector('.modal-dialog');

  dialog.innerHTML = `
    <h3 class="modal-title">${isEdit ? 'Edit Prompt' : 'New Prompt'}</h3>
    <input type="text" class="modal-input" id="promptTitleInput"
           placeholder="Title, e.g. Polish an email" maxlength="80"
           value="${isEdit ? escapeHtml(prompt.title) : ''}">
    <textarea class="modal-input modal-textarea" id="promptBodyInput"
              placeholder="Prompt body. Use {{variable}} placeholders, e.g.:&#10;Rewrite this to be more {{tone}}: {{text}}"
              rows="6">${isEdit ? escapeHtml(prompt.body) : ''}</textarea>
    <div class="prompt-editor-hint">💡 Use <code>{{name}}</code> to add variables. You'll fill them in before inserting.</div>
    <div class="modal-actions">
      <button class="btn-modal btn-cancel" id="btnPromptEditCancel">Cancel</button>
      <button class="btn-modal btn-confirm" id="btnPromptEditSave">Save</button>
    </div>`;

  overlay.style.display = 'flex';
  setTimeout(() => {
    const t = document.getElementById('promptTitleInput');
    if (t) t.focus();
  }, 50);

  document.getElementById('btnPromptEditCancel').addEventListener('click', restoreModal);
  document.getElementById('btnPromptEditSave').addEventListener('click', () => handlePromptSave(isEdit ? prompt.id : null));
}

// 还原 #modalOverlay 到默认结构并隐藏（Edit器/变量表单共用）
function restoreModal() {
  const overlay = document.getElementById('modalOverlay');
  overlay.style.display = 'none';
  overlay.querySelector('.modal-dialog').innerHTML = defaultModalHTML;
  rebindModalButtons();
}

async function handlePromptSave(id) {
  const title = (document.getElementById('promptTitleInput').value || '').trim();
  const body = (document.getElementById('promptBodyInput').value || '').trim();

  if (!title) { showToast('Enter a title', 'warning'); return; }
  if (!body) { showToast('Enter prompt content', 'warning'); return; }

  try {
    if (id) {
      await ChatStorage.updatePrompt(id, { title, body });
      showToast('Prompt updated');
    } else {
      await ChatStorage.createPrompt({ title, body });
      showToast('Prompt saved');
    }
    restoreModal();
    await renderPromptList();
  } catch (err) {
    if (err.message === 'FREE_LIMIT') {
      restoreModal();
      showUpgradeDialog();
    } else {
      showToast(err.message || 'Save failed', 'error');
    }
  }
}

function confirmDeletePrompt(prompt) {
  showConfirmDialog(
    `Delete prompt "${escapeHtml(prompt.title)}"?<br><br>This cannot be undone.`,
    async () => {
      await ChatStorage.deletePrompt(prompt.id);
      showToast('Prompt deleted');
      await renderPromptList();
    }
  );
}

// Insert入口：无变量直接Insert，有变量先弹表单
function startInsertPrompt(prompt) {
  const vars = extractPromptVariables(prompt.body);
  if (vars.length === 0) {
    doInsert(prompt.body);
    return;
  }
  showVariableForm(prompt, vars);
}

function showVariableForm(prompt, vars) {
  const overlay = document.getElementById('modalOverlay');
  const dialog = overlay.querySelector('.modal-dialog');

  const fields = vars.map(v => `
    <label class="var-field">
      <span class="var-label">${escapeHtml(v)}</span>
      <input type="text" class="modal-input var-input" data-var="${escapeHtml(v)}" placeholder=""${escapeHtml(v)}"">
    </label>`).join('');

  dialog.innerHTML = `
    <h3 class="modal-title">Fill Variables · ${escapeHtml(prompt.title)}</h3>
    <div class="var-form">${fields}</div>
    <div class="modal-actions">
      <button class="btn-modal btn-cancel" id="btnVarCancel">Cancel</button>
      <button class="btn-modal btn-confirm" id="btnVarConfirm">Insert</button>
    </div>`;

  overlay.style.display = 'flex';
  setTimeout(() => {
    const f = dialog.querySelector('.var-input');
    if (f) f.focus();
  }, 50);

  const submit = () => {
    const values = {};
    dialog.querySelectorAll('.var-input').forEach(inp => {
      values[inp.dataset.var] = inp.value;
    });
    const text = fillPromptVariables(prompt.body, values);
    restoreModal();
    doInsert(text);
  };

  document.getElementById('btnVarConfirm').addEventListener('click', submit);
  document.getElementById('btnVarCancel').addEventListener('click', restoreModal);
  // 末尾输入框回车直接Insert；非末尾回车跳到下一个
  const inputs = Array.from(dialog.querySelectorAll('.var-input'));
  inputs.forEach((inp, i) => {
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (i < inputs.length - 1) inputs[i + 1].focus();
        else submit();
      }
    });
  });
}

// 把文本发给当前活跃 AI 标签页的 content script 写入输入框
async function doInsert(text) {
  if (!text || !text.trim()) {
    showToast('Nothing to insert', 'warning');
    return;
  }
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    const url = (tab && tab.url) || '';
    const isAI = /chatgpt\.com|chat\.openai\.com|claude\.ai|gemini\.google\.com/.test(url);

    if (!tab || !isAI) {
      showToast('Switch to a ChatGPT, Claude or Gemini tab first', 'warning');
      return;
    }

    chrome.tabs.sendMessage(tab.id, { type: 'INSERT_PROMPT', payload: { text } }, (resp) => {
      if (chrome.runtime.lastError) {
        showToast('Insert failed. Refresh the page and retry', 'error');
        return;
      }
      if (resp && resp.success) {
        showToast('Inserted');
        closePromptLibrary();
      } else if (resp && resp.error === 'no_input_box') {
        showToast('No input box found. Open a chat page first', 'warning');
      } else {
        showToast('Insert failed', 'error');
      }
    });
  } catch (e) {
    showToast('Insert failed', 'error');
  }
}

// ====== 导出功能 ======

// 触发文件下载
function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 100);
}

// 导出方式 1：索引备份（免费）—— Markdown + JSON 两份
async function exportBackup() {
  const data = await ChatStorage.readAll();
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10);

  // —— Markdown 版 ——
  let md = `# Skein Chat Index Backup\n\n> Exported: ${now.toLocaleString('en-US')}\n\n`;
  const platforms = ['chatgpt', 'claude', 'gemini'];
  const platformNames = { chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini' };
  const folders = data.folders || {};
  const conversations = data.conversations || {};

  for (const platform of platforms) {
    const convs = Object.values(conversations)
      .filter(c => c.platform === platform)
      .sort((a, b) => (b.lastUpdated || 0) - (a.lastUpdated || 0));
    if (convs.length === 0) continue;

    md += `## ${platformNames[platform]}(${convs.length})\n\n`;

    // 按文件夹分组
    const platformFolders = Object.values(folders)
      .filter(f => convs.some(c => c.folderId === f.id));
    const folderConvs = {};
    for (const f of platformFolders) {
      folderConvs[f.id] = convs.filter(c => c.folderId === f.id);
    }
    const uncategorized = convs.filter(c => !c.folderId);

    function writeFolder(folder, depth) {
      const prefix = '  '.repeat(depth);
      md += `${prefix}- 📁 **${escapeHtml(folder.name)}**\n`;
      const childFolders = Object.values(folders).filter(f => f.parentId === folder.id);
      for (const child of childFolders) {
        if (folderConvs[child.id] || Object.values(conversations).some(c => c.folderId === child.id)) {
          writeFolder(child, depth + 1);
        }
      }
      for (const conv of (folderConvs[folder.id] || [])) {
        md += `${prefix}  - [${escapeHtml(conv.title || 'Untitled')}](${conv.url || ''})\n`;
      }
    }

    for (const folder of platformFolders.filter(f => !f.parentId)) {
      writeFolder(folder, 0);
    }
    if (uncategorized.length > 0) {
      md += `- 📂 Uncategorized\n`;
      for (const conv of uncategorized) {
        md += `  - [${escapeHtml(conv.title || 'Untitled')}](${conv.url || ''})\n`;
      }
    }
    md += '\n';
  }

  downloadFile(`skein-backup-${dateStr}.md`, md, 'text/markdown;charset=utf-8');

  // —— JSON 版 ——
  const json = JSON.stringify({ folders, conversations }, null, 2);
  downloadFile(`skein-backup-${dateStr}.json`, json, 'application/json;charset=utf-8');

  showToast('Backup downloaded (Markdown + JSON)');
}

// 导出方式 2：当前对话正文导出（Pro 功能）
async function exportCurrentConversation(convId) {
  // Pro 门控
  const data = await ChatStorage.readAll();
  const settings = data.settings || {};
  if (!settings.isPro) {
    showUpgradeDialog();
    return;
  }

  const conv = (data.conversations || {})[convId];
  if (!conv) {
    showToast('Chat not found', 'error');
    return;
  }

  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    const tabUrl = (tab && tab.url) || '';
    const isAI = /chatgpt\.com|chat\.openai\.com|claude\.ai|gemini\.google\.com/.test(tabUrl);

    if (!tab || !isAI) {
      showToast('Open a ChatGPT, Claude or Gemini tab first', 'warning');
      return;
    }

    // 检查当前打开的对话是否就是右键选中的那条
    const convUrl = conv.url || '';
    if (convUrl && tabUrl) {
      try {
        const cu = new URL(convUrl);
        const tu = new URL(tabUrl);
        // 比较 pathname（忽略 query/hash 差异）
        if (cu.pathname !== tu.pathname) {
          showToast('Open this chat in your browser first, then export', 'warning');
          return;
        }
      } catch (_) { /* URL 解析失败，仍然尝试导出 */ }
    }

    showPersistentToast('Loading full conversation...');
    chrome.tabs.sendMessage(tab.id, { type: 'EXPORT_CURRENT_CONVERSATION' }, (resp) => {
      removePersistentToast();
      if (chrome.runtime.lastError) {
        showToast('Scrape failed. Refresh the page and retry.', 'error');
        return;
      }
      if (resp && resp.success && resp.data) {
        const msgCount = (resp.data.messages || []).length;
        if (msgCount === 0) {
          showToast('No messages captured. Make sure the page is fully loaded.', 'warning');
          return;
        }
        const md = generateConversationMarkdown(resp.data);
        const dateStr = new Date().toISOString().slice(0, 10);
        const safeTitle = (resp.data.title || 'conversation').replace(/[\\/:*?"<>|]/g, '_').substring(0, 60);
        downloadFile(`skein-${safeTitle}-${dateStr}.md`, md, 'text/markdown;charset=utf-8');
        showToast(`Exported (${msgCount} messages)`);
      } else {
        showToast('Scrape failed: no content found', 'error');
      }
    });
  } catch (e) {
    showToast('Export failed', 'error');
  }
}

// 将抓取到的消息转成 Markdown
function generateConversationMarkdown(data) {
  const title = data.title || 'Untitled';
  const platform = data.platform || '';
  const dateStr = new Date().toLocaleString('en-US');
  let md = `# ${title}\n\n`;
  md += `> Source: ${platform} | Exported: ${dateStr}\n\n`;
  md += `---\n\n`;

  let lastRole = '';
  for (const msg of (data.messages || [])) {
    const roleLabel = msg.role === 'user' ? '## User' : '## Assistant';
    // 连续同角色不重复标题
    if (msg.role !== lastRole) {
      md += `${roleLabel}\n\n`;
      lastRole = msg.role;
    }
    // 保留原始格式（代码块、列表等已在 textContent 中）
    md += `${msg.content}\n\n`;
  }

  if ((data.messages || []).length === 0) {
    md += `*(No message content captured)*\n\n`;
  }

  return md;
}
