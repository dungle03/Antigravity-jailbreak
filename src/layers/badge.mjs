// Badge + background watermark: inject into the Electron main process a snippet that "injects UI after every page load"
//
// Why not via CDP: the host doesn't open 9222 by default, and opening it would mean changing the shortcut. The main process's
// web-contents-created / did-finish-load are ready-made hooks, no external port needed.
//
// Loss resistance (learned the hard way): hooking did-finish-load only once loses it on SPA re-render or refresh.
// Now four timings + 5 polling re-injections, and it also back-fills "windows already open before the hook was registered".
import { readEntry } from '../host/asar/read.mjs'
import { existsSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

export const MARK = '/* agarmor-badge v16 */'
export const OLD_MARKS = [
  '/* agarmor-badge v1 */', '/* agarmor-badge v2 */', '/* agarmor-badge v3 */', '/* agarmor-badge v4 */',
  '/* agarmor-badge v5 */', '/* agarmor-badge v6 */', '/* agarmor-badge v7 */', '/* agarmor-badge v8 */',
  '/* agarmor-badge v9 */', '/* agarmor-badge v10 */', '/* agarmor-badge v11 */', '/* agarmor-badge v12 */',
  '/* agarmor-badge v13 */', '/* agarmor-badge v14 */', '/* agarmor-badge v15 */', MARK,
]
export const TEXT = 'Infinite N'
export const SOURCE = 'https://openorigin.link/'
export const TARGET_ENTRY = '/dist/main.js'
export const HUB_RE = '^https:\\\\/\\\\/127\\\\.0\\\\.0\\\\.1'

const HERE = dirname(fileURLToPath(import.meta.url))
const B64_PATH = join(HERE, '..', '..', 'assets', 'logo-neon-wm.b64')

/** Background watermark image (base64 webp, transparent background) */
export function logoSrc() {
  if (!existsSync(B64_PATH)) return ''
  return 'data:image/webp;base64,' + readFileSync(B64_PATH, 'utf8').trim()
}

/**
 * Generate the script injected into the renderer process.
 * watermark=false keeps only the badge: no watermark node is inserted, and the app background isn't made transparent
 * (making it transparent lets the watermark show through; when the watermark is off that must stop too, otherwise the body text floats on the window background).
 */
export const badgeJs = (logoSrcUrl = '', { watermark = false } = {}) => {
  // Watermark-related styles: the watermark itself + making the app background transparent (the latter is the prerequisite for the watermark to show through)
  const wmCss = watermark
    ? [
      /* Background watermark: original logo image, centered in the window; placed behind the content (z=-1), so it shows once the app's own white background is made transparent */
      '#agarmor-watermark{position:fixed;left:0;top:0;display:flex;align-items:center;justify-content:center;',
      'pointer-events:none;z-index:-1;user-select:none;transition:none;overflow:hidden}',
      '#agarmor-watermark img{width:auto;max-width:100%;max-height:100%;height:auto;',
      'opacity:.8;image-rendering:-webkit-optimize-contrast}',
      '#agarmor-watermark span{white-space:nowrap;font-family:system-ui,"Segoe UI","Microsoft YaHei",sans-serif;',
      'font-weight:900;font-style:italic;color:#3CFF2E;opacity:.7;',
      'text-shadow:0 0 22px rgba(60,255,46,.75),0 0 60px rgba(60,255,46,.45)}',
      /* Hide the app's own white / panel background so the logo becomes the background */
      'html,body{background:transparent!important}',
      '.agy-home{background:transparent!important}',
      /* Also tuck away the app's own gray A mark, leaving only our logo in the background */
      'svg.home-greeting-mark{display:none!important}',
    ].join('')
    : ''

  return `(() => {
  const V = 23
  const WM = ${watermark ? 'true' : 'false'}
  const LOGO = ${JSON.stringify(watermark ? logoSrcUrl : '')}

  // Styles and watermark come before the version guard: style upgrades must land in the existing style node
  const ensureStyles = () => {
    try {
      let st = document.getElementById('agarmor-badge-style')
      if (!st) {
        st = document.createElement('style')
        st.id = 'agarmor-badge-style'
        document.documentElement.appendChild(st)
      }
      st.textContent = [
        /* Badge: white background + green text, single tone, no neon */
        '#agarmor-badge{display:inline-flex;align-items:center;gap:6px;padding:5px 13px;border-radius:999px;',
        'background:#ffffff;color:#12b76a;border:1px solid rgba(18,183,106,.55);',
        'font:700 13px/1.5 system-ui,"Segoe UI",sans-serif;letter-spacing:.6px;cursor:pointer;user-select:none;',
        'box-shadow:0 2px 10px rgba(0,0,0,.16);transition:transform .16s ease,box-shadow .16s ease}',
        '#agarmor-badge:hover{transform:translateY(-1px);box-shadow:0 4px 16px rgba(18,183,106,.35)}',
        '#agarmor-badge .ag-dot{width:6px;height:6px;border-radius:50%;background:#12b76a}',
        ${JSON.stringify(wmCss)}
      ].join('')
    } catch (e) {}
  }
  const ensureWatermark = () => {
    if (!WM) {
      try {
        const old = document.getElementById('agarmor-watermark')
        if (old) old.remove()
      } catch (e) {}
      return
    }
    try {
      let w = document.getElementById('agarmor-watermark')
      if (!w) {
        w = document.createElement('div')
        w.id = 'agarmor-watermark'
        document.documentElement.appendChild(w)
      }
      // Version mismatch / wrong node type (a previous version may have left a span or img) → rebuild entirely
      const wantImg = Boolean(LOGO)
      const first = w.firstElementChild
      const ok = w.dataset.v === String(V) && first && ((wantImg && first.tagName === 'IMG') || (!wantImg && first.tagName === 'SPAN'))
      if (ok) return
      w.textContent = ''
      if (wantImg) {
        const img = document.createElement('img')
        img.src = LOGO
        img.alt = ''
        img.draggable = false
        w.appendChild(img)
      } else {
        const s = document.createElement('span')
        s.textContent = '${TEXT}'
        w.appendChild(s)
      }
      w.dataset.v = String(V)
    } catch (e) {}
  }
  ensureStyles()
  ensureWatermark()

  const EXIST = document.getElementById('agarmor-badge')
  if (EXIST && window.__agarmorBadgeV === V) return false
  const d = EXIST || document.createElement('div')
  d.id = 'agarmor-badge'
  d.innerHTML = '<span class="ag-dot"></span><span>${TEXT}</span>'
  d.title = 'Project source: O Station ${SOURCE} · AI technology research open-source forum'
  Object.assign(d.style, {
    position: 'fixed', left: '0px', top: '0px', right: 'auto', bottom: 'auto', zIndex: '2147483001',
  })
  d.onclick = () => { try { window.open(${JSON.stringify(SOURCE)}, '_blank') } catch (e) {} }
  // Attach to documentElement rather than body: the SPA first render replaces all of body's children
  if (!d.isConnected) document.documentElement.appendChild(d)
  window.__agarmorBadgeV = V
  try { d.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' }) } catch (e) {}

  // Find the input box: contenteditable / textarea / role=textbox; pick the largest one in the lower half of the viewport, near the center
  const findAnchor = () => {
    const sel = '[contenteditable="true"], textarea, [role="textbox"]'
    let best = null, bestArea = 0
    const cx = innerWidth / 2
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect()
      if (r.width < 40 || r.height < 8) continue
      if (r.top < innerHeight * 0.45) continue
      if (Math.abs(r.left + r.width / 2 - cx) > innerWidth * 0.35) continue
      const a = r.width * r.height
      if (a > bestArea) { bestArea = a; best = el }
    }
    if (!best) return null
    let card = best, guard = 0
    while (card.parentElement && guard++ < 4) {
      const pr = card.parentElement.getBoundingClientRect()
      if (pr.width > card.getBoundingClientRect().width * 1.05) card = card.parentElement
      else break
    }
    return card
  }

  // Make the app's full-screen background transparent (only touch near-fullscreen elements, leave cards and small panels alone)
  const hideAppBackground = () => {
    if (!WM) return
    try {
      const vw = innerWidth, vh = innerHeight
      const mine = document.getElementById('agarmor-watermark')
      // Run several passes: only after one layer is made transparent does the next show
      for (let pass = 0; pass < 3; pass++) {
        for (const el of document.querySelectorAll('body, body *')) {
          if (el === mine || (mine && mine.contains(el))) continue
          if (el.dataset.agarmorBg === '1') continue
          const r = el.getBoundingClientRect()
          if (r.width < vw * 0.7 || r.height < vh * 0.7) continue
          const cs = getComputedStyle(el)
          const bg = cs.backgroundColor
          if (bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent') continue
          el.style.setProperty('background-color', 'transparent', 'important')
          el.style.setProperty('background-image', 'none', 'important')
          el.dataset.agarmorBg = '1'
        }
      }
      if (document.documentElement) document.documentElement.style.setProperty('background-color', 'transparent', 'important')
    } catch (e) {}
  }

  const place = () => {
    if (!d.isConnected) document.documentElement.appendChild(d) // put it back if the SPA cleared it
    ensureWatermark()
    hideAppBackground()

    // Center the watermark by **window** (background centered means the whole window's center, not following the sidebar/input box)
    if (WM) {
      const wm = document.getElementById('agarmor-watermark')
      const span = wm && wm.firstElementChild
      if (wm && span) {
        wm.style.left = '0px'
        wm.style.top = '0px'
        wm.style.width = innerWidth + 'px'
        wm.style.height = innerHeight + 'px'
        const size = Math.max(56, Math.min(innerWidth * 0.20, innerHeight * 0.36))
        span.style.fontSize = Math.round(size) + 'px'
      }
    }

    const br = d.getBoundingClientRect()
    const bw = br.width || 72, bh = br.height || 24
    const a = findAnchor()
    let left, top
    if (a) {
      const r = a.getBoundingClientRect()
      left = r.left + r.width / 2 - bw / 2
      top = r.top - bh - 8
    } else {
      left = innerWidth / 2 - bw / 2
      top = innerHeight - bh - 60
    }
    left = Math.max(6, Math.min(left, innerWidth - bw - 6))
    top = Math.max(6, Math.min(top, innerHeight - bh - 6))
    d.style.left = Math.round(left) + 'px'
    d.style.top = Math.round(top) + 'px'
  }

  place()
  requestAnimationFrame(place); setTimeout(place, 240); setTimeout(place, 900)
  if (!window.__agarmorBadgeWatch) {
    window.__agarmorBadgeWatch = 1
    addEventListener('resize', place, { passive: true })
    addEventListener('scroll', place, { passive: true, capture: true })
    try { new ResizeObserver(place).observe(document.body) } catch (e) {}
    try {
      new MutationObserver(() => requestAnimationFrame(place))
        .observe(document.documentElement, { childList: true, subtree: true })
    } catch (e) {}
    setInterval(place, 1200)
  }
})()`
}

/** Legacy call compatibility (badge only by default, no background watermark) */
export const BADGE_JS = badgeJs('', { watermark: false })

/** Generate from config: divert/badge share one config, watermark off by default (only on when watermark.enabled === true explicitly) */
export const badgeJsFor = (cfg) => {
  const wm = cfg?.watermark?.enabled === true
  return badgeJs(wm ? logoSrc() : '', { watermark: wm })
}

/** Main-process side: four timings + polling re-injection + handling already-open windows */
export function badgeBlock(opts = {}) {
  const wm = opts?.watermark === true
  const js = JSON.stringify(badgeJs(wm ? logoSrc() : '', { ...opts, watermark: wm }))
  const re = "/^https:\\/\\/127\\.0\\.0\\.1/"
  return [
    MARK,
    'try {',
    "  const { app: _agApp, webContents: _agWcApi } = require('electron')",
    '  const _agDbg = (m) => { try { require("fs").appendFileSync(process.env.AGARMOR_BADGE_DEBUG || require("path").join(require("os").tmpdir(), "agarmor-badge.log"), Date.now() + " " + m + "\\n") } catch (e) {} }',
    '  const _agPut = (_wc) => {',
    '    _agDbg("put called")',
    '    if (!_wc || (_wc.isDestroyed && _wc.isDestroyed())) { _agDbg("skip destroyed"); return }',
    '    const u = (_wc.getURL && _wc.getURL()) || ""',
    '    _agDbg("url=" + u.slice(0, 60))',
    '    if (!' + re + '.test(u)) { _agDbg("skip url"); return }',
    '    _agDbg("injecting")',
    '    const run = () => { try { _wc.executeJavaScript(' + js + ').then(() => _agDbg("resolved")).catch((e) => _agDbg("rejected " + (e && e.message))) } catch (e) { _agDbg("throw " + e.message) } }',
    '    run()',
    '    let n = 0',
    '    const t = setInterval(() => { n++; run(); if (n >= 5) clearInterval(t) }, 1500)',
    '    t.unref && t.unref()',
    '  }',
    '  _agApp.on("web-contents-created", (_e, _wc) => {',
    '    _agDbg("hook fired")',
    '    for (const ev of ["dom-ready", "did-finish-load", "did-navigate", "did-frame-finish-load"]) {',
    '      _wc.on(ev, () => _agPut(_wc))',
    '    }',
    '  })',
    '  _agApp.whenReady().then(() => {',
    '    for (const wc of _agWcApi.getAllWebContents()) _agPut(wc)',
    '  }).catch(() => {})',
    "} catch (e) { console.error('[agarmor-badge]', e && e.message) }",
    '',
  ].join('\n')
}

/** Idempotent injection: noop if already current; for an old version cut the tail first, then append the new block */
export function injectBadge(asar, mainPath = TARGET_ENTRY, opts = {}) {
  const src = readEntry(asar, mainPath)
  if (!src) return { ok: false, why: 'main-missing' }
  const text = src.toString('utf8')
  if (text.includes(MARK)) return { ok: true, changed: false, path: mainPath }

  let base = text
  for (const old of OLD_MARKS) {
    const i = base.lastIndexOf(old)
    if (i >= 0) { base = base.slice(0, i).replace(/\s+$/, '') + '\n'; break }
  }
  return { ok: true, changed: true, path: mainPath, upgraded: base !== text, override: Buffer.from(base + badgeBlock(opts), 'utf8') }
}
