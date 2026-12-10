import {isReviewedHomeSource} from '../public/home-questions.js';
import {knowledgeScopeFields,restrictedEducationLevels} from '../public/knowledge-scope.js';

const sourceFields=['id','title','source','sourcePage','recommendedQuestion','enabled',...knowledgeScopeFields,'scopeLevel','educationLevels','category','validFrom','validTo'];
const project=item=>Object.fromEntries(sourceFields.filter(key=>Object.hasOwn(item,key)).map(key=>[key,item[key]]));

export function compactFileStatus(status,now=new Date()){
  const date=new Date(now.getTime()+8*3600000).toISOString().slice(0,10),seen=new Set(),publishedScopes=[];
  for(const item of status.publishedScopes||[]){
    if(!item.enabled||item.validFrom&&item.validFrom>date||item.validTo&&item.validTo<date)continue;
    if(item.recommendedQuestion?.trim()||isReviewedHomeSource(item)){publishedScopes.push(project(item));continue;}
    const scope={enabled:true,...Object.fromEntries(knowledgeScopeFields.map(key=>[key,item[key]||''])),scopeLevel:item.scopeLevel||(item.major?'major':item.college?'college':'school'),educationLevels:[...restrictedEducationLevels(item)].sort()};
    const key=JSON.stringify(scope);
    if(!seen.has(key)){seen.add(key);publishedScopes.push(scope);}
  }
  return {...status,publishedScopes};
}

export function compactWorkspace(workspace){
  return {...workspace,knowledge:(workspace.knowledge||[]).map(project)};
}

export function compactManagement(data){
  return {...data,connection:compactFileStatus(data.connection),documents:data.documents.map(item=>{
    const {governance,...record}=item;
    return {...record,...(governance?{governance:{version:governance.version}}:{})};
  })};
}
