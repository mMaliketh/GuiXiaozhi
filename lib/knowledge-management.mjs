import {randomUUID} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {field,HttpError} from './agents.mjs';

export function createKnowledgeManagement({directory,workspace,fileKnowledge}) {
  const filename=join(directory,'knowledge-folders.json');
  let folders=existsSync(filename)?JSON.parse(readFileSync(filename,'utf8')):[];
  if(!Array.isArray(folders))throw new Error('文件夹数据无效。');
  function save(next) {
    mkdirSync(directory,{recursive:true});
    const temporary=filename+'.'+randomUUID()+'.tmp';
    try {
      writeFileSync(temporary,JSON.stringify(next,null,2)+'\n',{flag:'wx'});
      renameSync(temporary,filename);
    } finally {rmSync(temporary,{force:true});}
    folders=next;
  }
  function validateFolder(value) {
    const id=field(value,'文件夹编号',100);
    if(id&&!folders.some(folder=>folder.id===id))throw new HttpError(404,'文件夹已删除或不存在，请重新选择。');
    return id;
  }
  function folderFields(input,existing) {
    if(!input||typeof input!=='object'||Array.isArray(input))throw new HttpError(400,'文件夹信息无效。');
    const name=field(input.name??existing?.name,'文件夹名称',80,true);
    const parentId=validateFolder(input.parentId??existing?.parentId);
    if(folders.some(folder=>folder.id!==existing?.id&&folder.parentId===parentId&&folder.name.toLocaleLowerCase()===name.toLocaleLowerCase())) {
      throw new HttpError(409,'该位置已有同名文件夹。');
    }
    let parent=parentId;
    while(parent){
      if(parent===existing?.id)throw new HttpError(400,'不能把文件夹移到自身或它的子文件夹中。');
      parent=folders.find(folder=>folder.id===parent)?.parentId;
    }
    return {name,parentId};
  }
  function documents() {
    return [
      ...fileKnowledge.list().documents.map(doc=>({...doc,kind:'file',folderId:doc.folderId||''})),
      ...workspace.get().knowledge.map(doc=>({...doc,kind:'text',folderId:doc.folderId||''})),
    ];
  }
  async function batch(input) {
    if(!input||!Array.isArray(input.items)||!input.items.length||input.items.length>5000)throw new HttpError(400,'请选择 1 至 5000 条资料。');
    if(!['publish','unpublish','delete','dates','move'].includes(input.action))throw new HttpError(400,'请选择有效的批量操作。');
    const seen=new Set();
    for(const item of input.items){
      if(!['file','text'].includes(item?.kind)||!item.id||typeof item.id!=='string')throw new HttpError(400,'资料选择无效，请刷新页面。');
      const key=item.kind+':'+item.id;
      if(seen.has(key))throw new HttpError(400,'同一条资料不能重复选择。');
      seen.add(key);
    }
    const patch={};
    if(input.action==='publish'||input.action==='unpublish')patch.enabled=input.action==='publish';
    if(input.action==='move')patch.folderId=validateFolder(input.folderId);
    if(input.action==='dates'){
      for(const name of ['validFrom','validTo'])if(Object.hasOwn(input,name))patch[name]=field(input[name],name==='validFrom'?'生效日期':'失效日期',10);
      if(!Object.keys(patch).length)throw new HttpError(400,'请选择需要修改的日期。');
    }
    if(input.action!=='delete'){
      const resultMap=new Map();
      for(const kind of ['file','text']){
        const ids=input.items.filter(item=>item.kind===kind).map(item=>item.id);
        try {
          const results=kind==='file'?fileKnowledge.updateMany(ids,patch):workspace.updateKnowledgeMany(ids,patch);
          for(const result of results)resultMap.set(kind+':'+result.id,result);
        } catch {
          for(const id of ids)resultMap.set(kind+':'+id,{kind,id,status:'failed',error:'保存资料时出错，请刷新后重试。'});
        }
      }
      const results=input.items.map(item=>resultMap.get(item.kind+':'+item.id));
      return {success:results.filter(result=>result.status==='success').length,failed:results.filter(result=>result.status==='failed').length,results};
    }
    const results=[];
    for(const item of input.items){
      try {
        const current=item.kind==='file'?fileKnowledge.list().documents.find(doc=>doc.id===item.id):workspace.get().knowledge.find(doc=>doc.id===item.id);
        if(!current)throw new HttpError(404,'资料已被删除，请刷新列表。');
        if(item.kind==='file')await fileKnowledge.remove(item.id);
        else workspace.delete('knowledge',item.id);
        results.push({...item,status:'success'});
      } catch(error) {
        results.push({...item,status:'failed',error:error instanceof HttpError?error.message:'资料处理失败，请刷新后重试。'});
      }
    }
    return {success:results.filter(result=>result.status==='success').length,failed:results.filter(result=>result.status==='failed').length,results};
  }
  return {
    validateFolder,
    snapshot:()=>({documents:documents(),folders,connection:fileKnowledge.status()}),
    create(input){
      const folder={id:randomUUID(),...folderFields(input)};
      save([...folders,folder]);
      return folder;
    },
    update(id,input){
      const existing=folders.find(folder=>folder.id===id);
      if(!existing)throw new HttpError(404,'文件夹不存在。');
      const folder={id,...folderFields(input,existing)};
      save(folders.map(value=>value.id===id?folder:value));
      return folder;
    },
    async remove(id){
      validateFolder(id);
      const ids=new Set([id]);
      let count=0;
      while(count!==ids.size){
        count=ids.size;
        for(const folder of folders)if(ids.has(folder.parentId))ids.add(folder.id);
      }
      const items=documents().filter(doc=>ids.has(doc.folderId)).map(({kind,id})=>({kind,id}));
      if(items.length){
        const result=await batch({items,action:'move',folderId:''});
        if(result.failed)throw new HttpError(409,'部分资料暂时无法移至未归档，请重试。');
      }
      save(folders.filter(folder=>!ids.has(folder.id)));
      return {removed:ids.size,moved:items.length};
    },
    batch,
  };
}
