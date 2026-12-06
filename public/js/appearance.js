// Applies the saved appearance before the page paints, so a dark or large-text user never sees the light page flash.
// Loaded synchronously in <head> on every page. The account's settings are applied again by common.js once it knows them.
(function () {
  try {
    var saved = JSON.parse(localStorage.getItem('flourish-appearance') || 'null');
    if (!saved) return;
    var root = document.documentElement;
    if (saved.theme === 'light' || saved.theme === 'dark' || saved.theme === 'contrast') root.setAttribute('data-theme', saved.theme);
    if (saved.motion === 'reduced') root.setAttribute('data-motion', 'reduced');
    if (saved.textSize === 'large') root.setAttribute('data-text', 'large');
  } catch (error) {
    // Storage can be blocked or hold junk. The light theme is the fallback.
  }
})();
