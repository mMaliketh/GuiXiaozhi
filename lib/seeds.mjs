import {studentAgentPrompt,studentGreeting,studentFallback,specialistPrompts} from './student-style.mjs';
import {defaultStudentQuestionPrefix} from './student-question-context.mjs';
export const counselorAgent = {
  id: 'counselor',
  name: '智能辅导员',
  description: '面向学生的通知查询、竞赛咨询、校内联系方式与办事指引。',
  provider: 'demo', model: '',
  prompt: studentAgentPrompt,
  greeting: studentGreeting,
  temperature: 0.2, maxTokens: 2048, historyTurns: 5, topK: 5, threshold: 0.08,
  workflowId: 'counselor-flow',
  offTopicMode: 'brief',
};

export function workspaceSeed() {
  return {
    version: 1,
    settings: {school:'',college:'',major:'',grade:'',scopeMode:'',educationLevel:'',cohortSize:60,humanContact:'',fallbackMessage:studentFallback,webSearchEnabled:false,studentQuestionPrefix:defaultStudentQuestionPrefix},
    specialists: [
      {id:'notice-guide',name:'通知与竞赛助手',description:'提取对象、报名入口、材料和时间。',prompt:specialistPrompts['notice-guide'],provider:'inherit',model:'',enabled:true},
      {id:'procedure-guide',name:'办事与联络助手',description:'整理流程、办理材料和校内联系人。',prompt:specialistPrompts['procedure-guide'],provider:'inherit',model:'',enabled:true},
      {id:'review-guide',name:'答复审核助手',description:'综合分工结果，检查来源与适用范围。',prompt:specialistPrompts['review-guide'],provider:'inherit',model:'',enabled:true},
    ],
    workflows: [{
      id:'counselor-flow', name:'辅导员问答与协作流程', description:'检查人工诉求，检索适用资料，两个助手并行分析，汇总审核。',
      nodes:[
        {id:'start',type:'start',label:'接收问题'},
        {id:'human',type:'condition',label:'人工诉求分流',keywords:'转人工,联系真人,人工处理',action:'handoff'},
        {id:'knowledge',type:'retrieve',label:'检索适用资料'},
        {id:'team',type:'parallel',label:'通知与办事协作',agentIds:['notice-guide','procedure-guide']},
        {id:'review',type:'agent',label:'审核并汇总',agentId:'review-guide'},
        {id:'end',type:'end',label:'返回答复与来源'},
      ],
    }],
    knowledge: [], runs: [], tickets: [],
  };
}
