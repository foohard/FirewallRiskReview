// Portable review files are explicit downloads. No account, local database or password recovery.
import { analyzeMapped } from './mapping.js?v=d683aedd90';
import { trackerStatuses } from './tracker-xlsx.js?v=1cbb1b03e6';
const encode = text => new TextEncoder().encode(text);
const magic=encode('FRR1');
export const MAX_REVIEW = 32 * 1024 * 1024;
const invalid = () => new Error('Choose a valid Firewall Risk Review .frr file.');
const date = s => typeof s==='string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;
const signature = row => row.findings.map(f=>f.code+'-'+f.priority).join(',');
function checkAPI() {
  if (!globalThis.crypto?.subtle) throw new Error('Open this tool over HTTPS in a browser that supports Web Crypto.');
}
async function fileKey(password,salt,usage) {
  const input=await crypto.subtle.importKey('raw',encode(password),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},input,
    {name:'AES-GCM',length:256},false,[usage]);
}

export async function saveReview(result, password) {
  checkAPI();
  if (typeof password!=='string' || password.trim().length<12 || password.length>256)
    throw new Error('Use a new passphrase between 12 and 256 characters.');
  const decisions=result.rows.filter(r=>r.findings.length && (r.reviewStatus || r.memo || r.nextDate))
    .map(r=>({line:r.line,status:r.reviewStatus || 'Open',memo:r.memo || '',nextDate:r.nextDate || '',flags:signature(r)}));
  if (decisions.some(item=>typeof item.memo!=='string' || item.memo.length>600 || !trackerStatuses.includes(item.status)))
    throw new Error('Check your review statuses and shorten notes to 600 characters or fewer.');
  if (decisions.some(item=>item.nextDate && !date(item.nextDate))) throw new Error('Enter valid next review dates before saving.');
  const body=encode(JSON.stringify({version:1,data:result.data,mapping:result.mapping,sample:result.sample,
    saved:new Date().toISOString().slice(0,10), decisions}));
  if (body.byteLength+48>MAX_REVIEW) throw new Error('The review exceeds 32 MiB. Shorten long notes or export the tracker.');
  const salt=crypto.getRandomValues(new Uint8Array(16)), iv=crypto.getRandomValues(new Uint8Array(12));
  const key=await fileKey(password,salt,'encrypt');
  const bytes=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:magic},key,body);
  const file=new Uint8Array(32+bytes.byteLength);
  file.set(magic);file.set(salt,4);file.set(iv,20);file.set(new Uint8Array(bytes),32);
  return file;
}

// Recalculate from source at today's date. Saved statuses are the user's notes, never approval evidence.
export function reconstruct(payload) {
  if (!payload || payload.version!==1 || typeof payload.sample!=='boolean' || !date(payload.saved) ||
      !payload.mapping || !Array.isArray(payload.decisions) || payload.decisions.length>5000) throw invalid();
  const {data,mapping,sample,saved}=payload;
  const result=analyzeMapped(data,mapping);
  const rows=new Map(result.rows.map(r=>[r.line,r]));
  const today=new Date().toISOString().slice(0,10);
  let reopened=0;
  for(const item of payload.decisions) {
    const row=rows.get(item?.line);
    if (!row || !trackerStatuses.includes(item.status) || typeof item.memo!=='string' || item.memo.length>600 ||
        typeof item.flags!=='string' || typeof item.nextDate!=='string' || (item.nextDate && !date(item.nextDate))) throw invalid();
    rows.delete(item.line);
    if(!row.findings.length) throw new Error('A saved decision no longer matches an active finding. Keep your file and review the original export.');
    row.memo=item.memo;row.nextDate=item.nextDate;
    const stale=signature(row)!==item.flags || (item.nextDate && item.nextDate<=today);
    if(stale && ['Reviewed as intended','Reviewed and risk accepted','Remediated'].includes(item.status)){
      row.reviewStatus='In review';row.previousStatus=item.status;reopened++;
    }else row.reviewStatus=item.status;
  }
  return {...result,data,mapping,sample,saved,reopened,date:today};
}

export async function openReview(input,password) {
  checkAPI();
  const file=new Uint8Array(input);
  if(file.length<=48 || file.length>MAX_REVIEW || magic.some((n,i)=>file[i]!==n)) throw invalid();
  if(!password || password.length>256) throw new Error('Enter the passphrase you used when saving this review.');
  const key=await fileKey(password,file.slice(4,20),'decrypt');
  let payload;
  try {
    const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:file.slice(20,32),additionalData:magic},key,file.subarray(32));
    payload=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  } catch {throw new Error('We couldn\'t open this review. Check your passphrase and make sure you selected the original .frr file.');}
  return reconstruct(payload);
}
