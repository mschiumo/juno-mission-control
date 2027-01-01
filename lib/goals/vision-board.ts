/**
 * Vision Board model — a Pinterest-style masonry of photos on the Goals tab.
 *
 * Client-safe (no Redis imports). Photo metadata lives under
 * `vision_board:{userId}`; uploaded image bytes live one-per-key under
 * `vision_board_img:{userId}:{photoId}` and are served by
 * /api/vision-board/image/[id]. Seed photos are static files in /public.
 */

export type VisionKind = 'photo' | 'note';
/** Per-tile size preference. Large tiles drive a taller row; two adjacent small tiles stack inside a row. */
export type VisionScale = 's' | 'm' | 'l';
export const VISION_SCALES: VisionScale[] = ['s', 'm', 'l'];
export function cleanScale(v: unknown): VisionScale | undefined {
  return v === 's' || v === 'm' || v === 'l' ? v : undefined;
}

export interface VisionPhoto {
  id: string;
  /** 'photo' (default) or 'note' — a text-only paper card; notes have no src and use `caption` as their text. */
  kind?: VisionKind;
  /** Public path (`/vision-board/x.jpg`), external https URL, or `/api/vision-board/image/{id}`. Absent for notes. */
  src?: string;
  caption?: string;
  /** Natural pixel size — lets the masonry reserve the right height before the image loads. */
  w?: number;
  h?: number;
  /** Small / medium (default) / large. */
  scale?: VisionScale;
  addedAt: string; // EST ISO
  /** Set for uploads stored in Redis — tells DELETE there are bytes to drop. */
  stored?: boolean;
  /** Legacy (pre-masonry collage tile size). Ignored; kept so old records still parse. */
  size?: string;
}

export interface VisionBoardData {
  photos: VisionPhoto[];
  seededAt?: string;
}

export const VISION_PHOTO_CAP = 60;
export const VISION_CAPTION_MAX = 140;
/** Note tiles lay out as a 3:2 card. */
export const NOTE_W = 3;
export const NOTE_H = 2;
/** Max accepted upload payload (data URL length) — well under Vercel's 4.5 MB body cap. */
export const VISION_UPLOAD_MAX_CHARS = 3_000_000;

export function visionBoardKey(userId: string): string {
  return `vision_board:${userId}`;
}

export function visionImageKey(userId: string, photoId: string): string {
  return `vision_board_img:${userId}:${photoId}`;
}

/** Positive integer pixel dimension, or undefined. */
export function cleanDim(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 20000 ? Math.round(v) : undefined;
}

/** The starter board (static files under /public/vision-board). */
export const SEED_PHOTOS: Omit<VisionPhoto, 'addedAt'>[] = [
  { id: 'seed-physique', src: '/vision-board/physique.jpg', caption: 'The physique — show up every day', w: 675, h: 1200 },
  { id: 'seed-porsche-911', src: '/vision-board/porsche-911.jpg', caption: '911 Turbo S Cabriolet', w: 700, h: 466 },
  { id: 'seed-portfolio', src: '/vision-board/portfolio.jpg', caption: 'Seven figures, self-made', w: 923, h: 2000 },
  { id: 'seed-porsche-interior', src: '/vision-board/porsche-interior.jpg', caption: 'Red leather, open road', w: 736, h: 787 },
  { id: 'seed-rolex', src: '/vision-board/rolex.jpg', caption: 'Vintage Oyster Perpetual Date', w: 1280, h: 960 },
  { id: 'seed-travel', src: '/vision-board/travel.webp', caption: 'Above the clouds — go anywhere', w: 1024, h: 682 },
];
