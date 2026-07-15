/**
 * TaskQueueView — 全局任务队列面板
 *
 * 数据源：后端 SQLite 数据库（create_generation_task / list_generation_tasks / update_generation_task）
 * 实时显示所有生图任务、批量分镜进度、失败重试。
 */
import { useState, useEffect, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Card, Typography, Button, Tag, Progress, Badge, Message } from '@arco-design/web-react';
import { IconClose, IconRefresh, IconDelete } from '@arco-design/web-react/icon';

const { Title, Text } = Typography;

// ─── 任务项类型（对应后端 GenerationTask）───
interface GenerationTask {
  id: string;
  task_type: string;
  status: string;
  prompt: string;
  negative_prompt: string;
  model: string;
  progress: number;
  result_data: string | null;
  result_path: string | null;
  error: string | null;
  source: string;
  story_id: string | null;
  story_title: string | null;
  scene_number: number | null;
  params_json: string | null;
  created_at: number;
  completed_at: number | null;
  duration_ms: number | null;
}

interface TaskStats {
  total: number;
  running: number;
  queued: number;
  completed: number;
  failed: number;
}

// ─── 全局状态管理（跨组件共享）───
type Listener = () => void;
const globalListeners: Listener[] = [];

export function subscribeTasks(listener: Listener) {
  globalListeners.push(listener);
  return () => {
    const idx = globalListeners.indexOf(listener);
    if (idx >= 0) globalListeners.splice(idx, 1);
  };
}

function notifyTasksChanged() {
  globalListeners.forEach(fn => fn());
}

/**
 * 创建并提交一个生图任务到后端数据库
 */
export async function addGenerationTask(
  prompt: string,
  opts?: {
    negativePrompt?: string;
    model?: string;
    source?: string;
    storyId?: string;
    storyTitle?: string;
    sceneNumber?: number;
    taskType?: string;
    paramsJson?: string;
  }
): Promise<string> {
  const task = await invoke<GenerationTask>('create_generation_task', {
    prompt,
    negativePrompt: opts?.negativePrompt || null,
    model: opts?.model || 'local_sd',
    source: opts?.source || 'create',
    storyId: opts?.storyId || null,
    storyTitle: opts?.storyTitle || null,
    sceneNumber: opts?.sceneNumber ?? null,
    taskType: opts?.taskType || 'text2img',
    paramsJson: opts?.paramsJson || null,
  });
  notifyTasksChanged();

  // 自动触发后端生图
  invoke<string>('sd_generate', {
    prompt,
    negativePrompt: opts?.negativePrompt || null,
    steps: null,
    width: null,
    height: null,
    cfgScale: null,
    seed: -1,
    asyncMode: false,
    styleName: null,
  })
    .then(result => {
      try {
        const parsed = JSON.parse(result);
        // 更新任务状态为 completed，保存结果
        const imageData = parsed.images?.[0];
        if (imageData) {
          // 保存图片到磁盘
          invoke<string>('save_generated_image', {
            prompt,
            imageData: imageData,
            taskId: task.id,
            paramsJson: opts?.paramsJson || null,
          }).catch(e => console.error('保存图片失败:', e));
        }
      } catch {
        // result 不是 JSON，可能是错误消息
      }
      notifyTasksChanged();
    })
    .catch(e => {
      invoke('update_generation_task', {
        id: task.id,
        status: 'failed',
        error: String(e).slice(0, 500),
      }).catch(() => {});
      notifyTasksChanged();
    });

  return task.id;
}

/**
 * 重试失败任务
 */
