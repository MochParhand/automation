import { useRef, useState } from 'react';
import type { SendCommandPayload } from '../types/api';
import { ApiError, errorMessage } from './api';
import { commandFingerprint, newTaskKey } from './tasks';

interface Intent {
  fingerprint: string;
  key: string;
  conflict?: boolean;
}

interface Draft {
  agentId: string;
  instruction: string;
  payloadText: string;
  showPayload: boolean;
  intent?: Intent;
}

const emptyDraft: Draft = { agentId: '', instruction: '', payloadText: '{}', showPayload: false };

function readDraft(key: string): Draft {
  try {
    return { ...emptyDraft, ...JSON.parse(sessionStorage.getItem(key) ?? '{}') };
  } catch {
    return emptyDraft;
  }
}

function storeDraft(key: string, draft: Draft) {
  try {
    sessionStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // Draf tetap tersedia di memori jika penyimpanan sesi tidak tersedia.
  }
}

export function useCommandDraft(key: string, send: (payload: SendCommandPayload, key: string) => Promise<void>) {
  const [draft, setDraft] = useState(() => readDraft(key));
  const current = useRef(draft);
  const inFlight = useRef(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function update(changes: Partial<Draft>) {
    const next = { ...current.current, ...changes };
    current.current = next;
    setDraft(next);
    storeDraft(key, next);
  }

  async function submit(agentId: string) {
    const { instruction, payloadText, showPayload, intent: prior } = current.current;
    if (inFlight.current || !agentId || !instruction.trim()) return;

    let input: Record<string, unknown> = {};
    if (showPayload && payloadText.trim()) {
      try {
        const parsed: unknown = JSON.parse(payloadText);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
        input = parsed as Record<string, unknown>;
      } catch {
        setError('Data tambahan harus berupa objek JSON yang valid.');
        return;
      }
    }
    const payload = { agent_id: agentId, instruction: instruction.trim(), input_payload: input };
    const fingerprint = commandFingerprint(payload);
    const intent = prior?.fingerprint === fingerprint ? prior : { fingerprint, key: newTaskKey() };
    const conflictMessage = 'Kunci pengiriman bentrok (HTTP 409). Ubah isi perintah sebelum mengirim aksi baru.';
    if (intent.conflict) {
      setError(conflictMessage);
      return;
    }

    inFlight.current = true;
    update({ agentId, intent });
    setSending(true);
    setError(null);
    try {
      await send(payload, intent.key);
      const stored = readDraft(key);
      if (stored.intent?.key === intent.key && commandDraftMatches(stored, current.current)) {
        storeDraft(key, { ...emptyDraft, agentId });
      }
      current.current = { ...emptyDraft, agentId };
      setDraft(current.current);
    } catch (failure) {
      const conflict = failure instanceof ApiError && failure.code === 'IDEMPOTENCY_CONFLICT';
      if (conflict) {
        const next = { ...intent, conflict: true };
        current.current = { ...current.current, intent: next };
        setDraft(current.current);
        const stored = readDraft(key);
        if (stored.intent?.key === intent.key) storeDraft(key, { ...stored, intent: next });
      }
      setError(conflict ? conflictMessage : errorMessage(failure, 'Gagal mengirim perintah'));
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  return { draft, sending, error, update, submit };
}

function commandDraftMatches(a: Draft, b: Draft) {
  return a.instruction === b.instruction && a.agentId === b.agentId &&
    a.payloadText === b.payloadText && a.showPayload === b.showPayload;
}
