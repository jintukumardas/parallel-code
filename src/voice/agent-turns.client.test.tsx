import { createRoot, createSignal } from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentChatState, ChatItem, ChatRequest } from '../../electron/shared/agent-chat-types';
import type { AgentHookStatus } from '../store/agentHookStatus';

interface MockTask {
  id: string;
  agentIds: string[];
  mainAgentView?: 'chat';
}

const mocks = vi.hoisted(() => ({
  hooks: undefined as
    | undefined
    | {
        get: () => ReadonlyMap<string, AgentHookStatus>;
        set: (next: ReadonlyMap<string, AgentHookStatus>) => void;
      },
}));

vi.mock('../store/core', () => {
  const [store, setStore] = createStore({
    tasks: {} as Record<string, MockTask>,
    agents: {} as Record<string, { chatState?: AgentChatState }>,
  });
  return { store, setStore };
});
vi.mock('../store/agentHookStatus', () => {
  const [get, set] = createSignal<ReadonlyMap<string, AgentHookStatus>>(new Map());
  mocks.hooks = { get, set };
  return { getAgentHookStatus: (agentId: string) => get().get(agentId) ?? null };
});
vi.mock('../store/agent-chat', () => ({
  isAgentChat: (task: MockTask | undefined, agentId: string) =>
    task?.mainAgentView === 'chat' && task.agentIds[0] === agentId,
}));

import { setStore, store } from '../store/core';
import { watchAgentTurns, type AgentTurnEvent } from './agent-turns';

let clock = 1_000;
let dispose: (() => void) | undefined;

afterEach(() => {
  dispose?.();
  dispose = undefined;
  mocks.hooks?.set(new Map());
  setStore('tasks', reconcile({}));
  setStore('agents', reconcile({}));
});

function hook(agentId: string, status: Partial<AgentHookStatus> | null): void {
  const hooks = mocks.hooks;
  if (!hooks) throw new Error('hook status mock not loaded');
  const next = new Map(hooks.get());
  if (status === null) next.delete(agentId);
  else {
    clock += 10;
    next.set(agentId, {
      state: 'working',
      event: 'PreToolUse',
      since: clock,
      updatedAt: clock,
      unread: false,
      ...status,
    });
  }
  hooks.set(next);
}

function chat(agentId: string, state: Partial<AgentChatState>): void {
  const next: AgentChatState = { status: 'ready', items: [], requests: [], ...state };
  if (!store.agents[agentId]) setStore('agents', agentId, { chatState: next });
  else setStore('agents', agentId, 'chatState', reconcile(next));
}

const user = (id: string, text = 'do it'): ChatItem => ({ id, kind: 'user', text });
const assistant = (id: string, text: string): ChatItem => ({ id, kind: 'assistant', text });
const tool = (id: string): ChatItem => ({ id, kind: 'tool', text: 'ran' });

function watch(initialTask: string | undefined = 't1') {
  const events: AgentTurnEvent[] = [];
  const [taskId, setTaskId] = createSignal<string | undefined>(initialTask);
  createRoot((done) => {
    dispose = done;
    watchAgentTurns(taskId, (event) => events.push(event));
  });
  return { events, setTaskId };
}

