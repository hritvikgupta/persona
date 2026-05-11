'use client';

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithToolCalls, type UIMessage } from 'ai';
import { useAgentContext } from './AgentProvider';
import type { CopilotRegistration } from './types';

export interface CopilotRailProps {
  /**
   * Master switch. When `false`, the entire rail (and its launcher) renders
   * nothing — no host content shift, no fetches, no listeners. Default `true`.
   * Use this to hide Copilot in environments where you don't want it (e.g.,
   * the authoring/preview environment) while keeping the import in place.
   */
  enabled?: boolean;
  /** Width of the rail in px when open. Default 380 — matches the Builder aside. */
  width?: number;
  /** Initial open state. Default true (rail opens immediately). */
  defaultOpen?: boolean;
  /** Override the endpoint. Defaults to `apiUrl` with `/personalize` swapped for `/copilot`. */
  endpoint?: string;
  /** Optional pre-selection. Auto-picks when only one component is registered. */
  defaultComponentId?: string;
  /**
   * Icon shown inside the floating launcher button when the rail is closed.
   * Defaults to the Personalayout brand sparkle. Pass any ReactNode (e.g. an
   * `<img src="/logo.svg" />`) to use your company's mark.
   */
  launcherIcon?: ReactNode;
}

const tokens = {
  surface: 'var(--cp-surface, #ffffff)',
  surface2: 'var(--cp-surface-2, #f6f4f1)',
  border: 'var(--cp-border, rgba(20,18,15,0.08))',
  borderStrong: 'var(--cp-border-strong, rgba(20,18,15,0.14))',
  ink: 'var(--cp-ink, #141210)',
  ink2: 'var(--cp-ink-2, #4a4742)',
  ink3: 'var(--cp-ink-3, #8a8580)',
  accent: 'var(--cp-accent, #141210)',
  accentInk: 'var(--cp-accent-ink, #141210)',
  accentSoft: 'var(--cp-accent-soft, #f1ece2)',
  shadow: 'var(--cp-shadow, 0 1px 2px rgba(20,18,15,0.04))',
};

