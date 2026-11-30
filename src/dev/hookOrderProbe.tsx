/**
 * RUNTIME TEST — Rules of Hooks invariant for CardHoverPortal.
 *
 * Reproduces the exact transition that used to throw React error #310
 * ("Rendered more hooks than during the previous render"):
 *   null → card+cursor → null → card → null
 *
 * Served by Vite at /dev-hook-order-probe.html and executed in a real
 * browser (React 19 client renderer). No source.includes()-style checks.
 *
 * Query params:
 *   ?variant=broken → renders an inline copy of the OLD violating
 *     implementation (useMemo after early return) and EXPECTS the crash
 *     detection, proving the harness itself works.
 */
import {
  Component,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import { CardHoverPortal } from "../pages/duels/table2d/CardHoverPortal";
import type { CompactCardData } from "../pages/duels/table2d/table2dTypes";
import "../pages/duels/table2d/table2d.css";

const HAND_CARD: CompactCardData = {
  id: "h-probe-1",
  name: "Lightning Bolt",
  imageUrl: null,
  typeLine: "Instant",
  manaCost: "{R}",
  oracleText: "Lightning Bolt deals 3 damage to any target.",
  tapped: false,
  counters: {},
};

// ---------------------------------------------------------------------------
// The old, broken shape kept ONLY to validate that this probe can detect the
// violation (it must FAIL rendering when rendered with the same cycle).
// ---------------------------------------------------------------------------
function BrokenHoverPortal({ card, cursorPos }: { card: CompactCardData | null; cursorPos: { x: number; y: number } | null }) {
  const [enriched] = useState<boolean | null>(null);
  useEffect(() => { /* enrichment effect (previously happened before the return) */ }, [card?.id]);
  if (!card || !cursorPos) return null;
  const style = useMemo(() => ({ left: `${cursorPos.x + 24}px` }), [cursorPos]);
  return (
    <div className="c2d-hover-portal-card" style={style}>
      {card.name} · {String(enriched)}
    </div>
  );
}

const STEPS: Array<{ card: CompactCardData | null; pos: { x: number; y: number } | null }> = [
  { card: null, pos: null },
  { card: HAND_CARD, pos: { x: 300, y: 300 } },
  { card: null, pos: null },
  { card: HAND_CARD, pos: { x: 320, y: 310 } },
  { card: null, pos: null },
];

class CaptureBoundary extends Component<
  PropsWithChildren<{ onError: (message: string) => void }>,
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(error: unknown) {
    this.props.onError(error instanceof Error ? error.message : String(error));
  }
  render(): ReactNode {
    return this.state.hasError ? null : this.props.children;
  }
}

function Harness() {
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);
  const [done, setDone] = useState(false);

  const captureError = (message: string) => {
    setErrors((prev) => [...prev, message]);
  };

  useEffect(() => {
    if (step >= STEPS.length) {
      setDone(true);
      return;
    }
    const timer = window.setTimeout(() => setStep((s) => s + 1), 120);
    return () => window.clearTimeout(timer);
  }, [step]);

  const current = STEPS[Math.min(step, STEPS.length - 1)];

  return (
    <>
      <CaptureBoundary onError={captureError}>
        {variant === "broken" ? (
          <BrokenHoverPortal card={current.card} cursorPos={current.pos} />
        ) : (
          <CardHoverPortal card={current.card} cursorPos={current.pos} pinnedCardId={null} />
        )}
      </CaptureBoundary>

      <div style={{ position: "fixed", top: 8, left: 8, zIndex: 50000, font: "12px monospace", color: "#9f6" }}>
        step: {step + 1}/{STEPS.length} · caught: {errors.length}
      </div>
      <div id="probe-status" data-done={String(done)} data-errors={JSON.stringify(errors)} style={{ display: "none" }} />
    </>
  );
}

const params = new URLSearchParams(window.location.search);
const variant = params.get("variant") === "broken" ? "broken" : "fixed";

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(<Harness />);
}
