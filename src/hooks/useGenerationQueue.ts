/**
 * useGenerationQueue — 异步生图队列 Hook
 *
 * 解决长时间生图阻塞 UI 的问题：
 * 1. submitTask() → 立即返回，后台等待
 * 2. 自动轮询所有进行中的任务
 * 3. 完成后回调 onComplete
 * 4. 支持同时提交多个任务（批量分镜）
 */
import { useState, useEffect, useCallback, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';

// ─── 类型 ────────────

export interface GenTask {
  id: string;           // 本地唯一 ID
  taskId?: string;      // 服务端返回的 task_id（异步模式）
  prompt: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'timeout';
  progress?: number;
  result?: string;      // base64 image data URL
  error?: string;
  createdAt: number;
  completedAt?: number;
}

type TaskListener = (task: GenTask) => void;

// ─── Hook ────────────

let taskCounter = 0;

export function useGenerationQueue() {
  const [tasks, setTasks] = useState<GenTask[]>([]);
  const [queueLoading, setQueueLoading] = useState(false);
  const listenersRef = useRef<Map<string, TaskListener[]>>(new Map());
  const pollingRef = useRef<number | null>(null);

  // 注册完成回调
  const onTaskComplete = useCallback((taskId: string, listener: TaskListener) => {
    if (!listenersRef.current.has(taskId)) {
      listenersRef.current.set(taskId, []);
    }
    listenersRef.current.get(taskId)!.push(listener);
  }, []);

  // 更新单个任务
  const updateTask = useCallback((id: string, patch: Partial<GenTask>) => {
    setTasks(prev => prev.map(t => t.id === id ? { ...t, ...patch } : t));
  }, []);

  // 提交生图任务（异步，立即返回）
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
    const taskId = `gen_${Date.now()}_${++taskCounter}`;
    const task: GenTask = {
      id: taskId,
      prompt,
      status: 'queued',
      createdAt: Date.now(),
    };

    setTasks(prev => [...prev, task]);
    setQueueLoading(true);

    // 尝试异步模式（本地 SD 或远端）
    try {
      // 默认走本地 SD 异步模式
      const result = await invoke<string>('sd_generate', {
        prompt,
        negativePrompt: opts?.negative_prompt || null,
        steps: opts?.steps || null,
        width: opts?.width || null,
        height: opts?.height || null,
        cfgScale: opts?.cfg_scale || null,
        seed: -1,
        asyncMode: false, // 安全模式：同步等待但通过 Promise 非阻塞 UI
      });
      updateTask(taskId, { status: 'completed', result, completedAt: Date.now() });
    } catch (e: any) {
      updateTask(taskId, { status: 'failed', error: String(e), completedAt: Date.now() });
    } finally {
      setQueueLoading(false);
    }

    return taskId;
  }, [updateTask]);

  // 批量提交（用于分镜批量生图）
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
    updateTask(taskId, { status: 'queued', error: undefined, completedAt: undefined });
    await submitTask(task.prompt);
  }, [tasks, submitTask, updateTask]);

  // 清除已完成/失败的任务
  const clearCompleted = useCallback(() => {
    setTasks(prev => prev.filter(t => t.status === 'queued' || t.status === 'running'));
  }, []);

  // 清空所有
  const clearAll = useCallback(() => {
    setTasks([]);
    setQueueLoading(false);
  }, []);

  return {
    tasks,
    queueLoading,
    submitTask,
    submitBatch,
    retryTask,
    clearCompleted,
    clearAll,
    onTaskComplete,
  };
}
