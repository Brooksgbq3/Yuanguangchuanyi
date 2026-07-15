import { useState, useEffect } from 'react';
import { Layout, Message } from '@arco-design/web-react';
import { IconStorage } from '@arco-design/web-react/icon';
import './styles/global.css';
import Sidebar from './components/Sidebar';
import ParticleBg from './components/ParticleBg';
import HomeView from './pages/HomeView';
import CreateView from './pages/CreateView';
import StoryView from './pages/StoryView';
import StoryboardView from './pages/StoryboardView';
import ExportView from './pages/ExportView';
import CharactersView from './pages/CharactersView';
import TrashView from './pages/TrashView';
import SettingsView from './pages/SettingsView';
import StylePresetsView from './pages/StylePresetsView';
import VideoSplitterView from './pages/VideoSplitterView';
import BatchView from './pages/BatchView';
import DashboardView from './pages/DashboardView';
import MonitorView from './pages/MonitorView';
import PerformanceView from './pages/PerformanceView';
import TaskQueuePanel, { getTaskStats } from './pages/TaskQueueView';

const Sider = Layout.Sider;
const Content = Layout.Content;

function App() {
  const [currentView, setCurrentView] = useState('home');
  const [showQueue, setShowQueue] = useState(false);

  (window as any).__navigateToStoryboard = (storyId: string) => {
    setCurrentView('storyboard');
    localStorage.setItem('pending_storyboard', storyId);
  };

  (window as any).__showToast = (msg: string) => {
    Message.info(msg);
  };

  const renderView = () => {
    switch (currentView) {
      case 'home': return <HomeView onNavigate={setCurrentView} />;
      case 'create': return <CreateView />;
      case 'story': return <StoryView />;
      case 'storyboard': return <StoryboardView />;
      case 'export': return <ExportView />;
      case 'characters': return <CharactersView />;
      case 'videosplit': return <VideoSplitterView />;
      case 'trash': return <TrashView />;
      case 'batch': return <BatchView />;
      case 'styles': return <StylePresetsView />;
      case 'monitor': return <MonitorView />;
      case 'performance': return <PerformanceView />;
      case 'dashboard': return <DashboardView />;
      case 'settings': return <SettingsView />;
      default: return <HomeView onNavigate={setCurrentView} />;
    }
  };

  const [activeTaskCount, setActiveTaskCount] = useState(0);

  // 定时获取活跃任务数
  useEffect(() => {
    const fetchCount = async () => {
      try {
        const stats = await getTaskStats();
        setActiveTaskCount(stats.running + stats.queued);
      } catch {}
    };
    fetchCount();
    const interval = setInterval(fetchCount, 3000);
    return () => clearInterval(interval);
  }, []);

  return (
    <>
      <ParticleBg />
      <Layout className="app-layout">
        <Sider className="app-sider" width={220}>
          <Sidebar
            currentView={currentView}
            onNavigate={setCurrentView}
            extraActions={
              <div
                className="sidebar-queue-btn"
                onClick={() => setShowQueue(!showQueue)}
                style={{
                  padding: '8px 16px', cursor: 'pointer',
                  display: 'flex', alignItems: 'center', gap: 8,
                  color: showQueue ? 'var(--color-primary)' : 'var(--color-text-2)',
                  fontSize: 13, borderRadius: 8, margin: '2px 8px',
                  background: showQueue ? 'var(--color-primary-light)' : 'transparent',
                }}
              >
                <IconStorage style={{ fontSize: 16 }} />
                <span>任务队列</span>
                {activeTaskCount > 0 && (
                  <span style={{
                    marginLeft: 'auto', background: 'var(--color-primary)',
                    color: '#fff', borderRadius: 10, padding: '0 6px',
                    fontSize: 11, lineHeight: '18px', minWidth: 18, textAlign: 'center',
                  }}>
                    {activeTaskCount}
                  </span>
                )}
              </div>
            }
          />
        </Sider>
        <Content className="app-content">
          {renderView()}
        </Content>
      </Layout>
      <TaskQueuePanel visible={showQueue} onClose={() => setShowQueue(false)} />
    </>
  );
}

export default App;
