import {knowledgeCategories} from '../public/knowledge-categories.js';

const categoryByFolder = new Map(knowledgeCategories.map((category, index) => [String(index + 1).padStart(2, '0') + ' ' + category, category]));
const categoryByTitle = new Map([
  ['关于开展2026年研究生学业奖学金评定工作的通知', knowledgeCategories[1]],
  ['关于开展2026年本科生国家奖学金、国家励志奖学金评选工作的通知', knowledgeCategories[1]],
  ['知识库分类', knowledgeCategories[7]],
  ['现任领导-华中师范大学人工智能教育学部', knowledgeCategories[0]],
  ['行政服务-华中师范大学人工智能教育学部', knowledgeCategories[0]],
  ['大学生医保指南（华中师范大学医院·校内门诊就诊与转诊）', knowledgeCategories[0]],
  ['本科生个人课表查询（智慧教务）', knowledgeCategories[2]],
  ['研究生个人课表查询（研究生网上事务大厅）', knowledgeCategories[2]],
  ['华中师范大学校历与学期安排查询', knowledgeCategories[2]],
  ['学信网学籍、学历在线验证报告和学历证书电子注册备案表', knowledgeCategories[2]],
]);

export function planKnowledgeCategoryMigration({folders, files, workspace}) {
  if (!Array.isArray(folders) || !Array.isArray(files) || !Array.isArray(workspace?.knowledge)) {
    throw new Error('资料清单结构无效。');
  }
  const byId = new Map(folders.map(folder => [folder.id, folder]));
  if (byId.size !== folders.length) throw new Error('文件夹编号重复。');
  const removedIds = new Set(folders.filter(folder => categoryByFolder.has(folder.name)).map(folder => folder.id));
  if (folders.some(folder => removedIds.has(folder.parentId) && !removedIds.has(folder.id))) {
    throw new Error('01–08 文件夹下还有其他子文件夹，需先明确子文件夹处理方式。');
  }
  const counts = Object.fromEntries(knowledgeCategories.map(category => [category, 0]));
  let moved = 0, recategorized = 0;
  function convert(item) {
    const folder = item.folderId ? byId.get(item.folderId) : undefined;
    if (item.folderId && !folder) throw new Error('资料“' + item.title + '”指向不存在的文件夹。');
    const removingFolder = folder && removedIds.has(folder.id);
    const category = removingFolder ? categoryByFolder.get(folder.name)
      : knowledgeCategories.includes(item.category) ? item.category
      : categoryByFolder.get(item.category) || categoryByTitle.get(item.title);
    if (!category) throw new Error('资料“' + item.title + '”需要明确新分类。');
    const folderId = removingFolder ? '' : (item.folderId || '');
    if (removingFolder) moved++;
    if (item.category !== category) recategorized++;
    counts[category]++;
    return {...item, category, folderId};
  }
  const nextFiles = files.map(convert);
  const nextWorkspace = {...workspace, knowledge:workspace.knowledge.map(convert)};
  return {
    files:nextFiles, workspace:nextWorkspace, folders:folders.filter(folder => !removedIds.has(folder.id)),
    summary:{documents:files.length+workspace.knowledge.length, moved, recategorized,
      removedFolders:removedIds.size, retainedFolders:folders.length-removedIds.size, counts},
  };
}
