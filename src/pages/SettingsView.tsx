import { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { Card, Typography, Button, Input, Tag, Message, Space, Divider } from '@arco-design/web-react';
import { IconCloud, IconLaunch, IconFolder, IconSearch } from '@arco-design/web-react/icon';

const { Title, Text } = Typography;

// ─── Models data ────────────────────────────────────────────────
const MODELS = [
  { id: 'jimeng', label: '即梦' },
  { id: 'midjourney', label: 'Midjourney' },
  { id: 'sd', label: 'Stable Diffusion' },
  { id: 'flux', label: 'Flux' },
  { id: 'doubao', label: '豆包' },
  { id: 'dalle', label: 'DALL-E 3' },
  { id: 'deepseek', label: 'DeepSeek (智能分镜)' },
];

/** Shared card title fragment: icon + bold title */
function cardTitle(text: string) {
  return <span className="fs-14 fw-600">{text}</span>;
}

// ─── Mode selector card ─────────────────────────────────────────
function ModeSelector({
  mode,
  current,
  icon,
  label,
  desc,
  onClick,
}: {
  mode: string;
  current: string;
  icon: React.ReactNode;
  label: string;
  desc: string;
  onClick: () => void;
}) {
  const active = current === mode;
  return (
    <div
      className="flex-1 text-center"
      style={{
        cursor: 'pointer',
        borderRadius: 12,
        padding: '16px 12px',
        transition: 'all 0.2s',
        background: active ? 'var(--color-primary-light)' : 'var(--color-bg-4)',
        border: `1.5px solid ${active ? 'var(--color-primary)' : 'var(--color-border)'}`,
      }}
      onClick={onClick}
    >
      <div
        className="fs-20 mb-6"
        style={{ color: active ? 'var(--color-primary)' : 'var(--color-text-3)' }}
      >
        {icon}
      </div>
      <div className="fs-14 fw-600" style={{ marginBottom: 2 }}>{label}</div>
      <Text type="secondary" className="fs-11">{desc}</Text>
    </div>
  );
}

// ─── Path input row ──────────────────────────────────────────────
function PathInputRow({
  value,
  placeholder,
  onChange,
  onSave,
}: {
  value: string;
  placeholder: string;
  onChange: (v: string) => void;
  onSave: () => void;
}) {
  return (
    <div className="key-input-row">
      <Input
        placeholder={placeholder}
        value={value}
        onChange={onChange}
        className="flex-1"
      />
      <Button type="primary" shape="round" onClick={onSave}>保存</Button>
    </div>
  );
}

// ─── API key input row ───────────────────────────────────────────
function ApiKeyRow({
  label,
  value,
  onChange,
  onSave,
  showDivider,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  onSave: () => void;
  showDivider: boolean;
}) {
  return (
    <div>
      {showDivider && <Divider style={{ margin: '4px 0' }} />}
      <Text type="secondary" className="fs-11 block mb-6">{label}</Text>
      <div className="key-input-row">
        <Input
          type="password"
          placeholder="输入 API Key..."
          value={value}
          onChange={onChange}
          className="flex-1"
        />
        <Button type="primary" shape="round" onClick={onSave}>保存</Button>
      </div>
    </div>
  );
}

// ─── Main component ──────────────────────────────────────────────
export default function SettingsView() {
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<'api' | 'local'>('api');
  const [sdPath, setSdPath] = useState('');
  const [comfyuiPath, setComfyuiPath] = useState('');
  const [projectsDir, setProjectsDir] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const r = await invoke<Array<[string, string]>>('list_api_keys');
        const k: Record<string, string> = {};
        r.forEach(([p, key]) => { k[p] = key; });
        setKeys(k);
      } catch (e) { console.error(e); }
      try { const s = await invoke<string>('get_setting', { key: 'generation_mode' }); if (s) setMode(s as any); } catch (e) {}
      try { const s = await invoke<string>('get_setting', { key: 'sd_path' }); if (s) setSdPath(s); } catch (e) {}
      try { const s = await invoke<string>('get_setting', { key: 'comfyui_path' }); if (s) setComfyuiPath(s); } catch (e) {}
      try { const s = await invoke<string>('get_projects_dir'); if (s) setProjectsDir(s); } catch (e) {}
    })();
  }, []);

  const saveKey = async (provider: string) => {
    const val = keys[provider] || '';
    if (!val.trim()) return;
    try { await invoke('save_api_key', { provider, key: val.trim() }); Message.success('已保存'); } catch (e: any) { Message.error('失败: ' + e); }
  };

  const saveMode = async (m: string) => {
    try { await invoke('save_setting', { key: 'generation_mode', value: m }); setMode(m as any); } catch (e) { console.error(e); }
  };

  const saveSdPath = async () => {
    try { await invoke('save_setting', { key: 'sd_path', value: sdPath }); Message.success('已保存'); } catch (e) { console.error(e); }
  };

  const saveComfyuiPath = async () => {
    try { await invoke('save_setting', { key: 'comfyui_path', value: comfyuiPath }); Message.success('已保存'); } catch (e) { console.error(e); }
  };

  const saveProjectsDir = async () => {
    if (!projectsDir.trim()) { Message.warning('请输入工程管理目录路径'); return; }
    try {
      await invoke('set_projects_dir', { dir: projectsDir.trim() });
      Message.success('工程目录已设置');
    } catch (e: any) { Message.error('失败: ' + e); }
  };

  const pickFolder = async () => {
    try {
      const selected = await open({ directory: true, multiple: false, title: '选择工程管理目录' });
      if (selected) setProjectsDir(selected);
    } catch (e) { console.error(e); }
  };

  // ── Local settings section ──────────────────────────────────────
  const renderLocalSettings = () => (
    <div className="flex-col gap-14 mt-12">
      <div>
        <Text type="secondary" className="fs-11 block mb-6">Stable Diffusion WebUI 地址</Text>
        <PathInputRow
          value={sdPath}
          placeholder="http://localhost:7860"
          onChange={setSdPath}
          onSave={saveSdPath}
        />
        <Text type="secondary" className="fs-10 block mt-4">
          启动 SD WebUI 时加 --api 参数：python webui.py --api
        </Text>
      </div>
      <div>
        <Text type="secondary" className="fs-11 block mb-6">ComfyUI 地址</Text>
        <PathInputRow
          value={comfyuiPath}
          placeholder="http://localhost:8188"
          onChange={setComfyuiPath}
          onSave={saveComfyuiPath}
        />
      </div>
    </div>
  );

  // ── API keys section ────────────────────────────────────────────
  const renderApiKeys = () => (
    <div className="flex-col gap-14">
      {MODELS.map((m, i) => (
        <ApiKeyRow
          key={m.id}
          label={m.label}
          value={keys[m.id] || ''}
          onChange={v => setKeys({ ...keys, [m.id]: v })}
          onSave={() => saveKey(m.id)}
          showDivider={i > 0}
        />
      ))}
    </div>
  );

  // ── Render ──────────────────────────────────────────────────────
  return (
    <div className="view settings-view">
      <Title heading={3} className="mb-24">设置</Title>

      {/* ── 工程管理目录 ───────────────────────────────────── */}
      <Card
        title={cardTitle('工程目录')}
        className="settings-section"
      >
        <Text type="secondary" className="fs-11 block mb-8">
          设置工程文件保存路径，所有项目和生成的数据将存储在此目录下
        </Text>
        <div className="key-input-row">
          <Input
            prefix={<IconFolder />}
            placeholder="如：~/Documents/愿光传意"
            value={projectsDir}
            onChange={setProjectsDir}
            className="flex-1"
          />
          <Button onClick={pickFolder} icon={<IconSearch />}>浏览</Button>
          <Button type="primary" shape="round" onClick={saveProjectsDir}>保存</Button>
        </div>
        {projectsDir && (
          <Text className="text-success fs-11 mt-6 block">
            ✅ 当前工程目录：{projectsDir}
          </Text>
        )}
      </Card>

      {/* ── 生成模式 ───────────────────────────────────────── */}
      <Card
        title={cardTitle('生成模式')}
        className="settings-section"
      >
        <div className="flex-row gap-12" style={{ marginBottom: 8 }}>
          <ModeSelector
            mode="api"
            current={mode}
            icon={<IconCloud />}
            label="远程 API"
            desc="调用云端服务生成"
            onClick={() => saveMode('api')}
          />
          <ModeSelector
            mode="local"
            current={mode}
            icon={<IconLaunch />}
            label="本地模型"
            desc="运行本地 SD / Flux"
            onClick={() => saveMode('local')}
          />
        </div>

        {mode === 'local' && renderLocalSettings()}
      </Card>

      {/* ── API 密钥 ───────────────────────────────────────── */}
      {mode === 'api' && (
        <Card
          title={cardTitle('API 密钥')}
          className="settings-section"
        >
          {renderApiKeys()}
        </Card>
      )}

      {/* ── 关于 ───────────────────────────────────────────── */}
      <Card
        title={cardTitle('关于')}
        className="settings-section"
      >
        <div style={{ lineHeight: 2 }}>
          <Text type="secondary" className="block">愿光传意 AI 漫剧 v0.1.0</Text>
          <Text type="secondary" className="block">使用人：郭博全 · 莫文灿</Text>
        </div>
      </Card>

      {/* ── 局域网连接 ────────────────────────────────────── */}
      <Card
        title={cardTitle('局域网连接')}
        className="settings-section"
      >
        <LanDiscoveryPanel />
      </Card>
    </div>
  );
}

