// Parts of this file (listElements: roles, accessible names, the on-screen test) are adapted from
// web-agent-testers, plugins/web-agent-testers/scripts/page.js:
//   https://github.com/pierridotite/web-agent-testers
//
// MIT License
//
// Copyright (c) 2026 Pierre Raffalli
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.
//
// Changes and the rest of the file: Copyright (c) 2026 agent-testers contributors, MIT.

// Functions that run inside the page under test (passed to page.evaluate). Plain JavaScript,
// no imports and no closures: Playwright sends each one to the page as source text.

/**
 * What a person can see on the screen now, numbered in page order: the controls they can use
 * and the texts they can read. Elements that are off the screen or covered by another element
 * are left out. The listed elements are kept in window.__at.els so that a command can name one
 * by its number, and so that a locator can be checked against the element the agent chose.
 */
export function listElements(max) {
  const CONTROL =
    'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],' +
    '[role=radio],[role=tab],[role=switch],[role=menuitem],[role=option],[role=combobox],[contenteditable=""],[contenteditable=true]';
  const TEXT =
    'h1,h2,h3,h4,h5,h6,p,li,td,th,dt,dd,label,legend,figcaption,blockquote,output,[role=alert],[role=status],span,div,strong,em,small,b,img[alt]';
  const clean = (s) => (s || '').replace(/[\u200b\u00ad]/g, '').replace(/\s+/g, ' ').trim();
  const short = (s) => (s.length > 120 ? s.slice(0, 117) + '...' : s);

  const roleOf = (el) => {
    const explicit = el.getAttribute('role');
    if (explicit) return explicit.split(/\s+/)[0];
    const tag = el.tagName;
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    if (tag === 'A') return 'link';
    if (tag === 'BUTTON' || tag === 'SUMMARY') return 'button';
    if (tag === 'SELECT') return el.multiple || el.size > 1 ? 'listbox' : 'combobox';
    if (tag === 'TEXTAREA') return 'textbox';
    if (/^H[1-6]$/.test(tag)) return 'heading';
    if (tag === 'IMG') return 'img';
    if (tag === 'INPUT') {
      if (/^(button|submit|reset|image|file)$/.test(type)) return 'button';
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (type === 'range') return 'slider';
      if (type === 'number') return 'spinbutton';
      if (type === 'search') return 'searchbox';
      if (type === 'password') return 'password';
      return 'textbox';
    }
    if (el.isContentEditable) return 'textbox';
    return '';
  };
  const labelOf = (el) => (el.labels && el.labels.length ? clean(el.labels[0].innerText) : '');
  const nameOf = (el) => {
    const by = el.getAttribute('aria-labelledby');
    if (by) {
      const t = clean(by.split(/\s+/).map((id) => document.getElementById(id)).filter(Boolean).map((n) => n.textContent).join(' '));
      if (t) return t;
    }
    const own = clean(el.getAttribute('aria-label') || el.getAttribute('alt'));
    if (own) return own;
    if (el.tagName === 'INPUT' && /^(button|submit|reset)$/.test(el.type)) return clean(el.value) || (el.type === 'submit' ? 'Submit' : '');
    const label = labelOf(el);
    if (label) return label;
    if (!/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) {
      const t = clean(el.innerText);
      if (t) return t;
    }
    return clean(el.getAttribute('title') || el.getAttribute('placeholder'));
  };
  const ownText = (el) => el.tagName === 'IMG' || Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim());

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  // On the screen and on top: its centre, or a point left or right of it, is not covered
  const shownBox = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return null;
    const cy = r.top + r.height / 2;
    if (cy < 0 || cy > vh || r.right < 0 || r.left > vw) return null;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || (Number(s.opacity) === 0 && !/^(checkbox|radio|file)$/.test(el.type || ''))) return null;
    for (const fx of [0.5, 0.2, 0.8]) {
      const x = Math.min(vw - 1, Math.max(0, r.left + r.width * fx));
      const top = document.elementFromPoint(x, cy);
      if (top && (top === el || el.contains(top) || (el.labels && Array.from(el.labels).some((l) => l.contains(top))))) return r;
    }
    return null;
  };

  const items = [];
  const els = [];
  let more = false;
  for (const el of document.querySelectorAll(CONTROL + ',' + TEXT)) {
    const control = el.matches(CONTROL);
    if (!control) {
      if (!ownText(el) || el.closest(CONTROL)) continue;
    }
    const box = shownBox(el);
    if (!box) continue;
    if (items.length >= max) {
      more = true;
      break;
    }
    const role = roleOf(el);
    const item = { n: items.length + 1, control, role: control ? role || 'control' : role === 'heading' || role === 'img' ? role : 'text' };
    item.name = short(control || role === 'img' ? nameOf(el) : clean(el.innerText));
    if (role === 'heading') item.level = Number(el.tagName[1]) || undefined;
    if (control) {
      const flags = [];
      const placeholder = clean(el.getAttribute('placeholder'));
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) {
        if (!labelOf(el) && !el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby')) {
          flags.push(placeholder ? 'no label: only a placeholder' : 'no label');
        }
        if (el.type === 'checkbox' || el.type === 'radio') flags.push(el.checked ? 'checked' : 'not checked');
        else if (el.tagName === 'SELECT') item.value = clean(el.selectedOptions[0] ? el.selectedOptions[0].textContent : '');
        else if (el.type !== 'password' && el.value) item.value = short(el.value);
      } else if (!item.name) flags.push('no name');
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') flags.push('disabled');
      if ((box.width < 24 || box.height < 24) && !(el.tagName === 'A' && getComputedStyle(el).display === 'inline')) {
        flags.push(`small target ${Math.round(box.width)}x${Math.round(box.height)}`);
      }
      if (flags.length) item.flags = flags;
    }
    items.push(item);
    els.push(el);
  }
  window.__at = { els };
  const scroller = document.scrollingElement || document.documentElement;
  return {
    items,
    more,
    scrollY: Math.round(scroller.scrollTop),
    scrollMax: Math.max(0, Math.round(scroller.scrollHeight - vh)),
    wide: scroller.scrollWidth > vw + 1,
    frames: document.querySelectorAll('iframe').length,
  };
}

