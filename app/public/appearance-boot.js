// Runs before the first paint, including in Tauri's self-only script CSP.
;(() => {
  let choice
  try { choice = window.localStorage.getItem('ghost.appearance') } catch { /* session only */ }
  const light = choice === 'light' || (choice === 'system' && window.matchMedia('(prefers-color-scheme: light)').matches)
  document.documentElement.dataset.theme = light ? 'light' : 'dark'
  document.querySelector('meta[name="theme-color"]').content = light ? '#ffffff' : '#121212'
})()
