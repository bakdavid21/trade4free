import { icon } from './icons';
import { parseColor, rgba, toHex, store } from '../util';

type Child = Node | string | null | undefined | false;
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Record<string, any> | null, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) for (const k in attrs) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in el && k !== 'list') (el as any)[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c) el.append(c);
  return el;
}
export const ic = (name: string, size?: number) => h('span', { class: 'icw', html: icon(name, size) });

// ------------------------------------------------------------------ popups
let openPopups: { el: HTMLElement; close: () => void }[] = [];
export function closePopups() { for (const p of [...openPopups]) p.close(); }

export function popup(anchor: HTMLElement | { x: number; y: number }, content: HTMLElement, opts: { side?: 'bottom' | 'right'; keep?: boolean; onClose?: () => void } = {}): () => void {
  if (!opts.keep) closePopups();
  const el = h('div', { class: 'popup' }, content);
  document.body.append(el);
  const r = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y };
  let x = opts.side === 'right' ? r.right + 4 : r.left, y = opts.side === 'right' ? r.top : r.bottom + 4;
  const w = el.offsetWidth, ht = el.offsetHeight;
  if (x + w > innerWidth - 6) x = Math.max(6, opts.side === 'right' ? r.left - w - 4 : innerWidth - w - 6);
  if (y + ht > innerHeight - 6) y = Math.max(6, opts.side === 'right' ? innerHeight - ht - 6 : r.top - ht - 4 > 6 ? r.top - ht - 4 : innerHeight - ht - 6);
  el.style.left = x + 'px'; el.style.top = y + 'px';
  const entry = { el, close };
  function close() {
    if (!el.isConnected) return;
    // close popups opened on top of this one first
    const k = openPopups.indexOf(entry);
    for (const p of openPopups.slice(k + 1)) p.close();
    el.remove(); openPopups = openPopups.filter((p) => p !== entry);
    document.removeEventListener('pointerdown', onDoc, true); document.removeEventListener('keydown', onKey, true);
    opts.onClose?.();
  }
  function onDoc(e: Event) {
    const t = e.target as Node, k = openPopups.indexOf(entry);
    if (el.contains(t) || openPopups.slice(k + 1).some((p) => p.el.contains(t))) return;
    close();
  }
  function onKey(e: KeyboardEvent) { if (e.key === 'Escape' && openPopups[openPopups.length - 1] === entry) { e.stopPropagation(); close(); } }
  setTimeout(() => { document.addEventListener('pointerdown', onDoc, true); document.addEventListener('keydown', onKey, true); }, 0);
  openPopups.push(entry);
  return close;
}

export interface MenuItem { label?: string; icon?: string; hint?: string; checked?: boolean; danger?: boolean; sep?: boolean; title?: string; disabled?: boolean; onClick?: () => void; keep?: boolean; right?: HTMLElement }
export function menu(anchor: HTMLElement | { x: number; y: number }, items: (MenuItem | null | false)[], opts: { side?: 'bottom' | 'right'; keep?: boolean } = {}): () => void {
  const box = h('div', { class: 'menu' });
  const close = popup(anchor, box, opts);
  for (const it of items) {
    if (!it) continue;
    if (it.sep) { box.append(h('div', { class: 'menu-sep' })); continue; }
    if (it.title) { box.append(h('div', { class: 'menu-title' }, it.title)); continue; }
    box.append(h('button', { class: 'menu-item' + (it.danger ? ' danger' : '') + (it.checked ? ' checked' : ''), disabled: it.disabled, onclick: () => { if (!it.keep) close(); it.onClick?.(); } },
      h('span', { class: 'menu-ic', html: it.checked ? icon('check', 16) : it.icon ? icon(it.icon, 16) : '' }), h('span', { class: 'menu-label' }, it.label || ''), it.hint ? h('span', { class: 'menu-hint' }, it.hint) : null, it.right || null));
  }
  // re-clamp now that content exists
  const el = box.parentElement!, r = el.getBoundingClientRect();
  if (r.bottom > innerHeight - 6) el.style.top = Math.max(6, innerHeight - r.height - 6) + 'px';
  if (r.right > innerWidth - 6) el.style.left = Math.max(6, innerWidth - r.width - 6) + 'px';
  return close;
}

