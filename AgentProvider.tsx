'use client';

import { createContext, useContext, useMemo, useRef } from 'react';
import type {
  AgentContextValue,
  AgentProviderProps,
  ControlBus,
  ControlInvocation,
  ControlRegistration,
  CopilotBus,
  CopilotPatch,
  CopilotRegistration,
  ScreenBus,
  ScreenRegistration,
  ScreenActionInvocation,
  ElementOpInvocation,
  ToolHandler,
  ToolHandlerRegistry,
} from './types';

const AgentContext = createContext<AgentContextValue | undefined>(undefined);

function createCopilotBus(): CopilotBus {
  const registrations = new Map<string, CopilotRegistration>();
  const subscribers = new Map<string, Set<(patch: CopilotPatch) => void>>();
  const registrationListeners = new Set<() => void>();

  const notifyRegistrationsChanged = () => {
    registrationListeners.forEach((fn) => {
      try { fn(); } catch (e) { console.error('[copilotBus] registration listener threw', e); }
    });
  };

  return {
    registrations,
    register(reg) {
      registrations.set(reg.componentId, reg);
      notifyRegistrationsChanged();
      return () => {
        if (registrations.get(reg.componentId) === reg) {
          registrations.delete(reg.componentId);
          notifyRegistrationsChanged();
        }
      };
    },
    subscribe(componentId, fn) {
      let set = subscribers.get(componentId);
      if (!set) {
        set = new Set();
        subscribers.set(componentId, set);
      }
      set.add(fn);
      return () => {
        set!.delete(fn);
        if (set!.size === 0) subscribers.delete(componentId);
      };
    },
    dispatch(patch) {
      const set = subscribers.get(patch.componentId);
      if (!set) return;
      set.forEach((fn) => {
        try { fn(patch); } catch (e) { console.error('[copilotBus] subscriber threw', e); }
      });
    },
    onRegistrationsChange(fn) {
      registrationListeners.add(fn);
      return () => { registrationListeners.delete(fn); };
    },
  };
}

function createControlBus(): ControlBus {
  const registrations = new Map<string, ControlRegistration>();
  const registrationListeners = new Set<() => void>();

  const notifyRegistrationsChanged = () => {
    registrationListeners.forEach((fn) => {
      try { fn(); } catch (e) { console.error('[controlBus] registration listener threw', e); }
    });
  };

  return {
    registrations,
    register(reg) {
      registrations.set(reg.componentId, reg);
      notifyRegistrationsChanged();
      return () => {
        if (registrations.get(reg.componentId) === reg) {
          registrations.delete(reg.componentId);
          notifyRegistrationsChanged();
        }
      };
    },
    async dispatch(invocation: ControlInvocation) {
      const reg = registrations.get(invocation.componentId);
      if (!reg) return { ok: false, error: `No component registered for ${invocation.componentId}` };
      const target = reg.handlers[invocation.targetId];
      if (!target) return { ok: false, error: `No control "${invocation.targetId}" on ${invocation.componentId}` };
      const handler = target[invocation.action];
      if (typeof handler !== 'function') {
        return { ok: false, error: `Action "${invocation.action}" not supported by "${invocation.targetId}"` };
      }
      try {
        await handler(invocation.value);
        return { ok: true };
      } catch (e: any) {
        console.error('[controlBus] handler threw', e);
        return { ok: false, error: e?.message ?? String(e) };
      }
    },
    onRegistrationsChange(fn) {
      registrationListeners.add(fn);
      return () => { registrationListeners.delete(fn); };
    },
  };
}

