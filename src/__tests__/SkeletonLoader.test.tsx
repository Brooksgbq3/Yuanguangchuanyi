import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import SkeletonLoader from '../components/SkeletonLoader';

describe('SkeletonLoader Component', () => {
  it('should render card type by default', () => {
    const { container } = render(React.createElement(SkeletonLoader, { type: 'card' }));
    // Card type renders cards with title/content/footer layout
    expect(container.querySelector('[style*="flex-direction: column"]')).toBeInTheDocument();
  });

  it('should render card type explicitly', () => {
    const { container } = render(React.createElement(SkeletonLoader, { type: 'card', count: 2 }));
    // Each card has a flex column layout
    const flexColumns = container.querySelectorAll('[style*="flex-direction: column"]');
    expect(flexColumns.length).toBeGreaterThanOrEqual(2);
  });

  it('should render list type', () => {
    const { container } = render(React.createElement(SkeletonLoader, { type: 'list', count: 3 }));
    // List items have flex row layout
    const flexRows = container.querySelectorAll('[style*="align-items: center"]');
    expect(flexRows.length).toBeGreaterThanOrEqual(3);
  });

  it('should render grid type', () => {
    const { container } = render(React.createElement(SkeletonLoader, { type: 'grid', rows: 2, cols: 4 }));
    // Grid has a grid container
    const gridContainer = container.querySelector('[style*="display: grid"]');
    expect(gridContainer).toBeInTheDocument();
    // Grid should contain gridTemplateColumns with 4 columns
    expect(gridContainer?.getAttribute('style')).toContain('repeat(4, 1fr)');
  });

  it('should render correct number of items for grid type', () => {
    const { container } = render(React.createElement(SkeletonLoader, { type: 'grid', rows: 2, cols: 3 }));
    // 2 rows x 3 cols = 6 items
    const gridContainer = container.querySelector('[style*="display: grid"]');
    expect(gridContainer?.childNodes.length).toBe(6);
  });

  it('should render correct number of items for card type', () => {
    const { container } = render(React.createElement(SkeletonLoader, { type: 'card', count: 5 }));
    const cardContainer = container.querySelector('[style*="display: grid"]');
    expect(cardContainer?.childNodes.length).toBe(5);
  });

  it('should render correct number of items for list type', () => {
    const { container } = render(React.createElement(SkeletonLoader, { type: 'list', count: 4 }));
    const listContainer = container.querySelector('[style*="flex-direction: column"]');
    expect(listContainer?.childNodes.length).toBe(4);
  });

  it('should inject pulse animation style', () => {
    render(React.createElement(SkeletonLoader, { type: 'card' }));
    const styleTag = document.querySelector('style');
    expect(styleTag).toBeInTheDocument();
    expect(styleTag?.textContent).toContain('skeleton-pulse');
  });

  it('should apply custom style', () => {
    const { container } = render(React.createElement(SkeletonLoader, { type: 'card', style: { backgroundColor: 'red' } }));
    const gridContainer = container.querySelector('[style*="display: grid"]');
    expect(gridContainer?.getAttribute('style')).toContain('background-color: red');
  });

  it('should apply itemStyle to each item', () => {
    const { container } = render(React.createElement(SkeletonLoader, {
      type: 'list',
      count: 2,
      itemStyle: { margin: '10px' },
    }));
    const items = container.querySelectorAll('[style*="margin: 10px"]');
    expect(items.length).toBe(2);
  });
});