function copilotUrlFor(personalizeUrl: string): string {
  return personalizeUrl.replace(/\/personalize\/?$/, '/copilot');
}
function summarizeEditable(editable: unknown): string[] {
  if (!Array.isArray(editable)) return [];
  return editable
    .filter((e: any) => e && typeof e === 'object' && e.selected !== false)
    .map((e: any) => (typeof e.id === 'string' ? e.id : null))
    .filter((x): x is string => !!x);
}
function timeAgo(ts: number): string {
  const s = Math.max(1, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  return `${h}h ago`;
}

// Personalayout brand mark — pulls the actual logo asset that the landing
// page navbar uses (public/components/{black,white}personalayout.png),
// served from the SDK's apiUrl origin. No hardcoded absolute URL.
function brandOriginOf(apiUrl: string): string {
  try { return new URL(apiUrl).origin; } catch { return ''; }
}
const Sparkle = ({ size = 14, dark = false }: { size?: number; dark?: boolean }) => {
  const { apiUrl } = useAgentContext();
  const origin = brandOriginOf(apiUrl);
  const src = dark
    ? `${origin}/components/whitepersonalayout.png`
    : `${origin}/components/blackpersonalayout.png`;
  return (
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      style={{ display: 'block', objectFit: 'contain' }}
    />
  );
};
const PlusI = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <line x1="12" y1="5" x2="12" y2="19" />
    <line x1="5" y1="12" x2="19" y2="12" />
  </svg>
);
const Chevron = ({ size = 16, dir = 'right' }: { size?: number; dir?: 'left' | 'right' | 'down' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
    style={{ transform: dir === 'left' ? 'rotate(180deg)' : dir === 'down' ? 'rotate(90deg)' : undefined }}>
    <polyline points="9 18 15 12 9 6" />
  </svg>
);
const SendI = ({ size = 13 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <line x1="22" y1="2" x2="11" y2="13" />
    <polygon points="22 2 15 22 11 13 2 9 22 2" />
  </svg>
);

// ── Reasoning ("Thought") block, mirrors Builder.tsx:1051 ─────────────────
// Collapsed by default — user can click to reveal the chain-of-thought.
// Keeps the rail visually quiet during streaming.
const ReasoningPart = ({ text, streaming }: { text: string; streaming: boolean }) => {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  return (
    <div style={{ marginBottom: 6 }}>
      <button onClick={() => setOpen(!open)} style={{
        display: 'inline-flex', alignItems: 'center', gap: 6,
        fontSize: 11, fontWeight: 500, color: tokens.ink3,
        background: 'transparent', border: 0, cursor: 'pointer', padding: 0,
        textTransform: 'uppercase', letterSpacing: '.08em',
      }}>
        <Sparkle size={10} />
        {streaming ? 'Thinking…' : 'Thought'}
        <Chevron size={11} dir={open ? 'down' : 'right'} />
      </button>
      {open && (
        <div style={{
          marginTop: 4, paddingLeft: 12,
          borderLeft: `2px solid ${tokens.border}`,
          fontSize: 12.5, lineHeight: 1.55, color: tokens.ink3,
          whiteSpace: 'pre-wrap', wordBreak: 'break-word',
        }}>{text}</div>
      )}
    </div>
  );
};

const ToolPart = ({ part }: { part: any }) => {
  const name = part.type?.replace(/^tool-/, '') ?? 'tool';
  const input = part.input ?? part.args ?? {};
  const state = part.state ?? '';
  const streaming = state === 'input-streaming' || state === 'input-available';
  const overrides = (input?.overrides && typeof input.overrides === 'object') ? input.overrides : null;
  const summary = overrides
    ? `${name} → ${Object.keys(overrides).join(', ') || '(no keys)'}`
    : name;
  return (
    <div style={{
      marginBottom: 6, fontSize: 12, color: tokens.ink2,
      padding: '6px 10px', borderRadius: 8, background: tokens.surface2,
      border: `1px solid ${tokens.border}`,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{ fontSize: 10.5, fontWeight: 600, color: tokens.ink3,
          textTransform: 'uppercase', letterSpacing: '.08em' }}>
          {streaming ? 'Calling…' : 'Tool'}
        </span>
        <span style={{ color: tokens.ink, fontWeight: 500 }}>{summary}</span>
      </div>
      {input?.rationale && (
        <div style={{ marginTop: 4, fontSize: 12, color: tokens.ink2 }}>{input.rationale}</div>
      )}
    </div>
  );
};

// ── Message bubble, mirrors Builder.tsx:1078 ──────────────────────────────
const RailMessage = ({ message, streaming }: { message: UIMessage; streaming: boolean }) => {
  const isUser = message.role === 'user';
  const parts = (message.parts || []) as any[];
  // Hide tool-call parts from the user — they read as engineering noise.
  // The rail still consumes them via the bus to mutate the UI; we just
  // don't render the "TOOL · update_props →" card. The reasoning stream and
  // the assistant's one-line text reply are the only user-facing surfaces.
  const renderable = parts.filter((p) => {
    if (!p?.type) return false;
    if (p.type === 'text') return Boolean((p.text || '').trim());
    if (p.type === 'reasoning') return Boolean((p.text || '').trim());
    return false;
  });
  if (renderable.length === 0) return null;
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
      <div style={{
        width: 24, height: 24, borderRadius: isUser ? 6 : 0, flexShrink: 0,
        display: 'grid', placeItems: 'center',
        background: isUser
          ? `linear-gradient(135deg, ${tokens.accent}, ${tokens.accentInk})`
          : 'transparent',
        color: isUser ? '#ffffff' : tokens.ink,
        fontSize: 10.5, fontWeight: 600,
      }}>
        {isUser ? 'Y' : <Sparkle size={20} />}
      </div>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 3 }}>
          <span style={{ fontSize: 12, fontWeight: 600, color: tokens.ink }}>
            {isUser ? 'You' : 'Grasshopper'}
          </span>
          <span style={{
            fontSize: 10.5, color: tokens.ink3,
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          }}>
            {isUser ? timeAgo(Date.now()) : '· assistant'}
          </span>
        </div>
        {renderable.map((p, idx) => {
          if (p.type === 'reasoning') {
            const isStreaming = streaming && (p.state === 'streaming' || p.state === undefined);
            return <ReasoningPart key={idx} text={p.text} streaming={isStreaming} />;
          }
          if (p.type === 'text') {
            return (
              <div key={idx} style={{
                fontSize: 13, lineHeight: 1.55, color: tokens.ink,
                whiteSpace: 'pre-wrap', wordBreak: 'break-word', marginBottom: 6,
              }}>{p.text}</div>
            );
          }
          return null;
        })}
      </div>
    </div>
  );
};

