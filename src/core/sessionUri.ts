/**
 * Copilot sessions are addressed by scheme + session id. VS Code (1.144) resolves two shapes:
 *
 *  - `agent-host-copilotcli://<authority>/<sessionId>` — agent-host sessions whose state lives in
 *    `~/.copilot/session-state/<sessionId>` (the Agent window / CLI host used by this workspace).
 *  - `vscode-chat-session://local/<base64url(sessionId)>` — local editor chat sessions.
 *
 * Both are tried because which one applies depends on where the session was created.
 */
export const CHAT_SESSION_SCHEME = 'vscode-chat-session';
export const CHAT_SESSION_AUTHORITY = 'local';
export const AGENT_HOST_SESSION_SCHEME = 'agent-host-copilotcli';
/** Shareable/openable session link scheme (VS Code "Copy Link" output). */
export const SESSION_LINK_SCHEME = 'agent-host-session';

export type SessionUriParts = { scheme: string; authority: string; path: string };
export type SessionUriCandidate = { label: string; parts: SessionUriParts };

export function encodeSessionId(sessionId: string): string {
  return Buffer.from(sessionId, 'utf8').toString('base64url');
}

export function decodeSessionId(encoded: string): string {
  return Buffer.from(encoded, 'base64url').toString('utf8');
}

export function sessionChatUriParts(sessionId: string): SessionUriParts {
  return {
    scheme: CHAT_SESSION_SCHEME,
    authority: CHAT_SESSION_AUTHORITY,
    path: `/${encodeSessionId(sessionId)}`,
  };
}

export function sessionChatUriString(sessionId: string): string {
  const parts = sessionChatUriParts(sessionId);
  return `${parts.scheme}://${parts.authority}${parts.path}`;
}

export function agentHostSessionUriParts(sessionId: string): SessionUriParts {
  return { scheme: AGENT_HOST_SESSION_SCHEME, authority: CHAT_SESSION_AUTHORITY, path: `/${sessionId}` };
}

export function agentHostSessionUriString(sessionId: string): string {
  const parts = agentHostSessionUriParts(sessionId);
  return `${parts.scheme}://${parts.authority}${parts.path}`;
}

/** Ordered candidates; the agent-host-session link shape is the one VS Code opens for session-state ids. */
export function sessionUriCandidates(sessionId: string): SessionUriCandidate[] {
  return [
    { label: 'agent-host-session', parts: { scheme: SESSION_LINK_SCHEME, authority: CHAT_SESSION_AUTHORITY, path: `/${sessionId}` } },
    { label: 'agent-host-copilotcli', parts: agentHostSessionUriParts(sessionId) },
    { label: 'chat-session-base64', parts: sessionChatUriParts(sessionId) },
  ];
}

/** Session ids are UUID-like folder names; reject anything that is not. */
export function isSessionId(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{5,80}$/.test(value);
}
