import { useEffect, useRef } from 'react';
import { COACH_LOOP_S } from './coachModel.js';

/*
 * The recenter how-to shown on the PC when a phone links up. One looping SVG scene (SMIL, so every
 * part shares one clock) told in three beats, with captions on the same loop:
 *   1. the hand swings the phone until its beam meets the screen centre (the reticle stays off),
 *   2. the thumb slides up and taps Recenter,
 *   3. the reticle snaps onto the centre mark: locked.
 * Phone geometry is drawn around the wrist pivot (0,0), placed at (300,470) and scaled 1.3 in the scene.
 */

interface RecenterCoachProps {
  done: boolean;
  onSkip: () => void;
}

const DUR = `${COACH_LOOP_S}s`;
const SPLINE = '0.45 0 0.2 1';

export function RecenterCoach({ done, onSkip }: RecenterCoachProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);

  // Reduced motion: hold the "locked" frame instead of looping.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    svg.pauseAnimations();
    svg.setCurrentTime(COACH_LOOP_S * 0.7);
  }, []);

  return (
    <div className={`coach-backdrop ${done ? 'is-done' : ''}`} role="dialog" aria-modal="true" aria-labelledby="coach-title">
      <div className="coach-panel" style={{ ['--coach-loop' as string]: DUR }}>
        <p className="coach-eyebrow">Phone linked</p>
        <h2 id="coach-title" className="coach-title">
          {done ? 'Locked on' : 'Aim, then recenter'}
        </h2>

        <svg
          ref={svgRef}
          className="coach-scene"
          viewBox="0 0 600 480"
          role="img"
          aria-label="A hand points the phone at the centre of the screen and taps Recenter; the reticle snaps to the centre."
        >
          <defs>
            <linearGradient id="coachScreen" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#1d1730" />
              <stop offset="1" stopColor="#0d0a16" />
            </linearGradient>
            <radialGradient id="coachScreenGlow" cx="0.5" cy="0.5" r="0.5">
              <stop offset="0" stopColor="#9b7cff" stopOpacity="0.28" />
              <stop offset="1" stopColor="#9b7cff" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="coachBeam" x1="0" y1="-150" x2="0" y2="-272" gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="#e4d8ff" stopOpacity="0.9" />
              <stop offset="1" stopColor="#9b7cff" stopOpacity="0.05" />
            </linearGradient>
            <linearGradient id="coachSkin" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#4a4258" />
              <stop offset="1" stopColor="#2a2433" />
            </linearGradient>
            <linearGradient id="coachThumb" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#5a5168" />
              <stop offset="1" stopColor="#373042" />
            </linearGradient>
            <linearGradient id="coachPhone" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#2a2535" />
              <stop offset="1" stopColor="#141119" />
            </linearGradient>
          </defs>

          {/* ---------- the monitor ---------- */}
          <g className="coach-monitor">
            <rect x="140" y="18" width="320" height="196" rx="12" fill="#14111b" stroke="rgba(223,232,255,0.28)" strokeWidth="1.5" />
            <rect x="152" y="30" width="296" height="172" rx="6" fill="url(#coachScreen)" />
            <ellipse cx="300" cy="116" rx="130" ry="80" fill="url(#coachScreenGlow)" />
            {/* a few floating crystals, for the mood */}
            <g fill="#9b7cff" opacity="0.35">
              <path d="M196 62 l6 8 -6 8 -6 -8z" />
              <path d="M398 74 l5 7 -5 7 -5 -7z" />
              <path d="M410 168 l4 6 -4 6 -4 -6z" />
              <path d="M182 176 l4 6 -4 6 -4 -6z" />
            </g>
            <path d="M285 214 L280 236 H320 L315 214 Z" fill="#14111b" stroke="rgba(223,232,255,0.2)" />
            <rect x="236" y="236" width="128" height="6" rx="3" fill="#1d1926" stroke="rgba(223,232,255,0.2)" />
          </g>

          {/* centre mark: where the reticle belongs */}
          <g className="coach-target">
            <path d="M300 102 L314 116 L300 130 L286 116 Z" fill="none" stroke="#e4d8ff" strokeWidth="1.5" strokeDasharray="3 3">
              <animate attributeName="opacity" dur={DUR} repeatCount="indefinite" values="0.4;0.4;1;1;0.4" keyTimes="0;0.55;0.6;0.88;1" />
            </path>
            <circle cx="300" cy="116" r="6" fill="none" stroke="#8fe3ff" strokeWidth="2" opacity="0">
              <animate attributeName="r" dur={DUR} repeatCount="indefinite" values="6;6;46;46" keyTimes="0;0.55;0.75;1" />
              <animate attributeName="opacity" dur={DUR} repeatCount="indefinite" values="0;0;0.9;0;0" keyTimes="0;0.549;0.55;0.75;1" />
            </circle>
            <text x="300" y="160" textAnchor="middle" className="coach-locked" opacity="0">
              LOCKED
              <animate attributeName="opacity" dur={DUR} repeatCount="indefinite" values="0;0;1;1;0;0" keyTimes="0;0.58;0.63;0.86;0.92;1" />
            </text>
          </g>

          {/* the on-screen reticle: off-centre until Recenter */}
          <g>
            <animateTransform
              attributeName="transform"
              type="translate"
              dur={DUR}
              repeatCount="indefinite"
              values="-120 34;-120 34;-50 34;-50 34;0 0;0 0;-120 34"
              keyTimes="0;0.12;0.38;0.52;0.57;0.9;1"
              calcMode="spline"
              keySplines={Array(6).fill(SPLINE).join(';')}
            />
            <circle cx="300" cy="116" r="10" fill="none" stroke="#8fe3ff" strokeWidth="2.2" />
            <circle cx="300" cy="116" r="2.6" fill="#ffffff" />
            <path d="M300 100 v5 M300 127 v5 M284 116 h5 M311 116 h5" stroke="#8fe3ff" strokeWidth="1.6" strokeLinecap="round" />
          </g>

          {/* ---------- hand + phone, swinging about the wrist ---------- */}
          <g transform="translate(300 470) scale(1.3)">
            <g>
              <animateTransform
                attributeName="transform"
                type="rotate"
                dur={DUR}
                repeatCount="indefinite"
                values="-14;-14;0;0;-14"
                keyTimes="0;0.12;0.38;0.9;1"
                calcMode="spline"
                keySplines={Array(4).fill(SPLINE).join(';')}
              />

              {/* the beam the phone points along */}
              <path d="M-7 -152 L7 -152 L20 -272 L-20 -272 Z" fill="url(#coachBeam)">
                <animate attributeName="opacity" dur={DUR} repeatCount="indefinite" values="0.35;0.35;0.8;0.8;0.35" keyTimes="0;0.12;0.38;0.9;1" />
              </path>
              <ellipse cx="0" cy="-272" rx="11" ry="4" fill="#e4d8ff" opacity="0.5" />

              {/* palm and forearm, behind the phone */}
              <path
                d="M-30 -44 C -44 -10 -30 20 -18 40 L 44 40 C 52 16 60 -14 56 -46 C 52 -70 40 -74 34 -60 Z"
                fill="url(#coachSkin)"
                stroke="rgba(223,232,255,0.16)"
              />

              {/* the phone (screen towards the player) */}
              <rect x="-38" y="-152" width="76" height="136" rx="12" fill="url(#coachPhone)" stroke="rgba(228,216,255,0.55)" strokeWidth="1.4" />
              <rect x="-33" y="-146" width="66" height="124" rx="8" fill="#0d0b12" />
              {/* its controller UI: crystal, two stones, the slice pad */}
              <path d="M0 -134 l7 9 -7 9 -7 -9z" fill="#b48cff" />
              <rect x="-29" y="-98" width="26" height="14" rx="4" fill="#1b1722" stroke="#8fe3ff" strokeWidth="1" />
              <circle cx="-16" cy="-91" r="3" fill="none" stroke="#8fe3ff" strokeWidth="1" />
              <rect x="3" y="-98" width="26" height="14" rx="4" fill="#1b1722" stroke="#b48cff" strokeWidth="1" opacity="0.8" />
              <path d="M13 -94 v6 M19 -94 v6" stroke="#b48cff" strokeWidth="1.2" />
              <path d="M-24 -76 H24 L29 -70 V-34 L24 -28 H-24 L-29 -34 V-70 Z" fill="#17131f" stroke="rgba(228,216,255,0.35)" />
              {/* Recenter lights up when pressed */}
              <rect x="-29" y="-98" width="26" height="14" rx="4" fill="#8fe3ff" opacity="0">
                <animate attributeName="opacity" dur={DUR} repeatCount="indefinite" values="0;0;0.85;0.85;0;0" keyTimes="0;0.47;0.5;0.62;0.72;1" />
              </rect>
              <circle cx="-16" cy="-91" r="4" fill="none" stroke="#8fe3ff" strokeWidth="1.5" opacity="0">
                <animate attributeName="r" dur={DUR} repeatCount="indefinite" values="4;4;24;24" keyTimes="0;0.5;0.66;1" />
                <animate attributeName="opacity" dur={DUR} repeatCount="indefinite" values="0;0;0.9;0;0" keyTimes="0;0.499;0.5;0.66;1" />
              </circle>

              {/* fingertips wrapping the left edge */}
              <g fill="url(#coachSkin)" stroke="rgba(223,232,255,0.2)">
                <rect x="-48" y="-128" width="18" height="17" rx="8.5" />
                <rect x="-50" y="-108" width="18" height="18" rx="9" />
                <rect x="-50" y="-87" width="18" height="18" rx="9" />
                <rect x="-46" y="-66" width="16" height="16" rx="8" />
              </g>

              {/* the thumb: rests on the pad, slides up to Recenter, back down */}
              <g transform="translate(34 -6)">
                <g>
                  <animateTransform
                    attributeName="transform"
                    type="translate"
                    dur={DUR}
                    repeatCount="indefinite"
                    values="0 0;0 0;-4 -27;-4 -27;0 0;0 0"
                    keyTimes="0;0.4;0.48;0.6;0.7;1"
                    calcMode="spline"
                    keySplines={Array(5).fill(SPLINE).join(';')}
                  />
                  <g transform="rotate(-128)">
                    <rect x="-34" y="-12.5" width="104" height="25" rx="12.5" fill="url(#coachThumb)" stroke="rgba(223,232,255,0.3)" />
                    <rect x="50" y="-7.5" width="16" height="15" rx="6.5" fill="rgba(228,216,255,0.22)" />
                  </g>
                </g>
              </g>
            </g>
          </g>
        </svg>

        {done ? (
          <p className="coach-done">The reticle is centred. Recenter any time the aim drifts.</p>
        ) : (
          <>
            <ol className="coach-steps">
              <li className="coach-step coach-step-1">
                <span className="coach-step-n"><i>1</i></span>
                <span>Point the phone at the <b>centre of the screen</b></span>
              </li>
              <li className="coach-step coach-step-2">
                <span className="coach-step-n"><i>2</i></span>
                <span>Tap <b>Recenter</b> with your thumb</span>
              </li>
              <li className="coach-step coach-step-3">
                <span className="coach-step-n"><i>3</i></span>
                <span>The reticle <b>locks</b> to the centre</span>
              </li>
            </ol>
            <div className="coach-foot">
              <span className="coach-wait">
                <span className="geo-status-gem is-lit" aria-hidden="true" />
                Waiting for your Recenter…
              </span>
              <button type="button" className="coach-skip" onClick={onSkip}>
                Skip
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
