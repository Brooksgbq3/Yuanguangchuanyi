/**
 * BatchView -- 批量处理面板
 *
 * 功能：选择一个目录或文件 → 批量生图（批量调用 sd_generate）
 * 进度条显示批量处理进度
 */
import { useState, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { Card, Typography, Button, Tag, Progress, Message, Input, Divider } from '@arco-design/web-react';
import { addGenerationTask } from './TaskQueueView';

const { Title, Text } = Typography;
const TextArea = Input.TextArea;

interface BatchResult {
  index: number;
  prompt: string;
  status: 'pending' | 'running' | 'done' | 'failed';
  result?: string;
  error?: string;
}

export default function BatchView() {
  const [batchMode, setBatchMode] = useState<'file' | 'manual'>('file');
  const [filePath, setFilePath] = useState('');
  const [manualPrompts, setManualPrompts] = useState('');
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [results, setResults] = useState<BatchResult[]>([]);

  // 选择文件
  const pickFile = async () => {
    try {
      const selected = await open({
        multiple: false,
        title: '选择 prompt 文件（每行一个）',
        filters: [{ name: '文本文件', extensions: ['txt', 'csv', 'json'] }]
      });
      if (selected) {
        const content = await invoke<string>('read_text_file', { path: selected });
        setFilePath(selected as string);
        const lines = content.split('\n').filter(l => l.trim());
        setResults(lines.map((l, i) => ({ index: i + 1, prompt: l.trim(), status: 'pending' as const })));
        setProgress({ current: 0, total: lines.length });
      }
    } catch (e: any) {
      Message.error('读取文件失败: ' + String(e).slice(0, 60));
    }
  };

  // 解析手动输入的 prompt
  const parseManual = () => {
    const lines = manualPrompts.split('\n').filter(l => l.trim());
    if (lines.length === 0) {
      Message.warning('请输入至少一个 prompt');
      return;
    }
    setResults(lines.map((l, i) => ({ index: i + 1, prompt: l.trim(), status: 'pending' as const })));
    setProgress({ current: 0, total: lines.length });
  };

  // 开始批量生图
  const startBatch = useCallback(async () => {
    if (running) return;
    if (results.length === 0) {
      Message.warning('请先选择文件或输入 prompt');
      return;
    }

    setRunning(true);
    let completed = 0;
    const updated = [...results];

    for (let i = 0; i < updated.length; i++) {
      updated[i].status = 'running';
      setResults([...updated]);

      // 写入任务队列
      addGenerationTask(updated[i].prompt, {
        source: 'batch',
        taskType: 'text2img',
      }).catch(() => null);

      try {
        const result = await invoke<string>('sd_generate', {
          prompt: updated[i].prompt,
          negativePrompt: null,
          steps: null,
          width: null,
          height: null,
          cfgScale: null,
          seed: -1,
          asyncMode: false,
        });
        const parsed = JSON.parse(result);
        if (parsed.images?.[0]) {
          updated[i] = { ...updated[i], status: 'done', result: `data:image/png;base64,${parsed.images[0].slice(0, 50)}...` };
        } else {
          updated[i] = { ...updated[i], status: 'failed', error: parsed.error || '生成无返回' };
        }
      } catch (e: any) {
        updated[i] = { ...updated[i], status: 'failed', error: String(e).slice(0, 60) };
      }

      completed++;
      setProgress({ current: completed, total: updated.length });
      setResults([...updated]);
    }

    setRunning(false);
    const doneCount = updated.filter(r => r.status === 'done').length;
    Message.success(`批量生图完成: ${doneCount}/${updated.length}`);
  }, [running, results]);

  // 重置
  const handleReset = () => {
    setResults([]);
    setProgress({ current: 0, total: 0 });
    setFilePath('');
    setManualPrompts('');
  };

  const columns = [
    { title: '#', dataIndex: 'index', width: 40, align: 'center' as const },
    { title: 'Prompt', dataIndex: 'prompt', width: 200,
      render: (v: string) => <Text className="fs-11 text-truncate" style={{ maxWidth: 200 }}>{v}</Text>
    },
    { title: '状态', dataIndex: 'status', width: 80,
      render: (v: string) => {
        const colorMap: Record<string, string> = { pending: 'default', running: 'arcoblue', done: 'green', failed: 'red' };
        const labelMap: Record<string, string> = { pending: '待处理', running: '生成中', done: '成功', failed: '失败' };
        return <Tag color={colorMap[v] || 'default'} className="fs-10">{labelMap[v] || v}</Tag>;
      }
    },
    { title: '结果/错误', dataIndex: 'result', width: 180,
      render: (v: string, record: any) => {
        if (record.status === 'done' && v) return <Text className="fs-11" type="secondary">{v}</Text>;
        if (record.status === 'failed' && record.error) return <Text className="fs-11" type="warning">{record.error}</Text>;
        return <Text className="fs-11" type="secondary">--</Text>;
      }
    },
  ];

  return (
    <div className="view" style={{ padding: '24px 28px' }}>
      <div className="flex-between mb-16">
        <Title heading={3} className="m-0">批量处理</Title>
        <div className="flex-start gap-8">
          {running && <Tag color="arcoblue" className="fs-11">处理中 {progress.current}/{progress.total}</Tag>}
          <Button size="small" onClick={handleReset}>重置</Button>
        </div>
      </div>

      {/* 模式选择 */}
      <Card className="mb-16" bodyStyle={{ padding: '16px 18px' }}>
        <div className="flex-start gap-8 mb-12">
          <Button type={batchMode === 'file' ? 'primary' : 'secondary'} size="small"
            onClick={() => setBatchMode('file')}>
            从文件读取
          </Button>
          <Button type={batchMode === 'manual' ? 'primary' : 'secondary'} size="small"
            onClick={() => setBatchMode('manual')}>
            手动输入
          </Button>
        </div>

        {batchMode === 'file' ? (
          <div className="flex-col gap-6">
            <div className="flex-start gap-8">
              <Button size="small" onClick={pickFile}>选择文件</Button>
              {filePath && <Text className="fs-11" type="secondary">{filePath}</Text>}
            </div>
            {results.length > 0 && (
              <Text className="fs-11" type="secondary">已读取 {results.length} 条 prompt</Text>
            )}
          </div>
        ) : (
          <div className="flex-col gap-6">
            <TextArea
              placeholder="每行输入一个 prompt..."
              value={manualPrompts}
              onChange={(v: string) => setManualPrompts(v)}
              rows={4}
              style={{ resize: 'vertical', fontSize: 12 }}
            />
            <Button size="small" onClick={parseManual}>解析 prompt</Button>
          </div>
        )}
      </Card>

      {/* 进度条 */}
      {results.length > 0 && (
        <Card className="mb-16" bodyStyle={{ padding: '12px 16px' }}>
          <div className="flex-col gap-6">
            <div className="flex-between">
              <Text className="fs-11">处理进度</Text>
              <Text className="fs-11" type="secondary">{progress.current}/{progress.total}</Text>
            </div>
            <Progress percent={progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0} size="small" />
          </div>
        </Card>
      )}

      {/* 操作按钮 */}
      {results.length > 0 && !running && (
        <div className="mb-16">
          <Button type="primary" size="default" onClick={startBatch}>
            开始批量生图 ({results.length} 条)
          </Button>
        </div>
      )}

      {/* 结果表格 */}
      {results.length > 0 && (
        <Card className="mb-16" bodyStyle={{ padding: 0 }}>
          <Table columns={columns} data={results} rowKey="index"
            pagination={false} scroll={{ y: 360 }}
            border={{ wrapper: false, cell: false }} />
        </Card>
      )}
    </div>
  );
}
