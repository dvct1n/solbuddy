import { LEOPARD, LEOPARD_DEFS, LEOPARD_OUTLINE, LEOPARD_WALK, LEOPARD_WALK_OUTLINE, OWL, OWL_WING_PATH } from "./leopard-art";

/** A small snow bunting seen from below, flying right. Wings flap with CSS (.bird-flap). */
function Bird({ x, y, s, d }: { x: number; y: number; s: number; d: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <g className="bird-flap" style={{ animationDelay: `${d}s` }}>
        <path className="bird-wing" d="M0 0 C -4 -6, -9 -8, -16 -6 C -10 -3, -5 0, 0 2 C 5 0, 10 -3, 16 -6 C 9 -8, 4 -6, 0 0 Z" />
        <path className="bird-tip" d="M-16 -6 C -13.5 -7.6, -11 -7.8, -9 -7.4 L -11.5 -4.4 Z M16 -6 C 13.5 -7.6, 11 -7.8, 9 -7.4 L 11.5 -4.4 Z" />
      </g>
      <ellipse className="bird-body" rx="4.6" ry="2.3" />
      <circle className="bird-body" cx="4.6" cy="-0.6" r="1.8" />
      <path className="bird-tip" d="M6.2 -0.9 L 8 -0.4 L 6.2 0.1 Z" />
    </g>
  );
}

const FLOCK: [number, number, number, number][] = [
  [300, 150, 1.25, 0], [334, 136, 1.05, -0.21], [352, 168, 1.15, -0.37], [388, 148, 0.95, -0.12],
  [410, 128, 0.85, -0.44], [272, 176, 0.9, -0.29], [430, 166, 0.8, -0.05],
];

/** By day: snow buntings crossing the hero sky (SVG user units of the 1440x640 scene). */
export function SceneFlock() {
  return (
    <g className="nm-flock day-only" aria-hidden="true">
      <g transform="translate(0 116)">
        <g className="nm-flock-bob">
          {FLOCK.map(([x, y, s, d], i) => <Bird key={i} x={x} y={y} s={s} d={d} />)}
        </g>
      </g>
    </g>
  );
}

/** By night: a snowy owl gliding past the moon on slow wing beats. */
export function SceneOwl() {
  return (
    <g className="nm-owl-path night-only" aria-hidden="true">
      <g transform="translate(260 262) scale(0.62)">
        <g className="nm-owl-bob" dangerouslySetInnerHTML={{ __html: OWL }} />
      </g>
    </g>
  );
}

/** Snow leopard on a snowy ledge: resting by night, prowling by day. Drawn in a 420x260 box; place it with x, y, scale. */
export function SceneLeopard({ x, y, scale }: { x: number; y: number; scale: number }) {
  return (
    <g className="nm-leopard" transform={`translate(${x} ${y}) scale(${scale})`}>
      <path className="nm-ground" d="M0 270 C 20 210, 50 172, 96 160 C 160 150, 250 152, 306 154 C 352 158, 380 196, 404 270 Z" />
      <path className="nm-ledge-snow" d="M44 186 C 60 170, 78 162, 96 160 C 160 150, 250 152, 306 154 C 336 157, 356 170, 372 190 C 350 176, 330 168, 300 166 C 240 166, 170 164, 110 168 C 84 170, 62 176, 44 186 Z" />
      <g className="night-only" dangerouslySetInnerHTML={{ __html: LEOPARD }} />
      <g className="day-only" transform="translate(-8 -43)" dangerouslySetInnerHTML={{ __html: LEOPARD_WALK }} />
    </g>
  );
}

export const SCENE_DEFS = LEOPARD_DEFS;

/**
 * Page background (behind every page): a snow leopard silhouette resting on the distant ridge,
 * and a small flock of snow buntings that crosses the sky now and then.
 */
export function BackgroundCritters() {
  return (
    <>
      {/* Day: a flock of snow buntings. Night: a lone snowy owl. */}
      <div className="bg-flock day-only" aria-hidden="true">
        <svg viewBox="240 110 220 80" width="220" height="80">
          {FLOCK.slice(0, 5).map(([x, y, s, d], i) => <Bird key={i} x={x} y={y} s={s} d={d - 0.1} />)}
        </svg>
      </div>
      <div className="bg-owl night-only" aria-hidden="true">
        <svg viewBox="-100 -30 200 64" width="120" height="38">
          <g className="owl-flap"><path className="bgo-wing" d={OWL_WING_PATH} /></g>
          <ellipse className="bgo-wing" cx="0" cy="6" rx="13" ry="16" />
          <circle className="bgo-wing" cx="0" cy="-11" r="12" />
          <circle className="bgl-eye" cx="-4.6" cy="-12" r="2.4" />
          <circle className="bgl-eye" cx="4.6" cy="-12" r="2.4" />
        </svg>
      </div>
      {/* Night: the leopard rests on the far ridge, eyes catching the moonlight. Day: it prowls along the ridge. */}
      <div className="bg-leopard" aria-hidden="true">
        <svg viewBox="0 20 420 320" preserveAspectRatio="xMidYMax meet">
          <path className="bgl-rock" d="M-20 340 L -20 300 C 10 230, 50 176, 96 162 C 160 152, 250 154, 306 156 C 360 160, 400 220, 440 290 L 440 340 Z" />
          <g className="night-only">
            {LEOPARD_OUTLINE.map((d, i) => <path key={i} className="bgl-cat" d={d} />)}
            <circle className="bgl-eye" cx="73.5" cy="61" r="2.2" />
          </g>
          <g className="day-only" transform="translate(-8 -43)">
            {LEOPARD_WALK_OUTLINE.map((d, i) => <path key={i} className="bgl-cat" d={d} />)}
          </g>
        </svg>
      </div>
    </>
  );
}