// ------------------------------------------------------------------ dialogs
export interface DialogButton { label: string; primary?: boolean; danger?: boolean; left?: boolean; onClick?: () => void | boolean }
export function dialog(title: string, body: HTMLElement, buttons: DialogButton[] = [], opts: { width?: number; onClose?: () => void } = {}): { close: () => void; el: HTMLElement } {
  closePopups();
  const close = () => { if (!back.isConnected) return; back.remove(); document.removeEventListener('keydown', onKey, true); opts.onClose?.(); };
  const onKey = (e: KeyboardEvent) => {
    if (document.querySelector('.popup')) return;
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    if (e.key === 'Enter' && !(e.target instanceof HTMLTextAreaElement)) { const p = buttons.find((b) => b.primary); if (p && back === document.querySelector('.dlg-back:last-of-type')) { e.preventDefault(); if (p.onClick?.() !== false) close(); } }
  };
  const foot = h('div', { class: 'dlg-foot' });
  for (const b of buttons) foot.append(h('button', { class: 'btn' + (b.primary ? ' primary' : '') + (b.danger ? ' danger' : '') + (b.left ? ' lead' : ''), onclick: () => { if (b.onClick?.() !== false) close(); } }, b.label));
  const win = h('div', { class: 'dlg', style: { width: (opts.width || 420) + 'px' } },
    h('div', { class: 'dlg-head' }, h('span', null, title), h('button', { class: 'ibtn', onclick: close, html: icon('x') })),
    h('div', { class: 'dlg-body' }, body), buttons.length ? foot : null);
  const back = h('div', { class: 'dlg-back', onpointerdown: (e: Event) => { if (e.target === back) close(); } }, win);
  document.body.append(back);
  document.addEventListener('keydown', onKey, true);
  // drag by header
  const head = win.firstChild as HTMLElement;
  head.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('button')) return;
    const r = win.getBoundingClientRect(), ox = e.clientX - r.left, oy = e.clientY - r.top;
    win.style.position = 'fixed'; win.style.margin = '0'; win.style.left = r.left + 'px'; win.style.top = r.top + 'px';
    const mv = (ev: PointerEvent) => { win.style.left = Math.max(0, Math.min(innerWidth - 80, ev.clientX - ox)) + 'px'; win.style.top = Math.max(0, Math.min(innerHeight - 40, ev.clientY - oy)) + 'px'; };
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
  });
  setTimeout(() => (win.querySelector('input,textarea,select') as HTMLElement | null)?.focus(), 30);
  return { close, el: win };
}

export function promptText(title: string, value = '', opts: { multiline?: boolean; label?: string; placeholder?: string } = {}): Promise<string | null> {
  return new Promise((res) => {
    let done = false;
    const input = opts.multiline ? h('textarea', { class: 'inp', rows: 5, value }) : h('input', { class: 'inp', value, placeholder: opts.placeholder || '' });
    dialog(title, h('div', { class: 'form' }, opts.label ? h('label', { class: 'f-label wide' }, opts.label) : null, h('div', { class: 'wide' }, input)),
      [{ label: 'Cancel' }, { label: 'OK', primary: true, onClick: () => { done = true; res(input.value); } }], { width: 380, onClose: () => { if (!done) res(null); } });
    setTimeout(() => { input.focus(); input.select(); }, 40);
    if (opts.multiline) input.addEventListener('keydown', (e: any) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { done = true; res(input.value); (document.querySelector('.dlg-back:last-of-type') as HTMLElement)?.remove(); } });
  });
}

export function confirmBox(title: string, text: string, okLabel = 'OK'): Promise<boolean> {
  return new Promise((res) => { let ok = false; dialog(title, h('div', { class: 'dlg-text' }, text), [{ label: 'Cancel' }, { label: okLabel, primary: true, onClick: () => { ok = true; res(true); } }], { width: 380, onClose: () => { if (!ok) res(false); } }); });
}

let toastBox: HTMLElement | null = null;
export function toast(msg: string, kind: 'info' | 'alert' | 'error' = 'info', ms = 3500, onClick?: () => void) {
  if (!toastBox) { toastBox = h('div', { class: 'toasts' }); document.body.append(toastBox); }
  const t = h('div', { class: 'toast ' + kind }, msg);
  if (onClick) { t.style.cursor = 'pointer'; t.addEventListener('click', () => { onClick(); t.remove(); }); }
  toastBox.append(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, ms);
}

