# Strava Mobile Flow References (Pixlpin MCP)

Captured via a single authorized `pixlpin.search_screens` call on 2026-12-30 (no raw brand colors copied — adapt strictly with Waymark `mobile/src/theme/tokens.ts` and UI primitives).

## 1. Home / Social Feed
- **Matched screens:** `01MA6RET22648X46CAB2Q1B1DW`, `01M5ZDWD46H8F90P4R3H3GCXY9`, `01MA6REMYZEF8DWMC445DEYSXJ`, `01M5ZDWD46H8F90P4R3H3GCXY8`, `01M5ZDWD46H8F90P4R3H3GCXYC`, `01M5ZESP4Y30BXM64CDE38EF44`, `01MAKDW751Q3STSCSX74P5X7QD`, `01M5ZDWD46H8F90P4R3H3GCXY7`.
- **Structural takeaways:**
  - Single compact top strip (streak / status) directly above the vertical activity feed — **no redundant horizontal "Recent Trips" carousel** duplicating cards already shown in the feed and profile.
  - Each activity card leads with author header (avatar, name, timestamp/location), title + caption, clean 3-column stat grid (distance, pace/elev, time), full-fidelity route map preview (or photo), and compact kudos/comment action row.
  - Private-activity cards clearly note `"Only you can view this activity"` right on the card footer.

## 2. Profile -> Activities
- **Matched screens (direct):** `01M5ZDWD46H8F90P4R3H3GCXXY`, `01M5ZE3FMB59TZNN72P0WXYZPD`, `01M5ZDWD46H8F90P4R3H3GCXXW` (+ close examples `01M5ZEME6Z6JNA75C0EBP608KC`, `01M5ZE3FMB59TZNN72P0WXYZPE`, `01M5ZE3FMB59TZNN72P0WXYZQY`, `01M5ZE3FMB59TZNN72P0WXYZR0`).
- **Structural takeaways:**
  - Profile header holds avatar, display name, handle, follower/following counts, and activity count above sub-tabs (`Progress` / `Activities` / `Gallery` / `More`).
  - Activity cards in Profile -> Activities render the **exact same full-fidelity route map preview** as Trip Detail (never a degraded 3-point straight-line approximation on short walks).

## 3. Post-Recording / Save Activity & Visibility Control
- **Matched screens (direct):** `01M5ZDQ5D0N2VMHATHHB3NCAT1`, `01M5ZE90J8F8EEXEQ9VB0MMXW6`, `01M5ZE90J8F8EEXEQ9VB0MMXW5`, `01MA6REDTER542RKFXWKZ0HR7R` (+ close examples `01M5ZDWD46H8F90P4R3H3GCXXK`, `01M5ZDQ5D0N2VMHATHHB3NCAT0`, `01MA6REVDF6YB4QRNM33MSQ5GF`, `01M5ZE90J8F8EEXEQ9VB0MMXX0`).
- **Structural takeaways:**
  - Dedicated **Visibility / "Who can view"** control with explicit options (`Everyone`, `Followers`, `Only me`) and concise explanatory microcopy right beneath the selector.
  - Explicit **Discard Activity** destructive action kept distinct from the primary **Save Activity** CTA (which reflects whether the activity posts privately or to the feed).
  - Sharing to feed/story is an explicit user decision (never auto-exposing `Only me` activities).