describe('watchAgentTurns: terminal agents', () => {
  it('stays quiet at startup and on a turn already finished before watching', () => {
    setStore('tasks', 't1', { id: 't1', agentIds: ['a1', 'a2'] });
    hook('a1', { state: 'done', event: 'SessionStart' });
    hook('a2', { state: 'done', event: 'Stop', lastAssistantMessage: 'Old reply' });
    const { events } = watch();
    hook('a1', { state: 'done', event: 'Notification' });
    hook('a2', { state: 'done', event: 'Notification', lastAssistantMessage: 'Old reply' });
    expect(events).toEqual([]);
  });

  it('reports a finished turn once, with its reply', () => {
    setStore('tasks', 't1', { id: 't1', agentIds: ['a1'] });
    hook('a1', { state: 'done', event: 'SessionStart' });
    const { events } = watch();
    hook('a1', { state: 'working', event: 'UserPromptSubmit' });
    hook('a1', { state: 'working', event: 'PreToolUse', toolName: 'Bash' });
    expect(events).toEqual([]);
    hook('a1', { state: 'done', event: 'Stop', lastAssistantMessage: '  All tests pass.  ' });
    const doneSince = clock;
    // The idle reminder and a repeated snapshot re-report the same turn.
    hook('a1', { state: 'done', event: 'Notification', lastAssistantMessage: 'All tests pass.' });
    hook('a1', {
      state: 'done',
      event: 'Stop',
      since: doneSince,
      lastAssistantMessage: 'All tests pass.',
    });
    expect(events).toEqual([
      { kind: 'reply', taskId: 't1', agentId: 'a1', text: 'All tests pass.' },
    ]);

    // The next turn says the same words; it is a new turn, so it is told again.
    hook('a1', { state: 'working', event: 'UserPromptSubmit' });
    hook('a1', { state: 'done', event: 'Stop', lastAssistantMessage: 'All tests pass.' });
    expect(events).toHaveLength(2);
  });

  it('does not repeat a reply when a sent prompt is withdrawn', () => {
    setStore('tasks', 't1', { id: 't1', agentIds: ['a1'] });
    const { events } = watch();
    hook('a1', { state: 'done', event: 'Stop', lastAssistantMessage: 'Done.' });
    const finished = mocks.hooks?.get().get('a1');
    hook('a1', { state: 'working', event: 'PromptSent', source: 'terminal' });
    if (finished) hook('a1', finished);
    expect(events).toHaveLength(1);
  });

  it('skips interrupts, empty replies and sub-agent events other than their dialogs', () => {
    setStore('tasks', 't1', { id: 't1', agentIds: ['a1'] });
    const { events } = watch();
    hook('a1', { state: 'working', event: 'UserPromptSubmit' });
    hook('a1', { state: 'done', event: 'Interrupt', detail: 'Interrupted' });
    hook('a1', { state: 'working', event: 'UserPromptSubmit' });
    hook('a1', { state: 'done', event: 'Stop', lastAssistantMessage: '   ' });
    hook('a1', { state: 'working', event: 'UserPromptSubmit' });
    hook('a1', {
      state: 'waiting',
      event: 'PermissionRequest',
      prompt: 'permission',
      toolUseId: 'sub-tool',
      subagentId: 'sub-1',
    });
    hook('a1', {
      state: 'done',
      event: 'Stop',
      lastAssistantMessage: 'Sub-agent summary',
      subagentId: 'sub-1',
    });
    // The sub-agent's permission dialog is answered in the lead's terminal, so it is announced.
    expect(events).toEqual([
      { kind: 'needs-input', taskId: 't1', agentId: 'a1', prompt: 'permission' },
    ]);
  });

  it('reads a reply held behind background work once, not again at the real Stop', () => {
    setStore('tasks', 't1', { id: 't1', agentIds: ['a1'] });
    const { events } = watch();
    hook('a1', { state: 'working', event: 'UserPromptSubmit' });
    hook('a1', {
      state: 'working',
      event: 'SubagentRunning',
      background: true,
      lastAssistantMessage: 'Started the build in the background.',
    });
    const heldSince = clock;
    // Background sub-agent chatter, then the hold re-reported.
    hook('a1', { state: 'working', event: 'PreToolUse', subagentId: 'sub-1', background: true });
    hook('a1', {
      state: 'working',
      event: 'SubagentRunning',
      background: true,
      since: heldSince,
      lastAssistantMessage: 'Started the build in the background.',
    });
    hook('a1', {
      state: 'done',
      event: 'Stop',
      lastAssistantMessage: 'Started the build in the background.',
    });
    expect(events).toEqual([
      {
        kind: 'reply',
        taskId: 't1',
        agentId: 'a1',
        text: 'Started the build in the background.',
      },
    ]);
  });

  it('reports each permission request once while it stays open', () => {
    setStore('tasks', 't1', { id: 't1', agentIds: ['a1'] });
    const { events } = watch();
    hook('a1', { state: 'working', event: 'UserPromptSubmit' });
    hook('a1', {
      state: 'waiting',
      event: 'PermissionRequest',
      prompt: 'permission',
      toolName: 'Bash',
      toolUseId: 'tool-1',
      detail: 'rm -rf dist',
    });
    const since = clock;
    // Claude's permission notification re-reports the same dialog.
    hook('a1', {
      state: 'waiting',
      event: 'Notification',
      prompt: 'permission',
      since,
      toolUseId: 'tool-1',
      detail: 'Claude needs your permission',
    });
    expect(events).toEqual([
      {
        kind: 'needs-input',
        taskId: 't1',
        agentId: 'a1',
        prompt: 'permission',
        toolName: 'Bash',
        detail: 'rm -rf dist',
      },
    ]);
    // A parallel call's dialog, still in the same waiting stretch.
    hook('a1', {
      state: 'waiting',
      event: 'PermissionRequest',
      prompt: 'permission',
      since,
      toolName: 'Edit',
      toolUseId: 'tool-2',
    });
    expect(events).toHaveLength(2);
    // Answered, then asked a question.
    hook('a1', { state: 'working', event: 'PostToolUse' });
    hook('a1', {
      state: 'waiting',
      event: 'PreToolUse',
      prompt: 'question',
      toolName: 'AskUserQuestion',
      toolUseId: 'tool-3',
      detail: 'Which branch?',
    });
    expect(events.at(-1)).toEqual({
      kind: 'needs-input',
      taskId: 't1',
      agentId: 'a1',
      prompt: 'question',
      toolName: 'AskUserQuestion',
      detail: 'Which branch?',
    });
    expect(events).toHaveLength(3);
  });

  it('treats a notification followed by its call id as one request', () => {
    setStore('tasks', 't1', { id: 't1', agentIds: ['a1'] });
    const { events } = watch();
    hook('a1', { state: 'waiting', event: 'Notification', prompt: 'permission' });
    const since = clock;
    hook('a1', {
      state: 'waiting',
      event: 'PermissionRequest',
      prompt: 'permission',
      since,
      toolUseId: 'tool-1',
    });
    expect(events).toHaveLength(1);
  });

  it('does not report a request already open when watching starts', () => {
    setStore('tasks', 't1', { id: 't1', agentIds: ['a1'] });
    hook('a1', {
      state: 'waiting',
      event: 'PermissionRequest',
      prompt: 'permission',
      toolUseId: 'x',
    });
    const { events } = watch();
    hook('a1', {
      state: 'waiting',
      event: 'Notification',
      prompt: 'permission',
      since: clock,
      toolUseId: 'x',
    });
    expect(events).toEqual([]);
  });
});

