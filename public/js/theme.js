// Runs before the page paints, so a saved light/dark choice never flashes the other theme first.
// Without a saved choice the site follows the device's own setting.
try {
  const saved = localStorage.getItem('lobbo.theme');
  if (saved === 'light' || saved === 'dark') document.documentElement.dataset.theme = saved;
} catch {
  // storage blocked: follow the device setting
}
