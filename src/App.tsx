import { useState, useEffect, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import './styles/global.css';

function App() {
  const [currentView, setCurrentView] = useState('home');
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2000);
  };
  
  // 全局可访问
  (window as any).__showToast = showToast;
  
  // 分镜导航：从故事直接跳转到分镜页并加载该故事
  (window as any).__navigateToStoryboard = (storyId: string) => {
    setCurrentView('storyboard');
    // 存到 localStorage 让 StoryboardView 检测
    localStorage.setItem('pending_storyboard', storyId);
  };

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="sidebar-header">
          <div className="logo-icon">✦</div>
          <h1>愿光传意</h1><span className="subtitle">AI 漫剧</span>
        </div>
        <nav className="sidebar-nav">
          <NavBtn icon="🏠" label="首页" active={currentView === 'home'} onClick={() => setCurrentView('home')} />
          <NavBtn icon="🎨" label="AI 创作" active={currentView === 'create'} onClick={() => setCurrentView('create')} />
          <NavBtn icon="📖" label="项目管理" active={currentView === 'story'} onClick={() => setCurrentView('story')} />
          <NavBtn icon="🎬" label="分镜" active={currentView === 'storyboard'} onClick={() => setCurrentView('storyboard')} />
          <NavBtn icon="📤" label="导出" active={currentView === 'export'} onClick={() => setCurrentView('export')} />
          <NavBtn icon="👤" label="角色" active={currentView === 'characters'} onClick={() => setCurrentView('characters')} />
          <NavBtn icon="🗑" label="回收站" active={currentView === 'trash'} onClick={() => setCurrentView('trash')} />
          <NavBtn icon="⚙" label="设置" active={currentView === 'settings'} onClick={() => setCurrentView('settings')} />
        </nav>
        <div className="sidebar-footer">
          <div className="user-badge">
            <span className="user-avatar">👤</span>
            <div className="user-info"><span className="user-name">郭博全</span><span className="user-status">● 已授权</span></div>
          </div>
        </div>
      </aside>
      <main className="main-content">
        {currentView === 'home' && <HomeView onNavigate={setCurrentView} />}
        {currentView === 'create' && <CreateView />}
        {currentView === 'story' && <StoryView />}
        {currentView === 'storyboard' && <StoryboardView />}
        {currentView === 'export' && <ExportView />}
        {currentView === 'characters' && <CharactersView />}
        {currentView === 'trash' && <TrashView />}
        {currentView === 'settings' && <SettingsView />}
      </main>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

function NavBtn({ icon, label, active, onClick }: { icon: string; label: string; active: boolean; onClick: () => void }) {
  return (
    <button className={`nav-btn ${active ? 'active' : ''}`} onClick={onClick}>
      <span className="nav-icon">{icon}</span><span className="nav-label">{label}</span>
      {active && <span className="nav-indicator" />}
    </button>
  );
}

function PlaceholderView({ icon, title, sub }: { icon: string; title: string; sub: string }) {
  return (
    <div className="placeholder-view">
      <div className="placeholder-glow">{icon}</div>
      <h2>{title}</h2><p>{sub}</p><span className="placeholder-badge">即将上线</span>
    </div>
  );
}

function HomeView({ onNavigate }: { onNavigate: (v: string) => void }) {
  return (
    <div className="view home-view">
      <div className="home-hero">
        <h2>欢迎使用愿光传意</h2>
        <p className="home-desc">AI 驱动的漫画创作工具 — 将你的小说转化为精彩画面</p>
        <div className="home-actions">
          <button className="primary-btn glow-btn" onClick={() => onNavigate('story')}><span className="btn-icon">📖</span><span className="btn-text">开始创作</span><span className="btn-arrow">→</span></button>
          <button className="secondary-btn" onClick={() => onNavigate('create')}><span className="btn-icon">🎨</span><span className="btn-text">快速生图</span></button>
        </div>
      </div>
      <div className="feature-grid">
        {[
          { icon: '🎨', title: 'AI 图片生成', desc: '文生图、图生图，多模型支持', g: 'var(--gradient-primary)' },
          { icon: '📖', title: '故事创作', desc: '三种模式 · AI 角色提取', g: 'var(--gradient-green)' },
          { icon: '🎬', title: '分镜制作', desc: '快速分镜 · 剪映导出', g: 'var(--gradient-purple)' },
          { icon: '👤', title: '角色管理', desc: '配音 · 分类 · 主题色', g: 'var(--gradient-warm)' },
          { icon: '📚', title: '所有作品', desc: '管理你的全部故事', g: 'var(--gradient-gold)' },
          { icon: '🌐', title: '翻译助手', desc: '多语言翻译，适配 MJ', g: 'var(--gradient-cyan)' },
        ].map((c, i) => (
          <div key={i} className="feature-card" style={{ '--card-gradient': c.g } as React.CSSProperties} onClick={() => onNavigate(c.title === '故事创作' ? 'story' : c.title === '角色管理' ? 'characters' : 'create')}>
            <div className="feature-card-glow" />
            <div className="feature-icon">{c.icon}</div>
            <div className="feature-title">{c.title}</div>
            <div className="feature-desc">{c.desc}</div>
          </div>
        ))}
      </div>
      <div className="home-footer"><span>使用人：郭博全 · 莫文灿</span></div>
    </div>
  );
}

