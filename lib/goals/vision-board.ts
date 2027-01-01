/**
 * Vision Board model — a collage of photos on the Goals tab.
 *
 * Client-safe (no Redis imports). Photo metadata lives under
 * `vision_board:{userId}`; uploaded image bytes live one-per-key under
 * `vision_board_img:{userId}:{photoId}` and are served by
 * /api/vision-board/image/[id]. Seed photos are static files in /public.
 */

/** Tile footprint in the collage grid (see TILE_SPAN for the exact spans). */
export type TileSize = 'sm' | 'md' | 'tall' | 'wide' | 'lg';

export const TILE_SIZES: TileSize[] = ['sm', 'md', 'tall', 'wide', 'lg'];

export const TILE_SIZE_LABEL: Record<TileSize, string> = {
  sm: 'Small',
  md: 'Medium',
  tall: 'Tall',
  wide: 'Wide',
  lg: 'Large',
};

export interface VisionPhoto {
  id: string;
  /** Public path (`/vision-board/x.jpg`), external https URL, or `/api/vision-board/image/{id}`. */
  src: string;
  caption?: string;
  size: TileSize;
  addedAt: string; // EST ISO
  /** Set for uploads stored in Redis — tells DELETE there are bytes to drop. */
  stored?: boolean;
}

export interface VisionBoardData {
  photos: VisionPhoto[];
  seededAt?: string;
}

export const VISION_PHOTO_CAP = 60;
export const VISION_CAPTION_MAX = 140;
/** Max accepted upload payload (data URL length) — well under Vercel's 4.5 MB body cap. */
export const VISION_UPLOAD_MAX_CHARS = 3_000_000;

export function visionBoardKey(userId: string): string {
  return `vision_board:${userId}`;
}

export function visionImageKey(userId: string, photoId: string): string {
  return `vision_board_img:${userId}:${photoId}`;
}

export function isTileSize(v: unknown): v is TileSize {
  return typeof v === 'string' && (TILE_SIZES as string[]).includes(v);
}

/** The starter collage (static files under /public/vision-board). */
export const SEED_PHOTOS: Omit<VisionPhoto, 'addedAt'>[] = [
  // Ordered so the default 4-column collage packs with no gaps:
  // row 1–2: tall · 2x2 · tall   row 3–4: 2x2 · wide / wide
  { id: 'seed-physique', src: '/vision-board/physique.jpg', caption: 'The physique — show up every day', size: 'tall' },
  { id: 'seed-porsche-911', src: '/vision-board/porsche-911.jpg', caption: '911 Turbo S Cabriolet', size: 'md' },
  { id: 'seed-portfolio', src: '/vision-board/portfolio.jpg', caption: 'Seven figures, self-made', size: 'tall' },
  { id: 'seed-porsche-interior', src: '/vision-board/porsche-interior.jpg', caption: 'Red leather, open road', size: 'md' },
  { id: 'seed-rolex', src: '/vision-board/rolex.jpg', caption: 'Vintage Oyster Perpetual Date', size: 'wide' },
  { id: 'seed-travel', src: '/vision-board/travel.webp', caption: 'Above the clouds — go anywhere', size: 'wide' },
];
