// Verify via CDP that the badge is really injected into the page (only works with 9222 open)
const list = await (await fetch('http://127.0.0.1:9222/json')).json()
const pages = list.filter((t) => t.type === 'page' && String(t.url).includes('127.0.0.1'))
if (!pages.length) { console.log('no-loopback-page', list.map((t) => t.url)); process.exit(1) }

for (const page of pages) {
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  const send = (id, method, params) => ws.send(JSON.stringify({ id, method, params }))
  const result = await new Promise((resolve) => {
    ws.onopen = () => send(1, 'Runtime.evaluate', {
      expression: `(() => {
        const hit = [...document.querySelectorAll('div')].find((d) => d.textContent === 'Infinite N')
        return JSON.stringify({ found: !!hit, text: hit && hit.textContent, bg: hit && getComputedStyle(hit).backgroundColor, pos: hit && getComputedStyle(hit).position, title: hit && hit.title })
      })()`,
      returnByValue: true,
    })
    ws.onmessage = (m) => { const j = JSON.parse(m.data); if (j.id === 1) resolve(j.result?.result?.value) }
    setTimeout(() => resolve('timeout'), 6000)
  })
  ws.close()
  console.log(page.url)
  console.log('  ' + result)
}
