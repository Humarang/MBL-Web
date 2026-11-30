"""MBL registration application. Python 3.10+; Google Sheets / Drive; WSGI-compatible."""
import base64, binascii, csv, hashlib, hmac, io, json, mimetypes, os, re, secrets, sys, uuid
from datetime import datetime, timezone
from pathlib import Path
from socketserver import ThreadingMixIn
from urllib.parse import urlparse
from urllib.request import Request, build_opener, HTTPRedirectHandler
from urllib.error import URLError, HTTPError
from wsgiref.simple_server import WSGIServer, WSGIRequestHandler, make_server

ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / 'public'
DATA = Path(os.environ.get('MBL_DATA_DIR', ROOT / 'data')).resolve()
MAX_PROOF = 8 * 1024 * 1024
MAX_BODY = 12 * 1024 * 1024
ONLINE = os.environ.get('MBL_ONLINE') == '1'
if DATA == PUBLIC or PUBLIC in DATA.parents:
    raise RuntimeError('MBL_DATA_DIR must be outside the public directory')
DATA.mkdir(parents=True, exist_ok=True, mode=0o700)
PASSWORD = os.environ.get('MBL_ADMIN_PASSWORD', '')
if ONLINE and len(PASSWORD) < 16:
    raise RuntimeError('Set MBL_ADMIN_PASSWORD to a strong password (at least 16 characters) before online deployment.')
if not PASSWORD:
    pwfile = DATA / 'admin-password.txt'
    if not pwfile.exists():
        try:
            fd = os.open(pwfile, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, 'w') as f: f.write(secrets.token_urlsafe(24)+'\n')
        except FileExistsError: pass
    PASSWORD = pwfile.read_text().strip()
if not PASSWORD: raise RuntimeError('Admin password cannot be empty')

FIELDS = {'teamName':60,'captainEmail':120,'contactNumber':30,'captainName':80,'captainMlbbId':40,'player1':80,'player2':80,'player3':80,'player4':80,'player5':80,'sub1':80,'sub2':80,'coachName':80}
OPTIONAL = {'sub1','sub2','coachName'}
CHECKS = ['paymentConfirmed','ageConfirmed','rulesAccepted','privacyAccepted']
STATUSES = {'Pending review','Confirmed','Waitlisted','Declined'}
PROOF_TYPES = {'image/png':'.png','image/jpeg':'.jpg','image/webp':'.webp'}

def utc(): return datetime.now(timezone.utc).isoformat(timespec='seconds')
class APIError(Exception):
    def __init__(self, status, message): self.status, self.message = status, message

class GoogleRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        # ContentService returns a one-time Google-hosted JSON URL. Never forward
        # the shared secret to arbitrary redirect destinations or login pages.
        u=urlparse(newurl)
        if u.scheme!='https' or u.hostname!='script.googleusercontent.com' or u.port not in (None,443) or u.username or u.password or code not in (301,302,303):
            raise HTTPError(req.full_url,502,'Unexpected Google redirect',headers,fp)
        return super().redirect_request(req,fp,code,msg,headers,newurl)

def google_config():
    url=os.environ.get('MBL_SHEETS_URL','')
    key=os.environ.get('MBL_SHEETS_SECRET','')
    if not url or not key:
        config={}
        file=DATA/'google-config.json'
        if file.exists():
            try: config=json.loads(file.read_text(encoding='utf-8'))
            except (OSError,ValueError): raise APIError(503,'Google database configuration is invalid. Contact the organiser.')
        if not isinstance(config,dict): raise APIError(503,'Google database configuration is invalid.')
        url=url or config.get('url','')
        key=key or config.get('key','')
    if not isinstance(url,str) or not re.fullmatch(r'https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec',url) or not isinstance(key,str) or not re.fullmatch(r'[0-9a-fA-F]{64}',key):
        raise APIError(503,'Google database not configured. Contact the organiser or save offline and retry later.')
    return url,key

