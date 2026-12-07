import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Compass,
  GripHorizontal,
  Minimize2,
  Play,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import BaseGremlin3D from "./BaseGremlin3D";
import { GUIDE_ZONES } from "../gremlinGuideData";

const POS_STORAGE_KEY = "gremlin_guide_pos_v1";
const GREMLIN_SIZE = 128;

const SHOWCASE_ANIMS = [
  { id: "idle", label: "Idle" },
  { id: "wave", label: "Wave" },
  { id: "concussed", label: "Dizzy" },
  { id: "explaining", label: "Explain" },
  { id: "tourHop", label: "Hop" },
  { id: "grabbed", label: "Hold" },
  { id: "sleeping", label: "Snooze" },
];

function clampPos(x, y) {
  const maxX = Math.max(16, window.innerWidth - GREMLIN_SIZE - 12);
  const maxY = Math.max(16, window.innerHeight - GREMLIN_SIZE - 12);
  return {
    x: Math.min(maxX, Math.max(12, x)),
    y: Math.min(maxY, Math.max(12, y)),
  };
}

function defaultCornerPos() {
  return clampPos(window.innerWidth - GREMLIN_SIZE - 22, window.innerHeight - GREMLIN_SIZE - 22);
}

export default function GremlinGuideCompanion({ activeTab }) {
  const [pos, setPos] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(POS_STORAGE_KEY) || "null");
      if (saved && typeof saved.x === "number" && typeof saved.y === "number") {
        return clampPos(saved.x, saved.y);
      }
    } catch {
      // ignore storage errors
    }
    return defaultCornerPos();
  });

  const [minimized, setMinimized] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [gliding, setGliding] = useState(false);
  const [velocityX, setVelocityX] = useState(0);
  const [velocityY, setVelocityY] = useState(0);
  const [lookAt, setLookAt] = useState({ x: 0, y: 0 });
  const [hoveredZoneId, setHoveredZoneId] = useState(null);
  const [activeZoneId, setActiveZoneId] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [manualAnim, setManualAnim] = useState(null);
  const [animState, setAnimState] = useState("entering");
  const [showHint, setShowHint] = useState(true);
  const [shakeWarning, setShakeWarning] = useState(false);

  const posRef = useRef(pos);
  posRef.current = pos;
  const animTimerRef = useRef(null);

  const dragRef = useRef({
    active: false,
    moved: false,
    startClientX: 0,
    startClientY: 0,
    offsetX: 0,
    offsetY: 0,
    lastClientX: 0,
    lastClientY: 0,
    lastMoveAt: 0,
    smoothVx: 0,
    smoothVy: 0,
    lastSignX: 0,
    lastPeakX: 0,
    reversals: 0,
    shakeEnergy: 0,
    concussedTriggered: false,
  });

  // Smoothly decay tilt velocity back to upright if cursor pauses while still holding
  useEffect(() => {
    if (!isDragging) return;
    let rafId = 0;
    const decay = () => {
      const d = dragRef.current;
      if (!d.active) return;
      if (performance.now() - d.lastMoveAt > 52) {
        d.smoothVx *= 0.88;
        d.smoothVy *= 0.88;
        if (Math.abs(d.smoothVx) < 0.05) d.smoothVx = 0;
        if (Math.abs(d.smoothVy) < 0.05) d.smoothVy = 0;
        setVelocityX(d.smoothVx);
        setVelocityY(d.smoothVy);
      }
      rafId = requestAnimationFrame(decay);
    };
    rafId = requestAnimationFrame(decay);
    return () => cancelAnimationFrame(rafId);
  }, [isDragging]);

  useEffect(() => {
    return () => {
      if (animTimerRef.current) clearTimeout(animTimerRef.current);
    };
  }, []);

  // Initial pop-out on mount
  useEffect(() => {
    const enterTimer = setTimeout(() => {
      setAnimState((prev) => (prev === "entering" ? "idle" : prev));
    }, 1800);
    const hintTimer = setTimeout(() => setShowHint(false), 6500);
    return () => {
      clearTimeout(enterTimer);
      clearTimeout(hintTimer);
    };
  }, []);

  // Re-clamp on window resize
  useEffect(() => {
    const onResize = () => setPos((p) => clampPos(p.x, p.y));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Esc closes tutorial or quick menu
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        setActiveZoneId(null);
        setMenuOpen(false);
        setManualAnim(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Global cursor tracking for idle head/eyes
  useEffect(() => {
    const onMove = (e) => {
      if (dragRef.current.active) return;
      const cx = posRef.current.x + GREMLIN_SIZE / 2;
      const cy = posRef.current.y + GREMLIN_SIZE / 2;
      setLookAt({
        x: Math.max(-1, Math.min(1, (e.clientX - cx) / 420)),
        y: Math.max(-1, Math.min(1, -(e.clientY - cy) / 420)),
      });
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, []);

  // Clear highlight when tab changes
  useEffect(() => {
    setActiveZoneId(null);
    setHoveredZoneId(null);
  }, [activeTab]);

  // Apply dashed highlight attribute to hovered or explained DOM element
  useEffect(() => {
    const prevNodes = document.querySelectorAll('[data-gremlin-drop-active="true"]');
    prevNodes.forEach((n) => n.removeAttribute("data-gremlin-drop-active"));

    const highlightId = isDragging ? hoveredZoneId : activeZoneId;
    if (highlightId) {
      const target = document.querySelector(`[data-gremlin-guide="${highlightId}"]`);
      if (target) target.setAttribute("data-gremlin-drop-active", "true");
    }
  }, [hoveredZoneId, activeZoneId, isDragging]);

  // Determine effective animation state
  const effectiveAnim = manualAnim
    ? manualAnim
    : isDragging
    ? hoveredZoneId
      ? "hoverZone"
      : "grabbed"
    : gliding
    ? "tourHop"
    : activeZoneId
    ? animState === "dropped" || animState === "concussed"
      ? animState
      : "explaining"
    : animState;

  const findZoneUnderPoint = useCallback((clientX, clientY) => {
    const els = document.elementsFromPoint(clientX, clientY);
    for (const el of els) {
      const zoneEl = el.closest?.("[data-gremlin-guide]");
      if (zoneEl) {
        const id = zoneEl.getAttribute("data-gremlin-guide");
        if (id && GUIDE_ZONES[id]) return id;
      }
    }
    return null;
  }, []);

  const handlePointerDown = (e) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    setShowHint(false);
    setManualAnim(null);

    const d = dragRef.current;
    d.active = true;
    d.moved = false;
    d.startClientX = e.clientX;
    d.startClientY = e.clientY;
    d.lastClientX = e.clientX;
    d.lastClientY = e.clientY;
    d.lastMoveAt = performance.now();
    d.smoothVx = 0;
    d.smoothVy = 0;
    d.lastSignX = 0;
    d.lastPeakX = e.clientX;
    d.reversals = 0;
    d.shakeEnergy = 0;
    d.concussedTriggered = false;
    setShakeWarning(false);
    d.offsetX = e.clientX - posRef.current.x;
    d.offsetY = e.clientY - posRef.current.y;

    const onWindowMove = (ev) => {
      if (!dragRef.current.active) return;
      const dist = Math.hypot(
        ev.clientX - dragRef.current.startClientX,
        ev.clientY - dragRef.current.startClientY
      );
      if (!dragRef.current.moved && dist >= 6) {
        dragRef.current.moved = true;
        setIsDragging(true);
        setMenuOpen(false);
        setActiveZoneId(null);
      }

      if (dragRef.current.moved) {
        const d = dragRef.current;
        const now = performance.now();
        const dtMs = Math.max(8, now - d.lastMoveAt);
        const dx = ev.clientX - d.lastClientX;
        const dy = ev.clientY - d.lastClientY;
        const normScale = 16.67 / dtMs;
        const instVx = Math.max(-46, Math.min(46, dx * normScale));
        const instVy = Math.max(-46, Math.min(46, dy * normScale));
        d.lastClientX = ev.clientX;
        d.lastClientY = ev.clientY;
        d.lastMoveAt = now;
        d.smoothVx = d.smoothVx * 0.52 + instVx * 0.48;
        d.smoothVy = d.smoothVy * 0.52 + instVy * 0.48;
        setVelocityX(d.smoothVx);
        setVelocityY(d.smoothVy);

        // Detect vigorous left-right shaking to trigger concussion / dizzy state
        d.shakeEnergy *= Math.exp(-dtMs / 750);
        if (dtMs > 420) d.reversals = 0;
        const sign = Math.abs(dx) >= 3 ? Math.sign(dx) : d.lastSignX;
        if (sign !== 0 && d.lastSignX !== 0 && sign !== d.lastSignX) {
          const stroke = Math.abs(ev.clientX - d.lastPeakX);
          if (stroke >= 18) {
            d.reversals += 1;
            d.shakeEnergy += Math.min(120, stroke);
            d.lastPeakX = ev.clientX;
            d.lastSignX = sign;
            if (d.reversals >= 3 && d.shakeEnergy >= 115 && !d.concussedTriggered) {
              d.concussedTriggered = true;
              setShakeWarning(true);
            }
          }
        } else if (d.lastSignX === 0 && sign !== 0) {
          d.lastSignX = sign;
          d.lastPeakX = ev.clientX;
        } else if (sign !== 0) {
          d.lastPeakX =
            sign > 0
              ? Math.max(d.lastPeakX, ev.clientX)
              : Math.min(d.lastPeakX, ev.clientX);
        }

        const next = clampPos(
          ev.clientX - d.offsetX,
          ev.clientY - d.offsetY
        );
        setPos(next);

        const zone = findZoneUnderPoint(ev.clientX, ev.clientY);
        setHoveredZoneId(zone);
      }
    };

    const onWindowUp = (ev) => {
      window.removeEventListener("pointermove", onWindowMove);
      window.removeEventListener("pointerup", onWindowUp);
      window.removeEventListener("pointercancel", onWindowUp);

      if (!dragRef.current.active) return;
      const wasDragged = dragRef.current.moved;
      const wasShaken = dragRef.current.concussedTriggered;
      dragRef.current.active = false;
      dragRef.current.smoothVx = 0;
      dragRef.current.smoothVy = 0;
      setIsDragging(false);
      setShakeWarning(false);
      setVelocityX(0);
      setVelocityY(0);

      if (animTimerRef.current) clearTimeout(animTimerRef.current);

      if (wasDragged) {
        const droppedZone = findZoneUnderPoint(ev.clientX, ev.clientY);
        setHoveredZoneId(null);

        try {
          localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(posRef.current));
        } catch {
          // ignore
        }

        if (droppedZone) {
          setActiveZoneId(droppedZone);
        }

        if (wasShaken) {
          setAnimState("concussed");
          animTimerRef.current = setTimeout(() => setAnimState("idle"), 3600);
        } else {
          setAnimState("dropped");
          animTimerRef.current = setTimeout(() => setAnimState("idle"), 580);
        }
      } else {
        // Quick click -> wave & toggle menu
        setMenuOpen((v) => !v);
        setActiveZoneId(null);
        setAnimState("wave");
        animTimerRef.current = setTimeout(() => setAnimState("idle"), 1900);
      }
    };

    window.addEventListener("pointermove", onWindowMove);
    window.addEventListener("pointerup", onWindowUp);
    window.addEventListener("pointercancel", onWindowUp);
  };

  // Guided Tour: hop smoothly to next visible [data-gremlin-guide] zone
  const hopToZone = (zoneId) => {
    const el = document.querySelector(`[data-gremlin-guide="${zoneId}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "nearest" });

    setTimeout(() => {
      const rect = el.getBoundingClientRect();
      const targetX =
        rect.right + GREMLIN_SIZE + 16 < window.innerWidth
          ? rect.right + 10
          : Math.max(16, rect.left - GREMLIN_SIZE - 10);
      const targetY = Math.max(
        16,
        Math.min(window.innerHeight - GREMLIN_SIZE - 16, rect.top + rect.height / 2 - GREMLIN_SIZE / 2)
      );
      const clamped = clampPos(targetX, targetY);

      setMenuOpen(false);
      setVelocityX(Math.max(-25, Math.min(25, (clamped.x - posRef.current.x) * 0.06)));
      setGliding(true);
      setPos(clamped);
      setActiveZoneId(zoneId);
      try {
        localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(clamped));
      } catch {
        // ignore
      }
      setTimeout(() => {
        setGliding(false);
        setVelocityX(0);
      }, 580);
    }, 180);
  };

  const handleStartTour = () => {
    const visibleIds = Array.from(document.querySelectorAll("[data-gremlin-guide]"))
      .map((el) => el.getAttribute("data-gremlin-guide"))
      .filter((id) => id && GUIDE_ZONES[id]);
    if (visibleIds.length > 0) {
      hopToZone(visibleIds[0]);
    }
  };

  const handleNextStop = () => {
    const visibleIds = Array.from(new Set(
      Array.from(document.querySelectorAll("[data-gremlin-guide]"))
        .map((el) => el.getAttribute("data-gremlin-guide"))
        .filter((id) => id && GUIDE_ZONES[id])
    ));
    if (visibleIds.length === 0) return;
    const idx = visibleIds.indexOf(activeZoneId);
    const nextId = visibleIds[(idx + 1) % visibleIds.length];
    hopToZone(nextId);
  };

  const handleResetCorner = () => {
    const corner = defaultCornerPos();
    setGliding(true);
    setPos(corner);
    setActiveZoneId(null);
    setMenuOpen(false);
    setManualAnim(null);
    try {
      localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(corner));
    } catch {
      // ignore
    }
    setTimeout(() => setGliding(false), 550);
  };

  if (minimized) {
    return (
      <button
        type="button"
        onClick={() => {
          setMinimized(false);
          setAnimState("entering");
          setTimeout(() => setAnimState("idle"), 1600);
        }}
        className="fixed bottom-5 right-5 z-50 inline-flex items-center gap-2 rounded-full border border-[#E2DDD2] bg-white px-3.5 py-2 text-xs font-semibold text-[#141413] shadow-lg transition hover:border-[#C96442]"
        title="Wake 3D Guide Gremlin"
      >
        <span className="h-2.5 w-2.5 rounded-full bg-[#C96442]" />
        Wake Guide Gremlin
      </button>
    );
  }

  // Decide which side the tutorial card / menu should anchor on
  const onRightHalf = pos.x + GREMLIN_SIZE / 2 > window.innerWidth / 2;
  const explainSide = onRightHalf ? -1 : 1;
  const activeGuide = activeZoneId ? GUIDE_ZONES[activeZoneId] : null;
  const hoveredGuide = hoveredZoneId ? GUIDE_ZONES[hoveredZoneId] : null;

  // Smart clamped popover coordinates
  const cardWidth = 320;
  const cardLeft = onRightHalf
    ? Math.max(12, pos.x - cardWidth - 10)
    : Math.min(window.innerWidth - cardWidth - 12, pos.x + GREMLIN_SIZE + 10);
  const cardTop = Math.max(16, Math.min(window.innerHeight - 360, pos.y - 20));

  return (
    <>
      {/* Draggable 3D Gremlin Avatar */}
      <div
        onPointerDown={handlePointerDown}
        style={{
          left: pos.x,
          top: pos.y,
          width: GREMLIN_SIZE,
          height: GREMLIN_SIZE,
          touchAction: "none",
          pointerEvents: isDragging ? "none" : "auto",
          transition: gliding ? "left 520ms cubic-bezier(0.22, 1, 0.36, 1), top 520ms cubic-bezier(0.22, 1, 0.36, 1)" : undefined,
        }}
        className={`fixed z-50 select-none ${
          isDragging ? "cursor-grabbing" : "cursor-grab"
        }`}
        title="Click for menu, or hold & drag onto any section for a tutorial"
      >
        {/* First-load Whisper Hint */}
        {showHint && !isDragging && !activeGuide && !menuOpen && (
          <div className="speech-pop pointer-events-none absolute -top-9 right-1 w-max max-w-[220px] rounded-xl border border-[#E2DDD2] bg-white px-3 py-1.5 text-[11px] font-medium text-[#141413] shadow-md">
            Hold &amp; drag me onto any section!
            <span className="absolute -bottom-1.5 right-10 h-2.5 w-2.5 rotate-45 border-b border-r border-[#E2DDD2] bg-white" />
          </div>
        )}

        {/* Snoozing Zzz bubble */}
        {effectiveAnim === "sleeping" && !isDragging && (
          <div className="pointer-events-none absolute -top-3 right-2 animate-pulse rounded-full border border-[#E6E2D8] bg-white/95 px-2 py-0.5 text-[10px] font-semibold tracking-widest text-[#6E6B63] shadow-xs">
            z z z
          </div>
        )}

        {/* Concussion orbiting stars & dizzy badge */}
        {effectiveAnim === "concussed" && !isDragging && (
          <>
            <div className="pointer-events-none absolute -top-2 left-1/2 -translate-x-1/2" style={{ width: 64, height: 26 }}>
              <div className="g-dizzy-orbit relative h-full w-full">
                <span className="absolute -top-1 left-1/2 -translate-x-1/2 text-xs text-amber-500 drop-shadow-xs">★</span>
                <span className="absolute bottom-0 left-1 text-[10px] text-yellow-500 drop-shadow-xs">✦</span>
                <span className="absolute bottom-0 right-1 text-xs text-amber-400 drop-shadow-xs">★</span>
              </div>
            </div>
            <div className="speech-pop pointer-events-none absolute -top-9 left-1/2 w-max -translate-x-1/2 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[10px] font-semibold text-amber-900 shadow-xs">
              Whoa… dizzy!
            </div>
          </>
        )}

        {/* Dragging Target Preview Pill */}
        {isDragging && (
          <div className="pointer-events-none absolute -top-8 left-1/2 w-max max-w-[230px] -translate-x-1/2 rounded-full bg-[#141413] px-3 py-1 text-[11px] font-semibold text-white shadow-md">
            {shakeWarning
              ? "Whoa! Too fast — getting dizzy!"
              : hoveredGuide
              ? `Drop to explain: ${hoveredGuide.title}`
              : "Drag onto any section"}
          </div>
        )}

        <BaseGremlin3D
          animation={effectiveAnim}
          size={GREMLIN_SIZE}
          velocityX={velocityX}
          velocityY={velocityY}
          lookAt={lookAt}
          explainSide={explainSide}
        />

        {/* Subtle Grab Pill under feet */}
        {!isDragging && (
          <div className="pointer-events-none -mt-3 flex justify-center">
            <span className="inline-flex items-center gap-1 rounded-full border border-[#E6E2D8] bg-white/90 px-2 py-0.5 text-[10px] font-medium text-[#6E6B63] shadow-2xs backdrop-blur-xs">
              <GripHorizontal className="h-2.5 w-2.5 text-[#C96442]" />
              Guide
            </span>
          </div>
        )}
      </div>

      {/* Anchored Tutorial & Usage Popover when dropped on a section */}
      {activeGuide && !isDragging && (
        <div
          style={{ left: cardLeft, top: cardTop, width: cardWidth }}
          className="speech-pop fixed z-50 rounded-2xl border border-[#141413] bg-white p-4 shadow-xl"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="inline-block rounded-full border border-[#EED3C8] bg-[#FBF2EE] px-2 py-0.5 text-[10px] font-semibold text-[#9A4227]">
                {activeGuide.badge}
              </span>
              <h3 className="mt-1 font-serif-display text-base font-medium text-[#141413]">
                {activeGuide.title}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setActiveZoneId(null)}
              className="rounded-lg p-1 text-[#6E6B63] hover:bg-[#FAF9F6] hover:text-[#141413]"
              title="Close guide"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <p className="mt-1.5 text-xs leading-relaxed text-[#3D3C38]">
            {activeGuide.summary}
          </p>

          {activeGuide.steps?.length > 0 && (
            <div className="mt-3 rounded-xl bg-[#FAF9F6] p-3">
              <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#6E6B63]">
                How to use it
              </div>
              <ol className="space-y-1 text-xs text-[#141413]">
                {activeGuide.steps.map((step, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#141413] text-[10px] font-bold text-white">
                      {i + 1}
                    </span>
                    <span className="leading-snug text-[#2D2C28]">{step}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}

          {activeGuide.tips?.length > 0 && (
            <ul className="mt-2.5 space-y-1 text-[11px] text-[#6E6B63]">
              {activeGuide.tips.map((tip, i) => (
                <li key={i} className="flex items-start gap-1.5">
                  <Sparkles className="mt-0.5 h-3 w-3 shrink-0 text-[#C96442]" />
                  <span>{tip}</span>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-3.5 flex items-center justify-between border-t border-[#F0ECE1] pt-2.5">
            <button
              type="button"
              onClick={() => setMinimized(true)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#6E6B63] hover:text-[#141413]"
            >
              <Minimize2 className="h-3 w-3" />
              Minimize
            </button>

            <button
              type="button"
              onClick={handleNextStop}
              className="inline-flex items-center gap-1 rounded-xl bg-[#141413] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#2C2C2A]"
            >
              Next stop
              <ArrowRight className="h-3.5 w-3.5 text-[#C96442]" />
            </button>
          </div>
        </div>
      )}

      {/* Quick Menu & Animation Showcase on simple click */}
      {menuOpen && !activeGuide && !isDragging && (
        <div
          style={{ left: cardLeft, top: Math.max(16, Math.min(window.innerHeight - 280, pos.y - 40)), width: 280 }}
          className="speech-pop fixed z-50 rounded-2xl border border-[#E2DDD2] bg-white p-4 shadow-xl"
        >
          <div className="flex items-center justify-between">
            <div className="font-serif-display text-sm font-medium text-[#141413]">
              3D Gremlin Guide
            </div>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                setManualAnim(null);
              }}
              className="rounded-lg p-1 text-[#6E6B63] hover:bg-[#FAF9F6]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <p className="mt-1 text-xs text-[#6E6B63]">
            Click-hold and drag me onto any section of the page to see how it works, or start a tour.
          </p>

          <button
            type="button"
            onClick={handleStartTour}
            className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#141413] px-3 py-2 text-xs font-semibold text-white hover:bg-[#2C2C2A]"
          >
            <Compass className="h-3.5 w-3.5 text-[#C96442]" />
            Start Guided Tour
          </button>

          <div className="mt-3 border-t border-[#F0ECE1] pt-2.5">
            <div className="mb-1.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-[#6E6B63]">
              <Play className="h-2.5 w-2.5 text-[#C96442]" />
              Preview 3D Animations
            </div>
            <div className="flex flex-wrap gap-1">
              {SHOWCASE_ANIMS.map((item) => {
                const active = (manualAnim || "idle") === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setManualAnim(item.id === "idle" ? null : item.id)}
                    className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                      active
                        ? "border-[#141413] bg-[#141413] text-white"
                        : "border-[#E2DDD2] bg-[#FAF9F6] text-[#4A4842] hover:bg-[#F0ECE1]"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between border-t border-[#F0ECE1] pt-2.5 text-[11px]">
            <button
              type="button"
              onClick={handleResetCorner}
              className="inline-flex items-center gap-1 font-medium text-[#6E6B63] hover:text-[#141413]"
            >
              <RotateCcw className="h-3 w-3" />
              Reset corner
            </button>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                setMinimized(true);
              }}
              className="inline-flex items-center gap-1 font-medium text-[#6E6B63] hover:text-[#141413]"
            >
              <Minimize2 className="h-3 w-3" />
              Minimize
            </button>
          </div>
        </div>
      )}
    </>
  );
}
