import { useState, useEffect, useCallback, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { Card, Typography, Button, Input, Tag, Empty, Message, Modal } from '@arco-design/web-react';
import { IconPlus, IconDelete, IconUpload, IconCopy, IconExport, IconImport, IconPen } from '@arco-design/web-react/icon';
import SkeletonLoader from '../components/SkeletonLoader';

const { Title, Text } = Typography;
const TextArea = Input.TextArea;

interface Project {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
  project_dir: string | null;
  original_text: string | null;
  subtitle_srt: string | null;
  scenes_count?: number;
  images_count?: number;
}

// ─── Drag-drop zone shared styles ───
const DROP_ZONE_STYLE: React.CSSProperties = {
  position: 'relative',
  border: '2px dashed var(--color-border-2)',
  borderRadius: 10,
  padding: 0,
  transition: 'border-color 0.2s',
};

const TEXTAREA_STYLE: React.CSSProperties = {
  border: 'none',
  background: 'transparent',
  resize: 'vertical',
};

function handleDropZoneDragOver(e: React.DragEvent<HTMLDivElement>) {
  e.preventDefault();
  (e.currentTarget as HTMLElement).style.borderColor = 'var(--color-primary)';
}

function handleDropZoneDragLeave(e: React.DragEvent<HTMLDivElement>) {
  (e.currentTarget as HTMLElement).style.borderColor = 'var(--color-border-2)';
}

function createDropHandler(
  type: 'text' | 'srt',
  cb: (type: 'text' | 'srt', files: FileList | null) => void,
) {
  return (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).style.borderColor = 'var(--color-border-2)';
    cb(type, e.dataTransfer.files);
  };
}

