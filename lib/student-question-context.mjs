export const defaultStudentQuestionPrefix =
  '默认是华中师范大学学生，除非学生明确说明其他学校或身份。涉及入学、体检、奖助学金等校内事务时，先检索已发布且适用的知识库资料，核对学年、适用对象和有效期，再依据资料回答。资料不足时才考虑公开网络信息，并区分学校规定与通用建议。此提示只用于内部理解和检索，不改写学生原始提问。';

export function campusSpecificQuestion(question) {
  return /(?:新生.{0,14}体检|入学.{0,14}体检|体检.{0,14}(?:新生|入学))/.test(question);
}

export function promptCampusTopic(question,prefix) {
  const subjects=/(?:涉及|包括|例如)([^。；\n]{1,100}?)等?校内事务/.exec(prefix||'')?.[1];
  return Boolean(subjects?.split(/[、，,和及与]/).some(subject=>
    subject.trim().length>=2 && question.includes(subject.trim())));
}

export function questionSchool(question,prefix,profileSchool='',workspaceSchool='') {
  const explicit=/(?:我是|我在)([一-龥]{2,16}(?:大学|学院))(?:的)?(?:学生|新生|研究生|本科生|就读|读书)/.exec(question)?.[1];
  if(explicit)return explicit;
  return profileSchool || workspaceSchool ||
    /(?:默认是|默认视为|默认理解为)([一-龥]{2,16}(?:大学|学院))/.exec(prefix||'')?.[1] || '';
}

export function contextualSearchQuestion(question,prefix,school) {
  if(!prefix?.trim())return question;
  const terms=[question];
  if(school&&!question.includes(school))terms.push(school);
  if(campusSpecificQuestion(question))terms.push('新生入学体检安排');
  return terms.join(' ').slice(0,600);
}
