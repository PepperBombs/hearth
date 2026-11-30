/**
 * How the router applies a navigation: at once, not in a React transition (`useTransitions: false`).
 *
 * In a transition, the page that was left stays on screen, with its handlers, until the new one is drawn. So a
 * key pressed right after a click acted on the page the person had already left: a message sent right after
 * New conversation went into the conversation open before, and the new one then stopped its turn and showed
 * nothing (it made e2e/shell.spec.ts fail now and then on slower machines). Drawn at once, what a click opens
 * is on screen before the next key or click is handled. The app has no Suspense, so nothing is given up.
 *
 * main.tsx's router takes these, and so does every test's in-memory one, so that tests navigate as the app does.
 */
export const ROUTER_OPTIONS = { useTransitions: false } as const;
