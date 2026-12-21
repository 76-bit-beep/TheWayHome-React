// Run against npm run build -- --mode preview. Never load an unverified production bundle.
import process from 'node:process'
import assert from 'node:assert/strict'
import {existsSync, readFileSync, readdirSync} from 'node:fs'
import {chromium} from 'playwright-core'
import {preview} from 'vite'

const outDir=process.env.TWH_PREVIEW_DIR || 'dist'
assert.match(readFileSync(outDir+'/index.html','utf8'),/noindex, nofollow/)
assert.equal(existsSync(outDir+'/admin'),false)
assert.equal(existsSync(outDir+'/images/homepage/design-reference.png'),false)
for (const name of readdirSync(outDir+'/assets').filter(name=>name.endsWith('.js'))) {
  assert.doesNotMatch(readFileSync(outDir+'/assets/'+name,'utf8'),/firebaseapp|thewayhome-f20bd|firestore\.googleapis|financialOperation|AdminLogin/)
}
const server=await preview({mode:'preview',build:{outDir},preview:{host:'127.0.0.1',port:5193,strictPort:true}})
const origin='http://127.0.0.1:5193'
const browser=await chromium.launch({channel:'chrome',headless:true})
try {
  for(const width of [1440,375]) {
    const page=await browser.newPage({viewport:{width,height:850},serviceWorkers:'block'})
    page.setDefaultTimeout(8000)
    const errors=[]
    page.on('pageerror',error=>errors.push(error.message))
    page.on('websocket',socket=>errors.push(socket.url()))
    await page.route('**/*',route=>{
      const req=route.request()
      const url=new URL(req.url())
      // The embedded Google map is unrelated to the booking journey. Keep this check offline.
      if(url.hostname==='maps.google.com' && req.resourceType()==='document') return route.fulfill({body:'',contentType:'text/html'})
      if(url.origin!==origin || req.method()!=='GET' || ['fetch','xhr'].includes(req.resourceType())) {
        errors.push(req.method()+' '+url.href)
        return route.abort()
      }
      return route.continue()
    })
    await page.goto(origin)
    await page.getByText('Preview Mode — No real bookings',{exact:true}).waitFor()
    await page.getByText(/Standard rate R400.00/).waitFor()
    assert.equal(await page.locator('.admin-login-link,[href^="mailto:"]').count(),0)
    await page.getByLabel('Next month').click()
    assert.equal(await page.locator('.calendar-booked').count(),6)
    await page.locator('.booking-button').click()
    const dialog=page.getByRole('dialog')
    await dialog.getByLabel('Next month').click()
    await dialog.locator('.booking-date.booked').first().waitFor()
    assert.equal(await dialog.locator('.booking-date.booked:disabled').count(),6)
    const days=dialog.locator('.booking-date')
    await days.nth(1).click()
    await days.nth(4).click()
    for(const [count,total,deposit] of [[1,'2,400','1,200'],[3,'3,600','1,800'],[2,'2,400','1,200']]) {
      await page.locator('#booking-guest-count').selectOption(String(count))
      await dialog.locator('.bill').getByText('R'+total+'.00',{exact:true}).first().waitFor()
      const bill=await dialog.locator('.bill').innerText()
      assert.ok(bill.includes('Required deposit (50%)') && bill.includes('R'+deposit+'.00') && !bill.includes('VAT'),bill)
    }
    await page.locator('#booking-name').fill('Sample Guest')
    await page.locator('#booking-email').fill('guest@example.test')
    await page.locator('#booking-phone').fill('0123456789')
    await page.getByText('Preview Booking Request').click()
    await page.getByText('Simulate Booking Request').click()
    await page.getByText('Booking simulation complete').waitFor()
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    await page.getByText(/Go Back to Homepage/).click()
    await page.locator('.booking-button').click()
    await dialog.getByLabel('Next month').click()
    assert.ok(await days.nth(1).isEnabled())
    for(const path of ['/admin','/admin/','/admin/index.html','/admin/dashboard']) {
      await page.goto(origin+path)
      await page.getByText('Admin access is unavailable in preview mode.').waitFor()
      assert.equal(await page.locator('form').count(),0)
    }
    assert.deepEqual(errors,[])
    console.log(width+'px preview journey passed without backend requests')
    await page.close()
  }
} finally {
  await browser.close()
  server.httpServer.close()
}
