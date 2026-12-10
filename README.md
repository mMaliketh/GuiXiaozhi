数智辅导员

## 知识库

- 文件上传后由 Xberg 提取和切分，扫描件使用本地中英文 OCR。请在预览中核对扫描文字、合并单元格和关键数字，再发布。
- Transformers.js 使用随包提供的 bge-small-zh-v1.5 ONNX 模型。LanceDB 在本机存储向量、正文片段和原文件页码。
- 检索遵循发布状态、校级、院级、专业和资料有效期。手工文字资料仍可单独维护。
- 每份文件可单独设置是否允许学生下载原文件；新文件及未设置过权限的旧文件默认禁止下载。关闭后回答不生成下载链接，下载接口也会拒绝直接访问。
- `app/data/file-knowledge` 保存文件原件、发布信息和索引。停止工作台后备份整个 `app/data`，也可保留对话、智能体设置和文字资料。
- 文件知识治理同时生成独立、按索引版本绑定的预览排版（`data/file-knowledge/previews/`），不修改原文件、知识索引或人工管理字段。常规表格以结构化表格呈现；PDF 优先按原文几何恢复真实单元格与合并关系；无法确认结构的表格使用明确标注的已识别内容列表。对话来源链接仍指向有权限访问的原文件，网页预览保持现有流程。

### 文件预览排版依赖与存量重建

普通排版由 Node.js 完成。要启用 PDF 原表几何识别，可安装 Python 依赖（Windows 使用 `py`，Linux 使用 `python3`）：

```bash
python3 -m pip install -r requirements-preview.txt
node scripts/rebuild-document-previews.mjs data
```

如使用虚拟环境，可通过 `PDF_PREVIEW_PYTHON` 指定 Python 可执行文件。脚本仅生成预览副本，不重新提取向量、不调用外部模型、不修改发布状态或人工分类。缺少几何依赖或为扫描文件时，系统仍使用保守排版，并明确提示无法核实的表格关系。

## 智能问答

独立的问答页面使用已保存的工作流。在线模型与网页搜索根据工作台配置运行，分别需要自己的 API 配置或网络。使用文档和资料模板可在顶部导航找到。

## 开发

在本目录使用 Node.js 22 或更高版本。Windows x64 发布包已包含运行时、依赖和模型文件。

```powershell
npm ci
npm test
npm start
```


## 知识库八类迁移

知识库数据保存在服务器的 `data/`，不会从 GitHub 克隆到本地。页面中的业务分类已改为八项纯文字名称；部署新代码时，还需要迁移线上旧分类和文件夹。

在服务器停止网页服务并备份整个 `data/` 后，在项目目录运行：

```bash
node scripts/migrate-knowledge-categories.mjs data
node scripts/migrate-knowledge-categories.mjs data --apply
```

第一条命令只预览；第二条将 01–08 文件夹内资料改为去掉编号后的同名分类、移入未归档，并只删除这八个文件夹；其他文件夹继续保留，可用于后续新增资料。脚本还会将当前未归档的 8 条资料按标题映射到新分类；遇到新增的未知文件夹或无法明确分类的资料会停止，不会猜测。执行前会在 `data/category-migration-backup-*` 备份三个资料清单文件。完成后重启网页服务，并核对资料总数及各分类数量。