/** What a locator for element n can be built from: its test id, role, name, label, placeholder, text. */
export function describeElement(n) {
  const el = window.__at && window.__at.els[n - 1];
  if (!el || !el.isConnected) return null;
  const clean = (s) => (s || '').replace(/[\u200b\u00ad]/g, '').replace(/\s+/g, ' ').trim();
  const cssPath = (node) => {
    const parts = [];
    for (let e = node; e && e.nodeType === 1 && e !== document.documentElement; e = e.parentElement) {
      if (e.id && /^[A-Za-z][\w-]*$/.test(e.id) && document.querySelectorAll('#' + e.id).length === 1) {
        parts.unshift('#' + e.id);
        break;
      }
      const same = e.parentElement ? Array.from(e.parentElement.children).filter((c) => c.tagName === e.tagName) : [];
      parts.unshift(e.tagName.toLowerCase() + (same.length > 1 ? `:nth-of-type(${same.indexOf(e) + 1})` : ''));
    }
    return parts.join(' > ');
  };
  return {
    tag: el.tagName.toLowerCase(),
    testid: el.getAttribute('data-testid') || '',
    label: el.labels && el.labels.length ? clean(el.labels[0].innerText) : clean(el.getAttribute('aria-label')),
    placeholder: clean(el.getAttribute('placeholder')),
    text: clean(el.innerText || el.textContent),
    alt: clean(el.getAttribute('alt')),
    id: el.id && /^[A-Za-z][\w-]*$/.test(el.id) ? el.id : '',
    css: cssPath(el),
  };
}

/** Whether a node is element n of the last list. */
export function isListed(node, n) {
  return !!window.__at && window.__at.els[n - 1] === node;
}

/** Draws a ring around element n for the screenshot taken before acting on it. */
export function ring({ n, on }) {
  const el = window.__at && window.__at.els[n - 1];
  if (!el) return;
  if (on) {
    el.dataset.atOutline = el.style.outline;
    el.style.outline = '3px solid #16a34a';
    el.style.outlineOffset = '2px';
  } else {
    el.style.outline = el.dataset.atOutline || '';
    el.style.outlineOffset = '';
    delete el.dataset.atOutline;
  }
}

/**
 * Resolves once the page has stopped changing: no DOM change for quietMs, or after maxMs.
 * The same wait runs during exploration and in the compiled test, so that both act on a
 * screen that has settled (banners that slide in, lists that load late).
 */
export function quiet({ quietMs, maxMs }) {
  return new Promise((done) => {
    const start = performance.now();
    let last = start;
    const observer = new MutationObserver(() => (last = performance.now()));
    observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    const tick = () => {
      const now = performance.now();
      if (now - last >= quietMs || now - start >= maxMs) {
        observer.disconnect();
        done(Math.round(now - start));
      } else setTimeout(tick, 50);
    };
    setTimeout(tick, 50);
  });
}

/**
 * The boxes around element n, nearest first, each with the CSS that names its kind (tag and
 * classes) and the short texts inside it: a locator can then say "the Rent button in the card
 * that says Cargo bike" instead of "the second Rent button".
 */
export function containers(n) {
  const el = window.__at && window.__at.els[n - 1];
  if (!el) return [];
  const clean = (s) => (s || '').replace(/[\u200b\u00ad]/g, '').replace(/\s+/g, ' ').trim();
  const out = [];
  for (let a = el.parentElement; a && a !== document.body && out.length < 6; a = a.parentElement) {
    const tag = a.tagName.toLowerCase();
    const classes = Array.from(a.classList).filter((c) => /^[A-Za-z][\w-]*$/.test(c) && !/\d{3,}/.test(c));
    const css = [...classes.map((c) => `${tag}.${c}`), tag];
    const texts = [];
    for (const t of a.querySelectorAll('*')) {
      if (texts.length >= 8) break;
      if (t === el || el.contains(t) || t.contains(el)) continue;
      const own = Array.from(t.childNodes).some((x) => x.nodeType === 3 && x.textContent.trim());
      const s = clean(t.innerText);
      if (own && s && s.length <= 60 && !texts.includes(s)) texts.push(s);
    }
    texts.sort((x, y) => x.length - y.length);
    if (texts.length) out.push({ css, texts });
  }
  return out;
}
