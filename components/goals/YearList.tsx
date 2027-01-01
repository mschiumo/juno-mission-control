'use client';

import React from 'react';

/**
 * 2027 list — MJ's handwritten "Floor" (daily non-negotiables) and year goals,
 * rendered as a notebook page. Static by design: it mirrors the paper copy.
 */

const FLOOR: string[] = [
  'Cardio - 15 mins.',
  'Post Content',
  'Meditate - 15 mins.',
  'Daily Affirmations',
  'Read - 30 mins.',
  'Trade',
  'Journal',
  'Water',
];

const GOALS: { text: string; underline?: boolean }[] = [
  { text: 'Reach $250k in trading profits' },
  { text: 'Sell 10,000 books on KDP' },
  { text: 'Grow to 100k followers across platforms' },
  { text: 'Monetize Social Media (Substack, TikTok, IG)' },
  { text: 'Become debt free', underline: true },
  { text: 'Travel to 5 new countries' },
  { text: 'Confidently find my voice and post it online' },
  { text: 'Best shape of my life' },
  { text: 'Let my genius show' },
  { text: 'Take chances professionally' },
  { text: 'Incorporate swing trading - $10k/month' },
  { text: 'Book a major speaking engagement' },
  { text: 'Learn to dance and have fun again' },
  { text: 'Train martial arts' },
  { text: 'Play guitar + sing' },
  { text: 'Learn a new language to conversation level' },
  { text: 'Sell custom poetry' },
  { text: 'Run a marathon' },
  { text: 'Finish "Eat the Rich"' },
];

const LINE = 34; // px between ruled lines
const HAND = '"Bradley Hand", "Segoe Print", "Chalkboard SE", "Comic Sans MS", "Marker Felt", cursive';
const INK = '#1f2a44';

function Heading({ children }: { children: React.ReactNode }) {
  // Every text line is exactly one ruled line tall, so wrapped text stays on the ruling.
  return (
    <div style={{ minHeight: LINE, textAlign: 'center', lineHeight: `${LINE}px` }}>
      <span
        style={{
          fontFamily: HAND,
          fontSize: 'clamp(20px, 6vw, 26px)',
          fontWeight: 700,
          color: INK,
          letterSpacing: '0.02em',
          borderBottom: `2px solid ${INK}`,
          display: 'inline',
          transform: 'translateY(3px)',
        }}
      >
        {children}
      </span>
    </div>
  );
}

function Line({ n, children, underline }: { n: number; children: React.ReactNode; underline?: boolean }) {
  return (
    <li style={{ minHeight: LINE, display: 'flex', alignItems: 'flex-start', fontFamily: HAND, fontSize: 'clamp(16px, 4.6vw, 19px)', color: INK, lineHeight: `${LINE}px` }}>
      <span style={{ width: 34, flexShrink: 0, textAlign: 'right', paddingRight: 10, opacity: 0.85, transform: 'translateY(3px)' }}>{n}.</span>
      <span style={{ transform: `translateY(3px) rotate(${((n * 7) % 5) * 0.12 - 0.25}deg)`, transformOrigin: 'left bottom' }}>
        <span style={{ borderBottom: underline ? `1.5px solid ${INK}` : undefined }}>{children}</span>
      </span>
    </li>
  );
}

export default function YearList() {
  return (
    <div className="flex justify-center">
      <div
        className="relative w-full"
        style={{
          maxWidth: 760,
          background: '#f8f5ec',
          borderRadius: 6,
          boxShadow: '0 30px 80px rgba(0,0,0,0.45), 0 2px 6px rgba(0,0,0,0.25)',
          overflow: 'hidden',
        }}
      >
        {/* Spiral holes — a repeating pattern so they run the full page height */}
        <div
          className="absolute inset-y-0 left-0 pointer-events-none"
          style={{
            width: 44,
            backgroundImage:
              'radial-gradient(circle at 21px 25px, #0b0d10 0, #0b0d10 5.5px, #2a2d33 6px, #2a2d33 7px, #e6e1d5 7.5px, #e6e1d5 9px, transparent 9.5px)',
            backgroundSize: '44px 42px',
            backgroundRepeat: 'repeat-y',
          }}
        />

        {/* Ruled paper */}
        <div
          style={{
            marginLeft: 44,
            padding: `${LINE}px 28px ${LINE * 1.5}px 30px`,
            backgroundImage: `repeating-linear-gradient(to bottom, transparent 0, transparent ${LINE - 1}px, rgba(120,150,190,0.45) ${LINE - 1}px, rgba(120,150,190,0.45) ${LINE}px)`,
            backgroundPosition: `0 ${LINE - 1}px`,
            position: 'relative',
          }}
        >
          {/* Red margin line */}
          <div className="absolute inset-y-0 pointer-events-none" style={{ left: 22, width: 1.5, background: 'rgba(214,96,96,0.7)' }} />

          <Heading>2027 Floor - Daily</Heading>
          <ol className="m-0 p-0 list-none" style={{ marginTop: 0 }}>
            {FLOOR.map((t, i) => (
              <Line key={t} n={i + 1}>
                {t}
              </Line>
            ))}
          </ol>

          <div style={{ height: LINE }} />
          <Heading>2027 Goals</Heading>
          <ol className="m-0 p-0 list-none">
            {GOALS.map((g, i) => (
              <Line key={g.text} n={i + 1} underline={g.underline}>
                {g.text}
              </Line>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}
