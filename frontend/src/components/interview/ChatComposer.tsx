/**
 * The message box pinned to the bottom of the interview (like WhatsApp /
 * ChatGPT). Used by LiveInterview.tsx in "text" and "voice + text" modes.
 * Enter sends, Shift+Enter adds a line; the box grows up to 5 lines.
 */
import { useEffect, useRef } from "react";
import { canSend, composerKeyAction, counterText } from "../../lib/composer";

interface Props {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  maxLength: number;
  placeholder: string;
  /** Show the mic toggle on the left (voice + text mode only). */
  showMic?: boolean;
  micOn?: boolean;
  onToggleMic?: () => void;
  disabled?: boolean;
}

export default function ChatComposer(p: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);

  // Auto-grow: reset the height, then fit the content (CSS caps it at 5 lines).
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [p.value]);

  const counter = counterText(p.value.length, p.maxLength);

  return (
    <div className="mm-composer-wrap">
      <div className="mm-composer">
        {p.showMic && (
          <button
            type="button"
            className="mm-composer-mic"
            aria-pressed={p.micOn}
            aria-label={p.micOn ? "Mute microphone" : "Turn microphone on"}
            onClick={p.onToggleMic}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path
                fill="currentColor"
                d="M12 14a3 3 0 0 0 3-3V5a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.93V21h2v-3.07A7 7 0 0 0 19 11h-2Z"
              />
              {!p.micOn && <path d="M4 4l16 16" stroke="currentColor" strokeWidth="2" />}
            </svg>
          </button>
        )}
        <textarea
          ref={ref}
          className="mm-composer-input"
          rows={1}
          value={p.value}
          maxLength={p.maxLength}
          placeholder={p.placeholder}
          disabled={p.disabled}
          aria-label="Your answer"
          onChange={(e) => p.onChange(e.target.value)}
          onKeyDown={(e) => {
            const action = composerKeyAction({ key: e.key, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing });
            if (action === "send") {
              e.preventDefault();
              if (canSend(p.value)) p.onSend();
            }
          }}
        />
        <button
          type="button"
          className="mm-composer-send"
          onClick={p.onSend}
          disabled={p.disabled || !canSend(p.value)}
          aria-label="Send answer"
        >
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <path fill="currentColor" d="M3.4 20.4 21 12 3.4 3.6 3.4 10.2l12.6 1.8-12.6 1.8z" />
          </svg>
        </button>
      </div>
      <div className="mm-composer-hint">
        <span>Enter to send · Shift+Enter for new line</span>
        {counter && <span className="mm-composer-count">{counter}</span>}
      </div>
    </div>
  );
}