describe('watchAgentTurns: chat agents', () => {
  function chatTask(): void {
    setStore('tasks', 't1', { id: 't1', agentIds: ['c1'], mainAgentView: 'chat' });
  }

  it('reports the turn reply from every assistant text after the prompt', () => {
    chatTask();
    chat('c1', { items: [user('u0'), assistant('x0', 'Earlier reply')] });
    const { events } = watch();
    expect(events).toEqual([]);
    chat('c1', {
      status: 'working',
      items: [user('u0'), assistant('x0', 'Earlier reply'), user('u1')],
    });
    chat('c1', {
      status: 'working',
      items: [
        user('u0'),
        assistant('x0', 'Earlier reply'),
        user('u1'),
        assistant('x1', 'Looking at the tests.'),
        tool('t1'),
        assistant('x2', ' '),
        assistant('x3', 'Fixed the failing test.'),
      ],
    });
    expect(events).toEqual([]);
    chat('c1', {
      status: 'ready',
      items: [
        user('u0'),
        assistant('x0', 'Earlier reply'),
        user('u1'),
        assistant('x1', 'Looking at the tests.'),
        tool('t1'),
        assistant('x2', ' '),
        assistant('x3', 'Fixed the failing test.'),
      ],
    });
    expect(events).toEqual([
      {
        kind: 'reply',
        taskId: 't1',
        agentId: 'c1',
        text: 'Looking at the tests.\n\nFixed the failing test.',
      },
    ]);
  });

  it('ignores a leftover hook status on a chat agent', () => {
    chatTask();
    chat('c1', { status: 'ready' });
    const { events } = watch();
    hook('c1', { state: 'working', event: 'UserPromptSubmit' });
    hook('c1', { state: 'done', event: 'Stop', lastAssistantMessage: 'From the old terminal' });
    expect(events).toEqual([]);
  });

  it('reports a turn that was running when watching started', () => {
    chatTask();
    chat('c1', { status: 'working', items: [user('u1'), assistant('x1', 'Half')] });
    const { events } = watch();
    chat('c1', { status: 'ready', items: [user('u1'), assistant('x1', 'Half done, all done.')] });
    expect(events).toEqual([
      { kind: 'reply', taskId: 't1', agentId: 'c1', text: 'Half done, all done.' },
    ]);
  });

  it('says nothing for an interrupted or failed turn', () => {
    chatTask();
    chat('c1', { status: 'ready' });
    const { events } = watch();
    chat('c1', { status: 'working', items: [user('u1')] });
    chat('c1', { status: 'working', items: [user('u1'), assistant('x1', 'Partial')] });
    chat('c1', {
      status: 'working',
      interrupted: true,
      items: [user('u1'), assistant('x1', 'Partial')],
    });
    chat('c1', {
      status: 'ready',
      interrupted: true,
      items: [user('u1'), assistant('x1', 'Partial')],
    });
    chat('c1', { status: 'working', items: [user('u1'), assistant('x1', 'Partial'), user('u2')] });
    chat('c1', {
      status: 'ready',
      error: 'Claude stopped unexpectedly',
      items: [user('u1'), assistant('x1', 'Partial'), user('u2'), assistant('x2', 'Oops')],
    });
    expect(events).toEqual([]);
  });

  it('reports each new request once', () => {
    chatTask();
    const old: ChatRequest = { id: 'r0', since: 1, kind: 'approval', text: 'Old ask' };
    chat('c1', { status: 'working', requests: [old] });
    const { events } = watch();
    const approval: ChatRequest = {
      id: 'r1',
      since: 2,
      kind: 'approval',
      text: 'Run npm test',
      action: 'Run command',
      details: 'Bash\n{\n  "command": "npm test"\n}',
    };
    chat('c1', { status: 'working', requests: [old, approval] });
    chat('c1', { status: 'working', requests: [old, { ...approval, text: 'Run npm test' }] });
    chat('c1', { status: 'working', requests: [approval] });
    const question: ChatRequest = {
      id: 7,
      since: 3,
      kind: 'question',
      text: 'Codex needs your input',
      questions: [{ id: 'q', question: 'Which database?', isSecret: false, options: [] }],
    };
    chat('c1', { status: 'working', requests: [approval, question] });
    expect(events).toEqual([
      {
        kind: 'needs-input',
        taskId: 't1',
        agentId: 'c1',
        prompt: 'permission',
        toolName: 'Bash',
        detail: 'Run npm test',
      },
      {
        kind: 'needs-input',
        taskId: 't1',
        agentId: 'c1',
        prompt: 'question',
        detail: 'Which database?',
      },
    ]);
  });
});

