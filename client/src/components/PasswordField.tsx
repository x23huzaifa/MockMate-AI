/**
 * Password input with a Show / Hide button and an inline error line.
 * Used by Login and Register.
 */
import { useState } from "react";

export default function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  disabled,
  error,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  disabled?: boolean;
  error?: string;
  hint?: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="mm-field">
      <label className="mm-label" htmlFor={id}>
        {label}
      </label>
      <div className="mm-pass">
        <input
          id={id}
          className="mm-input"
          type={visible ? "text" : "password"}
          autoComplete={autoComplete}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
        />
        <button
          type="button"
          className="mm-pass-toggle"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? "Hide password" : "Show password"}
        >
          {visible ? "Hide" : "Show"}
        </button>
      </div>
      {error ? (
        <div id={`${id}-error`} className="mm-field-error">
          {error}
        </div>
      ) : (
        hint && <div className="mm-hint">{hint}</div>
      )}
    </div>
  );
}
