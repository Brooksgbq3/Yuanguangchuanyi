import { useState, useEffect, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Typography, Button } from '@arco-design/web-react';
import { IconPlus, IconEdit, IconFolder } from '@arco-design/web-react/icon';

const { Title, Paragraph } = Typography;

interface HomeViewProps {
  onNavigate: (v: string) => void;
}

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

  // 进入页面时渐出动画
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
      justifyContent: 'center',
      alignItems: 'center',
      padding: '0 28px',
    }}>
      {/* 英雄区 — 垂直居中 */}
      <div className="home-hero" style={{
        textAlign: 'center',
        opacity: visible ? 1 : 0,
        transform: visible ? 'translateY(0)' : 'translateY(20px)',
        transition: 'opacity 0.3s cubic-bezier(.4,0,.2,1), transform 0.3s cubic-bezier(.4,0,.2,1)',
      }}>
        <div style={{
          fontSize: 48,
          marginBottom: 12,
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
          margin: 0,
          fontSize: 32,
          fontWeight: 700,
          background: 'linear-gradient(135deg, #e8e8ee, #a29bfe)',
          WebkitBackgroundClip: 'text',
          WebkitTextFillColor: 'transparent',
          backgroundClip: 'text',
        }}>
          愿光传意
        </Title>
        <Paragraph style={{
          color: 'var(--color-text-3)',
          fontSize: 14,
          marginBottom: 28,
          marginTop: 8,
          maxWidth: 500,
          marginLeft: 'auto',
          marginRight: 'auto',
        }}>
          AI 驱动的二次元漫画创作工具 — 导入原文或字幕，AI 智能分镜，导出剪映草稿
        </Paragraph>
        <div className="home-actions" style={{ display: 'flex', gap: 12, justifyContent: 'center' }}>
          {hasDir ? (
            <Button type="primary" size="large" icon={<IconPlus />} onClick={() => onNavigate('story')}
              style={{ height: 46, fontSize: 15, padding: '0 32px', borderRadius: 12 }}>
              导入工程
            </Button>
          ) : (
            <Button type="primary" size="large" icon={<IconFolder />} onClick={() => onNavigate('settings')}
              style={{ height: 46, fontSize: 15, padding: '0 32px', borderRadius: 12 }}>
              设置工程目录
            </Button>
          )}
          <Button size="large" icon={<IconEdit />} onClick={() => onNavigate('create')}
            style={{ height: 46, fontSize: 15, padding: '0 28px', borderRadius: 12 }}>
            快速生图
          </Button>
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
