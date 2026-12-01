import {accountingDate,accountingMoney,categories,type AccountingCategory} from './accounting-fields.ts';
export function parseAccountingCSV(text:string){
 if(text.length>1000000)throw Error('CSV must be under 1 MB.');const rows:string[][]=[];let row:string[]=[],cell='',quoted=false;
 text=text.replace(/^\uFEFF/,'');for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else if(quoted)quoted=false;else if(!cell)quoted=true;else throw Error('Unexpected quote in CSV.');}else if(c===','&&!quoted){row.push(cell);cell='';}else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);if(row.some(v=>v.trim()))rows.push(row);row=[];cell='';}else cell+=c;}
 if(quoted)throw Error('CSV contains an unclosed quote.');row.push(cell);if(row.some(v=>v.trim()))rows.push(row);
 if(rows.length<2||rows.length>501)throw Error('CSV needs a header and 1–500 transaction rows.');const headers=rows.shift()!.map(h=>h.trim());if(headers.length>50||headers.some(h=>!h)||new Set(headers).size!==headers.length)throw Error('Use unique, non-empty CSV column headers (maximum 50).');if(rows.some(r=>r.length!==headers.length))throw Error('CSV rows must have the same number of columns as the header.');return {headers,rows};
}
export type CSVMapping={date:string;description:string;amount:string;incoming:string;outgoing:string;externalId:string;currency:string;dateFormat:'iso'|'uk'};
export function guessAccountingMapping(headers:string[]):CSVMapping{
 const match=(names:string[])=>headers.find(h=>names.includes(h.toLowerCase().replace(/[^a-z0-9]/g,'')))||'';
 return {date:match(['date','transactiondate','completeddate']),description:match(['description','transactiondescription','details','name','reference']),amount:match(['amount','amountgbp','total']),incoming:match(['moneyin','paidin','credit','credits','incoming']),outgoing:match(['moneyout','paidout','debit','debits','outgoing']),externalId:match(['transactionid','id']),currency:match(['currency']),dateFormat:'uk'};
}
function csvMoney(value:string){const v=value.trim().replace(/£/g,'').replace(/,/g,'');return accountingMoney(v.startsWith('(')&&v.endsWith(')')?'-'+v.slice(1,-1):v,true);}
export function mapAccountingCSV(parsed:ReturnType<typeof parseAccountingCSV>,mapping:CSVMapping){
 const index=(name:string)=>parsed.headers.indexOf(name),at=(r:string[],name:string)=>index(name)<0?'':r[index(name)].trim();
 if(index(mapping.date)<0||index(mapping.description)<0||(!mapping.amount&&(!mapping.incoming||!mapping.outgoing)))throw Error('Map the date, description and amount (or both money-in/out columns).');
 return parsed.rows.map((r,i)=>{
  try{
   const currency=at(r,mapping.currency).toUpperCase();if(currency&&currency!=='GBP')throw Error('Only GBP transactions can be imported.');
   let date=at(r,mapping.date);if(mapping.dateFormat==='uk'&&/^\d{1,2}[/-]\d{1,2}[/-]\d{4}$/.test(date)){const [d,m,y]=date.split(/[/-]/);date=`${y}-${m.padStart(2,'0')}-${d.padStart(2,'0')}`;}date=accountingDate(date);
   let amount=0;if(mapping.amount)amount=csvMoney(at(r,mapping.amount));else{const incoming=csvMoney(at(r,mapping.incoming)||'0'),outgoing=csvMoney(at(r,mapping.outgoing)||'0');if(incoming<0||outgoing<0||(incoming&&outgoing))throw Error('Use one non-negative money-in or money-out value.');amount=incoming-outgoing;}
   if(!amount)throw Error('Amount must not be zero.');const description=at(r,mapping.description);if(description.length<2||description.length>500)throw Error('Description must be 2–500 characters.');
   return {date,description,amount:(Math.abs(amount)/100).toFixed(2),direction:amount>0?1:-1,category:'' as AccountingCategory|'',vatEnabled:false,externalId:at(r,mapping.externalId)};
  }catch(e){throw Error(`CSV row ${i+2}: ${e instanceof Error?e.message:'Invalid transaction.'}`);}
 });
}
export function csvCategoryOptions(direction:number){return Object.entries(categories).filter(([,c])=>c.sign===direction);}
