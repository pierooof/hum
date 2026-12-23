// Runs before the first paint, so a saved theme never flashes. The CSP allows no inline scripts, hence the file.
document.documentElement.dataset.theme =
  localStorage.getItem('hum.theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
