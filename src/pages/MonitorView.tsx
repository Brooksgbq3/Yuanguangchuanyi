import { useEffect, useState, useRef } from 'react';
import { Card, Tag, Progress, Typography, Button, Grid, Spin, Descriptions, Modal } from '@arco-design/web-react';
import {
  IconCheckCircle,
  IconCloseCircle,
  IconClockCircle,
  IconPause,
  IconPlayArrow,
  IconRefresh,
  IconStop,
  IconDelete,
} from '@arco-design/web-react/icon';

const { Title, Text } = Typography;
const { Row, Col } = Grid;

interface ServerMetricsData {
  cpu_percent: number;
  memory_mb: number;
  memory_percent: number;
  disk_usage_mb: number;
  uptime_seconds: number;
  generation_count: number;
  avg_generation_time: number;
  last_generation_time: number;
  queue_length: number;
  success_rate: number;
  error_count: number;
  model_loaded: boolean;
  current_model: string;
  model_size_mb: number;
  gpu_name: string;
  gpu_memory_mb: number;
  port: number;
}

interface SystemMetricsData {
  total_memory_mb: number;
  used_memory_mb: number;
  free_memory_mb: number;
  memory_percent: number;
  total_swap_mb: number;
  used_swap_mb: number;
  cpu_usage_percent: number;
  cpu_count: number;
  disk_free_mb: number;
  disk_total_mb: number;
  process_count: number;
  temperature: number;
  hostname: string;
  os_version: string;
  python_version: string;
  torch_version: string;
  launch_time: string;
}

interface FullServerStatusData {
  sd: ServerMetricsData;
  cosyvoice: ServerMetricsData;
  system: SystemMetricsData;
}

function formatUptime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function formatMB(mb: number): string {
  if (mb > 1024) return (mb / 1024).toFixed(1) + ' GB';
  return mb.toFixed(0) + ' MB';
}

function getServerStatusTag(status: boolean, label?: string): React.ReactNode {
  if (status) {
    return <Tag color="green" icon={<IconCheckCircle />}>运行中</Tag>;
  }
  return <Tag color="red" icon={<IconCloseCircle />}>已停止</Tag>;
}

