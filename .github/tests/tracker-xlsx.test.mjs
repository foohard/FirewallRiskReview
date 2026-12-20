import test from 'node:test';
import assert from 'node:assert/strict';
import { crc32 } from 'node:zlib';
import { trackerXlsx, trackerStatuses } from '../../tracker-xlsx.js';

// Verify the archive through the central directory rather than depending on an Excel package.
function unpack(data) {
  assert.ok(data instanceof Uint8Array);
  const b = Buffer.from(data);
  const end = b.length-22;
  assert.equal(b.readUInt32LE(end),0x06054b50);
  let cursor = b.readUInt32LE(end+16);
  assert.equal(cursor+b.readUInt32LE(end+12),end);
  const members = new Map();
  for (let i=0;i<b.readUInt16LE(end+10);i++) {
    assert.equal(b.readUInt32LE(cursor),0x02014b50);
    const offset=b.readUInt32LE(cursor+42);
    assert.equal(b.readUInt32LE(offset),0x04034b50);
    const size=b.readUInt32LE(cursor+24);
    const n=b.readUInt16LE(cursor+28);
    const path=b.toString('utf8',cursor+46,cursor+46+n);
    assert.equal(path,b.toString('utf8',offset+30,offset+30+n));
    const start=offset+30+n;
    const value=b.subarray(start,start+size);
    assert.equal(crc32(value),b.readUInt32LE(cursor+16));
    members.set(path,value.toString('utf8'));
    cursor+=46+n;
  }
  assert.equal(cursor,end);
  return members;
}

test('The risk decision is a real dropdown with guidance, independent from the finding',()=>{
  const headers=['Input line','Status','Review priority','Findings','Risk owner','Approval reference','Next review date'];
  const table=[headers,['2','Open','High','Check source'],['3','Reviewed and risk accepted','Medium','Check usage']];
  const members=unpack(trackerXlsx(table));
  assert.equal(members.size,7);
  const sheet=members.get('xl/worksheets/sheet1.xml');
  const guide=members.get('xl/worksheets/sheet2.xml');
  assert.match(sheet, /autoFilter ref="A1:G3"/);
  assert.match(sheet, /state="frozen"/);
  assert.match(sheet, /dataValidation type="list"[^>]+showDropDown="0"[^>]+sqref="B2:B3"/);
  const list=sheet.match(/<formula1>"([^"]+)"<\/formula1>/)[1];
  assert.ok(list.length<=255);
  assert.deepEqual(list.split(','),trackerStatuses);
  assert.ok(trackerStatuses.includes('Reviewed and risk accepted'));
  for (const status of trackerStatuses) assert.ok(guide.includes(status));
  assert.match(guide,/authorized risk owner approves/);
  assert.match(guide,/next review date/);
  assert.match(sheet,/>Reviewed and risk accepted<.*>Medium<.*>Check usage</);
  assert.deepEqual(table[1],['2','Open','High','Check source']);
});

test('The workbook uses only literal text, even for hostile or malformed data',()=>{
  const members=unpack(trackerXlsx([['Rule name','Status'],['=1+1','Open'],['<f>"&" 🚗\u0001\ud800</f>','In review'],['_x000A_','Remediated']]));
  const sheet=members.get('xl/worksheets/sheet1.xml');
  assert.match(sheet,/t="inlineStr"><is><t xml:space="preserve">=1\+1</);
  assert.match(sheet,/&lt;f&gt;"&amp;" 🚗&lt;\/f&gt;/);
  assert.match(sheet,/_x005F_x000A_/);
  for (const part of members.values()) assert.doesNotMatch(part,/<f[ >]|<hyperlink|TargetMode="External"|\u0001|\ufffd/i);
});

test('Status validation follows the header and supports header-only and 5,000-row results',()=>{
  const headers=[...Array.from({length:26},(_,i)=>'Column '+i),'Status'];
  assert.match(unpack(trackerXlsx([headers])).get('xl/worksheets/sheet1.xml'),/sqref="AA2:AA2"/);
  const table=[['Status','Input line'],...Array.from({length:5000},(_,i)=>['Open',i+2])];
  const sheet=unpack(trackerXlsx(table)).get('xl/worksheets/sheet1.xml');
  assert.match(sheet,/sqref="A2:A5001"/);
  assert.match(sheet,/autoFilter ref="A1:B5001"/);
  assert.throws(()=>trackerXlsx([...table,['Open',5002]]),/5,000/);
  assert.throws(()=>trackerXlsx([['Name']]),/Status/);
});

test('Only incomplete risk records trigger the six acceptance highlights with either column layout',()=>{
  for(const names of [false,true]){
    const headers=['Input line',...(names?['Rule name']:[]),'Status','Risk owner','Business justification','Compensating controls','Approval reference','Approval date','Next review date'];
    const sheet=unpack(trackerXlsx([headers,['2']])).get('xl/worksheets/sheet1.xml');
    assert.equal((sheet.match(/<conditionalFormatting /g)||[]).length,6);
    const col=names?'C':'B';
    assert.ok(sheet.includes('AND($'+col+'2="Reviewed and risk accepted",'+(names?'D':'C')+'2="")'));
  }
});
