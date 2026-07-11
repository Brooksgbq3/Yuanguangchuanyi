/**
 * CreateView — AI 图片创作
 *
 * 支持文生图 + 图生图（参考图上传）
 * 异步任务驱动：提交后立即返回，后台轮询，UI 不卡顿。
 */
import { useState, useCallback, useRef, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { Card, Typography, Button, Input, Select, Tag, Message, Upload, Divider } from '@arco-design/web-react';
import { IconEdit, IconDownload, IconImage } from '@arco-design/web-react/icon';

const { Title, Text } = Typography;
const TextArea = Input.TextArea;

interface ImageResult {
  url: string;
  model: string;
  device?: string;
}

interface StylePreset {
  name: string;
  description: string | null;
  model: string;
  version: string;
  style_prompt: string;
  mj_command: string;
  preview_image: string | null;
  max_concurrent: number;
  fetch_interval: number;
}

export default function CreateView() {
  const [prompt, setPrompt] = useState('');
  const [negPrompt, setNegPrompt] = useState('');
  const [model, setModel] = useState('local_sd');
  const [selectedStyle, setSelectedStyle] = useState<string | undefined>(undefined);
  const [stylePresets, setStylePresets] = useState<StylePreset[]>([]);
  const [queueLoading, setQueueLoading] = useState(false);
  const [images, setImages] = useState<ImageResult[]>([]);
  const [elapsed, setElapsed] = useState(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // 加载风格预设列表
  useEffect(() => {
    invoke<StylePreset[]>('list_style_presets').then(setStylePresets).catch(() => {});
  }, []);

  // 当模型改变时，如果当前选择的风格不兼容，清除
  useEffect(() => {
    if (model !== 'midjourney' && model !== 'mj' && model !== 'local_sd') {
      setSelectedStyle(undefined);
    }
  }, [model]);

  // ─── 图生图状态 ───
  const [img2imgMode, setImg2imgMode] = useState(false);
  const [refImage, setRefImage] = useState<string | null>(null); // base64 data URL
  const [strength, setStrength] = useState(0.8); // 图生图强度

  // 选择参考图
  const pickRefImage = async () => {
    try {
      const selected = await open({
        multiple: false,
        title: '选择参考图片',
        filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
      });
      if (!selected) return;

      // 用 Rust 命令读取文件并转 base64
      const b64 = await invoke<string>('read_image_as_base64', { path: selected });
      setRefImage(b64);
    } catch (e) {
      Message.error('读取图片失败: ' + String(e).slice(0, 60));
    }
  };

  const clearRefImage = () => {
    setRefImage(null);
    setImg2imgMode(false);
  };

  // 开始生成
  const startGenerate = useCallback(async () => {
    if (!prompt.trim()) return;
    setQueueLoading(true);
    setElapsed(0);
    const t0 = Date.now();
    timerRef.current = setInterval(() => setElapsed(Math.floor((Date.now() - t0) / 1000)), 1000);
    try {
      if (img2imgMode && refImage) {
        // ─── 图生图模式（走 generate_image，传 reference_image）───
        const result = await invoke<string>('generate_image', {
          prompt: prompt.trim(),
          negativePrompt: negPrompt.trim() || null,
          model,
          style: null,
          width: null,
          height: null,
          count: 1,
          referenceImage: refImage,
          extraParams: { strength: String(strength) },
        });
        try {
          const parsed = JSON.parse(result);
          if (parsed.images?.[0]) {
            // 远端 API 返回的是 URL
            setImages(prev => [{ url: parsed.images[0], model, device: 'API' }, ...prev]);
          } else {
            Message.error(parsed.error || '生成失败');
          }
        } catch {
          Message.error(result || '生成失败');
        }
      } else {
        // ─── 文生图模式 ───
        const result = await invoke<string>('sd_generate', {
          prompt: prompt.trim(),
          negativePrompt: negPrompt.trim() || null,
          steps: null,
          width: null,
          height: null,
          cfgScale: null,
          seed: -1,
          asyncMode: false,
          styleName: selectedStyle || null,
        });
        try {
          const parsed = JSON.parse(result);
          if (parsed.images?.[0]) {
            setImages(prev => [{ url: `data:image/png;base64,${parsed.images[0]}`, model }, ...prev]);
          } else {
            Message.error(parsed.error || '生成失败');
          }
        } catch {
          Message.error(result || '生成失败');
        }
      }
    } catch (e: any) {
      Message.error(String(e));
    } finally {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      setQueueLoading(false);
      invoke<{ status: string }>('sd_server_status_quick').then(st => {
        if (st && st.status !== 'running') {
          Message.warning('SD 服务状态异常，请检查服务端');
        }
      }).catch(() => {});
    }
  }, [prompt, negPrompt, model, img2imgMode, refImage, strength]);

  // 下载图片 — 通过 Rust 后端保存到本地
  const downloadImage = async (url: string, index: number) => {
    try {
      const { save } = await import('@tauri-apps/plugin-dialog');
      const selected = await save({
        defaultPath: `ygcy_${index + 1}.png`,
        filters: [{ name: 'PNG 图片', extensions: ['png'] }]
      });
      if (!selected) return;

      // 从 data URL 提取 base64 数据
      const b64 = url.includes('base64,') ? url.split('base64,')[1] : url;
      await invoke('save_base64_file', { path: selected, data: b64 });
    } catch (e: any) {
      Message.error('保存失败: ' + String(e).slice(0, 60));
    }
  };

  // 查看大图（点击放大）
  const openViewer = (url: string) => {
    // 如果 window 上有 __openImageViewer 就用它，否则新窗口
    if ((window as any).__openImageViewer) {
      (window as any).__openImageViewer(url);
    } else {
      window.open(url, '_blank');
    }
  };

  return (
    <div className="view create-view">
      <div className="create-header">
        <Title heading={3} className="m-0">AI 图片创作</Title>
        <div className="flex-start gap-6">
          {queueLoading && <Tag color="orange" className="fs-11">生成中...</Tag>}
          {img2imgMode && <Tag color="purple" className="fs-11">图生图</Tag>}
          <Tag color="arcoblue" className="fs-11">{model === 'local_sd' ? '本地 SD' : `☁️ ${model}`}</Tag>
        </div>
      </div>
      <div className="create-body">
        <div className="create-sidebar">
          <Card bodyStyle={{ padding: '16px 18px' }} style={{ borderRadius: 10 }}>
            {/* 模式切换 */}
            <div className="mb-16">
              <div className="flex-start gap-8 mb-8">
                <Button
                  type={!img2imgMode ? 'primary' : 'secondary'}
                  size="small"
                  onClick={() => setImg2imgMode(false)}
                >文生图</Button>
                <Button
                  type={img2imgMode ? 'primary' : 'secondary'}
                  size="small"
                  onClick={() => setImg2imgMode(true)}
                >图生图</Button>
              </div>
            </div>

            {/* 图生图参考图 */}
            {img2imgMode && (
              <div className="mb-16">
                <Text type="secondary" className="fs-11 block mb-6">参考图片</Text>
                {refImage ? (
                  <div className="ref-image-preview" style={{
                    position: 'relative',
                    borderRadius: 8, overflow: 'hidden',
                    border: '1px solid var(--color-border)',
                  }}>
                    <img src={refImage} alt="参考图" style={{ width: '100%', maxHeight: 150, objectFit: 'cover' }} />
                    <Button
                      type="text" size="mini"
                      onClick={clearRefImage}
                      style={{ position: 'absolute', top: 4, right: 4, color: 'var(--color-danger)' }}
                    >✕</Button>
                  </div>
                ) : (
                  <Button long size="small" icon={<IconImage />} onClick={pickRefImage}>
                    选择图片
                  </Button>
                )}
                <div className="mt-6">
                  <Text type="secondary" className="fs-11 block mb-4">影响强度: {strength.toFixed(2)}</Text>
                  <input
                    type="range" min="0.1" max="1.0" step="0.05"
                    value={strength}
                    onChange={e => setStrength(parseFloat(e.target.value))}
                    style={{ width: '100%' }}
                  />
                  <div className="flex-between">
                    <Text type="secondary" className="fs-10">保留原图</Text>
                    <Text type="secondary" className="fs-10">完全重绘</Text>
                  </div>
                </div>
              </div>
            )}

            <Divider style={{ margin: '12px 0' }} />

            {/* 提示词 */}
            <div className="mb-16">
              <Text type="secondary" className="fs-11 block mb-6" style={{ textTransform: 'uppercase', letterSpacing: 1 }}>
                提示词
              </Text>
              <TextArea placeholder="描述你想要生成的画面..." value={prompt}
                onChange={(v: string) => setPrompt(v)} rows={4} style={{ resize: 'vertical' }} />
            </div>
            {/* 负面提示词 */}
            <div className="mb-16">
              <Text type="secondary" className="fs-11 block mb-6" style={{ textTransform: 'uppercase', letterSpacing: 1 }}>
                负面提示词
              </Text>
              <TextArea placeholder="不希望出现的内容..." value={negPrompt}
                onChange={(v: string) => setNegPrompt(v)} rows={2} style={{ resize: 'vertical' }} />
            </div>
            {/* 模型选择 */}
            <div className="mb-16">
              <Text type="secondary" className="fs-11 block mb-6">模型</Text>
              <Select value={model} onChange={setModel} style={{ width: '100%' }}>
                <Select.Option value="local_sd">本地 SD</Select.Option>
                <Select.Option value="jimeng">即梦</Select.Option>
                <Select.Option value="midjourney">Midjourney</Select.Option>
                <Select.Option value="flux">Flux</Select.Option>
                <Select.Option value="dalle">DALL-E 3</Select.Option>
              </Select>
            </div>

            {/* 风格选择（所有模型均可选，自动过滤适配的风格） */}
            {(model === 'midjourney' || model === 'mj' || model === 'local_sd') && (
              <div className="mb-16">
                <Text type="secondary" className="fs-11 block mb-6">风格预设</Text>
                <Select
                  value={selectedStyle}
                  onChange={setSelectedStyle}
                  style={{ width: '100%' }}
                  placeholder="选择风格后自动优化提示词"
                  allowClear
                >
                  {stylePresets.filter(p => {
                    if (model === 'local_sd') return p.model === 'sd' || p.name.startsWith('AnythingV5');
                    return true; // MJ 模型显示所有
                  }).map(p => (
                    <Select.Option key={p.name} value={p.name}>{p.name}</Select.Option>
                  ))}
                </Select>
              </div>
            )}

            {/* ─── 文字格式化/改写 ─── */}
            <TextToolSection prompt={prompt} setPrompt={setPrompt} />

            {/* 生图按钮 */}
            <Button type="primary" long size="large" icon={<IconEdit />}
              onClick={startGenerate}
              disabled={queueLoading || !prompt.trim()}
              loading={queueLoading}
              style={{ height: 42, fontSize: 15 }}>
              {queueLoading ? '生成中...' : img2imgMode ? '图生图' : '开始生成'}
            </Button>
            {queueLoading && <div className="text-center mt-8"><Tag color="arcoblue" className="fs-11">⏱ {elapsed}秒</Tag></div>}
          </Card>
        </div>

        {/* 结果区 */}
        <div className="create-main scroll-y">
          <div className="result-header">
            <Text type="secondary" className="fs-12">生成结果</Text>
            {images.length > 0 && <Tag color="arcoblue" className="fs-11">{images.length} 张</Tag>}
          </div>
          <div className="image-grid">
            {images.length === 0 && !queueLoading && (
              <p className="empty-hint">输入提示词并点击生成</p>
            )}
            {images.map((img, i) => (
              <Card key={i} className="image-card" hoverable bodyStyle={{ padding: 0 }}>
                <img
                  src={img.url}
                  alt={`#${i + 1}`}
                  className="image-preview"
                  style={{ cursor: 'pointer' }}
                  onClick={() => openViewer(img.url)}
                />
                <div className="image-info">
                  <Text type="secondary" className="fs-11"># {i + 1}</Text>
                  <div className="flex-start gap-4">
                    <Tag color="arcoblue" className="fs-10">{img.model}</Tag>
                    {img.device && <Tag color="green" className="fs-10">{img.device}</Tag>}
                    <Button type="text" size="mini" icon={<IconDownload />}
                      onClick={() => downloadImage(img.url, i)}
                    />
                  </div>
                </div>
              </Card>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── 文字工具子组件 ────────────────────────────────────────────
function TextToolSection({ prompt, setPrompt }: { prompt: string; setPrompt: (v: string) => void }) {
  const { Title, Text } = Typography;
  const TextArea = Input.TextArea;
  const [showRewrite, setShowRewrite] = useState(false);
  const [rewriteInput, setRewriteInput] = useState('');
  const [rewriteStyle, setRewriteStyle] = useState('polish');
  const [rewriteResult, setRewriteResult] = useState('');
  const [rewriting, setRewriting] = useState(false);
  const [imitationMode, setImitationMode] = useState(false);
  const [imitationInput, setImitationInput] = useState('');
  const [imitationStyle, setImitationStyle] = useState('现代都市');
  const [imitationResult, setImitationResult] = useState('');
  const [imitating, setImitating] = useState(false);

  // 润色提示词（直接改 prompt）
  const formatPrompt = async () => {
    if (!prompt.trim()) return;
    try {
      const keys = await invoke<Array<[string, string]>>('list_api_keys');
      const apiKey = keys.find(([p]) => p === 'deepseek')?.[1] || '';
      if (!apiKey) { Message.warning('请先在设置中配置 DeepSeek API Key'); return; }

      const r = await invoke<string>('smart_storyboard', {
        apiKey,
        content: `润色以下英文提示词，使其更适合AI生图，保持原意但更丰富：\n${prompt.slice(0, 2000)}`,
      });
      const cleaned = r.replace(/^```(?:json)?\s*|```$/g, '').trim();
      if (cleaned) {
        setPrompt(cleaned);
        Message.success('提示词已润色');
      }
    } catch (e: any) { Message.error('润色失败: ' + String(e).slice(0, 60)); }
  };

  // 精简提示词
  const summarizePrompt = async () => {
    if (!prompt.trim()) return;
    try {
      const keys = await invoke<Array<[string, string]>>('list_api_keys');
      const apiKey = keys.find(([p]) => p === 'deepseek')?.[1] || '';
      if (!apiKey) { Message.warning('请先在设置中配置 DeepSeek API Key'); return; }

      const r = await invoke<string>('smart_storyboard', {
        apiKey,
        content: `精简以下提示词，保留核心要素，用更简洁的英文表达：\n${prompt.slice(0, 2000)}`,
      });
      const cleaned = r.replace(/^```(?:json)?\s*|```$/g, '').trim();
      if (cleaned) {
        setPrompt(cleaned);
        Message.success('提示词已精简');
      }
    } catch (e: any) { Message.error('精简失败: ' + String(e).slice(0, 60)); }
  };

  // 仿写: 用户提供范文，AI 模仿风格写新内容
  const handleImitation = async () => {
    if (!imitationInput.trim()) return;
    setImitating(true);
    try {
      const keys = await invoke<Array<[string, string]>>('list_api_keys');
      const apiKey = keys.find(([p]) => p === 'deepseek')?.[1] || '';
      if (!apiKey) { Message.warning('请先配置 DeepSeek API Key'); setImitating(false); return; }

      const instruction = `你是一位擅长模仿文风的作家。请仔细分析下面范文的写作风格（包括句式结构、用词习惯、语气口吻、修辞手法等），然后以完全相同的风格，围绕"${imitationStyle}"这个主题创作一段新的文本。只输出仿写内容，不要解释。\n\n范文：\n${imitationInput.slice(0, 3000)}`;

      const r = await invoke<string>('smart_storyboard', {
        apiKey,
        content: instruction,
      });
      const cleaned = r.replace(/^```(?:text)?\s*|```$/g, '').trim();
      setImitationResult(cleaned || '仿写失败');
    } catch (e: any) {
      setImitationResult('仿写失败: ' + String(e).slice(0, 40));
    }
    setImitating(false);
  };

  // 改写/仿写
  const handleRewrite = async () => {
    if (!rewriteInput.trim()) return;
    setRewriting(true);
    try {
      const keys = await invoke<Array<[string, string]>>('list_api_keys');
      const apiKey = keys.find(([p]) => p === 'deepseek')?.[1] || '';
      if (!apiKey) { Message.warning('请先配置 DeepSeek API Key'); setRewriting(false); return; }

      const styleMap: Record<string, string> = {
        polish: '润色以下文本，使其更流畅优美',
        concise: '精简以下文本，保留核心信息',
        expand: '扩写以下文本，丰富细节',
        formal: '将以下文本改写为正式书面语',
        casual: '将以下文本改写为口语化表达',
      };
      const instruction = styleMap[rewriteStyle] || styleMap.polish;

      const r = await invoke<string>('smart_storyboard', {
        apiKey,
        content: `${instruction}：\n${rewriteInput.slice(0, 2000)}`,
      });
      const cleaned = r.replace(/^```(?:json)?\s*|```$/g, '').trim();
      setRewriteResult(cleaned || '改写失败');
    } catch (e: any) {
      setRewriteResult('改写失败: ' + String(e).slice(0, 40));
    }
    setRewriting(false);
  };

  return (
    <div className="mb-16">
      <Text type="secondary" className="fs-11 block mb-6" style={{ textTransform: 'uppercase', letterSpacing: 1 }}>
        文字工具
      </Text>
      <div className="flex-row gap-6">
        <Button size="mini" onClick={formatPrompt} disabled={!prompt.trim()} style={{ fontSize: 11 }}>
          润色提示词
        </Button>
        <Button size="mini" onClick={summarizePrompt} disabled={!prompt.trim()} style={{ fontSize: 11 }}>
          精简
        </Button>
      </div>
      <div className="mt-6">
        <Button size="mini" long onClick={() => setShowRewrite(!showRewrite)} style={{ fontSize: 11 }}>
          改写/仿写句子
        </Button>
      </div>
      {showRewrite && (
        <div className="flex-col gap-6 mt-6">
          <div className="flex-start gap-6 mb-4">
            <Button size="mini" type={!imitationMode ? 'primary' : 'secondary'}
              onClick={() => setImitationMode(false)} style={{ fontSize: 11 }}>
              改写
            </Button>
            <Button size="mini" type={imitationMode ? 'primary' : 'secondary'}
              onClick={() => setImitationMode(true)} style={{ fontSize: 11 }}>
              仿写
            </Button>
          </div>
          {imitationMode ? (
            <>
              <TextArea
                placeholder="输入范文，AI 将模仿其风格写新内容..."
                value={imitationInput}
                onChange={(v: string) => setImitationInput(v)}
                rows={3}
                style={{ resize: 'vertical', fontSize: 12 }}
              />
              <div className="flex-start gap-6">
                <Input
                  placeholder="输入创作主题..."
                  value={imitationStyle}
                  onChange={(v: string) => setImitationStyle(v)}
                  size="mini"
                  style={{ width: 120, fontSize: 11 }}
                />
                <Button size="mini" type="primary" onClick={handleImitation} loading={imitating}>
                  仿写
                </Button>
              </div>
              {imitationResult && (
                <div style={{
                  padding: 8, borderRadius: 6,
                  background: 'var(--color-bg-2)', fontSize: 12,
                  border: '1px solid var(--color-border)',
                }}>
                  <Text className="fs-11">{imitationResult}</Text>
                  <Button type="text" size="mini" className="mt-4"
                    onClick={() => { setPrompt(prompt + '\n' + imitationResult); setImitationResult(''); }}
                  >追加到提示词</Button>
                </div>
              )}
            </>
          ) : (
            <>
              <TextArea
                placeholder="输入需要改写/润色的中文文本..."
                value={rewriteInput}
                onChange={(v: string) => setRewriteInput(v)}
                rows={3}
                style={{ resize: 'vertical', fontSize: 12 }}
              />
              <div className="flex-start gap-6">
                <Select value={rewriteStyle} onChange={setRewriteStyle} style={{ width: 100 }} size="mini">
                  <Select.Option value="polish">润色</Select.Option>
                  <Select.Option value="concise">精简</Select.Option>
                  <Select.Option value="expand">扩写</Select.Option>
                  <Select.Option value="formal">正式</Select.Option>
                  <Select.Option value="casual">口语化</Select.Option>
                </Select>
                <Button size="mini" type="primary" onClick={handleRewrite} loading={rewriting}>改写</Button>
              </div>
              {rewriteResult && (
                <div style={{
                  padding: 8, borderRadius: 6,
                  background: 'var(--color-bg-2)', fontSize: 12,
                  border: '1px solid var(--color-border)',
                }}>
                  <Text className="fs-11">{rewriteResult}</Text>
                  <Button type="text" size="mini" className="mt-4"
                    onClick={() => { setPrompt(prompt + rewriteResult); setRewriteResult(''); }}
                  >追加到提示词</Button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
