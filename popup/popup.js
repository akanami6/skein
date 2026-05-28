document.getElementById('btnOpenSidepanel').addEventListener('click', () => {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    chrome.sidePanel.open({ windowId: tabs[0].windowId });
    window.close();
  });
});
