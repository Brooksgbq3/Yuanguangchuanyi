import { useEffect, useRef } from 'react';

interface Particle {
  x: number; y: number;
  vx: number; vy: number;
  size: number;
  baseAlpha: number;
  hue: number;
  phase: number;
  freq: number;
  twinklePhase: number;
  twinkleSpeed: number;
}

export default function ParticleBg() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let W = window.innerWidth;
    let H = window.innerHeight;
    const resize = () => {
      W = canvas.width = window.innerWidth;
      H = canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener('resize', resize);

    // ── 粒子系统 ──
    const count = Math.min(120, Math.floor((W * H) / 8000));
    const particles: Particle[] = [];

    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      // 速度降低 10%（原 0.2~0.8 → 0.18~0.72）
      const speed = 0.18 + Math.random() * 0.54;
      // 淡蓝(210) → 深蓝(240)
      const hue = Math.random() > 0.45 ? 270 : 240;
      particles.push({
        x: Math.random() * W,
        y: Math.random() * H,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 2 + Math.random() * 3.5,
        baseAlpha: 0.25 + Math.random() * 0.45,
        hue,
        phase: Math.random() * Math.PI * 2,
        freq: 0.006 + Math.random() * 0.012,
        twinklePhase: Math.random() * Math.PI * 2,
        twinkleSpeed: 0.03 + Math.random() * 0.06,
      });
    }

    let mx = -9999, my = -9999;
    const onMove = (e: MouseEvent) => { mx = e.clientX; my = e.clientY; };
    window.addEventListener('mousemove', onMove);

    let frame = 0;
    let animId = 0;
    const draw = () => {
      animId = requestAnimationFrame(draw);
      frame++;
      ctx.clearRect(0, 0, W, H);

      // Update particles
      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;

        if (p.x < -30) p.x = W + 30;
        if (p.x > W + 30) p.x = -30;
        if (p.y < -30) p.y = H + 30;
        if (p.y > H + 30) p.y = -30;

        // Random walk (比例同步降低)
        if (frame % 100 === Math.floor(p.phase * 8) % 100) {
          const a = Math.random() * Math.PI * 2;
          const s = 0.036 + Math.random() * 0.108;
          p.vx += Math.cos(a) * s;
          p.vy += Math.sin(a) * s;
          const sp = Math.hypot(p.vx, p.vy);
          if (sp > 0.81) { p.vx = (p.vx / sp) * 0.81; p.vy = (p.vy / sp) * 0.81; }
        }

        // Mouse repulsion
        const dx = p.x - mx;
        const dy = p.y - my;
        const dist = Math.hypot(dx, dy);
        if (dist < 120) {
          const force = ((120 - dist) / 120) * 0.7;
          p.vx += (dx / dist) * force * 0.08;
          p.vy += (dy / dist) * force * 0.08;
          const sp2 = Math.hypot(p.vx, p.vy);
          if (sp2 > 1.35) { p.vx = (p.vx / sp2) * 1.35; p.vy = (p.vy / sp2) * 1.35; }
        }

        // 速度衰减同步降低 10%
        p.vx *= 0.9973;
        p.vy *= 0.9973;

        // 呼吸脉动
        const pulse = 0.5 + 0.5 * Math.sin(frame * p.freq + p.phase);
        const alpha = p.baseAlpha * (0.6 + 0.4 * pulse);

        // 闪烁效果（叠加）
        const twinkle = 0.6 + 0.4 * Math.sin(frame * p.twinkleSpeed + p.twinklePhase);

        // Glow
        const r = p.size * 4;
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
        g.addColorStop(0, `hsla(${p.hue}, 85%, 65%, ${alpha * twinkle})`);
        g.addColorStop(0.3, `hsla(${p.hue}, 75%, 55%, ${alpha * 0.4 * twinkle})`);
        g.addColorStop(1, `hsla(${p.hue}, 60%, 45%, 0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();

        // Core（闪烁更明显）
        ctx.fillStyle = `hsla(${p.hue}, 95%, 78%, ${alpha * 0.8 * twinkle})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * 0.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // 2. Connection lines
      const maxDist = 130;
      for (let i = 0; i < particles.length; i++) {
        for (let j = i + 1; j < particles.length; j++) {
          const a = particles[i];
          const b = particles[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const d = Math.hypot(dx, dy);
          if (d < maxDist) {
            const t = 1 - d / maxDist;
            const avgAlpha = t * 0.2205 * (0.5 + 0.3 * Math.sin(frame * a.freq + a.phase) + 0.5 + 0.3 * Math.sin(frame * b.freq + b.phase)) * 0.5;
            const mixedHue = a.hue * 0.5 + b.hue * 0.5;
            ctx.strokeStyle = `hsla(${mixedHue}, 70%, 60%, ${avgAlpha})`;
            ctx.lineWidth = 0.5;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
      }
    };
    draw();

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('mousemove', onMove);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: 'fixed',
        top: 0, left: 0,
        width: '100vw',
        height: '100vh',
        zIndex: 0,
        pointerEvents: 'none',
        background: 'transparent',
      }}
    />
  );
}
