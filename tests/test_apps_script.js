// Isolated Apps Script business-logic contract tests. No live Google service is used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const path = require('node:path');
const props = {MBL_API_KEY: 'a'.repeat(64), MBL_SHEET_ID: 'testSheet', MBL_PROOF_FOLDER_ID: 'testFolder'};
let locked = false, lockAvailable = true, failNextWrite = false, failNextFlush = false;
let events = [];
let remainingQuota=100, mailThrows=false, quotaThrows=false, failEmailCompletion=false, emailAvailable=true;
const messages=[], triggers=[];
class Sheet {
  constructor(name) { this.rows = []; this.name=name; }
  getLastRow() { return this.rows.length; }
  getMaxRows() { return 1000; }
  getMaxColumns() { return 26; }
  getRange(row, column, height, width) {
    const sheet = this;
    return {
      getDisplayValues() {
        return Array.from({length: height}, (_, i) => Array.from({length: width}, (_, j) => sheet.rows[row + i - 1]?.[column + j - 1] ?? ''));
      },
      setNumberFormat() { return this; },
      setRichTextValues(values) {
        assert(locked, 'All data writes require the script lock');
        if(sheet.name==='EmailQueue' && failEmailCompletion && values[0][4].text==='sent') { failEmailCompletion=false; throw Error('Simulated post-send persistence failure'); }
        if (failNextWrite) { failNextWrite = false; throw Error('Simulated transient sheet write failure'); }
        events.push('richTextWrite');
        return this._write(values.map(row => row.map(value => value.text)));
      },
      setValues(values) {
        assert(locked, 'All status writes require the script lock');
        events.push('statusWrite');
        return this._write(values);
      },
      _write(values) {
        for (let i = 0; i < height; i++) {
          const target = sheet.rows[row + i - 1] || (sheet.rows[row + i - 1] = []);
          for (let j = 0; j < width; j++) target[column + j - 1] = String(values[i][j]);
        }
        return this;
      }
    };
  }
}
const registrations = new Sheet('Registrations');
const contacts = new Sheet('Contacts');
const emailQueue = new Sheet('EmailQueue');
const files = new Map();
const folder = {
  getName: () => 'PRIVATE test folder',
  getFilesByName(name) {
    const file = files.get(name);
    return {hasNext: () => !!file, next: () => file};
  },
  createFile(blob) {
    assert(locked);
    const file = {getId: () => blob.name, getUrl: () => 'https://drive.google.com/file/d/' + blob.name + '/view', getBlob: () => blob};
    files.set(blob.name, file);
    return file;
  }
};
const context = {
  PropertiesService: {getScriptProperties: () => ({getProperty: key => props[key]})},
  LockService: {getScriptLock: () => ({
    waitLock() { assert(!locked); locked=true;events.push('lock'); },
    tryLock() { if (!lockAvailable) return false; assert(!locked); locked = true; events.push('lock'); return true; },
    releaseLock() { assert(locked); locked = false; events.push('release'); }
  })},
  SpreadsheetApp: {
    openById: () => ({getId: () => 'testSheet', getSheetByName: name => ({Registrations:registrations, Contacts:contacts, EmailQueue:emailAvailable?emailQueue:null})[name]}),
    flush() { assert(locked); events.push('flush'); if (failNextFlush) { failNextFlush = false; throw Error('Simulated uncertain write response'); } },
    newRichTextValue: () => ({setText(text) { this.text = text; return this; }, build() { return {text: this.text}; }})
  },
  DriveApp: {getFolderById: () => folder, getFileById: id => files.get(id)},
  MailApp: {
    getRemainingDailyQuota() { if(quotaThrows)throw Error('Not authorised');return remainingQuota; },
    sendEmail(message) {
      assert(locked,'Email sends must hold the script lock');
      const reference=emailQueue.rows.find(row=>row[3]===message.to && row[4]==='sending');
      assert(reference,'Send intent must be persisted first');
      const record=registrations.rows.find(row=>row[0]===reference[1]);
      assert(record,'No email may send before the registration is saved');
      if(reference[2]==='confirmation')assert.equal(record[2],'Confirmed','Approval must be committed before confirmation');
      assert.equal(events.at(-1),'flush','Sending marker must be flushed before MailApp');
      assert(!/[;,\r\n<>]/.test(message.to),'Only one exact recipient is allowed');
      messages.push({...message});remainingQuota--;
      if(mailThrows)throw Error('Simulated ambiguous service error');
    }
  },
  ScriptApp: {
    getProjectTriggers:()=>triggers,
    newTrigger(handler) { return {timeBased(){return this;},everyMinutes(minutes){assert.equal(minutes,5);return this;},create(){triggers.push({getHandlerFunction:()=>handler});}}; }
  },
  Utilities: {
    base64Decode: value => Array.from(Buffer.from(value, 'base64')),
    base64Encode: value => Buffer.from(value).toString('base64'),
    newBlob(value, type, name) {
      const bytes = typeof value === 'string' ? Array.from(Buffer.from(value, 'utf8')) : value;
      return {name, getBytes: () => bytes};
    },
    DigestAlgorithm: {SHA_256: 'sha256'},
    computeDigest: (algorithm, bytes) => Array.from(crypto.createHash(algorithm).update(Buffer.from(bytes)).digest())
  },
  ContentService: {MimeType: {JSON: 'application/json'}, createTextOutput: value => ({setMimeType: () => value})},
  console
};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../google-apps-script/Code.gs'), 'utf8'), context);
const registrationHeaders = Array.from(vm.runInContext('REG_HEADERS', context));
const contactHeaders = Array.from(vm.runInContext('INQ_HEADERS', context));
const emailHeaders = Array.from(vm.runInContext('EMAIL_HEADERS', context));
const checks = Array.from(vm.runInContext('CHECKS', context));
const fields = Array.from(vm.runInContext('FIELDS', context));
const fixture = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF7sAAAAASUVORK5CYII=';
function reset() {
  registrations.rows = [registrationHeaders.slice()];
  contacts.rows = [contactHeaders.slice()];
  emailQueue.rows=[emailHeaders.slice()];remainingQuota=100;mailThrows=false;quotaThrows=false;failEmailCompletion=false;emailAvailable=true;messages.length=0;triggers.length=0;
  files.clear(); locked = false; lockAvailable = true; failNextFlush = false; failNextWrite = false; events = [];
}
function call(action, data = {}, key = props.MBL_API_KEY) {
  const result = JSON.parse(context.doPost({postData: {contents: JSON.stringify({key, action, data})}}));
  assert(!locked, 'Requests must release the lock on every result');
  return result;
}
function fingerprint(data) {
  const canonical = '{' + Object.keys(data.payload).sort().map(key => JSON.stringify(key) + ': ' + JSON.stringify(data.payload[key])).join(', ') + '}';
  return crypto.createHash('sha256').update(canonical + '\0' + data.proofType + '\0' + data.proofName + '\0').update(Buffer.from(data.proofBase64, 'base64')).digest('hex');
}
function make() {
  const payload = Object.fromEntries(fields.map(key => [key, ['sub1', 'sub2', 'coachName'].includes(key) ? '' : 'Test player']));
  Object.assign(payload, {teamName: '=1+1', captainEmail: 'test@example.com', contactNumber: '0210000000', captainName: 'Te Atatū test 🎮'});
  checks.forEach(key => payload[key] = true);
  const data = {registrationId: crypto.randomUUID(), payload, proofName: 'proof.png', proofType: 'image/png', proofBase64: fixture};
  data.digest = fingerprint(data);
  return data;
}
let passed = 0;
function test(name, operation) { reset(); operation(); passed++; console.log('PASS ' + name); }

