"""Run from project root: python -m unittest discover -s tests -v.
Uses a mock Google API and never writes to production data."""
import base64, io, json, os, tempfile, unittest, uuid
from pathlib import Path
from unittest.mock import patch, Mock
from wsgiref.util import setup_testing_defaults

TMP=tempfile.TemporaryDirectory()
os.environ['MBL_DATA_DIR']=TMP.name
os.environ['MBL_ADMIN_PASSWORD']='test-only-password-long'
os.environ['MBL_ONLINE']='0'
import server
AUTH='Basic '+base64.b64encode(b'admin:test-only-password-long').decode()
# 1x1 PNG test fixture
PNG=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF7sAAAAASUVORK5CYII=')

def request(path,method='GET',body=None,auth=False,admin_header=False):
    env={}; setup_testing_defaults(env);env['PATH_INFO']=path;env['REQUEST_METHOD']=method
    raw=json.dumps(body).encode() if body is not None else b''
    env['wsgi.input']=io.BytesIO(raw);env['CONTENT_LENGTH']=str(len(raw));env['CONTENT_TYPE']='application/json'
    if auth:env['HTTP_AUTHORIZATION']=AUTH
    if admin_header:env['HTTP_X_MBL_ADMIN']='1'
    result={}
    def start(status,headers):result['code']=int(status.split()[0]);result['headers']=dict(headers)
    content=b''.join(server.application(env,start));return result['code'],content,result['headers']

def payload(team='TEST ONLY'):
    return {'registrationId':str(uuid.uuid4()),'teamName':team,'captainEmail':'test@example.com','contactNumber':'0210000000','captainName':'Test Captain','captainMlbbId':'123456 (7890)',**{f'player{i}':f'Test Player {i}' for i in range(1,6)},**{k:True for k in server.CHECKS},'sub1':'','sub2':'','coachName':'','paymentScreenshotFileName':'test.png','paymentScreenshotContentType':'image/png','paymentScreenshotBase64':base64.b64encode(PNG).decode()}

class FakeGoogle:
    def __init__(self): self.regs={}; self.inquiries={}
    def __call__(self,action,d=None):
        d=d or {}
        if action=='ping':return 200,{'connected':True,'database':'Google Sheets','sheetUrl':'https://docs.google.com/spreadsheets/d/testSheet/edit'}
        if action=='register':
            rid=d['registrationId']; old=self.regs.get(rid)
            if old:
                if old['digest']!=d['digest']: raise server.APIError(409,'Conflicting reference')
                return 200,{'registrationId':rid,'receivedAt':old['receivedAt'],'status':old['status'],'duplicateRetry':True}
            now=server.utc(); self.regs[rid]={**d['payload'],**{k:d[k] for k in ('registrationId','digest','proofName','proofType','proofBase64')},'receivedAt':now,'updatedAt':now,'status':'Pending review'}
            return 201,{'registrationId':rid,'receivedAt':now,'status':'Pending review'}
        if action=='list':return 200,{'registrations':[{k:v for k,v in r.items() if k not in ('proofBase64','digest')} for r in self.regs.values()]}
        if action=='proof':
            r=self.regs[d['registrationId']];return 200,{k:r[k] for k in ('proofType','proofBase64')}
        if action=='status':
            r=self.regs[d['registrationId']]
            if d['status']=='Confirmed' and r['status']!='Confirmed' and sum(x['status']=='Confirmed' for x in self.regs.values())>=16:raise server.APIError(409,'Full')
            r['status']=d['status'];return 200,d
        if action=='contact':self.inquiries[d['id']]={**d,'received_at':server.utc()};return 201,{'id':d['id'],'saved':True}
        if action=='inquiries':return 200,{'inquiries':list(self.inquiries.values())}
        raise AssertionError(action)

