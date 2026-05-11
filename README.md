<div align="center">

# Persona

**The React SDK for adaptive, agent-driven UIs.**

Wrap any component once. Let an LLM read its state, mutate its props, and drive it in real time — without ever touching your render code.

[![npm](https://img.shields.io/npm/v/@personalayout/sdk.svg)](https://www.npmjs.com/package/@personalayout/sdk)
[![license](https://img.shields.io/npm/l/@personalayout/sdk.svg)](./LICENSE)
[![bundle size](https://img.shields.io/bundlephobia/minzip/@personalayout/sdk)](https://bundlephobia.com/package/@personalayout/sdk)
[![GitHub stars](https://img.shields.io/github/stars/hritvikgupta/persona?style=social)](https://github.com/hritvikgupta/persona)

</div>

---

## ✨ See it in action

https://github.com/hritvikgupta/persona/raw/main/assets/demo.mp4

<p align="center">
  <video src="https://github.com/hritvikgupta/persona/raw/main/assets/demo.mp4" autoplay loop muted playsinline width="800" controls>
    <a href="./assets/demo.mp4">▶ Watch the demo</a>
  </video>
</p>

---

## Why Persona?

Building "AI-personalized" or "agentic" UIs today means rewriting components to consume bespoke state machines, message buses, and prop adapters. **Persona inverts that.**

- 🎯 **Drop-in.** One `withAgent(Component)` wrap. Your component renders exactly the same.
- 🧠 **Agent-native.** The LLM gets a typed view of your component's state and a typed surface to mutate it — no string-templating hacks.
- 🔁 **Bidirectional.** Components publish state up; the agent pushes prop patches down. Both directions are streamed.
- 🧱 **Framework-agnostic backend.** Bring your own LLM, your own server, your own auth. The SDK only defines the wire contract.
- 🪶 **~12 files, no runtime bloat.** No Redux, no zustand, no provider explosion.

---

## Quick start

### 1. Install

```bash
npm install @personalayout/sdk
```

### 2. Wrap your app

```tsx
import { AgentProvider } from "@personalayout/sdk";

export default function App() {
  return (
    <AgentProvider endpoint="/api/agent">
      <YourApp />
    </AgentProvider>
  );
}
```

### 3. Make a component agent-aware

```tsx
import { withAgent } from "@personalayout/sdk";

const Hero = withAgent(
  function Hero({ title, subtitle, ctaLabel }) {
    return (
      <section>
        <h1>{title}</h1>
        <p>{subtitle}</p>
        <button>{ctaLabel}</button>
      </section>
    );
  },
  { componentId: "hero-1" }
);
```

That's it. The agent can now read `{ title, subtitle, ctaLabel }` and push new values at any time. Your component re-renders normally.

---

## 🎥 Walkthroughs

### 1. 90-second tour — what Persona does and why it exists

https://github.com/hritvikgupta/persona/raw/main/assets/tour.mp4

<video src="https://github.com/hritvikgupta/persona/raw/main/assets/tour.mp4" controls width="720"></video>

### 2. Wrapping your first component — `withAgent` in 2 minutes

https://github.com/hritvikgupta/persona/raw/main/assets/withAgent.mp4

<video src="https://github.com/hritvikgupta/persona/raw/main/assets/withAgent.mp4" controls width="720"></video>

### 3. Screen control — letting the agent navigate and act

https://github.com/hritvikgupta/persona/raw/main/assets/screen-control.mp4

<video src="https://github.com/hritvikgupta/persona/raw/main/assets/screen-control.mp4" controls width="720"></video>

### 4. CopilotRail — the floating chat surface

https://github.com/hritvikgupta/persona/raw/main/assets/copilot-rail.mp4

<video src="https://github.com/hritvikgupta/persona/raw/main/assets/copilot-rail.mp4" controls width="720"></video>

---

## Core API

### `<AgentProvider>`
Root provider. Holds the agent connection and the in-memory state bus.

| Prop | Type | Description |
|---|---|---|
| `endpoint` | `string` | URL of your backend agent route. Must implement the [backend contract](#backend-contract). |
| `userId` | `string?` | Stable identifier for tracking + personalization. |
| `headers` | `Record<string,string>?` | Extra headers attached to every agent request. |

### `withAgent(Component, opts)`
HOC. Wraps a component so its props can be read and patched by the agent.

```tsx
withAgent(MyComponent, { componentId: "unique-id" });
```

### `useScreenControl(opts)`
Expose screen-level actions (navigate, scroll, open modal, etc.) the agent can invoke.

### `useScreenState(opts)`
Publish read-only screen state up to the agent (current route, selected item, etc.).

### `useScreenActions(opts)`
Register typed action handlers the agent can call by name.

### `useElementRegistry(opts)`
Let the agent address individual DOM elements within a component.

### `useAgentTracker(opts)`
Emit `click` / `view` / custom analytics events back to the agent for personalization signals.

### `<CopilotRail>`
Optional floating chat panel UI. Pure presentation — drop it in if you don't want to build your own.

Full API reference is inline in [`src/types.ts`](./src/types.ts).

---

## Backend contract

Your `endpoint` must accept `POST` with an agent envelope and stream Server-Sent Events back. See [`src/types.ts`](./src/types.ts) for the exact shapes — `PersonalizeResponse`, `CopilotPatch`, `ControlInvocation`, etc.

The SDK is intentionally backend-agnostic: hook it to OpenAI, Anthropic, your own fine-tune, or a hand-written router. As long as the wire shapes match, it works.

---

## How it works

```
┌──────────────┐   props patches    ┌──────────────┐
│              │ ◄──────────────────│              │
│  Your React  │                    │   Your LLM   │
│  Component   │  state + events    │   Backend    │
│              │ ──────────────────►│              │
└──────────────┘                    └──────────────┘
        ▲                                   ▲
        │            AgentProvider          │
        └─────────── (this SDK) ────────────┘
```

Persona is the thin layer between them. No global store. No magic. Just a typed pub/sub bus that survives suspense, SSR, and hot reload.

---

## Examples

> Example apps live in a separate repo — see [persona-examples](#) (coming soon).

For now, the cleanest reference implementation is the snippet in [Quick start](#quick-start) plus the type definitions in [`src/types.ts`](./src/types.ts).

---

## Roadmap

- [ ] Public example apps (Next.js, Vite, Remix)
- [ ] React Native support
- [ ] First-class adapters for Vercel AI SDK + Anthropic SDK
- [ ] DevTools panel for inspecting the agent bus

---

## Contributing

Pull requests welcome. See [CONTRIBUTING.md](./CONTRIBUTING.md).

## License

[MIT](./LICENSE) © Hritvik Gupta
