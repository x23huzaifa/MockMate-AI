/**
 * Answer replay — after a VOICE interview, lists the answers that have a
 * recording, each with a native audio player and a Delete button.
 * Recordings live only on this computer's disk. Renders nothing when there
 * are no clips (text mode never records) or when the list fails to load.
 */
import { useEffect, useState } from "react";
import { clipUrl, deleteAnswerClip, listAnswerClips } from "../lib/answerRecorder";
import "./AnswerReplay.css";

export interface AnswerReplayProps {
  sessionId: number;
  /** How many answers the interview had (only indexes below this are shown). */
  answerCount: number;
}

export default function AnswerReplay({ sessionId, answerCount }: AnswerReplayProps) {
  const [indexes, setIndexes] = useState<number[]>([]);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Load the list of recorded answers for this session.
  useEffect(() => {
    let alive = true;
    listAnswerClips(sessionId)
      .then((list) => {
        if (alive) setIndexes(list.filter((i) => i < answerCount));
      })
      .catch(() => {
        if (alive) setIndexes([]);
      });
    return () => {
      alive = false;
    };
  }, [sessionId, answerCount]);

  // Delete one recording, then remove it from the list.
  async function remove(index: number) {
    setBusy(index);
    setError(null);
    try {
      await deleteAnswerClip(sessionId, index);
      setIndexes((list) => list.filter((i) => i !== index));
    } catch {
      setError("Could not delete that recording. Try again.");
    } finally {
      setBusy(null);
    }
  }

  if (indexes.length === 0) return null;

  return (
    <section className="mm-replay" aria-label="Replay your answers">
      <h3 className="mm-replay-title">Replay your answers</h3>
      <p className="mm-replay-note">
        Your recorded answers are kept only on this computer (local disk). Delete them any time.
      </p>
      <ol className="mm-replay-list">
        {indexes.map((i) => (
          <li key={i} className="mm-replay-item">
            <span className="mm-replay-label">Answer {i + 1}</span>
            <audio className="mm-replay-audio" controls preload="none" src={clipUrl(sessionId, i)} />
            <button
              type="button"
              className="mm-replay-delete"
              onClick={() => void remove(i)}
              disabled={busy === i}
            >
              {busy === i ? "Deleting…" : "Delete"}
            </button>
          </li>
        ))}
      </ol>
      {error && (
        <p className="mm-replay-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
