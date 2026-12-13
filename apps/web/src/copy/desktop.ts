// Copy for the Mac app's own messages (T36).

const desktop = {
  selfTest: {
    title: "A bot needs you",
    body: "This is a test from the KivoBot app. Notifications work.",
  },
};

export default desktop;

declare module "./en" {
  interface CopyBook {
    desktop: typeof desktop;
  }
}