export default function StoryView() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [showImport, setShowImport] = useState(false);
  const [projectName, setProjectName] = useState('');
  const [originalText, setOriginalText] = useState('');
  const [srtContent, setSrtContent] = useState('');
  const [search, setSearch] = useState('');
  const [importing, setImporting] = useState(false);
  const [newProjectId, setNewProjectId] = useState<string | null>(null);
  const [recentStories, setRecentStories] = useState<Array<{ id: string; title: string }>>([]);
  const [loading, setLoading] = useState(true);

  // 重命名 Modal
  const [renameVisible, setRenameVisible] = useState(false);
  const [renameId, setRenameId] = useState('');
  const [renameName, setRenameName] = useState('');

  // 加载最近打开的故事
  useEffect(() => {
    try {
      const raw = localStorage.getItem('recent_stories');
      if (raw) setRecentStories(JSON.parse(raw));
    } catch {}
  }, []);

  const saveRecent = (id: string, title: string) => {
    const updated = [{ id, title }, ...recentStories.filter(s => s.id !== id)].slice(0, 10);
    setRecentStories(updated);
    localStorage.setItem('recent_stories', JSON.stringify(updated));
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const ps = await invoke<any[]>('list_projects');
      setProjects(ps.map(p => ({
        ...p,
        scenes_count: 0,
        images_count: p.images?.length || 0,
      })));
    } catch (e) { console.error(e); }
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  // 监听新建项目后自动跳转
  useEffect(() => {
    if (newProjectId && (window as any).__navigateToStoryboard) {
      (window as any).__navigateToStoryboard(newProjectId);
      setNewProjectId(null);
    }
  }, [newProjectId]);

  const openImportModal = () => {
    setProjectName('');
    setOriginalText('');
    setSrtContent('');
    setShowImport(true);
  };

  const handleImport = async () => {
    if (!projectName.trim()) { Message.warning('请输入工程名称'); return; }
    if (!originalText.trim() && !srtContent.trim()) { Message.warning('请至少输入原文或 SRT 字幕'); return; }
    setImporting(true);
    try {
      // 检查是否设置了工程目录
      const dir = await invoke<string>('get_projects_dir');
      if (!dir) { Message.error('请先在设置中配置工程管理目录'); setImporting(false); return; }

      // 创建工程
      const project = await invoke<any>('create_project', { name: projectName.trim() });

      // ─── 同步创建 story（分镜页面读的是 stories，不是 projects）───
      let storyId = project.id;
      if (originalText.trim()) {
        // 有原文：用 import_novel 创建 story
        const story = await invoke<any>('import_novel', {
          title: projectName.trim(),
          author: null,
          content: originalText.trim(),
        });
        storyId = story.id;

        // 先把原文导入 project
        await invoke('import_original_text', { projectId: project.id, text: originalText.trim() });
      } else if (srtContent.trim()) {
        // 只有 SRT：创建空 story
        const story = await invoke<any>('create_story', {
          title: projectName.trim(),
          author: null,
          content: '',
          mode: 'novel',
        });
        storyId = story.id;

        // 导入 SRT
        await invoke('import_srt', { projectId: project.id, srtContent: srtContent.trim() });
      } else {
        // 只有名字：创建空 story
        const story = await invoke<any>('create_story', {
          title: projectName.trim(),
          author: null,
          content: '',
          mode: 'novel',
        });
        storyId = story.id;
      }

      Message.success('工程创建成功');
      setShowImport(false);
      load();

      // 跳转到分镜
      setNewProjectId(storyId);
    } catch (e: any) {
      Message.error('创建失败: ' + String(e).slice(0, 120));
    } finally { setImporting(false); }
  };

  const del = async (id: string) => {
    Modal.confirm({
      title: '确认删除',
      content: '项目将被移至回收站，7 天内可恢复。确定删除？',
      okText: '删除',
      cancelText: '取消',
      okButtonProps: { status: 'danger' },
      onOk: async () => {
        try { await invoke('delete_project', { id }); load(); Message.success('已移至回收站'); } catch (e) { Message.error('删除失败: ' + e); }
      },
    });
  };

  // ─── 复制项目 ───
  const copyProject = async (id: string) => {
    try {
      await invoke('copy_project', { id });
      Message.success('项目已复制');
      load();
    } catch (e: any) {
      Message.error('复制失败: ' + String(e).slice(0, 120));
    }
  };

  // ─── 重命名项目 ───
  const openRenameModal = (id: string, name: string) => {
    setRenameId(id);
    setRenameName(name);
    setRenameVisible(true);
  };

  const handleRename = async () => {
    if (!renameName.trim()) { Message.warning('请输入新名称'); return; }
    try {
      await invoke('rename_project', { id: renameId, newName: renameName.trim() });
      Message.success('重命名成功');
      setRenameVisible(false);
      load();
    } catch (e: any) {
      Message.error('重命名失败: ' + String(e).slice(0, 120));
    }
  };

  // ─── 导出项目 ───
  const exportProject = async (id: string, name: string) => {
    try {
      const exportPath = await save({
        defaultPath: `${name}.ygcy`,
        filters: [{ name: '愿光传意项目文件', extensions: ['ygcy'] }],
      });
      if (exportPath) {
        await invoke('export_project', { id, exportPath });
        Message.success('项目导出成功');
      }
    } catch (e: any) {
      Message.error('导出失败: ' + String(e).slice(0, 120));
    }
  };

  // ─── 导入项目 ───
  const importProjectFile = async () => {
    try {
      const filePath = await open({
        multiple: false,
        title: '选择项目文件',
        filters: [{ name: '愿光传意项目文件', extensions: ['ygcy', 'json'] }],
      });
      if (filePath) {
        const project = await invoke<any>('import_project', { filePath });
        Message.success(`项目「${project.name}」导入成功`);
        load();
      }
    } catch (e: any) {
      Message.error('导入失败: ' + String(e).slice(0, 120));
    }
  };

  const filtered = projects.filter(p => p.name.includes(search));

  // 文件拖拽处理
  const handleFileDrop = async (type: 'text' | 'srt', files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    const content = await file.text();
    if (type === 'text') {
      setOriginalText(content);
    } else {
      setSrtContent(content);
    }
  };

  // 系统文件选择
  const pickFile = async (type: 'text' | 'srt') => {
    try {
      const selected = await open({
        multiple: false,
        title: type === 'text' ? '选择原文文件' : '选择 SRT 字幕文件',
        filters: [{
          name: type === 'text' ? '文本文件' : '字幕文件',
          extensions: type === 'text' ? ['txt', 'md'] : ['srt']
        }]
      });
      if (selected) {
        // 读取文件内容（通过 Tauri 命令或者前端 fetch）
        const content = await invoke<string>('read_text_file', { path: selected });
        if (type === 'text') setOriginalText(content);
        else setSrtContent(content);
      }
    } catch (e) { console.error(e); }
  };

  // ─── Render: Import Modal ───
  const renderImportPanel = () => (
    <div className="flex-col gap-16">
      {/* 工程名称 */}
      <div>
        <Text type="secondary" className="fs-11 mb-6" style={{ display: 'block' }}>工程名称</Text>
        <Input
          value={projectName}
          onChange={setProjectName}
          placeholder="输入工程名称..."
        />
      </div>

      {/* 原文区域 */}
      <div>
        <div className="flex-between mb-6">
          <Text type="secondary" className="fs-11">原文（小说/剧本）</Text>
          <Button type="text" size="mini" icon={<IconUpload />} onClick={() => pickFile('text')}>选择文件</Button>
        </div>
        <div
          style={DROP_ZONE_STYLE}
          onDragOver={handleDropZoneDragOver}
          onDragLeave={handleDropZoneDragLeave}
          onDrop={createDropHandler('text', handleFileDrop)}
        >
          <TextArea
            value={originalText}
            onChange={setOriginalText}
            rows={6}
            placeholder="粘贴原文内容，或拖拽 .txt 文件到此处..."
            style={TEXTAREA_STYLE}
          />
          <div className="text-right px-12 py-4">
            <Text type="secondary" className="fs-10" style={{ color: 'var(--color-text-4)' }}>
              {originalText.length > 0 ? `已输入 ${originalText.length} 字` : '支持拖拽 .txt 文件'}
            </Text>
          </div>
        </div>
      </div>

      {/* SRT 区域 */}
      <div>
        <div className="flex-between mb-6">
          <Text type="secondary" className="fs-11">字幕（SRT）</Text>
          <Button type="text" size="mini" icon={<IconUpload />} onClick={() => pickFile('srt')}>选择文件</Button>
        </div>
        <div
          style={DROP_ZONE_STYLE}
          onDragOver={handleDropZoneDragOver}
          onDragLeave={handleDropZoneDragLeave}
          onDrop={createDropHandler('srt', handleFileDrop)}
        >
          <TextArea
            value={srtContent}
            onChange={setSrtContent}
            rows={4}
            placeholder="粘贴 SRT 字幕内容，或拖拽 .srt 文件到此处..."
            style={TEXTAREA_STYLE}
          />
          <div className="text-right px-12 py-4">
            <Text type="secondary" className="fs-10" style={{ color: 'var(--color-text-4)' }}>
              {srtContent.length > 0 ? 'SRT 已导入' : '支持拖拽 .srt 文件'}
            </Text>
          </div>
        </div>
      </div>

      {/* 按钮 */}
      <div className="flex-row flex-end gap-10">
        <Button onClick={() => setShowImport(false)}>取消</Button>
        <Button
          type="primary"
          onClick={handleImport}
          disabled={importing || !projectName.trim() || (!originalText.trim() && !srtContent.trim())}
          loading={importing}
          size="large"
        >
          创建工程
        </Button>
      </div>
    </div>
  );

  // ─── Render: Story Card ───
  const renderStoryCard = (p: Project) => (
    <Card
      key={p.id}
      className="story-card"
      hoverable
      bodyStyle={{ padding: 20 }}
      onClick={() => {
        saveRecent(p.id, p.name);
        if ((window as any).__navigateToStoryboard) (window as any).__navigateToStoryboard(p.id);
      }}
    >
      <div className="story-card-top">
        <Tag color="arcoblue" className="fs-10">{p.original_text ? '有原文' : '无原文'}</Tag>
        <Tag color="green" className="fs-10">{p.subtitle_srt ? '有字幕' : '无字幕'}</Tag>
      </div>
      <Title heading={5} className="story-card-title" style={{ margin: '6px 0' }}>{p.name}</Title>
      <p className="story-card-desc">
        图片 {p.images_count || 0} 张 · 创建于 {new Date(p.created_at).toLocaleDateString('zh-CN')}
      </p>
      <div className="story-card-footer">
        <Text type="secondary" className="fs-10">
          更新: {new Date(p.updated_at).toLocaleDateString('zh-CN')}
        </Text>
        <div className="story-card-actions">
          <Button
            type="text"
            size="mini"
            icon={<IconCopy />}
            title="复制"
            onClick={e => { e.stopPropagation(); copyProject(p.id); }}
            style={{ color: 'var(--color-text-2)' }}
          />
          <Button
            type="text"
            size="mini"
            icon={<IconPen />}
            title="重命名"
            onClick={e => { e.stopPropagation(); openRenameModal(p.id, p.name); }}
            style={{ color: 'var(--color-text-2)' }}
          />
          <Button
            type="text"
            size="mini"
            icon={<IconExport />}
            title="导出"
            onClick={e => { e.stopPropagation(); exportProject(p.id, p.name); }}
            style={{ color: 'var(--color-text-2)' }}
          />
          <Button
            type="text"
            size="mini"
            icon={<IconDelete />}
            title="删除"
            onClick={e => { e.stopPropagation(); del(p.id); }}
            style={{ color: 'var(--color-danger)' }}
          />
        </div>
      </div>
    </Card>
  );

  // ─── Main Render ───
  return (
    <div className="view">
      <div className="story-header">
        <Title heading={3} className="m-0">项目管理</Title>
        <div className="flex-row gap-6">
          <Button icon={<IconImport />} onClick={importProjectFile} size="large">
            导入 .ygcy
          </Button>
          <Button type="primary" icon={<IconPlus />} onClick={openImportModal} size="large">
            新建
          </Button>
        </div>
      </div>

      {/* 统一导入 Modal */}
      <Modal
        title="导入工程"
        visible={showImport}
        onCancel={() => setShowImport(false)}
        footer={null}
        style={{ width: 680 }}
        unmountOnExit
      >
        {renderImportPanel()}
      </Modal>

      {/* 重命名 Modal */}
      <Modal
        title="重命名工程"
        visible={renameVisible}
        onCancel={() => setRenameVisible(false)}
        onOk={handleRename}
        okText="确认"
        cancelText="取消"
      >
        <div style={{ margin: '12px 0' }}>
          <Text type="secondary" className="fs-11 mb-6" style={{ display: 'block' }}>新名称</Text>
          <Input
            value={renameName}
            onChange={setRenameName}
            placeholder="输入新工程名称..."
            onPressEnter={handleRename}
          />
        </div>
      </Modal>

      {/* 搜索 */}
      <div className="mb-14" style={{ maxWidth: 400 }}>
        <Input placeholder="搜索工程..." value={search} onChange={setSearch} />
      </div>

      {/* 最近打开 */}
      {recentStories.length > 0 && (
        <div className="mb-14">
          <Text type="secondary" className="fs-11 block mb-6">最近打开</Text>
          <div className="flex-row gap-6 flex-wrap">
            {recentStories.map(s => (
              <Tag
                key={s.id}
                color="arcoblue"
                className="fs-11"
                style={{ cursor: 'pointer', padding: '4px 10px' }}
                onClick={() => {
                  saveRecent(s.id, s.title);
                  if ((window as any).__navigateToStoryboard) (window as any).__navigateToStoryboard(s.id);
                }}
              >
                {s.title}
              </Tag>
            ))}
          </div>
        </div>
      )}

      {/* 工程列表 */}
      <div className="story-list">
        {loading ? (
          <SkeletonLoader type="card" count={6} />
        ) : (
          <>
        {filtered.length === 0 && (
          <Empty
            description={search ? '未找到匹配的工程' : '暂无工程，点击「新建」或「导入 .ygcy」开始'}
          />
        )}
        {filtered.map(p => renderStoryCard(p))}
        </>
        )}
      </div>
    </div>
  );
}