function createScreenBus(): ScreenBus {
  const registrations = new Map<string, ScreenRegistration>();
  const registrationListeners = new Set<() => void>();
  const notify = () => {
    registrationListeners.forEach((fn) => {
      try { fn(); } catch (e) { console.error('[screenBus] listener threw', e); }
    });
  };

  // Merge a slice into an existing registration (or create one). Returns a
  // cleanup that unsets only the slices this call set — so useScreenState
  // unmounting doesn't wipe useScreenActions on the same component.
  const mergeRegistration = (slice: ScreenRegistration): (() => void) => {
    const existing = registrations.get(slice.componentId) ?? { componentId: slice.componentId };
    const next: ScreenRegistration = { ...existing };
    const setKeys: Array<keyof ScreenRegistration> = [];
    if ('getState' in slice) { next.getState = slice.getState; setKeys.push('getState'); }
    if ('actions' in slice) { next.actions = slice.actions; setKeys.push('actions'); }
    if ('actionHandlers' in slice) { next.actionHandlers = slice.actionHandlers; setKeys.push('actionHandlers'); }
    if ('elementRegistries' in slice) {
      // Element registries merge by registry name so two hooks can register different lists.
      next.elementRegistries = { ...(existing.elementRegistries ?? {}), ...(slice.elementRegistries ?? {}) };
      setKeys.push('elementRegistries');
    }
    registrations.set(slice.componentId, next);
    notify();
    return () => {
      const cur = registrations.get(slice.componentId);
      if (!cur) return;
      const cleaned: ScreenRegistration = { ...cur };
      for (const k of setKeys) {
        if (k === 'elementRegistries' && slice.elementRegistries) {
          const remaining = { ...(cur.elementRegistries ?? {}) };
          for (const name of Object.keys(slice.elementRegistries)) {
            if (remaining[name] === slice.elementRegistries[name]) delete remaining[name];
          }
          cleaned.elementRegistries = Object.keys(remaining).length ? remaining : undefined;
        } else {
          // @ts-expect-error: dynamic delete by key
          delete cleaned[k];
        }
      }
      const stillHasContent =
        cleaned.getState || cleaned.actions || cleaned.actionHandlers || cleaned.elementRegistries;
      if (stillHasContent) registrations.set(slice.componentId, cleaned);
      else registrations.delete(slice.componentId);
      notify();
    };
  };

  return {
    registrations,
    register: mergeRegistration,
    async invokeAction(invocation: ScreenActionInvocation) {
      const reg = registrations.get(invocation.componentId);
      if (!reg) return { ok: false, error: `No component registered for ${invocation.componentId}` };
      const handler = reg.actionHandlers?.[invocation.name];
      if (typeof handler !== 'function') {
        const known = Object.keys(reg.actionHandlers ?? {}).join(', ') || '(none)';
        return { ok: false, error: `Unknown action "${invocation.name}". Registered: ${known}` };
      }
      try {
        const result = await handler(invocation.args);
        return { ok: true, result };
      } catch (e: any) {
        console.error('[screenBus] action handler threw', e);
        return { ok: false, error: e?.message ?? String(e) };
      }
    },
    async invokeElementOp(invocation: ElementOpInvocation) {
      const reg = registrations.get(invocation.componentId);
      if (!reg) return { ok: false, error: `No component registered for ${invocation.componentId}` };
      const map = reg.elementRegistries?.[invocation.registry];
      if (!map) return { ok: false, error: `No element registry "${invocation.registry}" on ${invocation.componentId}` };
      const el = map.get(invocation.id) ?? null;
      if (!el) return { ok: false, error: `No element with id "${invocation.id}" in registry "${invocation.registry}"` };
      try {
        switch (invocation.op) {
          case 'scrollIntoView':
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            break;
          case 'focus':
            (el as HTMLElement).focus?.();
            break;
          case 'blur':
            (el as HTMLElement).blur?.();
            break;
          case 'click':
            (el as HTMLElement).click?.();
            break;
          default:
            return { ok: false, error: `Unknown op "${invocation.op}"` };
        }
        return { ok: true };
      } catch (e: any) {
        return { ok: false, error: e?.message ?? String(e) };
      }
    },
    readState(componentId) {
      const reg = registrations.get(componentId);
      if (!reg?.getState) return null;
      try { return reg.getState(); } catch (e) {
        console.error('[screenBus] getState threw', e);
        return null;
      }
    },
    snapshot(componentId) {
      const reg = registrations.get(componentId);
      if (!reg) return null;
      const state = reg.getState ? (() => { try { return reg.getState!(); } catch { return null; } })() : null;
      const actions = reg.actions ?? {};
      const elementRegistries = Object.entries(reg.elementRegistries ?? {}).map(([name, map]) => ({
        name,
        ids: Array.from(map.keys()),
      }));
      return { state, actions, elementRegistries };
    },
    onRegistrationsChange(fn) {
      registrationListeners.add(fn);
      return () => { registrationListeners.delete(fn); };
    },
  };
}

