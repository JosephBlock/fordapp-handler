import test from 'node:test'
import assert from 'node:assert/strict'
import puppeteer from 'puppeteer-core'
import {login,watch} from './server.mjs'
const link='https://login.ford.com/test/oauth2/v2.0/authorize?response_type=code&code_challenge=dummy&redirect_uri=fordapp%3A%2F%2Fuserauthorized'
test('restrict login destinations',()=>{
  assert.equal(login(link),'fordapp://userauthorized')
  for(const bad of ['http://login.ford.com','https://login.ford.com.example.org','https://127.0.0.1','https://login.lincoln.com'])
    assert.throws(()=>login(link.replace('https://login.ford.com',bad)))
  assert.throws(()=>login(link+'&redirect_uri=bad'))
})
test('local protocol redirects',{timeout:25000},async()=>{
  const browser=await puppeteer.launch({executablePath:process.env.BROWSER || '/usr/bin/chromium',pipe:true,args:process.env.CONTAINER_TEST ? ['--no-sandbox'] : []})
  try {
    for(const scheme of ['fordapp','lincolnapp']){
      const page=await browser.newPage()
      const target=scheme+'://userauthorized'
      const expected=target+'?code=dummy%2Btest&state=123'
      const result=Promise.withResolvers()
      await watch(page,target,result.resolve)
      await page.setContent('<a href="'+expected+'">Go</a>')
      await page.click('a')
      assert.deepEqual(await Promise.race([result.promise,new Promise(r=>setTimeout(r,2500))]),{url:expected})
      await page.close()
    }
  } finally {await browser.close()}
})

test('copy and clear the callback in the UI',async()=>{
  const browser=await puppeteer.launch({executablePath:process.env.BROWSER || '/usr/bin/chromium',pipe:true,args:process.env.CONTAINER_TEST ? ['--no-sandbox'] : []})
  try {
    const page=await browser.newPage()
    await page.evaluateOnNewDocument(()=>{
      window.WebSocket=class {
        constructor(){setTimeout(()=>this.onopen(),0)}
        send(){this.onmessage({data:JSON.stringify({url:'fordapp://userauthorized?code=test'})})}
        close(){}
      }
      Object.defineProperty(navigator,'clipboard',{value:{writeText:t=>window.copied=t}})
    })
    await page.goto(new URL('public/index.html',import.meta.url).href)
    await page.type('#link',link)
    await page.click('#start')
    await page.waitForSelector('#copy',{visible:true,timeout:3000})
    await page.click('#copy')
    assert.equal(await page.evaluate(()=>window.copied),'fordapp://userauthorized?code=test')
    await page.click('#stop')
    assert.equal(await page.$eval('#output',e=>e.value),'')
  } finally {await browser.close()}
})

test('offline browser session streams an image and captures a click', {skip:!process.env.CONTAINER_TEST,timeout:20000},async t=>{
  const {session}=await import('./server.mjs')
  const {WebSocketServer,WebSocket}=await import('ws')
  const original=puppeteer.launch.bind(puppeteer)
  t.mock.method(puppeteer,'launch',async options=>{
    const browser=await original(options)
    const create=browser.newPage.bind(browser)
    browser.newPage=async()=>{
      const page=await create()
      page.goto=()=>page.setContent('<a style="display:block;height:200px" href="fordapp://userauthorized?code=offline">Continue</a>')
      return page
    }
    return browser
  })
  const server=new WebSocketServer({host:'127.0.0.1',port:0})
  server.on('connection',session)
  await new Promise(resolve=>server.once('listening',resolve))
  const client=new WebSocket('ws://127.0.0.1:'+server.address().port)
  t.after(()=>{client.terminate();server.close()})
  client.on('open',()=>client.send(JSON.stringify({link})))
  const result=await new Promise((resolve,reject)=>{
    client.on('message',(data,binary)=>{
      if(binary) client.send(JSON.stringify({click:true,x:30,y:16}))
      else resolve(JSON.parse(data))
    })
    client.on('close',()=>reject(Error('Disconnected')))
  })
  assert.deepEqual(result,{url:'fordapp://userauthorized?code=offline'})
})
