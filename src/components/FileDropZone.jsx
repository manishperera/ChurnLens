import { useRef, useState } from "react";
import Badge from "./Badge";

export default function FileDropZone({
  label,
  hint,
  accept = ".csv",
  file,
  onPick,
  required,
}) {
  const inputRef = useRef(null);
  const [drag, setDrag] = useState(false);

  const onBrowse = () => inputRef.current?.click();

  const onChange = (e) => {
    const f = e.target.files?.[0];
    if (f) onPick(f);
  };

  const onDrop = (e) => {
    e.preventDefault();
    setDrag(false);
    const f = e.dataTransfer.files?.[0];
    if (f) onPick(f);
  };

  return (
    <div
      className={`drop ${drag ? "drop--drag" : ""}`}
      onDragEnter={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        setDrag(false);
      }}
      onDrop={onDrop}
      onClick={onBrowse}
      role="button"
      tabIndex={0}
    >
      <div className="drop__head">
        <div className="drop__title">
          {label} {required ? <span className="req">*</span> : null}
        </div>
        <div className="drop__meta">
          {file ? <Badge tone="ok">Selected</Badge> : <Badge tone="neutral">CSV</Badge>}
        </div>
      </div>

      <div className="drop__body">
        <div className="drop__name">{file ? file.name : "Drag & drop or click to choose"}</div>
        <div className="drop__hint">{hint}</div>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={onChange}
      />
    </div>
  );
}
