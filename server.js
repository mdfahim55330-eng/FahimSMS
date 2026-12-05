require('dotenv').config();
const express = require('express');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const { parse } = require('csv-parse/sync');
const { pool, initDb } = require('./db');

if (process.env.NODE_ENV === 'production' && (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32)) {
  throw new Error('Set SESSION_SECRET to a random value of at least 32 characters in production.');
}
const app = express();
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(session({
  store: new PgSession({ pool, tableName: 'session', createTableIfMissing: true }),
  secret: process.env.SESSION_SECRET || 'local-development-only-change-this-secret',
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 8*60*60*1000 }
}));
app.use(express.static('public'));
app.use('/api/auth', rateLimit({ windowMs: 15*60*1000, limit: 30 }));
const asyncRoute = fn => (req,res,next) => Promise.resolve(fn(req,res,next)).catch(next);
const auth = (req,res,next) => req.session.user ? next() : res.status(401).json({error:'Please sign in.'});
const admin = (req,res,next) => req.session.user?.role === 'admin' ? next() : res.status(403).json({error:'Administrator access required.'});
const validPhone = p => /^\+?[0-9]{10,15}$/.test(String(p).replace(/[\s()-]/g,''));

app.get('/api/health', asyncRoute(async(req,res) => {
  await pool.query('SELECT 1'); res.json({ok:true, app:'FahimSMS', database:'connected'});
}));
app.post('/api/auth/login', asyncRoute(async(req,res) => {
  const email=String(req.body.email||'').trim().toLowerCase(), password=String(req.body.password||'');
  const q=await pool.query('SELECT id,name,email,password_hash,role FROM users WHERE email=$1 AND active=true',[email]);
  if(!q.rowCount || !await bcrypt.compare(password,q.rows[0].password_hash)) return res.status(401).json({error:'Email or password is incorrect.'});
  const u=q.rows[0]; req.session.user={id:u.id,name:u.name,email:u.email,role:u.role};
  res.json({user:req.session.user});
}));
app.post('/api/auth/logout',(req,res)=>req.session.destroy(()=>res.json({ok:true})));
app.get('/api/me',(req,res)=>res.json({user:req.session.user||null}));
app.post('/api/auth/users',auth,admin,asyncRoute(async(req,res)=>{
  const {name,email,password,role='user'}=req.body;
  if(!name||!email||!password||String(password).length<10) return res.status(400).json({error:'Name, email and a password of at least 10 characters are required.'});
  const hash=await bcrypt.hash(password,12);
  const q=await pool.query('INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,$3,$4) RETURNING id,name,email,role',[name,String(email).toLowerCase(),hash,role==='admin'?'admin':'user']);
  res.status(201).json(q.rows[0]);
}));
app.get('/api/dashboard',auth,asyncRoute(async(req,res)=>{
  const [contacts,campaigns,logs,groups]=await Promise.all([
    pool.query('SELECT COUNT(*)::int n FROM contacts'),
    pool.query('SELECT COUNT(*)::int n FROM campaigns'),
    pool.query("SELECT COUNT(*) FILTER(WHERE status='sent')::int sent, COUNT(*) FILTER(WHERE status='failed')::int failed, COUNT(*)::int total FROM sms_logs"),
    pool.query('SELECT COUNT(DISTINCT group_name)::int n FROM contacts')
  ]);
  res.json({contacts:contacts.rows[0].n,campaigns:campaigns.rows[0].n,groups:groups.rows[0].n,...logs.rows[0],provider:process.env.SMS_PROVIDER||'disabled'});
}));
app.get('/api/contacts',auth,asyncRoute(async(req,res)=>{
  const q=await pool.query('SELECT * FROM contacts ORDER BY created_at DESC LIMIT 1000');res.json(q.rows);
}));
app.post('/api/contacts',auth,asyncRoute(async(req,res)=>{
  const {name='',phone,group_name='General'}=req.body;
  if(!validPhone(phone)) return res.status(400).json({error:'Enter a valid phone number with country code where needed.'});
  const p=String(phone).replace(/[\s()-]/g,'');
  const q=await pool.query('INSERT INTO contacts(name,phone,group_name) VALUES($1,$2,$3) ON CONFLICT(phone) DO UPDATE SET name=EXCLUDED.name,group_name=EXCLUDED.group_name RETURNING *',[name,p,group_name||'General']);
  res.status(201).json(q.rows[0]);
}));
app.delete('/api/contacts/:id',auth,asyncRoute(async(req,res)=>{await pool.query('DELETE FROM contacts WHERE id=$1',[req.params.id]);res.json({ok:true});}));
app.post('/api/contacts/import',auth,asyncRoute(async(req,res)=>{
  const rows=parse(String(req.body.csv||''),{skip_empty_lines:true,relax_column_count:true});
  let added=0,skipped=0;
  for(const row of rows.slice(1,5001)){
    const [name,phone,group='General']=row;
    if(!validPhone(phone)){skipped++;continue;}
    const p=String(phone).replace(/[\s()-]/g,'');
    const q=await pool.query('INSERT INTO contacts(name,phone,group_name) VALUES($1,$2,$3) ON CONFLICT(phone) DO NOTHING',[name||'',p,group||'General']);
    q.rowCount?added++:skipped++;
  }
  res.json({added,skipped});
}));
app.get('/api/groups',auth,asyncRoute(async(req,res)=>{const q=await pool.query('SELECT group_name,COUNT(*)::int count FROM contacts GROUP BY group_name ORDER BY group_name');res.json(q.rows);}));
app.get('/api/campaigns',auth,asyncRoute(async(req,res)=>{const q=await pool.query('SELECT * FROM campaigns ORDER BY created_at DESC LIMIT 200');res.json(q.rows);}));
app.post('/api/campaigns',auth,asyncRoute(async(req,res)=>{
  const {title,message,group_name='All Contacts'}=req.body;
  if(!title||!message) return res.status(400).json({error:'Campaign title and message are required.'});
  const contacts=group_name==='All Contacts'
    ? await pool.query('SELECT phone FROM contacts')
    : await pool.query('SELECT phone FROM contacts WHERE group_name=$1',[group_name]);
  if(!contacts.rowCount) return res.status(400).json({error:'No contacts found for this audience.'});
  const c=await pool.query("INSERT INTO campaigns(title,message,recipient_count,status,provider,created_by) VALUES($1,$2,$3,'queued',$4,$5) RETURNING *",[title,message,contacts.rowCount,process.env.SMS_PROVIDER||'disabled',req.session.user.id]);
  for(const person of contacts.rows) await pool.query('INSERT INTO sms_logs(campaign_id,phone,message,status,error) VALUES($1,$2,$3,$4,$5)',[c.rows[0].id,person.phone,message,'queued','Waiting for an approved SMS gateway']);
  res.status(201).json({...c.rows[0],notice:'Campaign saved to queue. No SMS was sent because a live provider API is not configured.'});
}));
app.get('/api/reports',auth,asyncRoute(async(req,res)=>{
 const q=await pool.query('SELECT l.*,c.title campaign_title FROM sms_logs l LEFT JOIN campaigns c ON c.id=l.campaign_id ORDER BY l.created_at DESC LIMIT 500');res.json(q.rows);
}));
app.get('/api/templates',auth,asyncRoute(async(req,res)=>{const q=await pool.query('SELECT * FROM templates ORDER BY created_at DESC');res.json(q.rows);}));
app.post('/api/templates',auth,asyncRoute(async(req,res)=>{const {name,message}=req.body;if(!name||!message)return res.status(400).json({error:'Name and message required.'});const q=await pool.query('INSERT INTO templates(name,message) VALUES($1,$2) RETURNING *',[name,message]);res.status(201).json(q.rows[0]);}));
app.get('/api/settings',auth,(req,res)=>res.json({provider:process.env.SMS_PROVIDER||'disabled',senderId:process.env.SMS_SENDER_ID||'',sendingEnabled:false,reason:'Configure an approved provider API on the hosting environment before enabling delivery.'}));
app.get('*',(req,res)=>res.sendFile(require('path').join(__dirname,'public','index.html')));
app.use((err,req,res,next)=>{console.error(err);res.status(err.code==='23505'?409:500).json({error:err.code==='23505'?'This record already exists.':'Server error. Check server logs.'});});
const port=process.env.PORT||3000;
initDb().then(()=>app.listen(port,()=>console.log('FahimSMS listening on '+port))).catch(err=>{console.error('Database initialization failed:',err);process.exit(1);});