function capitalize(s: string): string {
  if (!s) return '-';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export default function MonitorView() {
  const [status, setStatus] = useState<FullServerStatusData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // 日志状态
  const [logEntries, setLogEntries] = useState<Array<{time: string; level: string; module: string; message: string}>>([]);
  const logRef = useRef<HTMLDivElement>(null);

  const fetchStatus = async () => {
    try {
      const result = await (window as any).__TAURI_INTERNALS__.invoke('get_full_server_status');
      setStatus(result);
      setError(null);
    } catch (e: any) {
      setError(e?.toString() || '获取状态失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStatus();
    intervalRef.current = setInterval(fetchStatus, 1000);
    // 日志轮询
    const logTimer = setInterval(async () => {
      try {
        const entries = await (window as any).__TAURI_INTERNALS__.invoke('get_live_logs');
        if (entries && entries.length > 0) {
          setLogEntries(prev => {
            const merged = [...prev, ...entries];
            return merged.length > 500 ? merged.slice(-500) : merged;
          });
        }
      } catch (e) { /* ignore */ }
    }, 2000);
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
      clearInterval(logTimer);
    };
  }, []);

  const invoke = (cmd: string) => {
    try {
      (window as any).__TAURI_INTERNALS__.invoke(cmd);
    } catch (e) {
      // ignore
    }
  };

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '80vh' }}>
        <Spin size={40} tip="加载中..." />
      </div>
    );
  }

  if (error && !status) {
    return (
      <div style={{ padding: 24, textAlign: 'center' }}>
        <Text type="error">{error}</Text>
        <div style={{ marginTop: 16 }}>
          <Button type="primary" onClick={fetchStatus} icon={<IconRefresh />}>重试</Button>
        </div>
      </div>
    );
  }

  const sys = status?.system;
  const sd = status?.sd;
  const cv = status?.cosyvoice;
  const sdRunning = sd ? sd.model_loaded || sd.uptime_seconds > 0 : false;
  const cvRunning = cv ? cv.model_loaded || cv.uptime_seconds > 0 : false;

  return (
    <div style={{ padding: 24, maxWidth: 1200, margin: '0 auto' }}>
      <Title heading={5} style={{ marginBottom: 24 }}>服务监控</Title>

      {/* System Overview */}
      <Card title="系统概览" style={{ marginBottom: 16 }}>
        <Row gutter={[16, 12]}>
          <Col span={6}>
            <Text type="secondary">主机名</Text>
            <div><Text bold>{sys?.hostname || '-'}</Text></div>
          </Col>
          <Col span={6}>
            <Text type="secondary">操作系统</Text>
            <div><Text bold>{sys?.os_version || '-'}</Text></div>
          </Col>
          <Col span={6}>
            <Text type="secondary">Python 版本</Text>
            <div><Text bold>{sys?.python_version || '-'}</Text></div>
          </Col>
          <Col span={6}>
            <Text type="secondary">PyTorch 版本</Text>
            <div><Text bold>{sys?.torch_version || '-'}</Text></div>
          </Col>
          <Col span={6}>
            <Text type="secondary">运行时长</Text>
            <div><Text bold>{sys?.launch_time || '-'}</Text></div>
          </Col>
          <Col span={6}>
            <Text type="secondary">CPU 核心数</Text>
            <div><Text bold>{sys?.cpu_count || '-'}</Text></div>
          </Col>
          <Col span={6}>
            <Text type="secondary">进程数</Text>
            <div><Text bold>{sys?.process_count || '-'}</Text></div>
          </Col>
          <Col span={6}>
            <Text type="secondary">CPU 温度</Text>
            <div><Text bold>{sys?.temperature ? sys.temperature.toFixed(1) + ' C' : 'N/A'}</Text></div>
          </Col>
        </Row>
      </Card>

      {/* System Resources */}
      <Card title="系统资源" style={{ marginBottom: 16 }}>
        <Row gutter={[24, 16]}>
          <Col span={12}>
            <div style={{ marginBottom: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <Text bold>内存</Text>
                <Text>{formatMB(sys?.used_memory_mb || 0)} / {formatMB(sys?.total_memory_mb || 0)}</Text>
              </div>
              <Progress
                percent={Math.round((sys?.memory_percent || 0) * 10) / 10}
                animation
                color={sys && sys.memory_percent > 85 ? '#f53f3f' : sys && sys.memory_percent > 60 ? '#ff7d00' : undefined}
                style={{ marginTop: 4 }}
              />
            </div>
          </Col>
          <Col span={12}>
            <div style={{ marginBottom: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <Text bold>Swap</Text>
                <Text>{formatMB(sys?.used_swap_mb || 0)} / {formatMB(sys?.total_swap_mb || 0)}</Text>
              </div>
              <Progress
                percent={sys && sys.total_swap_mb > 0 ? Math.round((sys.used_swap_mb / sys.total_swap_mb) * 100) : 0}
                animation
                color="#722ed1"
                style={{ marginTop: 4 }}
              />
            </div>
          </Col>
          <Col span={12}>
            <div style={{ marginBottom: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <Text bold>CPU 使用率</Text>
                <Text>{sys?.cpu_usage_percent ? sys.cpu_usage_percent.toFixed(1) + '%' : '0%'}</Text>
              </div>
              <Progress
                percent={Math.round((sys?.cpu_usage_percent || 0) * 10) / 10}
                animation
                color={sys && sys.cpu_usage_percent > 85 ? '#f53f3f' : sys && sys.cpu_usage_percent > 60 ? '#ff7d00' : undefined}
                style={{ marginTop: 4 }}
              />
            </div>
          </Col>
          <Col span={12}>
            <div style={{ marginBottom: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <Text bold>磁盘</Text>
                <Text>{formatMB(sys?.disk_free_mb || 0)} / {formatMB(sys?.disk_total_mb || 0)} 可用</Text>
              </div>
              <Progress
                percent={sys && sys.disk_total_mb > 0 ? Math.round(((sys.disk_total_mb - sys.disk_free_mb) / sys.disk_total_mb) * 100) : 0}
                animation
                color="#14c9c9"
                style={{ marginTop: 4 }}
              />
            </div>
          </Col>
        </Row>
      </Card>

      {/* SD Service */}
      <Card
        title={
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span>Stable Diffusion 服务</span>
            {getServerStatusTag(sdRunning)}
          </div>
        }
        style={{ marginBottom: 16 }}
        extra={
          <div style={{ display: 'flex', gap: 8 }}>
            {sdRunning ? (
              <>
                <Button type="secondary" size="mini" icon={<IconPause />} onClick={() => invoke('sd_server_pause')}>暂停</Button>
                <Button type="outline" size="mini" icon={<IconStop />} onClick={() => invoke('sd_server_stop')}>停止</Button>
              </>
            ) : (
              <Button type="primary" size="mini" icon={<IconPlayArrow />} onClick={() => invoke('sd_server_start')}>启动</Button>
            )}
            <Button type="text" size="mini" icon={<IconRefresh />} onClick={fetchStatus}>刷新</Button>
          </div>
        }
      >
        <Row gutter={[16, 12]}>
          <Col span={6}>
            <Text type="secondary">端口</Text>
            <div><Text bold>{sd?.port || '17860'}</Text></div>
          </Col>
          <Col span={6}>
            <Text type="secondary">当前模型</Text>
            <div><Text bold>{sd?.current_model || '-'}</Text></div>
          </Col>
          <Col span={6}>
            <Text type="secondary">模型大小</Text>
            <div><Text bold>{sd?.model_size_mb ? formatMB(sd.model_size_mb) : '-'}</Text></div>
          </Col>
          <Col span={6}>
            <Text type="secondary">总生成次数</Text>
            <div><Text bold>{sd?.generation_count ?? 0}</Text></div>
          </Col>
          <Col span={6}>
            <Text type="secondary">平均耗时</Text>
            <div><Text bold>{sd?.avg_generation_time ? sd.avg_generation_time.toFixed(1) + 's' : '-'}</Text></div>
          </Col>
          <Col span={6}>
            <Text type="secondary">最后耗时</Text>
            <div><Text bold>{sd?.last_generation_time ? sd.last_generation_time.toFixed(1) + 's' : '-'}</Text></div>
          </Col>
          <Col span={6}>
            <Text type="secondary">成功率</Text>
            <div>
              <Text bold style={{ color: sd && sd.success_rate > 0.95 ? 'var(--color-success)' : sd && sd.success_rate > 0.8 ? 'var(--color-warning)' : 'var(--color-danger)' }}>
                {sd ? (sd.success_rate * 100).toFixed(1) + '%' : '-'}
              </Text>
            </div>
          </Col>
          <Col span={6}>
            <Text type="secondary">错误次数</Text>
            <div><Text bold>{sd?.error_count ?? 0}</Text></div>
          </Col>
          <Col span={6}>
            <Text type="secondary">队列长度</Text>
            <div><Text bold>{sd?.queue_length ?? 0}</Text></div>
          </Col>
          <Col span={6}>
            <Text type="secondary">GPU</Text>
            <div><Text bold>{sd?.gpu_name || '-'}</Text></div>
          </Col>
          <Col span={6}>
            <Text type="secondary">显存使用</Text>
            <div><Text bold>{sd?.gpu_memory_mb ? formatMB(sd.gpu_memory_mb) : '-'}</Text></div>
          </Col>
          <Col span={6}>
            <Text type="secondary">运行时长</Text>
            <div><Text bold>{sd?.uptime_seconds ? formatUptime(sd.uptime_seconds) : '-'}</Text></div>
          </Col>
        </Row>
      </Card>

      {/* CosyVoice Service */}
      <Card
        title={
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span>CosyVoice 服务</span>
            {getServerStatusTag(cvRunning)}
          </div>
        }
        extra={
          <div style={{ display: 'flex', gap: 8 }}>
            {cvRunning ? (
              <Button type="outline" size="mini" icon={<IconStop />} onClick={() => invoke('cosyvoice_stop_server')}>停止</Button>
            ) : (
              <Button type="primary" size="mini" icon={<IconPlayArrow />} onClick={() => invoke('cosyvoice_start_server')}>启动</Button>
            )}
            <Button type="text" size="mini" icon={<IconRefresh />} onClick={fetchStatus}>刷新</Button>
          </div>
        }
      >
        <Row gutter={[16, 12]}>
          <Col span={6}>
            <Text type="secondary">端口</Text>
            <div><Text bold>{cv?.port || '17861'}</Text></div>
          </Col>
          <Col span={6}>
            <Text type="secondary">运行时长</Text>
            <div><Text bold>{cv?.uptime_seconds ? formatUptime(cv.uptime_seconds) : '-'}</Text></div>
          </Col>
          <Col span={6}>
            <Text type="secondary">总合成次数</Text>
            <div><Text bold>{cv?.generation_count ?? 0}</Text></div>
          </Col>
          <Col span={6}>
            <Text type="secondary">平均耗时</Text>
            <div><Text bold>{cv?.avg_generation_time ? cv.avg_generation_time.toFixed(1) + 's' : '-'}</Text></div>
          </Col>
          <Col span={6}>
            <Text type="secondary">GPU</Text>
            <div><Text bold>{cv?.gpu_name || '-'}</Text></div>
          </Col>
        </Row>
      </Card>

      {/* ── 日志面板 ── */}
      <Card
        title={
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span>操作日志</span>
            <Tag color="default" className="fs-10">{logEntries.length} 条</Tag>
          </div>
        }
        extra={
          <Button size="mini" shape="round" icon={<IconDelete />}
            onClick={() => {
              Modal.confirm({
                title: '确认清空日志',
                content: '清空不会影响已保存的日志文件。确认清空？',
                okText: '清空',
                cancelText: '取消',
                okButtonProps: { status: 'danger' },
                onOk: () => setLogEntries([]),
              });
            }}
          >清空</Button>
        }
        style={{ marginBottom: 16 }}
      >
        <div ref={logRef} style={{
          background: '#0d0d14', borderRadius: 10, padding: '8px 10px',
          maxHeight: 300, overflowY: 'auto',
          fontFamily: "'SF Mono','Menlo',monospace", fontSize: 10, lineHeight: 1.8,
        }}>
          {logEntries.length === 0 ? (
            <div style={{ textAlign: 'center', color: 'var(--color-text-3)', padding: '20px 0' }}>暂无日志</div>
          ) : (
            logEntries.map((e, i) => (
              <div key={i} className="log-entry">
                <span style={{ color: '#5a5a72', flexShrink: 0 }}>{e.time}</span>
                <span style={{
                  color: e.level === 'error' ? '#f25f5f' : e.level === 'warn' ? '#f0b34b' : e.level === 'success' ? '#69dbb0' : '#7c9cf0',
                  flexShrink: 0, width: 70,
                }}>[{e.level}]</span>
                <span style={{ color: '#a29bfe', flexShrink: 0, width: 100 }}>[{e.module}]</span>
                <span style={{ color: 'var(--color-text-2)' }}>{e.message}</span>
              </div>
            ))
          )}
        </div>
      </Card>

      <div style={{ textAlign: 'center', marginTop: 8, opacity: 0.5 }}>
        <Text type="secondary" style={{ fontSize: 12 }}>数据每秒自动刷新</Text>
      </div>
    </div>
  );
}
