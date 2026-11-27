// Apply the same saved theme before React and its loading states mount.
(() => {
  const key = 'theme-storage-key';
  const cacheKey = 'earpiece.theme';
  const apply = theme => {
    const light = theme === 'light';
    const root = document.documentElement;
    root.classList.toggle('light', light);
    root.classList.toggle('dark', !light);
    root.style.colorScheme = light ? 'light' : 'dark';
    root.style.backgroundColor = light ? '#fafbfc' : '#0b0d12';
    root.style.color = light ? '#111827' : '#f2f4f8';
    try {
      localStorage.setItem(cacheKey, light ? 'light' : 'dark');
    } catch {
      // Storage can be unavailable; the theme still applies to this document.
    }
  };
  let cached = 'dark';
  try {
    cached = localStorage.getItem(cacheKey) || 'dark';
  } catch {
    // Use the product default until extension storage resolves.
  }
  apply(cached);
  chrome.storage.local
    .get([key])
    .then(values => apply(values[key]?.theme || 'dark'))
    .catch(() => {});
  chrome.storage.local.onChanged.addListener(changes => {
    if (changes[key]) apply(changes[key].newValue?.theme || 'dark');
  });
})();