test('authorization, connection, and schema protection', () => {
  assert.equal(call('list', {}, 'wrong').code, 403);
  assert.equal(events.length, 0);
  const ping = call('ping'); assert.equal(ping.data.connected, true);
  assert.equal(ping.data.sheetUrl, 'https://docs.google.com/spreadsheets/d/testSheet/edit');
  registrations.rows[0][4] = 'moved column';
  assert.equal(call('register', make()).code, 503);
  assert.equal(files.size, 0);
});
test('literal values, full registration, proof, and private fields', () => {
  const data = make();
  // Fixed fixture independently generated by Python's V3 canonical serializer.
  assert.equal(data.digest, '540680179f20a858192a37f55f3ede4d20a41bc37fa3fc70c4e410a82659d6a7');
  assert.equal(call('register', data).code, 201);
  const record = call('list').data.registrations[0];
  assert.equal(record.teamName, '=1+1'); assert.equal(record.contactNumber, '0210000000');
  assert.equal(record.captainName, data.payload.captainName); assert.equal(record.paymentConfirmed, true);
  assert.equal(record.sub1, ''); assert.equal(record.payloadHash, undefined); assert.equal(record.proofId, undefined);
  assert.equal(call('proof', {registrationId: data.registrationId}).data.proofBase64, fixture);
  assert(events.includes('richTextWrite')); assert(!events.includes('statusWrite'));
});
test('idempotent retry, content verification, and conflicting reference', () => {
  const data = make(); assert.equal(call('register', data).code, 201);
  assert.equal(call('register', data).data.duplicateRetry, true);
  assert.equal(registrations.rows.length, 2); assert.equal(files.size, 1);
  const altered = {...data, payload: {...data.payload, teamName: 'Changed'}};
  assert.equal(call('register', altered).code, 400);
  altered.digest = fingerprint(altered); assert.equal(call('register', altered).code, 409);
});
test('partial Drive success survives a later sheet-write failure', () => {
  const data = make(); failNextWrite = true;
  assert.equal(call('register', data).code, 503); assert.equal(files.size, 1); assert.equal(registrations.rows.length, 1); assert.equal(messages.length,0);
  assert.equal(call('register', data).code, 201); assert.equal(files.size, 1); assert.equal(registrations.rows.length, 2);
});
test('uncertain committed response retries without duplicate rows', () => {
  const data = make(); failNextFlush = true;
  assert.equal(call('register', data).code, 503); assert.equal(registrations.rows.length, 2); assert.equal(messages.length,0);
  assert.equal(call('register', data).code, 200); assert.equal(registrations.rows.length, 2);
  assert.equal(events.at(-2), 'flush'); assert.equal(events.at(-1), 'release');
});
test('validation rejects bogus images, missing fields and digest tampering', () => {
  const data = make(); data.proofBase64 = Buffer.from('not a PNG').toString('base64'); data.digest = fingerprint(data);
  assert.equal(call('register', data).code, 400);
  const absent = make(); absent.payload.player5 = ' '; absent.digest = fingerprint(absent);
  assert.equal(call('register', absent).code, 400);
  const wrongType = make(); wrongType.proofType = 'constructor'; assert.equal(call('register', wrongType).code, 400);
  assert.equal(files.size, 0);
});
test('locked review changes enforce the 16-team capacity', () => {
  for (let i = 0; i < 17; i++) {
    const data = make(); assert.equal(call('register', data).code, 201);
    assert.equal(call('status', {registrationId: data.registrationId, status: 'Confirmed'}).code, i < 16 ? 200 : 409);
  }
  const first = registrations.rows[1][0];
  assert.equal(call('status', {registrationId: first, status: 'Confirmed'}).code, 200);
  lockAvailable = false; const count = registrations.rows.length;
  assert.equal(call('register', make()).code, 503); assert.equal(registrations.rows.length, count);
});
test('contact retries retain exactly one message and reject different content', () => {
  const message = {id: crypto.randomUUID(), name: 'Test', email: 'test@example.com', subject: '=1+1', message: 'Hello'};
  assert.equal(call('contact', message).code, 201); assert.equal(call('contact', message).code, 200);
  assert.equal(call('contact', {...message, message: 'Changed'}).code, 409);
  const records = call('inquiries').data.inquiries;
  assert.equal(records.length, 1); assert.equal(records[0].subject, '=1+1'); assert.equal(records[0]._row, undefined);
});

