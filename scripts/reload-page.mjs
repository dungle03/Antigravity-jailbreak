// Force a page reload after pushing UI changes: the old injected script polls every 1.2s and keeps covering the new node otherwise
const l = await (await fetch('http://127.0.0.1:9222/json')).json()
const p = l.find((x) => x.type === 'page' && String(x.url).startsWith('https://127.0.0.1'))
const ws = new WebSocket(p.webSocketDebuggerUrl)
await new Promise((r) => { ws.onopen = r })
ws.send(JSON.stringify({ id: 1, method: 'Page.reload', params: { ignoreCache: true } }))
console.log('reload sent')
setTimeout(() => { try { ws.close() } catch {} ; process.exit(0) }, 1500)
