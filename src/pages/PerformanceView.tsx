import { useEffect, useState, useRef } from 'react';
import { Card, Tag, Typography, Grid, Spin, Tooltip } from '@arco-design/web-react';

const { Title, Text } = Typography;
const { Row, Col } = Grid;

// --- Data types mirroring Rust monitor.rs ---

interface CpuInfo {
  usage_percent: number;
  cores: number;
  frequency_mhz: number;
  per_core_usage: number[];
}

interface MemoryInfo {
  total_mb: number;
  used_mb: number;
  percent: number;
  swap_total_mb: number;
  swap_used_mb: number;
}

interface DiskInfo {
  total_gb: number;
  free_gb: number;
  percent: number;
}

interface NetworkInfo {
  received_mb: number;
  transmitted_mb: number;
}

interface SystemInfo {
  hostname: string;
  os_version: string;
  kernel_version: string;
  uptime_seconds: number;
  process_count: number;
  python_version: string;
  torch_version: string;
  launch_time: string;
  timezone: string;
  ip_address: string;
  mac_address: string;
  device_name: string;
}

interface GpuInfo {
  model: string;
  memory_mb: number;
  memory_used_mb: number;
  cores: number;
  is_metal: boolean;
}

interface ServerProcessInfo {
  pid: number | null;
  cpu_percent: number;
  memory_mb: number;
  port: number;
  running: boolean;
  uptime_seconds: number;
}

interface SystemMonitorData {
  cpu: CpuInfo;
  memory: MemoryInfo;
  disk: DiskInfo;
  network: NetworkInfo;
  system: SystemInfo;
  gpu: GpuInfo;
  sd_server: ServerProcessInfo;
  cosyvoice_server: ServerProcessInfo;
}

// --- Helpers ---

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

function formatGB(gb: number): string {
  if (gb >= 1024) return (gb / 1024).toFixed(2) + ' TB';
  return gb.toFixed(1) + ' GB';
}

// --- SVG Ring Progress ---

function RingProgress({ percent, size = 64, strokeWidth = 5, color }: {
  percent: number;
  size?: number;
  strokeWidth?: number;
  color?: string;
}) {
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (Math.min(percent, 100) / 100) * circumference;
  const defaultColor = percent > 85 ? '#f25f5f' : percent > 60 ? '#f0b34b' : '#52c41a';
  const strokeColor = color || defaultColor;

  return (
    <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
      <svg width={size} height={size}>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: 'stroke-dashoffset 0.5s ease, stroke 0.3s ease' }}
        />
      </svg>
      <span style={{
        position: 'absolute',
        fontSize: size * 0.22,
        fontWeight: 700,
        color: strokeColor,
      }}>
        {Math.round(percent)}%
      </span>
    </div>
  );
}

// --- Mini progress bar for per-core CPU ---

function MiniBar({ percent, index }: { percent: number; index: number }) {
  const color = percent > 85 ? '#f25f5f' : percent > 60 ? '#f0b34b' : '#7c6ff0';
  return (
    <Tooltip content={`Core ${index}: ${percent.toFixed(1)}%`}>
      <div style={{
        display: 'flex',
        alignItems: 'center',
        gap: 4,
        marginBottom: 2,
      }}>
        <Text style={{ fontSize: 10, color: 'var(--color-text-4)', width: 12, textAlign: 'right' }}>{index}</Text>
        <div style={{
          flex: 1,
          height: 6,
          borderRadius: 3,
          background: 'rgba(255,255,255,0.06)',
          overflow: 'hidden',
        }}>
          <div style={{
            width: `${Math.min(percent, 100)}%`,
            height: '100%',
            borderRadius: 3,
            background: color,
            transition: 'width 0.4s ease, background 0.3s ease',
          }} />
        </div>
      </div>
    </Tooltip>
  );
}

// --- Status Tag ---

function StatusTag(running: boolean) {
  if (running) {
    return <Tag color="green">运行中</Tag>;
  }
  return <Tag color="red">已停止</Tag>;
}

// --- Main Component ---

