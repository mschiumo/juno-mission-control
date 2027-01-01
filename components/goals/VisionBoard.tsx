'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { arrayMove } from '@dnd-kit/sortable';
import {
  ImagePlus,
  Link2,
  Pencil,
  Check,
  X,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Sparkles,
  Plus,
  StickyNote,
  Maximize2,
} from 'lucide-react';
import { type VisionPhoto, VISION_CAPTION_MAX, NOTE_W, NOTE_H } from '@/lib/goals/vision-board';
import { ConfirmDialog } from './GoalModals';

// ── Layout ───────────────────────────────────────────────────────────────────
// Collage = "justified rows": photos are laid left→right at a row's target
// height, each at its own aspect ratio (never cropped); when a row is full it
// is scaled so it spans the container exactly. Target heights cycle so rows
// vary — tall rows make portraits into slim columns, short rows make
// landscapes into wide strips — which gives the dense mosaic feel.
const GAP = 4; // px
const ROW_HEIGHTS = [210, 160, 260, 180, 230, 170];
const JSON_HEADERS = { 'Content-Type': 'application/json' };
const MAX_EDGE = 1800;

type Dims = Record<string, { w: number; h: number }>;
interface Placed {
  photo: VisionPhoto;
  w: number;
  h: number;
}

/** width ÷ height */
function ratioOf(p: VisionPhoto, dims: Dims): number {
  if (p.kind === 'note') return NOTE_W / NOTE_H;
  const d = dims[p.id] ?? (p.w && p.h ? { w: p.w, h: p.h } : null);
  return d ? d.w / d.h : 1;
}

function rowTarget(rowIndex: number, width: number): number {
  const scale = width < 560 ? 0.8 : width < 900 ? 0.85 : 1;
  return ROW_HEIGHTS[rowIndex % ROW_HEIGHTS.length] * scale;
}

/** Narrow containers cap tiles per row, otherwise a portrait beside two landscapes shrinks to a sliver. */
function maxPerRow(width: number): number {
  return width < 560 ? 2 : width < 900 ? 3 : 8;
}

function layoutRows(photos: VisionPhoto[], width: number, dims: Dims, justifyAll = false, targetScale = 1): Placed[][] {
  if (width <= 0 || photos.length === 0) return [];
  const rows: Placed[][] = [];
  let cur: VisionPhoto[] = [];
  let sum = 0;
  const flush = (h: number) => {
    const gaps = GAP * (cur.length - 1);
    const row: Placed[] = cur.map((p) => ({ photo: p, w: ratioOf(p, dims) * h, h }));
    // Absorb float drift into the last tile so the row spans exactly `width`.
    const used = row.slice(0, -1).reduce((a, t) => a + t.w, 0) + gaps;
    if (row.length && used + row[row.length - 1].w > width - 0.5) row[row.length - 1].w = Math.max(24, width - used);
    rows.push(row);
    cur = [];
    sum = 0;
  };
  for (const p of photos) {
    cur.push(p);
    sum += ratioOf(p, dims);
    const target = rowTarget(rows.length, width) * targetScale;
    if (sum * target + GAP * (cur.length - 1) >= width || cur.length >= maxPerRow(width)) {
      flush((width - GAP * (cur.length - 1)) / sum);
    }
  }
  if (cur.length) {
    const target = rowTarget(rows.length, width) * targetScale;
    const full = (width - GAP * (cur.length - 1)) / sum;
    // A sparse last row is justified only if that doesn't blow it up — except
    // in the full-board view, where every row must span so the board reads
    // as one image.
    flush(justifyAll || full <= target * 1.5 ? full : target);
  }
  return rows;
}

/** Downscale + re-encode a picked file in the browser so uploads stay small. */
async function fileToDataUrl(file: File): Promise<{ dataUrl: string; w: number; h: number }> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error(`Can't read ${file.name} — try a JPG, PNG or WebP`);
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();
  return { dataUrl: canvas.toDataURL('image/jpeg', 0.86), w, h };
}