function createToolHandlerRegistry(): ToolHandlerRegistry {
  const handlers = new Map<string, ToolHandler>();
  const listeners = new Set<() => void>();
  const notify = () => {
    listeners.forEach((fn) => {
      try { fn(); } catch (e) { console.error('[toolHandlers] listener threw', e); }
    });
  };
  return {
    register(name, handler) {
      handlers.set(name, handler);
      notify();
      return () => {
        if (handlers.get(name) === handler) {
          handlers.delete(name);
          notify();
        }
      };
    },
    get(name) { return handlers.get(name); },
    list() { return Array.from(handlers.keys()); },
    onChange(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };
}

// The five built-in handlers. Pre-registered on the registry inside
// AgentProvider so the rail can dispatch any of them via the same code path
// the registry exposes for future tools. NEW tools never edit this list —
// they call `toolHandlers.register(name, fn)` from wherever they're defined.
const BUILTIN_TOOL_HANDLERS: Record<string, ToolHandler> = {
  update_props: (input, ctx) => {
    const overrides = (input && typeof input === 'object') ? (input as any).overrides : undefined;
    if (overrides && typeof overrides === 'object' && !Array.isArray(overrides)) {
      ctx.copilotBus.dispatch({ componentId: ctx.componentId, overrides: overrides as Record<string, unknown> });
      return { applied: true, keys: Object.keys(overrides) };
    }
    return { applied: false, keys: [] };
  },
  invoke_action: (input, ctx) =>
    ctx.screenBus.invokeAction({
      componentId: ctx.componentId,
      name: String((input as any)?.name ?? ''),
      args: (input as any)?.args,
    }),
  element_op: (input, ctx) =>
    ctx.screenBus.invokeElementOp({
      componentId: ctx.componentId,
      registry: String((input as any)?.registry ?? ''),
      id: String((input as any)?.id ?? ''),
      op: (input as any)?.op,
    }),
  invoke_control: (input, ctx) =>
    ctx.controlBus.dispatch({
      componentId: ctx.componentId,
      targetId: String((input as any)?.targetId ?? ''),
      action: (input as any)?.action,
      value: (input as any)?.value,
    }),
  read_screen_state: (_input, ctx) => ({
    ok: true,
    state: ctx.screenBus.readState(ctx.componentId),
  }),
};

export function AgentProvider({
  children,
  apiUrl,
  apiKey,
  timeout = 10_000,
  retries = 1,
}: AgentProviderProps) {
  if (!apiUrl || typeof apiUrl !== 'string') {
    console.error('[AgentProvider] apiUrl is required and must be a string.');
  }
  if (!apiKey || typeof apiKey !== 'string') {
    console.error('[AgentProvider] apiKey is required and must be a string.');
  }

  // Bus identity must be stable across re-renders so subscriptions don't churn.
  const busRef = useRef<CopilotBus | null>(null);
  if (!busRef.current) busRef.current = createCopilotBus();
  const controlBusRef = useRef<ControlBus | null>(null);
  if (!controlBusRef.current) controlBusRef.current = createControlBus();
  const screenBusRef = useRef<ScreenBus | null>(null);
  if (!screenBusRef.current) screenBusRef.current = createScreenBus();
  const toolHandlersRef = useRef<ToolHandlerRegistry | null>(null);
  if (!toolHandlersRef.current) {
    toolHandlersRef.current = createToolHandlerRegistry();
    // Pre-register built-ins synchronously so the rail's first onToolCall
    // (which fires before any effect) already finds them in the registry.
    for (const [name, fn] of Object.entries(BUILTIN_TOOL_HANDLERS)) {
      toolHandlersRef.current.register(name, fn);
    }
  }

  const value = useMemo<AgentContextValue>(
    () => ({
      apiUrl,
      apiKey,
      timeout,
      retries,
      copilotBus: busRef.current!,
      controlBus: controlBusRef.current!,
      screenBus: screenBusRef.current!,
      toolHandlers: toolHandlersRef.current!,
    }),
    [apiUrl, apiKey, timeout, retries],
  );

  return <AgentContext.Provider value={value}>{children}</AgentContext.Provider>;
}

export function useAgentContext(): AgentContextValue {
  const context = useContext(AgentContext);
  if (!context) {
    throw new Error(
      'useAgentContext must be used within an AgentProvider. ' +
        'Wrap your app root with <AgentProvider apiUrl="..." apiKey="...">.'
    );
  }
  return context;
}
