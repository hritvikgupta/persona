import type { ReactNode, ReactElement } from 'react';

/**
 * Patch dispatched by the Copilot rail to a single registered component.
 * Wrapped components running in `copilot` mode subscribe by `componentId`
 * and merge `overrides` into their current props.
 */
export interface CopilotPatch {
  componentId: string;
  overrides: Record<string, unknown>;
}

/**
 * Metadata a `withAgent`-wrapped component publishes to the rail so the
 * rail can list "what I can change here" for the end user. Mirrors the
 * surface the Builder agent operates on.
 */
export interface CopilotRegistration {
  componentId: string;
  editableElements?: unknown;
}

/**
 * Internal event bus exposed via context so the rail can dispatch patches
 * to wrapped components and discover which components are mounted.
 */
export interface CopilotBus {
  registrations: ReadonlyMap<string, CopilotRegistration>;
  register: (reg: CopilotRegistration) => () => void;
  subscribe: (componentId: string, fn: (patch: CopilotPatch) => void) => () => void;
  dispatch: (patch: CopilotPatch) => void;
  onRegistrationsChange: (fn: () => void) => () => void;
}

/**
 * The fixed vocabulary of imperative actions a wrapped component can expose
 * via `useScreenControl`. The Copilot agent picks ONE of these per call.
 */
export type ControlAction =
  | 'open'
  | 'close'
  | 'toggle'
  | 'focus'
  | 'blur'
  | 'setValue'
  | 'click'
  | 'navigate'
  | 'scrollTo';

/**
 * Per-target description published by a component. The `targetId` is invented
 * by the component author (e.g. `'searchBar'`, `'settingsDialog'`); the agent
 * reads `kind`/`actions`/`description` to decide what to invoke.
 */
export interface ControlDescriptor {
  /** Human-readable kind label — 'dialog', 'input', 'tab', 'route', 'button', etc. */
  kind: string;
  /** Actions this target supports. The agent may only call these. */
  actions: ControlAction[];
  /** Short sentence describing what the target is, for the agent. */
  description?: string;
}

export type ControlsManifest = Record<string, ControlDescriptor>;

export type ControlHandler = (value?: unknown) => void | Promise<void>;

export type ControlHandlers = Record<
  string,
  Partial<Record<ControlAction, ControlHandler>>
>;

export interface ControlInvocation {
  componentId: string;
  targetId: string;
  action: ControlAction;
  value?: unknown;
}

export interface ControlRegistration {
  componentId: string;
  manifest: ControlsManifest;
  handlers: ControlHandlers;
}

/**
 * Imperative-action twin of the CopilotBus. Where CopilotBus mutates props,
 * ControlBus invokes registered handlers (open dialog, focus input, etc.).
 */
export interface ControlBus {
  registrations: ReadonlyMap<string, ControlRegistration>;
  register: (reg: ControlRegistration) => () => void;
  dispatch: (
    invocation: ControlInvocation,
  ) => Promise<{ ok: boolean; error?: string }>;
  onRegistrationsChange: (fn: () => void) => () => void;
}

// ── Generic screen surface (state + free-form actions + element registries) ──
//
// The fixed-vocabulary ControlBus above only fits a narrow class of apps. The
// ScreenBus below is the generic replacement: any wrapped component can publish
// (a) a live state snapshot, (b) any number of named actions with arbitrary
// argument schemas, and (c) named element registries that map a stable id to a
// live DOM element. The Copilot rail snapshots this surface every turn so the
// agent has source + current state + invocable verbs without the SDK ever
// modelling the host app's domain.

/**
 * Single action a component publishes via `useScreenActions`. The agent reads
 * the description + argSchema from the source / from the rail's snapshot to
 * decide what to call. `argSchema` is intentionally `unknown` — the component
 * may pass a JSON-schema fragment, a TS type literal as a string, a zod shape,
 * a free-form sentence — whatever the prompt tells the agent to expect.
 */
export interface ScreenActionDescriptor {
  description?: string;
  /** Free-form description of the argument shape. Sent to the agent verbatim. */
  argSchema?: unknown;
}