export async function retryGenerationTask(id: string) {
  await invoke('update_generation_task', {
    id,
    status: 'queued',
    progress: 0,
    error: null,
  }).catch(() => {});
  notifyTasksChanged();
  // 重新触发生成
  const tasks = await invoke<GenerationTask[]>('list_generation_tasks', {
    limit: 1,
    offset: 0,
  });
  const task = tasks.find(t => t.id === id);
  if (task) {
    invoke<string>('sd_generate', {
      prompt: task.prompt,
      negativePrompt: task.negative_prompt || null,
      steps: null,
      width: null,
      height: null,
      cfgScale: null,
      seed: -1,
      asyncMode: false,
      styleName: null,
    })
      .then(result => {
        try {
          const parsed = JSON.parse(result);
          if (parsed.images?.[0]) {
            invoke('save_generated_image', {
              prompt: task.prompt,
              imageData: parsed.images[0],
              taskId: id,
              paramsJson: null,
            }).catch(() => {});
          }
        } catch { /* ignore */ }
        notifyTasksChanged();
      })
      .catch(e => {
        invoke('update_generation_task', { id, status: 'failed', error: String(e).slice(0, 500) }).catch(() => {});
        notifyTasksChanged();
      });
  }
}

/**
 * 获取任务统计
 */
export async function getTaskStats(): Promise<TaskStats> {
  try {
    return await invoke<TaskStats>('get_generation_task_stats');
  } catch {
    return { total: 0, running: 0, queued: 0, completed: 0, failed: 0 };
  }
}

/**
 * 清除已完成/失败任务
 */
export async function clearCompletedTasks() {
  await invoke('clean_generation_tasks');
  notifyTasksChanged();
}

// ─── 任务队列 UI 组件 ───

interface TaskQueuePanelProps {
  visible: boolean;
  onClose: () => void;
}

