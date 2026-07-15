import { useState, useEffect, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Card, Typography, Button, Select, Input, Tag, Table, Empty, Slider, Message, Badge, Modal, Space, Image } from '@arco-design/web-react';
import { IconPlus, IconPoweroff, IconPlayArrow, IconDelete, IconEdit, IconSound, IconEdit as IconGenerate } from '@arco-design/web-react/icon';
import { addGenerationTask } from './TaskQueueView';
import SkeletonLoader from '../components/SkeletonLoader';

const { Title, Text } = Typography;
const Option = Select.Option;
const TextArea = Input.TextArea;

const categories = ['主角', '配角', '反派', '女主', '男主', '萌娃', '兽人', '系统', '老人', '其他'];

const voiceOptions = [
  { id: 'zh-CN-YunxiNeural', label: '云希（男·阳光）' },
  { id: 'zh-CN-YunyangNeural', label: '云扬（男·沉稳）' },
  { id: 'zh-CN-YunjianNeural', label: '云健（男·激昂）' },
  { id: 'zh-CN-YunxiaNeural', label: '云夏（男·可爱）' },
  { id: 'zh-HK-WanLungNeural', label: '云龙（粤语男）' },
  { id: 'zh-TW-YunJheNeural', label: '云哲（台语男）' },
  { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓（女·温柔）' },
  { id: 'zh-CN-XiaoyiNeural', label: '晓伊（女·活泼）' },
  { id: 'zh-CN-liaoning-XiaobeiNeural', label: '晓北（东北话女）' },
  { id: 'zh-CN-shaanxi-XiaoniNeural', label: '晓妮（陕西话女）' },
  { id: 'zh-HK-HiuGaaiNeural', label: '晓佳（粤语女）' },
  { id: 'zh-HK-HiuMaanNeural', label: '晓文（粤语女）' },
  { id: 'zh-TW-HsiaoChenNeural', label: '晓臻（台语女）' },
  { id: 'zh-TW-HsiaoYuNeural', label: '晓雨（台语女）' },
];

const cosyVoiceOptions = [
  { id: '中文女', label: '中文女' },
  { id: '中文男', label: '中文男' },
  { id: '日语男', label: '日语男' },
  { id: '粤语女', label: '粤语女' },
  { id: '英文女', label: '英文女' },
  { id: '英文男', label: '英文男' },
  { id: '韩语女', label: '韩语女' },
];

// ─── Helpers ───

const voiceLabel = (id: string) =>
  voiceOptions.find(o => o.id === id)?.label ||
  cosyVoiceOptions.find(o => o.id === id)?.label ||
  id;

// ─── Component ───

export default function CharactersView() {
  const [characters, setCharacters] = useState<any[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [category, setCategory] = useState('配角');
  const [voice, setVoice] = useState('');
  const [color, setColor] = useState('#6c5ce7');
  const [speed, setSpeed] = useState(1.0);
  const [pitch, setPitch] = useState(0);
  const [emotion, setEmotion] = useState('default');
  const [emotionIntensity, setEmotionIntensity] = useState(50);
  const [testText, setTestText] = useState('你好，我是你的专属配音角色。');
  const [playing, setPlaying] = useState(false);
  const [ttsEngine, setTtsEngine] = useState<'edge' | 'cosyvoice'>('edge');
  const [cvChecked, setCvChecked] = useState(false);
  const [cvInstalled, setCvInstalled] = useState(false);
  const [cvServerStatus, setCvServerStatus] = useState('stopped');
  const [cvStarting, setCvStarting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [generatingImage, setGeneratingImage] = useState(false);
  const [generatedImage, setGeneratedImage] = useState<string | null>(null);
  const [characterPreview, setCharacterPreview] = useState<string | null>(null); // 当前角色的现有图片

  const load = useCallback(async () => {
    setLoading(true);
    try { setCharacters(await invoke<any[]>('list_characters')); } catch (e) { console.error(e); }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const resetForm = () => {
    setName(''); setDesc(''); setCategory('配角'); setVoice('');
    setColor('#6c5ce7'); setSpeed(1.0); setPitch(0);
    setEmotion('default'); setEmotionIntensity(50);
    setEditingId(null); setShowAdd(false);
    setGeneratedImage(null);
    setCharacterPreview(null);
  };

  const openEdit = (c: any) => {
    setName(c.name); setDesc(c.description); setCategory(c.category);
    setVoice(c.voice || ''); setColor(c.color || '#6c5ce7');
    setEditingId(c.id); setShowAdd(true);
    setGeneratedImage(null);
    setCharacterPreview(c.image_path || null);
  };

  const save = async () => {
    if (!name.trim() || !desc.trim()) return;
    try {
      await invoke('save_character', {
        character: {
          id: editingId || crypto.randomUUID(), name: name.trim(), description: desc.trim(),
          category, voice: voice.trim() || null,
          image_path: generatedImage || characterPreview, // 保存生成的图片或已有图片
          color, created_at: new Date().toISOString(),
        }
      });
      resetForm(); load(); Message.success(editingId ? '角色已更新' : '角色已添加');
    } catch (e) { Message.error('失败: ' + e); }
  };

  const deleteCharacter = async (id: string) => {
    Modal.confirm({
      title: '确认删除',
      content: '角色删除后将移至回收站，7 天内可恢复。确定删除？',
      okText: '删除',
      cancelText: '取消',
      okButtonProps: { status: 'danger' },
      onOk: async () => {
        try { await invoke('delete_character', { id }); load(); Message.success('已删除'); } catch (e) { Message.error('删除失败: ' + e); }
      },
    });
  };

  const playTest = async () => {
    if (!voice || !testText.trim() || playing) return;
    setPlaying(true);
    try {
      if (ttsEngine === 'cosyvoice') {
        const b64 = await invoke<string>('cosyvoice_synthesize', { text: testText.trim(), voice, speed });
        playAudioFromBase64(b64);
      } else {
        const b64 = await invoke<string>('tts_preview', { voice, text: testText.trim(), speed, pitch });
        playAudioFromBase64(b64);
      }
    } catch (e) {
      console.error('试音失败:', e);
      Message.error('试音失败: ' + String(e).slice(0, 50));
      setPlaying(false);
    }
  };

  const playAudioFromBase64 = (b64: string) => {
    try {
      const binaryStr = atob(b64);
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) { bytes[i] = binaryStr.charCodeAt(i); }
      const blob = new Blob([bytes], { type: 'audio/mp3' });
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.onended = () => { URL.revokeObjectURL(url); setPlaying(false); };
      audio.onerror = () => { URL.revokeObjectURL(url); setPlaying(false); Message.error('音频播放失败'); };
      audio.play().catch((e) => { URL.revokeObjectURL(url); setPlaying(false); Message.error('播放失败: ' + String(e).slice(0, 50)); });
    } catch (e) {
      console.error('播放失败:', e);
      Message.error('播放失败: ' + String(e).slice(0, 50));
      setPlaying(false);
    }
  };

  // ─── CosyVoice management ───

  const checkCosyVoice = async () => {
    try {
      const result = await invoke<any>('cosyvoice_check');
      setCvInstalled(result.installed);
      setCvChecked(true);
      if (result.installed) {
        const status = await invoke<any>('cosyvoice_status');
        setCvServerStatus(status.status);
      }
    } catch (e) {
      console.error('CosyVoice check failed:', e);
      setCvChecked(true);
      setCvInstalled(false);
    }
  };

  const startCosyVoiceServer = async () => {
    setCvStarting(true);
    try {
      await invoke<any>('cosyvoice_start_server');
      let attempts = 0;
      const poll = setInterval(async () => {
        attempts++;
        try {
          const status = await invoke<any>('cosyvoice_status');
          setCvServerStatus(status.status);
          if (status.status === 'running' || attempts > 30) {
            clearInterval(poll);
            setCvStarting(false);
          }
        } catch { clearInterval(poll); setCvStarting(false); }
      }, 1000);
    } catch (e) {
      Message.error('启动失败: ' + String(e));
      setCvStarting(false);
    }
  };

  const stopCosyVoiceServer = async () => {
    try {
      await invoke<string>('cosyvoice_stop_server');
      setCvServerStatus('stopped');
      Message.success('CosyVoice 服务器已停止');
    } catch (e) {
      Message.error('停止失败: ' + String(e));
    }
  };

  useEffect(() => { checkCosyVoice(); }, []);

  // ─── Render: color swatch icon ───

  const renderColorIcon = (_: any, c: any) => (
    <span
      className="flex-center rounded-6"
      style={{ width: 32, height: 32, fontSize: 14, background: c.color || '#555' }}
    >
      <span style={{ color: '#fff', opacity: 0.7, fontSize: 12 }}>
        {c.name?.charAt(0)?.toUpperCase() || '?'}
      </span>
    </span>
  );

  // ─── Render: quick voice preview (table action) ───

  const quickPreview = async (c: any) => {
    try {
      let result: string;
      if (ttsEngine === 'cosyvoice') {
        result = await invoke<string>('cosyvoice_synthesize', { text: `你好，我是${c.name}`, voice: c.voice, speed: 1.0 });
      } else {
        result = await invoke<string>('tts_preview', { voice: c.voice, text: `你好，我是${c.name}`, speed: 1.0, pitch: 0 });
      }
      const binaryStr = atob(result);
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) { bytes[i] = binaryStr.charCodeAt(i); }
      const blob = new Blob([bytes], { type: 'audio/mp3' });
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.onended = () => URL.revokeObjectURL(url);
      audio.onerror = () => { URL.revokeObjectURL(url); Message.error('音频播放失败'); };
      audio.play().catch((e) => { URL.revokeObjectURL(url); Message.error('播放失败: ' + String(e).slice(0, 50)); });
    } catch (e) { /* silent */ }
  };

  // ─── Render: slider row helper ───

  const renderSliderRow = (
    label: string,
    value: number,
    suffix: string,
    onChange: (v: any) => void,
    min: number,
    max: number,
    step: number
  ) => (
    <div className="voice-slider-item">
      <div className="flex-between mb-4">
        <Text type="secondary" className="fs-11">{label}</Text>
        <Text className="text-primary-color fs-11 fw-600">{value}{suffix}</Text>
      </div>
      <Slider value={value} onChange={onChange} min={min} max={max} step={step} />
    </div>
  );

  // ─── Render: voice settings panel ───

  const renderVoiceSettings = () => (
    <div className="voice-panel">
      <div className="voice-section-title">配音设置</div>

      {/* TTS 引擎选择 */}
      <div className="import-field">
        <Text type="secondary" className="fs-11">TTS 引擎</Text>
        <Select value={ttsEngine} onChange={(v) => setTtsEngine(v)} style={{ width: '100%' }}>
          <Option value="edge">Edge TTS（在线）</Option>
          <Option value="cosyvoice">CosyVoice（离线）</Option>
        </Select>
      </div>

      {/* CosyVoice 服务器管理 */}
      {ttsEngine === 'cosyvoice' && (
        <div className="bg-4 rounded-10" style={{ padding: '12px 16px', marginBottom: 12 }}>
          <div className="flex-between" style={{ marginBottom: 8 }}>
            <Text type="secondary" className="fs-11">CosyVoice 服务器状态</Text>
            <Space>
              <Badge
                color={cvServerStatus === 'running' ? 'green' : cvServerStatus === 'error' ? 'red' : 'gray'}
                text={cvServerStatus === 'running' ? '运行中' : cvServerStatus === 'error' ? '异常' : '已停止'}
              />
            </Space>
          </div>
          {cvServerStatus === 'running' ? (
            <Button type="outline" size="mini" status="danger" icon={<IconPoweroff />} onClick={stopCosyVoiceServer}>
              停止服务器
            </Button>
          ) : (
            <Button
              type="primary" size="mini" icon={<IconPlayArrow />}
              onClick={startCosyVoiceServer} loading={cvStarting} disabled={!cvInstalled}
            >
              {cvStarting ? '启动中...' : '启动服务器'}
            </Button>
          )}
          {!cvInstalled && cvChecked && (
            <div style={{ color: 'var(--color-danger)', fontSize: 11, marginTop: 6 }}>
              未检测到 CosyVoice，请先安装: pip install cosyvoice
            </div>
          )}
        </div>
      )}

      <div className="import-field">
        <Text type="secondary" className="fs-11">配音声音</Text>
        <Select value={voice} onChange={setVoice} style={{ width: '100%' }} allowClear>
          <Option value="">无配音</Option>
          {ttsEngine === 'cosyvoice'
            ? cosyVoiceOptions.map(v => <Option key={v.id} value={v.id}>{v.label}</Option>)
            : voiceOptions.map(v => <Option key={v.id} value={v.id}>{v.label}</Option>)
          }
        </Select>
      </div>
      {voice && (
        <>
          <div className="voice-test-row">
            <Input value={testText} onChange={setTestText} placeholder="输入试听文本..." className="flex-1" />
            <Button
              type="primary" size="small" onClick={playTest} disabled={playing} loading={playing}
              icon={playing ? undefined : <IconPlayArrow />}
              style={{ minWidth: 52, height: 36 }}
            >
              {playing ? '试音中' : '试音'}
            </Button>
          </div>
          <div className="voice-slider-row">
            {renderSliderRow('语速', speed, 'x', (v: any) => setSpeed(v), 0.5, 2.0, 0.05)}
            {renderSliderRow('语调', pitch, 'Hz', (v: any) => setPitch(v), -50, 50, 1)}
          </div>
          <div className="voice-slider-row">
            <div className="voice-slider-item">
              <Text type="secondary" className="fs-11 mb-4 block">情绪</Text>
              <Select value={emotion} onChange={setEmotion} style={{ width: '100%' }}>
                <Option value="default">默认</Option>
                <Option value="happy">欢快</Option>
                <Option value="angry">生气</Option>
                <Option value="sad">悲伤</Option>
                <Option value="fear">恐惧</Option>
                <Option value="surprise">惊讶</Option>
                <Option value="calm">平静</Option>
                <Option value="excited">激动</Option>
              </Select>
            </div>
            {renderSliderRow('情绪强度', emotionIntensity, '%', (v: any) => setEmotionIntensity(v), 0, 100, 5)}
          </div>
        </>
      )}
    </div>
  );

  // ─── Render: add/edit form panel ───

  const renderFormPanel = () => (
    <Card className="add-character-panel">
      <Title heading={5}>{editingId ? '编辑角色' : '新建角色'}</Title>
      <div className="flex-col gap-14">
        <div className="import-field">
          <Text type="secondary" className="fs-11">角色名</Text>
          <Input value={name} onChange={setName} placeholder="如：林北、小红..." />
        </div>
        <div className="import-field">
          <Text type="secondary" className="fs-11">外貌/性格描述</Text>
          <TextArea value={desc} onChange={setDesc} placeholder="用于 AI 生图时的外貌/服装/气质描述..." rows={3} />
        </div>
        <div className="char-form-row">
          <div className="char-field">
            <Text type="secondary" className="fs-11 mb-4 block">分类</Text>
            <Select value={category} onChange={setCategory} style={{ width: '100%' }}>
              {categories.map(c => <Option key={c} value={c}>{c}</Option>)}
            </Select>
          </div>
          <div className="char-field">
            <Text type="secondary" className="fs-11 mb-4 block">主题色</Text>
            <div className="flex-row gap-8 flex-start">
              <input
                type="color" value={color} onChange={e => setColor(e.target.value)}
                style={{ width: 36, height: 32, border: 'none', borderRadius: 6, cursor: 'pointer', padding: 0, background: 'transparent' }}
              />
              <Text type="secondary" className="fs-11">{color}</Text>
            </div>
          </div>
        </div>
      </div>

      {renderVoiceSettings()}

      {/* ─── AI 生成角色形象 ─── */}
      <div className="mt-14 mb-14">
        <Text type="secondary" className="fs-11 block mb-6" style={{ textTransform: 'uppercase', letterSpacing: 1 }}>
          AI 角色形象生成
        </Text>
        <Button
          type="primary" long icon={<IconGenerate />}
          loading={generatingImage}
          disabled={generatingImage || !desc.trim()}
          onClick={async () => {
            if (!desc.trim()) return;
            setGeneratingImage(true);
            try {
              // 用角色描述 + 性别控制生成形象
              const genderHint = category === '男主' || category === '主角' ? '1boy, male, ' : 
                                 category === '女主' || category === '女主' ? '1girl, female, ' : 
                                 category === '萌娃' ? 'child, ' : '';
              const prompt = `${genderHint}${desc.trim()}, anime style, character design, full body, clean background, high quality, detailed`;
              const negPrompt = 'nsfw, low quality, blurred, text, watermark, multiple characters';
              
              const result = await invoke<string>('sd_generate', {
                prompt,
                negativePrompt: negPrompt,
                steps: null, width: null, height: null,
                cfgScale: null, seed: -1, asyncMode: false,
                styleName: null,
              });
              const parsed = JSON.parse(result);
              if (parsed.images?.[0]) {
                const dataUrl = `data:image/png;base64,${parsed.images[0]}`;
                setGeneratedImage(dataUrl);
                Message.success('角色形象已生成');
                // 自动保存到数据库
                invoke('save_generated_image', {
                  prompt,
                  imageData: parsed.images[0],
                  taskId: null,
                  paramsJson: JSON.stringify({ type: 'character_generation', character: name }),
                }).catch(() => {});
              } else {
                Message.error(parsed.error || '生成失败');
              }
            } catch (e: any) {
              Message.error('生成失败: ' + String(e).slice(0, 60));
            }
            setGeneratingImage(false);
          }}
          style={{ height: 36, fontSize: 13, marginBottom: 8 }}
        >
          {generatingImage ? '生成中...' : '生成角色形象'}
        </Button>

        {/* 图片预览 */}
        {(generatedImage || characterPreview) && (
          <div style={{
            borderRadius: 10, overflow: 'hidden',
            border: '2px solid var(--color-primary)',
            maxWidth: '100%', maxHeight: 300, 
            display: 'flex', justifyContent: 'center',
          }}>
            <img
              src={generatedImage || characterPreview || ''}
              alt="角色形象"
              style={{ maxWidth: '100%', maxHeight: 300, objectFit: 'contain' }}
            />
          </div>
        )}
        {characterPreview && !generatedImage && (
          <Text type="secondary" className="fs-10 block mt-4">现有角色图片（重新生成将替换）</Text>
        )}
      </div>

      <div className="import-actions mt-14">
        <Button type="primary" onClick={save} disabled={!name.trim() || !desc.trim()}>
          {editingId ? '保存' : '添加'}
        </Button>
        <Button onClick={resetForm}>取消</Button>
      </div>
    </Card>
  );

  // ─── Columns ───

  const columns = [
    {
      title: '',
      dataIndex: 'color',
      width: 40,
      render: renderColorIcon,
    },
    { title: '角色名', dataIndex: 'name', render: (v: string) => <Text bold>{v}</Text> },
    {
      title: '分类', dataIndex: 'category',
      render: (v: string) => <Tag color="arcoblue" className="fs-10">{v}</Tag>,
    },
    {
      title: '外貌描述', dataIndex: 'description',
      render: (v: string) => (
        <Text type="secondary" className="desc-cell">
          {v?.slice(0, 60)}{v?.length > 60 ? '...' : ''}
        </Text>
      ),
    },
    {
      title: '配音', dataIndex: 'voice',
      render: (v: string) => v
        ? <Tag color="green" className="fs-10">{voiceLabel(v)}</Tag>
        : <Text type="secondary">—</Text>,
    },
    {
      title: '操作', width: 130,
      render: (_: any, c: any) => (
        <div className="table-actions">
          {c.voice && (
            <Button type="text" size="mini" icon={<IconSound />} title="试音" onClick={() => quickPreview(c)} />
          )}
          <Button type="text" size="mini" icon={<IconEdit />} title="编辑" onClick={() => openEdit(c)} />
          <Button
            type="text" size="mini" icon={<IconDelete />} title="删除" onClick={() => deleteCharacter(c.id)}
            style={{ color: 'var(--color-danger)' }}
          />
        </div>
      ),
    },
  ];

  // ─── Render: main ───

  return (
    <div className="view characters-view">
      <div className="characters-header">
        <Title heading={3} className="m-0">角色管理</Title>
        <Button type="primary" icon={<IconPlus />} onClick={() => setShowAdd(true)}>
          添加角色
        </Button>
      </div>

      {showAdd && renderFormPanel()}

      <Card className="characters-table-wrap">
        {loading ? (
          <SkeletonLoader type="list" count={5} />
        ) : (
        <Table
          columns={columns}
          data={characters}
          rowKey="id"
          pagination={false}
          border={false}
          noDataElement={<Empty description="暂无角色，点击添加角色创建" />}
        />
        )}
      </Card>
    </div>
  );
}