export type ScreenActions = Record<string, ScreenActionDescriptor>;
export type ScreenActionHandler = (
  args?: unknown,
) => void | unknown | Promise<void | unknown>;
export type ScreenActionHandlers = Record<string, ScreenActionHandler>;

/**
 * Element registries — name → (id → live element). Lets a component expose
 * "every product card" as a single registry without minting a manifest entry
 * per id. The agent invokes scrollIntoView/focus/click on (registry, id).
 */
export type ElementRegistry = Map<string, HTMLElement | null>;
export type ElementRegistries = Record<string, ElementRegistry>;

/** Op the agent may invoke on a registered element. */
export type ElementOp = 'scrollIntoView' | 'focus' | 'blur' | 'click';

/**
 * Composite registration on the screenBus. Each hook (useScreenState,
 * useScreenActions, useElementRegistry) updates one slice; the bus merges
 * slices keyed by componentId.
 */
export interface ScreenRegistration {
  componentId: string;
  /** Live state getter. The rail calls this once per turn. */
  getState?: () => Record<string, unknown>;
  /** Schemas the agent reads to know what to call. */
  actions?: ScreenActions;
  /** Handlers keyed by the same names as `actions`. */
  actionHandlers?: ScreenActionHandlers;
  /** Element registries keyed by registry name. */
  elementRegistries?: ElementRegistries;
}

export interface ScreenActionInvocation {
  componentId: string;
  name: string;
  args?: unknown;
}

export interface ElementOpInvocation {
  componentId: string;
  registry: string;
  id: string;
  op: ElementOp;
  /** Optional value for ops that take one (currently none, reserved). */
  value?: unknown;
}

/**
 * Generic tool dispatcher. Lets the Copilot rail handle ANY tool the route
 * exposes — built-ins (update_props, invoke_action, element_op, invoke_control,
 * read_screen_state) or anything we ship later — without growing a switch
 * statement. New tools just call `toolHandlers.register(name, fn)`.
 *
 * Mirrors the role of `tool_registry.execute(name, input, ctx)` in the
 * reference ReAct agent (ceo-agent/backend/core/agents/employee/react_agent.py).
 */
export interface ToolContext {
  componentId: string;
  copilotBus: CopilotBus;
  controlBus: ControlBus;
  screenBus: ScreenBus;
}

export type ToolHandler<I = any, O = any> = (
  input: I,
  ctx: ToolContext,
) => O | Promise<O>;

export interface ToolHandlerRegistry {
  /** Register a handler. Returns a cleanup that unregisters it. */
  register: (name: string, handler: ToolHandler) => () => void;
  /** Look up a handler by tool name. */
  get: (name: string) => ToolHandler | undefined;
  /** List currently-registered tool names. */
  list: () => string[];
  /** Subscribe to registry changes. */
  onChange: (fn: () => void) => () => void;
}

export interface ScreenBus {
  registrations: ReadonlyMap<string, ScreenRegistration>;
  /**
   * Upsert a slice on a registration. Pass only the fields you want to set;
   * the bus merges them into any existing registration for the same
   * componentId. The returned cleanup unsets only those slices.
   */
  register: (reg: ScreenRegistration) => () => void;
  invokeAction: (
    invocation: ScreenActionInvocation,
  ) => Promise<{ ok: boolean; error?: string; result?: unknown }>;
  invokeElementOp: (
    invocation: ElementOpInvocation,
  ) => Promise<{ ok: boolean; error?: string }>;
  readState: (componentId: string) => Record<string, unknown> | null;
  /**
   * Snapshot of everything the rail needs to ship to the agent for a given
   * component this turn. Returns null if nothing is registered.
   */
  snapshot: (componentId: string) => {
    state: Record<string, unknown> | null;
    actions: ScreenActions;
    elementRegistries: Array<{ name: string; ids: string[] }>;
  } | null;
  onRegistrationsChange: (fn: () => void) => () => void;
}

/**
 * Context value shared across all wrapped components.
 */
