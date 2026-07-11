import { Menu } from '@arco-design/web-react';
import {
  IconHome,
  IconEdit,
  IconBook,
  IconCamera,
  IconExport,
  IconScissor,
  IconUser,
  IconDelete,
  IconStorage,
  IconSettings,
  IconPalette,
  IconCommand,
} from '@arco-design/web-react/icon';
import avatarImg from '../assets/avatar.jpg';

const MenuItem = Menu.Item;

const navItems = [
  { key: 'home', icon: IconHome, label: '首页' },
  { key: 'create', icon: IconEdit, label: 'AI 创作' },
  { key: 'story', icon: IconBook, label: '项目管理' },
  { key: 'storyboard', icon: IconCamera, label: '分镜' },
  { key: 'export', icon: IconExport, label: '导出' },
  { key: 'videosplit', icon: IconScissor, label: '视频分割' },
  { key: 'characters', icon: IconUser, label: '角色' },
  { key: 'batch', icon: IconStorage, label: '批量处理' },
  { key: 'trash', icon: IconDelete, label: '回收站' },
  { key: 'styles', icon: IconPalette, label: '风格管理' },
  { key: 'monitor', icon: IconCommand, label: '服务监控' },
  { key: 'performance', icon: IconCommand, label: '性能监控' },
  { key: 'settings', icon: IconSettings, label: '设置' },
];

interface SidebarProps {
  currentView: string;
  onNavigate: (view: string) => void;
  extraActions?: React.ReactNode;
}

export default function Sidebar({ currentView, onNavigate, extraActions }: SidebarProps) {
  // 检测是否为开发者模式（Tauri debug 环境）
  const isDev = typeof window !== 'undefined' &&
    (window.location.port === '5173' || import.meta.env?.MODE === 'development');

  return (
    <div className="flex-col" style={{ height: '100%' }}>
      <div className="sider-header">
        <div className="sider-logo">✦</div>
        <div className="sider-title">愿光传意</div>
        <div className="sider-subtitle">AI 漫剧</div>
      </div>
      <Menu
        theme="dark"
        selectedKeys={[currentView]}
        onClickMenuItem={(key: string) => { onNavigate(key); return true; }}
        style={{ flex: 1, border: 'none', background: 'transparent' }}
      >
        {navItems.map(item => {
          const IconComp = item.icon;
          return (
            <MenuItem key={item.key}>
              <IconComp style={{ marginRight: 10, fontSize: 16 }} />
              {item.label}
            </MenuItem>
          );
        })}
      </Menu>
      {extraActions}
      <div className="sider-footer">
        <div className="flex-start gap-10">
          {/* 头像 */}
          <img
            src={avatarImg}
            alt="郭博全"
            style={{
              width: 28, height: 28, borderRadius: '50%',
              objectFit: 'cover', border: '1.5px solid var(--color-primary)',
            }}
          />
          <div>
            <div className="fs-11" style={{ color: 'var(--color-text-2)' }}>郭博全</div>
            {isDev ? (
              <div className="fs-10" style={{ color: 'var(--color-warning)' }}>⚡ 开发者模式</div>
            ) : (
              <div className="fs-10 text-success">● 已授权</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
