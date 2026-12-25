(function(seed) {
  'use strict';
  if (window !== top || location.origin !== 'https://open-thermo.hwm.invalid') return;
  const host = window.chrome.webview;
  if (location.pathname === '/about.html') {
    document.addEventListener('DOMContentLoaded', () => {
      const verify = document.querySelector('[data-native-verify]');
      const version = verify && verify.previousElementSibling;
      if (version && version.firstChild && version.firstChild.nodeType === Node.TEXT_NODE) {
        version.firstChild.textContent = 'Windows 1.0.1 · WebView2 157.0.4341.60';
      }
    }, {once:true});
  }
  if (!sessionStorage.getItem('reader-session-loaded')) {
    for (const [key, value] of Object.entries(seed)) localStorage.setItem(key, value);
    sessionStorage.setItem('reader-session-loaded', '1');
  }
  for (const method of ['setItem', 'removeItem']) {
    const original = Storage.prototype[method];
    Storage.prototype[method] = function(key, value) {
      original.apply(this, arguments);
      if (this === localStorage && String(key).startsWith('thermo')) {
        host.postMessage({type:'reader-state', key:String(key), value: method === 'removeItem' ? null : String(value)});
      }
    };
  }
  window.addEventListener('click', e => {
    const button = e.target.closest('[data-save-path][data-save-name], [data-pdf-page], [data-pdf-choose], [data-pdf-forget], [data-native-print], [data-native-verify]');
    if (!button || !e.isTrusted) return;
    if (button.hasAttribute('data-save-path')) {
      e.preventDefault(); e.stopImmediatePropagation();
      host.postMessage({type:'save-material',path:button.dataset.savePath,name:button.dataset.saveName});
      return;
    }
    const type = button.hasAttribute('data-pdf-page') ? 'open-pdf'
      : button.hasAttribute('data-pdf-choose') ? 'choose-pdf'
      : button.hasAttribute('data-pdf-forget') ? 'forget-pdf'
      : button.hasAttribute('data-native-print') ? 'print-page' : 'verify-content';
    e.preventDefault(); e.stopImmediatePropagation();
    host.postMessage({type, page: Number(button.dataset.pdfPage) || 1});
  }, true);
  window.addEventListener('keydown', e => {
    if (e.altKey && !e.ctrlKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      if (e.key === 'ArrowLeft') history.back(); else history.forward();
    }
  });
})(__READER_SEED__);