export default function TaskQueuePanel({ visible, onClose }: TaskQueuePanelProps) {
  const [tasks, setTasks] = useState<GenerationTask[]>([]);
  const [stats, setStats] = useState<TaskStats>({ total: 0, running: 0, queued: 0, completed: 0, failed: 0 });
  const [loading, setLoading] = useState(false);

  const fetchTasks = useCallback(async () => {
    setLoading(true);
    try {
      const [taskList, taskStats] = await Promise.all([
        invoke<GenerationTask[]>('list_generation_tasks', { limit: 200, offset: 0 }),
        invoke<TaskStats>('get_generation_task_stats'),
      ]);
      setTasks(taskList);
      setStats(taskStats);
    } catch (e) {
      console.error('获取任务列表失败:', e);
    }
    setLoading(false);
  }, []);

  // 初次加载 + 订阅变更通知
  useEffect(() => {
    fetchTasks();
    const unsub = subscribeTasks(() => fetchTasks());
    // 定时刷新（每 2 秒）
    const interval = setInterval(fetchTasks, 2000);
    return () => {
      unsub();
      clearInterval(interval);
    };
  }, [fetchTasks]);

  if (!visible) return null;

  const statusMap: Record<string, { color: string; label: string }> = {
    queued: { color: 'default', label: '排队中' },
    running: { color: 'arcoblue', label: '生成中' },
    completed: { color: 'green', label: '完成' },
    failed: { color: 'red', label: '失败' },
    timeout: { color: 'orange', label: '超时' },
  };

  const handleRetry = async (id: string) => {
    await retryGenerationTask(id);
    Message.success('已重新提交');
  };

  const handleClean = async () => {
    await clearCompletedTasks();
    Message.success('已清除完成/失败的任务');
  };

  const handleDelete = async (id: string) => {
    await invoke('delete_generation_task', { id });
    fetchTasks();
  };

  return (
    <div className="task-queue-overlay" style={{
      position: 'fixed', top: 0, right: 0, bottom: 0, width: 400,
      zIndex: 1000, background: 'var(--color-bg-1)',
      borderLeft: '1px solid var(--color-border)',
      display: 'flex', flexDirection: 'column',
      boxShadow: '-4px 0 24px rgba(0,0,0,0.3)',
      animation: 'slideIn 0.2s cubic-bezier(.4,0,.2,1)',
    }}>
      {/* 头部 */}
      <div className="flex-between" style={{ padding: '16px 20px', borderBottom: '1px solid var(--color-border)' }}>
        <div className="flex-start gap-8">
          <Title heading={5} className="m-0">任务队列</Title>
          <Badge count={stats.running + stats.queued} style={{ backgroundColor: 'var(--color-primary)' }} />
        </div>
        <div className="flex-start gap-6">
          {stats.completed + stats.failed > 0 && (
            <Button type="text" size="mini" onClick={handleClean}>
              清除已完成
            </Button>
          )}
          <Button type="text" size="mini" icon={<IconClose />} onClick={onClose} />
        </div>
      </div>

      {/* 统计栏 */}
      <div className="flex-row gap-16" style={{ padding: '10px 20px', borderBottom: '1px solid var(--color-border-2)' }}>
        <Text type="secondary" className="fs-11">总计: {stats.total}</Text>
        {stats.running > 0 && <Text className="fs-11" style={{ color: 'var(--color-primary)' }}>运行中: {stats.running}</Text>}
        {stats.queued > 0 && <Text type="warning" className="fs-11">排队: {stats.queued}</Text>}
        {stats.failed > 0 && <Text className="fs-11" style={{ color: 'var(--color-danger)' }}>失败: {stats.failed}</Text>}
        {stats.completed > 0 && <Text className="fs-11 text-success">完成: {stats.completed}</Text>}
        {loading && <Text type="secondary" className="fs-10">刷新中...</Text>}
      </div>

      {/* 任务列表 */}
      <div className="scroll-y flex-1" style={{ padding: '8px 12px' }}>
        {tasks.length === 0 && (
          <div className="text-center mt-40">
            <Text type="secondary">暂无任务（历史任务已持久化到数据库）</Text>
          </div>
        )}
        {tasks.map(task => {
          const info = statusMap[task.status] || statusMap.queued;
          const elapsed = task.status === 'running'
            ? `${Math.floor((Date.now() - task.created_at) / 1000)}s`
            : task.duration_ms
              ? `${(task.duration_ms / 1000).toFixed(1)}s`
              : '';
          return (
            <div key={task.id} className="task-queue-item" style={{
              padding: '10px 12px', borderRadius: 8,
              marginBottom: 6, background: 'var(--color-bg-2)',
              border: '1px solid var(--color-border)',
            }}>
              <div className="flex-between mb-4">
                <div className="flex-start gap-6">
                  <Tag color={info.color} className="fs-10">{info.label}</Tag>
                  <Tag className="fs-10">{task.model}</Tag>
                  {task.result_path && <Tag color="green" className="fs-10">已保存</Tag>}
                </div>
                <Text type="secondary" className="fs-10">{elapsed}</Text>
              </div>
              <Text className="fs-11 block" ellipsis={{ rows: 1 }} style={{ marginBottom: 4 }}>
                {task.prompt.slice(0, 80)}{task.prompt.length > 80 ? '...' : ''}
              </Text>
              {task.story_title && (
                <Text type="secondary" className="fs-10 block">
                  {task.story_title}{task.scene_number ? ` · 场景${task.scene_number}` : ''}
                </Text>
              )}
              {task.status === 'running' && (
                <Progress percent={task.progress || 30} size="small" animation />
              )}
              {task.status === 'failed' && task.error && (
                <div className="flex-between mt-4">
                  <Text type="error" className="fs-10" ellipsis={{ rows: 1 }}>{task.error.slice(0, 60)}</Text>
                  <div className="flex-start gap-4">
                    <Button type="text" size="mini" icon={<IconRefresh />} onClick={() => handleRetry(task.id)}>重试</Button>
                    <Button type="text" size="mini" icon={<IconDelete />} onClick={() => handleDelete(task.id)} />
                  </div>
                </div>
              )}
              {task.status === 'completed' && (
                <div className="flex-between mt-4">
                  <Text type="secondary" className="fs-10">
                    {task.result_path ? `📁 ${task.result_path.split('/').pop() || '已保存'}` : '等待保存'}
                  </Text>
                  <Button type="text" size="mini" onClick={() => handleDelete(task.id)}>移除</Button>
                </div>
              )}
              {task.status === 'queued' && (
                <div className="flex-end mt-4">
                  <Button type="text" size="mini" onClick={() => handleDelete(task.id)}>取消</Button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <style>{`
        @keyframes slideIn {
          from { transform: translateX(100%); }
          to { transform: translateX(0); }
        }
      `}</style>
    </div>
  );
}
