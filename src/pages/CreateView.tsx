/**
 * CreateView — AI 图片创作（任务队列模式）
 *
 * 点击生图 → 添加任务队列 → 占位图立即出现
 * 占位图：动态背景、计时器
 * 成功显示图片，失败显示透明红背景
 */
import { useState, useCallback, useRef, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { Card, Typography, Button, Input, Select, Tag, Message, Divider } from '@arco-design/web-react';
import { IconEdit, IconDownload, IconImage, IconDelete } from '@arco-design/web-react/icon';

const { Title, Text } = Typography;
const TextArea = Input.TextArea;

// ─── 任务状态 ───
type TaskStatus = 'queued' | 'running' | 'completed' | 'failed';

interface GenTask {
  id: string;
  prompt: string;
  negPrompt: string;
  model: string;
  img2imgMode: boolean;
  refImage: string | null;
  strength: number;
  styleName: string | null;
  status: TaskStatus;
  createdAt: number;
  startedAt: number | null;
  completedAt: number | null;
  elapsed: number;        // 实时秒数
  imageUrl: string | null; // data URL
  error: string | null;
}

interface SavedImage {
  id: number;
  url: string;
  model: string;
  device?: string;
}

interface StylePreset {
  name: string;
  description: string | null;
  model: string;
  version: string;
  style_prompt: string;
  mj_command: string;
  preview_image: string | null;
  max_concurrent: number;
  fetch_interval: number;
}

interface DbImageRecord {
  id: number;
  task_id: string | null;
  prompt: string;
  params_json: string | null;
  file_path: string;
  file_size: number | null;
  created_at: number;
}

// ─── 工具函数 ───
let taskCounter = 0;
function genTaskId(): string {
  taskCounter++;
  return `task_${Date.now()}_${taskCounter}`;
}

function formatTime(sec: number): string {
  if (sec < 60) return `${Math.floor(sec)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}m${s.toString().padStart(2, '0')}s`;
}

export default function CreateView() {
  const [prompt, setPrompt] = useState('');
  const [negPrompt, setNegPrompt] = useState('');
  const [model, setModel] = useState('local_sd');
  const [selectedStyle, setSelectedStyle] = useState<string | undefined>(undefined);
  const [stylePresets, setStylePresets] = useState<StylePreset[]>([]);
  const [tasks, setTasks] = useState<GenTask[]>([]);
  const [showCompletedOnly, setShowCompletedOnly] = useState(false);

  // 本地模型列表
  interface LocalModelInfo {
    path: string;
    name: string;
    type: string;
    size_mb: number;
    is_loaded: boolean;
    suggested_width: number;
    suggested_height: number;
  }
  const [localModels, setLocalModels] = useState<LocalModelInfo[]>([]);
  const [currentLocalModelPath, setCurrentLocalModelPath] = useState<string>('');
  const [loadingModels, setLoadingModels] = useState(false);

  // 加载本地模型列表 — 扫描本地的 .safetensors 模型文件
  const fetchLocalModels = useCallback(async () => {
    try {
      setLoadingModels(true);
      // 用 Rust 侧 sd_scan_models 命令扫描所有模型
      const models = await invoke<any[]>('sd_scan_models', {});
      if (Array.isArray(models)) {
        setLocalModels(models.map((m: any) => ({
          path: m.path || m.file_path || '',
          name: m.name || m.short_path || '未知模型',
          type: m.type || m.file_path?.toLowerCase().includes('xl') ? 'sdxl' : 'sd15',
          size_mb: m.size_mb || 0,
          is_loaded: false,
          suggested_width: m.suggested_width || 512,
          suggested_height: m.suggested_height || 512,
        })));
      }
      // 获取当前加载的模型
      const status = await invoke<any>('sd_server_status', {});
      if (status?.current_model) setCurrentLocalModelPath(status.current_model);
    } catch (e) {
      console.warn('无法获取模型列表:', e);
    } finally {
      setLoadingModels(false);
    }
  }, []);

  useEffect(() => {
    fetchLocalModels();
  }, [fetchLocalModels]);

  // 当模型名改变时 — local_sd 模式下根据列表刷新当前模型名
  const activeLocalModel = localModels.find(m => m.path === currentLocalModelPath);
  const localModelLabel = activeLocalModel
    ? `${activeLocalModel.name} (${activeLocalModel.type})`
    : '本地 SD';

  // 图生图状态
  const [img2imgMode, setImg2imgMode] = useState(false);
  const [refImage, setRefImage] = useState<string | null>(null);
  const [strength, setStrength] = useState(0.8);

  // 加载风格预设
  useEffect(() => {
    invoke<StylePreset[]>('list_style_presets').then(setStylePresets).catch(() => {});
    // 加载历史图片
    invoke<any[]>('list_saved_images', { limit: 100, offset: 0 }).then(async (imgs) => {
      const tasks: GenTask[] = [];
      for (const img of imgs) {
        try {
          const dataUrl = await invoke<string>('read_saved_image_as_base64', { id: img.id });
          tasks.push({
            id: String(img.id),
            prompt: img.prompt || '',
            negPrompt: '',
            model: 'local_sd',
            img2imgMode: false,
            refImage: null,
            strength: 0.8,
            styleName: null,
            status: 'completed' as TaskStatus,
            createdAt: img.created_at || Date.now(),
            startedAt: null,
            completedAt: img.created_at || Date.now(),
            elapsed: 0,
            imageUrl: dataUrl,
            error: null,
          });
        } catch (e) { /* 跳过无法读取的图片 */ }
      }
      setTasks(tasks);
    }).catch(() => {});
  }, []);

  // 当模型改变时清除不兼容的风格
  useEffect(() => {
    if (model !== 'midjourney' && model !== 'mj' && model !== 'local_sd') {
      setSelectedStyle(undefined);
    }
  }, [model]);

  // ─── 全局计时器：每秒更新所有 running 任务的 elapsed ───
  useEffect(() => {
    const timer = setInterval(() => {
      setTasks(prev =>
        prev.map(t =>
          t.status === 'queued' || t.status === 'running'
            ? { ...t, elapsed: Math.floor((Date.now() - (t.startedAt || t.createdAt)) / 1000) }
            : t
        )
      );
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // ─── 参考图 ───
  const pickRefImage = async () => {
    try {
      const selected = await open({
        multiple: false,
        title: '选择参考图片',
        filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
      });
      if (!selected) return;
      const b64 = await invoke<string>('read_image_as_base64', { path: selected });
      setRefImage(b64);
    } catch (e) {
      Message.error('读取图片失败: ' + String(e).slice(0, 60));
    }
  };

  const clearRefImage = () => {
    setRefImage(null);
    setImg2imgMode(false);
  };

  // ─── 删除已完成的任务图片 ───
  const deleteTaskImage = useCallback(async (task: GenTask) => {
    // 如果有保存的图片 ID，调后端删除
    if (task.imageUrl && task.id) {
      try {
        await invoke('delete_image', { id: task.id });
      } catch {}
    }
    setTasks(prev => prev.filter(t => t.id !== task.id));
    Message.success('已删除');
  }, []);

  // ─── 开始生成（添加到队列） ───
  const startGenerate = useCallback(async () => {
    if (!prompt.trim()) return;

    const taskId = genTaskId();
    const newTask: GenTask = {
      id: taskId,
      prompt: prompt.trim(),
      negPrompt: negPrompt.trim(),
      model,
      img2imgMode: img2imgMode && !!refImage,
      refImage,
      strength,
      styleName: selectedStyle || null,
      status: 'queued',
      createdAt: Date.now(),
      startedAt: null,
      completedAt: null,
      elapsed: 0,
      imageUrl: null,
      error: null,
    };

    setTasks(prev => [newTask, ...prev]);

    // 操作日志
    const now = new Date();
    const timeStr = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')} ${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}:${String(now.getSeconds()).padStart(2,'0')}::${String(now.getMilliseconds()).padStart(3,'0')}`;
    console.log(`${timeStr} [info] [user] 发送生成请求 | 模型=${model} 风格=${selectedStyle || '无'} 模式=${img2imgMode ? '图生图' : '文生图'} prompt=${prompt.trim().slice(0, 40)}`);

    // 异步启动生成（不阻塞 UI）
    runTask(taskId, newTask).catch(() => {});
  }, [prompt, negPrompt, model, img2imgMode, refImage, strength, selectedStyle]);

  const runTask = async (taskId: string, task: GenTask) => {
    // 标记 running
    setTasks(prev =>
      prev.map(t => t.id === taskId ? { ...t, status: 'running', startedAt: Date.now() } : t)
    );

    try {
      let result: string;
      if (task.img2imgMode && task.refImage) {
        const b64 = task.refImage.includes('base64,') ? task.refImage.split('base64,')[1] : task.refImage;
        result = await invoke<string>('sd_img2img', {
          prompt: task.prompt,
          negativePrompt: task.negPrompt || null,
          initImage: b64,
          strength: task.strength,
          steps: null, width: null, height: null,
          cfgScale: null, seed: -1,
        });
      } else {
        result = await invoke<string>('sd_generate', {
          prompt: task.prompt,
          negativePrompt: task.negPrompt || null,
          steps: null, width: null, height: null,
          cfgScale: null, seed: -1,
          asyncMode: false,
          styleName: task.styleName || null,
        });
      }

      const parsed = JSON.parse(result);
      if (parsed.images?.[0]) {
        const dataUrl = `data:image/png;base64,${parsed.images[0]}`;
        // 保存到数据库
        const saved = await invoke<{ id: number }>('save_generated_image', {
          taskId: null,
          prompt: task.prompt,
          imageData: parsed.images[0],
        }).catch(() => null);

        setTasks(prev =>
          prev.map(t =>
            t.id === taskId
              ? {
                  ...t,
                  status: 'completed',
                  imageUrl: dataUrl,
                  id: saved?.id || taskId,
                  completedAt: Date.now(),
                  elapsed: Math.floor((Date.now() - (t.startedAt || t.createdAt)) / 1000),
                }
              : t
          )
        );
      } else {
        setTasks(prev =>
          prev.map(t =>
            t.id === taskId
              ? {
                  ...t,
                  status: 'failed',
                  error: parsed.error || '生成失败，无返回图片',
                  completedAt: Date.now(),
                  elapsed: Math.floor((Date.now() - (t.startedAt || t.createdAt)) / 1000),
                }
              : t
          )
        );
      }
    } catch (e: any) {
      setTasks(prev =>
        prev.map(t =>
          t.id === taskId
            ? {
                ...t,
                status: 'failed',
                error: String(e).slice(0, 200),
                completedAt: Date.now(),
                elapsed: Math.floor((Date.now() - (t.startedAt || t.createdAt)) / 1000),
              }
            : t
        )
      );
    }
  };

  // ─── 下载 ───
  const downloadImage = async (task: GenTask, index: number) => {
    if (!task.imageUrl) return;
    try {
      const { save } = await import('@tauri-apps/plugin-dialog');
      const selected = await save({
        defaultPath: `ygcy_${index + 1}.png`,
        filters: [{ name: 'PNG 图片', extensions: ['png'] }]
      });
      if (!selected) return;
      const b64 = task.imageUrl.includes('base64,') ? task.imageUrl.split('base64,')[1] : task.imageUrl;
      await invoke('save_base64_file', { path: selected, data: b64 });
    } catch (e: any) {
      Message.error('保存失败: ' + String(e).slice(0, 60));
    }
  };

  const openViewer = (url: string) => {
    if ((window as any).__openImageViewer) {
      (window as any).__openImageViewer(url);
    } else {
      window.open(url, '_blank');
    }
  };

  // ─── 过滤显示的任务 ───
  const displayTasks = showCompletedOnly
    ? tasks.filter(t => t.status === 'completed')
    : tasks;

  // ─── 渲染任务卡片 ───
  const renderTaskCard = (task: GenTask, index: number) => {
    const isDone = task.status === 'completed';
    const isFailed = task.status === 'failed';
    const isRunning = task.status === 'running';
    const isQueued = task.status === 'queued';

    // 失败背景：透明红
    const failedBg = 'rgba(255, 77, 79, 0.15)';

    // 占位图动画：动态渐变背景
    const placeholderGradient = isQueued
      ? 'linear-gradient(135deg, #2d2d4d 0%, #1a1a3e 50%, #2d2d4d 100%)'
      : isRunning
      ? 'linear-gradient(135deg, #2d2d4d 0%, #3d3d6d 25%, #2d2d4d 50%, #3d3d6d 75%, #2d2d4d 100%)'
      : 'none';

    return (
      <Card
        key={task.id}
        className="image-card"
        hoverable={isDone}
        bodyStyle={{
          padding: 0,
          ...(isFailed ? { backgroundColor: failedBg } : {}),
        }}
      >
        {/* 图片或占位图 */}
        {isDone && task.imageUrl ? (
          <img
            src={task.imageUrl}
            alt={task.prompt.slice(0, 30)}
            className="image-preview"
            style={{ cursor: 'pointer' }}
            onClick={() => openViewer(task.imageUrl!)}
          />
        ) : (
          <div
            className="task-placeholder"
            style={{
              width: '100%',
              aspectRatio: '1',
              background: placeholderGradient,
              backgroundSize: isRunning ? '400% 400%' : '100% 100%',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              position: 'relative',
              overflow: 'hidden',
              borderRadius: 0,
            }}
          >
            {/* 动态背景粒子 */}
            {(isQueued || isRunning) && (
              <div className="placeholder-particles" style={{
                position: 'absolute', inset: 0,
                background: 'radial-gradient(circle at 30% 40%, rgba(108,92,231,0.08) 0%, transparent 50%)',
                animation: 'pulse-bg 2s ease-in-out infinite',
              }} />
            )}

            {/* 状态图标 */}
            {isQueued && <span style={{ fontSize: 22, fontWeight: 600, color: 'var(--color-text-3)' }}>..</span>}
            {isRunning && <span style={{ fontSize: 22, fontWeight: 600, color: 'var(--color-primary)' }}>&#8635;</span>}
            {isFailed && <span style={{ fontSize: 22, fontWeight: 600, color: 'var(--color-danger)' }}>X</span>}

            {/* 状态文字 */}
            <Text style={{ color: '#888', fontSize: 12 }}>
              {isQueued && '排队中...'}
              {isRunning && '生成中...'}
              {isFailed && '生成失败'}
            </Text>

            {/* 计时器 */}
            {task.elapsed > 0 && (
              <Tag
                color={isFailed ? 'red' : 'arcoblue'}
                className="fs-10"
                style={{ position: 'absolute', top: 6, right: 6 }}
              >
                T {formatTime(task.elapsed)}
              </Tag>
            )}

            {/* 错误信息 */}
            {isFailed && task.error && (
              <Text style={{ color: '#f56c6c', fontSize: 10, padding: '0 8px', textAlign: 'center', wordBreak: 'break-all' }}>
                {task.error}
              </Text>
            )}
          </div>
        )}

        {/* 底部信息 */}
        <div className="image-info">
          <Text type="secondary" className="fs-11" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 140 }}>
            {task.prompt.slice(0, 24)}{task.prompt.length > 24 ? '...' : ''}
          </Text>
          <div className="flex-start gap-4">
            <Tag color={isFailed ? 'red' : isDone ? 'green' : 'orange'} className="fs-10">
              {isQueued && '排队'}
              {isRunning && '生成中'}
              {isDone && `${formatTime(task.elapsed)}`}
              {isFailed && '失败'}
            </Tag>
            {isDone && (
              <>
                <Button type="text" size="mini" icon={<IconDownload />}
                  onClick={() => downloadImage(task, index)} />
                <Button type="text" size="mini" status="danger" icon={<IconDelete />}
                  onClick={() => deleteTaskImage(task)} />
              </>
            )}
            {isFailed && (
              <Button type="text" size="mini" status="danger" icon={<IconDelete />}
                onClick={() => setTasks(prev => prev.filter(t => t.id !== task.id))} />
            )}
          </div>
        </div>
      </Card>
    );
  };

  return (
    <div className="view create-view">
      <div className="create-header">
        <Title heading={3} className="m-0">AI 图片创作</Title>
        <div className="flex-start gap-6">
          <Tag color="arcoblue" className="fs-11">{model === 'local_sd' ? '本地 SD' : model}</Tag>
          {img2imgMode && <Tag color="purple" className="fs-11">图生图</Tag>}
          {tasks.some(t => t.status === 'running') && <Tag color="orange" className="fs-11">生成中...</Tag>}
          {tasks.some(t => t.status === 'queued') && <Tag color="magenta" className="fs-11">排队中...</Tag>}
        </div>
      </div>

      <div className="create-body">
        {/* 左侧面板 */}
        <div className="create-sidebar">
          <Card bodyStyle={{ padding: '16px 18px' }} style={{ borderRadius: 10 }}>
            {/* 模式切换 */}
            <div className="mb-16">
              <Text type="secondary" className="fs-11 block mb-6">模式</Text>
              <Button.Group style={{ width: '100%' }}>
                <Button
                  type={!img2imgMode ? 'primary' : 'outline'}
                  onClick={() => setImg2imgMode(false)}
                  style={{ width: '50%' }}
                >文生图</Button>
                <Button
                  type={img2imgMode ? 'primary' : 'outline'}
                  onClick={() => { setImg2imgMode(true); if (!refImage) pickRefImage(); }}
                  style={{ width: '50%' }}
                >图生图</Button>
              </Button.Group>
            </div>

            {/* 参考图 */}
            {img2imgMode && (
              <div className="mb-16">
                <Text type="secondary" className="fs-11 block mb-6">参考图</Text>
                {refImage ? (
                  <div className="ref-image-wrapper">
                    <img src={refImage} alt="参考图" className="ref-image-thumb" />
                    <Button size="mini" type="outline" onClick={pickRefImage} style={{ marginLeft: 8 }}>更换</Button>
                    <Button size="mini" status="danger" onClick={clearRefImage} style={{ marginLeft: 4 }}>清除</Button>
                    <div className="mt-6">
                      <Text type="secondary" className="fs-11">强度</Text>
                      <input
                        type="range" min="0" max="1" step="0.05"
                        value={String(strength)}
                        onChange={(v) => setStrength(Number(v))}
                        style={{ width: '100%' }}
                      />
                      <Text type="secondary" className="fs-10">{strength.toFixed(2)}</Text>
                    </div>
                  </div>
                ) : (
                  <Button type="outline" long icon={<IconImage />} onClick={pickRefImage}>选择图片</Button>
                )}
              </div>
            )}

            {/* 提示词 */}
            <div className="mb-16">
              <Text type="secondary" className="fs-11 block mb-6">提示词</Text>
              <TextArea
                value={prompt}
                onChange={setPrompt}
                placeholder="描述你想要生成的画面..."
                autoSize={{ minRows: 3, maxRows: 8 }}
              />
            </div>

            {/* 负面提示词 */}
            <div className="mb-16">
              <Text type="secondary" className="fs-11 block mb-6">负面提示词（可选）</Text>
              <TextArea
                value={negPrompt}
                onChange={setNegPrompt}
                placeholder="不想要的内容..."
                autoSize={{ minRows: 1, maxRows: 3 }}
              />
            </div>

            {/* 模型选择 */}
            <div className="mb-16">
              <Text type="secondary" className="fs-11 block mb-6">模型</Text>
              <Select value={model} onChange={(v) => {
                setModel(v as string);
                // 如果选择了本地模型路径，自动加载
                if ((v as string).startsWith('/') || (v as string).startsWith('~') || (v as string).startsWith('/Users/')) {
                  invoke<string>('sd_load_model', { modelPath: v as string })
                    .then(resp => {
                      const data = JSON.parse(resp);
                      if (data.status === 'ok' || data.status === 'ok') {
                        setCurrentLocalModelPath(v as string);
                        Message.success(`已加载: ${data.type || '本地模型'}`);
                        fetchLocalModels();
                      }
                    }).catch(e => {
                      Message.error('模型加载失败: ' + String(e).slice(0, 60));
                    });
                }
              }} style={{ width: '100%' }}
              >
                {/* 本地 SD 模型子菜单 */}
                <Select.OptGroup label={`本地 SD 模型 (${localModels.length})`}>
                  {localModels.map(m => (
                    <Select.Option key={m.path} value={m.path}>
                      <div className="flex-between" style={{ width: '100%' }}>
                        <span>{m.name}</span>
                        <span style={{ fontSize: 10, opacity: 0.6, marginLeft: 8 }}>
                          {m.type} · {m.size_mb.toFixed(0)}MB
                          {m.is_loaded ? ' ✅' : ''}
                        </span>
                      </div>
                    </Select.Option>
                  ))}
                  {localModels.length === 0 && !loadingModels && (
                    <Select.Option value="__no_models__" disabled>未发现本地模型</Select.Option>
                  )}
                  {loadingModels && (
                    <Select.Option value="__loading__" disabled>加载中...</Select.Option>
                  )}
                  <Select.Option value="__refresh__" disabled>
                    <Button type="text" size="mini" onClick={fetchLocalModels}>🔄 刷新</Button>
                  </Select.Option>
                </Select.OptGroup>
                {/* 远程 API */}
                <Select.OptGroup label="远程 API">
                  <Select.Option value="local_sd">{localModelLabel}</Select.Option>
                  <Select.Option value="jimeng">即梦</Select.Option>
                  <Select.Option value="midjourney">Midjourney</Select.Option>
                  <Select.Option value="flux">Flux</Select.Option>
                  <Select.Option value="dalle">DALL-E 3</Select.Option>
                </Select.OptGroup>
              </Select>
            </div>

            {/* 风格选择 */}
            {(model === 'midjourney' || model === 'mj' || model === 'local_sd') && (
              <div className="mb-16">
                <Text type="secondary" className="fs-11 block mb-6">风格预设</Text>
                <Select
                  value={selectedStyle}
                  onChange={setSelectedStyle}
                  style={{ width: '100%' }}
                  placeholder="选择风格后自动优化提示词"
                  allowClear
                >
                  {stylePresets.filter(p => {
                    if (model === 'local_sd') return p.model === 'sd' || p.name.startsWith('AnythingV5');
                    return true;
                  }).map(p => (
                    <Select.Option key={p.name} value={p.name}>{p.name}</Select.Option>
                  ))}
                </Select>
              </div>
            )}

            {/* 文字工具 */}
            <TextToolSection prompt={prompt} setPrompt={setPrompt} />

            {/* 生图按钮 — 永不进入 loading，总是可点击 */}
            <Button type="primary" long size="large" icon={<IconEdit />}
              onClick={startGenerate}
              disabled={!prompt.trim()}
              style={{ height: 42, fontSize: 15 }}>
              {img2imgMode ? '图生图' : '开始生成'}
            </Button>
          </Card>
        </div>

        {/* 右侧结果区 */}
        <div className="create-main scroll-y">
          <div className="result-header">
            <Text type="secondary" className="fs-12">生成结果</Text>
            <div className="flex-start gap-4">
              {tasks.length > 0 && <Tag color="arcoblue" className="fs-11">{tasks.length} 个任务</Tag>}
              {tasks.some(t => t.status === 'completed') && (
                <Button
                  type="text"
                  size="mini"
                  className="fs-11"
                  onClick={() => setShowCompletedOnly(!showCompletedOnly)}
                  style={{ color: '#6c5ce7' }}
                >
                  {showCompletedOnly ? '显示全部' : `仅成功`}
                </Button>
              )}
            </div>
          </div>

          <div className="image-grid">
            {displayTasks.length === 0 && (
              <p className="empty-hint">输入提示词并点击「开始生成」</p>
            )}
            {displayTasks.map((task, i) => renderTaskCard(task, i))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── 文字工具子组件（保持不变） ───
function TextToolSection({ prompt, setPrompt }: { prompt: string; setPrompt: (v: string) => void }) {
  const { Title, Text } = Typography;
  const TextArea = Input.TextArea;
  const [showRewrite, setShowRewrite] = useState(false);
  const [rewriteInput, setRewriteInput] = useState('');
  const [rewriteStyle, setRewriteStyle] = useState('polish');
  const [rewriteResult, setRewriteResult] = useState('');
  const [rewriting, setRewriting] = useState(false);
  const [imitationMode, setImitationMode] = useState(false);
  const [imitationInput, setImitationInput] = useState('');
  const [imitationStyle, setImitationStyle] = useState('现代都市');
  const [imitationResult, setImitationResult] = useState('');

  const doRewrite = async () => {
    const text = rewriteInput.trim() || prompt.trim();
    if (!text) { Message.warning('请输入要改写的内容'); return; }
    let instruction = '';
    if (rewriteStyle === 'polish') instruction = '润色并优化以下中文描述，使其更适合 AI 绘画：更生动、更具体、更富画面感。只输出改写后的结果，不要解释。';
    else if (rewriteStyle === 'english') instruction = 'Translate the following description to English, optimize it for Stable Diffusion / Midjourney prompt: add artistic style keywords, lighting, and composition terms. Output only the translated prompt.';
    else if (rewriteStyle === 'shorten') instruction = '精简以下描述，保留核心视觉元素，去除冗余修饰词。只输出精简结果。';
    else instruction = '将以下描述改写得更加华丽、富有文学色彩。只输出改写结果。';

    setRewriting(true);
    try {
      const res = await invoke('chat_completion', { messages: [
        { role: 'system', content: instruction },
        { role: 'user', content: text }
      ]});
      const data = JSON.parse(res as string);
      const reply = data.choices?.[0]?.message?.content || '';
      setRewriteResult(reply);
      setPrompt(reply);
      Message.success('改写完成，已填入提示词框');
    } catch (e: any) {
      Message.error('改写失败: ' + String(e).slice(0, 60));
    } finally {
      setRewriting(false);
    }
  };

  const doImitation = async () => {
    if (!imitationInput.trim()) { Message.warning('请输入范文'); return; }
    if (!imitationStyle.trim()) { Message.warning('请输入仿写主题'); return; }
    setRewriting(true);
    try {
      const instruction = `你是一位擅长模仿文风的作家。请仔细分析下面范文的写作风格（包括句式结构、用词习惯、语气口吻、修辞手法等），然后以完全相同的风格，围绕"${imitationStyle}"这个主题创作一段新的内容。只输出仿写内容，不要解释。\n\n范文：\n${imitationInput.slice(0, 3000)}`;
      const res = await invoke('chat_completion', { messages: [
        { role: 'system', content: instruction },
        { role: 'user', content: '请开始仿写' }
      ]});
      const data = JSON.parse(res as string);
      const reply = data.choices?.[0]?.message?.content || '';
      setImitationResult(reply);
      setPrompt(reply);
      Message.success('仿写完成，已填入提示词框');
    } catch (e: any) {
      Message.error('仿写失败: ' + String(e).slice(0, 60));
    } finally {
      setRewriting(false);
    }
  };

  return (
    <>
      <Divider style={{ margin: '8px 0' }} />
      <div className="mb-16">
        <Button type="text" size="mini" className="fs-11" onClick={() => setShowRewrite(!showRewrite)}>
          {showRewrite ? '收起' : '文字工具'}
        </Button>
      </div>
      {showRewrite && (
        <div className="rewrite-section">
          <div className="mb-8">
            <Select value={rewriteStyle} onChange={setRewriteStyle} size="small" style={{ width: '100%' }}>
              <Select.Option value="polish">润色</Select.Option>
              <Select.Option value="english">翻译成英文</Select.Option>
              <Select.Option value="shorten">精简</Select.Option>
              <Select.Option value="embellish">华丽化</Select.Option>
            </Select>
          </div>
          <div className="mb-8">
            <TextArea
              value={rewriteInput}
              onChange={setRewriteInput}
              placeholder="留空则改写当前提示词..."
              autoSize={{ minRows: 1, maxRows: 3 }}
              style={{ fontSize: 12 }}
            />
          </div>
          <div className="flex-start gap-4 mb-8">
            <Button type="primary" size="mini" loading={rewriting} onClick={doRewrite}>执行</Button>
            <Button size="mini" type="outline" onClick={() => { setRewriteInput(''); setRewriteResult(''); }}>清除</Button>
          </div>
          {rewriteResult && (
            <div className="mb-8">
              <Text type="secondary" className="fs-10 block mb-4">改写结果（已自动填入提示词框）</Text>
              <div className="rewrite-result">{rewriteResult}</div>
            </div>
          )}

          <Divider style={{ margin: '8px 0' }} />

          <div className="mb-8">
            <Button type="text" size="mini" className="fs-11"
              onClick={() => setImitationMode(!imitationMode)}>
              {imitationMode ? '收起仿写' : '仿写'}
            </Button>
          </div>
          {imitationMode && (
            <>
              <div className="mb-8">
                <Text type="secondary" className="fs-10 block mb-4">范文</Text>
                <TextArea
                  value={imitationInput}
                  onChange={setImitationInput}
                  placeholder="输入范文，AI 将模仿其风格写新内容..."
                  autoSize={{ minRows: 2, maxRows: 4 }}
                  style={{ fontSize: 12 }}
                />
              </div>
              <div className="mb-8">
                <Text type="secondary" className="fs-10 block mb-4">仿写主题</Text>
                <Input
                  value={imitationStyle}
                  onChange={setImitationStyle}
                  placeholder="例如：现代都市、古风..."
                  style={{ fontSize: 12 }}
                />
              </div>
              <div className="flex-start gap-4 mb-8">
                <Button type="primary" size="mini" loading={rewriting} onClick={doImitation}>执行仿写</Button>
              </div>
              {imitationResult && (
                <div className="mb-8">
                  <Text type="secondary" className="fs-10 block mb-4">仿写结果</Text>
                  <div className="rewrite-result">{imitationResult}</div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
