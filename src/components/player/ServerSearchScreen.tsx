import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { gsap } from 'gsap';
import { Check, Minus, X } from 'lucide-react';
import { EASE, motionOn } from './playerMotion';
import './serverSearch.css';

export type ServerSearchStatus = 'queued' | 'trying' | 'ok' | 'failed';

export interface ServerSearchRow {
  id: string;
  name: string;
}

export interface ServerSearchScreenProps {
  /** Enabled servers in priority order. */
  servers: ServerSearchRow[];
  status: Record<string, ServerSearchStatus | undefined>;
  /** Servers fully checked so far, out of total. */
  progress: { done: number; total: number } | null;
  /** The server saved for this title (gets a "Last used" tag). */
  preferredId?: string | null;
  /** Set once a server has been chosen; its row gets the violet wipe, the rest dim. */
  winnerId?: string | null;
}

function Mark({ status }: { status?: ServerSearchStatus }) {
  if (status === 'trying') return <span className="ss-spin" aria-hidden />;
  if (status === 'ok') return <Check size={16} strokeWidth={2.5} />;
  if (status === 'failed') return <X size={16} strokeWidth={2.5} />;
  return <Minus size={16} />;
}

/**
 * "Finding a server": every server on its own row with a live mark, a hairline that fills as
 * servers are checked, and one violet wipe on the server that wins. Transform and opacity only;
 * nothing loops except the small CSS spinner on rows being checked.
 */
export const ServerSearchScreen: React.FC<ServerSearchScreenProps> = ({
  servers,
  status,
  progress,
  preferredId,
  winnerId,
}) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const prevStatus = useRef<Record<string, ServerSearchStatus | undefined>>({});
  const mounted = useRef(false);

  const total = progress?.total ?? servers.length;
  const done = progress?.done ?? servers.filter((s) => status[s.id] === 'ok' || status[s.id] === 'failed').length;
  const winner = winnerId ? servers.find((s) => s.id === winnerId) : undefined;

  // Rows arrive once, in a short stagger.
  useLayoutEffect(() => {
    if (!motionOn() || !rootRef.current) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        '.ss-title, .ss-sub, .ss-row',
        { autoAlpha: 0, y: 8 },
        { autoAlpha: 1, y: 0, duration: 0.2, ease: EASE.out, stagger: 0.03, clearProps: 'transform,opacity,visibility' },
      );
    }, rootRef);
    return () => ctx.revert();
  }, []);

  // The hairline follows the number of servers checked.
  useEffect(() => {
    const fill = fillRef.current;
    if (!fill) return;
    const target = total > 0 ? Math.min(1, done / total) : 0;
    if (!motionOn() || !mounted.current) {
      gsap.set(fill, { scaleX: target });
    } else {
      gsap.to(fill, { scaleX: target, duration: 0.25, ease: EASE.soft, overwrite: true });
    }
  }, [done, total]);

  // A changed mark pops in.
  useEffect(() => {
    const root = rootRef.current;
    if (root && motionOn() && mounted.current) {
      servers.forEach((s) => {
        if (prevStatus.current[s.id] !== status[s.id] && (status[s.id] === 'ok' || status[s.id] === 'failed')) {
          const mark = root.querySelector<HTMLElement>(`[data-mark="${CSS.escape(s.id)}"]`);
          if (mark) {
            gsap.fromTo(mark, { scale: 0.6, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.22, ease: EASE.pop, clearProps: 'transform,opacity,visibility' });
          }
        }
      });
    }
    prevStatus.current = { ...status };
    mounted.current = true;
  }, [status, servers]);

  // The winner: one wipe across its row, the others step back.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !winnerId) return;
    root.querySelector(`.ss-row[data-id="${CSS.escape(winnerId)}"]`)?.scrollIntoView({ block: 'nearest' });
    const sweep = root.querySelector<HTMLElement>(`[data-sweep="${CSS.escape(winnerId)}"]`);
    const others = Array.from(root.querySelectorAll<HTMLElement>('.ss-row')).filter((r) => r.dataset.id !== winnerId);
    if (!motionOn()) {
      if (sweep) gsap.set(sweep, { scaleX: 1 });
      gsap.set(others, { opacity: 0.35 });
      return;
    }
    const ctx = gsap.context(() => {
      if (sweep) gsap.fromTo(sweep, { scaleX: 0 }, { scaleX: 1, duration: 0.5, ease: EASE.out });
      gsap.to(others, { opacity: 0.35, duration: 0.25, ease: EASE.soft });
    }, rootRef);
    return () => ctx.revert();
  }, [winnerId]);

  return (
    <div className="ss-screen" ref={rootRef}>
      <div className="ss-block">
        <div className="ss-progress" aria-hidden>
          <div className="ss-progress-fill" ref={fillRef} />
        </div>

        <h2 className="ss-title">{winner ? 'Found a server' : 'Finding a server'}</h2>
        <div className="ss-sub">
          <span>{winner ? `Playing from ${winner.name}` : `Checking ${total} servers at once`}</span>
          <span className="ss-count">{done} of {total} checked</span>
        </div>

        <ul className="ss-list">
          {servers.map((s) => {
            const st = status[s.id] ?? 'queued';
            return (
              <li key={s.id} className={`ss-row${winnerId === s.id ? ' ss-row--winner' : ''}`} data-id={s.id}>
                <span className="ss-sweep" data-sweep={s.id} aria-hidden />
                <span className="ss-name">
                  {s.name.replace(/\s*\([^)]*\)\s*$/, '')}
                  {/\([^)]+\)\s*$/.test(s.name) && <span className="ss-tag">{s.name.match(/\([^)]+\)\s*$/)![0]}</span>}
                  {preferredId === s.id && <span className="ss-tag">Last used</span>}
                </span>
                <span className={`ss-mark ss-mark--${st}`} data-mark={s.id} aria-label={st === 'ok' ? 'playable' : st === 'failed' ? 'rejected' : st}>
                  <Mark status={st} />
                </span>
              </li>
            );
          })}
        </ul>

        <span className="sr-only-ss" role="status" aria-live="polite">
          {`Searching servers… (${done}/${total} checked)`}
        </span>
      </div>
    </div>
  );
};

export default ServerSearchScreen;
