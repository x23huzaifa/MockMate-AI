/** Labelled text input (or textarea) with an inline error line. */
export default function TextField({
  id,
  label,
  value,
  onChange,
  type = "text",
  autoComplete,
  disabled,
  error,
  multiline = false,
  maxLength,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  autoComplete?: string;
  disabled?: boolean;
  error?: string;
  multiline?: boolean;
  maxLength?: number;
}) {
  const shared = {
    id,
    className: "mm-input",
    value,
    disabled,
    maxLength,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? `${id}-error` : undefined,
  };
  return (
    <div className="mm-field">
      <label className="mm-label" htmlFor={id}>
        {label}
      </label>
      {multiline ? (
        <textarea {...shared} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input {...shared} type={type} autoComplete={autoComplete} onChange={(e) => onChange(e.target.value)} />
      )}
      {error && (
        <div id={`${id}-error`} className="mm-field-error">
          {error}
        </div>
      )}
    </div>
  );
}
