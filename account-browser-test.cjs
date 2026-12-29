const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const fixture = require('./smoke');

async function test() {
  const f = await fixture({production:true});
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const user = await f.signup('trekker');
    const password = randomUUID();
    const context = await browser.newContext({viewport:{width:360,height:740}});
    context.setDefaultTimeout(6000);
    const p = await context.newPage();
    const errors = [];
    p.on('pageerror',e=>errors.push(e.message));
    await context.route('**/*',r=>r.request().url().startsWith(f.origin+'/')?r.continue():r.abort());
    await p.goto(f.origin+'/');
    assert.equal(await p.getAttribute('link[rel=canonical]','href'),'https://yatrika.example.invalid/');
    assert.equal(await p.getAttribute('meta[property="og:image"]','content'),'https://yatrika.example.invalid/assets/dashboard-bridge.jpg');
    const introReady = () => p.locator('.intro-copy').evaluate(async el=>{
      await Promise.all(el.getAnimations().map(animation=>animation.finished));
    });
    await introReady();
    await p.locator('.hero-actions a').first().click();
    await p.waitForURL('**/feed.html');
    await p.goto(f.origin+'/');
    await p.click('.language-switcher');
    assert.equal(await p.locator('.hero-actions a').first().innerText(),'YATRIKA देखें');
    await introReady();
    await p.locator('.hero-actions a').last().click();
    await p.waitForURL('**/planner.html');
    assert.equal((await p.goto(f.origin+'/missing-path')).status(),404);
    await p.getByRole('link',{name:'Help ↗'}).click();
    await p.getByRole('link',{name:'support@example.invalid'}).waitFor();
    await p.goto(f.origin+'/');
    await p.click('.menu-toggle');
    assert.equal(await p.locator('.site-nav a[href*="auth.html"]').count(),1);
    await p.click('.site-nav a[href*="mode=signup"]');
    await p.waitForSelector('#signUpForm:visible');
    for (const viewport of [{width:1280,height:800},{width:360,height:740}]) {
      await p.setViewportSize(viewport);
      await p.click('#tabSignUp');
      await p.evaluate(()=>document.fonts.ready);
      const card = p.locator('.ig-auth-card');
      const signup = await card.boundingBox();
      const tabs = await p.locator('.ig-tabs-bar').boundingBox();
      if (viewport.width===1280) {
        const phone = await p.locator('.phone-frame').boundingBox();
        assert.equal(phone.y,signup.y);
        assert.equal(phone.height,signup.height);
        assert.equal(phone.width,signup.width);
      }
      assert(await card.evaluate(el=>el.scrollHeight<=el.clientHeight && el.scrollWidth<=el.clientWidth));
      await p.click('#tabSignIn');
      await p.waitForSelector('#signInForm:visible');
      assert.deepEqual(await card.boundingBox(),signup);
      assert.deepEqual(await p.locator('.ig-tabs-bar').boundingBox(),tabs);
      assert.equal(await p.isVisible('#signUpForm'),false);
    }
    await p.fill('#signin-username',user.email);
    await p.click('#forgotPassword');
    assert.equal(await p.inputValue('#recoveryEmail'),user.email);
    await p.click('#recoverySubmit');
    await p.waitForSelector('#recoveryCode');
    assert(await p.isDisabled('#resendRecovery'));
    assert(await p.locator('#recoveryDialog').evaluate(el=>el.scrollWidth<=el.clientWidth));
    await p.fill('#recoveryCode',f.mail.get(user.email));
    await p.fill('#newPassword',password);
    await p.fill('#confirmNewPassword','wrong-password');
    await p.click('#recoverySubmit');
    await p.waitForSelector('#recoveryError:not(:empty)');
    await p.fill('#confirmNewPassword',password);
    await p.click('#recoverySubmit');
    await p.waitForSelector('#recoverySuccess');
    assert.equal(await p.inputValue('#newPassword'),'');
    await p.fill('#signin-password',password);
    await p.click('#signInSubmitBtn');
    await p.waitForURL('**/feed.html');
    await p.click('#mobNavProfile');
    await p.click('#modalProfileUpgradeBtn');
    await p.getByText('Verification unavailable',{exact:true}).waitFor();
    assert.equal(await p.locator('#demoCode').count(),0);
    assert.equal(await p.isVisible('#aadhaarInput'),false);
    await p.goto(f.origin+'/');
    const link = p.locator('.site-nav [data-account-link]');
    assert.equal(await link.textContent(),'फ़ीड');
    await p.click('.language-switcher');
    assert.equal(await link.textContent(),'Feed');
    assert.equal(await p.getAttribute('.story-panel-bridge .note-button','href'),'feed.html');

    // A fresh tab shares only the persistent token, with no sessionStorage pointer.
    const tab = await context.newPage();
    tab.on('pageerror',e=>errors.push(e.message));
    await tab.goto(f.origin+'/index.html');
    assert.equal(await tab.evaluate(()=>sessionStorage.getItem('currentUser')),null);
    await tab.click('.menu-toggle');
    await tab.click('.site-nav a[href="feed.html"]');
    await tab.waitForURL('**/feed.html');
    await tab.waitForFunction(username=>document.querySelector('#rightWidgetUsername').textContent===username,user.username);
    assert.equal(await tab.isVisible('#guestLoginBanner'),false);
    await tab.click('#mobNavProfile');
    await tab.click('#menuLogout');
    await tab.waitForURL('**/index.html');
    await p.waitForSelector('.site-nav a[href*="mode=signup"]',{state:'attached'});
    assert.equal(await link.textContent(),'Sign Up');

    // Recovery revoked the original session. It must not restore this account.
    await p.evaluate(token=>window.setAuthToken(token),user.token);
    await p.reload();
    await p.waitForFunction(()=>!window.getAuthToken());
    assert.equal(await link.textContent(),'Sign Up');
    await p.click('.menu-toggle');
    await link.click();
    const newEmail = 'hiker@example.invalid';
    const newPassword = randomUUID();
    await p.fill('#signup-email',newEmail);
    await p.fill('#signup-name','Test Hiker');
    await p.fill('#signup-username','hiker');
    await p.fill('#signup-password',newPassword);
    await p.fill('#signup-confirm-password',newPassword);
    await p.click('#signUpSubmitBtn');
    await p.waitForSelector('#signupOtpCode');
    await p.waitForFunction(()=>document.querySelector('#signUpSubmitBtn').getBoundingClientRect().bottom<=innerHeight);
    await p.fill('#signupOtpCode',f.mail.get(newEmail));
    await p.click('#signUpSubmitBtn');
    await p.waitForURL('**/feed.html');
    await p.waitForFunction(()=>document.querySelector('#rightWidgetUsername').textContent==='hiker');
    await tab.waitForSelector('.site-nav a[href="feed.html"]',{state:'attached'});
    assert.deepEqual(errors,[]);
    console.log('PASS account layout, recovery, login, signup, verification, returning Feed, logout and revoked sessions');
  } finally { await browser.close();f.server.close(); }
}
test().catch(err=>{console.error(err);process.exitCode=1;});