// ------------------------------------------------------------------ colour picker
function hsl(hh: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l), f = (n: number) => { const k = (n + hh / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return rgba(f(0) * 255, f(8) * 255, f(4) * 255);
}
const PALETTE: string[] = (() => {
  const out: string[] = [];
  for (let i = 0; i < 10; i++) out.push(hsl(0, 0, 1 - i / 9));
  for (const l of [0.82, 0.7, 0.58, 0.46, 0.34, 0.22]) for (const hue of [0, 24, 45, 90, 150, 172, 200, 216, 265, 320]) out.push(hsl(hue, 0.82, l));
  return out;
})();

export function colorPicker(anchor: HTMLElement, value: string, onChange: (c: string) => void) {
  let [r, g, b, a] = parseColor(value);
  const recent: string[] = store.get('recentColors', []);
  const emit = () => { const c = rgba(r, g, b, a); hex.value = toHex(c); prev.style.background = c; onChange(c); };
  const pick = (c: string) => { const p = parseColor(c); r = p[0]; g = p[1]; b = p[2]; emit(); remember(); };
  const remember = () => { const c = rgba(r, g, b, 1); const list = [c, ...recent.filter((x) => x !== c)].slice(0, 10); recent.length = 0; recent.push(...list); store.set('recentColors', list); };
  const grid = h('div', { class: 'cp-grid' }, PALETTE.map((c) => h('button', { class: 'cp-sw', style: { background: c }, title: c, onclick: () => pick(c) })));
  const hex = h('input', { class: 'inp cp-hex', value: toHex(value), onchange: () => { if (/^#?[0-9a-f]{3,8}$/i.test(hex.value.trim())) pick(hex.value.trim()[0] === '#' ? hex.value.trim() : '#' + hex.value.trim()); } });
  const native = h('input', { type: 'color', class: 'cp-native', value: toHex(value), oninput: () => { const p = parseColor(native.value); r = p[0]; g = p[1]; b = p[2]; emit(); }, onchange: remember });
  const alpha = h('input', { type: 'range', min: 0, max: 100, value: Math.round(a * 100), class: 'cp-alpha', oninput: () => { a = +alpha.value / 100; pct.textContent = alpha.value + '%'; emit(); } });
  const pct = h('span', { class: 'cp-pct' }, Math.round(a * 100) + '%');
  const prev = h('span', { class: 'cp-prev', style: { background: value } });
  popup(anchor, h('div', { class: 'cp' }, grid,
    recent.length ? h('div', { class: 'cp-grid cp-recent' }, recent.map((c) => h('button', { class: 'cp-sw', style: { background: c }, onclick: () => pick(c) }))) : null,
    h('div', { class: 'cp-row' }, h('span', { class: 'cp-chk' }, prev), hex, h('label', { class: 'cp-custom', title: 'Custom colour' }, native, h('span', { html: icon('plus', 16) }))),
    h('div', { class: 'cp-row' }, h('span', { class: 'cp-lbl' }, 'Opacity'), alpha, pct)), { keep: true });
}
export function colorButton(value: string, onChange: (c: string) => void, title = ''): HTMLElement {
  const sw = h('span', { class: 'sw-in', style: { background: value } });
  const btn: HTMLElement = h('button', { class: 'sw', title, onclick: () => colorPicker(btn, value, (c) => { value = c; sw.style.background = c; onChange(c); }) }, sw);
  return btn;
}

// ------------------------------------------------------------------ forms
export interface FormField { key: string; label: string; type: string; options?: (string | [any, string])[]; min?: number; max?: number; step?: number; hint?: string; /** 'symbol' fields: opens a picker and reports the choice; `auto` is shown while nothing is chosen. */ pick?: (done: (v: string) => void) => void; auto?: string }
const DASH_OPTS: [number, string][] = [[0, 'Solid'], [1, 'Dashed'], [2, 'Dotted']];

export function form(fields: FormField[], values: Record<string, any>, onChange: (key: string, value: any) => void): HTMLElement {
  const root = h('div', { class: 'form' });
  const set = (k: string, v: any) => { values[k] = v; onChange(k, v); };
  for (const f of fields) {
    const v = values[f.key];
    if (f.type === 'section') { root.append(h('div', { class: 'f-section wide' }, f.label)); continue; }
    if (f.type === 'bool') { root.append(h('label', { class: 'f-check wide' }, h('input', { type: 'checkbox', checked: !!v, onchange: (e: any) => set(f.key, e.target.checked) }), h('span', null, f.label))); continue; }
    let ctl: HTMLElement;
    switch (f.type) {
      case 'color': ctl = colorButton(v || '#888888', (c) => set(f.key, c)); break;
      case 'int': case 'float': case 'number':
        ctl = h('input', { class: 'inp num', type: 'number', value: v, min: f.min, max: f.max, step: f.step ?? (f.type === 'int' ? 1 : 'any'), oninput: (e: any) => { let n = parseFloat(e.target.value); if (isNaN(n)) return; if (f.type === 'int') n = Math.round(n); if (f.min != null && n < f.min) return; if (f.max != null && n > f.max) n = f.max; set(f.key, n); } }); break;
      case 'width': ctl = h('select', { class: 'inp', onchange: (e: any) => set(f.key, +e.target.value) }, [1, 2, 3, 4, 5, 6].map((n) => h('option', { value: n, selected: n === v }, n + ' px'))); break;
      case 'dash': ctl = h('select', { class: 'inp', onchange: (e: any) => set(f.key, +e.target.value) }, DASH_OPTS.map(([n, l]) => h('option', { value: n, selected: n === (v || 0) }, l))); break;
      case 'select': case 'source':
        ctl = h('select', { class: 'inp', onchange: (e: any) => { const o = (f.options || [])[e.target.selectedIndex]; set(f.key, Array.isArray(o) ? o[0] : o); } }, (f.options || []).map((o) => { const val = Array.isArray(o) ? o[0] : o, lab = Array.isArray(o) ? o[1] : o; return h('option', { selected: val === v }, lab); })); break;
      case 'textarea': ctl = h('textarea', { class: 'inp', rows: 3, value: v ?? '', oninput: (e: any) => set(f.key, e.target.value) }); break;
      case 'time': ctl = h('input', { class: 'inp num', type: 'time', value: v ?? '00:00', onchange: (e: any) => set(f.key, e.target.value || '00:00') }); break;
      case 'symbol': {
        const label = h('span'), clear: HTMLElement = h('button', { class: 'ibtn', title: 'Back to automatic', html: icon('x', 14), onclick: () => { set(f.key, ''); show(); } });
        const show = () => { const cur = values[f.key]; label.textContent = cur || (f.auto ? `Auto (${f.auto})` : 'Choose…'); clear.classList.toggle('hidden', !cur); };
        show();
        ctl = h('div', { class: 'f-sym' }, h('button', { class: 'btn small', title: 'Choose the symbol to compare with', onclick: () => f.pick?.((s) => { set(f.key, s); show(); }) }, label), clear);
        break;
      }
      case 'levels': ctl = levelsEditor(v || [], () => set(f.key, values[f.key])); root.append(h('div', { class: 'f-section wide' }, f.label), h('div', { class: 'wide' }, ctl)); continue;
      default: ctl = h('input', { class: 'inp', value: v ?? '', oninput: (e: any) => set(f.key, e.target.value) });
    }
    root.append(h('label', { class: 'f-label' }, f.label), h('div', { class: 'f-ctl' }, ctl));
  }
  return root;
}

function levelsEditor(levels: { v: number; color: string; on: boolean }[], changed: () => void): HTMLElement {
  const box = h('div', { class: 'levels' });
  const draw = () => {
    box.replaceChildren();
    levels.forEach((l, i) => box.append(h('div', { class: 'level' },
      h('input', { type: 'checkbox', checked: l.on, onchange: (e: any) => { l.on = e.target.checked; changed(); } }),
      h('input', { class: 'inp num', type: 'number', step: 'any', value: l.v, oninput: (e: any) => { const n = parseFloat(e.target.value); if (!isNaN(n)) { l.v = n; changed(); } } }),
      colorButton(l.color, (c) => { l.color = c; changed(); }),
      h('button', { class: 'ibtn', title: 'Remove', html: icon('x', 14), onclick: () => { levels.splice(i, 1); changed(); draw(); } }))));
    box.append(h('button', { class: 'btn small', onclick: () => { levels.push({ v: 1, color: '#8a93a6', on: true }); changed(); draw(); } }, '+ Add level'));
  };
  draw();
  return box;
}
