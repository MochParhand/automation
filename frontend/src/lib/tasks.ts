import type { Message, PendingAction, SendCommandPayload, Task } from '../types/api';

export function getPendingAction(output: unknown): PendingAction | null {
  if (!output || typeof output !== 'object' || !('pending_action' in output)) return null;
  const action = output.pending_action;
  if (!action || typeof action !== 'object') return null;
  const { proposal_id, version, tool, target_label, summary } = action as Record<string, unknown>;
  return typeof proposal_id === 'string' && proposal_id.length > 0 &&
    typeof version === 'number' && typeof tool === 'string' &&
    typeof target_label === 'string' && typeof summary === 'string'
    ? { proposal_id, version, tool, target_label, summary }
    : null;
}

export function taskToMessage(task: Task, agentName: string, previous?: Message): Message {
  return {
    task_id: task.id,
    agent_id: task.agent_id,
    agent_name: previous?.agent_name ?? agentName,
    instruction: task.instruction,
    output_result: task.output_result,
    feedback: task.feedback,
    status: task.status,
    logs: previous?.logs ?? [],
    created_at: task.created_at,
  };
}

export function commandFingerprint(payload: SendCommandPayload): string {
  return JSON.stringify({ ...payload, input_payload: payload.input_payload ?? {} }, (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]))
      : value,
  );
}

export function newTaskKey(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}
