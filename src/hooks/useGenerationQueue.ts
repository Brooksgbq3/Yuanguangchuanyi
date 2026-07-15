/**
 * useGenerationQueue — 异步生图队列 Hook
 *
 * 数据源：后端 SQLite 数据库（create_generation_task / list_generation_tasks）
 * 生图自动持久化到数据库，重启不丢失。
 */
import { useState, useEffect, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';

// ─── 类型 ────────────

export interface GenTask {
  id: string;
  taskId?: string;
  prompt: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'timeout';
  progress?: number;
  result?: string;
  error?: string;
  createdAt: number;
  completedAt?: number;
}

// ─── Hook ────────────

let taskCounter = 0;

export function useGenerationQueue() {
  const [tasks, setTasks] = useState<GenTask[]>([]);
  const [queueLoading, setQueueLoading] = useState(false);

  // 从后端数据库加载任务
  const refreshTasks = useCallback(async () => {
    try {
      const dbTasks = await invoke<any[]>('list_generation_tasks', { limit: 100, offset: 0 });
      const mapped = dbTasks.map(t => ({
        id: t.id,
        prompt: t.prompt,
        status: t.status as GenTask['status'],
        progress: t.progress,
        result: t.result_data || t.result_path || undefined,
        error: t.error || undefined,
        createdAt: t.created_at,
        completedAt: t.completed_at || undefined,
      }));
      setTasks(mapped);
    } catch (e) {
      console.error('刷新任务列表失败:', e);
    }
  }, []);

  // 初始加载 + 定时轮询
  useEffect(() => {
    refreshTasks();
    const interval = setInterval(refreshTasks, 3000);
    return () => clearInterval(interval);
  }, [refreshTasks]);

  // 提交生图任务（异步，写入数据库）
  const submitTask = useCallback(async (
    prompt: string,
    opts?: {
      model?: string;
      width?: number;
      height?: number;
      steps?: number;
      cfg_scale?: number;
      negative_prompt?: string;
    }
  ): Promise<string> => {
    setQueueLoading(true);

    let taskId = `gen_${Date.now()}_${++taskCounter}`;

    try {
      // 先创建数据库任务
      const dbTask = await invoke<any>('create_generation_task', {
        prompt,
        negativePrompt: opts?.negative_prompt || null,
        model: opts?.model || 'local_sd',
        source: 'create',
        storyId: null,
        storyTitle: null,
        sceneNumber: null,
        taskType: 'text2img',
        paramsJson: opts ? JSON.stringify(opts) : null,
      });
      taskId = dbTask.id;

      // 执行生图
      const result = await invoke<string>('sd_generate', {
        prompt,
        negativePrompt: opts?.negative_prompt || null,
        steps: opts?.steps || null,
        width: opts?.width || null,
        height: opts?.height || null,
        cfgScale: opts?.cfg_scale || null,
        seed: -1,
        asyncMode: false,
      });

      // 更新任务状态
      try {
        const parsed = JSON.parse(result);
        if (parsed.images?.[0]) {
          await invoke('save_generated_image', {
            prompt,
            imageData: parsed.images[0],
            taskId,
            paramsJson: opts ? JSON.stringify(opts) : null,
          });
        } else {
          await invoke('update_generation_task', { id: taskId, status: 'completed', resultData: result });
        }
      } catch {
        await invoke('update_generation_task', { id: taskId, status: 'completed', resultData: result });
      }
    } catch (e: any) {
      try {
        await invoke('update_generation_task', { id: taskId, status: 'failed', error: String(e).slice(0, 500) });
      } catch {}
    } finally {
      setQueueLoading(false);
      refreshTasks();
    }

    return taskId;
  }, [refreshTasks]);

  // 批量提交
  const submitBatch = useCallback(async (
    items: Array<{
      prompt: string;
      opts?: {
        model?: string;
        width?: number;
        height?: number;
        steps?: number;
        cfg_scale?: number;
        negative_prompt?: string;
      }
    }>
  ): Promise<string[]> => {
    const ids: string[] = [];
    for (const item of items) {
      const id = await submitTask(item.prompt, item.opts);
      ids.push(id);
    }
    return ids;
  }, [submitTask]);

  // 重试失败任务
  const retryTask = useCallback(async (taskId: string) => {
    const task = tasks.find(t => t.id === taskId);
    if (!task || (task.status !== 'failed' && task.status !== 'timeout')) return;

    await invoke('update_generation_task', { id: taskId, status: 'queued', error: null }).catch(() => {});
    await submitTask(task.prompt);
  }, [tasks, submitTask]);

  // 清除已完成/失败的任务
  const clearCompleted = useCallback(async () => {
    await invoke('clean_generation_tasks').catch(() => {});
    setTasks(prev => prev.filter(t => t.status === 'queued' || t.status === 'running'));
  }, []);

  // 清空所有
  const clearAll = useCallback(async () => {
    // 逐个删除进行中的任务
    const current = [...tasks];
    for (const t of current) {
      if (t.status === 'queued' || t.status === 'completed' || t.status === 'failed') {
        await invoke('delete_generation_task', { id: t.id }).catch(() => {});
      }
    }
    setTasks([]);
    setQueueLoading(false);
  }, [tasks]);

  return {
    tasks,
    queueLoading,
    submitTask,
    submitBatch,
    retryTask,
    clearCompleted,
    clearAll,
    refreshTasks,
  };
}
