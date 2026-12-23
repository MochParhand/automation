import { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import type { Agent, Message, Task, TaskArtifact } from '../types/api';
import { api, errorMessage } from './api';
import { mockApi } from './mockStore';
import { taskToMessage } from './tasks';

interface Feed {
  agents: Agent[];
  messages: Message[];
  artifacts: Record<string, TaskArtifact[]>;
  loading: boolean;
  error: string | null;
}

interface ArtifactRequest {
  revision: string;
  controller: AbortController;
  retryAfter?: number;
}

interface DivisionScope {
  active: boolean;
  request?: AbortController;
  artifacts: Map<string, ArtifactRequest>;
  feed: Feed;
}

const emptyFeed: Feed = { agents: [], messages: [], artifacts: {}, loading: false, error: null };

export function useDivisionFeed(divisionId: string | null, demo: boolean, source: string) {
  const backend = demo ? mockApi : api;
  const scope = useMemo<DivisionScope>(
    () => ({ active: false, artifacts: new Map(), feed: { ...emptyFeed, loading: !!divisionId } }),
    [divisionId, source],
  );
  const [snapshot, setSnapshot] = useState<{ scope: DivisionScope; feed: Feed }>();
  const publish = useCallback((changes: Partial<Feed>) => {
    if (!scope.active) return;
    scope.feed = { ...scope.feed, ...changes };
    setSnapshot({ scope, feed: scope.feed });
  }, [scope]);

  const loadArtifacts = useCallback((messages: Message[]) => {
    const eligible = new Map(messages
      .filter(({ status }) => status !== 'queued' && status !== 'running')
      .map((message) => [message.task_id, JSON.stringify([
        message.status,
        message.output_result,
        message.logs.length,
        message.logs.at(-1)?.created_at,
      ])]));
    const visible = { ...scope.feed.artifacts };
    let changed = false;
    for (const [id, entry] of scope.artifacts) {
      if (eligible.get(id) === entry.revision) continue;
      entry.controller.abort();
      scope.artifacts.delete(id);
      if (id in visible) {
        delete visible[id];
        changed = true;
      }
    }
    if (changed) publish({ artifacts: visible });

    for (const [id, revision] of eligible) {
      const previous = scope.artifacts.get(id);
      if (previous && (previous.retryAfter === undefined || previous.retryAfter > Date.now())) continue;
      const entry: ArtifactRequest = { revision, controller: new AbortController() };
      scope.artifacts.set(id, entry);
      void backend.getTaskArtifacts(id, entry.controller.signal).then((items) => {
        if (!scope.active || scope.artifacts.get(id) !== entry) return;
        publish({ artifacts: { ...scope.feed.artifacts, [id]: items } });
      }).catch(() => {
        entry.retryAfter = Date.now() + 15_000;
      });
    }
  }, [backend, publish, scope]);

  const refresh = useCallback(async ({ full = false, poll = false } = {}): Promise<boolean> => {
    if (!divisionId || !scope.active || (poll && scope.request)) return false;
    scope.request?.abort();
    const controller = new AbortController();
    scope.request = controller;
    if (!poll) publish({ loading: true });
    try {
      const [messages, agents] = await Promise.all([
        backend.getDivisionMessages(divisionId, controller.signal),
        full ? backend.getAgents(divisionId, controller.signal) : Promise.resolve(null),
      ]);
      if (!scope.active || controller.signal.aborted) return false;
      publish({ messages, ...(agents ? { agents } : {}), loading: false, error: null });
      loadArtifacts(messages);
      return true;
    } catch (error) {
      if (scope.active && !controller.signal.aborted) {
        publish({ loading: false, error: errorMessage(error, 'Gagal memuat percakapan') });
      }
      return false;
    } finally {
      if (scope.request === controller) scope.request = undefined;
    }
  }, [backend, divisionId, loadArtifacts, publish, scope]);

  useLayoutEffect(() => {
    scope.active = true;
    return () => {
      scope.active = false;
      scope.request?.abort();
      scope.request = undefined;
      for (const entry of scope.artifacts.values()) entry.controller.abort();
      scope.artifacts.clear();
    };
  }, [scope]);

  const applyTask = useCallback((task: Task, isCommand = false) => {
    if (!scope.active || task.division_id !== divisionId) return;
    const previous = scope.feed.messages.find((message) => message.task_id === task.id);
    if (isCommand && previous) return;
    scope.request?.abort();
    const agentName = scope.feed.agents.find((agent) => agent.id === task.agent_id)?.name ?? 'Agen';
    const message = taskToMessage(task, agentName, previous);
    const messages = previous
      ? scope.feed.messages.map((item) => item.task_id === task.id ? message : item)
      : [...scope.feed.messages, message];
    publish({ messages });
    loadArtifacts(messages);
  }, [divisionId, loadArtifacts, publish, scope]);

  return { ...(snapshot?.scope === scope ? snapshot.feed : scope.feed), refresh, applyTask };
}