class TestMBL(unittest.TestCase):
    def setUp(self):
        self.google=FakeGoogle();p=patch('server.google_call',side_effect=self.google);p.start();self.addCleanup(p.stop)
    def test_registration_proof_retry_and_review(self):
        p=payload();code,body,_=request('/api/registrations','POST',p);self.assertEqual(code,201);self.assertEqual(json.loads(body)['status'],'Pending review')
        self.assertEqual(request('/api/registrations','POST',p)[0],200)
        self.assertEqual(len(json.loads(request('/api/admin/registrations',auth=True)[1])['registrations']),1)
        # Gateway reads the proof from the cloud service.
        rid=p['registrationId'];path=f'/api/admin/registrations/{rid}'
        self.assertEqual(request(path+'/proof',auth=True)[1],PNG)
        self.assertEqual(request(path+'/proof')[0],401)
        self.assertEqual(request(path+'/status','POST',{'status':'Confirmed'},auth=True)[0],403)
        self.assertEqual(request(path+'/status','POST',{'status':'Confirmed'},auth=True,admin_header=True)[0],200)
        self.assertIn(b'Confirmed',request('/api/admin/export.csv',auth=True)[1])
        changed=dict(p,teamName='Different team');self.assertEqual(request('/api/registrations','POST',changed)[0],409)
    def test_connection_status_is_private_and_truthful(self):
        self.assertEqual(request('/api/admin/connection')[0],401)
        with patch('server.google_config',side_effect=server.APIError(503,'Missing secret')):
            info=json.loads(request('/api/admin/connection',auth=True)[1])
            self.assertFalse(info['configured']);self.assertFalse(info['connected'])
            self.assertNotIn('sheetUrl',info)
        with patch('server.google_config',return_value=('https://script.google.com/macros/s/test/exec','a'*64)):
            info=json.loads(request('/api/admin/connection',auth=True)[1])
            self.assertTrue(info['configured']);self.assertTrue(info['connected'])
            self.assertEqual(info['sheetUrl'],'https://docs.google.com/spreadsheets/d/testSheet/edit')
            self.assertNotIn('a'*64,json.dumps(info))
            with patch('server.google_call',side_effect=server.APIError(503,'Unavailable')):
                info=json.loads(request('/api/admin/connection',auth=True)[1])
                self.assertTrue(info['configured']);self.assertFalse(info['connected'])

    def test_malformed_private_proof_returns_controlled_error(self):
        p=payload();request('/api/registrations','POST',p)
        with patch('server.google_call',return_value=(200,{'proofType':'image/png','proofBase64':'not base64'})):
            self.assertEqual(request('/api/admin/registrations/'+p['registrationId']+'/proof',auth=True)[0],503)

    def test_cloud_unavailable_not_success(self):
        with patch('server.google_call',side_effect=server.APIError(503,'Offline')):
            self.assertEqual(request('/api/registrations','POST',payload())[0],503)
    def test_validation(self):
        p=payload();self.assertEqual(request('/api/registrations','POST',dict(p,paymentConfirmed=False))[0],400)
        self.assertEqual(request('/api/registrations','POST',dict(p,captainEmail='wrong'))[0],400)
        for address in ['first@example.com,second@example.com','first@example.com;second@example.com','Test <test@example.com>','test@example.com\nBcc:other@example.com']:
            self.assertEqual(request('/api/registrations','POST',dict(p,captainEmail=address))[0],400)
        self.assertEqual(request('/api/registrations','POST',dict(p,player2=' '))[0],400)
        self.assertEqual(request('/api/registrations','POST',dict(p,paymentScreenshotBase64='aGVsbG8='))[0],400)
        self.assertEqual(request('/api/registrations','POST',dict(p,website='bot'))[0],400)
        self.assertEqual(request('/api/registrations','POST',dict(p,paymentScreenshotFileName='/'))[0],400)
        self.assertEqual(request('/api/registrations','POST',dict(p,teamName='\ud800'))[0],400)
    def test_auth_and_paths(self):
        for url in ['/admin','/admin.html','/api/admin/connection','/api/admin/registrations','/api/admin/inquiries','/api/admin/export.csv']:self.assertEqual(request(url)[0],401)
        for url in ['/data/google-config.json','/google-apps-script/Code.gs','/server.py','/assets/../admin.html','/assets/../../server.py']:self.assertEqual(request(url)[0],404)
        self.assertEqual(request('/admin',auth=True)[0],200)
        for url in ['/','/event.html','/format.html','/requirements.html','/registration.html','/gallery.html','/sponsors.html','/contact.html','/sw.js','/assets/arena.webp']:self.assertEqual(request(url)[0],200)
    def test_team_limit(self):
        for i in range(17):
            p=payload(f'Team {i}');self.assertEqual(request('/api/registrations','POST',p)[0],201)
            result=request(f'/api/admin/registrations/{p["registrationId"]}/status','POST',{'status':'Confirmed'},auth=True,admin_header=True)
            self.assertEqual(result[0],200 if i<16 else 409)
    def test_contact_and_csv_safety(self):
        p=payload('=1+1');self.assertEqual(request('/api/registrations','POST',p)[0],201);self.assertIn(b"'=1+1",request('/api/admin/export.csv',auth=True)[1])
        self.assertEqual(request('/api/contact','POST',{'name':'Test','email':'test@example.com','subject':'Test','message':'Test only'})[0],201)
        self.assertIn(b'Test only',request('/api/admin/inquiries',auth=True)[1])
