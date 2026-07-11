import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Sidebar from '../components/Sidebar';

// Mock Arco Design Menu
vi.mock('@arco-design/web-react', () => {
  const React = require('react');

  const MenuItem = ({ children, ...props }: any) => {
    return React.createElement('div', { 'data-testid': 'menu-item', ...props }, children);
  };

  const Menu = ({ children, theme, selectedKeys, onClickMenuItem, style }: any) => {
    const items = React.Children.toArray(children);
    return React.createElement(
      'div',
      {
        'data-testid': 'menu',
        'data-theme': theme,
        'data-selected': selectedKeys?.[0] || '',
        style,
        onClick: (e: any) => {
          // Find the key from the clicked element's data-key attribute
          const target = e.target.closest('[data-key]');
          if (target) {
            const key = target.getAttribute('data-key');
            if (key && onClickMenuItem) onClickMenuItem(key);
          }
        },
      },
      React.createElement(
        'div',
        { 'data-testid': 'menu-inner' },
        React.Children.map(items, (child: any) => {
          if (React.isValidElement(child)) {
            const key = child.key || '';
            return React.createElement(
              'div',
              { 'data-key': String(key).replace(/^\$/, ''), key },
              child
            );
          }
          return child;
        })
      )
    );
  };
  Menu.Item = MenuItem;

  return { Menu };
});

// Mock Arco icons
vi.mock('@arco-design/web-react/icon', () => {
  const mockIcon = (name: string) => {
    const Comp = ({ style, ...props }: any) => (
      <span data-testid={`icon-${name.toLowerCase()}`} style={style} {...props}>
        [{name}]
      </span>
    );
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

// Mock avatar image
vi.mock('../assets/avatar.jpg', () => ({ default: 'data:image/png;base64,test' }));

describe('Sidebar Component', () => {
  const defaultProps = {
    currentView: 'home',
    onNavigate: vi.fn(),
  };

  const renderSidebar = (props = {}) => {
    return render(<Sidebar {...defaultProps} {...props} />);
  };

  it('should render the sidebar structure', () => {
    renderSidebar();
    expect(screen.getByText('✦')).toBeInTheDocument();
    expect(screen.getByText('愿光传意')).toBeInTheDocument();
    expect(screen.getByText('AI 漫剧')).toBeInTheDocument();
  });

  it('should render the menu component', () => {
    renderSidebar();
    expect(screen.getByTestId('menu')).toBeInTheDocument();
  });

  it('should render all 12 navigation items', () => {
    renderSidebar();
    const expectedLabels = [
      '首页', 'AI 创作', '项目管理', '分镜', '导出',
      '视频分割', '角色', '批量处理', '回收站', '风格管理',
      '仪表盘', '设置',
    ];
    expectedLabels.forEach(label => {
      expect(screen.getByText(label)).toBeInTheDocument();
    });
  });

  it('should show developer mode when port is 5173', () => {
    Object.defineProperty(window, 'location', {
      value: { port: '5173' },
      writable: true,
    });
    renderSidebar();
    expect(screen.getByText(/开发者模式/)).toBeInTheDocument();
  });

  it('should show authorized status in non-dev mode', () => {
    Object.defineProperty(window, 'location', {
      value: { port: '8080' },
      writable: true,
    });
    renderSidebar();
    expect(screen.getByText(/已授权/)).toBeInTheDocument();
  });

  it('should display the avatar and author name', () => {
    renderSidebar();
    expect(screen.getByText('郭博全')).toBeInTheDocument();
    expect(screen.getByAltText('郭博全')).toBeInTheDocument();
  });

  it('should pass currentView as selectedKeys', () => {
    renderSidebar({ currentView: 'settings' });
    const menu = screen.getByTestId('menu');
    expect(menu).toHaveAttribute('data-selected', 'settings');
  });

  it('should call onNavigate when a menu item label is clicked', async () => {
    const onNavigate = vi.fn();
    const user = userEvent.setup();
    renderSidebar({ onNavigate });

    // Click on \"设置\" text
    await user.click(screen.getByText('设置'));
    expect(onNavigate).toHaveBeenCalled();
  });

  it('should navigate to dashboard on dashboard menu click', async () => {
    const onNavigate = vi.fn();
    const user = userEvent.setup();
    renderSidebar({ onNavigate });

    await user.click(screen.getByText('仪表盘'));
    expect(onNavigate).toHaveBeenCalled();
  });

  it('should call onNavigate for multiple items', async () => {
    const onNavigate = vi.fn();
    const user = userEvent.setup();
    renderSidebar({ onNavigate });

    await user.click(screen.getByText('回收站'));
    expect(onNavigate).toHaveBeenCalled();
  });

  it('should render extra actions if provided', () => {
    const extraActions = <div data-testid="extra-actions">Extra</div>;
    renderSidebar({ extraActions });
    expect(screen.getByTestId('extra-actions')).toBeInTheDocument();
  });

  it('should render menu with dark theme', () => {
    renderSidebar();
    const menu = screen.getByTestId('menu');
    expect(menu).toHaveAttribute('data-theme', 'dark');
  });
});
