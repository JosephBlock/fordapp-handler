import http from 'node:http'
import {readFileSync} from 'node:fs'
import {WebSocketServer} from 'ws'
import puppeteer from 'puppeteer-core'

const hosts = new Set(['login.ford.com','login.ford.co.uk','login.ford.de',
  'login.ford.no','login.ford.pl','login.lincoln.com'])
function trusted(u) {
  return u.protocol === 'https:' && hosts.has(u.hostname) &&
    !u.port && !u.username && !u.password
}
export function login(link) {
  const u = new URL(link)
  const target = u.hostname === 'login.lincoln.com' ? 'lincolnapp://userauthorized' : 'fordapp://userauthorized'
  if (!trusted(u) || !u.pathname.endsWith('/oauth2/v2.0/authorize') ||
      u.searchParams.getAll('redirect_uri').length !== 1 ||
      u.searchParams.get('redirect_uri') !== target ||
      u.searchParams.get('response_type') !== 'code' ||
      !u.searchParams.get('code_challenge')) throw Error('Invalid login link')
  return target
}

export async function watch(page, target, finish) {
  const client = await page.createCDPSession()
  await client.send('Page.enable')
  const main = (await client.send('Page.getFrameTree')).frameTree.frame.id
  function capture(url) {
    if (!url?.startsWith(target + '?')) return
    const params = new URL(url).searchParams
    if (params.get('code')) finish({url})
    else finish({error:'Authorization failed. Get a fresh link and retry.'})
  }
  client.on('Page.frameRequestedNavigation', e => {
    if (e.frameId === main) capture(e.url)
  })
  page.on('response', res => {
    if (res.status() >= 300 && res.status() < 400 && res.request().isNavigationRequest()
        && res.frame() === page.mainFrame()) capture(res.headers().location)
  })
}

const files = new Map([['/', 'index.html'], ['/app.js','app.js']])
const allowed = req => req.socket.remoteAddress === '172.30.32.2'
const server = http.createServer((req,res) => {
  if (!allowed(req) || !files.has(req.url)) return res.writeHead(403).end()
  res.writeHead(200, {'Content-Type':req.url === '/' ? 'text/html; charset=utf-8':'text/javascript',
    'Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; style-src 'unsafe-inline'; img-src blob:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'"})
  res.end(readFileSync(new URL('public/'+files.get(req.url),import.meta.url)))
})
const sockets = new WebSocketServer({noServer:true,maxPayload:16384})
server.on('upgrade',(req,socket,head)=>{
  if (!allowed(req) || req.url !== '/session' || req.headers['sec-websocket-protocol'] !== 'fordapp-v1'
      || sockets.clients.size) return socket.destroy()
  sockets.handleUpgrade(req,socket,head,session)
})

export function session(ws) {
  let browser, page, timer, done = false, busy = false
  const send = data => { if(ws.readyState === 1) ws.send(JSON.stringify(data)) }
  function finish(result) {
    if(done) return
    done = true
    clearTimeout(expiry)
    clearInterval(timer)
    if(result) send(result)
    ws.close()
    browser?.close().catch(()=>browser.process()?.kill())
  }
  const expiry = setTimeout(()=>finish({error:'Session expired.'}), 300000)
  ws.on('close',()=>finish())
  ws.on('error',()=>finish())
  let stage='starting Chromium'
  function fail(err) {
    if(done) return
    // Browser error messages can contain the full private login URL.
    const code = err?.message?.match(/net::ERR_[A-Z0-9_]+/)?.[0] ||
      (err?.name === 'TimeoutError' ? 'timeout' : 'browser error')
    console.warn('Session failed while %s (%s)',stage,code)
    finish({error:'Failed while '+stage+' ('+code+'). Restart the app and retry with a fresh link.'})
  }
  async function start(link) {
    let target
    try { target = login(link) } catch { return finish({error:'Use a FordPass integration sign-in link.'}) }
    browser = await puppeteer.launch({executablePath:'/usr/bin/chromium',pipe:true,headless:false,
      args:['--no-sandbox','--disable-gpu','--disable-background-networking',
        '--disable-extensions','--disable-quic','--disable-dev-shm-usage',
        '--host-resolver-rules=MAP localhost ~NOTFOUND'],
      defaultViewport:{width:480,height:700}})
    if(done) return browser.close()
    page = await browser.newPage()
    await watch(page,target,finish)
    await page.setRequestInterception(true)
    page.on('request',r=>{
      const u = new URL(r.url())
      const ok = r.isNavigationRequest() ? trusted(u) :
        trusted(u) || u.origin === 'https://prodb2cuicontentdelivery-d0bbevfjaxfmedda.z01.azurefd.net' ||
        ['data:', 'blob:'].includes(u.protocol) ||
        (u.protocol === 'https:' && !u.port && ['.ford.com','.lincoln.com','.msauth.net','.msftauth.net','.b2clogin.com'].some(s=>u.hostname.endsWith(s)))
      ;(ok ? r.continue() : r.abort()).catch(()=>{})
    })
    browser.on('targetcreated', t=>{
      if(t.type()==='page') t.page().then(p=>p?.close()).catch(()=>{})
    })
    stage='loading the sign-in page'
    await page.goto(link,{waitUntil:'domcontentloaded',timeout:60000})
    stage='displaying the sign-in page'
    timer = setInterval(async()=>{
      if(done || busy || ws.bufferedAmount > 200000) return
      busy = true
      try {
        const shot = await page.screenshot({type:'jpeg',quality:80})
        if(!done && ws.readyState===1) ws.send(shot)
      } catch (err) { fail(err) } finally { busy=false }
    },300)
    if(done) clearInterval(timer)
  }
  let started=false
  ws.on('message',async raw=>{
    try {
      const m=JSON.parse(raw)
      if(!started) { started=true; await start(m.link); return }
      if(!page || done) return
      if(m.click && m.x>=0 && m.x<480 && m.y>=0 && m.y<700) await page.mouse.click(m.x,m.y)
      if(Number.isFinite(m.scroll)) await page.mouse.wheel({deltaY:m.scroll})
      if(typeof m.text==='string') await page.keyboard.sendCharacter(m.text)
      if(['Enter','Backspace','Tab','ArrowLeft','ArrowRight','Delete','Escape'].includes(m.key))
        await page.keyboard.press(m.key)
    } catch (err) { fail(err) }
  })
}
if(import.meta.main) server.listen(8099,'0.0.0.0')
