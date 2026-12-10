// A presentation-only document representation. Never rewrite retrieved evidence.
// Without verified cell boundaries, retain the recognised text but do not imply
// that an empty cell belongs to a preceding or following value.
function cells(line){return line.trim().replace(/^\|/,'').replace(/\|$/,'').split(/(?<!\\)\|/).map(cell=>cell.trim().replace(/\\\|/g,'|').replace(/<br\s*\/?\s*>/gi,'\n'));}
const pipeLine=line=>/^\s*\|.*\|\s*$/.test(line);
const divider=row=>row.length>0&&row.every(cell=>/^:?-{3,}:?$/.test(cell));

export function layoutBlocks(markdown){
  const blocks=[],lines=String(markdown??'').replace(/\r\n?/g,'\n').split('\n');
  let prose=[],table=[];
  const flushText=()=>{const text=prose.join('\n').trim();if(text)blocks.push({type:'text',text});prose=[];};
  const flushTable=()=>{
    if(!table.length)return;
    const parsed=table.map(cells),header=parsed.length>1&&divider(parsed[1]),rows=parsed.filter(row=>!divider(row));
    // A Markdown table cannot encode merged cells. Be conservative when the
    // source extraction has missing cells or inconsistent column counts.
    const width=rows[0]?.length||0;
    const reliable=header&&rows.length>=2&&width>0&&rows.every(row=>row.length===width&&row.every(Boolean));
    if(reliable)blocks.push({type:'table',header:true,rows:rows.map(row=>row.map(text=>({text})))});
    else blocks.push({type:'uncertain-table',rows:rows.map(row=>row.filter(Boolean)).filter(row=>row.length)});
    table=[];
  };
  for(const line of lines){if(pipeLine(line)){flushText();table.push(line);}else{flushTable();prose.push(line);}}
  flushTable();flushText();return blocks;
}

export function isFilePreview(source={}){
  return source.sourceType==='file'||(source.sourceType!=='webpage'&&/\.(?:pdf|docx?|xlsx?|pptx?|txt|md|csv|png|jpe?g|tiff?)$/i.test(source.filename||''));
}

export function appendLayoutBlocks(parent,blocks,renderMarkdown){
  const doc=parent.ownerDocument;
  for(const block of blocks||[]){
    if(block.type==='text'){parent.append(renderMarkdown(String(block.text||'')));continue;}
    if(block.type==='uncertain-table'){
      const box=doc.createElement('div');box.className='citation-uncertain-table';
      const note=doc.createElement('p');note.className='citation-layout-note';note.textContent='表格结构待核对 · 以下为已识别内容，未推断合并单元格或数值对应关系。';box.append(note);
      const list=doc.createElement('ul');for(const row of block.rows||[]){const item=doc.createElement('li');item.textContent=row.join(' ｜ ');list.append(item);}box.append(list);parent.append(box);continue;
    }
    if(block.type!=='table'||!Array.isArray(block.rows)||!block.rows.length)continue;
    // Wide spreadsheet tables with confirmed column labels are more readable
    // vertically than a grid squeezed into a narrow citation popover. Retain
    // real cell relationships; never flatten merged-cell tables this way.
    const headings=block.rows[0];
    if(block.header&&headings.length>5&&block.rows.length>1&&block.rows.every(row=>row.length===headings.length&&row.every(cell=>(cell.rowspan||1)===1&&(cell.colspan||1)===1))){
      const records=doc.createElement('div');records.className='citation-table-records';
      for(const row of block.rows.slice(1)){
        const record=doc.createElement('dl');
        for(const [index,cell] of row.entries()){
          const label=doc.createElement('dt'),value=doc.createElement('dd');label.textContent=String(headings[index].text||'第 '+(index+1)+' 列');value.textContent=String(cell.text??'')||'—';record.append(label,value);
        }
        records.append(record);
      }
      parent.append(records);continue;
    }
    const table=doc.createElement('table');table.className='citation-reflow-table';
    if(Array.isArray(block.widths)&&block.widths.length&&block.widths.length<=30&&block.widths.every(w=>Number.isFinite(w)&&w>0)){
      const group=doc.createElement('colgroup'),sum=block.widths.reduce((a,b)=>a+b,0);for(const width of block.widths){const col=doc.createElement('col');col.style.width=(100*width/sum).toFixed(2)+'%';group.append(col);}table.append(group);
    }
    const head=block.header?doc.createElement('thead'):null,body=doc.createElement('tbody');if(head)table.append(head);table.append(body);
    for(const [index,row] of block.rows.entries()){
      const tr=doc.createElement('tr');
      for(const cell of row){
        const td=doc.createElement(head&&index===0?'th':'td');
        if(Number.isInteger(cell.rowspan)&&cell.rowspan>1&&cell.rowspan<=block.rows.length-index)td.rowSpan=cell.rowspan;
        if(Number.isInteger(cell.colspan)&&cell.colspan>1&&cell.colspan<=30)td.colSpan=cell.colspan;
        td.textContent=String(cell.text??'')||'—';if(!String(cell.text??''))td.setAttribute('title','原表单元格为空');tr.append(td);
      }
      (index===0&&head?head:body).append(tr);
    }
    parent.append(table);
  }
}
