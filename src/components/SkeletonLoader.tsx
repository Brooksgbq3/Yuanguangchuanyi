/**
 * SkeletonLoader — 骨架屏组件
 *
 * 类似 B 站首页的灰色加载框，脉冲发光动画
 * 支持多种形状和布局模式
 */
import { CSSProperties } from 'react';

interface SkeletonLoaderProps {
  /** 布局模式 */
  type?: 'card' | 'list' | 'grid';
  /** 卡片/列表显示数量（grid 模式下为行数） */
  count?: number;
  /** grid 行数 */
  rows?: number;
  /** grid 列数 */
  cols?: number;
  /** 自定义样式 */
  style?: CSSProperties;
  /** 每个骨架项的自定义样式 */
  itemStyle?: CSSProperties;
}

// ─── 骨架块基础样式 ────────────────────────────────────────────
const pulseKeyframes = `
@keyframes skeleton-pulse {
  0% { opacity: 0.4; }
  50% { opacity: 0.8; }
  100% { opacity: 0.4; }
}
`;

function SkeletonBlock({
  width,
  height,
  borderRadius = 6,
  style,
}: {
  width?: number | string;
  height?: number | string;
  borderRadius?: number;
  style?: CSSProperties;
}) {
  return (
    <div
      style={{
        width: width ?? '100%',
        height: height ?? 16,
        borderRadius,
        background: 'var(--color-fill-3)',
        animation: 'skeleton-pulse 1.5s ease-in-out infinite',
        ...style,
      }}
    />
  );
}

// ─── 卡片骨架 ──────────────────────────────────────────────────
function CardSkeleton() {
  return (
    <div
      style={{
        background: 'var(--color-bg-2)',
        borderRadius: 12,
        padding: 16,
        border: '1px solid var(--color-border)',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
      }}
    >
      {/* 标题行 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <SkeletonBlock width={40} height={40} borderRadius={8} />
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <SkeletonBlock width="60%" height={14} />
          <SkeletonBlock width="40%" height={10} />
        </div>
      </div>
      {/* 内容行 */}
      <SkeletonBlock width="100%" height={12} />
      <SkeletonBlock width="85%" height={12} />
      <SkeletonBlock width="45%" height={12} />
      {/* 尾部 */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
        <SkeletonBlock width={60} height={28} borderRadius={6} />
        <SkeletonBlock width={80} height={28} borderRadius={6} />
      </div>
    </div>
  );
}

// ─── 列表骨架 ──────────────────────────────────────────────────
function ListSkeleton() {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '12px 16px',
        background: 'var(--color-bg-2)',
        borderRadius: 8,
        border: '1px solid var(--color-border)',
      }}
    >
      <SkeletonBlock width={36} height={36} borderRadius={8} />
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <SkeletonBlock width="50%" height={13} />
        <SkeletonBlock width="30%" height={10} />
      </div>
      <SkeletonBlock width={60} height={24} borderRadius={4} />
    </div>
  );
}

// ─── 网格骨架 ──────────────────────────────────────────────────
function GridSkeleton() {
  return (
    <div
      style={{
        aspectRatio: '16/9',
        background: 'var(--color-fill-2)',
        borderRadius: 10,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        border: '1px solid var(--color-border)',
      }}
    >
      <SkeletonBlock width={48} height={48} borderRadius={24} />
      <SkeletonBlock width="60%" height={12} />
      <SkeletonBlock width="40%" height={10} />
    </div>
  );
}

// ─── 主组件 ────────────────────────────────────────────────────
export default function SkeletonLoader({
  type = 'card',
  count = 4,
  rows = 2,
  cols = 4,
  style,
  itemStyle,
}: SkeletonLoaderProps) {
  const items: React.ReactNode[] = [];

  if (type === 'grid') {
    const total = rows * cols;
    for (let i = 0; i < total; i++) {
      items.push(
        <div key={i} style={itemStyle}>
          <GridSkeleton />
        </div>
      );
    }
    return (
      <>
        <style>{pulseKeyframes}</style>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: `repeat(${cols}, 1fr)`,
            gap: 12,
            ...style,
          }}
        >
          {items}
        </div>
      </>
    );
  }

  if (type === 'list') {
    for (let i = 0; i < count; i++) {
      items.push(
        <div key={i} style={itemStyle}>
          <ListSkeleton />
        </div>
      );
    }
    return (
      <>
        <style>{pulseKeyframes}</style>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, ...style }}>
          {items}
        </div>
      </>
    );
  }

  // card (default)
  for (let i = 0; i < count; i++) {
    items.push(
      <div key={i} style={itemStyle}>
        <CardSkeleton />
      </div>
    );
  }
  return (
    <>
      <style>{pulseKeyframes}</style>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
          gap: 12,
          ...style,
        }}
      >
        {items}
      </div>
    </>
  );
}