// ─── 局域网发现面板 ────────────────────────────────────────────
function LanDiscoveryPanel() {
  const [discovering, setDiscovering] = useState(false);
  const [servers, setServers] = useState<Array<{ ip: string; port: number; name: string; version: string }>>([]);
  const [manualIp, setManualIp] = useState('');
  const [manualPort, setManualPort] = useState('17860');
  const [pingResult, setPingResult] = useState('');
  const [pinging, setPinging] = useState(false);

  // 轮询发现的服务器
  useEffect(() => {
    if (!discovering) return;
    const timer = setInterval(async () => {
      try {
        const s = await invoke<any[]>('lan_get_servers');
        setServers(s.map((x: any) => ({ ip: x.ip, port: x.port, name: x.name, version: x.version })));
        if (s.length > 0) {
          // 发现了服务器，自动停止
          setDiscovering(false);
          Message.success(`发现服务器: ${s[0].ip}:${s[0].port}`);
        }
      } catch (e) { /* ignore */ }
    }, 1000);
    return () => clearInterval(timer);
  }, [discovering]);

  const startDiscovery = async () => {
    try {
      await invoke('lan_start_discovery');
      setDiscovering(true);
      Message.info('正在搜索局域网服务器...');
    } catch (e: any) { Message.error('启动失败: ' + e); }
  };

  const stopDiscovery = async () => {
    try { await invoke('lan_stop_discovery'); } catch (e) { /* ignore */ }
    setDiscovering(false);
  };

  const testPing = async () => {
    if (!manualIp.trim()) return;
    setPinging(true);
    setPingResult('');
    try {
      const r = await invoke<string>('lan_ping', { host: manualIp.trim(), port: parseInt(manualPort) || 17860 });
      setPingResult(r);
      Message.success('连接成功');
    } catch (e: any) {
      setPingResult('❌ ' + e);
    }
    setPinging(false);
  };

  const selectServer = (ip: string, port: number) => {
    // 保存为 sd_path 设置
    invoke('save_setting', { key: 'sd_path', value: `http://${ip}:${port}` }).then(() => {
      Message.success(`已连接: ${ip}:${port}`);
    }).catch((e: any) => Message.error('保存失败: ' + e));
  };

  return (
    <div className="flex-col gap-12 mt-4">
      {/* 自动发现 */}
      <div>
        <Text type="secondary" className="fs-11 block mb-6">自动发现局域网服务器</Text>
        <div className="flex-start gap-8">
          {!discovering ? (
            <Button type="primary" size="small" onClick={startDiscovery}>🔍 搜索服务器</Button>
          ) : (
            <Button type="primary" size="small" status="danger" onClick={stopDiscovery}>停止搜索</Button>
          )}
        </div>
        {discovering && <Text type="secondary" className="fs-10 mt-6 block" style={{ color: 'var(--color-warning)' }}>⏳ 正在监听广播...</Text>}
      </div>

      {/* 已发现的服务器 */}
      {servers.length > 0 && (
        <div className="flex-col gap-6">
          <Text type="secondary" className="fs-11">已发现的服务器</Text>
          {servers.map((s, i) => (
            <div key={i} className="flex-between" style={{
              padding: '8px 12px', borderRadius: 8,
              border: '1px solid var(--color-border)',
            }}>
              <div>
                <Text className="fs-12">{s.name}</Text>
                <Text type="secondary" className="fs-11 block">{s.ip}:{s.port} v{s.version}</Text>
              </div>
              <Button type="primary" size="mini" onClick={() => selectServer(s.ip, s.port)}>连接</Button>
            </div>
          ))}
        </div>
      )}

      <Divider style={{ margin: '4px 0' }} />

      {/* 手动输入 IP */}
      <div>
        <Text type="secondary" className="fs-11 block mb-6">手动输入服务器地址</Text>
        <div className="flex-start gap-8">
          <Input
            placeholder="IP 地址"
            value={manualIp}
            onChange={setManualIp}
            style={{ width: 140 }}
          />
          <Text type="secondary" className="fs-11">:</Text>
          <Input
            placeholder="端口"
            value={manualPort}
            onChange={setManualPort}
            style={{ width: 80 }}
          />
          <Button type="primary" size="small" onClick={testPing} loading={pinging} disabled={!manualIp.trim()}>
            测试
          </Button>
        </div>
        {pingResult && (
          <Text className={pingResult.startsWith('✅') ? 'text-success fs-11 mt-4 block' : 'text-danger fs-11 mt-4 block'}>
            {pingResult}
          </Text>
        )}
        {pingResult?.startsWith('✅') && (
          <Button type="primary" size="mini" className="mt-6" onClick={() => selectServer(manualIp.trim(), parseInt(manualPort) || 17860)}>
            连接此服务器
          </Button>
        )}
      </div>
    </div>
  );
}
