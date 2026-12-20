// Small, offline XLSX exporter for the analyzer. The input is the same redacted table as the CSV.
// All cells are literal strings, including rule names. No macros, formulas or external links.
export const trackerStatuses = Object.freeze([
  'Open', 'In review', 'Remediation planned', 'Remediated', 'Reviewed as intended',
  'Reviewed and risk accepted', 'More information needed'
]);

const guide = [
  ['Firewall Risk Review', 'How to use the remediation tracker'],
  ['Review each finding', 'The status records your decision. It does not change the original finding or its priority. Use the dropdown in the Status column.'],
  ['Open', 'Your team has not reviewed the finding yet.'],
  ['In review', 'A reviewer is checking who needs access, what the rule allows and which controls apply.'],
  ['Remediation planned', 'You have agreed on a change. Record who will make it and the target date.'],
  ['Remediated', 'Your team completed and tested the change. Record the evidence.'],
  ['Reviewed as intended', 'The access matches the approved design and no exception is needed. Document who confirmed this and why.'],
  ['Reviewed and risk accepted', 'Use this only after the authorized risk owner approves the remaining risk. Record the owner, business justification, compensating controls, approval reference, approval date and next review date. Missing details are highlighted in amber.'],
  ['More information needed', 'Record what you still need to verify, who can provide it and when you will follow up.'],
  ['Next review', 'Revisit accepted risks by the next review date or sooner if the access or controls change. Use YYYY-MM-DD for dates.'],
  ['Protect this file', 'Keep the workbook in an approved location. Saving as CSV removes the dropdown and this guide.']
];

const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const types = ['workbook', 'styles', 'worksheets/sheet1', 'worksheets/sheet2'];
const contentTypes = xml + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' + types.map((type,i) =>
    '<Override PartName="/xl/' + type + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.' +
    (i === 0 ? 'sheet.main' : i === 1 ? 'styles' : 'worksheet') + '+xml"/>').join('') + '</Types>';
const relationships = links => xml + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  links.map(([kind,path],i) => '<Relationship Id="rId' + (i+1) + '" Type="' + rel + '/' + kind + '" Target="' + path + '"/>').join('') +
  '</Relationships>';
const workbook = xml + '<workbook xmlns="' + ns + '" xmlns:r="' + rel + '"><sheets>' +
  '<sheet name="Remediation tracker" sheetId="1" r:id="rId1"/><sheet name="Decision guide" sheetId="2" r:id="rId2"/></sheets></workbook>';

const fonts = [['20364E',false],['FFFFFF',true],['075B86',true],['13509B',false]];
const fills = ['172F49','0A6880','FFFFFF','EFF5FA','E0F3F6','F1F8FF'];
const formats = [[0,0],[1,2],[1,3],[0,4],[0,5],[2,6],[3,7]];
const styles = xml + '<styleSheet xmlns="' + ns + '">' +
  '<fonts count="' + fonts.length + '">' + fonts.map(([color,bold]) =>
    '<font>' + (bold?'<b/>':'') + '<sz val="11"/><color rgb="FF'+color+'"/><name val="Calibri"/></font>').join('') + '</fonts>' +
  '<fills count="' + (fills.length+2) + '"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
  fills.map(color => '<fill><patternFill patternType="solid"><fgColor rgb="FF'+color+'"/><bgColor indexed="64"/></patternFill></fill>').join('') +
  '</fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="' + formats.length + '">' + formats.map(([font,fill],i) =>
    '<xf numFmtId="0" fontId="'+font+'" fillId="'+fill+'" borderId="0" xfId="0" applyFill="1" applyFont="1" applyAlignment="1">' +
    '<alignment vertical="'+(i===1||i===2?'center':'top')+'" horizontal="left" wrapText="1" indent="1"/></xf>').join('') +
  '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '<dxfs count="1"><dxf><fill><patternFill><bgColor rgb="FFFFE5A3"/></patternFill></fill></dxf></dxfs></styleSheet>';

function clean(value) {
  // Strip invalid XML characters and unpaired UTF-16 surrogates, including at the Excel length limit.
  return String(value ?? '').slice(0,32767).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/gu,'');
}
function escapeCell(text) {
  return text.replace(/_x[\da-f]{4}_/gi, s=>'_x005F_'+s.slice(1))
    .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
}
function column(i) {
  let name = '';
  for (i++; i; i=Math.floor((i-1)/26)) name=String.fromCharCode(65+(i-1)%26)+name;
  return name;
}

