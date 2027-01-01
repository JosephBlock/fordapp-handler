const el=id=>document.getElementById(id)
const statusText=t=>el('status').textContent=t
let socket, frame, expiry
function clearScreen(){
  el('remote').hidden=true
  el('screen').removeAttribute('src')
  if(frame) URL.revokeObjectURL(frame)
  el('keys').value=''
}
function reset(){
  clearTimeout(expiry)
  socket?.close()
  socket=null
  clearScreen()
  el('link').value=el('output').value=''
  el('result').hidden=el('stop').hidden=true
  el('setup').hidden=false
  statusText('')
}
window.addEventListener('pagehide',reset)
el('stop').onclick=reset
el('start').onclick=()=>{
  const link=el('link').value.trim()
  if(!link) return statusText('Paste your sign-in link first.')
  reset()
  el('setup').hidden=true
  el('stop').hidden=false
  statusText('Opening a temporary browser…')
  const url=new URL('session',location.href)
  url.protocol=location.protocol==='https:'?'wss:':'ws:'
  const ws=socket=new WebSocket(url,'fordapp-v1')
  ws.onopen=()=>ws.send(JSON.stringify({link}))
  ws.onclose=()=>{
    if(socket!==ws) return
    reset()
    statusText('Session unavailable. Close other sessions and try again.')
  }
  ws.onmessage=({data})=>{
    if(socket!==ws) return
    if(data instanceof Blob){
      if(frame) URL.revokeObjectURL(frame)
      el('screen').src=frame=URL.createObjectURL(data)
      el('remote').hidden=false
      statusText('Tap a field to type. Use the buttons below to scroll.')
      return
    }
    const result=JSON.parse(data)
    reset()
    if(result.error) return statusText(result.error)
    el('setup').hidden=true
    el('result').hidden=el('stop').hidden=false
    el('output').value=result.url
    statusText('Paste this private URL into the integration. It clears here in two minutes.')
    expiry=setTimeout(reset,120000)
  }
}
el('copy').onclick=async()=>{
  try{
    await navigator.clipboard.writeText(el('output').value)
    statusText('Copied. Paste into the FordPass integration.')
  }catch{
    el('output').focus()
    el('output').select()
    statusText('Use your device’s Copy command on the selected URL.')
  }
}
function send(message){
  if(socket?.readyState===1) socket.send(JSON.stringify(message))
}
el('screen').onclick=e=>{
  const r=e.target.getBoundingClientRect()
  send({click:true,x:480*(e.clientX-r.left)/r.width,y:700*(e.clientY-r.top)/r.height})
  el('keys').focus({preventScroll:true})
}
el('keys').oninput=e=>{
  if(e.target.value) send({text:e.target.value})
  e.target.value=''
}
el('keys').onkeydown=e=>{
  if(['Enter','Tab','Backspace','Delete','ArrowLeft','ArrowRight','Escape'].includes(e.key)){
    e.preventDefault()
    send({key:e.key})
  }
}
el('up').onclick=()=>send({scroll:-420})
el('down').onclick=()=>send({scroll:420})
