// This script runs in the isolated research world. Recheck mutable controls at
// inspection time and again when applying an approved operation.
function readPage(maxItems, maxText) {
  const SEL = "a[href], button, input, select, textarea, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=checkbox], [role=switch], [role=radio], [role=option], [role=combobox], [role=searchbox], [role=textbox], [contenteditable=''], [contenteditable='true']";
  const PRIVATE = /cc-|password|one-time-code/i;
  const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  const cut = (s, n) => s.length > n ? `${s.slice(0, n - 1)}…` : s;
  const textOf = (el) => clean(el.innerText ?? el.textContent);
  const kindOf = (el) => {
    const tag = el.tagName;
    const role = String(el.getAttribute("role") || "").toLowerCase();
    const type = String(el.type || "").toLowerCase();
    if (tag === "A" || role === "link")
      return "link";
    if (tag === "SELECT")
      return "list";
    if (tag === "TEXTAREA")
      return "text box";
    if (tag === "INPUT") {
      if (type === "hidden" || type === "color")
        return null;
      if (type === "submit" || type === "button" || type === "reset" || type === "image")
        return "button";
      if (type === "search")
        return "search box";
      if (type === "password")
        return "password box";
      if (type === "checkbox")
        return "checkbox";
      if (type === "radio")
        return "choice";
      if (type === "range")
        return "slider";
      if (type === "file")
        return "file box";
      return "text box";
    }
    if (tag === "BUTTON" || tag === "SUMMARY" || role === "button")
      return "button";
    if (role === "searchbox")
      return "search box";
    if (role === "textbox" || role === "combobox" || el.isContentEditable)
      return "text box";
    if (role === "checkbox" || role === "menuitemcheckbox")
      return "checkbox";
    if (role === "switch")
      return "switch";
    if (role === "radio" || role === "menuitemradio")
      return "choice";
    if (role === "tab")
      return "tab";
    if (role === "menuitem")
      return "menu item";
    if (role === "option")
      return "option";
    return null;
  };
  const labelOf = (el) => {
    const aria = clean(el.getAttribute("aria-label"));
    if (aria)
      return aria;
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const t = clean(String(by).split(/\s+/).map((id) => document.getElementById(id)?.innerText ?? "").join(" "));
      if (t)
        return t;
    }
    const tag = el.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") {
      if (/^(submit|button|reset)$/.test(el.type) && el.value)
        return clean(el.value);
      if (el.type === "image" && el.alt)
        return clean(el.alt);
      const l = el.labels && el.labels.length ? textOf(el.labels[0]) : "";
      if (l || el.placeholder || el.title)
        return l || clean(el.placeholder || el.title);
      const name = String(el.getAttribute("name") || "");
      return /^[a-z][a-z_-]{3,}$/i.test(name) ? name.replace(/[_-]+/g, " ") : "";
    }
    const t = textOf(el);
    if (t)
      return t;
    const img = el.querySelector ? el.querySelector("img[alt]") : null;
    if (img && clean(img.alt))
      return clean(img.alt);
    return clean(el.title || "");
  };
  const shown = (el) => {
    if (el.checkVisibility && !el.checkVisibility({ checkVisibilityCSS: true }))
      return false;
    if (el.closest("[aria-hidden='true'], [inert]"))
      return false;
    const r = el.getBoundingClientRect();
    return r.width >= 1 && r.height >= 1;
  };
  const seen = new Set;
  const found = [];
  let i = 0;
  for (const el of document.querySelectorAll(SEL)) {
    i++;
    const kind = kindOf(el);
    if (!kind || el.disabled === true || el.getAttribute("aria-disabled") === "true" || !shown(el))
      continue;
    const outer = el.parentElement ? el.parentElement.closest(SEL) : null;
    if (outer && seen.has(outer) && (kindOf(outer) === "link" || kindOf(outer) === "button"))
      continue;
    seen.add(el);
    const item = { kind, label: cut(labelOf(el), 90) };
    if (kind === "link" && el.href)
      item.href = String(el.href);
    if (kind === "text box" || kind === "search box") {
      if (!PRIVATE.test(String(el.autocomplete || "")))
        item.value = cut(el.isContentEditable ? textOf(el) : clean(el.value), 80);
    }
    if (kind === "list" && el.tagName === "SELECT") {
      const o = el.selectedOptions ? el.selectedOptions[0] : null;
      item.value = o ? cut(clean(o.label || o.text), 60) : "";
      item.options = [...el.options].slice(0, 8).map((x) => cut(clean(x.label || x.text), 40)).filter(Boolean);
    }
    if (kind === "slider")
      item.value = clean(el.value);
    if (kind === "checkbox" || kind === "switch" || kind === "choice")
      item.on = el.tagName === "INPUT" ? !!el.checked : el.getAttribute("aria-checked") === "true";
    if (kind === "tab" || kind === "option")
      item.on = el.getAttribute("aria-selected") === "true";
    if (el.form && (el.tagName === "BUTTON" && el.type === "submit" || el.tagName === "INPUT" && (el.type === "submit" || el.type === "image")))
      item.submits = true;
    const r = el.getBoundingClientRect();
    const d = r.bottom < 0 ? -r.bottom * 1.5 : r.top > innerHeight ? r.top - innerHeight : 0;
    found.push({ el, item, d, i });
  }
  const kept = found.slice().sort((a, b) => a.d - b.d || a.i - b.i).slice(0, maxItems).sort((a, b) => a.i - b.i);
  const fingerprint = el => JSON.stringify([
    kindOf(el), labelOf(el), el.href, el.form?.action, el.form?.method, el.formAction,
    el.type, el.name, el.autocomplete, el.disabled, el.getAttribute("aria-disabled"),
    el.tagName === "SELECT" ? Array.from(el.options, o => [o.label, o.value]) : null,
  ]);
  const keys = kept.map(({ el }) => fingerprint(el));
  globalThis.__agentBrowser = {
    els: kept.map((x) => x.el), items: kept.map((x) => x.item),
    unchanged: (i, el) => keys[i] === fingerprint(el) && shown(el),
  };
  const body = document.body;
  const all = body ? String(body.innerText || "") : "";
  const main = document.querySelector("main, [role=main], article");
  const mt = main ? String(main.innerText || "") : "";
  const text = (mt.length >= Math.max(400, all.length / 3) ? mt : all).replace(/ /g, " ").replace(/[ \t\f\v]+/g, " ").replace(/ *\n */g, `
`).replace(/\n{3,}/g, `

`).trim();
  const se = document.scrollingElement || document.documentElement;
  return {
    title: clean(document.title),
    url: String(location.href),
    pdf: document.contentType === "application/pdf",
    text: text.slice(0, maxText + 2000),
    textLength: text.length,
    items: kept.map((x) => x.item),
    more: found.length - kept.length,
    at: { y: Math.round(scrollY), height: Math.round(se ? se.scrollHeight : 0), view: Math.round(innerHeight) }
  };
}
function inspectRef(ref) {
  const st = globalThis.__agentBrowser;
  const el = st && st.els ? st.els[ref - 1] : null;
  if (!el)
    return null;
  return { item: st.items[ref - 1], connected: !!el.isConnected && st.unchanged(ref - 1, el), select: el.tagName === "SELECT", password: el.type === "password" || /cc-|password|one-time-code/i.test(String(el.autocomplete || "")) };
}
function pointAt(ref) {
  const st = globalThis.__agentBrowser;
  const el = st && st.els ? st.els[ref - 1] : null;
  if (!el)
    return { error: "missing" };
  if (!el.isConnected)
    return { error: "gone" };
  el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  const r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1)
    return { error: "hidden" };
  const spots = [[0.5, 0.5], [0.3, 0.5], [0.7, 0.5], [0.5, 0.3], [0.5, 0.7], [0.15, 0.5], [0.85, 0.5]];
  let blocker = null;
  for (const [fx, fy] of spots) {
    const x = r.left + r.width * fx;
    const y = r.top + r.height * fy;
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight)
      continue;
    const hit = document.elementFromPoint(x, y);
    if (!hit)
      continue;
    if (hit === el || el.contains(hit) || hit.contains(el) || hit.tagName === "LABEL" && hit.control === el)
      return { x: Math.round(x), y: Math.round(y) };
    blocker = blocker || hit;
  }
  const by = blocker ? String(blocker.innerText || blocker.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim().slice(0, 60) : "";
  return { error: "covered", by };
}
function selectRef(ref) {
  const st = globalThis.__agentBrowser;
  const el = st && st.els ? st.els[ref - 1] : null;
  if (!el || !el.isConnected)
    return false;
  const active = () => document.activeElement === el || el.contains(document.activeElement);
  if (!active())
    el.focus();
  if (typeof el.select === "function")
    el.select();
  else if (el.isContentEditable) {
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }
  return active();
}
function pickRef(ref, want) {
  const st = globalThis.__agentBrowser;
  const el = st && st.els ? st.els[ref - 1] : null;
  if (!el || !el.isConnected)
    return { error: "gone" };
  const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  const w = norm(want);
  const opts = [...el.options];
  const o = opts.find((x) => norm(x.label || x.text) === w) || opts.find((x) => norm(x.label || x.text).includes(w)) || opts.find((x) => norm(x.value) === w);
  if (!o)
    return { error: "no-option", options: opts.slice(0, 12).map((x) => String(x.label || x.text).trim()) };
  el.value = o.value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return { picked: String(o.label || o.text).trim() };
}
