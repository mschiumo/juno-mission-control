'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
} from 'lucide-react';
import {
  type TileSize,
  type VisionPhoto,
  TILE_SIZES,
  TILE_SIZE_LABEL,
  VISION_CAPTION_MAX,
} from '@/lib/goals/vision-board';
import { ConfirmDialog } from './GoalModals';

// ── Layout ───────────────────────────────────────────────────────────────────
// A dense 2-col (mobile) / 4-col (md+) grid. Spans are full static strings so
// Tailwind can see them. `lg` widens to 3 columns on md+ only.
const TILE_SPAN: Record<TileSize, string> = {
  sm: 'col-span-1 row-span-1',
  wide: 'col-span-2 row-span-1',
  tall: 'col-span-1 row-span-2',
  md: 'col-span-2 row-span-2',
  lg: 'col-span-2 row-span-2 md:col-span-3',
};

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const MAX_EDGE = 1800;

/** Downscale + re-encode a picked file in the browser so uploads stay small. */
async function fileToDataUrl(file: File): Promise<{ dataUrl: string; size: TileSize }> {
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
  const ratio = h / w;
  const size: TileSize = ratio > 1.25 ? 'tall' : ratio < 0.66 ? 'wide' : 'md';
  return { dataUrl: canvas.toDataURL('image/jpeg', 0.86), size };
}

function nextSize(s: TileSize): TileSize {
  return TILE_SIZES[(TILE_SIZES.indexOf(s) + 1) % TILE_SIZES.length];
}

// ── Component ─────────────────────────────────────────────────────────────────

interface VisionBoardProps {
  showToast: (message: string, type?: 'success' | 'error') => void;
}

