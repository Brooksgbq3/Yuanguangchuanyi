import { useState, useEffect, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Card, Typography, Button, Empty, Tag, Message, Modal } from '@arco-design/web-react';
import SkeletonLoader from '../components/SkeletonLoader';

const { Title, Text } = Typography;

interface TrashViewProps {
  showToast?: (msg: string) => void;
}

export default function TrashView({ showToast }: TrashViewProps) {
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try { setItems(await invoke<any[]>('list_trash')); } catch (e) { console.error(e); }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const restore = async (id: string) => {
    try { await invoke('restore_from_trash', { id }); load(); } catch (e) { Message.error('失败: ' + e); }
  };

  const permanentDel = async (id: string) => {
    Modal.confirm({
      title: '确认永久删除',
      content: '此操作不可恢复！项目数据将被彻底清除。确定永久删除？',
      okText: '永久删除',
      cancelText: '取消',
      okButtonProps: { status: 'danger' },
      onOk: async () => {
        try { await invoke('permanent_delete', { id }); load(); Message.success('已永久删除'); } catch (e) { Message.error('失败: ' + e); }
      },
    });
  };

  const typeIcon: Record<string, string> = { project: '📁', story: '📖', character: '👤' };
  const typeLabel: Record<string, string> = { project: '项目', story: '故事', character: '角色' };

  return (
    <div className="view trash-view">
      <Title heading={3}>回收站</Title>
      <Text type="secondary" style={{ display: 'block', marginBottom: 20, fontSize: 11 }}>
        删除的项目和故事在此保留 7 天，过期自动永久删除
      </Text>

      {loading ? (
        <SkeletonLoader type="list" count={4} />
      ) : items.length === 0 ? (
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: 'calc(100vh - 200px)',
          flex: 1,
        }}>
          <Empty description="回收站为空" />
        </div>
      ) : (
        <div className="trash-list">
          {items.map(item => (
            <Card key={item.id} className="trash-card" bodyStyle={{ padding: '14px 18px', display: 'flex', alignItems: 'center', gap: 14 }}>
              <span style={{ fontSize: 24 }}>{typeIcon[item.item_type] || '📄'}</span>
              <div style={{ flex: 1 }}>
                <Title heading={5} style={{ margin: 0 }}>{item.name}</Title>
                <Tag color="arcoblue" style={{ fontSize: 10 }}>{typeLabel[item.item_type] || item.item_type}</Tag>
                <Text type="secondary" style={{ fontSize: 10, marginLeft: 8 }}>
                  删除于 {new Date(item.deleted_at).toLocaleDateString('zh-CN')}
                </Text>
                <Text type="secondary" style={{ fontSize: 10, marginLeft: 8 }}>
                  7天后 ({new Date(item.expires_at).toLocaleDateString('zh-CN')}) 自动删除
                </Text>
              </div>
              <div className="trash-actions">
                <Button type="primary" size="small" onClick={() => restore(item.id)}>↩ 还原</Button>
                <Button type="primary" size="small" status="danger" onClick={() => permanentDel(item.id)}>永久删除</Button>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
