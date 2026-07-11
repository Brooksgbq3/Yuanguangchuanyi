import { useState, useEffect, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Card, Typography, Button, Input, Select, Tag, Message, Modal, Form, Divider, Tooltip, Empty, Space } from '@arco-design/web-react';
import { IconDelete, IconEdit, IconPlus, IconCheck, IconClose } from '@arco-design/web-react/icon';

const { Title, Text } = Typography;
const TextArea = Input.TextArea;
const FormItem = Form.Item;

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

export default function StylePresetsView() {
  const [presets, setPresets] = useState<StylePreset[]>([]);
  const [loading, setLoading] = useState(false);
  const [modalVisible, setModalVisible] = useState(false);
  const [editName, setEditName] = useState('');
  const [editData, setEditData] = useState<Record<string, string>>({});

  const loadPresets = useCallback(async () => {
    setLoading(true);
    try {
      const result = await invoke<StylePreset[]>('list_style_presets');
      setPresets(result);
    } catch (e: any) {
      Message.error('加载风格预设失败: ' + String(e).slice(0, 60));
    }
    setLoading(false);
  }, []);

  useEffect(() => { loadPresets(); }, [loadPresets]);

  // 将预设转为保存用的 JSON 对象（匹配 mj_suffixes.json 格式）
  const presetToSuffixEntry = (p: StylePreset): Record<string, any> => {
    const entry: Record<string, any> = {};
    if (p.version) entry['版本'] = p.version;
    if (p.style_prompt) entry['风格提示词'] = p.style_prompt;
    if (p.mj_command) entry['MJ指令'] = p.mj_command;
    entry['绘图模型'] = p.model || 'midjourney';
    entry['生图模式'] = '普通模式';
    entry['最大任务并行数'] = p.max_concurrent || 3;
    entry['抓取频率'] = p.fetch_interval || 20;
    entry['图片路径'] = p.preview_image || '';
    return entry;
  };

  // 新建 / 编辑
  const openCreate = () => {
    setEditName('');
    setEditData({
      name: '',
      model: 'midjourney',
      version: 'niji 6',
      style_prompt: '',
      mj_command: '',
      preview_image: '',
      max_concurrent: '3',
      fetch_interval: '20',
    });
    setModalVisible(true);
  };

  const openEdit = (p: StylePreset) => {
    setEditName(p.name);
    setEditData({
      name: p.name,
      model: p.model,
      version: p.version,
      style_prompt: p.style_prompt,
      mj_command: p.mj_command,
      preview_image: p.preview_image || '',
      max_concurrent: String(p.max_concurrent),
      fetch_interval: String(p.fetch_interval),
    });
    setModalVisible(true);
  };

  const handleSave = async () => {
    const name = editData.name.trim();
    if (!name) { Message.warning('请输入风格名称'); return; }

    const presetObj: Record<string, any> = {
      '版本': editData.version || 'niji 6',
      '风格提示词': editData.style_prompt || '',
      'MJ指令': editData.mj_command || '',
      '绘图模型': editData.model || 'midjourney',
      '生图模式': '普通模式',
      '最大任务并行数': parseInt(editData.max_concurrent || '3'),
      '抓取频率': parseInt(editData.fetch_interval || '20'),
      '图片路径': editData.preview_image || '',
    };

    try {
      await invoke('save_style_preset', { name, presetJson: JSON.stringify(presetObj) });
      Message.success('保存成功');
      setModalVisible(false);
      loadPresets();
    } catch (e: any) {
      Message.error('保存失败: ' + String(e).slice(0, 60));
    }
  };

  const handleDelete = async (name: string) => {
    Modal.confirm({
      title: '确认删除',
      content: `确定要删除风格预设「${name}」吗？`,
      okText: '删除',
      cancelText: '取消',
      okButtonProps: { status: 'danger' },
      onOk: async () => {
        try {
          await invoke('delete_style_preset', { name });
          Message.success('已删除');
          loadPresets();
        } catch (e: any) {
          Message.error('删除失败: ' + String(e).slice(0, 60));
        }
      },
    });
  };

  // 应用风格到剪贴板（格式：风格提示词 + MJ指令）
  const handleApply = (p: StylePreset) => {
    const parts: string[] = [];
    if (p.style_prompt) parts.push(p.style_prompt);
    if (p.mj_command) parts.push(p.mj_command);
    const text = parts.join(' ');
    if (text) {
      navigator.clipboard.writeText(text).then(() => {
        Message.success('风格提示词已复制到剪贴板');
      }).catch(() => {
        Message.info(text.slice(0, 100) + '...');
      });
    } else {
      Message.warning('该预设没有风格提示词');
    }
  };

  // 模型标签颜色
  const modelColor = (m: string) => {
    const map: Record<string, string> = {
      'midjourney': 'purple',
      'niji': 'purple',
      'sd': 'blue',
      'flux': 'orange',
      'comfyui': 'cyan',
      'bzu': 'green',
      'MJ中转': 'arcoblue',
      'ai': 'gold',
    };
    return map[m.toLowerCase()] || 'default';
  };

  return (
    <div className="view" style={{ padding: '24px 28px', height: '100%', display: 'flex', flexDirection: 'column' }}>
      <div className="flex-between mb-16">
        <Title heading={3} className="m-0" style={{ color: 'var(--color-text-1)' }}>LoRA 风格管理</Title>
        <Button type="primary" icon={<IconPlus />} onClick={openCreate}>
          新建风格
        </Button>
      </div>

      <div style={{ flex: 1, overflowY: 'auto' }}>
        {presets.length === 0 && !loading && (
          <div className="flex-center" style={{ height: 300 }}>
            <Empty description="暂无风格预设，点击上方按钮创建" />
          </div>
        )}

        <div className="style-preset-grid" style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))',
          gap: 16,
        }}>
          {presets.map(p => (
            <Card
              key={p.name}
              className="style-preset-card"
              hoverable
              style={{
                borderRadius: 10,
                background: 'var(--color-bg-2)',
                border: '1px solid var(--color-border)',
              }}
              bodyStyle={{ padding: '16px 18px' }}
            >
              <div className="flex-between mb-8">
                <Text bold style={{ fontSize: 15, color: 'var(--color-text-1)' }}>{p.name}</Text>
                <Space size={4}>
                  <Tooltip content="应用风格">
                    <Button type="text" size="mini" icon={<IconCheck />}
                      onClick={() => handleApply(p)}
                      style={{ color: 'var(--color-primary)' }}
                    />
                  </Tooltip>
                  <Tooltip content="编辑">
                    <Button type="text" size="mini" icon={<IconEdit />}
                      onClick={() => openEdit(p)}
                    />
                  </Tooltip>
                  <Tooltip content="删除">
                    <Button type="text" size="mini" icon={<IconDelete />}
                      onClick={() => handleDelete(p.name)}
                      style={{ color: 'var(--color-danger)' }}
                    />
                  </Tooltip>
                </Space>
              </div>

              {p.description && (
                <Text type="secondary" className="fs-11 block mb-6"
                  style={{ color: 'var(--color-text-3)' }}
                >
                  {p.description}
                </Text>
              )}

              <div className="flex-start gap-6 flex-wrap mb-6">
                <Tag color={modelColor(p.model)} className="fs-10">{p.model}</Tag>
                {p.version && <Tag className="fs-10">{p.version}</Tag>}
              </div>

              {p.style_prompt && (
                <div className="mb-4">
                  <Text type="secondary" className="fs-10 block" style={{ color: 'var(--color-text-3)' }}>
                    风格提示词
                  </Text>
                  <Text className="fs-11" style={{
                    color: 'var(--color-text-2)',
                    display: '-webkit-box',
                    WebkitLineClamp: 3,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                    lineHeight: '1.5',
                  }}>
                    {p.style_prompt}
                  </Text>
                </div>
              )}

              {p.mj_command && (
                <div>
                  <Text type="secondary" className="fs-10 block" style={{ color: 'var(--color-text-3)' }}>
                    MJ 指令
                  </Text>
                  <Text className="fs-10" style={{
                    color: 'var(--color-text-2)',
                    display: '-webkit-box',
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                    fontFamily: 'monospace',
                  }}>
                    {p.mj_command}
                  </Text>
                </div>
              )}
            </Card>
          ))}
        </div>
      </div>

      {/* 新建/编辑 弹窗 */}
      <Modal
        title={editName ? '编辑风格预设' : '新建风格预设'}
        visible={modalVisible}
        onOk={handleSave}
        onCancel={() => setModalVisible(false)}
        okText="保存"
        cancelText="取消"
        style={{ width: 520 }}
        autoFocus={false}
        mountOnEnter={false}
      >
        <Form layout="vertical" style={{ maxHeight: 400, overflowY: 'auto', paddingRight: 8 }}>
          <FormItem label="名称" required>
            <Input
              placeholder="风格名称"
              value={editData.name}
              onChange={v => setEditData(d => ({ ...d, name: v }))}
            />
          </FormItem>
          <FormItem label="绘图模型">
            <Select
              value={editData.model}
              onChange={v => setEditData(d => ({ ...d, model: v }))}
            >
              <Select.Option value="midjourney">Midjourney</Select.Option>
              <Select.Option value="niji">Niji</Select.Option>
              <Select.Option value="MJ中转">MJ 中转</Select.Option>
              <Select.Option value="bzu">BZU</Select.Option>
              <Select.Option value="sd">SD</Select.Option>
              <Select.Option value="flux">Flux</Select.Option>
              <Select.Option value="comfyui">ComfyUI</Select.Option>
              <Select.Option value="ai">AI</Select.Option>
            </Select>
          </FormItem>
          <FormItem label="版本">
            <Input
              placeholder="如: niji 6"
              value={editData.version}
              onChange={v => setEditData(d => ({ ...d, version: v }))}
            />
          </FormItem>
          <FormItem label="风格提示词">
            <TextArea
              placeholder="输入风格描述词..."
              rows={3}
              value={editData.style_prompt}
              onChange={v => setEditData(d => ({ ...d, style_prompt: v }))}
            />
          </FormItem>
          <FormItem label="MJ 指令">
            <TextArea
              placeholder="如: --ar 4:3 --style raw --sref ..."
              rows={2}
              value={editData.mj_command}
              onChange={v => setEditData(d => ({ ...d, mj_command: v }))}
            />
          </FormItem>
          <FormItem label="预览图片路径（可选）">
            <Input
              placeholder="图片路径或 URL"
              value={editData.preview_image}
              onChange={v => setEditData(d => ({ ...d, preview_image: v }))}
            />
          </FormItem>
          <div className="flex-start gap-16">
            <FormItem label="最大并行数">
              <Input
                type="number"
                style={{ width: 100 }}
                value={editData.max_concurrent}
                onChange={v => setEditData(d => ({ ...d, max_concurrent: v }))}
              />
            </FormItem>
            <FormItem label="抓取频率(秒)">
              <Input
                type="number"
                style={{ width: 100 }}
                value={editData.fetch_interval}
                onChange={v => setEditData(d => ({ ...d, fetch_interval: v }))}
              />
            </FormItem>
          </div>
        </Form>
      </Modal>
    </div>
  );
}
