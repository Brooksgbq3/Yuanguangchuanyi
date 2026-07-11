/**
 * ImageViewer — 大图查看器 Modal
 *
 * 全屏查看图片，支持滚轮缩放、鼠标拖拽平移、快捷键。
 * 挂载到 window.__openImageViewer 供全局调用。
 */
import { useState, useEffect, useRef, useCallback } from 'react';
import { Button, Typography } from '@arco-design/web-react';
import { IconDownload, IconClose, IconZoomIn, IconZoomOut, IconFullscreen } from '@arco-design/web-react/icon';

const { Text } = Typography;

interface ImageViewerProps {
  src: string;
  onClose: () => void;
}

export default function ImageViewer({ src, onClose }: ImageViewerProps) {
  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const containerRef = useRef<HTMLDivElement>(null);

  // 滚轮缩放
  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.1 : 0.1;
    setScale(prev => Math.max(0.2, Math.min(10, prev + delta)));
  }, []);

  // 鼠标拖拽平移
  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    setDragging(true);
    setDragStart({ x: e.clientX - position.x, y: e.clientY - position.y });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!dragging) return;
    setPosition({
      x: e.clientX - dragStart.x,
      y: e.clientY - dragStart.y,
    });
  };

  const handleMouseUp = () => setDragging(false);

  // 键盘快捷键
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === '+' || e.key === '=') setScale(s => Math.min(10, s + 0.2));
      if (e.key === '-') setScale(s => Math.max(0.2, s - 0.2));
      if (e.key === '0') { setScale(1); setPosition({ x: 0, y: 0 }); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);

  const resetView = () => {
    setScale(1);
    setPosition({ x: 0, y: 0 });
  };

  const downloadImage = () => {
    const a = document.createElement('a');
    a.href = src;
    a.download = `viewer_${Date.now()}.png`;
    a.click();
  };

  const zoomIn = () => setScale(s => Math.min(10, s + 0.3));
  const zoomOut = () => setScale(s => Math.max(0.2, s - 0.3));

  return (
    <div
      ref={containerRef}
      style={{
        position: 'fixed', inset: 0, zIndex: 2000,
        background: 'rgba(0,0,0,0.85)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        cursor: dragging ? 'grabbing' : 'grab',
        backdropFilter: 'blur(20px)',
        WebkitBackdropFilter: 'blur(20px)',
      }}
      onWheel={handleWheel}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
    >
      {/* 图片 */}
      <img
        src={src}
        alt="大图预览"
        draggable={false}
        style={{
          transform: `translate(${position.x}px, ${position.y}px) scale(${scale})`,
          transition: dragging ? 'none' : 'transform 0.05s',
          maxWidth: 'none',
          userSelect: 'none',
          pointerEvents: 'none',
        }}
      />

      {/* 背景点击关闭 */}
      <div
        style={{ position: 'absolute', inset: 0, zIndex: -1 }}
        onClick={onClose}
      />

      {/* 工具栏 */}
      <div style={{
        position: 'fixed', bottom: 30, left: '50%', transform: 'translateX(-50%)',
        display: 'flex', gap: 8, alignItems: 'center',
        background: 'rgba(20,20,30,0.75)',
        backdropFilter: 'blur(16px)',
        border: '1px solid var(--color-border)',
        borderRadius: 12, padding: '8px 14px',
        zIndex: 2001,
      }}>
        <Button type="text" size="small" icon={<IconZoomOut />} onClick={zoomOut} />
        <Text className="fs-12" style={{ color: '#ccc', minWidth: 50, textAlign: 'center' }}>
          {Math.round(scale * 100)}%
        </Text>
        <Button type="text" size="small" icon={<IconZoomIn />} onClick={zoomIn} />
        <div style={{ width: 1, height: 20, background: '#333', margin: '0 4px' }} />
        <Button type="text" size="small" icon={<IconFullscreen />} onClick={resetView} title="重置视图 (0)" />
        <Button type="text" size="small" icon={<IconDownload />} onClick={downloadImage} title="下载" />
        <div style={{ width: 1, height: 20, background: '#333', margin: '0 4px' }} />
        <Button type="text" size="small" icon={<IconClose />} onClick={onClose} title="关闭 (Esc)" />
      </div>

      {/* 图片信息 */}
      <div style={{
        position: 'fixed', top: 16, right: 16,
        color: 'rgba(255,255,255,0.5)',
        fontSize: 11, zIndex: 2001,
        textAlign: 'right',
      }}>
        <Text type="secondary" className="fs-11">滚轮缩放 · 拖拽平移 · Esc 关闭</Text>
      </div>
    </div>
  );
}

// ─── 全局注册 ───
let viewerRoot: HTMLDivElement | null = null;

export function openImageViewer(src: string) {
  closeImageViewer();

  viewerRoot = document.createElement('div');
  document.body.appendChild(viewerRoot);
  document.body.style.overflow = 'hidden';

  const root = document.createElement('div');
  viewerRoot.appendChild(root);

  // 动态渲染 ImageViewer 组件到 root
  // 用 createRoot 而非 ReactDOM.render
  import('react-dom/client').then(({ createRoot }) => {
    const vRoot = createRoot(root);
    vRoot.render(
      <ImageViewer
        src={src}
        onClose={() => {
          vRoot.unmount();
          if (viewerRoot) {
            document.body.removeChild(viewerRoot);
            viewerRoot = null;
          }
          document.body.style.overflow = '';
        }}
      />
    );
  });
}

export function closeImageViewer() {
  if (viewerRoot) {
    document.body.removeChild(viewerRoot);
    viewerRoot = null;
    document.body.style.overflow = '';
  }
}

// 注册到全局
if (typeof window !== 'undefined') {
  (window as any).__openImageViewer = openImageViewer;
}
