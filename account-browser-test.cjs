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
    const p = await browser.newPage({viewport:{width:360,height:740}});
    p.setDefaultTimeout(5000);
    const errors = [];
    p.on('pageerror',e=>errors.push(e.message));
    await p.route('**/*',r=>r.request().url().startsWith(f.origin+'/')?r.continue():r.abort());
    await p.goto(f.origin+'/');
    await p.click('.menu-toggle');
    await p.click('.site-nav a[href*="mode=login"]');
    await p.waitForSelector('#signInForm:visible');
    await p.click('#tabSignUp');
    await p.waitForSelector('#signUpForm:visible');
    await p.click('#tabSignIn');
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
    assert.deepEqual(errors,[]);
    console.log('PASS mobile menu, account tabs, recovery, sign-in and production verification without demo');
  } finally { await browser.close();f.server.close(); }
}
test().catch(err=>{console.error(err);process.exitCode=1;});