function CreateView() {
  const [prompt, setPrompt] = useState(''); const [negPrompt, setNegPrompt] = useState('');
  const [model, setModel] = useState('jimeng'); const [generating, setGenerating] = useState(false);
  const [images, setImages] = useState<string[]>([]); const [error, setError] = useState('');

  const handleGenerate = async () => {
    if (!prompt.trim()) return; setGenerating(true); setError('');
    try {
      const result = await invoke<any>('generate_image', {
        prompt: prompt.trim(), negativePrompt: negPrompt.trim() || null, model, style: null,
        width: 1024, height: 1024, count: 1, referenceImage: null, extraParams: null,
      });
      if (result.success && result.images.length > 0) setImages(prev => [...result.images, ...prev]);
      else setError(result.error || '生成失败');
    } catch (e) { setError(String(e)); } finally { setGenerating(false); }
  };

  return (
    <div className="view create-view">
      <div className="create-header"><h2>AI 图片创作</h2><span className="model-badge">{model === 'jimeng' ? '默认：即梦' : model}</span></div>
      <div className="create-body">
        <div className="create-sidebar glass">
          <div className="sidebar-section"><label className="field-label">提示词</label><textarea className="prompt-input" placeholder="描述你想要生成的画面..." value={prompt} onChange={e => setPrompt(e.target.value)} rows={5} /></div>
          <div className="sidebar-section"><label className="field-label">负面提示词</label><textarea className="prompt-input negative" placeholder="不希望出现的内容..." value={negPrompt} onChange={e => setNegPrompt(e.target.value)} rows={3} /></div>
          <div className="sidebar-section"><label className="field-label">模型</label>
            <select className="model-select" value={model} onChange={e => setModel(e.target.value)}>
              <option value="jimeng">即梦 (默认)</option><option value="midjourney">Midjourney</option>
              <option value="sd">Stable Diffusion</option><option value="flux">Flux</option>
              <option value="doubao">豆包</option><option value="dalle">DALL-E 3</option>
            </select>
          </div>
          <button className="generate-btn" onClick={handleGenerate} disabled={generating || !prompt.trim()}>{generating ? '⏳ 生成中...' : '✨ 开始生成'}</button>
          {generating && <div className="progress-bar"><div className="progress-fill" /></div>}
          {error && <p className="error-text">{error}</p>}
        </div>
        <div className="create-main">
          <div className="result-header"><h3>生成结果</h3>{images.length > 0 && <span className="result-count">{images.length} 张</span>}</div>
          <div className="image-grid">
            {images.length === 0 && !generating && <p className="empty-hint">输入提示词并点击生成</p>}
            {generating && images.length === 0 && <p className="empty-hint">⏳ AI 正在创作...</p>}
            {images.map((img, i) => (
              <div key={i} className="image-card">
                <img src={img} alt={`#${i + 1}`} className="image-preview" />
                <div className="image-info"><span># {i + 1}</span><span className="image-model">{model}</span></div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── 项目管理 ───
function StoryView() {
  const [stories, setStories] = useState<any[]>([]);
  const [showEditor, setShowEditor] = useState(false);
  const [title, setTitle] = useState(''); const [author, setAuthor] = useState('');
  const [content, setContent] = useState(''); const [mode, setMode] = useState('novel');
  const [status, setStatus] = useState('连载');
  const [importing, setImporting] = useState(false);
  const [search, setSearch] = useState('');

  const load = useCallback(async () => { try { setStories(await invoke<any[]>('list_stories')); } catch (e) { console.error(e); } }, []);
  useEffect(() => { load(); }, [load]);

  const create = async () => {
    if (!title.trim() || !content.trim()) return; setImporting(true);
    try {
      const story = await invoke<any>('create_story', { title: title.trim(), author: author.trim() || null, content: content.trim(), mode });
      setShowEditor(false); load();
      (window as any).__showToast?.('故事创建成功');
      if ((window as any).__navigateToStoryboard) { (window as any).__navigateToStoryboard(story.id); }
    } catch (e) { alert('失败: ' + e); } finally { setImporting(false); }
  };

  const del = async (id: string) => { try { await invoke('delete_story', { id }); load(); } catch (e) { alert('失败: ' + e); } };

  const filtered = stories.filter(s => s.title.includes(search));

  const modeInfo: Record<string, { label: string; desc: string; icon: string; gradient: string }> = {
    novel: { label: '完整小说', desc: '番茄/起点风格', icon: '📖', gradient: 'var(--gradient-primary)' },
    first_person: { label: '第一人称漫剧', desc: '"我"视角，抖音爆款', icon: '🎭', gradient: 'var(--gradient-warm)' },
    third_person: { label: '第三人称动画', desc: '多角色配音，日漫风格', icon: '🎬', gradient: 'var(--gradient-purple)' },
  };

  return (
    <div className="view story-view">
      <div className="story-header">
        <h2>项目管理</h2>
        <div className="story-header-actions">
          <button className="secondary-btn" onClick={() => { setTitle(''); setAuthor(''); setContent(''); setMode('novel'); setStatus('连载'); setShowEditor(true); }}>✍ 写故事</button>
          <button className="primary-btn" onClick={() => setShowEditor(true)}>📖 导入</button>
        </div>
      </div>
      {showEditor && (
        <div className="import-panel glass">
          <h3>{title || content ? '编辑故事' : '新建故事'}</h3>
          <div className="import-field"><label>标题</label><input value={title} onChange={e => setTitle(e.target.value)} placeholder="故事标题" /></div>
          <div className="import-field"><label>作者</label><input value={author} onChange={e => setAuthor(e.target.value)} placeholder="作者（选填）" /></div>
          <div className="mode-selector"><label>创作模式</label>
            <div className="mode-options">
              {Object.entries(modeInfo).map(([k, v]) => (
                <div key={k} className={`mode-option ${mode === k ? 'active' : ''}`} onClick={() => setMode(k)}>
                  <span className="mode-icon">{v.icon}</span>
                  <span className="mode-label">{v.label}</span>
                  <span className="mode-desc">{v.desc}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="import-field"><label>正文</label>
            <textarea value={content} onChange={e => setContent(e.target.value)} rows={8} />
          </div>
          <div className="status-selector"><label>状态</label>
            <div className="status-options">
              <button className={`status-btn ${status === '连载' ? 'active' : ''}`} onClick={() => setStatus('连载')}>📖 连载中</button>
              <button className={`status-btn ${status === '完结' ? 'active' : ''}`} onClick={() => setStatus('完结')}>✅ 已完结</button>
            </div>
          </div>
          <div className="import-actions">
            <button className="primary-btn" onClick={create} disabled={importing || !title.trim() || !content.trim()}>{importing ? '⏳ 创建中...' : '✨ 创建故事'}</button>
            <button className="secondary-btn" onClick={() => setShowEditor(false)}>取消</button>
          </div>
        </div>
      )}
      <div className="story-search"><input placeholder="搜索故事..." value={search} onChange={e => setSearch(e.target.value)} /></div>
      <div className="story-list">
        {filtered.map(s => {
          const mi = modeInfo[s.mode] || modeInfo.novel;
          const scenesCount = s.scenes?.length || 0;
          const doneCount = s.scenes?.filter((sc: any) => sc.status === 'Done').length || 0;
          return (
            <div key={s.id} className="story-card glass" onClick={() => { if ((window as any).__navigateToStoryboard) (window as any).__navigateToStoryboard(s.id); }}>
              <div className="story-card-top">
                <span className="mode-tag" style={{ background: mi.gradient }}>{mi.icon} {mi.label}</span>
                <span className="story-status-badge">{s.status || '连载'}</span>
              </div>
              <h3 className="story-card-title">{s.title}</h3>
              {s.author && <span className="project-author">{s.author}</span>}
              <p className="story-card-desc">{s.content?.slice(0, 120)}...</p>
              <div className="story-card-footer">
                <span>{new Date(s.created_at).toLocaleDateString('zh-CN')}</span>
                <span>{scenesCount} 场景 · {doneCount} 完成</span>
                <div className="story-card-actions">
                  <button className="tiny-btn" title="编辑" onClick={e => { e.stopPropagation(); setTitle(s.title); setAuthor(s.author || ''); setContent(s.content); setMode(s.mode || 'novel'); setShowEditor(true); }}>✏</button>
                  <button className="tiny-btn del" onClick={e => { e.stopPropagation(); del(s.id); }}>🗑</button>
                </div>
              </div>
            </div>
          );
        })}
        {filtered.length === 0 && <p className="empty-hint">暂无项目</p>}
      </div>
    </div>
  );
}

// ─── 角色管理 ───
function CharactersView() {
  const [characters, setCharacters] = useState<any[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState(''); const [desc, setDesc] = useState('');
  const [category, setCategory] = useState('配角'); const [voice, setVoice] = useState('');
  const [color, setColor] = useState('#0078d7');
  const [speed, setSpeed] = useState(1.0);
  const [pitch, setPitch] = useState(0);
  const [emotion, setEmotion] = useState('default');
  const [emotionIntensity, setEmotionIntensity] = useState(50);
  const [testText, setTestText] = useState('你好，我是你的专属配音角色。');
  const [playing, setPlaying] = useState(false);

  const load = useCallback(async () => {
    try { setCharacters(await invoke<any[]>('list_characters')); } catch (e) { console.error(e); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const resetForm = () => {
    setName(''); setDesc(''); setCategory('配角'); setVoice('');
    setColor('#0078d7'); setSpeed(1.0); setPitch(0);
    setEmotion('default'); setEmotionIntensity(50);
    setEditingId(null); setShowAdd(false);
  };

  const openEdit = (c: any) => {
    setName(c.name); setDesc(c.description); setCategory(c.category);
    setVoice(c.voice || ''); setColor(c.color || '#0078d7');
    setEditingId(c.id); setShowAdd(true);
  };

  const save = async () => {
    if (!name.trim() || !desc.trim()) return;
    try {
      await invoke('save_character', {
        character: {
          id: editingId || crypto.randomUUID(), name: name.trim(), description: desc.trim(),
          category, voice: voice.trim() || null, image_path: null,
          color: color, created_at: new Date().toISOString(),
        }
      });
      resetForm(); load();
    } catch (e) { alert('失败: ' + e); }
  };

  const deleteCharacter = async (id: string) => {
    try { await invoke('delete_character', { id }); load(); } catch (e) { alert('删除失败: ' + e); }
  };

  const playTest = async () => {
    if (!voice || !testText.trim() || playing) return;
    setPlaying(true);
    try {
      await invoke<string>('tts_preview', { voice, text: testText.trim(), speed, pitch });
      setTimeout(() => setPlaying(false), Math.max(2000, testText.length * 100));
    } catch (e) { console.error('试音失败:', e); setPlaying(false); }
  };

  const categories = ['主角', '配角', '反派', '女主', '男主', '萌娃', '兽人', '系统', '老人', '其他'];
  const voiceOptions = [
    { id: 'zh-CN-YunxiNeural', label: '云希（男·阳光）' },
    { id: 'zh-CN-YunyangNeural', label: '云扬（男·沉稳）' },
    { id: 'zh-CN-YunjianNeural', label: '云健（男·激昂）' },
    { id: 'zh-CN-YunxiaNeural', label: '云夏（男·可爱）' },
    { id: 'zh-HK-WanLungNeural', label: '云龙（粤语男）' },
    { id: 'zh-TW-YunJheNeural', label: '云哲（台语男）' },
    { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓（女·温柔）' },
    { id: 'zh-CN-XiaoyiNeural', label: '晓伊（女·活泼）' },
    { id: 'zh-CN-liaoning-XiaobeiNeural', label: '晓北（东北话女）' },
    { id: 'zh-CN-shaanxi-XiaoniNeural', label: '晓妮（陕西话女）' },
    { id: 'zh-HK-HiuGaaiNeural', label: '晓佳（粤语女）' },
    { id: 'zh-HK-HiuMaanNeural', label: '晓文（粤语女）' },
    { id: 'zh-TW-HsiaoChenNeural', label: '晓臻（台语女）' },
    { id: 'zh-TW-HsiaoYuNeural', label: '晓雨（台语女）' },
  ];

  return (
    <div className="view characters-view">
      <div className="characters-header">
        <h2>角色管理</h2>
        <button className="primary-btn" onClick={() => resetForm()}>➕ 添加角色</button>
      </div>

      {showAdd && (
        <div className="add-character-panel glass">
          <h3>{editingId ? '编辑角色' : '新建角色'}</h3>
          <div className="import-field"><label>角色名</label><input value={name} onChange={e => setName(e.target.value)} placeholder="如：林北、小红..." /></div>
          <div className="import-field"><label>外貌/性格描述</label><textarea value={desc} onChange={e => setDesc(e.target.value)} placeholder="用于 AI 生图时的外貌/服装/气质描述..." rows={3} /></div>
          <div className="char-form-row">
            <div className="char-field">
              <label>分类</label>
              <select value={category} onChange={e => setCategory(e.target.value)}>
                {categories.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="char-field color-field">
              <label>主题色</label>
              <div className="color-picker-wrap">
                <input type="color" value={color} onChange={e => setColor(e.target.value)} />
                <span className="color-hex">{color}</span>
              </div>
            </div>
          </div>
          <div className="voice-panel">
            <div className="voice-section-title">🎤 配音设置</div>
            <div className="import-field"><label>配音声音</label>
              <select value={voice} onChange={e => setVoice(e.target.value)}>
                <option value="">无配音</option>
                {voiceOptions.map(v => <option key={v.id} value={v.id}>{v.label}</option>)}
              </select>
            </div>
            {voice && (
              <>
                <div className="voice-test-row">
                  <input className="voice-test-input" value={testText} onChange={e => setTestText(e.target.value)} placeholder="输入试听文本..." />
                  <button className="test-voice-btn" onClick={playTest} title={playing ? '播放中' : '试听'}>{playing ? '⏸' : '▶'}</button>
                </div>
                <div className="voice-slider-row">
                  <div className="voice-slider-item">
                    <label>语速 <span className="slider-val">{speed}x</span></label>
                    <input type="range" min="0.5" max="2.0" step="0.05" value={speed} onChange={e => setSpeed(parseFloat(e.target.value))} />
                  </div>
                  <div className="voice-slider-item">
                    <label>语调 <span className="slider-val">{pitch}Hz</span></label>
                    <input type="range" min="-50" max="50" step="1" value={pitch} onChange={e => setPitch(parseInt(e.target.value))} />
                  </div>
                </div>
                <div className="voice-slider-row">
                  <div className="voice-slider-item">
                    <label>情绪</label>
                    <select value={emotion} onChange={e => setEmotion(e.target.value)}>
                      <option value="default">默认</option>
                      <option value="happy">欢快</option>
                      <option value="angry">生气</option>
                      <option value="sad">悲伤</option>
                      <option value="fear">恐惧</option>
                      <option value="surprise">惊讶</option>
                      <option value="calm">平静</option>
                      <option value="excited">激动</option>
                    </select>
                  </div>
                  <div className="voice-slider-item">
                    <label>情绪强度 <span className="slider-val">{emotionIntensity}%</span></label>
                    <input type="range" min="0" max="100" step="5" value={emotionIntensity} onChange={e => setEmotionIntensity(parseInt(e.target.value))} />
                  </div>
                </div>
              </>
            )}
          </div>
          <div className="import-actions">
            <button className="primary-btn" onClick={save} disabled={!name.trim() || !desc.trim()}>{editingId ? '💾 保存' : '✨ 添加'}</button>
            <button className="secondary-btn" onClick={resetForm}>取消</button>
          </div>
        </div>
      )}

      <div className="characters-table-wrap glass">
        <table className="characters-table">
          <thead>
            <tr>
              <th style={{ width: 40 }}></th>
              <th>角色名</th>
              <th>分类</th>
              <th>外貌描述</th>
              <th>配音</th>
              <th style={{ width: 100 }}>操作</th>
            </tr>
          </thead>
          <tbody>
            {characters.map((c, i) => (
              <tr key={c.id}>
                <td><span className="table-avatar" style={{ background: c.color || '#555' }}>{c.category === '主角' ? '⭐' : '👤'}</span></td>
                <td><strong>{c.name}</strong></td>
                <td><span className="char-category">{c.category}</span></td>
                <td className="desc-cell">{c.description?.slice(0, 60)}{c.description?.length > 60 ? '...' : ''}</td>
                <td>{c.voice ? <span className="char-voice">🎤 {voiceOptions.find(v => v.id === c.voice)?.label || c.voice}</span> : <span className="dim">—</span>}</td>
                <td>
                  <div className="table-actions">
                    {c.voice && <button className="tiny-btn" title="试音" onClick={async (e) => {
                      const btn = e.currentTarget;
                      btn.textContent = '⏸';
                      btn.style.opacity = '0.6';
                      try { await invoke<string>('tts_preview', { voice: c.voice, text: `你好，我是${c.name}`, speed: 1.0, pitch: 0 }); }
                      catch(e) {}
                      setTimeout(() => { btn.textContent = '▶'; btn.style.opacity = '1'; }, 2000);
                    }}>▶</button>}
                    <button className="tiny-btn" title="编辑" onClick={() => openEdit(c)}>✏</button>
                    <button className="tiny-btn del" title="删除" onClick={() => deleteCharacter(c.id)}>✕</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {characters.length === 0 && <p className="empty-hint" style={{ padding: 40 }}>暂无角色，点击"添加角色"创建</p>}
      </div>
    </div>
  );
}

// ─── 分镜管理 ───
function StoryboardView() {
  const [stories, setStories] = useState<any[]>([]);
  const [selectedStory, setSelectedStory] = useState<string | null>(null);
  const [scenes, setScenes] = useState<any[]>([]);
  const [editingScene, setEditingScene] = useState<string | null>(null);
  const [models, setModels] = useState<string>('jimeng');
  const [generating, setGenerating] = useState(false);
  const [characters, setCharacters] = useState<any[]>([]);
  const [showChars, setShowChars] = useState(false);
  const [smartProgress, setSmartProgress] = useState(0);
  const [smartRunning, setSmartRunning] = useState(false);
  const [imageGenerating, setImageGenerating] = useState(false);

  const load = useCallback(async () => {
    try { setStories(await invoke<any[]>('list_stories')); } catch (e) { console.error(e); }
    // 检测是否有待加载的故事ID
    const pendingId = localStorage.getItem('pending_storyboard');
    if (pendingId) {
      localStorage.removeItem('pending_storyboard');
      setTimeout(() => loadScenes(pendingId), 100);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const loadScenes = async (storyId: string) => {
    setSelectedStory(storyId);
    setShowChars(false);
    setSmartProgress(0);
    try {
      const story = await invoke<any>('get_story', { id: storyId });
      // 加载角色
      try { setCharacters(await invoke<any[]>('list_characters')); } catch(e) {}
      if (story.scenes && story.scenes.length > 0) {
        setScenes(story.scenes);
      } else {
        const autoScenes = generateAutoScenes(story);
        setScenes(autoScenes);
        await invoke('save_story_scenes', { storyId, scenes: autoScenes });
      }
    } catch (e) { console.error(e); }
  };

  const generateAutoScenes = (story: any) => {
    const paragraphs = story.content?.split(/\n\n+|。|！|？/).filter((p: string) => p.trim().length > 20) || [];
    return paragraphs.slice(0, 30).map((p: string, i: number) => ({
      id: crypto.randomUUID(),
      scene_number: i + 1,
      chapter: 1,
      title: `场景 ${i + 1}`,
      content: p.trim(),
      prompt: p.trim().slice(0, 200),
      original_prompt: p.trim().slice(0, 200),
      characters: story.characters?.map((c: any) => c.name) || [],
      narrator_text: null,
      dialogue: [],
      style: null,
      image_path: null,
      subtitles: null,
      subtitles_formatted: null,
      status: 'Pending',
    }));
  };

  const updateScene = async (sceneId: string, field: string, value: any) => {
    const updated = scenes.map(s => s.id === sceneId ? { ...s, [field]: value } : s);
    setScenes(updated);
    if (selectedStory) {
      await invoke('save_story_scenes', { storyId: selectedStory, scenes: updated });
    }
  };

  const generateAll = async () => {
    if (!selectedStory) return;
    setGenerating(true);
    const pendingIds = scenes.filter(s => s.status !== 'Done').map(s => s.id);
    for (const sceneId of pendingIds) {
      await updateScene(sceneId, 'status', 'Generating');
      try {
        // 暂时模拟生图
        await new Promise(r => setTimeout(r, 500));
        await updateScene(sceneId, 'status', 'Done');
        await updateScene(sceneId, 'image_path', '/tmp/mock_image.png');
      } catch (e) {
        await updateScene(sceneId, 'status', 'Failed');
      }
    }
    setGenerating(false);
  };

  const selectedStories = selectedStory
    ? stories.filter(s => s.id === selectedStory)
    : [];

  if (selectedStory && selectedStories.length > 0) {
    const story = selectedStories[0];
    return (
      <div className="view storyboard-detail-view">
        <div className="storyboard-detail-header">
          <button className="back-btn" onClick={() => setSelectedStory(null)}>← 返回</button>
          <h2>{story.title}</h2>
          <div className="storyboard-header-actions">
            <button className="secondary-btn" onClick={() => setShowChars(!showChars)}>👤 {showChars ? '关闭角色' : '角色'}</button>
            <select value={models} onChange={e => setModels(e.target.value)} style={{ width: 120 }}>
              <option value="jimeng">即梦</option>
              <option value="midjourney">Midjourney</option>
              <option value="sd">Stable Diffusion</option>
              <option value="flux">Flux</option>
            </select>
            <button className="primary-btn" onClick={async () => {
              if (smartRunning) return;
              setSmartRunning(true); setSmartProgress(0);
              try {
                // 获取 DeepSeek API Key
                const keys = await invoke<Array<[string, string]>>('list_api_keys');
                const deepseekKey = keys.find(([p]) => p === 'deepseek')?.[1] || keys.find(([p]) => p === 'openai')?.[1] || '';
                if (!deepseekKey) {
                  (window as any).__showToast?.('请先在设置中配置 DeepSeek API Key');
                  setSmartRunning(false); return;
                }
                const allContent = scenes.map(s => s.content).join('\n');
                const result = await invoke<string>('smart_storyboard', {
                  apiKey: deepseekKey,
                  content: allContent.slice(0, 8000),
                });
                // 解析 JSON
                const parsed = JSON.parse(result);
                if (Array.isArray(parsed)) {
                  const updated = scenes.map((s, i) => ({
                    ...s,
                    subtitle: parsed[i]?.subtitle || s.content,
                    prompt: parsed[i]?.prompt || s.prompt,
                    characters: parsed[i]?.characters || s.characters,
                  }));
                  setScenes(updated);
                  if (selectedStory) await invoke('save_story_scenes', { storyId: selectedStory, scenes: updated });
                  setSmartProgress(100);
                  (window as any).__showToast?.(`智能分镜完成: ${parsed.length} 个场景`);
                }
              } catch(e: any) {
                (window as any).__showToast?.('智能分镜失败: ' + String(e).slice(0, 60));
              }
              setSmartRunning(false);
            }} disabled={smartRunning}>🧠 智能分镜</button>
            <div className="smart-progress-wrap">
              {smartRunning && <div className="smart-progress-bar"><div className="smart-progress-fill" style={{ width: `${smartProgress}%` }} /></div>}
              {smartRunning && <span className="smart-progress-text">{smartProgress}%</span>}
            </div>
            <button className="save-btn" onClick={async () => {
              if (!selectedStory) return;
              setImageGenerating(true);
              const pendingIds = scenes.filter(s => s.status !== 'Done').map(s => s.id);
              for (const sceneId of pendingIds) {
                await updateScene(sceneId, 'status', 'Generating');
                try {
                  await new Promise(r => setTimeout(r, 500));
                  await updateScene(sceneId, 'status', 'Done');
                  await updateScene(sceneId, 'image_path', '/tmp/mock.png');
                } catch (e) { await updateScene(sceneId, 'status', 'Failed'); }
              }
              setImageGenerating(false);
              (window as any).__showToast?.('生图完成');
            }} disabled={imageGenerating}>{imageGenerating ? '⏳ 生图中...' : '🎨 生图'}</button>
          </div>
        </div>
        {showChars && (
          <div className="storyboard-chars-bar glass">
            {characters.map((c: any, i: number) => (
              <span key={i} className="storyboard-char-chip" style={{ borderColor: c.color || '#555' }}>
                {c.name}
                {c.voice && <span className="chip-voice">🎤</span>}
              </span>
            ))}
            {characters.length === 0 && <span className="dim">暂无角色，前往角色管理添加</span>}
          </div>
        )}
        <div className="storyboard-table-wrap glass">
          <table className="storyboard-table">
            <thead>
              <tr>
                <th style={{ width: 40 }}>#</th>
                <th style={{ width: 120 }}>字幕</th>
                <th style={{ width: 100 }}>角色</th>
                <th style={{ width: 200 }}>提示词</th>
                <th style={{ width: 80 }}>图片</th>
                <th style={{ width: 80 }}>状态</th>
                <th style={{ width: 80 }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {scenes.map((scene, i) => (
                <tr key={scene.id} className={scene.status === 'Generating' ? 'row-generating' : ''}>
                  <td className="cell-center">{scene.scene_number}</td>
                  <td>
                    {editingScene === scene.id
                      ? <input className="inline-input" value={scene.content} onChange={e => updateScene(scene.id, 'content', e.target.value)} onBlur={() => setEditingScene(null)} autoFocus />
                      : <span onClick={() => setEditingScene(scene.id)} className="editable-cell">{scene.content?.slice(0, 30)}...</span>
                    }
                  </td>
                  <td>
                    <div className="scene-chars">
                      {scene.characters?.slice(0, 2).map((c: string, ci: number) => (
                        <span key={ci} className="scene-char-tag">{c}</span>
                      ))}
                      {scene.characters?.length > 2 && <span className="scene-char-more">+{scene.characters.length - 2}</span>}
                    </div>
                  </td>
                  <td className="desc-cell">{scene.prompt?.slice(0, 40)}...</td>
                  <td className="cell-center">
                    {scene.image_path
                      ? <span className="scene-image-preview">🖼</span>
                      : <span className="dim">—</span>
                    }
                  </td>
                  <td className="cell-center">
                    {scene.status === 'Pending' && <span className="status-tag status-pending">待生图</span>}
                    {scene.status === 'Generating' && <span className="status-tag status-generating">⏳ 生成中</span>}
                    {scene.status === 'Done' && <span className="status-tag status-done">✅ 完成</span>}
                    {scene.status === 'Failed' && <span className="status-tag status-failed">❌ 失败</span>}
                  </td>
                  <td className="cell-center">
                    <div className="table-actions">
                      <button className="tiny-btn" title="重新生图" onClick={() => updateScene(scene.id, 'status', 'Pending')}>🔄</button>
                      <button className="tiny-btn del" title="删除" onClick={() => setScenes(scenes.filter(s => s.id !== scene.id))}>✕</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="storyboard-summary">
          <span>共 {scenes.length} 个场景</span>
          <span>已完成 {scenes.filter(s => s.status === 'Done').length}</span>
          <span>待生图 {scenes.filter(s => s.status === 'Pending').length}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="view storyboard-view">
      <h2>🎬 分镜管理</h2>
      <p className="home-desc">选择一个故事，进入它的分镜编辑界面</p>
      <div className="story-list">
        {stories.map(s => (
          <div key={s.id} className="story-card glass" onClick={() => loadScenes(s.id)}>
            <div className="story-card-header">
              <h4>{s.title}</h4>
              <span className="story-card-count">{s.scenes?.length || 0} 场景</span>
            </div>
            <p className="story-card-desc">{s.content?.slice(0, 100)}...</p>
            <div className="story-card-footer">
              <span>{new Date(s.created_at).toLocaleDateString('zh-CN')}</span>
            </div>
          </div>
        ))}
        {stories.length === 0 && <p className="empty-hint">还没有故事，先去创建故事</p>}
      </div>
    </div>
  );
}

// ─── 导出 ───
function ExportView() {
  const [stories, setStories] = useState<any[]>([]);
  const [selectedStory, setSelectedStory] = useState<string | null>(null);
  const [scenes, setScenes] = useState<any[]>([]);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => { try { setStories(await invoke<any[]>('list_stories')); } catch (e) { console.error(e); } }, []);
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
      const result = await invoke<string>('export_storyboard', {
        storyId: selectedStory,
        scenes: scenes.filter(s => s.status === 'Done')
      });
      (window as any).__showToast?.('导出完成');
    } catch (e: any) {
      (window as any).__showToast?.('导出失败: ' + e);
    }
    setExporting(false);
  };

  if (selectedStory) {
    const done = scenes.filter(s => s.status === 'Done').length;
    return (
      <div className="view export-view">
        <button className="back-btn" onClick={() => setSelectedStory(null)}>← 返回</button>
        <h2>📤 导出</h2>
        <div className="export-info glass">
          <p>故事ID: {selectedStory.slice(0, 8)}</p>
          <p>总场景: {scenes.length}</p>
          <p>已完成: {done}</p>
          <p>未完成: {scenes.length - done}</p>
        </div>
        <button className="primary-btn" onClick={handleExport} disabled={exporting || done === 0}>
          {exporting ? '⏳ 导出中...' : '📤 导出视频'}
        </button>
      </div>
    );
  }

  return (
    <div className="view export-view">
      <h2>📤 导出</h2>
      <p className="home-desc">选择故事，导出分镜为视频</p>
      <div className="story-list">
        {stories.map(s => (
          <div key={s.id} className="story-card glass" onClick={() => loadScenes(s.id)}>
            <h4>{s.title}</h4>
            <p className="story-card-desc">场景: {s.scenes?.length || 0}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function TrashView() {
  const [items, setItems] = useState<any[]>([]);
  const load = useCallback(async () => { try { setItems(await invoke<any[]>('list_trash')); } catch (e) { console.error(e); } }, []);
  useEffect(() => { load(); }, [load]);
  const restore = async (id: string) => { try { await invoke('restore_from_trash', { id }); load(); } catch (e) { alert('失败: ' + e); } };
  const permanentDel = async (id: string) => { try { await invoke('permanent_delete', { id }); load(); } catch (e) { alert('失败: ' + e); } };

  return (
    <div className="view trash-view">
      <h2>回收站</h2>
      <p className="trash-hint">删除的项目和故事在此保留 7 天，过期自动永久删除</p>
      <div className="trash-list">
        {items.map(item => (
          <div key={item.id} className="trash-card glass">
            <div className="trash-icon">{item.item_type === 'project' ? '📁' : item.item_type === 'story' ? '📖' : '👤'}</div>
            <div className="trash-info">
              <h4>{item.name}</h4>
              <span className="trash-type">{item.item_type === 'project' ? '项目' : item.item_type === 'story' ? '故事' : '角色'}</span>
              <span className="trash-date">删除于 {new Date(item.deleted_at).toLocaleDateString('zh-CN')}</span>
              <span className="trash-expires">7天后 ({new Date(item.expires_at).toLocaleDateString('zh-CN')}) 自动删除</span>
            </div>
            <div className="trash-actions">
              <button className="save-btn" onClick={() => restore(item.id)}>↩ 还原</button>
              <button className="delete-btn" onClick={() => permanentDel(item.id)}>✕ 永久删除</button>
            </div>
          </div>
        ))}
        {items.length === 0 && <p className="empty-hint">回收站为空</p>}
      </div>
    </div>
  );
}

function SettingsView() {
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<'api' | 'local'>('api');
  const [sdPath, setSdPath] = useState('');

  useEffect(() => {
    (async () => {
      try { const r = await invoke<Array<[string, string]>>('list_api_keys'); const k: Record<string, string> = {}; r.forEach(([p, key]) => { k[p] = key; }); setKeys(k); } catch (e) { console.error(e); }
      try { const s = await invoke<string>('get_setting', { key: 'generation_mode' }); if (s) setMode(s as any); } catch (e) {}
      try { const s = await invoke<string>('get_setting', { key: 'sd_path' }); if (s) setSdPath(s); } catch (e) {}
    })();
  }, []);

  const saveKey = async (provider: string) => { const val = keys[provider] || ''; if (!val.trim()) return; try { await invoke('save_api_key', { provider, key: val.trim() }); alert('已保存'); } catch (e: any) { alert('失败: ' + e); } };

  const saveMode = async (m: string) => { try { await invoke('save_setting', { key: 'generation_mode', value: m }); setMode(m as any); } catch (e) { console.error(e); } };
  const saveSdPath = async () => { try { await invoke('save_setting', { key: 'sd_path', value: sdPath }); alert('已保存'); } catch (e) { console.error(e); } };

  const models = [
    { id: 'jimeng', label: '即梦' }, { id: 'midjourney', label: 'Midjourney' },
    { id: 'sd', label: 'Stable Diffusion' }, { id: 'flux', label: 'Flux' },
    { id: 'doubao', label: '豆包' }, { id: 'dalle', label: 'DALL-E 3' },
    { id: 'deepseek', label: 'DeepSeek (智能分镜)' },
  ];

  return (
    <div className="view settings-view">
      <h2>设置</h2>

      <div className="settings-section glass">
        <h3>⚡ 生成模式</h3>
        <div className="mode-switch">
          <button className={`mode-btn ${mode === 'api' ? 'active' : ''}`} onClick={() => saveMode('api')}>
            <span className="mode-btn-icon">☁</span>
            <span className="mode-btn-label">远程 API</span>
            <span className="mode-btn-desc">调用云端服务生成</span>
          </button>
          <button className={`mode-btn ${mode === 'local' ? 'active' : ''}`} onClick={() => saveMode('local')}>
            <span className="mode-btn-icon">💻</span>
            <span className="mode-btn-label">本地模型</span>
            <span className="mode-btn-desc">运行本地 SD / Flux</span>
          </button>
        </div>
        {mode === 'local' && (
          <div className="local-sd-settings">
            <div className="setting-item">
              <label>Stable Diffusion WebUI 地址</label>
              <div className="key-input-row">
                <input type="text" placeholder="http://localhost:7860" value={sdPath} onChange={e => setSdPath(e.target.value)} />
                <button className="save-btn" onClick={saveSdPath}>保存</button>
              </div>
              <p className="setting-hint">启动 SD WebUI 时加 --api 参数：python webui.py --api</p>
            </div>
            <div className="setting-item">
              <label>ComfyUI 地址</label>
              <input type="text" placeholder="http://localhost:8188" />
            </div>
          </div>
        )}
      </div>

      {mode === 'api' && (
        <div className="settings-section glass">
          <h3>🔑 API 密钥</h3>
          {models.map(m => (
            <div key={m.id} className="setting-item">
              <label>{m.label}</label>
              <div className="key-input-row">
                <input type="password" placeholder="输入 API Key..." value={keys[m.id] || ''} onChange={e => setKeys({ ...keys, [m.id]: e.target.value })} />
                <button className="save-btn" onClick={() => saveKey(m.id)}>保存</button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="settings-section glass">
        <h3>ℹ 关于</h3>
        <p>愿光传意 AI 漫剧 v0.1.0</p>
        <p>使用人：郭博全 · 莫文灿</p>
      </div>
    </div>
  );
}

export default App;
