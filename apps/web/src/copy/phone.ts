// Copy for phone access (M3, T54): Settings → Phone on the Mac, and the pairing page on
// the phone.

const phone = {
  nav: "Phone",
  access: {
    title: "Phone access",
    help: "Use KivoBot from a phone on the same Wi-Fi. It never reaches the internet.",
    switch: "Use KivoBot on your phone",
    switchHelp: "Off until you turn it on. Turning it off closes every phone's connection.",
    address: "Phone address",
    addressOn: "Open this on your phone.",
    noAddress: "This Mac has no local network address. Join a Wi-Fi or Ethernet network.",
    failed: "Could not open the phone address. The log has details.",
    starting: "Opening",
    fingerprint: "Certificate fingerprint",
    fingerprintHelp:
      "Before you pair, open the certificate details in your phone's browser and check that its SHA-256 fingerprint matches these numbers.",
    paused: "Phone access is paused on this network.",
    pausedHelp: "You turned it on for another network. Allow it only on a network you trust.",
    allowHere: "Allow on this network",
    unidentified: "Couldn't identify this network. Try again.",
    unidentifiedHelp: "Phone access stays closed until your Mac can read this network's router.",
    tryAgain: "Try again",
    noRouter: "This network has no router to know it by.",
    noRouterHelp: "Phone access works only on a network with a router, such as home Wi-Fi.",
    allowFailed: "Could not allow this network. {reason}",
    saveFailed: "Could not change phone access. {reason}",
  },
  pair: {
    title: "Pair a phone",
    help: "A code works once, for 5 minutes.",
    show: "Show pairing code",
    showHelp: "Shows a QR code and an 8-digit code for the phone.",
    waitHelp: "Phone access was just turned on. You can show a code in {seconds} s.",
    scan: "Scan this with the phone's camera, or open the address and type the code.",
    qrLabel: "QR code for {url}",
    code: "Pairing code",
    endsIn: "Ends in {time}",
    cancel: "Cancel code",
    stepsTitle: "On the phone",
    step1:
      "The browser warns that the connection is not private. That is this Mac's own certificate. Choose to continue.",
    step2:
      "Open the certificate details in the phone's browser. Check that its SHA-256 fingerprint matches the one above. Numbers shown on a page prove nothing.",
    step3: "Type the code if it is not filled in, then press Pair phone.",
    newFailed: "Could not make a code. {reason}",
  },
  devices: {
    title: "Paired phones",
    help: "A phone stays paired until you revoke it, even while phone access is off.",
    none: "No phones yet.",
    paired: "Paired {date}",
    seen: "last seen {time}",
    neverSeen: "not seen yet",
    online: "Connected",
    offline: "Not connected",
    accessLabel: "What {name} can do",
    full: "Everything",
    cards: "Read and answer cards",
    revoke: "Revoke",
    revokeLabel: "Revoke {name}",
    revoked: "{name} is no longer paired.",
    failed: "Could not change {name}. {reason}",
  },
  alerts: {
    label: "Phone access alerts",
    turnedOn: "Phone access was turned on.",
    paired: "A phone was paired: {name}.",
    notYou: "Not you?",
    turnOff: "Turn off",
    turnOffLabel: "Turn off phone access",
    revoke: "Revoke",
    revokeLabel: "Revoke {name}",
    dismiss: "Dismiss",
    dismissLabel: "Dismiss: {alert}",
    failed: "Could not do that. {reason}",
  },
  page: {
    title: "Pair this phone",
    help: "Use KivoBot from this phone while it is on the same Wi-Fi as your Mac.",
    fingerprint: "Certificate fingerprint",
    fingerprintHelp:
      "These numbers prove nothing here: a fake page could show any numbers. Open the certificate details in this browser and compare the SHA-256 fingerprint there with Settings → Phone on your Mac.",
    code: "Pairing code",
    codeHelp: "8 digits, from Settings → Phone on your Mac.",
    name: "Name for this phone",
    nameHelp: "Shown on your Mac, so you can tell your phones apart.",
    submit: "Pair phone",
    pairing: "Pairing",
    wrong: "That code is not right, or it has ended. Check it on your Mac, or show a new one.",
    locked: "Too many wrong codes from this phone. Try again after {time}.",
    full: "Your Mac has 20 paired phones. Revoke one in Settings → Phone.",
    invalid: "Type the 8-digit code from your Mac.",
    network: "Could not reach your Mac. Check that it is awake and on the same Wi-Fi.",
    revoked: "This phone is not paired any more. Pair it again to use KivoBot.",
    defaultName: "Phone",
    iphone: "iPhone",
    ipad: "iPad",
    android: "Android phone",
  },
};

export default phone;

declare module "./en" {
  interface CopyBook {
    phone: typeof phone;
  }
}
