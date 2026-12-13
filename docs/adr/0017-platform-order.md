# ADR 0017: Order of platforms

Status: accepted, 2026-11-23

## Decision

- First a browser window on the Mac, in this build.
- Then the Mac app window. Then the signed download and phone access to the Mac. Then Windows and Linux.
- There is no hosted version.

## Reason

- The browser window needs no Rust build and shows the product soonest.
- One interface for every screen size means the later steps need no redesign.

## Rejected

- A Tauri shell from the first day.
- Windows and Linux builds before a working demo.
- A website in the cloud.
