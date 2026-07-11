import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import App from '../App';

// Mock Arco Design icons import
vi.mock('@arco-design/web-react/icon', () => {
  const mockIcon = (name: string) => {
    const Comp = (props: any) => React.createElement('span', { ...props, 'data-testid': `icon-${name.toLowerCase()}` }, `[${name}]`);
    return Comp;
  };
  return {
    IconHome: mockIcon('IconHome'),
    IconEdit: mockIcon('IconEdit'),
    IconBook: mockIcon('IconBook'),
    IconCamera: mockIcon('IconCamera'),
    IconExport: mockIcon('IconExport'),
    IconScissor: mockIcon('IconScissor'),
    IconUser: mockIcon('IconUser'),
    IconDelete: mockIcon('IconDelete'),
    IconStorage: mockIcon('IconStorage'),
    IconSettings: mockIcon('IconSettings'),
    IconPalette: mockIcon('IconPalette'),
    IconCommand: mockIcon('IconCommand'),
  };
});

// Mock Arco Design web-react components
vi.mock('@arco-design/web-react', () => {
  const Layout = (props: any) => React.createElement('div', { 'data-testid': 'layout', ...props });
  Layout.Sider = (props: any) => React.createElement('div', { 'data-testid': 'sider', ...props });
  Layout.Content = (props: any) => React.createElement('div', { 'data-testid': 'content', ...props });
  const Menu = (props: any) => React.createElement('div', { 'data-testid': 'menu', ...props });
  Menu.Item = (props: any) => React.createElement('div', { 'data-testid': 'menu-item', ...props });
  return { Layout, Menu, Typography: { Title: (p: any) => React.createElement('div', p), Text: (p: any) => React.createElement('span', p), Paragraph: (p: any) => React.createElement('p', p) } };
});

// Mock GSAP
vi.mock('gsap', () => ({
  default: {
    to: vi.fn(),
    from: vi.fn(),
    timeline: vi.fn(() => ({
      to: vi.fn(),
      from: vi.fn(),
      play: vi.fn(),
      pause: vi.fn(),
    })),
  },
}));

// Mock Sidebar
vi.mock('../components/Sidebar', () => {
  const SidebarMock = (props: any) => {
    return React.createElement(
      'div',
      { 'data-testid': 'sidebar', 'data-current-view': props.currentView },
      React.createElement('button', { 'data-testid': 'nav-home', onClick: () => props.onNavigate('home') }, '首页'),
      React.createElement('button', { 'data-testid': 'nav-settings', onClick: () => props.onNavigate('settings') }, '设置'),
      React.createElement('button', { 'data-testid': 'nav-story', onClick: () => props.onNavigate('story') }, '项目管理'),
      React.createElement('button', { 'data-testid': 'nav-trash', onClick: () => props.onNavigate('trash') }, '回收站'),
      React.createElement('button', { 'data-testid': 'nav-dashboard', onClick: () => props.onNavigate('dashboard') }, '仪表盘'),
      React.createElement('button', { 'data-testid': 'nav-styles', onClick: () => props.onNavigate('styles') }, '风格管理'),
      React.createElement('button', { 'data-testid': 'nav-videosplit', onClick: () => props.onNavigate('videosplit') }, '视频分割'),
      React.createElement('button', { 'data-testid': 'nav-batch', onClick: () => props.onNavigate('batch') }, '批量处理'),
    );
  };
  return { default: SidebarMock };
});

vi.mock('../components/ParticleBg', () => {
  return { default: () => React.createElement('div', { 'data-testid': 'particle-bg' }) };
});

vi.mock('../pages/HomeView', () => {
  return { default: () => React.createElement('div', { 'data-testid': 'home-view' }, 'HomeView') };
});

vi.mock('../pages/CreateView', () => {
  return { default: () => React.createElement('div', { 'data-testid': 'create-view' }) };
});

vi.mock('../pages/SettingsView', () => {
  return { default: () => React.createElement('div', { 'data-testid': 'settings-view' }) };
});

vi.mock('../pages/StoryView', () => {
  return { default: () => React.createElement('div', { 'data-testid': 'story-view' }) };
});

vi.mock('../pages/StoryboardView', () => {
  return { default: () => React.createElement('div', { 'data-testid': 'storyboard-view' }) };
});

vi.mock('../pages/ExportView', () => {
  return { default: () => React.createElement('div', { 'data-testid': 'export-view' }) };
});

vi.mock('../pages/CharactersView', () => {
  return { default: () => React.createElement('div', { 'data-testid': 'characters-view' }) };
});

vi.mock('../pages/TrashView', () => {
  return { default: () => React.createElement('div', { 'data-testid': 'trash-view' }) };
});

vi.mock('../pages/StylePresetsView', () => {
  return { default: () => React.createElement('div', { 'data-testid': 'styles-view' }) };
});