export interface AgentContextValue {
  apiUrl: string;
  apiKey: string;
  /** Request timeout in milliseconds. Default: 10000 */
  timeout?: number;
  /** Number of retries on network failure. Default: 1 */
  retries?: number;
  /** Event bus for copilot-mode dispatches. Always present. */
  copilotBus: CopilotBus;
  /** Event bus for screen-control invocations. Always present. */
  controlBus: ControlBus;
  /** Generic state + actions + elements bus. Always present. */
  screenBus: ScreenBus;
  /** Pluggable tool dispatcher used by the Copilot rail. Always present. */
  toolHandlers: ToolHandlerRegistry;
}

/**
 * Props for the AgentProvider root wrapper.
 */
export interface AgentProviderProps {
  children: ReactNode;
  apiUrl: string;
  apiKey: string;
  timeout?: number;
  retries?: number;
}

/**
 * Configuration for a single wrapped component.
 */
export interface AgentConfig<P extends object = object> {
  /** Unique component identifier used to look up rules on the backend. */
  componentId: string;
  /**
   * 'adaptive' = live LLM call per request.
   * 'predefined' = match pre-baked variants.
   * 'copilot' = no automatic personalization; this component only receives
   * overrides dispatched by an end-user-driven `<CopilotRail />` mounted
   * in the host app. Mutually exclusive with the other two modes.
   * Default 'adaptive'.
   */
  mode?: 'adaptive' | 'predefined' | 'copilot';
  /** Min score (0–1) for the predefined match. Default 0.5. */
  matchThreshold?: number;
  /** If 'predefined' finds no match, fall back to the adaptive endpoint. Default false. */
  fallbackToAdaptive?: boolean;
  /** Optional skill override sent to the API. Falls back to DB if omitted. */
  skill?: unknown;
  /** Optional editableElements override sent to the API. Falls back to DB if omitted. */
  editableElements?: unknown;
  /** Transform raw API overrides before spreading as props. */
  mapOverrides?: (overrides: Record<string, unknown>) => Partial<P>;
  /** Mock mode for local development. Pass `true` to skip the API, or an object to return specific overrides. */
  mock?: boolean | Record<string, unknown>;
  /** React node rendered while personalization is loading. */
  fallback?: ReactElement | null;
  /** Called when the personalization request fails. */
  onError?: (error: Error) => void;
  /** Called when overrides are successfully resolved. */
  onSuccess?: (overrides: Partial<P>) => void;
  /** Called whenever the loading state changes. */
  onLoadingChange?: (loading: boolean) => void;
}

/**
 * Additional props injected by the `withAgent` HOC.
 */
export interface WithAgentProps {
  /** Live user profile object. When provided, the SDK requests personalized overrides. */
  userData?: Record<string, unknown>;
}

/**
 * Optional prop that `withAgent` injects into the wrapped component, giving it
 * pre-bound click and conversion trackers tied to the resolved variant.
 * Type the wrapped component's prop as `agent?: AgentInjectedProps['agent']`
 * to consume it.
 */
export interface AgentInjectedProps {
  agent?: {
    variantId: string | null;
    variantName: string | null;
    trackClick: (extra?: Partial<Omit<TrackEventPayload, 'componentId' | 'eventType'>>) => void;
    trackConversion: (
      eventValue?: number,
      extra?: Partial<Omit<TrackEventPayload, 'componentId' | 'eventType' | 'eventValue'>>,
    ) => void;
  };
}

/**
 * Shape of the API response from /api/sdk/personalize.
 */
export interface PersonalizeResponse {
  overrides: Record<string, unknown>;
  variantId?: string | null;
  variantName?: string | null;
  reasoning?: string;
  tookMs?: number;
}

export interface TrackEventPayload {
  componentId: string;
  eventType: 'impression' | 'click' | 'conversion';
  eventValue?: number;
  variantId?: string | null;
  variantName?: string | null;
  profileId?: string | null;
  sessionId?: string | null;
  userId?: string | null;
  meta?: Record<string, unknown>;
}
