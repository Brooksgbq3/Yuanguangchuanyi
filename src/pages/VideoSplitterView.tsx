import { useState, useEffect, useRef, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import {
  Card, Typography, Button, Empty, Message, Table, InputNumber,
  Radio, Space, Spin, Input, Tooltip, Tag, Grid, Progress,
} from '@arco-design/web-react';
import {
  IconFileVideo, IconScissor, IconSearch, IconPlayArrow,
  IconDelete, IconFolderAdd, IconLoading,
} from '@arco-design/web-react/icon';

const { Title, Text } = Typography;
const { Row, Col } = Grid;

interface FfmpegInfo {
  installed: boolean;
  version: string;
  path: string;
}

interface Segment {
  index: number;
  start: string;
  duration: string;
  end?: string;
  start_seconds?: number;
  duration_seconds?: number;
}

type SplitMode = 'time' | 'duration' | 'scene';

export default function VideoSplitterView() {
  const [ffmpegInfo, setFfmpegInfo] = useState<FfmpegInfo | null>(null);
  const [videoPath, setVideoPath] = useState('');
  const [videoFilename, setVideoFilename] = useState('');
  const [splitMode, setSplitMode] = useState<SplitMode>('duration');
  const [segments, setSegments] = useState<Segment[]>([]);
  const [outputDir, setOutputDir] = useState('');
  const [splitting, setSplitting] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [splitProgress, setSplitProgress] = useState(0);
  const [durationPerSeg, setDurationPerSeg] = useState(10);
  const [sceneThreshold, setSceneThreshold] = useState(0.3);
  const [videoInfo, setVideoInfo] = useState<{ duration: string; duration_seconds: number } | null>(null);

  // Check ffmpeg on mount
  useEffect(() => {
    invoke<FfmpegInfo>('video_splitter_list').then(setFfmpegInfo).catch(console.error);
  }, []);

  const pickVideo = useCallback(async () => {
    try {
      const selected = await open({
        multiple: false,
        filters: [{ name: '视频文件', extensions: ['mp4', 'mov', 'avi', 'mkv', 'webm', 'flv'] }],
      });
      if (selected) {
        setVideoPath(selected);
        const name = selected.split('/').pop() || selected;
        setVideoFilename(name);
        setSegments([]);
        setVideoInfo(null);
        // Auto-set output dir
        const dir = selected.substring(0, selected.lastIndexOf('/'));
        setOutputDir(dir + '/split_output');
      }
    } catch (e) {
      console.error(e);
    }
  }, []);

  const pickOutputDir = useCallback(async () => {
    try {
      const selected = await open({ directory: true, multiple: false });
      if (selected) setOutputDir(selected);
    } catch (e) {
      console.error(e);
    }
  }, []);

  // Generate segments based on mode
  const generateSegments = useCallback(() => {
    if (!videoPath || !videoInfo) return;

    if (splitMode === 'duration') {
      const totalDur = videoInfo.duration_seconds;
      const segCount = Math.max(1, Math.ceil(totalDur / durationPerSeg));
      const newSegs: Segment[] = [];
      for (let i = 0; i < segCount; i++) {
        const start = i * durationPerSeg;
        const dur = Math.min(durationPerSeg, totalDur - start);
        if (dur <= 0) break;
        const h = Math.floor(start / 3600);
        const m = Math.floor((start % 3600) / 60);
        const s = start % 60;
        const startStr = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0').substring(0, 6)}`;
        const durH = Math.floor(dur / 3600);
        const durM = Math.floor((dur % 3600) / 60);
        const durS = dur % 60;
        const durStr = `${String(durH).padStart(2, '0')}:${String(durM).padStart(2, '0')}:${String(durS).padStart(2, '0').substring(0, 6)}`;
        newSegs.push({ index: i, start: startStr, duration: durStr });
      }
      setSegments(newSegs);
    } else if (splitMode === 'time') {
      // Manual time mode — create one segment covering entire video
      const dur = videoInfo.duration_seconds;
      const durH = Math.floor(dur / 3600);
      const durM = Math.floor((dur % 3600) / 60);
      const durS = dur % 60;
      const durStr = `${String(durH).padStart(2, '0')}:${String(durM).padStart(2, '0')}:${String(durS).padStart(2, '0').substring(0, 6)}`;
      setSegments([{ index: 0, start: '00:00:00', duration: durStr }]);
    }
  }, [videoPath, videoInfo, splitMode, durationPerSeg]);

  // Detect scenes
  const detectScenes = useCallback(async () => {
    if (!videoPath) return;
    setDetecting(true);
    try {
      const result = await invoke<Segment[]>('video_splitter_detect_scene', {
        inputPath: videoPath,
        threshold: sceneThreshold,
      });
      setSegments(result);
      if (result.length > 0) {
        Message.success(`检测到 ${result.length} 个场景片段`);
      } else {
        Message.info('未检测到场景变化');
      }
    } catch (e: any) {
      Message.error('场景检测失败: ' + e);
    }
    setDetecting(false);
  }, [videoPath, sceneThreshold]);

  // Get video info when video selected
  useEffect(() => {
    if (!videoPath) return;
    // Extract duration via ffprobe or ffmpeg
    invoke<string>('video_splitter_detect_scene', {
      inputPath: videoPath,
      threshold: 1.0, // high threshold to force single segment
    }).then((result: any) => {
      if (result && result.length > 0) {
        const totalDur = result[0].duration_seconds || 0;
        setVideoInfo({ duration: result[0].duration || '00:00:00', duration_seconds: totalDur });
      }
    }).catch(() => {
      // fallback: just show unknown
      setVideoInfo({ duration: '未知', duration_seconds: 0 });
    });
  }, [videoPath]);

  // Execute split
  const handleSplit = useCallback(async () => {
    if (!videoPath || !outputDir || segments.length === 0) return;
    setSplitting(true);
    setSplitProgress(0);
    try {
      const segPayload = segments.map((s, i) => ({
        index: s.index ?? i,
        start: s.start,
        duration: s.duration,
      }));
      const results = await invoke<any[]>('video_splitter_split', {
        inputPath: videoPath,
        outputDir,
        segments: segPayload,
      });
      setSplitProgress(100);
      Message.success(`分割完成，共 ${results.length} 个片段`);
    } catch (e: any) {
      Message.error('分割失败: ' + e);
    }
    setSplitting(false);
  }, [videoPath, outputDir, segments]);

  const removeSegment = (idx: number) => {
    setSegments(prev => prev.filter((_, i) => i !== idx));
  };

  const updateSegment = (idx: number, field: 'start' | 'duration', value: string) => {
    setSegments(prev => prev.map((s, i) => i === idx ? { ...s, [field]: value } : s));
  };

  if (!ffmpegInfo) {
    return (
      <div className="view" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 300 }}>
        <Spin tip="检测 FFmpeg..." />
      </div>
    );
  }

  if (!ffmpegInfo.installed) {
    return (
      <div className="view" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: 300, gap: 16 }}>
        <IconFileVideo style={{ fontSize: 48, color: 'var(--color-text-3)' }} />
        <Title heading={5} style={{ color: 'var(--color-text-2)' }}>未检测到 FFmpeg</Title>
        <Text type="secondary">视频分割功能需要 FFmpeg，请先安装:</Text>
        <Text type="secondary" style={{ fontFamily: 'monospace', background: 'var(--color-fill-2)', padding: '4px 12px', borderRadius: 4 }}>brew install ffmpeg</Text>
      </div>
    );
  }

  return (
    <div className="view" style={{ padding: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
        <IconScissor style={{ fontSize: 24, color: 'var(--color-primary)' }} />
        <Title heading={3} style={{ margin: 0 }}>视频分割</Title>
        <Tag color="blue" style={{ marginLeft: 'auto' }}>
          FFmpeg {ffmpegInfo.version.split(' ').slice(2, 3).join(' ')}
        </Tag>
      </div>

      {/* Step 1: Select video */}
      <Card className="settings-section" bodyStyle={{ padding: '16px 20px' }} style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
          <Text bold style={{ fontSize: 14 }}>选择视频文件</Text>
          <Button type="primary" icon={<IconFileVideo />} onClick={pickVideo}>
            {videoPath ? '重新选择' : '选择视频'}
          </Button>
        </div>
        {videoPath ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 12px', background: 'var(--color-fill-2)', borderRadius: 6 }}>
            <IconPlayArrow style={{ fontSize: 20, color: 'var(--color-primary)' }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontSize: 13, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {videoFilename}
              </Text>
              <Text type="secondary" style={{ fontSize: 11 }}>
                {videoInfo ? `时长: ${videoInfo.duration}` : '获取信息中...'}
              </Text>
            </div>
          </div>
        ) : (
          <Empty description="请选择一个视频文件开始分割" style={{ padding: '20px 0' }} />
        )}
      </Card>

      {/* Step 2: Split mode */}
      {videoPath && (
        <Card className="settings-section" bodyStyle={{ padding: '16px 20px' }} style={{ marginBottom: 16 }}>
          <Text bold style={{ fontSize: 14, display: 'block', marginBottom: 12 }}>分割方式</Text>
          <Radio.Group
            value={splitMode}
            onChange={(v) => setSplitMode(v as SplitMode)}
            style={{ marginBottom: 16 }}
          >
            <Radio value="duration">按时长均分</Radio>
            <Radio value="time">手动设置时间</Radio>
            <Radio value="scene">场景检测</Radio>
          </Radio.Group>

          {splitMode === 'duration' && (
            <Row align="center" style={{ marginBottom: 12 }}>
              <Col><Text style={{ marginRight: 12 }}>每段时长（秒）:</Text></Col>
              <Col>
                <InputNumber
                  min={1}
                  max={3600}
                  value={durationPerSeg}
                  onChange={(v) => setDurationPerSeg(Math.max(1, v || 10))}
                  style={{ width: 120 }}
                  suffix="秒"
                />
              </Col>
              <Col style={{ marginLeft: 12 }}>
                <Button type="outline" icon={<IconSearch />} onClick={generateSegments}>
                  生成分段
                </Button>
              </Col>
            </Row>
          )}

          {splitMode === 'time' && (
            <Row align="center" style={{ marginBottom: 12 }}>
              <Col>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  在下方表格中手动输入每个片段的起始时间和时长
                </Text>
              </Col>
            </Row>
          )}

          {splitMode === 'scene' && (
            <Row align="center" style={{ marginBottom: 12 }}>
              <Col><Text style={{ marginRight: 12 }}>灵敏度:</Text></Col>
              <Col>
                <InputNumber
                  min={0.1}
                  max={1.0}
                  step={0.05}
                  value={sceneThreshold}
                  onChange={(v) => setSceneThreshold(v || 0.3)}
                  style={{ width: 120 }}
                  precision={2}
                  suffix=""
                />
              </Col>
              <Col style={{ marginLeft: 8 }}>
                <Text type="secondary" style={{ fontSize: 11 }}>(值越低检测越敏感)</Text>
              </Col>
              <Col style={{ marginLeft: 12 }}>
                <Button
                  type="primary"
                  icon={<IconSearch />}
                  onClick={detectScenes}
                  loading={detecting}
                >
                  检测场景
                </Button>
              </Col>
            </Row>
          )}
        </Card>
      )}

      {/* Step 3: Segment table */}
      {segments.length > 0 && (
        <Card className="settings-section" bodyStyle={{ padding: '16px 20px' }} style={{ marginBottom: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <Text bold style={{ fontSize: 14 }}>分段列表（共 {segments.length} 段）</Text>
            {splitMode === 'time' && (
              <Button
                size="small"
                icon={<IconFolderAdd />}
                onClick={() => setSegments(prev => [...prev, { index: prev.length, start: '00:00:00', duration: '00:00:10' }])}
              >
                添加片段
              </Button>
            )}
          </div>

          <div style={{ maxHeight: 300, overflowY: 'auto' }}>
            <Table
              columns={[
                {
                  title: '#',
                  dataIndex: 'index',
                  width: 50,
                  render: (_, __, i) => i + 1,
                },
                {
                  title: '起始时间',
                  dataIndex: 'start',
                  width: splitMode === 'time' ? 180 : 120,
                  render: (val, _record, idx) => {
                    if (splitMode === 'time') {
                      return (
                        <Input
                          size="small"
                          value={val}
                          onChange={(v) => updateSegment(idx, 'start', v)}
                          style={{ width: 140 }}
                          placeholder="HH:MM:SS"
                        />
                      );
                    }
                    return <Text code>{val}</Text>;
                  },
                },
                {
                  title: '时长',
                  dataIndex: 'duration',
                  width: splitMode === 'time' ? 180 : 120,
                  render: (val, _record, idx) => {
                    if (splitMode === 'time') {
                      return (
                        <Input
                          size="small"
                          value={val}
                          onChange={(v) => updateSegment(idx, 'duration', v)}
                          style={{ width: 140 }}
                          placeholder="HH:MM:SS"
                        />
                      );
                    }
                    return <Text code>{val}</Text>;
                  },
                },
                ...(splitMode !== 'time' && segments[0]?.end ? [{
                  title: '结束时间',
                  dataIndex: 'end' as any,
                  width: 120,
                  render: (val: string) => <Text code>{val}</Text>,
                }] : []),
                {
                  title: '操作',
                  width: 50,
                  render: (_, _record, idx) => (
                    <Button
                      type="text"
                      icon={<IconDelete />}
                      status="danger"
                      size="small"
                      onClick={() => removeSegment(idx)}
                    />
                  ),
                },
              ]}
              data={segments}
              border={false}
              pagination={false}
              size="small"
            />
          </div>
        </Card>
      )}

      {/* Step 4: Output + Execute */}
      {segments.length > 0 && (
        <Card className="settings-section" bodyStyle={{ padding: '16px 20px' }} style={{ marginBottom: 16 }}>
          <Text bold style={{ fontSize: 14, display: 'block', marginBottom: 12 }}>输出设置</Text>
          <Row align="center" style={{ marginBottom: 16 }}>
            <Col flex="80px"><Text>输出目录:</Text></Col>
            <Col flex="auto">
              <Input
                value={outputDir}
                onChange={setOutputDir}
                placeholder="选择输出目录"
                suffix={
                  <Button type="text" size="small" icon={<IconFolderAdd />} onClick={pickOutputDir}>
                    浏览
                  </Button>
                }
              />
            </Col>
          </Row>

          {splitting && (
            <Progress
              percent={splitProgress}
              style={{ marginBottom: 12 }}
              animation
            />
          )}

          <Button
            type="primary"
            status="success"
            size="large"
            icon={<IconScissor />}
            onClick={handleSplit}
            disabled={splitting || !outputDir}
            loading={splitting}
            style={{ width: '100%' }}
          >
            开始分割（{segments.length} 段）
          </Button>
        </Card>
      )}
    </div>
  );
}
