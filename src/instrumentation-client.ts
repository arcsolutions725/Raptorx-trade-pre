import posthog from "posthog-js";

const apiKey = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
const apiHost = process.env.NEXT_PUBLIC_POSTHOG_HOST;

if (apiKey && apiHost) {
  posthog.init(apiKey, {
    api_host: apiHost,
    defaults: "2026-01-30",
    /** App Router: we send `$pageview` on route changes in `PostHogProvider`. */
    capture_pageview: false,
    person_profiles: "identified_only",
    /**
     * Security: never record what users type, even if session replay is
     * switched on later in the PostHog dashboard (seed phrases, keys,
     * amounts). Elements with the class "ph-no-capture" (seed-phrase fields,
     * see src/lib/trading/seedPhrase.ts) are blocked from replays entirely and
     * never autocaptured.
     */
    session_recording: {
      maskAllInputs: true,
      maskInputOptions: { password: true, text: true, textarea: true, email: true, tel: true, number: true, search: true },
      blockClass: "ph-no-capture",
    },
    loaded: (ph) => {
      if (process.env.NODE_ENV === "development") {
        ph.debug();
      }
    },
  });
}
