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
  Maximize2,
  Loader2,
  Sparkles,
  Plus,
  Move,
} from 'lucide-react';
import { type VisionPhoto, VISION_CAPTION_MAX } from '@/lib/goals/vision-board';
import { ConfirmDialog } from './GoalModals';

// ── Layout ───────────────────────────────────────────────────────────────────
// Pinterest-style masonry: N equal-width columns, each photo keeps its natural
// aspect ratio and is placed in the currently shortest column (board order is
// preserved left→right, top→bottom as closely as a masonry allows).
const COL_MIN = 220; // px — target minimum column width
const COL_MAX_COUNT = 5;
const GAP = 12; // px
const JSON_HEADERS = { 'Content-Type': 'application/json' };
const MAX_EDGE = 1800;

type Dims = Record<string, { w: number; h: number }>;

function aspect(p: VisionPhoto, dims: Dims): number {
  const d = dims[p.id] ?? (p.w && p.h ? { w: p.w, h: p.h } : null);
  return d ? d.h / d.w : 1;
}

function layoutColumns(photos: VisionPhoto[], cols: number, dims: Dims): VisionPhoto[][] {
  const heights = new Array<number>(cols).fill(0);
  const out: VisionPhoto[][] = Array.from({ length: cols }, () => []);
  for (const p of photos) {
    let c = 0;
    for (let i = 1; i < cols; i++) if (heights[i] < heights[c] - 1e-6) c = i;
    out[c].push(p);
    heights[c] += aspect(p, dims) + 0.06; // + gap, in column-width units
  }
  return out;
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

// ── Tile ─────────────────────────────────────────────────────────────────────

interface TileProps {
  photo: VisionPhoto;
  ratio: number;
  editing: boolean;
  isOver: boolean;
  captionEdit: { id: string; value: string } | null;
  setCaptionEdit: (v: { id: string; value: string } | null) => void;
  onSaveCaption: (id: string, caption: string) => void;
  onRemove: (photo: VisionPhoto) => void;
  onOpen: (photo: VisionPhoto) => void;
  /** False right after a drop, so the click that can follow a drag doesn't open the lightbox. */
  canOpen: () => boolean;
  onMeasure: (photo: VisionPhoto, w: number, h: number) => void;
}

function Tile({ photo, ratio, editing, isOver, captionEdit, setCaptionEdit, onSaveCaption, onRemove, onOpen, canOpen, onMeasure }: TileProps) {
  const { attributes, listeners, setNodeRef: setDragRef, isDragging } = useDraggable({ id: photo.id });
  const { setNodeRef: setDropRef } = useDroppable({ id: photo.id });
  const setRef = (el: HTMLDivElement | null) => {
    setDragRef(el);
    setDropRef(el);
  };
  const isCaptionEditing = captionEdit?.id === photo.id;
  const stopDnd = { onPointerDown: (e: React.PointerEvent) => e.stopPropagation(), onTouchStart: (e: React.TouchEvent) => e.stopPropagation() };

  return (
    <div
      ref={setRef}
      {...attributes}
      {...listeners}
      onClick={() => {
        if (!editing && !isDragging && canOpen()) onOpen(photo);
      }}
      className={`group/tile relative rounded-2xl overflow-hidden select-none ${editing ? 'cursor-grab' : 'cursor-zoom-in'} active:cursor-grabbing`}
      style={{
        background: 'var(--surface-2)',
        border: `1px solid ${isOver ? 'var(--accent)' : 'var(--border-subtle)'}`,
        boxShadow: isOver ? '0 0 0 3px var(--accent-dim)' : undefined,
        opacity: isDragging ? 0.25 : 1,
        transition: 'box-shadow 120ms, border-color 120ms, opacity 120ms',
        touchAction: 'manipulation',
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={photo.src}
        alt={photo.caption ?? ''}
        loading="lazy"
        draggable={false}
        onLoad={(e) => {
          const img = e.currentTarget;
          if (img.naturalWidth && img.naturalHeight) onMeasure(photo, img.naturalWidth, img.naturalHeight);
        }}
        className="block w-full h-auto transition-transform duration-700 ease-out group-hover/tile:scale-[1.03]"
        style={{ aspectRatio: `${1 / ratio}` }}
      />

      {/* Caption gradient (view mode) */}
      {photo.caption && !editing && (
        <div
          className="absolute inset-x-0 bottom-0 px-3 pb-2.5 pt-10 pointer-events-none"
          style={{ background: 'linear-gradient(to top, rgba(5,7,9,0.85), rgba(5,7,9,0))' }}
        >
          <p className="text-[12px] sm:text-[13px] font-medium leading-snug line-clamp-2" style={{ color: '#fff', textShadow: '0 1px 2px rgba(0,0,0,0.5)' }}>
            {photo.caption}
          </p>
        </div>
      )}
      {!editing && (
        <div className="absolute top-2 right-2 p-1.5 rounded-lg opacity-0 group-hover/tile:opacity-100 transition-opacity" style={{ background: 'rgba(5,7,9,0.55)', color: '#fff' }}>
          <Maximize2 className="w-3.5 h-3.5" />
        </div>
      )}

      {/* Edit-mode controls — pointer events stopped so they never start a drag */}
      {editing && (
        <div className="absolute inset-0 flex flex-col justify-between p-2 pointer-events-none">
          <div className="flex items-start justify-between gap-1">
            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium" style={{ background: 'rgba(5,7,9,0.7)', color: 'rgba(255,255,255,0.8)', border: '1px solid rgba(255,255,255,0.15)' }}>
              <Move className="w-3 h-3" /> Drag
            </span>
            <button
              {...stopDnd}
              onClick={(e) => {
                e.stopPropagation();
                onRemove(photo);
              }}
              className="pointer-events-auto p-1.5 rounded-md"
              style={{ background: 'rgba(5,7,9,0.7)', color: 'var(--negative)' }}
              title="Remove"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
          {isCaptionEditing ? (
            <div className="pointer-events-auto flex items-center gap-1" {...stopDnd} onClick={(e) => e.stopPropagation()}>
              <input
                autoFocus
                value={captionEdit.value}
                maxLength={VISION_CAPTION_MAX}
                onChange={(e) => setCaptionEdit({ id: photo.id, value: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onSaveCaption(photo.id, captionEdit.value.trim());
                  if (e.key === 'Escape') setCaptionEdit(null);
                }}
                placeholder="Caption"
                className="flex-1 min-w-0 px-2 py-1.5 rounded-md text-xs focus:outline-none"
                style={{ background: 'rgba(5,7,9,0.85)', color: '#fff', border: '1px solid rgba(255,255,255,0.2)' }}
              />
              <button onClick={() => onSaveCaption(photo.id, captionEdit.value.trim())} className="p-1.5 rounded-md" style={{ background: 'var(--accent)', color: '#fff' }}>
                <Check className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              {...stopDnd}
              onClick={(e) => {
                e.stopPropagation();
                setCaptionEdit({ id: photo.id, value: photo.caption ?? '' });
              }}
              className="pointer-events-auto flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-left"
              style={{ background: 'rgba(5,7,9,0.78)', border: '1px solid rgba(255,255,255,0.1)', color: photo.caption ? '#fff' : 'rgba(255,255,255,0.45)' }}
              title="Edit caption"
            >
              <span className="flex-1 min-w-0 truncate text-[11px]">{photo.caption ?? 'Add caption'}</span>
              <Pencil className="w-3 h-3 flex-shrink-0" />
            </button>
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
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [captionEdit, setCaptionEdit] = useState<{ id: string; value: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<VisionPhoto | null>(null);
  const [lightbox, setLightbox] = useState<number | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const measured = useRef<Set<string>>(new Set());
  const dragEndedAt = useRef(0);
  const { ref: gridRef, width } = useContainerWidth();

  const cols = width > 0 ? Math.max(2, Math.min(COL_MAX_COUNT, Math.floor((width + GAP) / (COL_MIN + GAP)))) : 2;
  const colWidth = width > 0 ? (width - GAP * (cols - 1)) / cols : 0;
  const columns = useMemo(() => layoutColumns(photos, cols, dims), [photos, cols, dims]);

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

  const addLink = async () => {
    const url = linkUrl.trim();
    if (!url) return;
    try {
      const res = await fetch('/api/vision-board', { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ url }) });
      const data = await res.json();
      if (res.ok && data.success) {
        setPhotos(data.data.photos);
        setLinkUrl('');
        setLinkOpen(false);
        showToast('Photo added');
      } else {
        showToast(data.error ?? 'Couldn’t add link', 'error');
      }
    } catch {
      showToast('Couldn’t add link', 'error');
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
        showToast('Failed to save', 'error');
      }
    } catch {
      if (!silent) {
        setPhotos(snapshot);
        showToast('Failed to save', 'error');
      }
    }
  };

  const saveCaption = (id: string, caption: string) => {
    patchPhoto(id, { caption });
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
        showToast('Failed to remove photo', 'error');
      } else {
        showToast('Photo removed');
      }
    } catch {
      setPhotos(snapshot);
      showToast('Failed to remove photo', 'error');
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
  const activePhoto = activeId ? photos.find((p) => p.id === activeId) ?? null : null;

  // ── Lightbox keyboard ──────────────────────────────────────────────────────
  useEffect(() => {
    if (lightbox === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightbox(null);
      if (e.key === 'ArrowRight') setLightbox((i) => (i === null ? i : (i + 1) % photos.length));
      if (e.key === 'ArrowLeft') setLightbox((i) => (i === null ? i : (i - 1 + photos.length) % photos.length));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox, photos.length]);

  // ── Render ─────────────────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="flex items-center justify-center" style={{ minHeight: 360 }}>
        <Loader2 className="w-6 h-6 animate-spin" style={{ color: 'var(--text-tertiary)' }} />
      </div>
    );
  }

  const toolbarBtn = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors';
  const addTile = (
    <button
      key="__add"
      onClick={() => fileInput.current?.click()}
      className="w-full rounded-2xl flex flex-col items-center justify-center gap-1.5 transition-colors"
      style={{ aspectRatio: '1 / 1', border: '1px dashed var(--border-strong)', color: 'var(--text-tertiary)', background: 'var(--surface-1)' }}
    >
      <Plus className="w-5 h-5" />
      <span className="text-[11px]">Add photos</span>
    </button>
  );
  // Put the add tile in the shortest column so it never dangles far below.
  let shortestCol = 0;
  if (editing && photos.length > 0) {
    const heights = columns.map((col) => col.reduce((h, p) => h + aspect(p, dims) + 0.06, 0));
    shortestCol = heights.indexOf(Math.min(...heights));
  }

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
                · {photos.length} photo{photos.length !== 1 ? 's' : ''} · drag to rearrange
              </span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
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
                onClick={() => setLinkOpen((o) => !o)}
                className={toolbarBtn}
                style={{ background: 'var(--surface-2)', color: 'var(--text-secondary)', border: '1px solid var(--border-default)' }}
              >
                <Link2 className="w-3.5 h-3.5" /> Add link
              </button>
            </>
          )}
          <button
            onClick={() => {
              setEditing((e) => !e);
              setLinkOpen(false);
              setCaptionEdit(null);
            }}
            className={toolbarBtn}
            style={
              editing
                ? { background: 'var(--positive-dim)', color: 'var(--positive)', border: '1px solid var(--positive)' }
                : { background: 'var(--surface-2)', color: 'var(--text-secondary)', border: '1px solid var(--border-default)' }
            }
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

      {editing && linkOpen && (
        <div className="flex items-center gap-2 mb-4">
          <input
            autoFocus
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') addLink();
              if (e.key === 'Escape') setLinkOpen(false);
            }}
            placeholder="https://… image link"
            className="flex-1 px-3 py-2 rounded-lg text-sm focus:outline-none placeholder:text-[var(--text-tertiary)]"
            style={{ background: 'var(--surface-2)', border: '1px solid var(--border-default)', color: 'var(--text-primary)' }}
          />
          <button onClick={addLink} className={toolbarBtn} style={{ background: 'var(--accent)', color: '#fff' }}>
            <Plus className="w-3.5 h-3.5" /> Add
          </button>
        </div>
      )}

      {/* Masonry */}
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
            <div className="flex items-start" style={{ gap: GAP }}>
              {columns.map((col, ci) => (
                <div key={ci} className="flex-1 min-w-0 flex flex-col" style={{ gap: GAP }}>
                  {col.map((photo) => (
                    <Tile
                      key={photo.id}
                      photo={photo}
                      ratio={aspect(photo, dims)}
                      editing={editing}
                      isOver={overId === photo.id && activeId !== photo.id}
                      captionEdit={captionEdit}
                      setCaptionEdit={setCaptionEdit}
                      onSaveCaption={saveCaption}
                      onRemove={setDeleteTarget}
                      onOpen={(p) => setLightbox(photos.findIndex((x) => x.id === p.id))}
                      canOpen={() => Date.now() - dragEndedAt.current > 250}
                      onMeasure={onMeasure}
                    />
                  ))}
                  {editing && ci === shortestCol && addTile}
                </div>
              ))}
            </div>
            {typeof document !== 'undefined' &&
              createPortal(
                <DragOverlay dropAnimation={null} zIndex={95}>
                  {activePhoto && (
                    <div
                      className="rounded-2xl overflow-hidden"
                      style={{
                        width: colWidth || 240,
                        transform: 'rotate(1.5deg) scale(1.03)',
                        boxShadow: '0 24px 60px rgba(0,0,0,0.55), 0 0 0 1px var(--accent)',
                        cursor: 'grabbing',
                      }}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={activePhoto.src} alt="" draggable={false} className="block w-full h-auto" style={{ aspectRatio: `${1 / aspect(activePhoto, dims)}` }} />
                    </div>
                  )}
                </DragOverlay>,
                document.body,
              )}
          </DndContext>
        )}
      </div>

      {/* Lightbox */}
      {lightbox !== null &&
        photos[lightbox] &&
        createPortal(
          <div className="fixed inset-0 z-[90] flex items-center justify-center animate-backdrop-in" onClick={() => setLightbox(null)}>
            <div className="absolute inset-0" style={{ background: 'rgba(0,0,0,0.88)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)' }} />
            <button className="absolute top-4 right-4 p-2 rounded-lg" style={{ color: '#fff', background: 'rgba(255,255,255,0.08)' }} onClick={() => setLightbox(null)}>
              <X className="w-5 h-5" />
            </button>
            {photos.length > 1 && (
              <>
                <button
                  className="absolute left-3 sm:left-6 p-2 rounded-full"
                  style={{ color: '#fff', background: 'rgba(255,255,255,0.08)' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setLightbox((lightbox - 1 + photos.length) % photos.length);
                  }}
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <button
                  className="absolute right-3 sm:right-6 p-2 rounded-full"
                  style={{ color: '#fff', background: 'rgba(255,255,255,0.08)' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setLightbox((lightbox + 1) % photos.length);
                  }}
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              </>
            )}
            <figure className="relative max-w-[92vw] max-h-[88vh] flex flex-col items-center animate-zoom-in" onClick={(e) => e.stopPropagation()}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photos[lightbox].src} alt={photos[lightbox].caption ?? ''} className="max-w-[92vw] max-h-[80vh] object-contain rounded-xl" style={{ boxShadow: '0 30px 80px rgba(0,0,0,0.6)' }} />
              {photos[lightbox].caption && (
                <figcaption className="mt-3 text-sm text-center" style={{ color: 'rgba(255,255,255,0.85)' }}>
                  {photos[lightbox].caption}
                </figcaption>
              )}
              <p className="mt-1 text-[11px]" style={{ color: 'rgba(255,255,255,0.4)' }}>
                {lightbox + 1} / {photos.length}
              </p>
            </figure>
          </div>,
          document.body,
        )}

      {deleteTarget && (
        <ConfirmDialog
          title="Remove photo?"
          message={deleteTarget.caption ? `“${deleteTarget.caption}” will be removed from your board.` : 'This photo will be removed from your board.'}
          onConfirm={() => remove(deleteTarget)}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
}
