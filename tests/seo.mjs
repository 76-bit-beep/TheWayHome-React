// Run from the repository root with the four builds and demo Hosting config in PRODUCTION-LAUNCH.md.
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {chromium} from 'playwright-core'
const canonical='https://thewayhome.co.za/'
const origin='http://127.0.0.1:5194'
const read=path=>readFileSync(path,'utf8')
for(const mode of ['production','owner-review','preview','live']){
  const dir='seo.local/'+mode+'/'
  const html=read(dir+'index.html')
  const live=mode==='live'
  assert.ok(html.includes('lang="en-ZA"'))
  assert.ok(html.includes('name="robots" content="'+(live?'index, follow':mode==='production'?'noindex, follow':'noindex, nofollow')+'"'))
  assert.equal(html.includes('rel="canonical"'),live)
  assert.equal(existsSync(dir+'sitemap.xml'),live)
  assert.equal(read(dir+'robots.txt').includes('Sitemap:'),live)
  assert.ok(!existsSync(dir+'images/homepage/design-reference.png'))
  if(mode==='preview') assert.ok(!existsSync(dir+'admin'))
  else {
    const admin=read(dir+'admin/index.html')
    assert.match(admin,/noindex, nofollow/)
    assert.doesNotMatch(admin,/ld\+json|canonical|og:|twitter:|LodgingBusiness/)
  }
  if(live){
    assert.ok(html.includes('rel="canonical" href="'+canonical+'"'))
    assert.ok(read(dir+'sitemap.xml').includes('<loc>'+canonical+'</loc>'))
    assert.ok(read(dir+'robots.txt').includes('Sitemap: '+canonical+'sitemap.xml'))
    const data=JSON.parse(html.match(/ld\+json">([^<]+)/)[1])
    assert.equal(data['@type'],'LodgingBusiness')
    assert.equal(data.url,canonical)
    assert.equal(data.containsPlace.occupancy.maxValue,5)
    assert.equal(data.containsPlace.name,'The Cottage')
    assert.deepEqual(data.telephone,['+27227133134','+27723756637'])
    assert.equal(data.email,'info@thewayhome.co.za')
    assert.equal(data.address.postalCode,'7380')
    assert.equal((await fetch(origin+new URL(data.image).pathname)).status,200)
  }
  console.log(mode,'metadata passed')
}
const navigate=url=>fetch(url,{redirect:'manual',headers:{accept:'text/html'}})
const redirects=[
  ['/paternoster-guest-houses.php','/#contact'],['/index.php','/'],['/vredenburg-accommodation.php','/#accommodation'],
  ['/vredenburg-self-catering.php','/#accommodation'],['/vredenburg-guest-houses.php','/#contact'],
  ['/paternoster-accommodation.php','/#booking'],['/sitemap.html','/sitemap.xml']
].map(([source,destination])=>({source,destination}))
for(const {source,destination} of redirects){
  const res=await navigate(origin+source)
  console.log(source,res.status,res.headers.get('location'))
  assert.equal(res.status,301)
  assert.equal(new URL(res.headers.get('location'),origin).href,origin+destination)
}
for(const path of ['/links.php','/links-travel.php','/missing-path','/images/homepage/design-reference.png']) assert.equal((await navigate(origin+path)).status,404)
for(const path of ['/admin','/admin/','/admin/index.html','/admin/dashboard']){
  const res=await fetch(origin+path,{headers:{accept:'text/html'}})
  assert.equal(res.status,200)
  assert.equal(res.headers.get('x-robots-tag'),'noindex, nofollow')
  assert.match(await res.text(),/Admin Login/)
}
const browser=await chromium.launch({channel:'chrome',headless:true})
try {
  for(const width of [375,1440]){
    const p=await browser.newPage({viewport:{width,height:850},serviceWorkers:'block'})
    p.setDefaultTimeout(6000)
    await p.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
    await p.addInitScript(()=>{
      window.cls=0
      new PerformanceObserver(list=>{for(const e of list.getEntries()) if(!e.hadRecentInput) window.cls+=e.value}).observe({type:'layout-shift',buffered:true})
    })
    await p.goto(origin)
    await p.locator('h1').waitFor()
    await p.locator('.hero-photo img').evaluate(img=>img.decode())
    assert.equal(await p.locator('h1').count(),1)
    assert.equal(await p.locator('img:not([alt]),img:not([width]),img:not([height])').count(),0)
    assert.match(await p.locator('#accommodation').innerText(),/self-catering/i)
    assert.match(await p.locator('#contact').innerText(),/1 Ibis Street, Vredenburg, Western Cape, 7380/)
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    await p.waitForFunction(()=>performance.getEntriesByName('first-contentful-paint').length>0)
    assert.equal(await p.locator('#contact iframe').getAttribute('loading'),'lazy')
    assert.equal(await p.locator('.hero-photo img').getAttribute('fetchpriority'),'high')
    assert.equal(await p.locator('#contact a[href^="tel:"]').count(),2)
    console.log(width,await p.evaluate(()=>({paint:performance.getEntriesByName('first-contentful-paint')[0]?.startTime,shiftSum:window.cls,hero:document.querySelector('.hero-photo img').fetchPriority})))
    for(let i=0;i<4;i++){
      await p.locator('.gallery img').scrollIntoViewIfNeeded()
      await p.locator('.gallery img').evaluate(img=>img.decode())
      await p.locator('.gallery-next').click()
    }
    for(const {source,destination} of redirects.filter(r=>r.destination.includes('#'))){
      await p.goto(origin+source+'?test=1')
      const target=destination.slice(1)
      await p.locator(target).waitFor()
      await p.waitForFunction(selector=>{
        const box=document.querySelector(selector).getBoundingClientRect()
        return box.top<innerHeight && box.bottom>0 && location.search==='?test=1' && location.hash===selector
      },target)
    }
    await p.goto(origin+'/admin/dashboard')
    await p.locator('#admin-email').waitFor()
    assert.equal(await p.locator('#accommodation').count(),0)
    console.log(width,'render, gallery and legacy anchors passed')
  }
} finally {await browser.close()}
