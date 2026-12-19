import fs from 'node:fs'
const base='dist/client/',names=fs.readdirSync(base+'assets'),read=n=>fs.readFileSync(base+'assets/'+n)
let html=fs.readFileSync(base+'index.html','utf8'),js=read(names.find(n=>n.endsWith('.js'))).toString()
js=js.replaceAll('window.history.replaceState(', 'location.protocol!=="file:"&&window.history.replaceState(');
for(let n of names.filter(n=>n.endsWith('.png')))js=js.replaceAll('/assets/'+n,'data:image/png;base64,'+read(n).toString('base64'))
html=html.replace(/<script .*?<\/script>/,'').replace(/<link .*?>/,()=>'<style>'+read(names.find(n=>n.endsWith('.css')))+'</style>').replace('</body>',()=>'<script type="module">'+js.replaceAll('</script','<\\/script')+'</script></body>')
fs.writeFileSync('Pascal-Monitor.html',html)

