import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Circle, Download, Eraser, Pencil, Square, StickyNote, Trash2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import type { CollabCanvasStroke } from '../types/database';

type CanvasTool = 'stroke' | 'rect' | 'circle' | 'sticky';

const COLORS = ['#60a5fa', '#34d399', '#a78bfa', '#fbbf24', '#f87171', '#f8fafc'];

export const CollaborationCanvas: React.FC<{ boardId: string; boardTitle: string }> = ({ boardId, boardTitle }) => {
  const { user } = useAuth();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [strokes, setStrokes] = useState<CollabCanvasStroke[]>([]);
  const [tool, setTool] = useState<CanvasTool>('stroke');
  const [color, setColor] = useState('#60a5fa');
  const [width, setWidth] = useState(3);
  const [stickyText, setStickyText] = useState('');
  const drawingRef = useRef<{ active: boolean; pts: Array<{ x: number; y: number }>; start?: { x: number; y: number } }>({
    active: false,
    pts: [],
  });

  const loadStrokes = useCallback(async () => {
    const { data } = await supabase
      .from('collab_canvas_strokes')
      .select('*')
      .eq('board_id', boardId)
      .order('created_at', { ascending: true })
      .limit(300);
    setStrokes((data ?? []) as unknown as CollabCanvasStroke[]);
  }, [boardId]);

  useEffect(() => {
    void loadStrokes();
    const ch = supabase
      .channel(`canvas:${boardId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'collab_canvas_strokes', filter: `board_id=eq.${boardId}` },
        () => void loadStrokes(),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [boardId, loadStrokes]);

  const redraw = useCallback(
    (previewPts?: Array<{ x: number; y: number }>) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.fillStyle = '#070b14';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Subtle architectural grid
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
      ctx.lineWidth = 1;
      for (let x = 24; x < canvas.width; x += 24) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, canvas.height);
        ctx.stroke();
      }
      for (let y = 24; y < canvas.height; y += 24) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(canvas.width, y);
        ctx.stroke();
      }

      const drawItem = (s: { kind: string; color: string; stroke_width: number; payload: Record<string, unknown> }) => {
        ctx.strokeStyle = s.color;
        ctx.fillStyle = s.color;
        ctx.lineWidth = s.stroke_width;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        if (s.kind === 'stroke') {
          const pts = (s.payload.points as Array<{ x: number; y: number }>) ?? [];
          if (pts.length < 2) return;
          ctx.beginPath();
          ctx.moveTo(pts[0].x, pts[0].y);
          for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
          ctx.stroke();
        } else if (s.kind === 'rect') {
          const x = Number(s.payload.x ?? 0);
          const y = Number(s.payload.y ?? 0);
          const w = Number(s.payload.w ?? 0);
          const h = Number(s.payload.h ?? 0);
          ctx.strokeRect(x, y, w, h);
        } else if (s.kind === 'circle') {
          const cx = Number(s.payload.cx ?? 0);
          const cy = Number(s.payload.cy ?? 0);
          const r = Number(s.payload.r ?? 10);
          ctx.beginPath();
          ctx.arc(cx, cy, Math.max(4, r), 0, Math.PI * 2);
          ctx.stroke();
        } else if (s.kind === 'sticky') {
          const x = Number(s.payload.x ?? 40);
          const y = Number(s.payload.y ?? 40);
          const text = String(s.payload.text ?? '');
          ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
          ctx.fillRect(x, y, 160, 56);
          ctx.strokeStyle = s.color;
          ctx.lineWidth = 2;
          ctx.strokeRect(x, y, 160, 56);
          ctx.fillStyle = '#f8fafc';
          ctx.font = '600 12px Inter, sans-serif';
          ctx.fillText(text.slice(0, 26), x + 10, y + 24);
          if (text.length > 26) ctx.fillText(text.slice(26, 52), x + 10, y + 42);
        }
      };

      strokes.forEach(drawItem);

      if (previewPts && previewPts.length >= 2) {
        if (tool === 'stroke') {
          drawItem({ kind: 'stroke', color, stroke_width: width, payload: { points: previewPts } });
        } else if (tool === 'rect') {
          const a = previewPts[0];
          const b = previewPts[previewPts.length - 1];
          drawItem({ kind: 'rect', color, stroke_width: width, payload: { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y } });
        } else if (tool === 'circle') {
          const a = previewPts[0];
          const b = previewPts[previewPts.length - 1];
          drawItem({ kind: 'circle', color, stroke_width: width, payload: { cx: a.x, cy: a.y, r: Math.hypot(b.x - a.x, b.y - a.y) } });
        }
      }
    },
    [strokes, tool, color, width],
  );

  useEffect(() => {
    redraw();
  }, [redraw]);

  const toCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.round(((e.clientX - rect.left) / rect.width) * canvas.width),
      y: Math.round(((e.clientY - rect.top) / rect.height) * canvas.height),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!user?.id) return;
    const pt = toCanvasPoint(e);
    if (tool === 'sticky') {
      const label = stickyText.trim() || 'Team Note';
      setStickyText('');
      void supabase.from('collab_canvas_strokes').insert({
        board_id: boardId,
        author_id: user.id,
        kind: 'sticky',
        color,
        stroke_width: 2,
        payload: { x: Math.max(8, pt.x - 80), y: Math.max(8, pt.y - 28), text: label },
      });
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = { active: true, pts: [pt], start: pt };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current.active) return;
    const pt = toCanvasPoint(e);
    if (tool === 'stroke') {
      drawingRef.current.pts.push(pt);
    } else {
      drawingRef.current.pts = [drawingRef.current.start!, pt];
    }
    redraw(drawingRef.current.pts);
  };

  const handlePointerUp = async () => {
    if (!drawingRef.current.active || !user?.id) return;
    const pts = drawingRef.current.pts;
    drawingRef.current = { active: false, pts: [] };
    if (pts.length < 2) return;

    let payload: Record<string, unknown> = {};
    if (tool === 'stroke') {
      // Decimate dense strokes to keep DB payload crisp & fast
      const sampled = pts.filter((_, i) => i === 0 || i === pts.length - 1 || i % 2 === 0).slice(0, 120);
      payload = { points: sampled };
    } else if (tool === 'rect') {
      const a = pts[0];
      const b = pts[pts.length - 1];
      payload = { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
    } else if (tool === 'circle') {
      const a = pts[0];
      const b = pts[pts.length - 1];
      payload = { cx: a.x, cy: a.y, r: Math.round(Math.hypot(b.x - a.x, b.y - a.y)) };
    }

    await supabase.from('collab_canvas_strokes').insert({
      board_id: boardId,
      author_id: user.id,
      kind: tool,
      color,
      stroke_width: width,
      payload,
    });
  };

  const handleUndo = async () => {
    const mine = [...strokes].reverse().find((s) => s.author_id === user?.id);
    if (!mine) return;
    await supabase.from('collab_canvas_strokes').delete().eq('id', mine.id);
  };

  const handleClearMine = async () => {
    if (!user?.id) return;
    await supabase.from('collab_canvas_strokes').delete().eq('board_id', boardId).eq('author_id', user.id);
  };

  const handleExportPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `zunivo-canvas-${boardTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'board'}.png`;
    a.click();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className={`z-btn z-btn-sm ${tool === 'stroke' ? 'z-btn-primary' : 'z-btn-secondary'}`} onClick={() => setTool('stroke')}>
            <Pencil size={13} /> Pen
          </button>
          <button type="button" className={`z-btn z-btn-sm ${tool === 'rect' ? 'z-btn-primary' : 'z-btn-secondary'}`} onClick={() => setTool('rect')}>
            <Square size={13} /> Box
          </button>
          <button type="button" className={`z-btn z-btn-sm ${tool === 'circle' ? 'z-btn-primary' : 'z-btn-secondary'}`} onClick={() => setTool('circle')}>
            <Circle size={13} /> Circle
          </button>
          <button type="button" className={`z-btn z-btn-sm ${tool === 'sticky' ? 'z-btn-primary' : 'z-btn-secondary'}`} onClick={() => setTool('sticky')}>
            <StickyNote size={13} /> Sticky Note
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c)}
              aria-label={`Color ${c}`}
              style={{
                width: 22,
                height: 22,
                borderRadius: '50%',
                background: c,
                border: color === c ? '2px solid #fff' : '1px solid var(--border-strong)',
              }}
            />
          ))}
          <select className="z-select" style={{ width: 68, padding: '4px 6px' }} value={width} onChange={(e) => setWidth(Number(e.target.value))}>
            <option value={2}>2px</option>
            <option value={4}>4px</option>
            <option value={7}>7px</option>
          </select>
          <button type="button" className="z-btn z-btn-ghost z-btn-sm" onClick={() => void handleUndo()} title="Undo my last stroke">
            <Eraser size={13} /> Undo
          </button>
          <button type="button" className="z-btn z-btn-ghost z-btn-sm" onClick={() => void handleClearMine()} title="Clear my strokes">
            <Trash2 size={13} /> Clear
          </button>
          <button type="button" className="z-btn z-btn-secondary z-btn-sm" onClick={handleExportPng}>
            <Download size={13} /> Export PNG
          </button>
        </div>
      </div>

      {tool === 'sticky' && (
        <input
          className="z-input"
          placeholder="Type sticky note text, then tap anywhere on the canvas to place it..."
          value={stickyText}
          onChange={(e) => setStickyText(e.target.value)}
        />
      )}

      <canvas
        ref={canvasRef}
        width={800}
        height={380}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={() => void handlePointerUp()}
        style={{
          width: '100%',
          height: 'auto',
          aspectRatio: '800 / 380',
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--border-strong)',
          touchAction: 'none',
          cursor: tool === 'sticky' ? 'copy' : 'crosshair',
          background: '#070b14',
        }}
      />
      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
        Synced in real time via Supabase Realtime ({strokes.length} synced element{strokes.length === 1 ? '' : 's'}). Only board owner and authorized collaborators can view or draw.
      </div>
    </div>
  );
};