const HeaderBtn = ({ title, onClick, children }: { title: string; onClick: () => void; children: ReactNode }) => (
  <button
    type="button" onClick={onClick} title={title} aria-label={title}
    style={{
      width: 28, height: 28, borderRadius: 6, display: 'grid', placeItems: 'center',
      color: tokens.ink3, border: 'none', background: 'transparent', cursor: 'pointer',
      transition: 'background .12s, color .12s',
    }}
    onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.background = tokens.surface2; }}
    onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = 'transparent'; }}
  >{children}</button>
);

export function CopilotRail(props: CopilotRailProps = {}) {
  // Master switch — when off, render nothing at all (no launcher, no body
  // shift, no listeners, no fetches). Hooks live in CopilotRailInner so this
  // gate stays compatible with the rules of hooks.
  if (props.enabled === false) return null;
  return <CopilotRailInner {...props} />;
}

function CopilotRailInner({
  width = 380,
  defaultOpen = true,
  endpoint,
  defaultComponentId,
  launcherIcon,
}: CopilotRailProps) {
  const { apiUrl, apiKey, copilotBus, controlBus, screenBus, toolHandlers } = useAgentContext();
  const [open, setOpen] = useState(defaultOpen);
  const [input, setInput] = useState('');
  const [registrationsTick, setRegistrationsTick] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(defaultComponentId ?? null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => copilotBus.onRegistrationsChange(() => {
    setRegistrationsTick((n) => n + 1);
  }), [copilotBus]);

  const registrations = useMemo<CopilotRegistration[]>(
    () => Array.from(copilotBus.registrations.values()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [copilotBus, registrationsTick],
  );

  useEffect(() => {
    if (selectedId) return;
    if (registrations.length === 1) setSelectedId(registrations[0].componentId);
  }, [registrations, selectedId]);

  // Push host content left ONLY when the rail is open. When closed, the
  // floating launcher button is fixed-position and shouldn't reserve any gutter.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const body = document.body;
    const prevPadding = body.style.paddingRight;
    const prevTransition = body.style.transition;
    body.style.transition = 'padding-right 180ms ease';
    body.style.paddingRight = open ? `${width}px` : '0px';
    return () => {
      body.style.paddingRight = prevPadding;
      body.style.transition = prevTransition;
    };
  }, [open, width]);

  const selected = registrations.find((r) => r.componentId === selectedId) ?? null;
  const allowedIds = selected ? summarizeEditable(selected.editableElements) : [];

  const url = endpoint ?? copilotUrlFor(apiUrl);

  // Hold the live componentId + controls manifest in refs so the transport's
  // body callback always reads the current value without forcing a transport
  // rebuild (rebuilds reset useChat state).
  const componentIdRef = useRef<string | null>(selected?.componentId ?? null);
  const controlsRef = useRef<unknown>(null);
  useEffect(() => {
    componentIdRef.current = selected?.componentId ?? null;
  }, [selected?.componentId]);

  // Mirror the active component's controls manifest into a ref. We read it
  // straight off controlBus.registrations so a component that registers
  // AFTER mount still surfaces in the next outgoing request.
  const [controlsTick, setControlsTick] = useState(0);
  useEffect(() => controlBus.onRegistrationsChange(() => {
    setControlsTick((n) => n + 1);
  }), [controlBus]);
  useEffect(() => {
    const id = selected?.componentId ?? null;
    const reg = id ? controlBus.registrations.get(id) : null;
    controlsRef.current = reg
      ? Object.entries(reg.manifest).map(([targetId, d]) => ({
          targetId,
          kind: d.kind,
          actions: d.actions,
          description: d.description,
        }))
      : null;
  }, [selected?.componentId, controlBus, controlsTick]);

  // Force re-runs of the snapshot serialiser when the screenBus registrations
  // change (a hook mounted later in the tree, etc.). The actual snapshot is
  // taken inside transport.body() so it's always fresh at request-time.
  const [, setScreenTick] = useState(0);
  useEffect(() => screenBus.onRegistrationsChange(() => {
    setScreenTick((n) => n + 1);
  }), [screenBus]);

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: url,
        headers: { 'x-api-key': apiKey },
        body: () => {
          const id = componentIdRef.current ?? '';
          // Snapshot the generic screen surface at REQUEST TIME so the agent
          // sees state values produced as recently as the moment the user
          // hit Send (post-typing, post-tool-call), not at last render.
          const snap = id ? screenBus.snapshot(id) : null;
          const screenActions = snap
            ? Object.entries(snap.actions).map(([name, d]) => ({
                name,
                description: d.description,
                argSchema: d.argSchema,
              }))
            : [];
          return {
            componentId: id,
            controls: controlsRef.current,
            screenState: snap?.state ?? null,
            screenActions,
            elementRegistries: snap?.elementRegistries ?? [],
          };
        },
      }),
    [url, apiKey, screenBus],
  );

  // ── ReAct loop, generic dispatch ──────────────────────────────────────
  // `selected` is captured by ref so onToolCall (defined once at hook init)
  // always sees the current selection — no stale closures.
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  // Every tool dispatched by name through `toolHandlers` (registered in
  // AgentProvider). NEW tools never edit this rail — they just register
  // themselves in the registry. Mirrors `tool_registry.execute(name, input,
  // ctx)` from the reference ReAct agent. `sendAutomaticallyWhen` re-submits
  // after addToolResult, so the model sees the result and plans the next step.
  const chat = useChat({
    transport,
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls,
    onToolCall: async ({ toolCall }) => {
      const sel = selectedRef.current;
      const { toolName, toolCallId, input } = toolCall as {
        toolName: string;
        toolCallId: string;
        input: any;
      };
      let output: any;
      if (!sel) {
        output = { ok: false, error: 'No component selected' };
      } else {
        const handler = toolHandlers.get(toolName);
        if (!handler) {
          output = { ok: false, error: `No handler registered for tool "${toolName}"` };
        } else {
          try {
            output = await handler(input ?? {}, {
              componentId: sel.componentId,
              copilotBus,
              controlBus,
              screenBus,
            });
          } catch (e: any) {
            output = { ok: false, error: e?.message ?? String(e) };
          }
        }
      }
      (chat as any).addToolResult?.({
        tool: toolName as any,
        toolCallId,
        output,
      });
    },
  });

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat.messages, chat.status]);

  const isStreaming = chat.status === 'streaming' || chat.status === 'submitted';

  const send = () => {
    const text = input.trim();
    if (!text || isStreaming) return;
    if (!selected) return;
    chat.sendMessage({ text });
    setInput('');
  };

  const newConversation = () => {
    chat.setMessages([]);
  };

  const containerStyle: CSSProperties = {
    position: 'fixed', top: 0, right: 0, bottom: 0,
    width: open ? width : 36,
    background: tokens.surface,
    borderLeft: `1px solid ${tokens.border}`,
    boxShadow: tokens.shadow,
    display: 'flex', flexDirection: 'column', minHeight: 0,
    zIndex: 2147483000,
    fontFamily: '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", system-ui, sans-serif',
    color: tokens.ink,
    transition: 'width 180ms ease',
  };

  if (!open) {
    // Floating launcher — round button pinned to the bottom-right corner of
    // the host application, with the brand sparkle (or a custom icon).
    // No host content shift when closed.
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open Copilot"
        data-personalayout-copilot-launcher=""
        onMouseEnter={(e) => {
          (e.currentTarget as HTMLButtonElement).style.transform = 'translateY(-2px)';
          (e.currentTarget as HTMLButtonElement).style.boxShadow = '0 14px 32px rgba(20,18,15,0.22)';
        }}
        onMouseLeave={(e) => {
          (e.currentTarget as HTMLButtonElement).style.transform = 'translateY(0)';
          (e.currentTarget as HTMLButtonElement).style.boxShadow = '0 8px 24px rgba(20,18,15,0.16)';
        }}
        style={{
          position: 'fixed',
          bottom: 24, right: 24,
          width: 52, height: 52, borderRadius: '50%',
          background: tokens.accent,
          color: '#ffffff',
          border: 'none', cursor: 'pointer',
          display: 'grid', placeItems: 'center',
          boxShadow: '0 8px 24px rgba(20,18,15,0.16)',
          zIndex: 2147483000,
          transition: 'transform .15s ease, box-shadow .15s ease',
        }}
      >
        {launcherIcon ?? <Sparkle size={22} dark />}
      </button>
    );
  }

  return (
    <div style={containerStyle} data-personalayout-copilot-rail="">
      {/* Header */}
      <div style={{
        padding: '14px 18px', borderBottom: `1px solid ${tokens.border}`,
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Sparkle size={22} />
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          <HeaderBtn title="New conversation" onClick={newConversation}>
            <PlusI size={16} />
          </HeaderBtn>
          <HeaderBtn title="Collapse" onClick={() => setOpen(false)}>
            <Chevron size={16} dir="right" />
          </HeaderBtn>
        </div>
      </div>

      {/* Component picker — only renders when there are multiple registered
          components and the end user actually needs to choose. With a single
          component (the common case) the rail stays clean — no UUID label. */}
      {registrations.length > 1 && (
        <div style={{ padding: '10px 18px', borderBottom: `1px solid ${tokens.border}` }}>
          <select
            value={selectedId ?? ''}
            onChange={(e) => setSelectedId(e.target.value || null)}
            style={{
              width: '100%', fontSize: 12, padding: '6px 8px',
              border: `1px solid ${tokens.border}`, borderRadius: 6,
              background: tokens.surface, color: tokens.ink, outline: 'none',
            }}
          >
            <option value="">Pick a component…</option>
            {registrations.map((r) => (
              <option key={r.componentId} value={r.componentId}>{r.componentId}</option>
            ))}
          </select>
        </div>
      )}

      {/* Messages */}
      <div ref={scrollRef} style={{
        flex: 1, overflowY: 'auto', padding: 18,
        display: 'flex', flexDirection: 'column', gap: 18, minHeight: 0,
      }}>
        {chat.messages.length === 0 && (
          <div style={{ fontSize: 12, color: tokens.ink3 }}>
            Ask Grasshopper to change something — e.g. “make the headline punchier”.
          </div>
        )}
        {chat.messages.map((m) => (
          <RailMessage key={m.id} message={m} streaming={isStreaming} />
        ))}
        {chat.status === 'submitted' && (
          <div style={{ fontSize: 12, color: tokens.ink3 }}>Grasshopper is thinking…</div>
        )}
        {chat.error && (
          <div style={{
            fontSize: 12, color: tokens.ink3, padding: '6px 10px',
            border: `1px dashed ${tokens.border}`, borderRadius: 8, alignSelf: 'flex-start',
          }}>{(chat.error as Error).message ?? 'Request failed.'}</div>
        )}
      </div>

      {/* Composer */}
      <div style={{
        padding: '12px 14px 14px',
        borderTop: `1px solid ${tokens.border}`,
        background: tokens.surface,
      }}>
        <div style={{
          border: `1px solid ${tokens.borderStrong}`,
          borderRadius: 10,
          background: tokens.surface,
          boxShadow: tokens.shadow,
          transition: 'border-color .15s, box-shadow .15s',
        }}>
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            placeholder="Describe a change, or paste a reference…"
            rows={2}
            disabled={isStreaming || !selected}
            style={{
              width: '100%', resize: 'none', border: 0, outline: 'none',
              background: 'transparent',
              padding: '12px 12px 4px', fontSize: 13, lineHeight: 1.5,
              color: tokens.ink, fontFamily: 'inherit',
            }}
          />
          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            padding: '6px 8px 8px',
          }}>
            <div style={{ display: 'flex', gap: 2, alignItems: 'center' }} />
            <button
              type="button"
              onClick={send}
              disabled={isStreaming || !input.trim() || !selected}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 6,
                padding: '6px 12px', fontSize: 12, fontWeight: 500,
                border: 'none', borderRadius: 8,
                background: tokens.accent, color: '#ffffff',
                cursor: isStreaming || !input.trim() || !selected ? 'default' : 'pointer',
                opacity: isStreaming || !input.trim() || !selected ? 0.45 : 1,
                transition: 'opacity .15s',
              }}
            >
              <SendI size={13} /> Send
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
