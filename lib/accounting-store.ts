import {randomUUID,createHash} from 'node:crypto';
import type {CustomerDB} from './customer-store.ts';
import {inventoryAccount,type InventoryAccount} from './inventory-accounts.ts';
import {inventoryUUID} from './inventory-store.ts';
import {accountingDate,accountingMoney,accountingText,accountingVAT,categories,ledgerCodes,type AccountingCategory,type LedgerCode} from './accounting-fields.ts';
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
type Line={code:string;bank_id:string|null;amount_pence:number};
type Posting={id:string;account:InventoryAccount;request_id:string;request_hash:string;entry_date:string;description:string;source:string;bank_id:string|null;category:string;amount_pence:number;vat_pence:number;import_key:string|null;lines:Line[]};
function uuid(v:unknown){if(!inventoryUUID(v))throw Error('Choose a valid accounting record.');return v;}
async function bank(db:CustomerDB,account:InventoryAccount,id:unknown,lock=true){const row=(await db.query(`SELECT *,opening_date::text AS opening_date FROM accounting_banks WHERE account=$1 AND id=$2${lock?' FOR SHARE':''}`,[account,uuid(id)])).rows[0];if(!row)throw Error('Accounting bank account not found.');return row;}
function dateAfter(date:string,opening:string){if(date<opening)throw Error('Choose a transaction date on or after the bank opening date.');}
async function insertPostings(db:CustomerDB,postings:Posting[],skipDuplicates=false){
 if(!postings.length)return 0;
 const payload=postings.map(({lines,...rest})=>rest);
 const result=await db.query(`INSERT INTO accounting_journals(id,account,request_id,request_hash,entry_date,description,source,bank_id,category,amount_pence,vat_pence,import_key)
 SELECT id,account,request_id,request_hash,entry_date,description,source,bank_id,category,amount_pence,vat_pence,import_key FROM jsonb_to_recordset($1::jsonb)
 AS x(id uuid,account text,request_id uuid,request_hash text,entry_date date,description text,source text,bank_id uuid,category text,amount_pence bigint,vat_pence bigint,import_key text)
 ${skipDuplicates?'ON CONFLICT(account,bank_id,import_key) DO NOTHING':''} RETURNING id`,[JSON.stringify(payload)]);
 const ids=new Set(result.rows.map(r=>r.id)),lines=postings.filter(p=>ids.has(p.id)).flatMap(p=>p.lines.map(l=>({id:randomUUID(),account:p.account,journal_id:p.id,...l})));
 if(lines.length)await db.query(`INSERT INTO accounting_lines(id,account,journal_id,code,bank_id,amount_pence)
 SELECT id,account,journal_id,code,bank_id,amount_pence FROM jsonb_to_recordset($1::jsonb) AS x(id uuid,account text,journal_id uuid,code text,bank_id uuid,amount_pence bigint)`,[JSON.stringify(lines)]);
 return ids.size;
}
function posting(account:InventoryAccount,input:Record<string,unknown>,source:string,bankId:string|null,lines:Line[],category:string,amount:number,vat=0,importKey:string|null=null):Posting{
 const date=accountingDate(input.date),description=accountingText(input.description,'description');
 return {id:randomUUID(),account,request_id:uuid(input.requestId),request_hash:hash([date,description,source,bankId,category,amount,vat,lines]),entry_date:date,description,source,bank_id:bankId,category,amount_pence:amount,vat_pence:vat,import_key:importKey,lines};
}
async function idempotent(db:CustomerDB,p:Posting){
 await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`accounting:${p.account}:${p.request_id}`]);
 const old=(await db.query('SELECT id,request_hash FROM accounting_journals WHERE account=$1 AND request_id=$2',[p.account,p.request_id])).rows[0];
 if(old){if(old.request_hash!==p.request_hash)throw Error('This accounting request changed. Refresh before retrying.');return old.id;}
 await insertPostings(db,[p]);return p.id;
}
function cashPosting(account:InventoryAccount,b:any,input:Record<string,unknown>,source='manual',importKey:string|null=null){
 const category=input.category;if(typeof category!=='string'||!Object.hasOwn(categories,category))throw Error('Choose a transaction category.');
 const c=categories[category as AccountingCategory],gross=accountingMoney(input.amount);if(gross<=0)throw Error('Enter an amount greater than zero.');
 if(typeof input.vatEnabled!=='boolean')throw Error('Choose whether VAT applies.');if(input.vatEnabled&&!c.vat)throw Error('Choose VAT only for a trading income, expense or purchase category.');
 const vat=accountingVAT(gross,input.vatEnabled),signed=c.sign*gross,date=accountingDate(input.date);dateAfter(date,b.opening_date);
 const lines:Line[]=[{code:'bank',bank_id:b.id,amount_pence:signed},{code:c.code,bank_id:null,amount_pence:-c.sign*(gross-vat)}];if(vat)lines.push({code:'vat',bank_id:null,amount_pence:-c.sign*vat});
 return posting(account,input,source,b.id,lines,category,signed,vat,importKey);
}
export async function createAccountingBank(db:CustomerDB,input:Record<string,unknown>){
 const account=inventoryAccount(input.account),id=uuid(input.requestId),name=accountingText(input.name,'bank account name',80),institution=accountingText(input.institution,'bank name',80),date=accountingDate(input.date),opening=accountingMoney(input.openingBalance,true);
 const reference=input.reference==null?'':String(input.reference).trim();if(reference.length>80||/[\u0000-\u001f\u007f]/.test(reference))throw Error('Enter a shorter bank reference.');
 await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`accounting-bank:${account}:${id}`]);
 const old=(await db.query('SELECT *,opening_date::text AS opening_date FROM accounting_banks WHERE id=$1',[id])).rows[0];
 if(old){if(old.account!==account||old.name!==name||old.institution!==institution||old.reference!==reference||old.opening_date!==date||Number(old.opening_pence)!==opening)throw Error('This bank account request changed. Refresh before retrying.');return old.id;}
 await db.query('INSERT INTO accounting_banks(id,account,name,institution,reference,opening_date,opening_pence) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,account,name,institution,reference,date,opening]);
 if(opening)await insertPostings(db,[posting(account,{requestId:randomUUID(),date,description:`Opening balance: ${name}`},'opening',id,[{code:'bank',bank_id:id,amount_pence:opening},{code:'opening',bank_id:null,amount_pence:-opening}],'opening',opening)]);
 return id;
}
export async function renameAccountingBank(db:CustomerDB,input:Record<string,unknown>){
 const account=inventoryAccount(input.account),b=await bank(db,account,input.bankId),name=accountingText(input.name,'bank account name',80),institution=accountingText(input.institution,'bank name',80);
 const reference=typeof input.reference==='string'?input.reference.trim():'';if(reference.length>80||/[\u0000-\u001f\u007f]/.test(reference))throw Error('Enter a shorter bank reference.');
 await db.query('UPDATE accounting_banks SET name=$3,institution=$4,reference=$5 WHERE account=$1 AND id=$2',[account,b.id,name,institution,reference]);return b.id;
}
export async function recordAccountingTransaction(db:CustomerDB,input:Record<string,unknown>){const account=inventoryAccount(input.account),b=await bank(db,account,input.bankId);return idempotent(db,cashPosting(account,b,input));}
export async function recordAccountingTransfer(db:CustomerDB,input:Record<string,unknown>){
 const account=inventoryAccount(input.account);const ids=[uuid(input.bankId),uuid(input.toBankId)].sort();if(ids[0]===ids[1])throw Error('Choose two different bank accounts.');
 const banks=await db.query('SELECT *,opening_date::text AS opening_date FROM accounting_banks WHERE account=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR SHARE',[account,ids]);if(banks.rows.length!==2)throw Error('Accounting bank account not found.');
 const date=accountingDate(input.date);for(const b of banks.rows)dateAfter(date,b.opening_date);
 const amount=accountingMoney(input.amount);if(amount<=0)throw Error('Enter an amount greater than zero.');
 return idempotent(db,posting(account,input,'transfer',String(input.bankId),[{code:'bank',bank_id:String(input.bankId),amount_pence:-amount},{code:'bank',bank_id:String(input.toBankId),amount_pence:amount}],'transfer',-amount));
}
export async function recordAccountingJournal(db:CustomerDB,input:Record<string,unknown>){
 const account=inventoryAccount(input.account);if(!Array.isArray(input.lines)||input.lines.length<2||input.lines.length>20)throw Error('Enter between 2 and 20 journal lines.');
 const lines:Line[]=[];for(const row of input.lines){if(!row||typeof row!=='object')throw Error('Enter a valid journal line.');const debit=accountingMoney(row.debit||'0'),credit=accountingMoney(row.credit||'0');if((debit>0)===(credit>0))throw Error('Enter a debit or a credit on each line, not both.');
 const amount=debit-credit;if(typeof row.code!=='string')throw Error('Choose a ledger account.');if(row.code.startsWith('bank:')){const b=await bank(db,account,row.code.slice(5));dateAfter(accountingDate(input.date),b.opening_date);lines.push({code:'bank',bank_id:b.id,amount_pence:amount});}else{if(!Object.hasOwn(ledgerCodes,row.code))throw Error('Choose a valid ledger account.');lines.push({code:row.code,bank_id:null,amount_pence:amount});}}
 if(lines.reduce((sum,l)=>sum+l.amount_pence,0)!==0)throw Error('Journal debits and credits must balance exactly.');
 return idempotent(db,posting(account,input,'journal',null,lines,'journal',0));
}
export async function voidAccountingJournal(db:CustomerDB,input:Record<string,unknown>){
 const account=inventoryAccount(input.account),id=uuid(input.id),reason=accountingText(input.reason,'correction reason',300);
 if(!Number.isInteger(input.version))throw Error('Choose a valid entry version.');
 const row=(await db.query('SELECT * FROM accounting_journals WHERE account=$1 AND id=$2 FOR UPDATE',[account,id])).rows[0];if(!row)throw Error('Accounting entry not found.');if(row.source==='opening')throw Error('Use a balanced adjustment to correct an opening balance.');if(row.voided)return id;if(row.version!==input.version)throw Error('This accounting entry changed. Refresh before retrying.');
 await db.query('UPDATE accounting_journals SET voided=true,void_reason=$3,version=version+1 WHERE account=$1 AND id=$2',[account,id,reason]);return id;
}
export async function importAccountingRows(db:CustomerDB,input:Record<string,unknown>){
 const account=inventoryAccount(input.account),b=await bank(db,account,input.bankId);if(!Array.isArray(input.rows)||!input.rows.length||input.rows.length>500)throw Error('Import between 1 and 500 CSV rows.');
 const occurrences=new Map<string,number>(),seen=new Set<string>(),postings:Posting[]=[];
 for(const row of input.rows){if(!row||typeof row!=='object')throw Error('Enter valid CSV rows.');
 if(!Object.hasOwn(categories,String(row.category))||categories[row.category as AccountingCategory].sign!==row.direction)throw Error('Choose a category matching the money-in or money-out direction.');
 const canonical=[accountingDate(row.date),accountingText(row.description,'description'),accountingMoney(row.amount),row.category&&Object.hasOwn(categories,row.category)?categories[row.category as AccountingCategory].sign:0];
 const key=hash(canonical),n=(occurrences.get(key)||0)+1;occurrences.set(key,n);
 const external=typeof row.externalId==='string'?row.externalId.trim():'';if(external.length>200)throw Error('Enter a shorter transaction ID.');
 const importKey=hash(external?['bank-id',external]:[...canonical,n]);if(seen.has(importKey))throw Error('Duplicate transaction IDs found within the CSV.');seen.add(importKey);
 postings.push(cashPosting(account,b,{...row,requestId:randomUUID()},'csv',importKey));}
 // Serialize imports per bank. Both headers and lines are inserted in bulk;
 // duplicate source rows are skipped and the entire new batch commits atomically.
 await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`accounting-import:${account}:${b.id}`]);
 const imported=await insertPostings(db,postings,true);return {imported,skipped:postings.length-imported};
}
export type AccountingBank={id:string;name:string;institution:string;reference:string;opening_date:string;opening_pence:number;balance:number};
export type AccountingTransaction={id:string;entry_date:string;description:string;category:string;source:string;bank_name:string|null;amount_pence:number;vat_pence:number;voided:boolean;void_reason:string|null;version:number;lines:{code:string;bank_name:string|null;amount_pence:number}[]};
export type TrialLine={code:string;bank_id:string|null;balance:number};
export function accountingStatements(lines:TrialLine[]){
 const sums:Record<string,number>={};for(const l of lines)sums[l.code]=(sums[l.code]||0)+Number(l.balance);
 const revenue=(-((sums.sales||0)+(sums.other_income||0)))||0,cogs=sums.cogs||0,operating=(sums.operating||0)+(sums.depreciation||0),interest=sums.interest||0,tax=sums.tax_expense||0,profit=revenue-cogs-operating-interest-tax;
 const bankLines=lines.filter(l=>l.code==='bank'),cash=bankLines.reduce((a,l)=>a+Number(l.balance),0);
 const assets={bank:bankLines.reduce((a,l)=>a+Math.max(0,Number(l.balance)),0),inventory:sums.inventory||0,equipment:sums.equipment||0,receivables:sums.receivables||0,vat:Math.max(0,sums.vat||0),other:Math.max(0,sums.loans||0)+Math.max(0,sums.payables||0)+Math.max(0,sums.clearing||0)};
 const liabilities={overdraft:bankLines.reduce((a,l)=>a+Math.max(0,-Number(l.balance)),0),vat:Math.max(0,-(sums.vat||0)),loans:Math.max(0,-(sums.loans||0)),payables:Math.max(0,-(sums.payables||0)),clearing:Math.max(0,-(sums.clearing||0))};
 const assetTotal=Object.values(assets).reduce((a,n)=>a+n,0),liabilityTotal=Object.values(liabilities).reduce((a,n)=>a+n,0),capital=(-((sums.capital||0)+(sums.opening||0)+(sums.drawings||0)))||0,equity=capital+profit;
 return {revenue,cogs,grossProfit:revenue-cogs,operating,operatingProfit:revenue-cogs-operating,interest,tax,profit,cash,assets,liabilities,assetTotal,liabilityTotal,capital,retainedProfit:profit,equity,difference:assetTotal-liabilityTotal-equity};
}
export type AccountingStatement=ReturnType<typeof accountingStatements>;
async function trial(db:CustomerDB,account:InventoryAccount,to:string,from?:string){return (await db.query(`SELECT l.code,l.bank_id,COALESCE(sum(l.amount_pence),0) AS balance FROM accounting_lines l JOIN accounting_journals j ON j.id=l.journal_id AND j.account=l.account WHERE l.account=$1 AND NOT j.voided AND j.entry_date<=$2::date AND ($3::date IS NULL OR j.entry_date>=$3::date) GROUP BY l.code,l.bank_id`,[account,to,from||null])).rows.map(r=>({...r,balance:Number(r.balance)})) as TrialLine[];}
export async function accountingData(db:CustomerDB,params:URLSearchParams){
 const account=inventoryAccount(params.get('account')),from=accountingDate(params.get('from')),to=accountingDate(params.get('to'));if(from>to)throw Error('Choose an end date on or after the start date.');
 const rawPage=params.get('page')||'0',search=(params.get('search')||'').trim(),bankId=params.get('bankId')||null;if(!/^\d{1,5}$/.test(rawPage)||search.length>100)throw Error('Choose valid accounting filters.');if(bankId)await bank(db,account,bankId,false);
 const page=Number(rawPage),year=Number(to.slice(0,4)),lastMonth=new Date(to+'T12:00:00Z');lastMonth.setUTCDate(0);const comparison=lastMonth.toISOString().slice(0,10),priorYear=`${year-1}-12-31`;
 const balance=accountingStatements(await trial(db,account,to)),previous=accountingStatements(await trial(db,account,comparison)),yearOpening=accountingStatements(await trial(db,account,priorYear)),period=accountingStatements(await trial(db,account,to,from));
 const banks=(await db.query(`SELECT b.id,b.name,b.institution,b.reference,b.opening_date::text,b.opening_pence,COALESCE((SELECT sum(l.amount_pence) FROM accounting_lines l JOIN accounting_journals j ON j.id=l.journal_id WHERE l.account=b.account AND l.bank_id=b.id AND NOT j.voided AND j.entry_date<=$2::date),0) AS balance FROM accounting_banks b WHERE b.account=$1 ORDER BY b.name`,[account,to])).rows.map(b=>({...b,opening_pence:Number(b.opening_pence),balance:Number(b.balance)})) as AccountingBank[];
 const where=`WHERE j.account=$1 AND j.entry_date BETWEEN $2::date AND $3::date AND ($4::uuid IS NULL OR EXISTS(SELECT 1 FROM accounting_lines l WHERE l.journal_id=j.id AND l.bank_id=$4)) AND ($5='' OR strpos(lower(j.description||' '||j.category),lower($5))>0)`;
 const values=[account,from,to,bankId,search];
 const transactions=(await db.query(`SELECT j.id,j.entry_date::text,j.description,j.category,j.source,CASE WHEN $4::uuid IS NULL THEN b.name ELSE (SELECT name FROM accounting_banks WHERE id=$4 AND account=$1) END AS bank_name,CASE WHEN $4::uuid IS NULL THEN j.amount_pence ELSE COALESCE((SELECT sum(amount_pence) FROM accounting_lines WHERE journal_id=j.id AND bank_id=$4),0) END AS amount_pence,j.vat_pence,j.voided,j.void_reason,j.version,(SELECT jsonb_agg(jsonb_build_object('code',l.code,'bank_name',lb.name,'amount_pence',l.amount_pence)) FROM accounting_lines l LEFT JOIN accounting_banks lb ON lb.id=l.bank_id AND lb.account=l.account WHERE l.journal_id=j.id AND l.account=j.account) AS lines FROM accounting_journals j LEFT JOIN accounting_banks b ON b.id=j.bank_id AND b.account=j.account ${where} ORDER BY j.entry_date DESC,j.created_at DESC,j.id DESC LIMIT 25 OFFSET $6`,[...values,page*25])).rows.map(r=>({...r,amount_pence:Number(r.amount_pence),vat_pence:Number(r.vat_pence)})) as AccountingTransaction[];
 const total=Number((await db.query(`SELECT count(*) AS n FROM accounting_journals j ${where}`,values)).rows[0].n);
 const monthLines=(await db.query(`SELECT EXTRACT(MONTH FROM j.entry_date)::int AS month,l.code,sum(l.amount_pence) AS balance FROM accounting_lines l JOIN accounting_journals j ON j.id=l.journal_id AND j.account=l.account WHERE l.account=$1 AND NOT j.voided AND EXTRACT(YEAR FROM j.entry_date)=$2 GROUP BY 1,l.code`,[account,year])).rows;
 const monthly=Array.from({length:12},(_,i)=>({month:i+1,...accountingStatements(monthLines.filter(r=>r.month===i+1).map(r=>({code:r.code,bank_id:null,balance:Number(r.balance)})))}));
 const cash=(await db.query(`SELECT COALESCE(sum(l.amount_pence) FILTER(WHERE l.amount_pence>0),0) AS incoming,COALESCE(-sum(l.amount_pence) FILTER(WHERE l.amount_pence<0),0) AS outgoing FROM accounting_lines l JOIN accounting_journals j ON j.id=l.journal_id AND j.account=l.account WHERE l.account=$1 AND l.code='bank' AND NOT j.voided AND j.source NOT IN ('opening','transfer') AND j.category NOT IN ('transfer_in','transfer_out') AND NOT (j.source='journal' AND NOT EXISTS(SELECT 1 FROM accounting_lines x WHERE x.journal_id=j.id AND x.code<>'bank')) AND j.entry_date BETWEEN $2::date AND $3::date`,[account,from,to])).rows[0];
 return {account,from,to,comparison,priorYear,period,balance,previous,yearOpening,banks,transactions,total,page,monthly,year,cash:{incoming:Number(cash.incoming),outgoing:Number(cash.outgoing)}};
}
export type AccountingData=Awaited<ReturnType<typeof accountingData>>;
