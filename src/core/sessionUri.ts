/**
 * A Copilot agent session is addressed by a session *resource* URI whose path is the session-state
 * folder name (`~/.copilot/session-state/<id>`). VS Code 1.144 registers the same session under two
 * schemes, depending on which host owns it, and both resources carry **no authority**:
 *
 *  - `copilotcli:/<id>` — Copilot CLI chat provider (editor window). Verified on 1.144.1: passing it
 *    to `workbench.action.chat.openSessionInEditorGroup` opens (or reveals) the session tab.
 *  - `agent-host-copilotcli:/<id>` — agent-host sessions, which the Agents window lists.
 *
 * A `//local/` authority (`copilotcli://local/<id>`) makes the lookup miss and the command no-ops
 * without an error, which is why the dashboard links looked dead. `agent-host-session://local/<id>`
 * is a *link* shape (VS Code "Copy Link"), not a resource, and does not resolve through that command.
 */
export const CLI_SESSION_SCHEME = 'copilotcli';
export const AGENT_HOST_CLI_SESSION_SCHEME = 'agent-host-copilotcli';
export const CHAT_SESSION_SCHEME = 'vscode-chat-session';
/** Shareable session link scheme (VS Code "Copy Link" output). */
export const SESSION_LINK_SCHEME = 'agent-host-session';
export const SESSION_LINK_AUTHORITY = 'local';

/** Opens a session as an editor tab (agent editor window). */
export const OPEN_SESSION_EDITOR = 'workbench.action.chat.openSessionInEditorGroup';
/** Opens a session in the Agents window; the only route that shows `client_name: vscode-agent-host` sessions. */
export const OPEN_SESSION_AGENTS_WINDOW = 'workbench.action.chat.openSessionInAgentsWindow';

export type SessionUriParts = { scheme: string; path: string };
export type SessionUriCandidate = { label: string; parts: SessionUriParts };

/** Session resource shapes to try, most likely first. */
export function sessionUriCandidates(sessionId: string): SessionUriCandidate[] {
  return [
    { label: CLI_SESSION_SCHEME, parts: { scheme: CLI_SESSION_SCHEME, path: `/${sessionId}` } },
    {
      label: AGENT_HOST_CLI_SESSION_SCHEME,
      parts: { scheme: AGENT_HOST_CLI_SESSION_SCHEME, path: `/${sessionId}` },
    },
  ];
}

/** A session tab is any editor tab whose resource uses one of the chat session schemes. */
export function isSessionScheme(scheme: string): boolean {
  if (scheme === SESSION_LINK_SCHEME) return false;
  return scheme === CLI_SESSION_SCHEME || scheme === CHAT_SESSION_SCHEME || scheme.startsWith('agent-host-');
}

/** Clipboard/share link for a session; VS Code opens it from chat, but it is not a resource URI. */
export function sessionLink(sessionId: string): string {
  return `${SESSION_LINK_SCHEME}://${SESSION_LINK_AUTHORITY}/${sessionId}`;
}

/** Session ids are UUID-like folder names; reject anything that is not. */
export function isSessionId(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{5,80}$/.test(value);
}
