// The Appearance picked in Settings, set before the window's first paint so it never flashes the other theme. Kept in
// the window's own storage (src/renderer/src/main.tsx writes it); the window runs only its own files, so it's a file.
try {
  var t = localStorage.getItem("brokerage-theme");
  if (t === "light" || t === "dark" || t === "system") document.documentElement.dataset.theme = t;
} catch (e) {}
