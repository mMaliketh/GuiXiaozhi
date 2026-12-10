import {randomUUID} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,writeFileSync,renameSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {HttpError,field} from './agents.mjs';
export const governanceCapabilities={process:'知识加工与预览排版',review:'知识审核',manage:'知识分类与管理',advice:'补充分析建议'};
const providerIds=['demo','deepseek','doubao'];
export function governanceSeed(){return {revision:1,settings:{workflowId:'governance-flow',provider:'demo',model:'',autoOnImport:true,allowModelOnImport:false},agents:[
  {id:'governance-process',name:'知识加工智能体',description:'结构规范化、文件预览重排、保留原文定位、精确去重。',capability:'process',provider:'demo',model:'',prompt:'规范段落、标题和表格；重排独立文件预览，准确保留原文及合并单元格，不补写未确认内容。',enabled:true},
  {id:'governance-review',name:'知识审核智能体',description:'检查表格、缺失内容、数据一致性和待复核项。',capability:'review',provider:'demo',model:'',prompt:'依据材料指出结构、数据一致性和证据完整性问题，不补写未核实事实。',enabled:true},
  {id:'governance-manage',name:'知识管理智能体',description:'建议业务分类、培养层次及明确的政策时效。',capability:'manage',provider:'inherit',model:'',prompt:'根据主题和适用对象在现有分类中给出管理建议，保留人工设置。',enabled:true},
],workflows:[{id:'governance-flow',name:'知识加工、审核与管理',description:'处理原文、并行审核和分类，最终由系统执行人工字段保护并发布治理报告。',nodes:[
  {id:'start',type:'start',label:'读取待治理资料'},{id:'process',type:'agent',label:'知识加工',agentId:'governance-process'},{id:'review-manage',type:'parallel',label:'并行审核与管理',agentIds:['governance-review','governance-manage']},{id:'end',type:'end',label:'预览排版、保护校验与报告'}]}]};}
