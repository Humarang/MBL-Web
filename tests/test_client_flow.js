/* Behavioral client tests. A small DOM/storage harness exercises real client JS;
 * this supplements, and does not claim to replace, browser end-to-end testing. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');
const tick = () => new Promise(resolve => setImmediate(resolve));
class Element {
  constructor(tag = 'div') { this.tagName = tag.toUpperCase(); this.value = ''; this.textContent = ''; this.dataset = {}; this.hidden = false; this.disabled = false; this.checked = false; this.required = false; this.type = 'text'; this.files = []; this.attrs = {}; this.children = []; this.listeners = {}; this.validityMessage = ''; this.classList = {toggle: () => {}, remove: () => {}}; }
  addEventListener(name, fn) { (this.listeners[name] ||= []).push(fn); }
  async dispatch(name, supplied = {}) { for (const fn of this.listeners[name] || []) await fn({preventDefault() {}, target: this, ...supplied}); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute(name, value) { this.attrs[name] = value; }
  removeAttribute(name) { delete this.attrs[name]; }
  setCustomValidity(value) { this.validityMessage = value; }
  checkValidity() { return !this.validityMessage && (!this.required || (this.type === 'checkbox' ? this.checked : this.type === 'file' ? this.files.length : !!this.value)); }
  reportValidity() { return this.checkValidity(); }
  focus() { this.focused = true; }
  scrollIntoView() {}
  closest(selector) { return selector === '[data-step]' ? this.panel : null; }
  querySelector() { return this.heading || null; }
  querySelectorAll() { return this.controls || []; }
  remove() {}
  click() {}
}
function harness(options = {}) {
  const ids = new Map();
  const get = id => { if (!ids.has(id)) ids.set(id, new Element()); return ids.get(id); };
  const form = get('registrationForm');
  const names = ['teamName', 'captainEmail', 'contactNumber', 'captainName', 'captainMlbbId', 'player1', 'player2', 'player3', 'player4', 'player5', 'sub1', 'sub2', 'coachName'];
  const checks = ['paymentConfirmed', 'ageConfirmed', 'rulesAccepted', 'privacyAccepted'];
  const inputs = new Map();
  names.forEach(name => { const input = new Element('input'); input.name = name; input.required = !['sub1', 'sub2', 'coachName'].includes(name); input.value = input.required ? name === 'captainEmail' ? 'captain@example.com' : name === 'teamName' ? 'Test Team' : `${name} test` : ''; inputs.set(name, input); });
  checks.forEach(name => { const input = new Element('input'); input.name = name; input.type = 'checkbox'; input.required = true; input.checked = true; inputs.set(name, input); });
  const website = new Element('input'); website.name = 'website'; inputs.set('website', website);
  const proof = get('paymentScreenshot'); proof.name = 'paymentScreenshot'; proof.type = 'file'; proof.required = true; proof.files = [{name: 'proof.png', type: 'image/png', size: 128, raw: 'TEST-PAYMENT'}]; inputs.set('paymentScreenshot', proof);
  const panels = [1, 2, 3, 4].map(number => { const panel = new Element('section'); panel.dataset.step = String(number); panel.heading = new Element('h2'); panel.controls = []; return panel; });
  inputs.forEach((input, name) => { const number = ['teamName', 'captainEmail', 'contactNumber', 'captainName', 'captainMlbbId'].includes(name) ? 1 : /^player|^sub|^coach/.test(name) ? 2 : ['paymentConfirmed', 'paymentScreenshot'].includes(name) ? 3 : 4; input.panel = panels[number - 1]; input.panel.controls.push(input); });
  const goto = [1, 2, 3, 4].map(number => { const button = new Element('button'); button.dataset.stepGoto = String(number); return button; });
  const next = new Element('button'), prev = new Element('button');
  form.elements = {namedItem: name => inputs.get(name)};
  form.querySelectorAll = selector => selector === 'section[data-step]' ? panels : selector === 'input, select, textarea' ? [...inputs.values()] : selector === '[data-step-next]' ? [next] : selector === '[data-step-prev]' ? [prev] : selector.includes('wizard-controls') ? [next, prev] : [...inputs.values(), get('submitBtn'), get('saveOffline'), next, prev];
  let resets = 0;
  form.reset = () => { resets++; inputs.forEach(input => { input.value = ''; input.checked = false; input.files = []; }); };
  ['status', 'submitBtn', 'saveOffline', 'queuePanel', 'queueList', 'queueStatus', 'queueSummary', 'syncBtn', 'registrationSteps', 'stepTitle', 'stepCaption', 'stepProgress', 'reviewSummary', 'paymentError', 'paymentFilename', 'paymentPreview', 'offlineStatus', 'receipt', 'receiptReference', 'receiptTeam', 'receiptStatus', 'receiptReceivedAt', 'receiptEmailAddress', 'receiptEmailStatus', 'receiptEmailNote', 'newRegistration', 'downloadReceipt', 'feeTotal', 'sidebarFee', 'feeDetail', 'playerCount'].forEach(get);
  get('receipt').hidden = true;
  const pending = new Map();
  let failWrites = false;
  const db = {
    close() {}, objectStoreNames: {contains: () => true},
    transaction(name, mode) {
      const tx = {};
      tx.objectStore = () => {
        const run = result => { const request = {result}; setImmediate(() => { if (failWrites && mode === 'readwrite') tx.onerror?.(); else tx.oncomplete?.(); }); return request; };
        return {getAll: () => run([...pending.values()].map(item => structuredClone(item))), put: value => { if (!failWrites) pending.set(value.registrationId, structuredClone(value)); return run(value.registrationId); }, delete: id => { if (!failWrites) pending.delete(id); return run(undefined); }};
      };
      return tx;
    }
  };
  const indexedDB = {open() { const request = {result: db}; setImmediate(() => request.onsuccess?.()); return request; }};
  class FileReader { readAsDataURL(file) { this.result = `data:${file.type};base64,${Buffer.from(file.raw).toString('base64')}`; setImmediate(() => this.onload?.()); } }
  const requests = [];
  let fetchImpl = async payload => ({ok: true, status: 201, json: async () => ({registrationId: payload.registrationId, status: 'Pending review', receivedAt: '2026-11-27T01:00:00Z'})});
  const context = {document: {getElementById: id => get(id), createElement: tag => new Element(tag), querySelectorAll: selector => selector === '[data-step-goto]' ? goto : [], body: new Element('body')}, window: {indexedDB, addEventListener() {}}, navigator: {onLine: true}, indexedDB, crypto: webcrypto, confirm: () => true, console, FileReader, Blob, URL: {createObjectURL: () => 'blob:test', revokeObjectURL() {}}, AbortController, setTimeout, clearTimeout, fetch: async (_, args) => { const payload = JSON.parse(args.body); requests.push(payload); return fetchImpl(payload); }, ...options};
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/registration-app.js'), 'utf8'), context);
  return {get, inputs, form, panels, goto, next, prev, requests, pending, resets: () => resets, fetch: fn => { fetchImpl = fn; }, failWrites: value => { failWrites = value; }};
}
function adminHarness(email, automation) {
  const ids = new Map();
  const get = id => { if (!ids.has(id)) ids.set(id, new Element()); return ids.get(id); };
  const record = {registrationId: '5bfe3812-2374-4cbf-a86b-19bfdc10a512', teamName: 'Admin Test', captainName: 'Test Captain', captainEmail: 'captain@example.com', receivedAt: '2026-11-27T01:00:00Z', updatedAt: '2026-11-27T01:00:00Z', status: 'Pending review', email};
  const requests = [];
  const context = {document: {getElementById: get, createElement: tag => new Element(tag)}, console, AbortController, setTimeout, clearTimeout,
    fetch: async (url, options) => {
      requests.push({url, options});
      let result;
      if (url === '/api/admin/connection') result = {configured: true, connected: true, database: 'Google Sheets', message: 'Verified', sheetUrl: 'https://docs.google.com/spreadsheets/d/test/edit', emailAutomation: automation};
      else if (url === '/api/admin/registrations') result = {registrations: [structuredClone(record)]};
      else if (url === '/api/admin/inquiries') result = {inquiries: []};
      else if (url.endsWith('/status')) {
        record.status = JSON.parse(options.body).status;
        record.email = {receipt: {status: 'sent', to: record.captainEmail}, confirmation: {status: 'queued', to: record.captainEmail}};
        result = {registrationId: record.registrationId, status: record.status, email: record.email};
      } else throw Error('Unexpected client request: ' + url);
      return {ok: true, status: 200, json: async () => result};
    }};
  vm.createContext(context); vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/admin.js'), 'utf8'), context);
  const nodes = root => [root, ...root.children.flatMap(nodes)];
  return {get, requests, nodes, content: root => nodes(root).map(item => item.textContent).join(' ')};
}
async function ready(h) { await tick(); await tick(); await tick(); }
(async () => {
  // Invalid earlier fields cannot be skipped by clicking Review.
  {
    const h = harness(); await ready(h); h.inputs.get('teamName').value = '   ';
    await h.goto[3].dispatch('click'); assert.equal(h.form.dataset.currentStep, '1'); assert.equal(h.inputs.get('teamName').focused, true);
    h.inputs.get('teamName').value = 'Complete Team'; await h.goto[3].dispatch('click'); assert.equal(h.form.dataset.currentStep, '4');
  }
  // A failed request keeps the entry and the exact same reference on retry.
  {
    const h = harness(); await ready(h); await h.goto[3].dispatch('click');
    h.fetch(async () => ({ok: false, status: 503, json: async () => ({error: 'Google is unavailable'})}));
    await h.form.dispatch('submit'); assert.equal(h.resets(), 0); assert.equal(h.get('receipt').hidden, true); assert.match(h.get('status').textContent, /unavailable/);
    await h.form.dispatch('submit'); assert.equal(h.requests[0].registrationId, h.requests[1].registrationId); assert.equal(h.pending.size, 0, 'Never save sensitive data without explicit offline action');
    h.fetch(async payload => ({ok: true, status: 200, json: async () => ({registrationId: payload.registrationId, status: 'Pending review', receivedAt: '2026-11-27T01:00:00Z'})}));
    await h.form.dispatch('submit'); assert.equal(h.get('receipt').hidden, false); assert.equal(h.resets(), 1); assert.equal(h.get('receiptReference').textContent, h.requests[0].registrationId);
  }
  // Input controls are frozen during a request and restored after its receipt.
  {
    const h = harness(); await ready(h); await h.goto[3].dispatch('click');
    let release;
    h.fetch(payload => new Promise(resolve => { release = () => resolve({ok: true, status: 201, json: async () => ({registrationId: payload.registrationId, status: 'Pending review', receivedAt: '2026-11-27T01:00:00Z'})}); }));
    const send = h.form.dispatch('submit'); await ready(h);
    assert.equal(h.inputs.get('teamName').disabled, true); assert.equal(h.get('submitBtn').disabled, true);
    release(); await send;
    assert.equal(h.inputs.get('teamName').disabled, false); assert.equal(h.get('receipt').hidden, false);
  }
  // A misleading HTTP 200 without a matching receipt is never called success.
  {
    const h = harness(); await ready(h); await h.goto[3].dispatch('click');
    h.fetch(async () => ({ok: true, status: 200, json: async () => ({registrationId: 'different', status: 'Pending review', receivedAt: '2026-11-27T01:00:00Z'})}));
    await h.form.dispatch('submit'); assert.equal(h.resets(), 0); assert.equal(h.get('receipt').hidden, true); assert.match(h.get('status').textContent, /valid receipt/);
  }
  // Explicit offline save persists the proof, failed sync retains it, receipt removes it.
  {
    const h = harness(); await ready(h); await h.goto[3].dispatch('click');
    await h.get('saveOffline').dispatch('click'); assert.equal(h.pending.size, 1); assert.equal(h.resets(), 1); assert.equal(h.get('receipt').hidden, true);
    const saved = [...h.pending.values()][0]; assert.equal(Buffer.from(saved.paymentScreenshotBase64, 'base64').toString(), 'TEST-PAYMENT');
    h.fetch(async () => ({ok: false, status: 503, json: async () => ({error: 'Google is unavailable'})}));
    await h.get('syncBtn').dispatch('click'); assert.equal(h.pending.size, 1); assert.match(h.get('status').textContent, /Still saved locally/);
    h.fetch(async payload => ({ok: true, status: 200, json: async () => ({registrationId: payload.registrationId, status: 'Pending review', receivedAt: '2026-11-27T01:00:00Z'})}));
    await h.get('syncBtn').dispatch('click'); assert.equal(h.pending.size, 0); assert.equal(h.requests[0].registrationId, h.requests[1].registrationId); assert.match(h.get('status').textContent, /registration received/);
  }
  // Email status follows server metadata; a saved registration is independent of email delivery.
  {
    const labels = {sent: 'Sent', queued: 'Queued for sending', unknown: 'Send result needs review', cancelled: 'Email cancelled', not_queued: 'Not queued', not_configured: 'Email setup incomplete'};
    for (const [state, label] of Object.entries(labels)) {
      const h = harness(); await ready(h); await h.goto[3].dispatch('click');
      h.fetch(async payload => ({ok: true, status: 201, json: async () => ({registrationId: payload.registrationId, status: 'Pending review', receivedAt: '2026-11-27T01:00:00Z', email: {receipt: {status: state, to: payload.captainEmail}}})}));
      await h.form.dispatch('submit');
      assert.equal(h.get('receipt').hidden, false); assert.equal(h.resets(), 1);
      assert.equal(h.get('receiptEmailAddress').textContent, 'captain@example.com');
      assert.equal(h.get('receiptEmailStatus').textContent, label);
      assert.doesNotMatch(h.get('receiptEmailNote').textContent, /delivered to|arrived in your inbox/i);
      if (state !== 'sent') assert.notEqual(h.get('receiptEmailStatus').textContent, 'Sent');
    }
  }
  // Legacy or mismatched email metadata never invents a successful email.
  for (const metadata of [undefined, {receipt: {status: 'sent', to: 'another@example.com'}}, {receipt: {status: 'delivered', to: 'captain@example.com'}}]) {
    const h = harness(); await ready(h); await h.goto[3].dispatch('click');
    h.fetch(async payload => ({ok: true, status: 201, json: async () => ({registrationId: payload.registrationId, status: 'Pending review', receivedAt: '2026-11-27T01:00:00Z', email: metadata})}));
    await h.form.dispatch('submit');
    assert.equal(h.get('receiptEmailStatus').textContent, 'Email status unavailable');
    assert.equal(h.get('receiptEmailAddress').textContent, 'captain@example.com');
    assert.doesNotMatch(h.get('receiptEmailNote').textContent, /another@example.com/);
  }
  // An offline save cannot trigger email. Successful sync can report queued email
  // while clearing the saved registration because its cloud write was verified.
  {
    const h = harness(); await ready(h); await h.goto[3].dispatch('click');
    await h.get('saveOffline').dispatch('click');
    assert.equal(h.requests.length, 0); assert.equal(h.pending.size, 1); assert.match(h.get('status').textContent, /No email is sent/);
    h.fetch(async payload => ({ok: true, status: 201, json: async () => ({registrationId: payload.registrationId, status: 'Pending review', receivedAt: '2026-11-27T01:00:00Z', email: {receipt: {status: 'queued', to: payload.captainEmail}}})}));
    await h.get('syncBtn').dispatch('click');
    assert.equal(h.pending.size, 0); assert.equal(h.requests.length, 1); assert.match(h.get('status').textContent, /queued for sending/);
  }
  // A failed IndexedDB write leaves all form fields intact.
  {
    const h = harness(); await ready(h); await h.goto[3].dispatch('click'); h.failWrites(true);
    await h.get('saveOffline').dispatch('click'); assert.equal(h.resets(), 0); assert.equal(h.pending.size, 0); assert.match(h.get('status').textContent, /could not save/);
  }
  // Admin separates receipt and approval states and only requests a status update;
  // the browser never sends email itself or claims an inbox delivery.
  {
    const h = adminHarness({receipt: {status: 'sent', to: 'captain@example.com', attempts: 1}, confirmation: {status: 'not_queued', to: 'captain@example.com', attempts: 0}});
    await ready(h); const target = h.get('teamList');
    assert.match(h.content(target), /Registration received/); assert.match(h.content(target), /Team approved/);
    assert.match(h.content(target), /Sent/); assert.match(h.content(target), /Not queued/); assert.match(h.content(target), /Inbox delivery is not verified/);
    const followUp = h.nodes(target).find(item => item.tagName === 'A' && item.textContent === 'Email captain');
    assert.match(followUp.href, /^mailto:captain@example\.com\?subject=/);
    const select = h.nodes(target).find(item => item.tagName === 'SELECT'); select.value = 'Confirmed'; await select.dispatch('change');
    const save = h.nodes(target).find(item => item.tagName === 'BUTTON' && item.textContent === 'Save status'); await save.dispatch('click');
    assert.match(h.content(target), /Queued for sending/); assert.match(h.get('emailSummary').textContent, /1 email queued/);
    assert.equal(h.requests.filter(item => item.options?.method === 'POST').length, 1);
    assert.match(h.requests.find(item => item.options?.method === 'POST').url, /\/status$/);
  }
  {
    const h = adminHarness({receipt: {status: 'unknown', to: 'captain@example.com', lastError: '<script>do not execute</script>'}, confirmation: {status: 'not_queued', to: 'captain@example.com'}});
    await ready(h); assert.match(h.content(h.get('teamList')), /Send result needs review/);
    assert.match(h.content(h.get('teamList')), /<script>do not execute<\/script>/);
    assert.match(h.get('emailSummary').textContent, /1 notification needs organiser review/);
    assert.equal(h.nodes(h.get('teamList')).filter(item => item.tagName === 'SCRIPT').length, 0);
  }
  // A connected database cannot make incomplete email setup look ready, and
  // missing email capability never blocks registration records from loading.
  {
    const cases = [
      [undefined, 'Email automation not verified'],
      [{configured: false, retriesInstalled: false, canSend: false, remainingDailyQuota: null}, 'Email setup needed'],
      [{configured: true, retriesInstalled: false, canSend: true, remainingDailyQuota: 90}, 'Automatic email retries need setup'],
      [{configured: true, retriesInstalled: true, canSend: false, remainingDailyQuota: 0}, 'Daily email allowance used'],
      [{configured: true, retriesInstalled: true, canSend: false, remainingDailyQuota: null}, 'Email sending not verified'],
      [{configured: true, retriesInstalled: true, canSend: true, remainingDailyQuota: 90}, 'Email automation ready']
    ];
    for (const [automation, expected] of cases) {
      const h = adminHarness(undefined, automation); await ready(h);
      assert.equal(h.get('connectionStatus').textContent, 'Google Sheets connected');
      assert.equal(h.get('emailAutomationStatus').textContent, expected);
      assert.equal(h.get('total').textContent, 1, 'Email setup must not block database records');
      assert.equal(h.requests.filter(item => item.options?.method === 'POST').length, 0, 'Connection checks must not send emails');
    }
  }
  console.log('PASS: client behavioral harness — guided validation, same-reference retries, receipt verification, explicit offline storage, failed-sync retention, storage failure, truthful email states, offline email timing and email activation checks.');
})().catch(error => { console.error(error); process.exitCode = 1; });