export default function PerformanceView() {
  const [data, setData] = useState<SystemMonitorData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const fetchData = async () => {
    try {
      const result = await (window as any).__TAURI_INTERNALS__.invoke('get_system_monitor');
      setData(result);
      setError(null);
    } catch (e: any) {
      setError(e?.toString() || '获取监控数据失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
    intervalRef.current = setInterval(fetchData, 2000);
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, []);

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '80vh' }}>
        <Spin size={40} tip="加载中..." />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div style={{ padding: 24, textAlign: 'center' }}>
        <Text type="error">{error}</Text>
      </div>
    );
  }

  const d = data!;
  const sys = d.system;
  const mem = d.memory;
  const cpu = d.cpu;
  const disk = d.disk;
  const gpu = d.gpu;

  return (
    <div style={{ padding: 24, maxWidth: 1200, margin: '0 auto' }}>
      <Title heading={5} style={{ marginBottom: 20 }}>性能监控仪表盘</Title>

      {/* ===== Row 1: System Overview (4 small cards) ===== */}
      <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
        <Col span={6}>
          <Card bodyStyle={{ padding: '14px 16px' }}>
            <Text style={{ fontSize: 11, color: 'var(--color-text-3)', display: 'block', marginBottom: 8 }}>设备信息</Text>
            <div style={{ fontSize: 12, lineHeight: 1.8 }}>
              <div><Text style={{ color: 'var(--color-text-4)', fontSize: 11 }}>设备名 </Text><Text style={{ fontSize: 12 }}>{sys.device_name}</Text></div>
              <div><Text style={{ color: 'var(--color-text-4)', fontSize: 11 }}>IP </Text><Text style={{ fontSize: 12 }}>{sys.ip_address}</Text></div>
              <div><Text style={{ color: 'var(--color-text-4)', fontSize: 11 }}>MAC </Text><Text style={{ fontSize: 12 }}>{sys.mac_address}</Text></div>
              <div><Text style={{ color: 'var(--color-text-4)', fontSize: 11 }}>时区 </Text><Text style={{ fontSize: 12 }}>{sys.timezone}</Text></div>
            </div>
          </Card>
        </Col>
        <Col span={6}>
          <Card bodyStyle={{ padding: '14px 16px' }}>
            <Text style={{ fontSize: 11, color: 'var(--color-text-3)', display: 'block', marginBottom: 8 }}>OS 信息</Text>
            <div style={{ fontSize: 12, lineHeight: 1.8 }}>
              <div><Text style={{ color: 'var(--color-text-4)', fontSize: 11 }}>系统 </Text><Text style={{ fontSize: 12 }}>{sys.os_version}</Text></div>
              <div><Text style={{ color: 'var(--color-text-4)', fontSize: 11 }}>内核 </Text><Text style={{ fontSize: 12 }}>{sys.kernel_version}</Text></div>
              <div><Text style={{ color: 'var(--color-text-4)', fontSize: 11 }}>运行 </Text><Text style={{ fontSize: 12 }}>{formatUptime(sys.uptime_seconds)}</Text></div>
              <div><Text style={{ color: 'var(--color-text-4)', fontSize: 11 }}>进程 </Text><Text style={{ fontSize: 12 }}>{sys.process_count}</Text></div>
            </div>
          </Card>
        </Col>
        <Col span={6}>
          <Card bodyStyle={{ padding: '14px 16px' }}>
            <Text style={{ fontSize: 11, color: 'var(--color-text-3)', display: 'block', marginBottom: 8 }}>Python / PyTorch</Text>
            <div style={{ fontSize: 12, lineHeight: 1.8 }}>
              <div><Text style={{ color: 'var(--color-text-4)', fontSize: 11 }}>Python </Text><Text style={{ fontSize: 12 }}>{sys.python_version}</Text></div>
              <div><Text style={{ color: 'var(--color-text-4)', fontSize: 11 }}>PyTorch </Text><Text style={{ fontSize: 12 }}>{sys.torch_version}</Text></div>
            </div>
          </Card>
        </Col>
        <Col span={6}>
          <Card bodyStyle={{ padding: '14px 16px' }}>
            <Text style={{ fontSize: 11, color: 'var(--color-text-3)', display: 'block', marginBottom: 8 }}>启动时间</Text>
            <div style={{ fontSize: 12, lineHeight: 1.8 }}>
              <div><Text style={{ fontSize: 12 }}>{sys.launch_time}</Text></div>
            </div>
          </Card>
        </Col>
      </Row>

      {/* ===== Row 2: Resource Dashboard (3 large cards) ===== */}
      <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
        {/* CPU */}
        <Col span={8}>
          <Card bodyStyle={{ padding: '16px 18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
              <div>
                <Text style={{ fontSize: 13, fontWeight: 600 }}>CPU</Text>
                <div style={{ fontSize: 11, color: 'var(--color-text-4)', marginTop: 2 }}>
                  {cpu.cores} 核心 · {cpu.frequency_mhz.toFixed(0)} MHz
                </div>
              </div>
              <RingProgress percent={cpu.usage_percent} size={56} strokeWidth={4} />
            </div>
            <div style={{ marginTop: 4 }}>
              {cpu.per_core_usage.slice(0, 8).map((usage, i) => (
                <MiniBar key={i} percent={usage} index={i} />
              ))}
              {cpu.per_core_usage.length > 8 && (
                <Text style={{ fontSize: 10, color: 'var(--color-text-4)' }}>
                  +{cpu.per_core_usage.length - 8} more cores
                </Text>
              )}
            </div>
          </Card>
        </Col>

        {/* Memory */}
        <Col span={8}>
          <Card bodyStyle={{ padding: '16px 18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
              <div>
                <Text style={{ fontSize: 13, fontWeight: 600 }}>内存</Text>
                <div style={{ fontSize: 11, color: 'var(--color-text-4)', marginTop: 2 }}>
                  {formatMB(mem.used_mb)} / {formatMB(mem.total_mb)}
                </div>
              </div>
              <RingProgress percent={mem.percent} size={56} strokeWidth={4} />
            </div>
            <div style={{ marginTop: 8, padding: '8px 0', borderTop: '1px solid var(--color-border)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ fontSize: 11, color: 'var(--color-text-4)' }}>Swap</Text>
                <Text style={{ fontSize: 12 }}>
                  {formatMB(mem.swap_used_mb)} / {formatMB(mem.swap_total_mb)}
                </Text>
              </div>
              <div style={{
                height: 4,
                borderRadius: 2,
                background: 'rgba(255,255,255,0.06)',
                marginTop: 4,
                overflow: 'hidden',
              }}>
                <div style={{
                  width: `${mem.swap_total_mb > 0 ? Math.min((mem.swap_used_mb / mem.swap_total_mb) * 100, 100) : 0}%`,
                  height: '100%',
                  borderRadius: 2,
                  background: '#722ed1',
                  transition: 'width 0.4s ease',
                }} />
              </div>
            </div>
          </Card>
        </Col>

        {/* Disk */}
        <Col span={8}>
          <Card bodyStyle={{ padding: '16px 18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
              <div>
                <Text style={{ fontSize: 13, fontWeight: 600 }}>磁盘</Text>
                <div style={{ fontSize: 11, color: 'var(--color-text-4)', marginTop: 2 }}>
                  {formatGB(disk.free_gb)} 可用 / {formatGB(disk.total_gb)}
                </div>
              </div>
              <RingProgress percent={disk.percent} size={56} strokeWidth={4} />
            </div>
            <div style={{ marginTop: 8, padding: '8px 0', borderTop: '1px solid var(--color-border)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ fontSize: 11, color: 'var(--color-text-4)' }}>已用</Text>
                <Text style={{ fontSize: 12 }}>
                  {formatGB(disk.total_gb - disk.free_gb)} / {formatGB(disk.total_gb)}
                </Text>
              </div>
              <div style={{
                height: 4,
                borderRadius: 2,
                background: 'rgba(255,255,255,0.06)',
                marginTop: 4,
                overflow: 'hidden',
              }}>
                <div style={{
                  width: `${disk.percent}%`,
                  height: '100%',
                  borderRadius: 2,
                  background: disk.percent > 85 ? '#f25f5f' : '#14c9c9',
                  transition: 'width 0.4s ease',
                }} />
              </div>
            </div>
          </Card>
        </Col>
      </Row>

      {/* ===== Row 3: Service Status ===== */}
      <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
        {/* SD Server */}
        <Col span={12} style={{ marginBottom: 0 }}>
          <Card bodyStyle={{ padding: '14px 18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Text style={{ fontSize: 13, fontWeight: 600 }}>SD 服务器</Text>
                {StatusTag(d.sd_server.running)}
              </div>
            </div>
            <Row gutter={[12, 8]}>
              <Col span={4}>
                <Text style={{ fontSize: 11, color: 'var(--color-text-4)', display: 'block' }}>PID</Text>
                <Text style={{ fontSize: 13 }}>{d.sd_server.pid ?? '-'}</Text>
              </Col>
              <Col span={5}>
                <Text style={{ fontSize: 11, color: 'var(--color-text-4)', display: 'block' }}>CPU</Text>
                <Text style={{ fontSize: 13 }}>{d.sd_server.cpu_percent.toFixed(1)}%</Text>
              </Col>
              <Col span={5}>
                <Text style={{ fontSize: 11, color: 'var(--color-text-4)', display: 'block' }}>内存</Text>
                <Text style={{ fontSize: 13 }}>{formatMB(d.sd_server.memory_mb)}</Text>
              </Col>
              <Col span={5}>
                <Text style={{ fontSize: 11, color: 'var(--color-text-4)', display: 'block' }}>端口</Text>
                <Text style={{ fontSize: 13 }}>{d.sd_server.port}</Text>
              </Col>
              <Col span={5}>
                <Text style={{ fontSize: 11, color: 'var(--color-text-4)', display: 'block' }}>运行时长</Text>
                <Text style={{ fontSize: 13 }}>{formatUptime(d.sd_server.uptime_seconds)}</Text>
              </Col>
            </Row>
          </Card>
        </Col>
        <Col span={12}>
          <Card bodyStyle={{ padding: '14px 18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Text style={{ fontSize: 13, fontWeight: 600 }}>CosyVoice 服务器</Text>
                {StatusTag(d.cosyvoice_server.running)}
              </div>
            </div>
            <Row gutter={[12, 8]}>
              <Col span={4}>
                <Text style={{ fontSize: 11, color: 'var(--color-text-4)', display: 'block' }}>PID</Text>
                <Text style={{ fontSize: 13 }}>{d.cosyvoice_server.pid ?? '-'}</Text>
              </Col>
              <Col span={5}>
                <Text style={{ fontSize: 11, color: 'var(--color-text-4)', display: 'block' }}>CPU</Text>
                <Text style={{ fontSize: 13 }}>{d.cosyvoice_server.cpu_percent.toFixed(1)}%</Text>
              </Col>
              <Col span={5}>
                <Text style={{ fontSize: 11, color: 'var(--color-text-4)', display: 'block' }}>内存</Text>
                <Text style={{ fontSize: 13 }}>{formatMB(d.cosyvoice_server.memory_mb)}</Text>
              </Col>
              <Col span={5}>
                <Text style={{ fontSize: 11, color: 'var(--color-text-4)', display: 'block' }}>端口</Text>
                <Text style={{ fontSize: 13 }}>{d.cosyvoice_server.port}</Text>
              </Col>
              <Col span={5}>
                <Text style={{ fontSize: 11, color: 'var(--color-text-4)', display: 'block' }}>运行时长</Text>
                <Text style={{ fontSize: 13 }}>{formatUptime(d.cosyvoice_server.uptime_seconds)}</Text>
              </Col>
            </Row>
          </Card>
        </Col>
      </Row>

      {/* ===== Row 4: GPU Info ===== */}
      <Row gutter={[12, 12]}>
        <Col span={24}>
          <Card bodyStyle={{ padding: '14px 18px' }}>
            <Text style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 10 }}>GPU 信息</Text>
            <Row gutter={[12, 8]} align="center">
              <Col span={6}>
                <Text style={{ fontSize: 11, color: 'var(--color-text-4)', display: 'block' }}>型号</Text>
                <Text style={{ fontSize: 13 }}>{gpu.model || 'N/A'}</Text>
              </Col>
              <Col span={6}>
                <Text style={{ fontSize: 11, color: 'var(--color-text-4)', display: 'block' }}>显存</Text>
                <Text style={{ fontSize: 13 }}>
                  {gpu.memory_mb > 0 ? `${formatMB(gpu.memory_used_mb)} / ${formatMB(gpu.memory_mb)}` : 'N/A'}
                </Text>
              </Col>
              <Col span={6}>
                <Text style={{ fontSize: 11, color: 'var(--color-text-4)', display: 'block' }}>核心数</Text>
                <Text style={{ fontSize: 13 }}>{gpu.cores || 'N/A'}</Text>
              </Col>
              <Col span={6}>
                <Text style={{ fontSize: 11, color: 'var(--color-text-4)', display: 'block' }}>加速方式</Text>
                <Text style={{ fontSize: 13 }}>{gpu.is_metal ? 'Metal (Apple GPU)' : gpu.model ? 'CUDA / 独立 GPU' : 'N/A'}</Text>
              </Col>
            </Row>
            {gpu.memory_mb > 0 && (
              <div style={{ marginTop: 10 }}>
                <div style={{
                  height: 6,
                  borderRadius: 3,
                  background: 'rgba(255,255,255,0.06)',
                  overflow: 'hidden',
                }}>
                  <div style={{
                    width: `${Math.min((gpu.memory_used_mb / gpu.memory_mb) * 100, 100)}%`,
                    height: '100%',
                    borderRadius: 3,
                    background: gpu.memory_used_mb / gpu.memory_mb > 0.85 ? '#f25f5f' : '#7c6ff0',
                    transition: 'width 0.4s ease',
                  }} />
                </div>
              </div>
            )}
          </Card>
        </Col>
      </Row>

      <div style={{ textAlign: 'center', marginTop: 12, opacity: 0.5 }}>
        <Text type="secondary" style={{ fontSize: 11 }}>数据每 2 秒自动刷新</Text>
      </div>
    </div>
  );
}
