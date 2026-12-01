export const knowledgeScopeFields = ['school','college','major','grade'];
export const educationLabels = {undergraduate:'本科生',master:'硕士研究生',doctor:'博士研究生'};
export const educationKeys = Object.keys(educationLabels);

export function restrictedEducationLevels(item) {
  const levels = item.educationLevels || [];
  return educationKeys.every(key => levels.includes(key)) ? [] : levels;
}

export function matchesKnowledgeScope(item, profile, {allowMissing=false}={}) {
  const level = item.scopeLevel || (item.major ? 'major' : item.college ? 'college' : 'school');
  if (profile.scopeMode === 'school' && level !== 'school') return false;
  if (profile.scopeMode === 'college' && level !== 'school' && !item.college) return false;
  const organizationMatches = knowledgeScopeFields.every(key =>
    !item[key] || item[key] === profile[key] || (allowMissing && !profile[key]));
  if (!organizationMatches) return false;
  const levels = restrictedEducationLevels(item);
  return !levels.length || levels.includes(profile.educationLevel) || (allowMissing && !profile.educationLevel);
}
