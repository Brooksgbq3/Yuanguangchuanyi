/**
 * TaskQueueView — 全局任务队列面板
 *
 * 实时显示所有生图任务、批量分镜进度、失败重试。
 * 从 useGenerationQueue hook 获取数据，在 App 层挂载为浮动面板。
 */
import { useState, useEffect, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Card, Typography, Button, Tag, Progress, Table, Message, Badge } from '@arco-design/web-react';
import { IconClose, IconRefresh } from '@arco-design/web-react/icon';

const { Title, Text } = Typography;

// ─── 任务项类型 ───
interface QueueTask {
  id: string;
  type: 'text2img' | 'img2img' | 'storyboard';
  status: 'queued' | 'running' | 'completed' | 'failed' | 'timeout';
  prompt: string;
  model: string;
  progress: number;
  elapsed: number;
  result?: string;
  error?: string;
  source: string;       // 'create' | 'storyboard'
  story_title?: string;
  scene_number?: number;
  created_at: number;
  completed_at?: number;
}

// ─── 全局任务队列（单例） ───
let globalTasks: QueueTask[] = [];
let globalListeners: Array<() => void> = [];
let taskCounter = 0;

function notifyListeners() {
  globalListeners.forEach(fn => fn());
}

export function addTask(task: Omit<QueueTask, 'id' | 'created_at' | 'elapsed'>) {
  const newTask: QueueTask = {
    ...task,
    id: `task_${Date.now()}_${++taskCounter}`,
    created_at: Date.now(),
    elapsed: 0,
  };
  globalTasks = [newTask, ...globalTasks];
  notifyListeners();
  return newTask.id;
}

export function updateTask(id: string, patch: Partial<QueueTask>) {
  globalTasks = globalTasks.map(t => t.id === id ? { ...t, ...patch } : t);
  notifyListeners();
}

export function removeTask(id: string) {
  globalTasks = globalTasks.filter(t => t.id !== id);
  notifyListeners();
}

export function clearCompletedTasks() {
  globalTasks = globalTasks.filter(t => t.status === 'queued' || t.status === 'running');
  notifyListeners();
}

export function retryTask(id: string) {
  const task = globalTasks.find(t => t.id === id);
  if (!task || (task.status !== 'failed' && task.status !== 'timeout')) return;
  updateTask(id, { status: 'queued', error: undefined, progress: 0 });
  // 触发重新生成：调用 sd_generate
  invoke<string>('sd_generate', {
    prompt: task.prompt,
    negativePrompt: null,
    steps: null,
    width: null,
    height: null,
    cfgScale: null,
    seed: -1,
    asyncMode: false,
  }).then(result => {
    updateTask(id, { status: 'completed', result, completed_at: Date.now() });
  }).catch(e => {
    updateTask(id, { status: 'failed', error: String(e), completed_at: Date.now() });
  });
}

export function subscribeTasks(listener: () => void) {
  globalListeners.push(listener);
  return () => {
    globalListeners = globalListeners.filter(fn => fn !== listener);
  };
}

export function getTasks() {
  return globalTasks;
}

// ─── 任务队列 UI 组件 ───
interface TaskQueuePanelProps {
  visible: boolean;
  onClose: () => void;
}

export default function TaskQueuePanel({ visible, onClose }: TaskQueuePanelProps) {
  const [, forceUpdate] = useState(0);

  useEffect(() => {
    const unsub = subscribeTasks(() => forceUpdate(n => n + 1));
    return unsub;
  }, []);

  const tasks = getTasks();
  const running = tasks.filter(t => t.status === 'running').length;
  const queued = tasks.filter(t => t.status === 'queued').length;
  const failed = tasks.filter(t => t.status === 'failed').length;
  const completed = tasks.filter(t => t.status === 'completed').length;

  if (!visible) return null;

  const statusMap: Record<string, { color: string; label: string }> = {
    queued: { color: 'default', label: '排队中' },
    running: { color: 'arcoblue', label: '生成中' },
    completed: { color: 'green', label: '完成' },
    failed: { color: 'red', label: '失败' },
    timeout: { color: 'orange', label: '超时' },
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
          <Badge count={running + queued} style={{ backgroundColor: 'var(--color-primary)' }} />
        </div>
        <div className="flex-start gap-6">
          {completed + failed > 0 && (
            <Button type="text" size="mini" onClick={clearCompletedTasks}>
              清除已完成
            </Button>
          )}
          <Button type="text" size="mini" icon={<IconClose />} onClick={onClose} />
        </div>
      </div>

      {/* 统计栏 */}
      <div className="flex-row gap-16" style={{ padding: '10px 20px', borderBottom: '1px solid var(--color-border-2)' }}>
        <Text type="secondary" className="fs-11">总计: {tasks.length}</Text>
        {running > 0 && <Text className="fs-11" style={{ color: 'var(--color-primary)' }}>运行中: {running}</Text>}
        {queued > 0 && <Text type="warning" className="fs-11">排队: {queued}</Text>}
                {failed > 0 && <Text className="fs-11" style={{ color: 'var(--color-danger)' }}>失败: {failed}</Text>}
        {completed > 0 && <Text className="fs-11 text-success">完成: {completed}</Text>}
      </div>

      {/* 任务列表 */}
      <div className="scroll-y flex-1" style={{ padding: '8px 12px' }}>
        {tasks.length === 0 && (
          <div className="text-center mt-40">
            <Text type="secondary">暂无任务</Text>
          </div>
        )}
        {tasks.map(task => {
          const info = statusMap[task.status] || statusMap.queued;
          return (
            <div key={task.id} className="task-queue-item" style={{
              padding: '10px 12px', borderRadius: 8,
              marginBottom: 6, background: 'var(--color-bg-2)',
              border: '1px solid var(--color-border)',
            }}>
              <div className="flex-between mb-4">
                <div className="flex-start gap-6">
                  <Tag color={info.color} className="fs-10">{info.label}</Tag>
                  <Tag className="fs-10">{task.type === 'img2img' ? '🔄' : '📝'} {task.model}</Tag>
                </div>
                <Text type="secondary" className="fs-10">
                  {task.status === 'running' ? `${Math.floor((Date.now() - task.created_at) / 1000)}s` : ''}
                </Text>
              </div>
              <Text className="fs-11 block" ellipsis={{ rows: 1 }} style={{ marginBottom: 4 }}>
                {task.prompt.slice(0, 80)}{task.prompt.length > 80 ? '...' : ''}
              </Text>
              {task.story_title && (
                <Text type="secondary" className="fs-10 block">{task.story_title} · 场景{task.scene_number}</Text>
              )}
              {(task.status === 'running') && (
                <Progress percent={task.progress || 30} size="small" animation />
              )}
              {task.status === 'failed' && task.error && (
                <div className="flex-between mt-4">
                  <Text type="error" className="fs-10" ellipsis={{ rows: 1 }}>{task.error.slice(0, 60)}</Text>
                  <Button type="text" size="mini" icon={<IconRefresh />} onClick={() => retryTask(task.id)}>重试</Button>
                </div>
              )}
              {task.status === 'completed' && (
                <div className="flex-end mt-4">
                  <Button type="text" size="mini" onClick={() => removeTask(task.id)}>移除</Button>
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
