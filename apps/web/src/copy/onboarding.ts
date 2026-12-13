// Copy for the first run (T09).

const onboarding = {
  stepOf: "Step {n} of {total}",
  next: "Continue",
  back: "Back",
  offline: "Waiting for KivoBot to reconnect.",
  failed: "Could not finish setting up. {reason}",
  welcome: {
    title: "Welcome to KivoBot",
    lead: "Run a small team of AI bots on the agent programs you already have.",
    point1: "Each bot has its own chat, memory, and folder.",
    point2: "Bots ask before they change things, unless you say otherwise.",
    point3: "Everything stays on this Mac.",
    next: "Get started",
  },
  engines: {
    title: "Agent programs on this Mac",
    lead: "Your bots run on these. You need at least one that is ready.",
    none: "KivoBot did not find any agent programs.",
    noneReady: "None is ready yet. Install one and sign in, then press Refresh.",
    needOne: "Install and sign in to one provider first.",
    signIn: "Sign in",
    refresh: "Refresh",
    refreshFailed: "Could not check again. {reason}",
  },
  name: {
    title: "What should your bots call you?",
    lead: "Your bots use this name when they talk to you.",
    label: "Your name",
    placeholder: "Your name",
    needed: "Type your name first.",
  },
  primary: {
    title: "Meet Kivo, your first bot",
    lead: "Kivo leads your team, {name}. Pick what it runs on. You can change this later.",
    role: "Your main bot. It can make and brief other bots.",
    runsOn: "Runs on",
    freeModel: "Kivo starts on {model}, a free model. The provider may keep or train on prompts.",
    finish: "Start chatting with {bot}",
  },
};

export default onboarding;

declare module "./en" {
  interface CopyBook {
    onboarding: typeof onboarding;
  }
}