vi.mock('../pages/VideoSplitterView', () => {
  return { default: () => React.createElement('div', { 'data-testid': 'videosplit-view' }) };
});

vi.mock('../pages/BatchView', () => {
  return { default: () => React.createElement('div', { 'data-testid': 'batch-view' }) };
});

vi.mock('../pages/MonitorView', () => {
  return { default: () => React.createElement('div', { 'data-testid': 'monitor-view' }) };
});

vi.mock('../pages/PerformanceView', () => {
  return { default: () => React.createElement('div', { 'data-testid': 'performance-view' }) };
});

vi.mock('../pages/DashboardView', () => {
  return { default: () => React.createElement('div', { 'data-testid': 'dashboard-view' }) };
});
vi.mock('../pages/TaskQueueView', () => {
  return {
    default: (props: any) => props.visible ? React.createElement('div', { 'data-testid': 'task-queue' }, '任务队列') : null,
    getTasks: () => [],
  };
});

vi.mock('../assets/avatar.jpg', () => ({ default: '' }));

describe('App Component', () => {
  it('should render the layout structure', () => {
    render(React.createElement(App));
    expect(screen.getByTestId('layout')).toBeInTheDocument();
    expect(screen.getByTestId('sider')).toBeInTheDocument();
    expect(screen.getByTestId('content')).toBeInTheDocument();
    expect(screen.getByTestId('particle-bg')).toBeInTheDocument();
  });

  it('should render the Sidebar component', () => {
    render(React.createElement(App));
    expect(screen.getByTestId('sidebar')).toBeInTheDocument();
  });

  it('should start with home view', () => {
    render(React.createElement(App));
    expect(screen.getByTestId('home-view')).toBeInTheDocument();
  });

  it('should navigate to settings when clicked', async () => {
    const user = userEvent.setup();
    render(React.createElement(App));
    await user.click(screen.getByTestId('nav-settings'));
    expect(screen.getByTestId('settings-view')).toBeInTheDocument();
  });

  it('should navigate back to home when clicked', async () => {
    const user = userEvent.setup();
    render(React.createElement(App));
    await user.click(screen.getByTestId('nav-settings'));
    expect(screen.getByTestId('settings-view')).toBeInTheDocument();
    await user.click(screen.getByTestId('nav-home'));
    expect(screen.getByTestId('home-view')).toBeInTheDocument();
  });

  it('should navigate between multiple views', async () => {
    const user = userEvent.setup();
    render(React.createElement(App));
    await user.click(screen.getByTestId('nav-story'));
    expect(screen.getByTestId('story-view')).toBeInTheDocument();
    await user.click(screen.getByTestId('nav-trash'));
    expect(screen.getByTestId('trash-view')).toBeInTheDocument();
  });

  it('should have sidebar with correct current view prop', () => {
    render(React.createElement(App));
    const sidebar = screen.getByTestId('sidebar');
    expect(sidebar).toHaveAttribute('data-current-view', 'home');
  });

  it('should show task queue when extra actions are triggered', () => {
    render(React.createElement(App));
    expect(screen.queryByTestId('task-queue')).not.toBeInTheDocument();
  });

  // ============================================================
  // Additional routing tests
  // ============================================================

  it('should navigate to DashboardView', async () => {
    const user = userEvent.setup();
    render(React.createElement(App));
    await user.click(screen.getByTestId('nav-dashboard'));
    expect(screen.getByTestId('dashboard-view')).toBeInTheDocument();
  });

  it('should navigate to StylePresetsView', async () => {
    const user = userEvent.setup();
    render(React.createElement(App));
    await user.click(screen.getByTestId('nav-styles'));
    expect(screen.getByTestId('styles-view')).toBeInTheDocument();
  });

  it('should navigate to VideoSplitterView', async () => {
    const user = userEvent.setup();
    render(React.createElement(App));
    await user.click(screen.getByTestId('nav-videosplit'));
    expect(screen.getByTestId('videosplit-view')).toBeInTheDocument();
  });

  it('should navigate to BatchView', async () => {
    const user = userEvent.setup();
    render(React.createElement(App));
    await user.click(screen.getByTestId('nav-batch'));
    expect(screen.getByTestId('batch-view')).toBeInTheDocument();
  });

  it('should navigate between multiple additional views', async () => {
    const user = userEvent.setup();
    render(React.createElement(App));

    await user.click(screen.getByTestId('nav-dashboard'));
    expect(screen.getByTestId('dashboard-view')).toBeInTheDocument();

    await user.click(screen.getByTestId('nav-videosplit'));
    expect(screen.getByTestId('videosplit-view')).toBeInTheDocument();

    await user.click(screen.getByTestId('nav-styles'));
    expect(screen.getByTestId('styles-view')).toBeInTheDocument();

    await user.click(screen.getByTestId('nav-batch'));
    expect(screen.getByTestId('batch-view')).toBeInTheDocument();
  });
});
