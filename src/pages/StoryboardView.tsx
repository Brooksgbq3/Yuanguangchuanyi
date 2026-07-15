/**
 * StoryboardView — 分镜管理
 *
 * 智能分镜 → LLM 分析故事生成 JSON 场景列表（规范格式）
 * 生图 → 复用 CreateView 的 sd_generate 逻辑（异步，非 TCP fallback）
 */
import { useState, useEffect, useCallback, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Card, Typography, Button, Select, Tag, Table, Empty, Input, Message, Progress } from '@arco-design/web-react';
import { IconEdit, IconDownload } from '@arco-design/web-react/icon';
import { addGenerationTask } from './TaskQueueView';
import SkeletonLoader from '../components/SkeletonLoader';

const { Title, Text } = Typography;

// ─── 分镜 JSON 规范格式 ───
interface SceneFrame {
  scene_number: number;
  subtitle: string;
  characters: string[];
  prompt: string;           // 英文生图提示词
  negative_prompt?: string;
  width?: number;
  height?: number;
}

// ─── 主组件 ───
export default function StoryboardView() {
  // ─── State ───
  const [stories, setStories] = useState<any[]>([]);
  const [selectedStory, setSelectedStory] = useState<string | null>(null);
  const [scenes, setScenes] = useState<any[]>([]);
  const [editingScene, setEditingScene] = useState<string | null>(null);
  const [model, setModel] = useState('local_sd');
  const [characters, setCharacters] = useState<any[]>([]);
  const [showChars, setShowChars] = useState(false);

  // 智能分镜状态
  const [smartRunning, setSmartRunning] = useState(false);
  const [smartProgress, setSmartProgress] = useState(0);
  const [smartLog, setSmartLog] = useState('');

  // 字幕校正状态
  const [subCorrRunning, setSubCorrRunning] = useState(false);

  // 生图状态
  const [generating, setGenerating] = useState(false);
  const [genProgress, setGenProgress] = useState({ current: 0, total: 0 });
  const [genTimers, setGenTimers] = useState<Record<string, number>>({});
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [showSubtitleEditor, setShowSubtitleEditor] = useState(false);
  const [storiesLoading, setStoriesLoading] = useState(true);

  // ─── 数据加载 ───
  const load = useCallback(async () => {
    setStoriesLoading(true);
    try { setStories(await invoke<any[]>('list_stories')); } catch (e) { console.error(e); }
    const pendingId = localStorage.getItem('pending_storyboard');
    if (pendingId) {
      localStorage.removeItem('pending_storyboard');
      setTimeout(() => loadScenes(pendingId), 100);
    }
    setStoriesLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  // ─── 场景管理 ───
  const loadScenes = async (storyId: string) => {
    setSelectedStory(storyId);
    setShowChars(false);
    setSmartProgress(0);
    try {
      const story = await invoke<any>('get_story', { id: storyId });
      try { setCharacters(await invoke<any[]>('list_characters')); } catch(e) {}
      if (story.scenes && story.scenes.length > 0) {
        setScenes(story.scenes);
      } else {
        const autoScenes = generateAutoScenes(story);
        setScenes(autoScenes);
        await invoke('save_story_scenes', { storyId, scenes: autoScenes });
      }
    } catch (e) { console.error(e); }
  };

  const generateAutoScenes = (story: any) => {
    const paragraphs = story.content?.split(/。|！|？|\n\n+/).filter((p: string) => p.trim().length > 20) || [];
    return paragraphs.slice(0, 30).map((p: string, i: number) => ({
      id: crypto.randomUUID(),
      scene_number: i + 1, chapter: 1,
      title: `场景 ${i + 1}`,
      content: p.trim(),
      prompt: p.trim().slice(0, 200),
      characters: story.characters?.map((c: any) => c.name) || [],
      image_path: null, subtitles: null, status: 'Pending',
      elapsed: 0,
    }));
  };

  const updateScene = async (sceneId: string, field: string, value: any) => {
    const updated = scenes.map(s => s.id === sceneId ? { ...s, [field]: value } : s);
    setScenes(updated);
    if (selectedStory) await invoke('save_story_scenes', { storyId: selectedStory, scenes: updated });
  };

  const selectedStories = selectedStory ? stories.filter(s => s.id === selectedStory) : [];

  // ─── 智能分镜（LLM 分析 → 规范 JSON）───
  const handleSmartStoryboard = async () => {
    if (smartRunning) return;
    setSmartRunning(true);
    setSmartProgress(0);
    setSmartLog('正在获取 API Key...');

    try {
      const keys = await invoke<Array<[string, string]>>('list_api_keys');
      const apiKey = keys.find(([p]) => p === 'deepseek')?.[1] ||
        keys.find(([p]) => p === 'openai')?.[1] || '';
      if (!apiKey) {
        Message.warning('请先在设置中配置 DeepSeek/OpenAI API Key');
        setSmartRunning(false); return;
      }

      const allContent = scenes.map(s => s.content).join('\n');
      setSmartLog('正在请求 AI 分析分镜...');
      setSmartProgress(30);

      const result = await invoke<string>('smart_storyboard', {
        content: allContent.slice(0, 8000),
      });

      setSmartProgress(70);
      setSmartLog('正在解析分镜数据...');

      // 解析 LLM 返回的 JSON
      let frames: SceneFrame[];
      try {
        frames = JSON.parse(result);
        if (!Array.isArray(frames)) throw new Error('非数组');
      } catch {
        // 尝试从 markdown 代码块中提取
        const jsonMatch = result.match(/```(?:json)?\s*([\s\S]*?)```/);
        if (jsonMatch) {
          frames = JSON.parse(jsonMatch[1].trim());
        } else {
          // 找第一个 [ 到最后一个 ]
          const arrStart = result.indexOf('[');
          const arrEnd = result.lastIndexOf(']');
          if (arrStart >= 0 && arrEnd > arrStart) {
            frames = JSON.parse(result.slice(arrStart, arrEnd + 1));
          } else {
            throw new Error('未找到有效 JSON');
          }
        }
      }

      // 验证字段完整性
      if (!frames.length) throw new Error('分镜结果为空');

      const updated = scenes.map((s, i) => {
        const frame = frames[i] || frames.find((f: SceneFrame) => f.scene_number === s.scene_number) || {};
        return {
          ...s,
          subtitle: frame.subtitle || s.content,
          prompt: frame.prompt || s.prompt,
          characters: frame.characters || s.characters,
        };
      });

      setScenes(updated);
      if (selectedStory) await invoke('save_story_scenes', { storyId: selectedStory, scenes: updated });
      setSmartProgress(100);
      setSmartLog(`✅ 完成: ${frames.length} 个场景`);
      Message.success(`智能分镜完成: ${frames.length} 个场景`);
    } catch(e: any) {
      setSmartLog(`❌ 失败: ${String(e).slice(0, 80)}`);
      Message.error('智能分镜失败: ' + String(e).slice(0, 60));
    }
    setSmartRunning(false);
  };

  // ─── 字幕校正 ───
  const handleSubtitleCorrection = async () => {
    if (subCorrRunning || !selectedStory) return;
    setSubCorrRunning(true);
    try {
      const keys = await invoke<Array<[string, string]>>('list_api_keys');
      const apiKey = keys.find(([p]) => p === 'deepseek')?.[1] ||
        keys.find(([p]) => p === 'openai')?.[1] || '';
      if (!apiKey) {
        Message.warning('请先在设置中配置 DeepSeek/OpenAI API Key');
        setSubCorrRunning(false); return;
      }

      const subtitlesText = scenes.map(s =>
        `场景 ${s.scene_number}: ${s.subtitle || s.content || ''}`
      ).join('\n');

      const r = await invoke<string>('smart_storyboard', {
        apiKey,
        content: `请校正以下分镜字幕中的错别字和语法错误，保持原意不变。按原格式返回校正后的字幕文本。\\n\\n${subtitlesText.slice(0, 8000)}`,
      });

      // 解析结果
      const lines = r.split('\n').filter((l: string) => l.trim());
      let corrected = 0;
      const updated = scenes.map((s, i) => {
        const matchLine = lines.find((l: string) => l.includes(`场景 ${s.scene_number}:`));
        if (matchLine) {
          const colonIdx = matchLine.indexOf(':');
          if (colonIdx >= 0) {
            const newSub = matchLine.slice(colonIdx + 1).trim();
            if (newSub && newSub !== (s.subtitle || s.content)) {
              corrected++;
              return { ...s, subtitle: newSub };
            }
          }
        }
        return s;
      });

      setScenes(updated);
      if (selectedStory) await invoke('save_story_scenes', { storyId: selectedStory, scenes: updated });
      Message.success(`字幕校正完成，已修正 ${corrected} 条`);
    } catch (e: any) {
      Message.error('字幕校正失败: ' + String(e).slice(0, 60));
    }
    setSubCorrRunning(false);
  };

  // ─── 批量生图（复用 sd_generate）───
  const handleGenerateImages = async () => {
    if (!selectedStory) return;
    setGenerating(true);

    const pendingIds = scenes.filter(s => s.status !== 'Done').map(s => s.id);
    setGenProgress({ current: 0, total: pendingIds.length });

    // 启动全局计时器
    const t0 = Date.now();
    timerRef.current = setInterval(() => {
      setGenTimers(prev => {
        const next: Record<string, number> = {};
        for (const id of pendingIds) {
          const scene = scenes.find(s => s.id === id);
          if (scene && scene.status === 'Generating') {
            next[id] = Math.floor((Date.now() - t0) / 1000);
          }
        }
        return next;
      });
    }, 1000);

    let completed = 0;
    for (const sceneId of pendingIds) {
      const scene = scenes.find(s => s.id === sceneId);
      if (!scene) continue;

      await updateScene(sceneId, 'status', 'Generating');

      // 写入任务队列
      const prompt = scene.prompt || scene.content?.slice(0, 200) || '';
      const taskId = await addGenerationTask(prompt, {
        source: 'storyboard',
        storyId: selectedStory.id,
        storyTitle: selectedStory.title,
        sceneNumber: scenes.findIndex(s => s.id === sceneId) + 1,
        taskType: 'text2img',
      }).catch(() => null);

      try {
        const result = await invoke<string>('sd_generate', {
          prompt,
          negativePrompt: null,
          steps: null, width: null, height: null,
          cfgScale: null, seed: -1, asyncMode: false,
        });

        // 解析结果
        try {
          const parsed = JSON.parse(result);
          if (parsed.images?.[0]) {
            await updateScene(sceneId, 'image_path', `data:image/png;base64,${parsed.images[0]}`);
            await updateScene(sceneId, 'status', 'Done');
            // 自动保存到磁盘
            if (taskId) {
              invoke('save_generated_image', {
                prompt,
                imageData: parsed.images[0],
                taskId,
                paramsJson: JSON.stringify({ model: 'local_sd', source: 'storyboard' }),
              }).catch(() => {});
            }
          } else {
            await updateScene(sceneId, 'status', 'Failed');
            if (taskId) {
              invoke('update_generation_task', { id: taskId, status: 'failed', error: 'no image in response' }).catch(() => {});
            }
          }
        } catch {
          await updateScene(sceneId, 'status', 'Failed');
        }
      } catch (e) {
        await updateScene(sceneId, 'status', 'Failed');
      }
      completed++;
      setGenProgress({ current: completed, total: pendingIds.length });
    }

    // 清理计时器
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
    setGenerating(false);
    Message.success(`生图完成: ${completed}/${pendingIds.length}`);
  };

  // ─── 单场景生图 ───
  const handleSingleGenerate = async (sceneId: string) => {
    const scene = scenes.find(s => s.id === sceneId);
    if (!scene) return;

    await updateScene(sceneId, 'status', 'Generating');
    try {
      const result = await invoke<string>('sd_generate', {
        prompt: scene.prompt || scene.content?.slice(0, 200) || '',
        negativePrompt: null,
        steps: null, width: null, height: null,
        cfgScale: null, seed: -1, asyncMode: false,
      });
      const parsed = JSON.parse(result);
      if (parsed.images?.[0]) {
        await updateScene(sceneId, 'image_path', `data:image/png;base64,${parsed.images[0]}`);
        await updateScene(sceneId, 'status', 'Done');
      } else {
        await updateScene(sceneId, 'status', 'Failed');
      }
    } catch {
      await updateScene(sceneId, 'status', 'Failed');
    }
  };

  // ─── 表格列定义 ───
  const statusConfig: Record<string, { color: string; label: string }> = {
    Pending: { color: 'default', label: '待生图' },
    Generating: { color: 'arcoblue', label: '生成中' },
    Done: { color: 'green', label: '成功' },
    Failed: { color: 'red', label: '失败' },
  };

  const sceneColumns = [
    { title: '#', dataIndex: 'scene_number', width: 36, align: 'center' as const },
    {
      title: '字幕', dataIndex: 'subtitle', width: 160,
      render: (v: string, record: any) => editingScene === record.id
        ? <Input size="small" value={v || record.content}
            onChange={(val) => updateScene(record.id, 'subtitle', val)}
            onBlur={() => setEditingScene(null)}
            style={{ width: 140 }} autoFocus />
        : <span className="fs-11" style={{ cursor: 'pointer', borderBottom: '1px dashed var(--color-border)' }}
            onClick={() => setEditingScene(record.id)}>
            {(v || record.content)?.slice(0, 24)}...
          </span>
    },
    {
      title: '角色', dataIndex: 'characters', width: 100,
      render: (chars: string[]) => (
        <div className="flex-wrap">
          {chars?.slice(0, 2).map((c: string, ci: number) => (
            <Tag key={ci} color="arcoblue" className="fs-10">{c}</Tag>
          ))}
          {chars?.length > 2 && <Text type="secondary" className="fs-10">+{chars.length - 2}</Text>}
        </div>
      )
    },
    {
      title: '提示词', dataIndex: 'prompt', width: 180,
      render: (v: string) => <Text type="secondary" className="fs-11">{v?.slice(0, 40)}...</Text>
    },
    {
      title: '图片', dataIndex: 'image_path', width: 50, align: 'center' as const,
      render: (v: string) => v ? <span className="fs-18">🖼</span> : <Text type="secondary">—</Text>
    },
    {
      title: '状态', dataIndex: 'status', width: 70, align: 'center' as const,
      render: (v: string, record: any) => {
        const info = statusConfig[v] || statusConfig.Pending;
        return (
          <div className="flex-col gap-2" style={{ alignItems: 'center' }}>
            <Tag color={info.color} className="fs-10">{info.label}</Tag>
            {v === 'Generating' && genTimers[record.id] !== undefined && (
              <Text type="secondary" className="fs-10">{genTimers[record.id]}s</Text>
            )}
          </div>
        );
      }
    },
    {
      title: '操作', width: 100, align: 'center' as const,
      render: (_: any, record: any) => (
        <div className="table-actions" style={{ justifyContent: 'center' }}>
          <Button type="text" size="mini" onClick={() => handleSingleGenerate(record.id)}>
            {record.status === 'Failed' || record.status === 'Pending' ? '生图' : '重试'}
          </Button>
          <Button type="text" size="mini" className="text-danger"
            onClick={() => setScenes(scenes.filter(s => s.id !== record.id))}>✕</Button>
        </div>
      )
    },
  ];

  // ─── 渲染 ───

  const renderHeaderActions = () => (
    <div className="storyboard-header-actions">
      <Button size="small" onClick={() => setShowChars(!showChars)}>
        {showChars ? '关闭角色' : '角色'}
      </Button>
      <Select value={model} onChange={setModel} style={{ width: 100 }} size="small">
        <Select.Option value="local_sd">本地</Select.Option>
        <Select.Option value="jimeng">即梦</Select.Option>
        <Select.Option value="flux">Flux</Select.Option>
      </Select>
      <Button size="small" onClick={() => setShowSubtitleEditor(!showSubtitleEditor)}>
        {showSubtitleEditor ? '关闭字幕' : '字幕'}
      </Button>
      <Button size="small" onClick={handleSubtitleCorrection}
        disabled={smartRunning}>字幕校正</Button>
      <Button type="primary" size="small" onClick={handleSmartStoryboard}
        disabled={smartRunning} loading={smartRunning}>智能分镜</Button>
      <Button type="primary" size="small" status="success"
        onClick={handleGenerateImages} disabled={generating} loading={generating}>
        {generating ? `${genProgress.current}/${genProgress.total}` : '全部生图'}
      </Button>
    </div>
  );

  // 详情视图（选中故事后）
  if (selectedStory && selectedStories.length > 0) {
    const story = selectedStories[0];
    return (
      <div className="storyboard-detail-view">
        <div className="storyboard-detail-header">
          <Button type="text" onClick={() => setSelectedStory(null)} className="fs-14">← 返回</Button>
          <Title heading={4} className="m-0 flex-1">{story.title}</Title>
          {renderHeaderActions()}
        </div>

        {/* 智能分镜进度 */}
        {smartRunning && (
          <Card className="storyboard-chars-bar" bodyStyle={{ padding: '10px 14px' }}>
            <div className="flex-col gap-6">
              <Progress percent={smartProgress} size="small" />
              <Text type="secondary" className="fs-11">{smartLog}</Text>
            </div>
          </Card>
        )}

        {/* 角色栏 */}
        {showChars && (
          <Card className="storyboard-chars-bar" bodyStyle={{ padding: '8px 14px' }}>
            <div className="flex-wrap">
              {characters.map((c: any, i: number) => (
                <Tag key={i} color="arcoblue" style={{ border: `1px solid ${c.color || '#555'}`, background: 'transparent' }}>
                  {c.name}{c.voice ? <span className="fs-10" style={{ marginLeft: 4 }}>🎤</span> : null}
                </Tag>
              ))}
              {characters.length === 0 && <Text type="secondary">暂无角色</Text>}
            </div>
          </Card>
        )}

        {/* 字幕编辑器 */}
        {showSubtitleEditor && (
          <Card className="storyboard-chars-bar" bodyStyle={{ padding: '12px 16px' }}
            title={<Text className="fs-13 fw-600">📝 字幕编辑器</Text>}>
            <div className="flex-col gap-6">
              {scenes.map((s: any, i: number) => (
                <div key={s.id || i} className="flex-row gap-8" style={{ alignItems: 'flex-start' }}>
                  <Text type="secondary" className="fs-10" style={{ minWidth: 24, lineHeight: '28px' }}>
                    #{s.scene_number}
                  </Text>
                  <Input.TextArea
                    value={s.subtitle || s.content || ''}
                    onChange={(val: string) => {
                      const updated = scenes.map((sc: any) => sc.id === s.id ? { ...sc, subtitle: val } : sc);
                      setScenes(updated);
                      if (selectedStory) invoke('save_story_scenes', { storyId: selectedStory, scenes: updated });
                    }}
                    rows={1}
                    style={{ flex: 1, fontSize: 12, minHeight: 26 }}
                  />
                </div>
              ))}
              <div className="flex-end mt-4">
                <Text type="secondary" className="fs-10">共 {scenes.length} 条字幕，修改自动保存</Text>
                <Button size="mini" className="ml-8" onClick={() => setShowSubtitleEditor(false)}>关闭</Button>
              </div>
            </div>
          </Card>
        )}

        {/* 场景表格 */}
        <Card className="storyboard-table-wrap" bodyStyle={{ padding: 0 }}>
          <Table columns={sceneColumns} data={scenes} rowKey="id"
            pagination={false} scroll={{ y: 400 }}
            border={{ wrapper: false, cell: false }} />
        </Card>

        <div className="storyboard-summary">
          <Text type="secondary">共 {scenes.length} 个场景</Text>
          <Text type="secondary">✅ {scenes.filter(s => s.status === 'Done').length}</Text>
          <Text type="secondary">⏳ 待生图 {scenes.filter(s => s.status === 'Pending').length}</Text>
          <Text type="secondary">❌ {scenes.filter(s => s.status === 'Failed').length}</Text>
        </div>
      </div>
    );
  }

  // 故事选择视图
  return (
    <div className="view storyboard-view">
      <Title heading={3}>分镜管理</Title>
      <Text type="secondary" className="fs-14 mb-20" style={{ display: 'block' }}>
        选择一个故事，进入它的分镜编辑界面
      </Text>
      <div className="story-list">
        {storiesLoading ? (
          <SkeletonLoader type="card" count={4} />
        ) : (
          <>
        {stories.map(story => (
          <Card key={story.id} className="story-card" hoverable
            bodyStyle={{ padding: '20px' }}
            onClick={() => loadScenes(story.id)}>
            <div className="flex-between mb-8">
              <Title heading={5} className="m-0">{story.title}</Title>
              <Tag color="arcoblue" className="fs-10">{story.scenes?.length || 0} 场景</Tag>
            </div>
            <p className="story-card-desc">{story.content?.slice(0, 100)}...</p>
            <div className="story-card-footer">
              <Text type="secondary" className="fs-11">
                {new Date(story.created_at).toLocaleDateString('zh-CN')}
              </Text>
            </div>
          </Card>
        ))}
        {stories.length === 0 && <Empty description="还没有故事，先去创建故事" />}
        </>
        )}
      </div>
    </div>
  );
}
