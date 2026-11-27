/** MBL final Google Sheets edition. Deploy from the Gmail account that should own the database.
 * Run setupDatabase once in the Apps Script editor. Do not share the API key.
 */
const TEAM_LIMIT = 16;
const FIELD_LIMITS = {teamName:60,captainEmail:120,contactNumber:30,captainName:80,captainMlbbId:40,player1:80,player2:80,player3:80,player4:80,player5:80,sub1:80,sub2:80,coachName:80};
const OPTIONAL = ['sub1','sub2','coachName'];
const FIELDS = ['teamName','captainEmail','contactNumber','captainName','captainMlbbId','player1','player2','player3','player4','player5','sub1','sub2','coachName'];
const CHECKS = ['paymentConfirmed','ageConfirmed','rulesAccepted','privacyAccepted'];
const STATUSES = ['Pending review','Confirmed','Waitlisted','Declined'];
const REG_KEYS = ['registrationId','receivedAt','status','updatedAt',...FIELDS,...CHECKS,'proofName','proofType','proofUrl','proofId','payloadHash'];
const REG_HEADERS = ['Reference','Received (UTC)','Review status','Updated (UTC)','Team name','Captain email','Contact number','Captain name','Captain MLBB ID','Player 1','Player 2','Player 3','Player 4','Player 5','Substitute 1','Substitute 2','Coach','Payment declared','Age confirmed','Rules accepted','Privacy accepted','Proof filename','Proof type','Private Drive proof link','Proof file ID (system)','Payload hash (system)'];
const INQ_KEYS = ['id','received_at','name','email','subject','message'];
const INQ_HEADERS = ['Reference','Received (UTC)','Name','Email','Subject','Message'];
const PROOF_EXT = {'image/png':'.png','image/jpeg':'.jpg','image/webp':'.webp'};
const MAX_PROOF = 8 * 1024 * 1024;
const MAX_REQUEST = 12 * 1024 * 1024;
const EMAIL_KEYS = ['key','registrationId','type','to','state','createdAt','updatedAt','attempts','sentAt','lastError'];
const EMAIL_HEADERS = ['Email key','Registration reference','Email type','Recipient','Delivery state','Created (UTC)','Updated (UTC)','Send attempts','Accepted for sending (UTC)','Last note'];
const EMAIL_CANCELLED_APPROVAL = 'Approval withdrawn before email was sent.';
const EMAIL_REPLY_TO = 'mbl@bagsiclaw.co.nz';
function setupDatabase() {
  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    const props = PropertiesService.getScriptProperties();
    // Persist each resource ID immediately: a retry reuses partial setup.
    const existing = props.getProperty('MBL_SHEET_ID');
    const ss = existing ? SpreadsheetApp.openById(existing) : SpreadsheetApp.create('MBL Season 1 | Registration Database');
    if (!existing) props.setProperty('MBL_SHEET_ID',ss.getId());
    ss.setSpreadsheetTimeZone('Pacific/Auckland');
    let dashboard=ss.getSheetByName('Dashboard');
    if(!dashboard) {
      const first=ss.getSheets()[0];
      dashboard=(!existing && first.getLastRow()===0) ? first.setName('Dashboard') : ss.insertSheet('Dashboard');
    }
    const reg = ss.getSheetByName('Registrations') || ss.insertSheet('Registrations');
    const inq = ss.getSheetByName('Contacts') || ss.insertSheet('Contacts');
    const emailQueue = ss.getSheetByName('EmailQueue') || ss.insertSheet('EmailQueue');
    const folderId=props.getProperty('MBL_PROOF_FOLDER_ID');
    const folder = folderId ? DriveApp.getFolderById(folderId) : DriveApp.createFolder('MBL Season 1 - PRIVATE Payment Proofs');
    if(!folderId) props.setProperty('MBL_PROOF_FOLDER_ID',folder.getId());
    if(!props.getProperty('MBL_API_KEY')) props.setProperty('MBL_API_KEY',Utilities.getUuid().replace(/-/g,'')+Utilities.getUuid().replace(/-/g,''));
    prepareTable_(reg, REG_HEADERS, [260,185,150,185,210,240,145,195,165,180,180,180,180,180,180,180,180,145,145,145,145,230,135,380,280,390]);
    prepareTable_(inq, INQ_HEADERS, [260,185,195,240,280,550]);
    prepareTable_(emailQueue, EMAIL_HEADERS, [320,270,140,250,140,190,190,110,210,480]);
    emailQueue.getRange('A1').setNote('Delivery tracking. Do not delete sent/unknown rows or edit keys: doing so can allow duplicate emails.');
    reg.hideColumns(25,2); // system-only fields; do not edit or delete
    reg.getRange('C2:C').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(STATUSES,true).setAllowInvalid(false).build());
    reg.getRange('C1').setNote('Change status through the MBL organiser dashboard. Direct edits bypass the 16-team confirmation check.');
    const ruleColors = {'Pending review':'#fff0c4','Confirmed':'#d1fae5','Waitlisted':'#e0e7ff','Declined':'#fee2e2'};
    reg.setConditionalFormatRules(STATUSES.map(s=>SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(s).setBackground(ruleColors[s]).setRanges([reg.getRange('C2:C')]).build()));
    dashboard.setHiddenGridlines(true); dashboard.setColumnWidth(1,270); dashboard.setColumnWidth(2,150); dashboard.setColumnWidth(3,420);
    dashboard.getRange('A1:C1').merge().setValue('MBL  /  SEASON 01  /  REGISTRATION CONTROL').setBackground('#071c3f').setFontColor('#ffffff').setFontWeight('bold').setFontSize(15); dashboard.setRowHeight(1,44);
    dashboard.getRange('A3:C3').setValues([['METRIC','COUNT','NOTES']]).setBackground('#0b3874').setFontColor('#ffffff').setFontWeight('bold');
    dashboard.getRange('A4:C10').setValues([
      ['Team capacity',TEAM_LIMIT,'Original MBL registration limit'],
      ['Total registrations','=COUNTA(Registrations!A2:A)','All submitted team records'],
      ['Pending review','=COUNTIF(Registrations!C2:C,"Pending review")','Awaiting organiser review'],
      ['Confirmed','=COUNTIF(Registrations!C2:C,"Confirmed")','Verified and approved teams'],
      ['Available slots','=MAX(0,B4-B7)','Capacity less confirmed teams'],
      ['Waitlisted','=COUNTIF(Registrations!C2:C,"Waitlisted")','Awaiting available slots'],
      ['Declined','=COUNTIF(Registrations!C2:C,"Declined")','Not approved']]);
    dashboard.getRange('A11:C11').setValues([['Contact enquiries','=COUNTA(Contacts!A2:A)','Messages from the website']]);
    dashboard.getRange('A4:C11').setFontSize(11).setVerticalAlignment('middle'); dashboard.setRowHeights(4,8,30);
    dashboard.getRange('B4:B11').setFontSize(14).setFontWeight('bold').setHorizontalAlignment('center').setBackground('#e6f0fb');
    dashboard.getRange('B4').setFontColor('#1756b1'); dashboard.getRange('A13:C13').merge().setValue('PRIVATE: contains contact information and payment evidence. Keep sharing restricted.').setFontColor('#9a4d0a').setWrap(true); dashboard.setRowHeight(13,38);
    dashboard.getRange('A14:C14').merge().setValue('Website contact: mbl@bagsiclaw.co.nz. Google account ownership is separate.').setFontColor('#42556e').setWrap(true); dashboard.setRowHeight(14,32);
    props.setProperty('MBL_SETUP_COMPLETE','1');
    SpreadsheetApp.flush(); showSetupDetails();
    // Installing the trigger never sends or backfills emails for historical rows.
    try {
      const automation=installEmailRetryTrigger_(ss);
      console.log('Email retry trigger is installed (every 5 minutes). Remaining daily recipient quota: '+automation.remainingDailyQuota+'.');
    } catch (_) { console.log('Email automation needs authorization. Run installEmailRetryTrigger after authorizing MailApp and trigger access. No emails were sent by setup.'); }
  } finally { lock.releaseLock(); }
}
function assertTable_(sheet, headers) {
  if(!sheet || sheet.getMaxColumns()<headers.length) throw Error('Database table is missing.');
  const actual=sheet.getRange(1,1,1,headers.length).getDisplayValues()[0];
  if(headers.some((h,i)=>actual[i]!==h)) throw Error('Database columns were changed. Restore the original headers.');
}
function prepareTable_(sheet, headers, widths) {
  if(sheet.getLastRow()>0) { assertTable_(sheet,headers); return; }
  formatTable_(sheet,headers,widths);
}
function formatTable_(sheet, headers, widths) {
  if (sheet.getMaxColumns()<headers.length) sheet.insertColumnsAfter(sheet.getMaxColumns(),headers.length-sheet.getMaxColumns());
  sheet.setFrozenRows(1); sheet.setHiddenGridlines(true);
  const range=sheet.getRange(1,1,1,headers.length);
  range.setValues([headers]).setBackground('#071c3f').setFontColor('#ffffff').setFontWeight('bold').setWrap(true).setVerticalAlignment('middle'); sheet.setRowHeight(1,40);
  widths.forEach((w,i)=>sheet.setColumnWidth(i+1,w));
  sheet.getRange(2,1,sheet.getMaxRows()-1,headers.length).setNumberFormat('@').setVerticalAlignment('top');
  sheet.getRange(1,1,sheet.getMaxRows(),headers.length).createFilter();
}
function showSetupDetails() {
  const p=PropertiesService.getScriptProperties();
  const id=p.getProperty('MBL_SHEET_ID'); if(!id) throw Error('Run setupDatabase first.');
  console.log('Google Sheet: https://docs.google.com/spreadsheets/d/'+id+'/edit');
  console.log('Private proof folder: https://drive.google.com/drive/folders/'+p.getProperty('MBL_PROOF_FOLDER_ID'));
  console.log('Copy the private MBL_API_KEY value from Project Settings > Script properties into the website configuration on your own computer. Do not share the key.');
}
function json_(value) { return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON); }
function ok_(data,code=200) { return {ok:true,code,data}; }
function fail_(code,error) { return {ok:false,code,error}; }
function same_(a,b) { if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length) return false; let diff=0; for(let i=0;i<a.length;i++) diff|=a.charCodeAt(i)^b.charCodeAt(i); return diff===0; }
function doGet() { return json_(fail_(405,'Use the MBL website.')); }
function doPost(e) {
  if(!e || !e.postData || typeof e.postData.contents!=='string') return json_(fail_(400,'Invalid request.'));
  if(e.postData.contents.length>MAX_REQUEST) return json_(fail_(413,'Submission is too large.'));
  let d; try { d=JSON.parse(e.postData.contents); } catch (_) { return json_(fail_(400,'Invalid request.')); }
  const p=PropertiesService.getScriptProperties();
  const key=p.getProperty('MBL_API_KEY');
  if(!key||!d||!same_(d.key,key)) return json_(fail_(403,'Database access denied.'));
  const lock=LockService.getScriptLock();
  try {
    if(!lock.tryLock(25000)) return json_(fail_(503,'Database busy. Retry the same submission.'));
    let result;
    try {
      const ss=SpreadsheetApp.openById(p.getProperty('MBL_SHEET_ID'));
      const r=ss.getSheetByName('Registrations'), c=ss.getSheetByName('Contacts');
      // A moved or deleted header must fail visibly, never write into the wrong column.
      assertTable_(r,REG_HEADERS); assertTable_(c,INQ_HEADERS);
      switch(d.action) {
        case 'ping':
          DriveApp.getFolderById(p.getProperty('MBL_PROOF_FOLDER_ID')).getName();
          result=ok_({connected:true,database:'Google Sheets',sheetUrl:'https://docs.google.com/spreadsheets/d/'+ss.getId()+'/edit',emailAutomation:emailAutomationStatus_(ss)}); break;
        case 'register': result=register_(r,p,d.data,ss); break;
        case 'list': { const emailContext=emailContext_(ss); result=ok_({registrations:records_(r,REG_KEYS).map(record=>publicRecord_(record,emailContext)).reverse()}); break; }
        case 'status': result=status_(r,d.data,ss); break;
        case 'proof': result=proof_(r,d.data); break;
        case 'contact': result=contact_(c,d.data); break;
        case 'inquiries': result=ok_({inquiries:records_(c,INQ_KEYS).map(({_row,...record})=>record).reverse()}); break;
        default: result=fail_(400,'Unknown database action.');
      }
    } finally {
      // Google recommends flushing pending Sheets writes before releasing a lock:
      // https://developers.google.com/apps-script/reference/lock/lock
      try { SpreadsheetApp.flush(); } catch (error) { if(!result || !result._committed) throw error; } finally { lock.releaseLock(); }
    }
    delete result._committed;
    return json_(result);
  } catch (_) { return json_(fail_(503,'Google database temporarily unavailable. Retry the same registration.')); }
}
function records_(sheet,keys) {
  const n=sheet.getLastRow()-1; if(n<=0)return [];
  return sheet.getRange(2,1,n,keys.length).getDisplayValues().map((row,i)=>Object.assign({_row:i+2},Object.fromEntries(keys.map((k,j)=>[k,row[j]])))).filter(x=>x[keys[0]]);
}
function append_(sheet,keys,record) {
  const row=sheet.getLastRow()+1;
  if(row>sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(),100);
  // Rich text writes literal strings rather than evaluating spreadsheet formulas.
  const values=keys.map(k=>SpreadsheetApp.newRichTextValue().setText(String(record[k]??'')).build());
  sheet.getRange(row,1,1,keys.length).setNumberFormat('@').setRichTextValues([values]);
}
function publicRecord_(r,emailContext) { const result={}; for(const k of REG_KEYS) if(!['proofId','payloadHash','proofUrl'].includes(k)) result[k]=CHECKS.includes(k)?r[k]==='true':r[k]; result.email=emailSummary_(r,emailContext,true); return result; }
function idOk_(s){return typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s);}
function validText_(value,max,required) {
  return typeof value==='string' && Array.from(value).length<=max && !value.includes('\0') && (!required||value.trim().length>0);
}
function digest_(payload,type,name,bytes) {
  // Match the V3 Python canonical encoding, retaining existing retry fingerprints.
  const canonical='{'+Object.keys(payload).sort().map(k=>JSON.stringify(k)+': '+JSON.stringify(payload[k])).join(', ')+'}';
  const prefix=Utilities.newBlob(canonical+'\0'+type+'\0'+name+'\0').getBytes();
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,prefix.concat(bytes)).map(b=>('0'+(b&255).toString(16)).slice(-2)).join('');
}
function validProof_(bytes,type) {
  const b=bytes.map(x=>x&255);
  const starts=(values,offset=0)=>values.every((v,i)=>b[offset+i]===v);
  const ends=values=>starts(values,b.length-values.length);
  if(type==='image/png') return starts([137,80,78,71,13,10,26,10])&&starts([73,72,68,82],12)&&ends([73,69,78,68,174,66,96,130]);
  if(type==='image/jpeg') return starts([255,216,255])&&ends([255,217]);
  return type==='image/webp'&&b.length>=20&&starts([82,73,70,70])&&starts([87,69,66,80],8);
}
function register_(sheet,props,d,ss) {
  if(!d||!idOk_(d.registrationId)||!d.payload||typeof d.payload!=='object'||typeof d.digest!=='string'||!/^([0-9a-f]{64})$/.test(d.digest)||!Object.prototype.hasOwnProperty.call(PROOF_EXT,d.proofType)||typeof d.proofBase64!=='string'||!validText_(d.proofName,255,true)) return fail_(400,'Invalid registration.');
  if(FIELDS.some(k=>!validText_(d.payload[k],FIELD_LIMITS[k],!OPTIONAL.includes(k)))||CHECKS.some(k=>d.payload[k]!==true)||!singleRecipient_(d.payload.captainEmail))return fail_(400,'Invalid registration fields.');
  if(d.proofBase64.length>Math.ceil(MAX_PROOF/3)*4)return fail_(413,'Payment screenshot exceeds 8 MB.');
  if(d.proofBase64.length%4!==0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(d.proofBase64))return fail_(400,'Invalid payment image.');
  let bytes; try { bytes=Utilities.base64Decode(d.proofBase64); } catch (_) { return fail_(400,'Invalid payment image.'); }
  if(!bytes.length||bytes.length>MAX_PROOF||!validProof_(bytes,d.proofType))return fail_(400,'Invalid payment image.');
  const payload=Object.fromEntries([...FIELDS,...CHECKS].map(k=>[k,d.payload[k]]));
  if(!same_(digest_(payload,d.proofType,d.proofName,bytes),d.digest))return fail_(400,'Registration data could not be verified.');
  const previous=records_(sheet,REG_KEYS).find(r=>r.registrationId===d.registrationId);
  if(previous) {
    if(!same_(previous.payloadHash,d.digest))return fail_(409,'Reference already used by a different registration.');
    if(!STATUSES.includes(previous.status))return fail_(503,'Registration review status needs organiser attention.');
    return registrationReply_(ss,previous,true);
  }
  const folder=DriveApp.getFolderById(props.getProperty('MBL_PROOF_FOLDER_ID'));
  const filename=d.registrationId+'-'+d.digest+PROOF_EXT[d.proofType];
  // If Drive succeeded before a sheet-write timeout, retry reuses the same image.
  const files=folder.getFilesByName(filename);
  const file=files.hasNext()?files.next():folder.createFile(Utilities.newBlob(bytes,d.proofType,filename));
  const now=new Date().toISOString();
  const record={...payload,registrationId:d.registrationId,receivedAt:now,status:'Pending review',updatedAt:now,proofName:d.proofName,proofType:d.proofType,proofUrl:file.getUrl(),proofId:file.getId(),payloadHash:d.digest};
  append_(sheet,REG_KEYS,record);
  SpreadsheetApp.flush(); // Record must be durable before any email attempt.
  return registrationReply_(ss,record,false);
}
function status_(sheet,d,ss) {
  if(!d||!idOk_(d.registrationId)||!STATUSES.includes(d.status))return fail_(400,'Invalid review status.');
  const records=records_(sheet,REG_KEYS), r=records.find(x=>x.registrationId===d.registrationId);
  if(!r)return fail_(404,'Registration not found.');
  if(d.status==='Confirmed'&&r.status!=='Confirmed'&&records.filter(x=>x.status==='Confirmed').length>=TEAM_LIMIT)return fail_(409,'The 16-team confirmed limit has been reached. Use Waitlisted or Declined.');
  const now=new Date().toISOString();
  sheet.getRange(r._row,3,1,2).setNumberFormat('@').setValues([[d.status,now]]);
  SpreadsheetApp.flush(); // Approval is committed before a confirmation can send.
  r.status=d.status; r.updatedAt=now;
  try {
    if(d.status==='Confirmed') notifyRecord_(ss,r,'confirmation');
    else cancelUnsentConfirmation_(ss,r);
  } catch (_) {} // Email failure cannot reverse a recorded review decision.
  return Object.assign(ok_({registrationId:r.registrationId,status:d.status,email:emailSummary_(r,emailContext_(ss),true)}),{_committed:true});
}
function proof_(sheet,d) {
  if(!d||!idOk_(d.registrationId))return fail_(400,'Invalid reference.');
  const r=records_(sheet,REG_KEYS).find(x=>x.registrationId===d.registrationId);
  if(!r)return fail_(404,'Payment proof not found.');
  const file=DriveApp.getFileById(r.proofId);
  return ok_({proofType:r.proofType,proofBase64:Utilities.base64Encode(file.getBlob().getBytes())});
}
function contact_(sheet,d) {
  const limits={name:80,email:120,subject:160,message:4000};
  if(!d||!idOk_(d.id)||Object.keys(limits).some(k=>!validText_(d[k],limits[k],true))||!singleRecipient_(d.email))return fail_(400,'Invalid contact message.');
  const previous=records_(sheet,INQ_KEYS).find(x=>x.id===d.id);
  if(previous) {
    if(Object.keys(limits).some(k=>previous[k]!==d[k])) return fail_(409,'This reference was already used by a different message.');
    return ok_({id:d.id,saved:true});
  }
  append_(sheet,INQ_KEYS,{...d,received_at:new Date().toISOString()});return ok_({id:d.id,saved:true},201);
}