export default function VisionBoard({ showToast }: VisionBoardProps) {
  const [photos, setPhotos] = useState<VisionPhoto[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [captionEdit, setCaptionEdit] = useState<{ id: string; value: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<VisionPhoto | null>(null);
  const [lightbox, setLightbox] = useState<number | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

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
        const { dataUrl, size } = await fileToDataUrl(file);
        const res = await fetch('/api/vision-board', { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ dataUrl, size }) });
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
      const res = await fetch('/api/vision-board', { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ url, size: 'md' }) });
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

  const patchPhoto = async (id: string, patch: { caption?: string; size?: TileSize }) => {
    const snapshot = photos;
    setPhotos((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch, caption: patch.caption === '' ? undefined : patch.caption ?? p.caption } : p)));
    try {
      const res = await fetch('/api/vision-board', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ id, ...patch }) });
      const data = await res.json();
      if (res.ok && data.success) setPhotos(data.data.photos);
      else {
        setPhotos(snapshot);
        showToast('Failed to save', 'error');
      }
    } catch {
      setPhotos(snapshot);
      showToast('Failed to save', 'error');
    }
  };

  const move = async (index: number, dir: -1 | 1) => {
    const j = index + dir;
    if (j < 0 || j >= photos.length) return;
    const next = [...photos];
    [next[index], next[j]] = [next[j], next[index]];
    const snapshot = photos;
    setPhotos(next);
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

  return (
    <div>
      {/* Header strip */}
      <div className="flex items-end justify-between gap-3 mb-4 flex-wrap">
        <div>
          <p className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.18em]" style={{ color: 'var(--accent-light)' }}>
            <Sparkles className="w-3 h-3" /> Vision Board
          </p>
          <p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
            See it daily. Build it daily. {photos.length > 0 && <span style={{ color: 'var(--text-tertiary)' }}>· {photos.length} photo{photos.length !== 1 ? 's' : ''}</span>}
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

      {/* Collage */}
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
        <div
          className="grid grid-cols-2 md:grid-cols-4 gap-2 sm:gap-3 auto-rows-[150px] md:auto-rows-[190px]"
          style={{ gridAutoFlow: 'dense' }}
        >
          {photos.map((photo, i) => {
            const isCaptionEditing = captionEdit?.id === photo.id;
            return (
              <div
                key={photo.id}
                className={`group/tile relative overflow-hidden rounded-2xl ${TILE_SPAN[photo.size] ?? TILE_SPAN.md} ${editing ? '' : 'cursor-zoom-in'}`}
                style={{ background: 'var(--surface-2)', border: '1px solid var(--border-subtle)' }}
                onClick={() => {
                  if (!editing) setLightbox(i);
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photo.src}
                  alt={photo.caption ?? ''}
                  loading="lazy"
                  draggable={false}
                  className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 ease-out group-hover/tile:scale-[1.04]"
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

                {/* Edit-mode controls */}
                {editing && (
                  <div className="absolute inset-0 flex flex-col justify-between p-2" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-start justify-between gap-1">
                      <button
                        onClick={() => patchPhoto(photo.id, { size: nextSize(photo.size) })}
                        className="px-2 py-1 rounded-md text-[11px] font-medium"
                        style={{ background: 'rgba(5,7,9,0.7)', color: '#fff', border: '1px solid rgba(255,255,255,0.15)' }}
                        title="Change tile size"
                      >
                        {TILE_SIZE_LABEL[photo.size]}
                      </button>
                      <button
                        onClick={() => setDeleteTarget(photo)}
                        className="p-1.5 rounded-md"
                        style={{ background: 'rgba(5,7,9,0.7)', color: 'var(--negative)' }}
                        title="Remove"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {isCaptionEditing ? (
                      <div className="flex items-center gap-1">
                        <input
                          autoFocus
                          value={captionEdit.value}
                          maxLength={VISION_CAPTION_MAX}
                          onChange={(e) => setCaptionEdit({ id: photo.id, value: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              patchPhoto(photo.id, { caption: captionEdit.value.trim() });
                              setCaptionEdit(null);
                            }
                            if (e.key === 'Escape') setCaptionEdit(null);
                          }}
                          placeholder="Caption"
                          className="flex-1 min-w-0 px-2 py-1.5 rounded-md text-xs focus:outline-none"
                          style={{ background: 'rgba(5,7,9,0.85)', color: '#fff', border: '1px solid rgba(255,255,255,0.2)' }}
                        />
                        <button
                          onClick={() => {
                            patchPhoto(photo.id, { caption: captionEdit.value.trim() });
                            setCaptionEdit(null);
                          }}
                          className="p-1.5 rounded-md"
                          style={{ background: 'var(--accent)', color: '#fff' }}
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1 px-1.5 py-1 rounded-lg" style={{ background: 'rgba(5,7,9,0.78)', border: '1px solid rgba(255,255,255,0.1)' }}>
                        <button
                          onClick={() => move(i, -1)}
                          disabled={i === 0}
                          className="p-1 rounded-md disabled:opacity-30"
                          style={{ color: '#fff' }}
                          title="Move earlier"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => move(i, 1)}
                          disabled={i === photos.length - 1}
                          className="p-1 rounded-md disabled:opacity-30"
                          style={{ color: '#fff' }}
                          title="Move later"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => setCaptionEdit({ id: photo.id, value: photo.caption ?? '' })}
                          className="flex-1 min-w-0 flex items-center gap-1.5 px-1.5 py-0.5 rounded-md text-left"
                          style={{ color: photo.caption ? '#fff' : 'rgba(255,255,255,0.45)' }}
                          title="Edit caption"
                        >
                          <span className="flex-1 min-w-0 truncate text-[11px]">{photo.caption ?? 'Add caption'}</span>
                          <Pencil className="w-3 h-3 flex-shrink-0" />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {editing && (
            <button
              onClick={() => fileInput.current?.click()}
              className="col-span-1 row-span-1 rounded-2xl flex flex-col items-center justify-center gap-1.5 transition-colors"
              style={{ border: '1px dashed var(--border-strong)', color: 'var(--text-tertiary)', background: 'var(--surface-1)' }}
            >
              <Plus className="w-5 h-5" />
              <span className="text-[11px]">Add</span>
            </button>
          )}
        </div>
      )}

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