class GoogleTransportTests(unittest.TestCase):
    def setUp(self):
        self.config=patch('server.google_config',return_value=('https://script.google.com/macros/s/test/exec','a'*64))
        self.config.start();self.addCleanup(self.config.stop)

    def call_with_reply(self,action,body,data=None):
        raw=body if isinstance(body,bytes) else json.dumps(body).encode()
        response=Mock();response.read.side_effect=lambda n:raw[:n]
        response.__enter__=Mock(return_value=response);response.__exit__=Mock(return_value=False)
        opener=Mock();opener.open.return_value=response
        with patch('server.build_opener',return_value=opener):
            return server.google_call(action,data)

    def test_google_success_requires_a_complete_matching_receipt(self):
        rid=str(uuid.uuid4());sent={'registrationId':rid}
        receipt={'registrationId':rid,'receivedAt':'2026-11-27T00:00:00.000Z','status':'Pending review'}
        self.assertEqual(self.call_with_reply('register',{'ok':True,'code':201,'data':receipt},sent)[0],201)
        for data in [{},dict(receipt,registrationId=str(uuid.uuid4())),dict(receipt,status=[]),dict(receipt,receivedAt='not a date')]:
            with self.assertRaises(server.APIError) as raised:self.call_with_reply('register',{'ok':True,'code':201,'data':data},sent)
            self.assertEqual(raised.exception.status,503)

    def test_saved_receipt_can_report_queued_or_uncertain_email(self):
        rid=str(uuid.uuid4());sent={'registrationId':rid}
        for state in ['queued','unknown','sent','not_configured']:
            email={'receipt':{'status':state,'to':'test@example.com'},'confirmation':{'status':'not_queued','to':'test@example.com'}}
            receipt={'registrationId':rid,'receivedAt':'2026-11-27T00:00:00.000Z','status':'Pending review','email':email}
            code,data=self.call_with_reply('register',{'ok':True,'code':201,'data':receipt},sent)
            self.assertEqual(code,201);self.assertEqual(data['email']['receipt']['status'],state)

    def test_html_login_pages_and_quota_errors_cannot_be_success(self):
        for body in [b'<html>Google sign in</html>',{'ok':False,'code':403,'error':'Bad key'}, {'ok':True,'code':200,'data':{}}]:
            with self.assertRaises(server.APIError) as raised:self.call_with_reply('ping',body)
            self.assertEqual(raised.exception.status,503)

    def test_content_service_redirect_drops_body_and_rejects_other_hosts(self):
        request=server.Request('https://script.google.com/macros/s/test/exec',data=b'private body',headers={'Content-Type':'application/json'},method='POST')
        redirect=server.GoogleRedirect()
        follow=redirect.redirect_request(request,None,302,'Found',{},'https://script.googleusercontent.com/macros/echo?example=1')
        self.assertEqual(follow.get_method(),'GET');self.assertIsNone(follow.data)
        self.assertIsNone(follow.get_header('Content-type'))
        for destination in ['https://accounts.google.com/signin','https://example.com/','http://script.googleusercontent.com/x','https://script.googleusercontent.com:444/x']:
            with self.assertRaises(server.HTTPError):redirect.redirect_request(request,None,302,'Found',{},destination)

    def test_invalid_cloud_collection_shape_is_not_reported_as_empty_data(self):
        with self.assertRaises(server.APIError) as raised:self.call_with_reply('list',{'ok':True,'code':200,'data':{'registrations':[{'teamName':'Invalid'}]}})
        self.assertEqual(raised.exception.status,503)

class GoogleConfigurationTests(unittest.TestCase):
    def test_environment_settings_override_invalid_local_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory=Path(tmp);(directory/'google-config.json').write_text('not json')
            with patch('server.DATA',directory),patch.dict(os.environ,{'MBL_SHEETS_URL':'https://script.google.com/macros/s/test/exec','MBL_SHEETS_SECRET':'a'*64}):
                self.assertEqual(server.google_config()[1],'a'*64)

if __name__=='__main__':unittest.main()
