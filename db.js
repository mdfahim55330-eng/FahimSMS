const {Pool}=require('pg'),bcrypt=require('bcryptjs');
const pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:process.env.DATABASE_URL&&!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)?{rejectUnauthorized:false}:false,max:10,idleTimeoutMillis:30000});
pool.on('error',e=>console.error('Unexpected PostgreSQL error:',e.message));
async function initDb(){
await pool.query(`
CREATE TABLE IF NOT EXISTS users(id BIGSERIAL PRIMARY KEY,name VARCHAR(120) NOT NULL,email VARCHAR(190) UNIQUE NOT NULL,password_hash TEXT NOT NULL,role VARCHAR(20) NOT NULL DEFAULT 'user',active BOOLEAN NOT NULL DEFAULT TRUE,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS contacts(id BIGSERIAL PRIMARY KEY,name VARCHAR(120) NOT NULL DEFAULT '',phone VARCHAR(20) NOT NULL,group_name VARCHAR(100) NOT NULL DEFAULT 'General',created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),UNIQUE(phone));
CREATE TABLE IF NOT EXISTS campaigns(id BIGSERIAL PRIMARY KEY,title VARCHAR(160) NOT NULL,message TEXT NOT NULL,recipient_count INTEGER NOT NULL DEFAULT 0,status VARCHAR(30) NOT NULL DEFAULT 'draft',provider VARCHAR(50) NOT NULL DEFAULT 'disabled',created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS sms_logs(id BIGSERIAL PRIMARY KEY,campaign_id BIGINT REFERENCES campaigns(id) ON DELETE SET NULL,phone VARCHAR(20) NOT NULL,message TEXT NOT NULL,status VARCHAR(30) NOT NULL DEFAULT 'queued',provider_message_id TEXT,error TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS templates(id BIGSERIAL PRIMARY KEY,name VARCHAR(120) NOT NULL,message TEXT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS incoming_sms(id BIGSERIAL PRIMARY KEY,sender_phone VARCHAR(20) NOT NULL,message TEXT NOT NULL,received_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS auto_reply_rules(id BIGSERIAL PRIMARY KEY,keyword VARCHAR(160) NOT NULL,reply TEXT NOT NULL,active BOOLEAN NOT NULL DEFAULT TRUE,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE INDEX IF NOT EXISTS idx_sms_logs_created ON sms_logs(created_at DESC);CREATE INDEX IF NOT EXISTS idx_contacts_group ON contacts(group_name);
`);
await pool.query("ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS schedule_at TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS sender_type VARCHAR(30) NOT NULL DEFAULT 'non-masking'");
const email=(process.env.ADMIN_EMAIL||'admin@example.com').toLowerCase(),password=process.env.ADMIN_PASSWORD;
if(!password||password.length<12)throw new Error('Set ADMIN_PASSWORD to a strong password of at least 12 characters before startup.');
const exists=await pool.query('SELECT id FROM users WHERE email=$1',[email]);if(!exists.rowCount){const hash=await bcrypt.hash(password,12);await pool.query('INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,$3,$4)',[process.env.ADMIN_NAME||'Administrator',email,hash,'admin']);console.log('Initial admin created:',email)}else if(String(process.env.ADMIN_PASSWORD_RESET||'').toLowerCase()==='true'){const hash=await bcrypt.hash(password,12);await pool.query('UPDATE users SET password_hash=$1,active=TRUE,role=\'admin\',name=$2 WHERE email=$3',[hash,process.env.ADMIN_NAME||'Administrator',email]);console.log('Admin password reset from environment for:',email)}
}
module.exports={pool,initDb};