/** Width of a container that may mount later (after loading) — callback ref + ResizeObserver. */
function useContainerWidth() {
  const [width, setWidth] = useState(0);
  const roRef = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLDivElement | null) => {
    roRef.current?.disconnect();
    roRef.current = null;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) setWidth(e.contentRect.width);
    });
    ro.observe(el);
    roRef.current = ro;
  }, []);
  return { ref, width };
}

/** Small stable hash so each tile's sticker sits/tilts the same way every render. */
function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

const PAPER = ['#f5f0e6', '#ffffff', '#f0ebe0'];

// ── Sticker caption ──────────────────────────────────────────────────────────

function Sticker({ id, text, tileW, tileH, interactive, onClick }: { id: string; text: string; tileW: number; tileH: number; interactive: boolean; onClick?: () => void }) {
  const k = hash(id);
  const corner = k % 3; // 0 bottom-left, 1 top-right, 2 bottom-right
  const tilt = ((k % 7) - 3) * 0.8; // −2.4° … 2.4°
  // Scale with the tile's smaller side so slim tiles get a small label, and
  // keep one line (ellipsised) on narrow tiles so the photo stays visible.
  const font = Math.max(9, Math.min(14, Math.min(tileH * 0.065, tileW * 0.075)));
  const narrow = tileW < 190;
  const pos: React.CSSProperties =
    corner === 0 ? { left: 6, bottom: 6 } : corner === 1 ? { right: 6, top: 6 } : { right: 6, bottom: 6 };
  return (
    <div className={`absolute ${interactive ? 'pointer-events-auto' : 'pointer-events-none'}`} style={{ ...pos, maxWidth: Math.max(60, tileW * (narrow ? 0.88 : 0.7)), transform: `rotate(${tilt}deg)` }}>
      <button
        type="button"
        tabIndex={interactive ? 0 : -1}
        onPointerDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onClick?.();
        }}
        className="block text-left max-w-full"
        style={{
          background: PAPER[k % PAPER.length],
          color: '#17191c',
          padding: `${font * 0.3}px ${font * 0.6}px`,
          fontSize: font,
          lineHeight: 1.25,
          fontFamily: 'Georgia, "Times New Roman", serif',
          fontWeight: 600,
          letterSpacing: '0.01em',
          borderRadius: 2,
          boxShadow: '0 2px 6px rgba(0,0,0,0.35), 0 0 0 1px rgba(0,0,0,0.05)',
          cursor: interactive ? 'text' : 'default',
          whiteSpace: narrow ? 'nowrap' : 'normal',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {text}
      </button>
    </div>
  );
}

// ── Note face (shared by the board tile and the full-board modal) ───────────

function NoteFace({ photo, w, h }: { photo: VisionPhoto; w: number; h: number }) {
  const k = hash(photo.id);
  return (
    <div className="absolute inset-0 flex items-center justify-center text-center" style={{ padding: `${h * 0.1}px ${w * 0.08}px` }}>
      <p
        style={{
          color: '#17191c',
          fontFamily: k % 2 ? 'Georgia, "Times New Roman", serif' : 'var(--font-sans), system-ui, sans-serif',
          fontWeight: k % 2 ? 600 : 800,
          textTransform: k % 2 ? 'none' : 'uppercase',
          letterSpacing: k % 2 ? '0' : '0.02em',
          fontSize: Math.max(11, Math.min(30, h * 0.13 - Math.max(0, (photo.caption?.length ?? 0) - 24) * 0.25)),
          lineHeight: 1.2,
        }}
      >
        {photo.caption}
      </p>
    </div>
  );
}

// ── Full-board modal: the whole collage as one image, scaled to fit ─────────

