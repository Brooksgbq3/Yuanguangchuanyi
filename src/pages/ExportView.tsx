import { useState, useEffect, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Card, Typography, Button, Empty, Message } from '@arco-design/web-react';
import SkeletonLoader from '../components/SkeletonLoader';

const { Title, Text } = Typography;

interface ExportViewProps {
  showToast?: (msg: string) => void;
}

export default function ExportView({ showToast }: ExportViewProps) {
  const [stories, setStories] = useState<any[]>([]);
  const [selectedStory, setSelectedStory] = useState<string | null>(null);
  const [scenes, setScenes] = useState<any[]>([]);
  const [exporting, setExporting] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try { setStories(await invoke<any[]>('list_stories')); } catch (e) { console.error(e); }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const loadScenes = async (id: string) => {
    setSelectedStory(id);
    try {
      const story = await invoke<any>('get_story', { id });
      setScenes(story.scenes || []);
    } catch (e) { console.error(e); }
  };

  const handleExport = async () => {
    if (!selectedStory) return;
    setExporting(true);
    try {
      await invoke<string>('export_storyboard', {
        storyId: selectedStory,
        scenes: scenes.filter(s => s.status === 'Done')
      });
      Message.success('导出完成');
    } catch (e: any) {
      Message.error('导出失败: ' + e);
    }
    setExporting(false);
  };

  if (selectedStory) {
    const done = scenes.filter(s => s.status === 'Done').length;
    return (
      <div className="view export-view">
        <Button type="text" onClick={() => setSelectedStory(null)} style={{ marginBottom: 12, fontSize: 14 }}>← 返回</Button>
        <Title heading={3}>导出</Title>
        <Card className="settings-section" bodyStyle={{ padding: '16px 20px' }}>
          <Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>故事ID: {selectedStory.slice(0, 8)}</Text>
          <Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>总场景: {scenes.length}</Text>
          <Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>已完成: {done}</Text>
          <Text type="secondary" style={{ display: 'block', marginBottom: 16 }}>未完成: {scenes.length - done}</Text>
          <Button type="primary" status="success" onClick={handleExport} disabled={exporting || done === 0} loading={exporting}>
            导出视频
          </Button>
        </Card>
      </div>
    );
  }

  return (
    <div className="view export-view">
      <Title heading={3}>导出</Title>
      <Text type="secondary" style={{ color: 'var(--color-text-3)', fontSize: 14, marginBottom: 20, display: 'block' }}>选择故事，导出分镜为视频</Text>
      <div className="story-list">
        {loading ? (
          <SkeletonLoader type="card" count={4} />
        ) : (
          stories.map(s => (
          <Card key={s.id} className="story-card" hoverable bodyStyle={{ padding: '20px' }}
            onClick={() => loadScenes(s.id)}>
            <Title heading={5} style={{ margin: 0 }}>{s.title}</Title>
            <Text type="secondary" style={{ fontSize: 11, marginTop: 8, display: 'block' }}>
              场景: {s.scenes?.length || 0}
            </Text>
          </Card>
        )))}
        {!loading && stories.length === 0 && <Empty description="暂无故事" />}
      </div>
    </div>
  );
}
