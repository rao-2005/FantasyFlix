import React, { useLayoutEffect, useRef } from 'react';
import { gsap } from 'gsap';
import { EASE, motionOn } from './playerMotion';

/**
 * "Buffering" indicator for the Projector UI: a hairline that a violet segment sweeps across,
 * like film advancing through a gate. One looping GSAP timeline, transform-only (x / scaleX), so it
 * stays on the compositor and costs almost nothing on a TV. Reduced motion gets a static line.
 */
const TRACK = 132;
const BAR = 46;

export const BufferingIndicator: React.FC<{ label?: string }> = ({ label = 'Buffering stream' }) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    if (!motionOn()) { gsap.set(bar, { x: (TRACK - BAR) / 2, scaleX: 1 }); return; }
    const ctx = gsap.context(() => {
      gsap.timeline({ repeat: -1, defaults: { ease: EASE.soft } })
        .fromTo(bar,
          { x: -BAR, scaleX: 0.55, transformOrigin: 'left center' },
          { x: TRACK * 0.42, scaleX: 1, duration: 0.62 })
        .to(bar, { x: TRACK, scaleX: 0.55, duration: 0.58, ease: EASE.in })
        .to({}, { duration: 0.12 });                 // a beat between sweeps, so it reads as passes
    }, rootRef);
    return () => ctx.revert();
  }, []);

  return (
    <div ref={rootRef} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }}>
      <div
        style={{
          position: 'relative',
          width: TRACK,
          height: 2,
          borderRadius: 2,
          background: 'rgba(243,241,250,0.16)',
          overflow: 'hidden',
        }}
      >
        <div
          ref={barRef}
          style={{
            position: 'absolute',
            inset: 0,
            width: BAR,
            borderRadius: 2,
            background: 'linear-gradient(90deg, rgba(139,92,247,0) 0%, #8B5CF7 45%, #C4B5FD 100%)',
            willChange: 'transform',
          }}
        />
      </div>
      <span
        style={{
          fontSize: 13,
          fontWeight: 500,
          letterSpacing: '0.04em',
          color: 'rgba(243,241,250,0.72)',
        }}
      >
        {label}
      </span>
    </div>
  );
};