function BoardModal({ photos, dims, onClose, onOpenPhoto }: { photos: VisionPhoto[]; dims: Dims; onClose: () => void; onOpenPhoto: (photo: VisionPhoto) => void }) {
  const [vp, setVp] = useState(() => ({ w: typeof window === 'undefined' ? 1200 : window.innerWidth, h: typeof window === 'undefined' ? 800 : window.innerHeight }));
  useEffect(() => {
    const onResize = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  // Lay the board out at a fixed virtual width, then scale the whole thing
  // so it fits the viewport — every tile stays visible at once.
  const W = vp.w < 640 ? 720 : 1200;
  // Try a range of row scales and keep the layout that covers the most screen
  // once scaled to fit, lightly penalising a last row far from its target
  // height — so the board fills the viewport and ends evenly.
  const availW = vp.w - 32;
  const availH = vp.h - 128;
  const rows = useMemo(() => {
    let best: Placed[][] = [];
    let bestScore = -Infinity;
    for (let k = 0.6; k <= 1.6; k += 0.05) {
      const r = layoutRows(photos, W, dims, true, k);
      if (!r.length) return r;
      const h = r.reduce((acc, row) => acc + row[0].h, 0) + GAP * (r.length - 1);
      const sc = Math.min(availW / W, availH / h);
      const covered = (W * sc * h * sc) / (availW * availH);
      const last = r[r.length - 1];
      const balance = Math.abs(Math.log(last[0].h / (rowTarget(r.length - 1, W) * k)));
      const score = covered - 0.08 * balance;
      if (score > bestScore) {
        bestScore = score;
        best = r;
      }
    }
    return best;
  }, [photos, W, dims, availW, availH]);
  const H = rows.reduce((a, r) => a + (r[0]?.h ?? 0), 0) + GAP * Math.max(0, rows.length - 1);
  const scale = Math.min(availW / W, availH / Math.max(1, H), 1.5);

  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 animate-backdrop-in" onClick={onClose}>
      <div className="absolute inset-0" style={{ background: 'rgba(0,0,0,0.9)', backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)' }} />
      <div className="relative flex flex-col items-center gap-3 animate-zoom-in" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-4" style={{ width: Math.max(280, W * scale) }}>
          <div className="min-w-0">
            <p className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.18em]" style={{ color: 'var(--accent-light)' }}>
              <Sparkles className="w-3 h-3" /> Vision Board
            </p>
            <p className="text-xs" style={{ color: 'rgba(255,255,255,0.5)' }}>
              {photos.length} tile{photos.length !== 1 ? 's' : ''} · click a photo to zoom · Esc to close
            </p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg flex-shrink-0" style={{ color: '#fff', background: 'rgba(255,255,255,0.08)' }} title="Close">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div style={{ width: W * scale, height: H * scale, overflow: 'hidden', borderRadius: 12, boxShadow: '0 40px 120px rgba(0,0,0,0.7), 0 0 0 1px rgba(255,255,255,0.08)' }}>
          <div className="flex flex-col" style={{ width: W, height: H, gap: GAP, transform: `scale(${scale})`, transformOrigin: 'top left', background: 'var(--surface-2)' }}>
            {rows.map((row, ri) => (
              <div key={ri} className="flex" style={{ gap: GAP }}>
                {row.map(({ photo, w, h }) => {
                  const isNote = photo.kind === 'note';
                  return (
                    <div
                      key={photo.id}
                      onClick={() => {
                        if (!isNote) onOpenPhoto(photo);
                      }}
                      className={`relative flex-none overflow-hidden ${isNote ? '' : 'cursor-zoom-in'}`}
                      style={{ width: w, height: h, borderRadius: 3, background: isNote ? PAPER[hash(photo.id) % PAPER.length] : 'var(--surface-3)' }}
                    >
                      {isNote ? (
                        <NoteFace photo={photo} w={w} h={h} />
                      ) : (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img src={photo.src} alt={photo.caption ?? ''} draggable={false} className="block w-full h-full" style={{ objectFit: 'fill' }} />
                      )}
                      {!isNote && photo.caption && <Sticker id={photo.id} text={photo.caption} tileW={w} tileH={h} interactive={false} />}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// ── Tile ─────────────────────────────────────────────────────────────────────

interface TileProps {
  placed: Placed;
  editing: boolean;
  isOver: boolean;
  captionEdit: { id: string; value: string } | null;
  setCaptionEdit: (v: { id: string; value: string } | null) => void;
  onSaveCaption: (photo: VisionPhoto, caption: string) => void;
  onRemove: (photo: VisionPhoto) => void;
  onOpen: (photo: VisionPhoto) => void;
  /** False right after a drop, so the click that can follow a drag doesn't open the lightbox. */
  canOpen: () => boolean;
  onMeasure: (photo: VisionPhoto, w: number, h: number) => void;
}

function Tile({ placed, editing, isOver, captionEdit, setCaptionEdit, onSaveCaption, onRemove, onOpen, canOpen, onMeasure }: TileProps) {
  const { photo, w, h } = placed;
  const { attributes, listeners, setNodeRef: setDragRef, isDragging } = useDraggable({ id: photo.id });
  const { setNodeRef: setDropRef } = useDroppable({ id: photo.id });
  const setRef = (el: HTMLDivElement | null) => {
    setDragRef(el);
    setDropRef(el);
  };
  const isNote = photo.kind === 'note';
  const isCaptionEditing = captionEdit?.id === photo.id;
  const stopDnd = { onPointerDown: (e: React.PointerEvent) => e.stopPropagation(), onTouchStart: (e: React.TouchEvent) => e.stopPropagation() };
  const k = hash(photo.id);
  const startEdit = () => setCaptionEdit({ id: photo.id, value: photo.caption ?? '' });

  return (
    <div
      ref={setRef}
      {...attributes}
      {...listeners}
      onClick={() => {
        if (!editing && !isDragging && canOpen()) onOpen(photo);
      }}
      className={`group/tile relative flex-none overflow-hidden select-none ${editing ? 'cursor-grab' : 'cursor-zoom-in'} active:cursor-grabbing`}
      style={{
        width: w,
        height: h,
        borderRadius: 3,
        background: isNote ? PAPER[k % PAPER.length] : 'var(--surface-2)',
        outline: isOver ? '3px solid var(--accent)' : '1px solid rgba(255,255,255,0.04)',
        outlineOffset: isOver ? -3 : -1,
        opacity: isDragging ? 0.25 : 1,
        transition: 'opacity 120ms, width 220ms ease, height 220ms ease',
        touchAction: 'manipulation',
      }}
    >
      {isNote ? (
        <NoteFace photo={photo} w={w} h={h} />
      ) : (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={photo.src}
          alt={photo.caption ?? ''}
          loading="lazy"
          draggable={false}
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalWidth && img.naturalHeight) onMeasure(photo, img.naturalWidth, img.naturalHeight);
          }}
          className="block w-full h-full transition-transform duration-700 ease-out group-hover/tile:scale-[1.03]"
          style={{ objectFit: 'fill' }}
        />
      )}

      {/* Caption sticker (photos); in edit mode it's the caption editor trigger */}
      {!isNote && !isCaptionEditing && (photo.caption || editing) && (
        <Sticker id={photo.id} text={photo.caption ?? 'Add caption'} tileW={w} tileH={h} interactive={editing} onClick={editing ? startEdit : undefined} />
      )}

      {/* Edit-mode controls — pointer events stopped so they never start a drag */}
      {editing && (
        <div className="absolute inset-0 pointer-events-none">
          <button
            {...stopDnd}
            onClick={(e) => {
              e.stopPropagation();
              onRemove(photo);
            }}
            className="pointer-events-auto absolute p-1 rounded-md"
            style={{ top: 6, left: 6, background: 'rgba(5,7,9,0.7)', color: 'var(--negative)' }}
            title="Remove"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          {isNote && !isCaptionEditing && (
            <button
              {...stopDnd}
              onClick={(e) => {
                e.stopPropagation();
                startEdit();
              }}
              className="pointer-events-auto absolute p-1 rounded-md"
              style={{ top: 6, right: 6, background: 'rgba(5,7,9,0.7)', color: '#fff' }}
              title="Edit note"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
          )}
          {isCaptionEditing && (
            <div className="pointer-events-auto absolute inset-x-2 bottom-2 flex items-center gap-1" {...stopDnd} onClick={(e) => e.stopPropagation()}>
              <input
                autoFocus
                value={captionEdit.value}
                maxLength={VISION_CAPTION_MAX}
                onChange={(e) => setCaptionEdit({ id: photo.id, value: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onSaveCaption(photo, captionEdit.value.trim());
                  if (e.key === 'Escape') setCaptionEdit(null);
                }}
                placeholder={isNote ? 'Note text' : 'Caption'}
                className="flex-1 min-w-0 px-2 py-1.5 rounded-md text-xs focus:outline-none"
                style={{ background: 'rgba(5,7,9,0.88)', color: '#fff', border: '1px solid rgba(255,255,255,0.25)' }}
              />
              <button onClick={() => onSaveCaption(photo, captionEdit.value.trim())} className="p-1.5 rounded-md" style={{ background: 'var(--accent)', color: '#fff' }}>
                <Check className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Board ─────────────────────────────────────────────────────────────────────

interface VisionBoardProps {
  showToast: (message: string, type?: 'success' | 'error') => void;
}

export default function VisionBoard({ showToast }: VisionBoardProps) {
  const [photos, setPhotos] = useState<VisionPhoto[]>([]);
  const [dims, setDims] = useState<Dims>({});
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null);
  const [composer, setComposer] = useState<'link' | 'note' | null>(null);
  const [composerText, setComposerText] = useState('');
  const [captionEdit, setCaptionEdit] = useState<{ id: string; value: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<VisionPhoto | null>(null);
  const [lightbox, setLightbox] = useState<number | null>(null);
  const [boardOpen, setBoardOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const measured = useRef<Set<string>>(new Set());
  const dragEndedAt = useRef(0);
  const { ref: gridRef, width } = useContainerWidth();

  const rows = useMemo(() => layoutRows(photos, width, dims), [photos, width, dims]);
  const placedById = useMemo(() => {
    const m = new Map<string, Placed>();
    rows.forEach((r) => r.forEach((t) => m.set(t.photo.id, t)));
    return m;
  }, [rows]);
  const gallery = photos.filter((p) => p.kind !== 'note'); // lightbox walks photos only

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
  );

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/vision-board');
      const data = await res.json();
      if (data.success) setPhotos(data.data.photos ?? []);
    } catch (e) {
      console.error('Failed to load vision board:', e);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  // ── Mutations ──────────────────────────────────────────────────────────────
  const addFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    setUploading({ done: 0, total: list.length });
    let added = 0;
    for (const file of list) {
      try {
        const { dataUrl, w, h } = await fileToDataUrl(file);
        const res = await fetch('/api/vision-board', { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ dataUrl, w, h }) });
        const data = await res.json();
        if (res.ok && data.success) {
          setPhotos(data.data.photos);
          added++;
        } else {
          showToast(data.error ?? `Couldn't add ${file.name}`, 'error');
        }
      } catch (e) {
        showToast(e instanceof Error ? e.message : `Couldn't add ${file.name}`, 'error');
      }
      setUploading((u) => (u ? { ...u, done: u.done + 1 } : u));
    }
    setUploading(null);
    if (added) showToast(`${added} photo${added !== 1 ? 's' : ''} added`);
  };

  const submitComposer = async () => {
    const text = composerText.trim();
    if (!text || !composer) return;
    const body = composer === 'link' ? { url: text } : { note: text };
    try {
      const res = await fetch('/api/vision-board', { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(body) });
      const data = await res.json();
      if (res.ok && data.success) {
        setPhotos(data.data.photos);
        setComposerText('');
        setComposer(null);
        showToast(composer === 'link' ? 'Photo added' : 'Note added');
      } else {
        showToast(data.error ?? 'Couldn’t add that', 'error');
      }
    } catch {
      showToast('Couldn’t add that', 'error');
    }
  };

  const patchPhoto = async (id: string, patch: { caption?: string; w?: number; h?: number }, silent = false) => {
    const snapshot = photos;
    setPhotos((ps) =>
      ps.map((p) => (p.id === id ? { ...p, ...patch, caption: patch.caption === '' ? undefined : patch.caption ?? p.caption } : p)),
    );
    try {
      const res = await fetch('/api/vision-board', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ id, ...patch }) });
      const data = await res.json();
      if (res.ok && data.success) setPhotos(data.data.photos);
      else if (!silent) {
        setPhotos(snapshot);
        showToast(data.error ?? 'Failed to save', 'error');
      }
    } catch {
      if (!silent) {
        setPhotos(snapshot);
        showToast('Failed to save', 'error');
      }
    }
  };

  const saveCaption = (photo: VisionPhoto, caption: string) => {
    if (photo.kind === 'note' && !caption) {
      showToast('A note needs some text', 'error');
      return;
    }
    patchPhoto(photo.id, { caption });
    setCaptionEdit(null);
  };

  /** Record a photo's natural size once it loads (and persist it if the record lacks one). */
  const onMeasure = (photo: VisionPhoto, w: number, h: number) => {
    if (measured.current.has(photo.id)) return;
    measured.current.add(photo.id);
    if (photo.w === w && photo.h === h) return;
    setDims((d) => ({ ...d, [photo.id]: { w, h } }));
    if (!photo.w || !photo.h) patchPhoto(photo.id, { w, h }, true);
  };

  const persistOrder = async (next: VisionPhoto[], snapshot: VisionPhoto[]) => {
    try {
      const res = await fetch('/api/vision-board', { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ orderedIds: next.map((p) => p.id) }) });
      if (!res.ok) {
        setPhotos(snapshot);
        showToast('Failed to reorder', 'error');
      }
    } catch {
      setPhotos(snapshot);
      showToast('Failed to reorder', 'error');
    }
  };

  const remove = async (photo: VisionPhoto) => {
    setDeleteTarget(null);
    const snapshot = photos;
    setPhotos((ps) => ps.filter((p) => p.id !== photo.id));
    try {
      const res = await fetch(`/api/vision-board?id=${encodeURIComponent(photo.id)}`, { method: 'DELETE' });
      if (!res.ok) {
        setPhotos(snapshot);
        showToast('Failed to remove', 'error');
      } else {
        showToast(photo.kind === 'note' ? 'Note removed' : 'Photo removed');
      }
    } catch {
      setPhotos(snapshot);
      showToast('Failed to remove', 'error');
    }
  };

  // ── Drag & drop ────────────────────────────────────────────────────────────
  const onDragStart = (e: DragStartEvent) => {
    setActiveId(String(e.active.id));
    setCaptionEdit(null);
  };
  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    dragEndedAt.current = Date.now();
    setActiveId(null);
    setOverId(null);
    if (!over || over.id === active.id) return;
    const from = photos.findIndex((p) => p.id === active.id);
    const to = photos.findIndex((p) => p.id === over.id);
    if (from < 0 || to < 0) return;
    const snapshot = photos;
    const next = arrayMove(photos, from, to);
    setPhotos(next);
    persistOrder(next, snapshot);
  };
  const activePlaced = activeId ? placedById.get(activeId) ?? null : null;

  // ── Lightbox keyboard ──────────────────────────────────────────────────────
  useEffect(() => {
    if (lightbox === null) return;
    const n = gallery.length;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightbox(null);
      if (e.key === 'ArrowRight') setLightbox((i) => (i === null ? i : (i + 1) % n));
      if (e.key === 'ArrowLeft') setLightbox((i) => (i === null ? i : (i - 1 + n) % n));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox, gallery.length]);

  // Esc closes the full-board view — but only once no photo is zoomed above it.
  useEffect(() => {
    if (!boardOpen || lightbox !== null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBoardOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [boardOpen, lightbox]);

  // ── Render ─────────────────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="flex items-center justify-center" style={{ minHeight: 360 }}>
        <Loader2 className="w-6 h-6 animate-spin" style={{ color: 'var(--text-tertiary)' }} />
      </div>
    );
  }

  const toolbarBtn = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors';
  const ghostBtn = { background: 'var(--surface-2)', color: 'var(--text-secondary)', border: '1px solid var(--border-default)' };

  return (
    <div>
      {/* Header strip */}
      <div className="flex items-end justify-between gap-3 mb-4 flex-wrap">
        <div>
          <p className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.18em]" style={{ color: 'var(--accent-light)' }}>
            <Sparkles className="w-3 h-3" /> Vision Board
          </p>
          <p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
            See it daily. Build it daily.{' '}
            {photos.length > 0 && (
              <span style={{ color: 'var(--text-tertiary)' }}>
                · {photos.length} tile{photos.length !== 1 ? 's' : ''} · drag to rearrange
              </span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {!editing && photos.length > 0 && (
            <button onClick={() => setBoardOpen(true)} className={toolbarBtn} style={ghostBtn} title="See the whole board at once">
              <Maximize2 className="w-3.5 h-3.5" /> View board
            </button>
          )}
          {editing && (
            <>
              <button
                onClick={() => fileInput.current?.click()}
                disabled={!!uploading}
                className={toolbarBtn}
                style={{ background: 'var(--accent)', color: '#fff', opacity: uploading ? 0.7 : 1 }}
              >
                {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImagePlus className="w-3.5 h-3.5" />}
                {uploading ? `Uploading ${uploading.done}/${uploading.total}` : 'Add photos'}
              </button>
              <button
                onClick={() => {
                  setComposer((c) => (c === 'link' ? null : 'link'));
                  setComposerText('');
                }}
                className={toolbarBtn}
                style={composer === 'link' ? { ...ghostBtn, color: 'var(--text-primary)', borderColor: 'var(--border-strong)' } : ghostBtn}
              >
                <Link2 className="w-3.5 h-3.5" /> Add link
              </button>
              <button
                onClick={() => {
                  setComposer((c) => (c === 'note' ? null : 'note'));
                  setComposerText('');
                }}
                className={toolbarBtn}
                style={composer === 'note' ? { ...ghostBtn, color: 'var(--text-primary)', borderColor: 'var(--border-strong)' } : ghostBtn}
              >
                <StickyNote className="w-3.5 h-3.5" /> Add note
              </button>
            </>
          )}
          <button
            onClick={() => {
              setEditing((e) => !e);
              setComposer(null);
              setCaptionEdit(null);
            }}
            className={toolbarBtn}
            style={editing ? { background: 'var(--positive-dim)', color: 'var(--positive)', border: '1px solid var(--positive)' } : ghostBtn}
          >
            {editing ? <Check className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
            {editing ? 'Done' : 'Edit board'}
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      {editing && composer && (
        <div className="flex items-center gap-2 mb-4">
          <input
            autoFocus
            value={composerText}
            maxLength={composer === 'note' ? VISION_CAPTION_MAX : 2000}
            onChange={(e) => setComposerText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitComposer();
              if (e.key === 'Escape') setComposer(null);
            }}
            placeholder={composer === 'link' ? 'https://… image link' : 'Note text, e.g. “Consistency over perfection.”'}
            className="flex-1 px-3 py-2 rounded-lg text-sm focus:outline-none placeholder:text-[var(--text-tertiary)]"
            style={{ background: 'var(--surface-2)', border: '1px solid var(--border-default)', color: 'var(--text-primary)' }}
          />
          <button onClick={submitComposer} className={toolbarBtn} style={{ background: 'var(--accent)', color: '#fff' }}>
            <Plus className="w-3.5 h-3.5" /> Add
          </button>
        </div>
      )}

      {/* Collage */}
      <div ref={gridRef}>
        {photos.length === 0 ? (
          <button
            onClick={() => {
              setEditing(true);
              fileInput.current?.click();
            }}
            className="w-full rounded-2xl flex flex-col items-center justify-center gap-2 py-16 transition-colors"
            style={{ border: '1px dashed var(--border-strong)', color: 'var(--text-tertiary)', background: 'var(--surface-1)' }}
          >
            <ImagePlus className="w-6 h-6" />
            <span className="text-sm">Your board is empty — add the first photo</span>
          </button>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragStart={onDragStart}
            onDragOver={(e) => setOverId(e.over ? String(e.over.id) : null)}
            onDragCancel={() => {
              setActiveId(null);
              setOverId(null);
            }}
            onDragEnd={onDragEnd}
          >
            <div className="overflow-hidden" style={{ borderRadius: 14, background: 'var(--surface-2)', padding: GAP }}>
              <div className="flex flex-col" style={{ gap: GAP }}>
                {rows.map((row, ri) => (
                  <div key={ri} className="flex" style={{ gap: GAP }}>
                    {row.map((t) => (
                      <Tile
                        key={t.photo.id}
                        placed={t}
                        editing={editing}
                        isOver={overId === t.photo.id && activeId !== t.photo.id}
                        captionEdit={captionEdit}
                        setCaptionEdit={setCaptionEdit}
                        onSaveCaption={saveCaption}
                        onRemove={setDeleteTarget}
                        onOpen={() => setBoardOpen(true)}
                        canOpen={() => Date.now() - dragEndedAt.current > 250}
                        onMeasure={onMeasure}
                      />
                    ))}
                  </div>
                ))}
              </div>
            </div>
            {typeof document !== 'undefined' &&
              createPortal(
                <DragOverlay dropAnimation={null} zIndex={95}>
                  {activePlaced && (
                    <div
                      className="overflow-hidden flex items-center justify-center text-center"
                      style={{
                        width: activePlaced.w,
                        height: activePlaced.h,
                        borderRadius: 3,
                        background: activePlaced.photo.kind === 'note' ? PAPER[hash(activePlaced.photo.id) % PAPER.length] : undefined,
                        transform: 'rotate(1.5deg) scale(1.03)',
                        boxShadow: '0 24px 60px rgba(0,0,0,0.55), 0 0 0 2px var(--accent)',
                        cursor: 'grabbing',
                      }}
                    >
                      {activePlaced.photo.kind === 'note' ? (
                        <p className="px-3" style={{ color: '#17191c', fontWeight: 700, fontSize: Math.max(11, Math.min(26, activePlaced.h * 0.12)) }}>
                          {activePlaced.photo.caption}
                        </p>
                      ) : (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img src={activePlaced.photo.src} alt="" draggable={false} className="block w-full h-full" style={{ objectFit: 'fill' }} />
                      )}
                    </div>
                  )}
                </DragOverlay>,
                document.body,
              )}
          </DndContext>
        )}
      </div>

      {/* Whole board, scaled to fit */}
      {boardOpen && <BoardModal photos={photos} dims={dims} onClose={() => setBoardOpen(false)} onOpenPhoto={(p) => setLightbox(gallery.findIndex((x) => x.id === p.id))} />}

      {/* Lightbox (sits above the board modal) */}
      {lightbox !== null &&
        gallery[lightbox] &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center animate-backdrop-in" onClick={() => setLightbox(null)}>
            <div className="absolute inset-0" style={{ background: 'rgba(0,0,0,0.88)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)' }} />
            <button className="absolute top-4 right-4 p-2 rounded-lg" style={{ color: '#fff', background: 'rgba(255,255,255,0.08)' }} onClick={() => setLightbox(null)}>
              <X className="w-5 h-5" />
            </button>
            {gallery.length > 1 && (
              <>
                <button
                  className="absolute left-3 sm:left-6 p-2 rounded-full"
                  style={{ color: '#fff', background: 'rgba(255,255,255,0.08)' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setLightbox((lightbox - 1 + gallery.length) % gallery.length);
                  }}
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <button
                  className="absolute right-3 sm:right-6 p-2 rounded-full"
                  style={{ color: '#fff', background: 'rgba(255,255,255,0.08)' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setLightbox((lightbox + 1) % gallery.length);
                  }}
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              </>
            )}
            <figure className="relative max-w-[92vw] max-h-[88vh] flex flex-col items-center animate-zoom-in" onClick={(e) => e.stopPropagation()}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={gallery[lightbox].src} alt={gallery[lightbox].caption ?? ''} className="max-w-[92vw] max-h-[80vh] object-contain rounded-xl" style={{ boxShadow: '0 30px 80px rgba(0,0,0,0.6)' }} />
              {gallery[lightbox].caption && (
                <figcaption className="mt-3 text-sm text-center" style={{ color: 'rgba(255,255,255,0.85)' }}>
                  {gallery[lightbox].caption}
                </figcaption>
              )}
              <p className="mt-1 text-[11px]" style={{ color: 'rgba(255,255,255,0.4)' }}>
                {lightbox + 1} / {gallery.length}
              </p>
            </figure>
          </div>,
          document.body,
        )}

      {deleteTarget && (
        <ConfirmDialog
          title={deleteTarget.kind === 'note' ? 'Remove note?' : 'Remove photo?'}
          message={deleteTarget.caption ? `“${deleteTarget.caption}” will be removed from your board.` : 'This photo will be removed from your board.'}
          onConfirm={() => remove(deleteTarget)}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
}
