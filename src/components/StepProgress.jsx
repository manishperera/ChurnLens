import Badge from "./Badge";

export default function StepProgress({ steps }) {
  return (
    <div className="stepper">
      {steps.map((s, idx) => (
        <div key={s.label} className="stepper__item">
          <div className="stepper__top">
            <div className={`dot dot--${s.status}`} />
            <div className="stepper__label">{s.label}</div>
            <div className="stepper__badge">
              {s.status === "done" && <Badge tone="ok">✅ Done</Badge>}
              {s.status === "working" && <Badge tone="warn">⏳ Working</Badge>}
              {s.status === "error" && <Badge tone="bad">❌ Error</Badge>}
              {s.status === "idle" && <Badge tone="neutral">…</Badge>}
            </div>
          </div>
          {idx !== steps.length - 1 && <div className="stepper__line" />}
        </div>
      ))}
    </div>
  );
}
