/** Animated Calibre balance loader for live data that has not arrived yet. */
export function Spinner({ size = "md", label = "Loading" }: { size?: "sm" | "md" | "lg"; label?: string }) {
  return (
    <output className={`spinner spinner-${size}`} aria-label={label}>
      <img src="/calibre-icon.gif" alt="" className="spinner-gif" aria-hidden="true" />
    </output>
  );
}