def _valid_time(value):
    if not isinstance(value,str): return False
    try: return datetime.fromisoformat(value.replace('Z','+00:00')).tzinfo is not None
    except ValueError: return False

def _cloud_data_valid(action, data, sent):
    # A generic HTTP 200 or HTML login page is never accepted as a saved entry.
    if action=='register':
        return data.get('registrationId')==sent.get('registrationId') and isinstance(data.get('status'),str) and data['status'] in STATUSES and _valid_time(data.get('receivedAt'))
    if action=='status': return data.get('registrationId')==sent.get('registrationId') and data.get('status')==sent.get('status')
    if action=='contact': return data.get('id')==sent.get('id') and data.get('saved') is True
    if action=='ping':
        return data.get('connected') is True and data.get('database')=='Google Sheets' and isinstance(data.get('sheetUrl'),str) and re.fullmatch(r'https://docs\.google\.com/spreadsheets/d/[A-Za-z0-9_-]+/edit',data['sheetUrl']) is not None
    if action=='list':
        rows=data.get('registrations')
        return isinstance(rows,list) and all(isinstance(r,dict) and all(isinstance(r.get(k),str) for k in [*FIELDS,'registrationId','receivedAt','updatedAt','proofName','proofType']) and isinstance(r.get('status'),str) and r['status'] in STATUSES and all(isinstance(r.get(k),bool) for k in CHECKS) for r in rows)
    if action=='inquiries':
        rows=data.get('inquiries')
        return isinstance(rows,list) and all(isinstance(r,dict) and all(isinstance(r.get(k),str) for k in ['id','received_at','name','email','subject','message']) for r in rows)
    if action=='proof': return isinstance(data.get('proofType'),str) and data['proofType'] in PROOF_TYPES and isinstance(data.get('proofBase64'),str)
    return False

def google_call(action,data=None):
    url,key=google_config()
    data=data or {}
    request=Request(url, data=json.dumps({'key':key,'action':action,'data':data or {}},ensure_ascii=False).encode('utf-8'), headers={'Content-Type':'application/json','Accept':'application/json'}, method='POST')
    try:
        with build_opener(GoogleRedirect()).open(request,timeout=45) as response:
            raw=response.read(MAX_BODY+1)
        if len(raw)>MAX_BODY: raise ValueError('Oversized response')
        result=json.loads(raw)
        if not isinstance(result,dict) or not isinstance(result.get('ok'),bool): raise ValueError('Unexpected response')
    except (URLError,TimeoutError,OSError,ValueError):
        raise APIError(503,'Google Sheets is unreachable. Save offline or retry the same reference when connected.')
    if not result['ok']:
        code=result.get('code')
        if code not in (400,404,409,413,503): code=503
        message=result.get('error','Google database request failed.') if code!=503 else 'Google database unavailable or not authorised. Save offline or retry later; contact the organiser if it persists.'
        raise APIError(code,message)
    if result.get('code') not in (200,201) or not isinstance(result.get('data'),dict): raise APIError(503,'Invalid Google database response. Retry the same reference.')
    if not _cloud_data_valid(action,result['data'],data): raise APIError(503,'The database response could not be verified. Retry the same reference or contact the organiser.')
    return result['code'],result['data']

def connection_status():
    result={'configured':False,'connected':False,'database':'Google Sheets'}
    try: google_config()
    except APIError:
        result['message']='Database setup is required. Run CONFIGURE-GOOGLE.bat on the host or set the Google environment variables.'
        return result
    result['configured']=True
    try:
        _,check=google_call('ping')
        result.update(connected=True,sheetUrl=check['sheetUrl'],message='Connected. Registrations and payment evidence can be saved to the configured Google account.')
        automation=check.get('emailAutomation')
        if isinstance(automation,dict): result['emailAutomation']=automation
    except APIError:
        result['message']='Configured, but connection verification failed. Check the deployment, private key, spreadsheet columns and Google account permissions.'
    return result