describe('watchAgentTurns: task and agent changes', () => {
  it('follows agents added to the task without replaying their state', () => {
    setStore('tasks', 't1', { id: 't1', agentIds: ['a1'] });
    hook('a2', { state: 'done', event: 'Stop', lastAssistantMessage: 'Before it joined' });
    const { events } = watch();
    setStore('tasks', 't1', 'agentIds', ['a1', 'a2']);
    expect(events).toEqual([]);
    hook('a2', { state: 'working', event: 'UserPromptSubmit' });
    hook('a2', { state: 'done', event: 'Stop', lastAssistantMessage: 'From the new agent' });
    expect(events).toEqual([
      { kind: 'reply', taskId: 't1', agentId: 'a2', text: 'From the new agent' },
    ]);
    // A removed agent is no longer watched.
    setStore('tasks', 't1', 'agentIds', ['a1']);
    hook('a2', { state: 'working', event: 'UserPromptSubmit' });
    hook('a2', { state: 'done', event: 'Stop', lastAssistantMessage: 'Gone' });
    expect(events).toHaveLength(1);
  });

  it('starts over on a task switch without replaying the new task', () => {
    setStore('tasks', 't1', { id: 't1', agentIds: ['a1'] });
    setStore('tasks', 't2', { id: 't2', agentIds: ['b1'] });
    hook('b1', { state: 'done', event: 'Stop', lastAssistantMessage: 'Old t2 reply' });
    hook('a1', { state: 'working', event: 'UserPromptSubmit' });
    const { events, setTaskId } = watch();
    setTaskId('t2');
    expect(events).toEqual([]);
    // The old task is no longer watched.
    hook('a1', { state: 'done', event: 'Stop', lastAssistantMessage: 'From t1' });
    expect(events).toEqual([]);
    hook('b1', { state: 'waiting', event: 'PermissionRequest', prompt: 'permission' });
    expect(events).toEqual([
      { kind: 'needs-input', taskId: 't2', agentId: 'b1', prompt: 'permission' },
    ]);
    setTaskId(undefined);
    hook('b1', { state: 'working', event: 'PostToolUse' });
    hook('b1', { state: 'done', event: 'Stop', lastAssistantMessage: 'Unwatched' });
    expect(events).toHaveLength(1);
  });

  it('starts over when an agent switches between terminal and chat', () => {
    setStore('tasks', 't1', { id: 't1', agentIds: ['a1'] });
    chat('a1', { status: 'ready', items: [user('u1'), assistant('x1', 'Chat reply')] });
    const { events } = watch();
    setStore('tasks', 't1', 'mainAgentView', 'chat');
    expect(events).toEqual([]);
    chat('a1', {
      status: 'working',
      items: [user('u1'), assistant('x1', 'Chat reply'), user('u2')],
    });
    chat('a1', {
      status: 'ready',
      items: [user('u1'), assistant('x1', 'Chat reply'), user('u2'), assistant('x2', 'Next')],
    });
    expect(events).toEqual([{ kind: 'reply', taskId: 't1', agentId: 'a1', text: 'Next' }]);
  });
});