function widthFor(title) {
  if (title === 'Status') return 36;
  if (/next steps|proposed action/i.test(title)) return 66;
  if (/evidence|controls|justification|findings|observation|decision|validation|configuration|context|implication/i.test(title)) return 44;
  if (/name|reference|owner|reviewer/i.test(title)) return 28;
  return Math.max(16,Math.min(32,title.length+6));
}
const editable = /^(Reviewer|Target date|Target review date|Risk owner|Business justification|Compensating controls|Approval date|Approval reference|Approval or decision reference|Next review date|Decision and evidence|Completion evidence)$/;
function sheet(table, isGuide = false) {
  const headers = table[0], status = headers.indexOf('Status');
  const widths = isGuide ? [37,86] : headers.map(widthFor);
  const labels = headers.map((_,i) => column(i));
  const end = labels.at(-1) + table.length;
  const rows = table.map((row,i) => {
    let height = i ? 36 : 42;
    const cells = headers.map((key,j) => {
      const text = clean(row[j]);
      const keyCell = isGuide ? j===0 : j===status;
      const style = i===0 ? (keyCell?2:1) : keyCell?5:editable.test(key)?6:3+(i%2);
      const ref = labels[j]+(i+1);
      if (!text) return '<c r="'+ref+'" s="'+style+'"/>';
      const lines = text.split(/\r?\n/).reduce((sum,s)=>sum+Math.max(1,Math.ceil(s.length/((widths[j]-4)*0.83))),0);
      height = Math.max(height, Math.min(405,10+16*lines));
      return '<c r="'+ref+'" s="'+style+'" t="inlineStr"><is><t xml:space="preserve">'+escapeCell(text)+'</t></is></c>';
    });
    return '<row r="'+(i+1)+'" ht="'+height+'" customHeight="1">'+cells.join('')+'</row>';
  });
  let tools = '';
  if (!isGuide) {
    const key = labels[status];
    // Only fixed spreadsheet references are used here. No customer text becomes a formula.
    const riskFields = ['Risk owner','Business justification','Compensating controls','Approval reference','Approval date','Next review date'];
    const missing = table.length < 2 ? '' : riskFields.map((field,index)=>{
      const col = labels[headers.indexOf(field)];
      if (!col) return '';
      return '<conditionalFormatting sqref="'+col+'2:'+col+table.length+'"><cfRule type="expression" dxfId="0" priority="'+(index+1)+'">' +
        '<formula>AND($'+key+'2="Reviewed and risk accepted",'+col+'2="")</formula></cfRule></conditionalFormatting>';
    }).join('');
    tools = '<autoFilter ref="A1:'+end+'"/>' +
      missing +
      '<dataValidations count="1"><dataValidation type="list" allowBlank="0" showDropDown="0" showInputMessage="1" showErrorMessage="1" errorStyle="stop"' +
      ' promptTitle="Review decision" prompt="Use the Decision guide. Risk acceptance requires the authorized owner’s approval." errorTitle="Choose a listed status" error="Choose a status from the dropdown."' +
      ' sqref="'+key+'2:'+key+Math.max(2,table.length)+'"><formula1>"'+trackerStatuses.join(',')+'"</formula1></dataValidation></dataValidations>';
  }
  return xml + '<worksheet xmlns="'+ns+'"><dimension ref="A1:'+end+'"/><sheetViews><sheetView showGridLines="0" workbookViewId="0">' +
    '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/>' +
    '</sheetView></sheetViews><cols>'+widths.map((width,j)=>'<col min="'+(j+1)+'" max="'+(j+1)+'" width="'+width+'" customWidth="1"/>').join('')+
    '</cols><sheetData>'+rows.join('')+'</sheetData>'+tools+'</worksheet>';
}

// The XLSX container is an uncompressed ZIP. All member paths are fixed and ASCII.
const crcTable = Uint32Array.from({length:256},(_,n)=>{
  for(let j=0;j<8;j++) n=(n>>>1)^((n&1)?0xedb88320:0);
  return n;
});
function zip(files) {
  const encoder = new TextEncoder();
  const entries = Object.entries(files).map(([path,body])=>{
    const data=encoder.encode(body);
    let crc=0xffffffff;
    for (const byte of data) crc=crcTable[(crc^byte)&255]^(crc>>>8);
    return {name:encoder.encode(path),data,crc:~crc};
  });
  const size=entries.reduce((sum,e)=>sum+76+2*e.name.length+e.data.length,22);
  const bytes=new Uint8Array(size), view=new DataView(bytes.buffer);
  let pos=0;
  const u16=n=>{view.setUint16(pos,n,true);pos+=2;};
  const u32=n=>{view.setUint32(pos,n,true);pos+=4;};
  const put=part=>{bytes.set(part,pos);pos+=part.length;};
  function header(e) {
    u16(20); u16(0); u16(0); u16(0); u16(33); // ZIP v2, stored, 1980-01-01
    u32(e.crc); u32(e.data.length); u32(e.data.length); u16(e.name.length); u16(0);
  }
  for(const e of entries) {
    e.offset=pos;
    u32(0x04034b50); header(e); put(e.name); put(e.data);
  }
  const start=pos;
  for(const e of entries) {
    u32(0x02014b50); u16(20); header(e);
    u16(0); u16(0); u16(0); u32(0); u32(e.offset); put(e.name);
  }
  const length=pos-start;
  u32(0x06054b50); u16(0); u16(0); u16(entries.length); u16(entries.length); u32(length); u32(start); u16(0);
  return bytes;
}

export function trackerXlsx(table) {
  if (!table[0]?.includes('Status') || table[0].length>16384 || table.length>5001) throw new Error('Expected the analyzer tracker with a Status column and up to 5,000 rules.');
  return zip({
    '[Content_Types].xml':contentTypes,
    '_rels/.rels':relationships([['officeDocument','xl/workbook.xml']]),
    'xl/workbook.xml':workbook,
    'xl/_rels/workbook.xml.rels':relationships([['worksheet','worksheets/sheet1.xml'],['worksheet','worksheets/sheet2.xml'],['styles','styles.xml']]),
    'xl/styles.xml':styles,
    'xl/worksheets/sheet1.xml':sheet(table),
    'xl/worksheets/sheet2.xml':sheet(guide,true)
  });
}