test('receipt email follows durable registration and never promises a team place', () => {
  const data=make();data.payload.teamName='<script>alert(1)</script>';data.digest=fingerprint(data);
  const response=call('register',data);
  assert.equal(response.code,201);assert.equal(response.data.email.receipt.status,'sent');
  assert.equal(response.data.email.receipt.to,data.payload.captainEmail);
  assert.equal(response.data.email.confirmation.status,'not_queued');
  assert.equal(messages.length,1);assert.equal(messages[0].name,'MBL Registration');
  assert.equal(messages[0].replyTo,'mbl@bagsiclaw.co.nz');assert(!messages[0].attachments);
  assert(messages[0].body.includes('does not by itself confirm your team place'));
  assert(messages[0].htmlBody.includes('&lt;script&gt;'));assert(!messages[0].htmlBody.includes('<script>'));
  assert.equal(call('register',data).data.email.receipt.status,'sent');assert.equal(messages.length,1);
});
test('confirmation sends only after approval and is not duplicated by approval retries', () => {
  const data=make();call('register',data);assert.equal(messages.length,1);
  call('status',{registrationId:data.registrationId,status:'Waitlisted'});assert.equal(messages.length,1);
  const approved=call('status',{registrationId:data.registrationId,status:'Confirmed'});
  assert.equal(approved.data.email.confirmation.status,'sent');assert.equal(messages.length,2);
  assert(messages[1].body.includes('This email confirms your team place.'));
  call('status',{registrationId:data.registrationId,status:'Confirmed'});
  call('status',{registrationId:data.registrationId,status:'Waitlisted'});
  call('status',{registrationId:data.registrationId,status:'Confirmed'});
  assert.equal(messages.length,2);
});
test('exhausted quota queues safely and existing outbox retries automatically', () => {
  remainingQuota=0;const data=make();const response=call('register',data);
  assert.equal(response.code,201);assert.equal(response.data.email.receipt.status,'queued');assert.equal(messages.length,0);
  remainingQuota=100;context.processEmailQueue();
  assert.equal(messages.length,1);assert.equal(emailQueue.rows[1][4],'sent');
  context.processEmailQueue();assert.equal(messages.length,1);
});
test('a delayed receipt shows current approval without outdated pending claims', () => {
  remainingQuota=0;const data=make();call('register',data);
  remainingQuota=100;call('status',{registrationId:data.registrationId,status:'Confirmed'});
  assert.equal(messages.length,1);assert(messages[0].subject.includes('team place confirmed'));
  context.processEmailQueue();assert.equal(messages.length,2);
  assert(messages[1].subject.includes('registration received'));
  assert(messages[1].body.includes('Current review status: Confirmed'));
  assert(messages[1].body.includes('does not by itself confirm'));
  assert(!messages[1].body.includes('remain subject to organiser review'));
});
test('pre-send mail authorization errors stay queued, ambiguous send results never auto-resend', () => {
  quotaThrows=true;const data=make();const response=call('register',data);
  assert.equal(response.code,201);assert.equal(response.data.email.receipt.status,'queued');assert.equal(messages.length,0);
  quotaThrows=false;mailThrows=true;context.processEmailQueue();
  assert.equal(emailQueue.rows[1][4],'unknown');assert.equal(messages.length,1);
  mailThrows=false;context.processEmailQueue();call('register',data);assert.equal(messages.length,1);
});
test('post-send tracking failure cannot fail registration or trigger duplicate email', () => {
  failEmailCompletion=true;const data=make();const response=call('register',data);
  assert.equal(response.code,201);assert.equal(response.data.email.receipt.status,'unknown');assert.equal(messages.length,1);
  context.processEmailQueue();call('register',data);assert.equal(messages.length,1);
});
test('withdrawn approval cancels an unsent confirmation, later explicit reapproval may queue it', () => {
  const data=make();call('register',data);remainingQuota=0;
  assert.equal(call('status',{registrationId:data.registrationId,status:'Confirmed'}).data.email.confirmation.status,'queued');
  const withdrawn=call('status',{registrationId:data.registrationId,status:'Pending review'});
  assert.equal(withdrawn.data.email.confirmation.status,'cancelled');
  remainingQuota=100;context.processEmailQueue();assert.equal(messages.length,1);
  assert.equal(call('status',{registrationId:data.registrationId,status:'Confirmed'}).data.email.confirmation.status,'sent');
  assert.equal(messages.length,2);
});
test('trigger rechecks current approval and cancels a stale confirmation', () => {
  const data=make();call('register',data);remainingQuota=0;
  call('status',{registrationId:data.registrationId,status:'Confirmed'});
  registrations.rows[1][2]='Declined';remainingQuota=100;
  context.processEmailQueue();assert.equal(messages.length,1);
  assert.equal(emailQueue.rows.find(row=>row[2]==='confirmation')[4],'cancelled');
});
test('trigger installation is idempotent and never backfills old registrations', () => {
  const data=make();call('register',data);messages.length=0;emailQueue.rows=[emailHeaders.slice()];
  context.installEmailRetryTrigger();context.installEmailRetryTrigger();assert.equal(triggers.length,1);
  assert.equal(messages.length,0);context.processEmailQueue();assert.equal(messages.length,0);assert.equal(emailQueue.rows.length,1);
  const ping=call('ping').data.emailAutomation;assert.equal(ping.configured,true);assert.equal(ping.retriesInstalled,true);assert.equal(ping.canSend,true);
});
test('missing or altered outbox fails email safely without losing a saved registration', () => {
  emailAvailable=false;let response=call('register',make());assert.equal(response.code,201);assert.equal(response.data.email.receipt.status,'not_configured');
  emailAvailable=true;emailQueue.rows[0][3]='Moved recipient';response=call('register',make());
  assert.equal(response.code,201);assert.equal(response.data.email.receipt.status,'not_configured');assert.equal(messages.length,0);assert.equal(registrations.rows.length,3);
});
test('one-address validation rejects recipient delimiters and no contact email is sent', () => {
  for(const address of ['one@example.com,two@example.com','one@example.com;two@example.com','Name <one@example.com>','one@example.com\nBcc:two@example.com']) {
    const data=make();data.payload.captainEmail=address;data.digest=fingerprint(data);assert.equal(call('register',data).code,400);
  }
  const message={id:crypto.randomUUID(),name:'Test',email:'test@example.com',subject:'Question',message:'Hello'};
  assert.equal(call('contact',message).code,201);assert.equal(messages.length,0);
});
console.log(passed + ' Apps Script contract tests passed (Google services simulated).');

