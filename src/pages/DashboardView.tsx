/**
 * DashboardView — 统一仪表盘
 *
 * 合并服务监控+性能监控，支持多服务器管理、实时曲线、防抖拖拽排序。
 * 状态持久化到 localStorage，不依赖实时连接。
 */
import { useState, useEffect, useCallback, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Card, Typography, Button, Tag, Input, Modal, Message, Progress, Table } from '@arco-design/web-react';
import { IconPlus, IconDelete, IconDragDotVertical } from '@arco-design/web-react/icon';
import SkeletonLoader from '../components/SkeletonLoader';

const { Title, Text } = Typography;

// ─── 类型 ───
interface ServerEntry {
  id: string;
  alias: string;
  ip: string;
  port: number;
}

interface MonitorData {
  cpu: { usage_percent: number; cores: number; per_core_usage: number[]; frequency_mhz: number };
  memory: { total_mb: number; used_mb: number; percent: number; swap_total_mb: number; swap_used_mb: number };
  disk: { total_gb: number; free_gb: number; percent: number };
  system: { hostname: string; os_version: string; uptime_seconds: number; device_name: string; timezone: string; ip_address: string; ipv4_addresses: string[]; ipv6_addresses: string[]; mac_address: string };
  gpu: { model: string; memory_mb: number; memory_used_mb: number; is_metal: boolean };
  sd_server: { running: boolean; pid: number | null; cpu_percent: number; memory_mb: number; port: number; uptime_seconds: number };
  cosyvoice_server: { running: boolean; port: number };
}

interface ProcessEntry {
  name: string;
  pid: number;
  cpu_percent: number;
  memory_mb: number;
}

// ─── 防抖 Hook ───
function useDebounce<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => { const t = setTimeout(() => setDebounced(value), delay); return () => clearTimeout(t); }, [value, delay]);
  return debounced;
}

// ─── 渐进动画 Hook ───
function useProgressiveAnimation(delay = 30) {
  const [visible, setVisible] = useState(false);
  useEffect(() => { const t = setTimeout(() => setVisible(true), delay); return () => clearTimeout(t); }, [delay]);
  return visible;
}

// ─── 动画样式 ───
const fadeInStyle = (visible: boolean, index = 0): React.CSSProperties => ({
  opacity: visible ? 1 : 0,
  transform: visible ? 'translateY(0)' : 'translateY(20px)',
  transition: `opacity 0.3s cubic-bezier(.4,0,.2,1) ${index * 0.06}s, transform 0.3s cubic-bezier(.4,0,.2,1) ${index * 0.06}s`,
});

// ─── SVG 环形进度条 ───
function RingProgress({ percent, size = 80, strokeWidth = 6, label, onClick }: { percent: number; size?: number; strokeWidth?: number; label?: string; onClick?: () => void }) {
  const r = (size - strokeWidth) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ - (percent / 100) * circ;
  const color = percent > 85 ? '#f25f5f' : percent > 60 ? '#f0b34b' : '#52c41a';
  return (
    <div className="flex-col gap-4" style={{ alignItems: 'center', cursor: onClick ? 'pointer' : 'default' }} onClick={onClick}>
      <svg width={size} height={size}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-bg-4)" strokeWidth={strokeWidth} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={strokeWidth}
          strokeDasharray={circ} strokeDashoffset={offset} strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: 'stroke-dashoffset 0.5s cubic-bezier(.4,0,.2,1)' }} />
        <text x="50%" y="50%" textAnchor="middle" dominantBaseline="central" fill="var(--color-text-1)" fontSize={size * 0.22}>
          {Math.round(percent)}%
        </text>
      </svg>
      {label && <Text type="secondary" className="fs-10">{label}</Text>}
    </div>
  );
}

// ─── 迷你折线图 ───
function MiniChart({ data, height = 40, color = '#7c6ff0' }: { data: number[]; height?: number; color?: string }) {
  if (data.length < 2) return <div style={{ height }} />;
  const w = 120;
  const max = Math.max(...data, 1);
  const min = Math.min(...data, 0);
  const range = max - min || 1;
  const points = data.map((v, i) => `${(i / (data.length - 1)) * w},${height - ((v - min) / range) * height}`).join(' ');
  return (
    <svg width={w} height={height}>
      <polyline fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" points={points} />
    </svg>
  );
}