// Email outbox. No live email is sent by setup, ping, list, or contact actions.
function singleRecipient_(value) {
  return typeof value==='string' && value.length<=120 && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(value);
}
function emailContext_(ss) {
  try {
    const sheet=ss.getSheetByName('EmailQueue');
    assertTable_(sheet,EMAIL_HEADERS);
    return {sheet,rows:records_(sheet,EMAIL_KEYS),configured:true};
  } catch (_) { return {sheet:null,rows:[],configured:false}; }
}
function emailSummary_(record,context,privateView) {
  const summary={};
  for(const type of ['receipt','confirmation']) {
    const item=context.rows.find(row=>row.key===type+':'+record.registrationId);
    const state=item ? (item.state==='sending' ? 'unknown' : item.state) : (context.configured?'not_queued':'not_configured');
    const value={status:state,to:item?item.to:record.captainEmail};
    if(item) {
      if(item.sentAt)value.sentAt=item.sentAt;
      if(item.updatedAt)value.updatedAt=item.updatedAt;
      if(privateView) { value.attempts=Number(item.attempts)||0; value.lastError=item.lastError||''; }
    }
    summary[type]=value;
  }
  return summary;
}
function registrationReply_(ss,record,duplicate) {
  try { notifyRecord_(ss,record,'receipt'); } catch (_) {}
  const data={registrationId:record.registrationId,receivedAt:record.receivedAt,status:record.status,email:emailSummary_(record,emailContext_(ss),false)};
  if(duplicate)data.duplicateRetry=true;
  return Object.assign(ok_(data,duplicate?200:201),{_committed:true});
}
function writeEmail_(sheet,item) {
  const values=EMAIL_KEYS.map(key=>SpreadsheetApp.newRichTextValue().setText(String(item[key]??'')).build());
  sheet.getRange(item._row,1,1,EMAIL_KEYS.length).setNumberFormat('@').setRichTextValues([values]);
}
function enqueueEmail_(context,record,type) {
  if(!context.configured || !singleRecipient_(record.captainEmail))return null;
  const key=type+':'+record.registrationId;
  let item=context.rows.find(row=>row.key===key);
  if(item) {
    // A withdrawn unsent approval can be queued again only by a new approval.
    if(type==='confirmation' && item.state==='cancelled' && item.lastError===EMAIL_CANCELLED_APPROVAL && item.to===record.captainEmail && record.status==='Confirmed') {
      item.state='queued';item.lastError='';item.updatedAt=new Date().toISOString();writeEmail_(context.sheet,item);
    }
    return item;
  }
  const now=new Date().toISOString();
  item={key,registrationId:record.registrationId,type,to:record.captainEmail,state:'queued',createdAt:now,updatedAt:now,attempts:'0',sentAt:'',lastError:''};
  const row=context.sheet.getLastRow()+1;
  append_(context.sheet,EMAIL_KEYS,item);item._row=row;
  context.rows.push(item);
  return item;
}
function notifyRecord_(ss,record,type) {
  const context=emailContext_(ss), item=enqueueEmail_(context,record,type);
  if(!item)return;
  SpreadsheetApp.flush(); // Persist intent before attempting the external send.
  attemptEmail_(context.sheet,item,record);
}
function cancelUnsentConfirmation_(ss,record) {
  const context=emailContext_(ss);
  if(!context.configured)return;
  const item=context.rows.find(row=>row.key==='confirmation:'+record.registrationId);
  if(item && item.state==='queued') {
    item.state='cancelled';item.lastError=EMAIL_CANCELLED_APPROVAL;item.updatedAt=new Date().toISOString();
    writeEmail_(context.sheet,item);SpreadsheetApp.flush();
  }
}
function markEmail_(sheet,item,state,note) {
  item.state=state;item.lastError=note;item.updatedAt=new Date().toISOString();
  writeEmail_(sheet,item);SpreadsheetApp.flush();
}
function attemptEmail_(sheet,item,record) {
  if(!['receipt','confirmation'].includes(item.type) || item.key!==item.type+':'+record.registrationId) {
    markEmail_(sheet,item,'unknown','Email tracking fields were changed. Organiser review is required before sending.');return;
  }
  if(item.state==='sending') {
    markEmail_(sheet,item,'unknown','A prior send attempt has no verified outcome. Review the sender account before any manual resend.');return;
  }
  if(item.state!=='queued')return;
  if(item.type==='confirmation' && record.status!=='Confirmed') {
    markEmail_(sheet,item,'cancelled',EMAIL_CANCELLED_APPROVAL);return;
  }
  if(!singleRecipient_(item.to) || item.to!==record.captainEmail) {
    markEmail_(sheet,item,'cancelled','Captain address changed or is invalid. Organiser review is required.');return;
  }
  let quota;
  try { quota=MailApp.getRemainingDailyQuota(); }
  catch (_) { markEmail_(sheet,item,'queued','Mail service is unavailable before sending. Awaiting retry.');return; }
  if(!Number.isFinite(quota) || quota<1) { markEmail_(sheet,item,'queued','Daily recipient quota is exhausted. Awaiting a later retry.');return; }
  item.attempts=String((Number(item.attempts)||0)+1);
  markEmail_(sheet,item,'sending','Send started; completion has not been recorded.');
  // Once sendEmail is called, a thrown error can be ambiguous. Never auto-resend it.
  try { MailApp.sendEmail(emailMessage_(item,record)); }
  catch (_) {
    try { markEmail_(sheet,item,'unknown','Sending outcome is uncertain. Check the sender account and recipient before any manual resend.'); } catch (_) {}
    return;
  }
  item.sentAt=new Date().toISOString();
  try { markEmail_(sheet,item,'sent','Accepted by Google for sending; inbox delivery is not verified.'); }
  catch (_) {
    try { markEmail_(sheet,item,'unknown','Google accepted the message, but recording completion failed. Verify manually; do not automatically resend.'); } catch (_) {}
  }
}
function escapeEmail_(text) {
  return String(text).replace(/[&<>"']/g,character=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
}
function emailMessage_(item,record) {
  const confirmed=item.type==='confirmation';
  const title=confirmed?'Your team place is confirmed':'Your registration has been received';
  const description=confirmed
    ? 'Your team has been approved for MBL Season 1. This email confirms your team place.'
    : 'Your MBL Season 1 team registration was successfully received. This message acknowledges receipt; it does not by itself confirm your team place or verify payment. Your current review status is shown below. Approved places receive a separate confirmation email.';
  const event='Saturday, 12 December 2026 · 9:00 am–6:00 pm NZDT';
  const venue='46 Wharf Road, Te Atatū Peninsula, Auckland 0610, New Zealand';
  const next=confirmed
    ? 'Keep this reference for check-in. Be ready at least 5 minutes before your assigned match. Your exact match time will be provided by the organisers.'
    : 'Please keep your registration reference. The organisers will contact the captain if any information or payment evidence needs clarification.';
  const body=['Hi '+record.captainName+',','',title+'.',description,'','Team: '+record.teamName,'Registration reference: '+record.registrationId,'Current review status: '+record.status,'',event,venue,'',next,'','Questions or changes? Reply to '+EMAIL_REPLY_TO+'.','','MBL Organising Committee'].join('\n');
  const html='<div style="font-family:Arial,sans-serif;background:#f3f5f9;padding:24px;color:#14243d"><div style="max-width:600px;margin:auto;background:#fff;border:1px solid #dce3ec;border-radius:12px;overflow:hidden"><div style="background:#071c3f;color:#fff;padding:24px 28px"><p style="margin:0;font-size:12px;letter-spacing:2px;color:#9ddcff">MBL · SEASON 01</p><h1 style="margin:12px 0 0;font-size:25px;line-height:1.2">'+escapeEmail_(title)+'</h1></div><div style="padding:28px;line-height:1.6"><p>Hi '+escapeEmail_(record.captainName)+',</p><p>'+escapeEmail_(description)+'</p><div style="background:#f3f7fc;border-left:3px solid #1b81b8;padding:16px;margin:20px 0"><strong>'+escapeEmail_(record.teamName)+'</strong><br><span style="font-size:12px;color:#52627b">REGISTRATION REFERENCE</span><br><span style="word-break:break-all">'+escapeEmail_(record.registrationId)+'</span><br>Current status: '+escapeEmail_(record.status)+'</div><p><strong>'+escapeEmail_(event)+'</strong><br>'+escapeEmail_(venue)+'</p><p>'+escapeEmail_(next)+'</p><p>Questions or changes? <a style="color:#13699a" href="mailto:'+EMAIL_REPLY_TO+'">Contact the organisers</a>.</p><p style="margin-bottom:0;color:#52627b">MBL Organising Committee</p></div></div></div>';
  return {to:item.to,subject:confirmed?'MBL Season 1 — team place confirmed':'MBL Season 1 — registration received',body,htmlBody:html,name:'MBL Registration',replyTo:EMAIL_REPLY_TO};
}
function emailAutomationStatus_(ss) {
  const context=emailContext_(ss);
  const result={configured:context.configured,retriesInstalled:false,canSend:false,remainingDailyQuota:null,message:''};
  if(!context.configured) { result.message='Run setupDatabase to create or repair the EmailQueue headers.';return result; }
  try {
    result.retriesInstalled=ScriptApp.getProjectTriggers().some(trigger=>trigger.getHandlerFunction()==='processEmailQueue');
    result.remainingDailyQuota=MailApp.getRemainingDailyQuota();
    result.canSend=result.remainingDailyQuota>0;
    result.message=result.retriesInstalled
      ? (result.canSend?'Email sending and scheduled retries are available.':'Emails remain queued until daily recipient quota is available.')
      : 'Run installEmailRetryTrigger to enable scheduled retries.';
  } catch (_) { result.message='Mail or trigger authorization is incomplete. Run installEmailRetryTrigger as the deployment owner.'; }
  return result;
}
function installEmailRetryTrigger_(ss) {
  const context=emailContext_(ss);
  if(!context.configured)throw Error('Run setupDatabase to initialize EmailQueue.');
  const remainingDailyQuota=MailApp.getRemainingDailyQuota(); // Authorizes sending; sends nothing.
  if(!ScriptApp.getProjectTriggers().some(trigger=>trigger.getHandlerFunction()==='processEmailQueue')) {
    ScriptApp.newTrigger('processEmailQueue').timeBased().everyMinutes(5).create();
  }
  return {remainingDailyQuota};
}
function installEmailRetryTrigger() {
  const lock=LockService.getScriptLock();lock.waitLock(30000);
  try {
    const ss=SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('MBL_SHEET_ID'));
    const status=installEmailRetryTrigger_(ss);
    console.log('Email retries installed for existing queued messages only. No emails sent during installation. Remaining daily recipient quota: '+status.remainingDailyQuota+'.');
  } finally { lock.releaseLock(); }
}
function processEmailQueue() {
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(25000))return;
  try {
    const ss=SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('MBL_SHEET_ID'));
    const context=emailContext_(ss), registrations=ss.getSheetByName('Registrations');
    if(!context.configured)return;
    assertTable_(registrations,REG_HEADERS);
    const records=records_(registrations,REG_KEYS);
    // Only explicit outbox entries are considered. Never backfill historical teams.
    let handled=0;
    for(const item of context.rows) {
      if(!['queued','sending'].includes(item.state))continue;
      if(handled>=5)break;
      handled++;
      const record=records.find(row=>row.registrationId===item.registrationId);
      if(!record) { markEmail_(context.sheet,item,'cancelled','Registration is no longer present. No message was sent.');continue; }
      attemptEmail_(context.sheet,item,record);
    }
  } catch (_) { console.log('Email retry could not complete. Check account authorization and EmailQueue. No message is automatically resent after an uncertain attempt.'); }
  finally { try { SpreadsheetApp.flush(); } catch (_) {} lock.releaseLock(); }
}
