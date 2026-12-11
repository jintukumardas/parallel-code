import { createEffect, createMemo, mapArray, untrack } from 'solid-js';
import type { AgentChatState, ChatRequest } from '../../electron/shared/agent-chat-types';
import { isAgentChat } from '../store/agent-chat';
import { getAgentHookStatus, type AgentHookStatus } from '../store/agentHookStatus';
import { store } from '../store/core';

export type AgentTurnEvent =
  | { kind: 'reply'; taskId: string; agentId: string; text: string }
  | {
      kind: 'needs-input';
      taskId: string;
      agentId: string;
      prompt: 'permission' | 'question';
      toolName?: string;
      detail?: string;
    };

type Emit = (event: AgentTurnEvent) => void;

/**
 * Turns a task's agent state into turn events: a reply when a lead agent
 * finishes a turn, and a needs-input when it blocks on a permission request or
 * a question. Only what happens after watching starts is reported, so turning
 * this on never repeats the reply already on screen; switching to another task
 * starts over from that task's current state.
 *
 * Chat agents are read from their chat state and terminal agents from their
 * hook status. The chat view's SDK session is not launched with the app's hook
 * settings, so a chat agent has no hook reports of its own; any hook status
 * left over from before the task switched views is ignored.
 *
 * Must be called under a reactive owner (component or createRoot); stops with it.
 */
export function watchAgentTurns(
  taskId: () => string | undefined,
  onEvent: (event: AgentTurnEvent) => void,
): void {
  createEffect(() => {
    const id = taskId();
    if (!id) return;
    // Owned by this run of the effect, so a task switch disposes every watcher.
    const agents = createMemo(
      mapArray(
        () => store.tasks[id]?.agentIds ?? [],
        (agentId) => watchAgent(id, agentId, onEvent),
      ),
    );
    createEffect(() => agents());
  });
}

/** Watches one agent from whichever source it reports through, starting over when that changes. */
function watchAgent(taskId: string, agentId: string, emit: Emit): void {
  const chat = createMemo(() => isAgentChat(store.tasks[taskId], agentId));
  createEffect(() => {
    if (chat()) watchChatAgent(taskId, agentId, emit);
    else watchHookAgent(taskId, agentId, emit);
  });
}

// --- Terminal agents: hook status -------------------------------------------

/** The reply a lead's hook status carries for a turn that just ended, if any. */
function hookReply(status: AgentHookStatus): string | undefined {
  const finished =
    status.state === 'done' && (status.event === 'Stop' || status.event === 'StopFailure');
  // With background work still running, the lead's Stop is held as this
  // working status, which still carries the reply the turn ended with.
  const held = status.state === 'working' && status.event === 'SubagentRunning';
  if (!finished && !held) return undefined;
  return status.lastAssistantMessage?.trim() || undefined;
}

/** The lead is in a turn of its own again. `PromptSent` is the app's guess and
 *  may be withdrawn, putting the old finished status back. */
function startsTurn(status: AgentHookStatus): boolean {
  return status.state === 'working' && !status.background && status.event !== 'PromptSent';
}

function watchHookAgent(taskId: string, agentId: string, emit: Emit): void {
  // The reply already reported for the current turn. A held reply and the
  // `Stop` or idle re-reports that follow carry the same text.
  let spoken: string | undefined;
  // The open request; `since` stays put while the agent keeps waiting.
  let request: { since: number; toolUseId?: string } | undefined;
  let watching = false;

  const step = (status: AgentHookStatus | null): void => {
    if (!status) {
      request = undefined;
      return;
    }
    // A sub-agent's events say nothing about the lead's turn, except its dialogs:
    // those are answered in the lead's terminal, so the user has to hear about them.
    if (status.subagentId !== undefined && status.state !== 'waiting') return;
    if (startsTurn(status)) spoken = undefined;

    const reply = hookReply(status);
    if (reply !== undefined && reply !== spoken) {
      spoken = reply;
      if (watching) emit({ kind: 'reply', taskId, agentId, text: reply });
    }

    if (status.state !== 'waiting') {
      request = undefined;
      return;
    }
    const prev = request;
    // A call id arriving for a wait that had none (a notification first) is the same dialog.
    const fresh =
      !prev ||
      prev.since !== status.since ||
      (prev.toolUseId !== undefined &&
        status.toolUseId !== undefined &&
        prev.toolUseId !== status.toolUseId);
    request = { since: status.since, toolUseId: status.toolUseId ?? prev?.toolUseId };
    if (fresh && watching)
      emit({
        kind: 'needs-input',
        taskId,
        agentId,
        prompt: status.prompt ?? 'question',
        ...(status.toolName ? { toolName: status.toolName } : {}),
        ...(status.detail ? { detail: status.detail } : {}),
      });
  };

  createEffect(() => {
    const status = getAgentHookStatus(agentId);
    untrack(() => {
      step(status);
      watching = true;
    });
  });
}

// --- Chat agents: chat state --------------------------------------------------

/** The latest turn's reply: every assistant text after the prompt that started it. */
function chatReply(chat: AgentChatState): { id: string; text: string } | undefined {
  const start = chat.items.findLastIndex((item) => item.kind === 'user' || item.kind === 'shell');
  const replies = chat.items
    .slice(start + 1)
    .filter((item) => item.kind === 'assistant' && item.text.trim());
  const last = replies.at(-1);
  if (!last) return undefined;
  return { id: last.id, text: replies.map((item) => item.text.trim()).join('\n\n') };
}

/** The raw tool name heads a Claude request's details; other providers send none. */
function requestToolName(request: ChatRequest): string | undefined {
  const first = request.details?.split('\n', 1)[0]?.trim();
  return first && /^[\w.:-]+$/.test(first) ? first : undefined;
}

function requestDetail(request: ChatRequest): string | undefined {
  const question = request.questions?.find((q) => q.question.trim())?.question.trim();
  return question || request.text.trim() || undefined;
}

function watchChatAgent(taskId: string, agentId: string, emit: Emit): void {
  let status: AgentChatState['status'] | undefined;
  // The last assistant item of the turn last reported, so one turn is told once.
  let replyId: string | undefined;
  let seen = new Set<string | number>();
  let watching = false;

  const step = (chat: AgentChatState | undefined): void => {
    const prev = status;
    status = chat?.status;
    if (!chat) {
      seen = new Set();
      return;
    }

    const reply = chatReply(chat);
    if (!watching) {
      // A finished turn's reply is already on screen; a running turn's is not yet.
      if (chat.status !== 'working') replyId = reply?.id;
    } else if (
      prev === 'working' &&
      chat.status === 'ready' &&
      !chat.interrupted &&
      !chat.error &&
      reply &&
      reply.id !== replyId
    ) {
      replyId = reply.id;
      emit({ kind: 'reply', taskId, agentId, text: reply.text });
    }

    const open = new Set<string | number>();
    for (const request of chat.requests) {
      open.add(request.id);
      if (!watching || seen.has(request.id)) continue;
      const toolName = requestToolName(request);
      const detail = requestDetail(request);
      emit({
        kind: 'needs-input',
        taskId,
        agentId,
        prompt: request.kind === 'question' ? 'question' : 'permission',
        ...(toolName ? { toolName } : {}),
        ...(detail ? { detail } : {}),
      });
    }
    seen = open;
  };

  createEffect(() => {
    const chat = store.agents[agentId]?.chatState;
    // Track what a step reads: the turn's status and outcome, and the open requests.
    void chat?.status;
    void chat?.interrupted;
    void chat?.error;
    void chat?.requests.map((request) => request.id);
    untrack(() => {
      step(chat);
      watching = true;
    });
  });
}