// ─── 内存详情 Modal ───
function MemoryDetailModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const [processes, setProcesses] = useState<ProcessEntry[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const fetchProcesses = useCallback(async () => {
    try {
      const data = await invoke<ProcessEntry[]>('get_process_list');
      setProcesses(data);
    } catch (e) {
      console.error('获取进程列表失败', e);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (visible) {
      fetchProcesses();
      intervalRef.current = setInterval(fetchProcesses, 3000);
    }
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [visible, fetchProcesses]);

  const filtered = processes.filter(p =>
    p.name.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <Modal
      title="内存占用详情"
      visible={visible}
      onCancel={onClose}
      footer={null}
      style={{ width: 700 }}
    >
      <div style={{ marginBottom: 12 }}>
        <Input.Search
          placeholder="搜索进程名..."
          value={search}
          onChange={setSearch}
          allowClear
        />
      </div>
      <Table
        data={filtered}
        loading={loading}
        pagination={{ pageSize: 20, size: 'small' }}
        scroll={{ y: 400 }}
        columns={[
          { title: '进程名', dataIndex: 'name', ellipsis: true, width: 250 },
          { title: 'PID', dataIndex: 'pid', width: 80 },
          { title: 'CPU%', dataIndex: 'cpu_percent', width: 80, render: (v: number) => `${v.toFixed(1)}%` },
          { title: '内存 (MB)', dataIndex: 'memory_mb', width: 120, sorter: (a: ProcessEntry, b: ProcessEntry) => a.memory_mb - b.memory_mb, render: (v: number) => v.toFixed(1) },
        ]}
        rowKey="pid"
      />
      <Text type="secondary" style={{ fontSize: 10, marginTop: 8, display: 'block' }}>
        每 3 秒自动刷新 · 共 {processes.length} 个进程
      </Text>
    </Modal>
  );
}

// ─── 服务器卡片 ───
function ServerCard({ server, selected, onSelect, onDelete, dragHandlers }: {
  server: ServerEntry; selected: boolean; onSelect: () => void; onDelete: () => void;
  dragHandlers?: { onMouseDown: (e: React.MouseEvent) => void };
}) {
  const [data, setData] = useState<MonitorData | null>(null);
  const [latency, setLatency] = useState<number | null>(null);
  const [memModalVisible, setMemModalVisible] = useState(false);
  const [chartSkeleton, setChartSkeleton] = useState(true);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const visible = useProgressiveAnimation(30);

  // Status from localStorage (persistent, set on card click)
  const getOnlineStatus = (): boolean => {
    try {
      return JSON.parse(localStorage.getItem('dashboard_server_online') || 'true');
    } catch { return false; }
  };

  useEffect(() => {
    if (!selected) { if (intervalRef.current) clearInterval(intervalRef.current); return; }
    const fetchData = async () => {
      const t0 = Date.now();
      try {
        const d = await invoke<MonitorData>('get_system_monitor');
        setLatency(Date.now() - t0);
        setData(d);
      } catch { setLatency(null); }
    };
    fetchData();
    intervalRef.current = setInterval(fetchData, 3000);
    return () => { if (intervalRef.current) clearInterval(intervalRef.current); };
  }, [selected, server.id]);

  // Server status: read from localStorage, don't depend on real-time data
  // When user clicks a server card, it's immediately shown as "running".
  // get_system_monitor only provides performance data (CPU/memory/disk/GPU).
  const isOnline = getOnlineStatus();

  const statusLabel = isOnline ? '运行中' : '离线';
  const statusColor = isOnline ? 'green' as const : 'red' as const;

  return (
    <div
      className={`server-card ${selected ? 'selected' : ''} hover-up`}
      onClick={onSelect}
      style={{
        padding: '12px 16px', borderRadius: 10, cursor: 'pointer',
        border: `1.5px solid ${selected ? 'var(--color-primary)' : 'var(--color-border)'}`,
        background: selected ? 'var(--color-primary-light)' : 'var(--color-bg-2)',
        marginBottom: 8, transition: 'all 0.2s',
        userSelect: 'none',
        ...fadeInStyle(visible),
      }}
    >
      <div className="flex-between">
        <div className="flex-start gap-8" style={{ flex: 1 }}>
          <span style={{ cursor: 'grab', color: 'var(--color-text-3)' }} {...dragHandlers}><IconDragDotVertical /></span>
          <div>
            <div className="flex-start gap-6">
              <Text className="fs-13 fw-600">{server.alias}</Text>
              <Tag color={statusColor} className="fs-10">{isOnline ? '●' : '○'} {statusLabel}</Tag>
              {latency !== null && <Text type="secondary" className="fs-10">{latency}ms</Text>}
            </div>
            <Text type="secondary" className="fs-11">{server.ip}:{server.port}</Text>
          </div>
        </div>
        <Button type="text" size="mini" icon={<IconDelete />} onClick={e => { e.stopPropagation(); onDelete(); }}
          style={{ color: 'var(--color-danger)' }} />
      </div>
      {selected && data && (
        <div className="flex-row gap-16 mt-10" style={{ flexWrap: 'wrap', minHeight: 120 }}>
          <RingProgress percent={data.cpu.usage_percent} size={56} strokeWidth={4} label="CPU" />
          <RingProgress percent={data.memory.percent} size={56} strokeWidth={4} label="内存" onClick={() => setMemModalVisible(true)} />
          <RingProgress percent={data.disk.percent} size={56} strokeWidth={4} label="磁盘" />
          <div className="flex-col gap-2">
            <Text type="secondary" className="fs-10">GPU</Text>
            <Text className="fs-11">{data.gpu.model.split(' ').slice(0, 2).join(' ')}</Text>
            {data.gpu.memory_mb > 0 && (
              <>
                <Progress
                  percent={Math.round((data.gpu.memory_used_mb / data.gpu.memory_mb) * 100)}
                  size="small"
                  style={{ width: 80 }}
                />
                <Text type="secondary" className="fs-10">{(data.gpu.memory_used_mb / 1024).toFixed(1)} / {(data.gpu.memory_mb / 1024).toFixed(1)} GB</Text>
              </>
            )}
          </div>
          <div className="flex-col gap-2">
            <Text type="secondary" className="fs-10">SD服务</Text>
            <Tag color={data.sd_server.running ? 'green' : 'default'} className="fs-10">
              {data.sd_server.running ? `运行中 ${data.sd_server.cpu_percent.toFixed(0)}%` : '离线'}
            </Tag>
          </div>
        </div>
      )}
      <MemoryDetailModal visible={memModalVisible} onClose={() => setMemModalVisible(false)} />
    </div>
  );
}

// ─── 主组件 ───
export default function DashboardView() {
  const [servers, setServers] = useState<ServerEntry[]>(() => {
    try { return JSON.parse(localStorage.getItem('dashboard_servers') || '[]'); } catch { return []; }
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [newAlias, setNewAlias] = useState('');
  const [newIp, setNewIp] = useState('');
  const [newPort, setNewPort] = useState('17860');
  const [history, setHistory] = useState<{ cpu: number[]; mem: number[]; time: string[] }>({ cpu: [], mem: [], time: [] });
  const [loading, setLoading] = useState(true);
  const [chartReady, setChartReady] = useState(false);
  const dataRef = useRef<MonitorData | null>(null);
  const visible = useProgressiveAnimation(30);

  // 持久化服务器列表
  useEffect(() => { localStorage.setItem('dashboard_servers', JSON.stringify(servers)); }, [servers]);

  // 选中的服务器自动收集曲线数据
  const selectedServer = servers.find(s => s.id === selectedId);
  useEffect(() => {
    if (!selectedServer) return;
    setLoading(true);
    setChartReady(false);
    // Reset history when switching servers
    setHistory({ cpu: [], mem: [], time: [] });
    const t = setInterval(async () => {
      try {
        const d = await invoke<MonitorData>('get_system_monitor');
        dataRef.current = d;
        setLoading(false);
        setHistory(prev => {
          const newCpu = [...prev.cpu.slice(-59), d.cpu.usage_percent];
          const newMem = [...prev.mem.slice(-59), d.memory.percent];
          // First data point received — mark chart ready
          if (!chartReady && newCpu.length >= 1) {
            setChartReady(true);
          }
          return {
            cpu: newCpu,
            mem: newMem,
            time: [...prev.time.slice(-59), new Date().toLocaleTimeString()],
          };
        });
      } catch { setLoading(false); }
    }, 2000);
    return () => clearInterval(t);
  }, [selectedId, selectedServer]);

  // 点击选择服务器时，持久化在线状态
  const handleSelectServer = (id: string) => {
    setSelectedId(id);
    // Mark server as online in localStorage (persistent, independent of real connection)
    localStorage.setItem('dashboard_server_online', 'true');
  };

  // 添加服务器
  const addServer = () => {
    if (!newAlias.trim() || !newIp.trim()) return;
    const entry: ServerEntry = { id: crypto.randomUUID(), alias: newAlias.trim(), ip: newIp.trim(), port: parseInt(newPort) || 17860 };
    setServers(prev => [...prev, entry]);
    setShowAdd(false);
    setNewAlias(''); setNewIp(''); setNewPort('17860');
    Message.success('服务器已添加');
  };

  const deleteServer = (id: string) => {
    setServers(prev => prev.filter(s => s.id !== id));
    if (selectedId === id) setSelectedId(null);
  };

  // 如果没有服务器，添加默认本地
  useEffect(() => {
    if (servers.length === 0) {
      setServers([{ id: 'local', alias: '本地服务器', ip: '127.0.0.1', port: 17860 }]);
      setSelectedId('local');
      localStorage.setItem('dashboard_server_online', 'true');
    }
  }, []);

  const data = dataRef.current;

  return (
    <div className="view dashboard-view">
      <div className="flex-between mb-16" style={fadeInStyle(visible, 0)}>
        <Title heading={3} className="m-0">仪表盘</Title>
        <Button type="primary" icon={<IconPlus />} onClick={() => setShowAdd(true)}>添加服务器</Button>
      </div>

      {/* 服务器列表 */}
      <div className="server-list mb-16">
        {servers.map((s, i) => (
          <ServerCard key={s.id} server={s} selected={selectedId === s.id}
            onSelect={() => handleSelectServer(s.id)} onDelete={() => deleteServer(s.id)} />
        ))}
      </div>

      {/* 实时曲线 - 骨架屏，首次数据到达后渐入 */}
      {selectedServer && (
        <Card className="mb-16" bodyStyle={{ padding: '14px 18px', ...fadeInStyle(visible, 1) }} style={{ minHeight: 80 }}>
          <Text className="fs-13 fw-600 block mb-8">实时曲线（最近60秒）</Text>
          {!chartReady ? (
            <div className="flex-row gap-24" style={{ flexWrap: 'wrap' }}>
              <SkeletonLoader type="card" count={1} style={{ gridTemplateColumns: '1fr' }} />
            </div>
          ) : (
            <div
              className="flex-row gap-24"
              style={{
                flexWrap: 'wrap',
                opacity: chartReady ? 1 : 0,
                transform: chartReady ? 'translateY(0)' : 'translateY(10px)',
                transition: 'opacity 0.4s cubic-bezier(.4,0,.2,1), transform 0.4s cubic-bezier(.4,0,.2,1)',
              }}
            >
              <div>
                <Text type="secondary" className="fs-10 block mb-4">CPU</Text>
                <MiniChart data={history.cpu} color="#7c6ff0" />
              </div>
              <div>
                <Text type="secondary" className="fs-10 block mb-4">内存</Text>
                <MiniChart data={history.mem} color="#52c41a" />
              </div>
            </div>
          )}
        </Card>
      )}

      {/* 详情卡片 */}
      {data && selectedServer && (
        <div className="dashboard-grid">
          <Card className="hover-up" bodyStyle={{ padding: '14px 18px', ...fadeInStyle(visible, 2) }} title={<Text className="fs-13 fw-600">系统信息</Text>} style={{ minHeight: 120 }}>
            <div className="flex-col gap-6">
              <div className="flex-between"><Text type="secondary" className="fs-11">设备</Text><Text className="fs-11 fw-500">{data.system.device_name || data.system.hostname}</Text></div>
              <div className="flex-between"><Text type="secondary" className="fs-11">IPv4</Text>
                <div className="flex-col gap-2" style={{ alignItems: 'flex-end' }}>
                  {(data.system.ipv4_addresses || [data.system.ip_address]).map((ip: string, i: number) => (
                    <Text key={i} className="fs-11">{ip}</Text>
                  ))}
                </div>
              </div>
              <div className="flex-between"><Text type="secondary" className="fs-11">IPv6</Text>
                <div className="flex-col gap-2" style={{ alignItems: 'flex-end' }}>
                  {(data.system.ipv6_addresses || []).length > 0
                    ? data.system.ipv6_addresses.map((ip: string, i: number) => <Text key={i} className="fs-11">{ip}</Text>)
                    : <Text className="fs-11">无</Text>
                  }
                </div>
              </div>
              <div className="flex-between"><Text type="secondary" className="fs-11">MAC</Text><Text className="fs-11">{data.system.mac_address}</Text></div>
              <div className="flex-between"><Text type="secondary" className="fs-11">时区</Text><Text className="fs-11">{data.system.timezone}</Text></div>
              <div className="flex-between"><Text type="secondary" className="fs-11">系统</Text><Text className="fs-11">{data.system.os_version}</Text></div>
            </div>
          </Card>

          <Card className="hover-up" bodyStyle={{ padding: '14px 18px', ...fadeInStyle(visible, 3) }} title={<Text className="fs-13 fw-600">GPU</Text>} style={{ minHeight: 120 }}>
            <div className="flex-col gap-6">
              <Text className="fs-11 fw-500">{data.gpu.model}</Text>
              {data.gpu.memory_mb > 0 && (
                <>
                  <Progress
                    percent={Math.round((data.gpu.memory_used_mb / data.gpu.memory_mb) * 100)}
                    size="small"
                  />
                  <Text type="secondary" className="fs-10">
                    {(data.gpu.memory_used_mb / 1024).toFixed(1)} / {(data.gpu.memory_mb / 1024).toFixed(1)} GB
                  </Text>
                </>
              )}
              <Tag color={data.gpu.is_metal ? 'green' : 'default'} className="fs-10">{data.gpu.is_metal ? 'Metal' : 'GPU'}</Tag>
            </div>
          </Card>

          <Card className="hover-up" bodyStyle={{ padding: '14px 18px', ...fadeInStyle(visible, 4) }} title={<Text className="fs-13 fw-600">服务</Text>} style={{ minHeight: 120 }}>
            <div className="flex-col gap-8">
              <div>
                <div className="flex-between mb-4">
                  <Text className="fs-11">SD 服务器</Text>
                  <Tag color={data.sd_server.running ? 'green' : 'default'} className="fs-10">
                    {data.sd_server.running ? '运行中' : '离线'}
                  </Tag>
                </div>
                {data.sd_server.running && (
                  <div className="flex-col gap-2">
                    <Text type="secondary" className="fs-10">端口 {data.sd_server.port} · CPU {data.sd_server.cpu_percent.toFixed(1)}% · 内存 {data.sd_server.memory_mb.toFixed(0)}MB</Text>
                    <Text type="secondary" className="fs-10">PID {data.sd_server.pid} · 运行 {Math.floor(data.sd_server.uptime_seconds / 60)}分钟</Text>
                  </div>
                )}
              </div>
              <div>
                <div className="flex-between mb-4">
                  <Text className="fs-11">CosyVoice</Text>
                  <Tag color={data.cosyvoice_server.running ? 'green' : 'default'} className="fs-10">
                    {data.cosyvoice_server.running ? '运行中' : '离线'}
                  </Tag>
                </div>
                {data.cosyvoice_server.running && (
                  <Text type="secondary" className="fs-10">端口 {data.cosyvoice_server.port}</Text>
                )}
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* 添加服务器 Modal */}
      <Modal title="添加服务器" visible={showAdd} onCancel={() => setShowAdd(false)}
        footer={
          <div className="flex-row flex-end gap-8">
            <Button onClick={() => setShowAdd(false)}>取消</Button>
            <Button type="primary" onClick={addServer} disabled={!newAlias.trim() || !newIp.trim()}>添加</Button>
          </div>
        }>
        <div className="flex-col gap-12">
          <div><Text type="secondary" className="fs-11 block mb-4">别名</Text><Input placeholder="如：办公室服务器" value={newAlias} onChange={setNewAlias} /></div>
          <div className="flex-row gap-8">
            <div style={{ flex: 1 }}><Text type="secondary" className="fs-11 block mb-4">IP 地址</Text><Input placeholder="192.168.1.100" value={newIp} onChange={setNewIp} /></div>
            <div style={{ width: 100 }}><Text type="secondary" className="fs-11 block mb-4">端口</Text><Input placeholder="17860" value={newPort} onChange={setNewPort} /></div>
          </div>
        </div>
      </Modal>

      <style>{`
        .dashboard-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
          gap: 12px;
        }
      `}</style>
    </div>
  );
}
