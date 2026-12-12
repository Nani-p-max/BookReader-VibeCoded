/**
 * CSS / reduced-motion fallback stage when WebGL is unavailable
 * or `prefers-reduced-motion: reduce` is enabled.
 * Preserves exact 576x1024 aspect ratio and pure-white lantern light at (75.8%, 26.6%).
 */
export function LanternFallbackStage({
  reducedMotion,
}: {
  reducedMotion: boolean
}) {
  return (
    <div
      className={`lantern-fallback-stage${reducedMotion ? ' is-reduced-motion' : ''}`}
      aria-hidden="true"
    >
      <div className="lantern-fallback-moss" />
      <div className="lantern-fallback-statue-box">
        <div className="lantern-fallback-glow" />
        <img
          src="/assets/diogenes.webp"
          alt=""
          width={576}
          height={1024}
          className="lantern-fallback-img"
          decoding="async"
        />
      </div>
    </div>
  )
}
