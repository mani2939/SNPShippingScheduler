export const ledgerCodes={sales:'Sales',other_income:'Other income',cogs:'Cost of goods sold',operating:'Operating expenses',depreciation:'Depreciation',interest:'Interest expense',tax_expense:'Tax expense',equipment:'Fixed assets / equipment',inventory:'Inventory asset',receivables:'Accounts receivable',payables:'Accounts payable',loans:'Loans payable',vat:'VAT control',capital:'Owner capital',opening:'Opening equity',drawings:'Owner drawings',clearing:'Transfer clearing'} as const;
export type LedgerCode=keyof typeof ledgerCodes;
export const categories={
 sales:{label:'Sales income',code:'sales',sign:1,vat:true},other_income:{label:'Other income',code:'other_income',sign:1,vat:true},
 cogs:{label:'Cost of goods sold',code:'cogs',sign:-1,vat:true},operating:{label:'Operating expense',code:'operating',sign:-1,vat:true},
 equipment:{label:'Equipment purchase',code:'equipment',sign:-1,vat:true},inventory:{label:'Inventory purchase (asset)',code:'inventory',sign:-1,vat:true},
 interest:{label:'Interest paid',code:'interest',sign:-1,vat:false},tax:{label:'Tax expense paid',code:'tax_expense',sign:-1,vat:false},
 loan_in:{label:'Loan received',code:'loans',sign:1,vat:false},loan_out:{label:'Loan repayment',code:'loans',sign:-1,vat:false},
 capital:{label:'Owner funds introduced',code:'capital',sign:1,vat:false},drawings:{label:'Owner drawings / dividends',code:'drawings',sign:-1,vat:false},
 vat_paid:{label:'VAT payment',code:'vat',sign:-1,vat:false},vat_refund:{label:'VAT refund',code:'vat',sign:1,vat:false},
 sales_refund:{label:'Customer refund',code:'sales',sign:-1,vat:true},expense_refund:{label:'Expense refund',code:'operating',sign:1,vat:true},
 transfer_in:{label:'Transfer in (clearing)',code:'clearing',sign:1,vat:false},transfer_out:{label:'Transfer out (clearing)',code:'clearing',sign:-1,vat:false},
} as const;
export type AccountingCategory=keyof typeof categories;
export function accountingMoney(value:unknown,signed=false){
 if(typeof value!=='string'||!(signed?/^-?\d{1,8}(\.\d{1,2})?$/:/^\d{1,8}(\.\d{1,2})?$/).test(value))throw Error('Enter a valid amount with up to two decimal places.');
 const negative=value.startsWith('-'),parts=value.replace('-','').split('.');return (Number(parts[0])*100+Number((parts[1]||'').padEnd(2,'0')))*(negative?-1:1);
}
export function accountingDate(value:unknown):string{
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value<'2000-01-01'||value>'2100-12-31'||!Number.isFinite(Date.parse(value+'T12:00:00Z'))||new Date(value+'T12:00:00Z').toISOString().slice(0,10)!==value)throw Error('Choose a valid accounting date between 2000 and 2100.');return value;
}
export function accountingText(value:unknown,label:string,max=500){if(typeof value!=='string'||value.trim().length<2||value.trim().length>max||/[\u0000-\u001f\u007f]/.test(value))throw Error(`Enter a valid ${label} (2–${max} characters).`);return value.trim();}
export function accountingVAT(gross:number,enabled:boolean){return enabled?Math.round(gross/6):0;}