function fail(message){throw new HttpError(400,message);}
function validateAgent(input){if(!input||typeof input!=='object')fail('智能体配置无效。');const capability=input.capability;if(!Object.hasOwn(governanceCapabilities,capability))fail('请选择受支持的知识治理工具。');const provider=input.provider||'inherit';if(!['inherit',...providerIds].includes(provider))fail('未知模型供应商。');if(typeof input.enabled!=='boolean')fail('启用状态无效。');return {name:field(input.name,'名称',60,true),description:field(input.description,'分工',300),capability,provider,model:field(input.model,'模型ID',120),prompt:field(input.prompt,'提示词',8000,true),enabled:input.enabled};}
function validateFlow(input,agents,{requireEnabled=false}={}){
  if(!input||!Array.isArray(input.nodes)||input.nodes.length<4||input.nodes.length>30)fail('知识治理流程需有4至30个节点。');
  const seen=new Set(),required=new Set();let processed=false,reviewed=false;
  const nodes=input.nodes.map((node,index)=>{
    if(!node||!['start','agent','parallel','condition','end'].includes(node.type))fail('未知的治理节点类型。');
    const id=field(node.id,'节点ID',100,true);if(seen.has(id))fail('节点ID不得重复。');seen.add(id);
    if((index===0)!==(node.type==='start')||(index===input.nodes.length-1)!==(node.type==='end'))fail('开始和保护结束节点必须位于流程两端。');
    const clean={id,type:node.type,label:field(node.label,'节点名称',80,true)};
    if(['start','end'].includes(node.type))return clean;
    const refs=node.type==='parallel'?node.agentIds:[node.agentId];if(!Array.isArray(refs)||refs.length<1||refs.length>4||new Set(refs).size!==refs.length)fail('每个协作节点最多4个不重复的智能体。');
    const selected=refs.map(id=>{const a=agents.find(item=>item.id===id);if(!a)fail('流程引用了不存在的智能体。');if(requireEnabled&&!a.enabled)fail('绑定流程引用了停用的智能体。');return a;});
    for(const a of selected){if(a.capability==='process'){if(node.type!=='agent'||reviewed)fail('加工节点应串行执行，并位于审核和管理之前。');if(a.enabled)processed=true;}else{if(!processed&&requireEnabled)fail('完成知识加工后才可执行审核及管理。');reviewed=true;}if(a.enabled&&node.type!=='condition')required.add(a.capability);}
    if(node.type==='parallel')clean.agentIds=refs;else clean.agentId=refs[0];
    if(node.type==='condition'){clean.keywords=field(node.keywords,'条件关键词',500,true);if(!clean.keywords.split(/[,，\n]/).some(w=>w.trim()))fail('条件关键词不能为空。');}
    return clean;
  });
  if(requireEnabled&&['process','review','manage'].some(role=>!required.has(role)))fail('绑定流程必须包含已启用的无条件加工、审核和管理能力，确保索引和安全校验完整。');
  return {name:field(input.name,'工作流名称',80,true),description:field(input.description,'说明',500),nodes};
}
export function createGovernanceConfig(directory){
  const filename=join(directory,'knowledge-governance-config.json');let state=existsSync(filename)?JSON.parse(readFileSync(filename,'utf8')):governanceSeed();
  function save(next){next={...next,revision:state.revision+1};mkdirSync(directory,{recursive:true});const temp=filename+'.'+randomUUID()+'.tmp';try{writeFileSync(temp,JSON.stringify(next,null,2)+'\n',{flag:'wx'});renameSync(temp,filename);}finally{rmSync(temp,{force:true});}state=next;return structuredClone(state);}
  function boundValid(next){const bound=next.workflows.find(flow=>flow.id===next.settings.workflowId);if(!bound)fail('请选择有效的知识治理工作流。');validateFlow(bound,next.agents,{requireEnabled:true});}
  function updateSettings(input){const value={...state.settings,...input};if(!providerIds.includes(value.provider))fail('请选择有效模型供应商。');if(typeof value.autoOnImport!=='boolean'||typeof value.allowModelOnImport!=='boolean')fail('自动治理设置无效。');const settings={workflowId:field(value.workflowId,'工作流',100,true),provider:value.provider,model:field(value.model,'模型ID',120),autoOnImport:value.autoOnImport,allowModelOnImport:value.allowModelOnImport};const next={...state,settings};boundValid(next);save(next);return structuredClone(settings);}
  function upsert(resource,id,input){if(!['agents','workflows'].includes(resource))fail('配置类型无效。');if(id&&!state[resource].some(item=>item.id===id))throw new HttpError(404,'配置不存在。');const item={...(resource==='agents'?validateAgent(input):validateFlow(input,state.agents)),id:id||randomUUID()};const next={...state,[resource]:id?state[resource].map(old=>old.id===id?item:old):[...state[resource],item]};if(next[resource].length>100)fail('配置数量已达上限。');boundValid(next);save(next);return structuredClone(item);}
  function remove(resource,id){if(!state[resource]?.some(item=>item.id===id))throw new HttpError(404,'配置不存在。');if(resource==='workflows'&&state.settings.workflowId===id)throw new HttpError(409,'该流程已绑定，请先在工作台切换流程。');if(resource==='agents'&&state.workflows.some(flow=>flow.nodes.some(node=>node.agentId===id||node.agentIds?.includes(id))))throw new HttpError(409,'该成员仍被工作流引用，请先移除对应节点。');save({...state,[resource]:state[resource].filter(item=>item.id!==id)});return {removed:true};}
  function plan(){const flow=state.workflows.find(flow=>flow.id===state.settings.workflowId);const valid=validateFlow(flow,state.agents,{requireEnabled:true});return structuredClone({id:flow.id,name:flow.name,revision:state.revision,nodes:valid.nodes,agents:state.agents,settings:state.settings});}
  return {snapshot:()=>structuredClone(state),updateSettings,upsert,remove,plan};
}
