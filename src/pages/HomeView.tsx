import { useState, useEffect, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Typography, Button, Card } from '@arco-design/web-react';
import {
  IconPlus, IconEdit, IconFolder,
  IconBook, IconCamera, IconFile, IconUser, IconDelete, IconStorage, IconSettings, IconPalette,
  IconCommand, IconScissor,
} from '@arco-design/web-react/icon';

const { Title, Paragraph } = Typography;

interface HomeViewProps {
  onNavigate: (v: string) => void;
}

const tutorialSteps = [
  { key: 'create', icon: IconEdit, title: '快速生图', desc: '输入提示词，选择模型和风格，一键生成 AI 图片。支持文生图和图生图模式。' },
  { key: 'story', icon: IconBook, title: '项目管理', desc: '创建或导入小说/字幕工程，管理你的所有创作项目。支持拖拽导入文本文件。' },
  { key: 'storyboard', icon: IconCamera, title: '智能分镜', desc: 'AI 自动分析故事内容，拆分场景生成分镜表。支持手动编辑和批量操作。' },
  { key: 'characters', icon: IconUser, title: '角色管理', desc: '管理故事角色信息，为每个角色设置配音音色，支持 TTS 试听。' },
  { key: 'export', icon: IconFile, title: '导出剪映', desc: '将完成的分镜和图片导出为剪映草稿格式，直接导入剪映进行视频编辑。' },
  { key: 'videosplit', icon: IconScissor, title: '视频分割', desc: '上传视频自动检测场景切换点，按片段分割，方便后续处理。' },
  { key: 'styles', icon: IconPalette, title: '风格预设', desc: '管理和应用 AI 生图风格预设，一键切换不同画风。' },
  { key: 'batch', icon: IconStorage, title: '批量处理', desc: '从文件逐行读取 prompt 批量生图，高效产出大量素材。' },
  { key: 'dashboard', icon: IconCommand, title: '仪表盘', desc: '系统概览监控面板，查看服务状态、生成统计和系统资源使用情况。' },
  { key: 'trash', icon: IconDelete, title: '回收站', desc: '管理已删除的项目和图片，支持恢复或永久删除。7 天自动清理。' },
];

export default function HomeView({ onNavigate }: HomeViewProps) {
  const [hasDir, setHasDir] = useState(false);
  const [visible, setVisible] = useState(false);

  const checkDir = useCallback(async () => {
    try {
      const dir = await invoke<string>('get_projects_dir');
      setHasDir(!!dir && dir.trim().length > 0);
    } catch (e) {
      setHasDir(false);
    }
  }, []);

  useEffect(() => { checkDir(); }, [checkDir]);

  useEffect(() => {
    const t = setTimeout(() => setVisible(true), 30);
    return () => clearTimeout(t);
  }, []);

  return (
    <div className="view" style={{
      position: 'relative',
      flex: 1,
      display: 'flex',
      flexDirection: 'column',
    }}>
      {/* 英雄区 */}
      <div className="home-hero" style={{
        textAlign: 'center',
        padding: '32px 0 20px',
        opacity: visible ? 1 : 0,
        transform: visible ? 'translateY(0)' : 'translateY(20px)',
        transition: 'opacity 0.3s cubic-bezier(.4,0,.2,1), transform 0.3s cubic-bezier(.4,0,.2,1)',
      }}>
        <div style={{
          fontSize: 36, marginBottom: 8,
          background: 'linear-gradient(135deg, #7c6ff0, #a29bfe, #7c6ff0)',
          backgroundSize: '200% 200%',
          WebkitBackgroundClip: 'text',
          WebkitTextFillColor: 'transparent',
          backgroundClip: 'text',
          animation: 'gradientShift 4s ease infinite',
        }}>
          ✦
        </div>
        <Title heading={2} style={{
          margin: 0, fontSize: 26, fontWeight: 700,
          background: 'linear-gradient(135deg, #e8e8ee, #a29bfe)',
          WebkitBackgroundClip: 'text',
          WebkitTextFillColor: 'transparent',
          backgroundClip: 'text',
        }}>
          愿光传意
        </Title>
        <Paragraph style={{
          color: 'var(--color-text-3)', fontSize: 13,
          marginBottom: 16, marginTop: 4, maxWidth: 500,
          marginLeft: 'auto', marginRight: 'auto',
        }}>
          AI 驱动的二次元漫画创作工具 — 导入原文或字幕，AI 智能分镜，导出剪映草稿
        </Paragraph>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
          {hasDir ? (
            <Button type="primary" size="large" icon={<IconPlus />} onClick={() => onNavigate('story')}
              style={{ height: 40, fontSize: 14, padding: '0 28px', borderRadius: 10 }}>
              导入工程
            </Button>
          ) : (
            <Button type="primary" size="large" icon={<IconFolder />} onClick={() => onNavigate('settings')}
              style={{ height: 40, fontSize: 14, padding: '0 28px', borderRadius: 10 }}>
              设置工程目录
            </Button>
          )}
          <Button size="large" icon={<IconEdit />} onClick={() => onNavigate('create')}
            style={{ height: 40, fontSize: 14, padding: '0 24px', borderRadius: 10 }}>
            快速生图
          </Button>
        </div>
      </div>

      {/* 功能引导卡片网格 */}
      <div style={{
        flex: 1, overflowY: 'auto', padding: '0 28px 24px',
        opacity: visible ? 1 : 0,
        transform: visible ? 'translateY(0)' : 'translateY(20px)',
        transition: 'opacity 0.4s cubic-bezier(.4,0,.2,1) 0.15s, transform 0.4s cubic-bezier(.4,0,.2,1) 0.15s',
      }}>
        <div className="feature-grid">
          {tutorialSteps.map(step => {
            const IconComp = step.icon;
            return (
              <Card
                key={step.key}
                className="feature-card"
                hoverable
                onClick={() => onNavigate(step.key)}
                style={{ cursor: 'pointer' }}
              >
                <div className="feature-icon"><IconComp /></div>
                <div className="feature-title">{step.title}</div>
                <div className="feature-desc">{step.desc}</div>
              </Card>
            );
          })}
        </div>
      </div>

      <style>{`
        @keyframes gradientShift {
          0%, 100% { background-position: 0% 50%; }
          50% { background-position: 100% 50%; }
        }
      `}</style>
    </div>
  );
}