def reply(start, status, body, content_type='application/json; charset=utf-8', headers=()):
    labels={200:'OK',201:'Created',400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',405:'Method Not Allowed',409:'Conflict',413:'Payload Too Large',415:'Unsupported Media Type',500:'Internal Server Error',503:'Service Unavailable'}
    if isinstance(body, (dict,list)): body=json.dumps(body,ensure_ascii=False).encode()
    elif isinstance(body,str): body=body.encode()
    common=[('Content-Type',content_type),('Content-Length',str(len(body))),('X-Content-Type-Options','nosniff'),('X-Frame-Options','DENY'),('Referrer-Policy','same-origin'),('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'"),('Cache-Control','no-store')]
    if ONLINE: common.append(('Strict-Transport-Security','max-age=31536000'))
    start(f'{status} {labels[status]}',common+list(headers));return [body]

def read_json(e, limit=MAX_BODY):
    if e.get('CONTENT_TYPE','').split(';')[0].strip().lower() != 'application/json':
        raise APIError(415,'Use the website form to submit JSON.')
    try: length=int(e.get('CONTENT_LENGTH','0'))
    except ValueError: raise APIError(400,'Invalid request size.')
    if length<1: raise APIError(400,'Empty request.')
    if length>limit: raise APIError(413,'Submission is too large. Maximum payment image size is 8 MB.')
    try: data=json.loads(e['wsgi.input'].read(length))
    except (ValueError, UnicodeError): raise APIError(400,'Invalid request data.')
    if not isinstance(data,dict): raise APIError(400,'Invalid request data.')
    return data

def text_field(d, name, max_len, required=True):
    value=d.get(name,'')
    if not isinstance(value,str): raise APIError(400,f'Invalid {name}.')
    value=value.strip()
    if (required and not value) or len(value)>max_len or '\x00' in value or any(0xd800<=ord(ch)<=0xdfff for ch in value): raise APIError(400,f'Check {name}: required fields must be complete and within their length limit.')
    return value

def email_check(email):
    if not re.fullmatch(r'[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+',email): raise APIError(400,'Please provide a valid email address.')

def valid_uuid(value):
    try:
        parsed=uuid.UUID(value)
        if parsed.version!=4: raise ValueError('UUID version')
    except (ValueError, TypeError, AttributeError): raise APIError(400,'Invalid registration reference.')
    return str(parsed)

def proof_check(d):
    typ=d.get('paymentScreenshotContentType'); raw=d.get('paymentScreenshotBase64')
    if not isinstance(typ,str) or typ not in PROOF_TYPES or not isinstance(raw,str): raise APIError(400,'Attach a PNG, JPG or WebP payment screenshot.')
    if len(raw)>((MAX_PROOF+2)//3)*4: raise APIError(413,'Payment screenshot exceeds 8 MB.')
    try: proof=base64.b64decode(raw,validate=True)
    except (ValueError,binascii.Error): raise APIError(400,'Payment screenshot could not be read.')
    if len(proof)>MAX_PROOF: raise APIError(413,'Payment screenshot exceeds 8 MB.')
    signatures={'image/png':proof.startswith(b'\x89PNG\r\n\x1a\n') and proof[12:16]==b'IHDR' and proof.endswith(b'IEND\xaeB`\x82'),'image/jpeg':proof.startswith(b'\xff\xd8\xff') and proof.endswith(b'\xff\xd9'),'image/webp':proof.startswith(b'RIFF') and proof[8:12]==b'WEBP' and len(proof)>=20}
    if not signatures[typ]: raise APIError(400,'Payment screenshot does not match the selected image format.')
    name=text_field(d,'paymentScreenshotFileName',255).replace('\\','/').split('/')[-1]
    if not name: raise APIError(400,'Payment screenshot needs a filename.')
    return proof,typ,name

def submit_registration(d):
    if d.get('website'): raise APIError(400,'Invalid submission.')
    rid=valid_uuid(d.get('registrationId'))
    payload={k:text_field(d,k,n,k not in OPTIONAL) for k,n in FIELDS.items()}
    email_check(payload['captainEmail'])
    for k in CHECKS:
        if d.get(k) is not True: raise APIError(400,'Confirm payment, eligibility, rules and privacy declarations.')
        payload[k]=True
    proof,typ,name=proof_check(d)
    canonical=json.dumps(payload,sort_keys=True,ensure_ascii=False)
    digest=hashlib.sha256(canonical.encode()+b'\0'+typ.encode()+b'\0'+name.encode()+b'\0'+proof).hexdigest()
    return google_call('register',{'registrationId':rid,'payload':payload,'digest':digest,'proofName':name,'proofType':typ,'proofBase64':base64.b64encode(proof).decode('ascii')})

def submit_contact(d):
    if d.get('website'): raise APIError(400,'Invalid submission.')
    vals={k:text_field(d,k,n) for k,n in [('name',80),('email',120),('subject',160),('message',4000)]}
    email_check(vals['email'])
    vals['id']=valid_uuid(d['contactId']) if 'contactId' in d else str(uuid.uuid4())
    return google_call('contact',vals)

def authenticated(e):
    try:
        auth=e.get('HTTP_AUTHORIZATION',''); scheme,encoded=auth.split(' ',1)
        user,pw=base64.b64decode(encoded,validate=True).decode('utf-8').split(':',1)
        return scheme.lower()=='basic' and hmac.compare_digest(user.encode(),b'admin') and hmac.compare_digest(pw.encode(),PASSWORD.encode())
    except (ValueError,UnicodeError,binascii.Error): return False

def protected(start):
    return reply(start,401,{'error':'Organiser login required. Username: admin.'},headers=[('WWW-Authenticate','Basic realm="MBL Organisers", charset="UTF-8"')])

def list_regs():
    return google_call('list')[1]['registrations']

def csv_safe(value):
    text=str(value)
    return "'"+text if text.lstrip().startswith(('=','+','-','@','\t','\r','\n')) else text

def export_csv():
    rows=list_regs();buf=io.StringIO(newline=''); fields=['registrationId','receivedAt','status','updatedAt',*FIELDS,*CHECKS,'proofName','proofType']
    w=csv.DictWriter(buf,fieldnames=fields); w.writeheader()
    for row in rows: w.writerow({k:csv_safe(row.get(k,'')) for k in fields})
    return ('\ufeff'+buf.getvalue()).encode('utf-8')

def update_status(rid,d):
    rid=valid_uuid(rid); status=d.get('status')
    if not isinstance(status,str) or status not in STATUSES: raise APIError(400,'Invalid review status.')
    return google_call('status',{'registrationId':rid,'status':status})[1]

def serve_file(start,path):
    # Only serve files in the dedicated public directory; never serve database or source.
    target=(PUBLIC/path).resolve()
    if not target.is_relative_to(PUBLIC) or not target.is_file(): raise APIError(404,'Page not found.')
    typ=mimetypes.guess_type(target.name)[0] or 'application/octet-stream'
    if typ.startswith('text/') or typ=='application/javascript':typ+='; charset=utf-8'
    return reply(start,200,target.read_bytes(),typ)

def application(e,start):
    try:
        method=e.get('REQUEST_METHOD','GET'); path=e.get('PATH_INFO','/')
        if path=='/admin' or path=='/admin.html' or path.startswith('/api/admin/'):
            if not authenticated(e): return protected(start)
            if path in ('/admin','/admin.html') and method=='GET':return serve_file(start,'admin.html')
            if path=='/api/admin/connection' and method=='GET':return reply(start,200,connection_status())
            if path=='/api/admin/registrations' and method=='GET':return reply(start,200,{'registrations':list_regs()})
            if path=='/api/admin/inquiries' and method=='GET':
                return reply(start,200,google_call('inquiries')[1])
            if path=='/api/admin/export.csv' and method=='GET':return reply(start,200,export_csv(),'text/csv; charset=utf-8',[('Content-Disposition','attachment; filename="MBL-registrations.csv"')])
            m=re.fullmatch(r'/api/admin/registrations/([0-9a-f-]+)/(proof|status)',path)
            if m:
                rid=valid_uuid(m[1]); action=m[2]
                if action=='proof' and method=='GET':
                    row=google_call('proof',{'registrationId':rid})[1]
                    if row.get('proofType') not in PROOF_TYPES: raise APIError(503,'Invalid payment proof response.')
                    try: proof=base64.b64decode(row['proofBase64'],validate=True)
                    except (TypeError,ValueError,binascii.Error): raise APIError(503,'Invalid payment proof response.')
                    if not proof or len(proof)>MAX_PROOF: raise APIError(503,'Invalid payment proof response.')
                    return reply(start,200,proof,row['proofType'],[('Content-Disposition',f'attachment; filename="{rid}{PROOF_TYPES[row["proofType"]]}"')])
                if action=='status' and method=='POST':
                    if e.get('HTTP_X_MBL_ADMIN')!='1':raise APIError(403,'Missing organiser request token.')
                    return reply(start,200,update_status(rid,read_json(e,4096)))
            raise APIError(404,'Organiser endpoint not found.')
        if path=='/api/health' and method=='GET':return reply(start,200,{'ok':True})
        if path=='/api/registrations' and method=='POST':
            status,data=submit_registration(read_json(e));return reply(start,status,data)
        if path=='/api/contact' and method=='POST':
            status,data=submit_contact(read_json(e,32768));return reply(start,status,data)
        if path.startswith('/api/'): raise APIError(404,'Endpoint not found.')
        if method!='GET': raise APIError(405,'Method not allowed.')
        # Explicit root pages and assets only (including admin.js, not admin HTML aliases).
        name=path.lstrip('/') or 'index.html'
        if name in {'index.html','event.html','format.html','requirements.html','registration.html','gallery.html','sponsors.html','contact.html','privacy.html','style.css','style-redesign.css','design-app.js','site.js','registration-app.js','gallery.js','contact.js','admin.js','admin.css','sw.js'} or (name.startswith('assets/') and '..' not in name.split('/')):
            return serve_file(start,name)
        raise APIError(404,'Page not found.')
    except APIError as ex:return reply(start,ex.status,{'error':ex.message})
    except Exception as ex:
        print('Application error:',type(ex).__name__,file=sys.stderr)
        return reply(start,500,{'error':'Unexpected server error. Please retry or contact the organiser.'})

class ThreadedServer(ThreadingMixIn,WSGIServer): daemon_threads=True
class QuietHandler(WSGIRequestHandler):
    def log_message(self,format,*args):
        # Avoid recording registration references or credentials in local access logs.
        pass

if __name__=='__main__':
    if len(sys.argv)>1 and sys.argv[1]=='check-google':
        try:
            _,result=google_call('ping'); print('Connected:',result['database']); raise SystemExit(0)
        except APIError as e: print(e.message,file=sys.stderr); raise SystemExit(1)
    try: google_config()
    except APIError: print('Google Sheets is not configured. Run CONFIGURE-GOOGLE.bat or python configure_google.py. The website and offline saving still work.',flush=True)
    host=os.environ.get('MBL_HOST','127.0.0.1');port=int(os.environ.get('PORT','8000'))
    print(f'MBL website: http://{host}:{port}\nOrganiser dashboard: http://{host}:{port}/admin\nUsername: admin',flush=True)
    if not os.environ.get('MBL_ADMIN_PASSWORD'): print(f'Local admin password: {PASSWORD}\nPassword file: {DATA / "admin-password.txt"}',flush=True)
    print('Keep this window open. Ctrl+C to stop.',flush=True)
    with make_server(host,port,application,server_class=ThreadedServer,handler_class=QuietHandler) as httpd:
        try: httpd.serve_forever()
        except KeyboardInterrupt: pass
