import {knowledgeScopeFields, matchesKnowledgeScope} from './knowledge-scope.js';

// Each question needs a matching, published source in the current workspace.
const scholarshipQuestion = '奖学金怎么评定？';
const reviewedTopics = [
  {
    id:'9fc13133-ab2e-4812-a015-3ad16d6d7da3',
    url:'https://foaie.ccnu.edu.cn/info/1046/14813.htm',
    college:'人工智能教育学部', levels:['undergraduate'], namedLevel:'undergraduate',
    question:scholarshipQuestion,
  },
  {
    id:'c21c515d-378e-4a32-a5d1-c0c89fa9821e',
    titles:['学部-2025-人工智能教育学部硕士研究生学业奖学金评定细则（2025年修订）','人工智能教育学部硕士研究生学业奖学金评定细则（2025年修订）'],
    college:'人工智能教育学部', levels:['master'], namedLevel:'master',
    question:scholarshipQuestion,
  },
  {
    url:'https://zizhu.ccnu.edu.cn/info/1071/7066.htm',
    levels:['undergraduate'], namedLevel:'undergraduate', question:scholarshipQuestion,
  },
  {
    url:'https://zizhu.ccnu.edu.cn/info/1071/7146.htm',
    levels:['master','doctor'], namedLevel:'master', question:scholarshipQuestion,
  },
  {
    url:'https://hosp.ccnu.edu.cn/info/1122/6345.htm',
    question:'去校医院看病，怎么挂号、要带什么？',
  },
  {
    id:'7090d7df-be0c-4c3d-86f5-53ca157b508f',
    titles:['学校-2026-本科生假期留（离）校填写操作指南','本科生假期留（离）校填写操作指南'],
    levels:['undergraduate'], namedLevel:'undergraduate',
    question:'本科生放假回家或留校，怎么报备？',
  },
  {
    id:'8987a7b9-4b97-45fa-830e-7fe6d9d8198f',
    titles:['学部-研究生智慧学工请假流程','研究生智慧学工请假流程'],
    levels:['master','doctor'], college:'人工智能教育学部',
    question:'生病或有事要请假，怎么申请？',
  },
  {
    id:'8640d9d1-1289-4428-af26-219e88036660',
    titles:['学校-2026-华中师范大学宿舍异动申请表2026','华中师范大学宿舍异动申请表2026'],
    question:'想换宿舍，应该怎么办？',
  },
];

function questionKey(value) {
  return value.trim().replace(/^请问[，,\s]*/, '').replace(/[？?。.！!，,\s]/g, '');
}

function specificity(material) {
  return knowledgeScopeFields.filter(key => material[key]).length;
}

function reviewedSource(topic, materials) {
  if (topic.id) {
    const original = materials.find(item => item.id === topic.id);
    if (original) return original;
  }
  if (topic.url) return materials.find(item => item.source === topic.url || item.sourcePage === topic.url);
  // Fresh imports have a new id; prefer the catalogue title to a renamed download.
  for (const title of topic.titles) {
    const match = materials.find(item => (item.title || '').replace(/(?:\s*\(\d+\))*\s*\.(?:pdf|docx?)$/i, '').trim() === title);
    if (match) return match;
  }
}

// Bootstrap needs actual records only when a source can support a homepage
// recommendation. Other published records are represented by their scope.
export function isReviewedHomeSource(item) {
  return reviewedTopics.some(topic => reviewedSource(topic,[item]) === item);
}

export function eligibleHomeMaterials(knowledge, fileStatus, profile, workspaceSchool, now = new Date()) {
  const today = new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 10);
  const files = fileStatus?.configured ? fileStatus.publishedScopes || [] : [];
  const active = [...knowledge, ...files].filter(item => item.enabled &&
    (!item.validFrom || item.validFrom <= today) && (!item.validTo || item.validTo >= today));
  const recommendations = active.filter(item => item.recommendedQuestion?.trim() && matchesKnowledgeScope(item, profile))
    .sort((a, b) => specificity(b) - specificity(a));
  const school = profile.school || workspaceSchool;
  if (school && !['华中师范大学','华中师大','华师'].includes(school)) return recommendations;

  for (const topic of reviewedTopics) {
    const educationLevel = profile.educationLevel || topic.namedLevel;
    if (topic.levels && !topic.levels.includes(educationLevel)) continue;
    const queryScope = {...profile,educationLevel};
    const source = reviewedSource(topic, active.filter(item => {
      const level = item.scopeLevel || (item.major ? 'major' : item.college ? 'college' : 'school');
      return level === (topic.college ? 'college' : 'school') && (item.college || '') === (topic.college || '') &&
        matchesKnowledgeScope(item, queryScope);
    }));
    if (source && !source.recommendedQuestion?.trim()) {
      recommendations.push({...source, recommendedQuestion:topic.question, questionEducationLevel:educationLevel});
    }
  }
  return recommendations;
}

export function homeQuestionLabels(materials) {
  const labels = new Map();
  for (const {recommendedQuestion} of materials) {
    const key = questionKey(recommendedQuestion);
    if (key && !labels.has(key)) labels.set(key, recommendedQuestion);
    if (labels.size === 2) break;
  }
  return [...labels.values()];
}

export function matchingHomeMaterials(materials, question) {
  const key = questionKey(question);
  return materials.filter(item => questionKey(item.recommendedQuestion) === key);
}
