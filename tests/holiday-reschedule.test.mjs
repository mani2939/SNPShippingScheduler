import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {migrate,readMigrations} from '../scripts/migrations.mjs';
const quiet=()=>{};
const client=db=>({query:async(sql,params)=>params?db.query(sql,params):(await db.exec(sql)).at(-1)});
async function fixture(){
 const db=new PGlite(),migrations=await readMigrations(),adapter=client(db);
 await migrate(adapter,migrations.filter(m=>m.name<'0025'),quiet);
 const insert=async(reference,date,slot,status='confirmed',override=false,urgent=false)=>{
  const id=randomUUID();
  await db.query(`INSERT INTO bookings(id,request_id,reference,name,email,dispatch_date,slot,timezone,status,admin_override,urgent,royal_mail_tracking)
   VALUES($1,$2,$3,'Customer','test@example.com',$4,$5,'Europe/London',$6,$7,$8,'AA123456789GB')`,[id,randomUUID(),reference,date,slot,status,override,urgent]);return id;
 };
 return{db,migrations,adapter,insert};
}
test('holiday migration preserves bookings and closed slots, allocates overflow, syncs urgent dates and runs once',async()=>{
 const f=await fixture();try{
  await f.insert('KEEP18','2026-12-18','slot-1');
  await f.insert('KEEP18EXTRA','2026-12-18','admin-1','confirmed',true);
  for(const slot of ['slot-2','admin-2'])await f.db.query('INSERT INTO blocked_slots(dispatch_date,slot) VALUES($1,$2)',['2026-12-18',slot]);
  const one=await f.insert('MOVE1','2026-12-21','slot-1');
  await f.insert('MOVE2','2026-12-21','slot-2','being_packed');
  const three=await f.insert('MOVE3','2026-12-21','slot-3','shipped',false,true);
  await f.insert('CANCELLED','2026-12-21','slot-1','cancelled');
  await f.insert('COMPLETED','2026-12-21','admin-8','completed',true);
  const customer=randomUUID();await f.db.query("INSERT INTO customers(id,name,email,password_hash) VALUES($1,'Customer','urgent@example.com','hash')",[customer]);
  await f.db.query("INSERT INTO urgent_requests(id,request_id,reference,customer_id,reason,status,assigned_date,booking_id) VALUES($1,$2,'URG-MOVE',$3,'Please dispatch urgently','approved','2026-12-21',$4)",[randomUUID(),randomUUID(),customer,three]);
  await f.db.query("INSERT INTO notifications(booking_id,channel,status) VALUES($1,'email','sent')",[one]);
  const before=(await f.db.query('SELECT * FROM bookings ORDER BY reference')).rows;
  assert.equal(await migrate(f.adapter,f.migrations,quiet),1);
  const after=(await f.db.query('SELECT * FROM bookings ORDER BY reference')).rows;
  assert.equal(after.length,before.length);
  for(const row of after){
   const original=before.find(b=>b.id===row.id);
   for(const key of ['id','request_id','reference','name','email','status','royal_mail_tracking','urgent','created_at'])assert.deepEqual(row[key],original[key]);
   assert.equal(row.dispatch_date,row.reference.startsWith('MOVE')?'2026-12-18':original.dispatch_date);
  }
  const moved=after.filter(r=>r.reference.startsWith('MOVE'));
  assert.deepEqual(moved.map(r=>r.slot).sort(),['admin-3','admin-4','slot-3']);
  assert.ok(moved.filter(r=>r.slot.startsWith('admin-')).every(r=>r.admin_override));
  assert.equal((await f.db.query('SELECT * FROM dispatch_reschedule_audit')).rows.length,3);
  assert.equal((await f.db.query('SELECT assigned_date FROM urgent_requests')).rows[0].assigned_date,'2026-12-18');
  assert.equal((await f.db.query('SELECT * FROM notifications')).rows.length,1,'No new messages');
  assert.equal(await migrate(f.adapter,f.migrations,quiet),0);
  assert.deepEqual((await f.db.query('SELECT * FROM bookings ORDER BY reference')).rows,after);
  for(const date of ['2026-12-21','2026-12-22','2027-01-03'])await assert.rejects(f.insert(randomUUID(),date,'admin-99','confirmed',true),/Dispatch is closed/);
  await assert.rejects(f.db.query("UPDATE bookings SET dispatch_date='2026-12-21' WHERE id=$1",[one]),/Dispatch is closed/);
  await f.db.query("UPDATE bookings SET dispatch_date=dispatch_date,status='cancelled' WHERE reference='COMPLETED'");
  await f.insert('REOPEN','2027-01-04','slot-1');
 }finally{await f.db.close();}
});
test('holiday move rolls back with a failed migration and succeeds with no source bookings',async()=>{
 const f=await fixture();try{
  const id=await f.insert('ROLLBACK','2026-12-21','slot-1');
  const migration=f.migrations.find(m=>m.name.startsWith('0025'));
  await assert.rejects(migrate(f.adapter,[...f.migrations.filter(m=>m.name<'0025'),{...migration,sql:migration.sql+'; SELECT * FROM missing_holiday_table;'}],quiet));
  assert.equal((await f.db.query('SELECT dispatch_date FROM bookings WHERE id=$1',[id])).rows[0].dispatch_date,'2026-12-21');
  assert.equal((await f.db.query("SELECT to_regclass('dispatch_reschedule_audit') AS name")).rows[0].name,null);
  await f.db.query("UPDATE bookings SET status='cancelled' WHERE id=$1",[id]);
  await migrate(f.adapter,f.migrations,quiet);
  assert.equal((await f.db.query('SELECT * FROM dispatch_reschedule_audit')).rows.length,0);
 }finally{await f.db.close();}
});
