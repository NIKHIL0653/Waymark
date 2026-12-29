# M6.5 Strava Mobile Flow References (Pixlpin MCP)

Derived from the authorized `pixlpin.search_screens` call on 2026-12-30 (single call; mapped strictly to Waymark `mobile/src/theme/tokens.ts` and `mobile/src/components/ui/` — no Strava brand colors or new raw hex values).

## 1. Home / Feed Top Strip
- **Screens:** `01MA6RET22648X46CAB2Q1B1DW`, `01M5ZDWD46H8F90P4R3H3GCXY9`, `01MA6REMYZEF8DWMC445DEYSXJ`, `01M5ZDWD46H8F90P4R3H3GCXY8`, `01M5ZDWD46H8F90P4R3H3GCXYC`, `01M5ZESP4Y30BXM64CDE38EF44`, `01MAKDW751Q3STSCSX74P5X7QD`, `01M5ZDWD46H8F90P4R3H3GCXY7`.
- **Takeaway → Waymark Mapping:** Single compact status/stories strip (`theme.colors.accent` ring + `Avatar`) directly above the vertical feed — **no redundant `RECENT TRIPS` carousel**. Empty state renders `"Your status"` `+` tile. Activity cards use `tabular-nums` stats and clear privacy notice when `visibility === 'private'`.

## 2. Profile → Activities Cards
- **Screens (direct):** `01M5ZDWD46H8F90P4R3H3GCXXY`, `01M5ZE3FMB59TZNN72P0WXYZPD`, `01M5ZDWD46H8F90P4R3H3GCXXW`.
- **Takeaway → Waymark Mapping:** Profile header (`followers_count` / `following_count` / activities) sits above the 4 sub-tabs (`Progress` / `Activities` / `Gallery` / `More`). Every activity card renders the **same full-fidelity `RouteMapPreview`** as Trip Detail (never a simplified 3-point approximation).

## 3. Post-Trip Completion Save Sheet
- **Screens (direct):** `01M5ZDQ5D0N2VMHATHHB3NCAT1`, `01M5ZE90J8F8EEXEQ9VB0MMXW6`, `01M5ZE90J8F8EEXEQ9VB0MMXW5`, `01MA6REDTER542RKFXWKZ0HR7R`.
- **Takeaway → Waymark Mapping:** Dedicated `Who can view` segmented control (`Only me` default / `Followers` / `Everyone`) using `theme.colors.surfaceMuted` + `theme.colors.canvas` active pill + `theme.colors.accentDark` label, 1-line helper microcopy, opt-in `"Share to Status / Stories"` `Switch` (default OFF), distinct `Discard draft` destructive action, and dynamic `AppButton` CTA (`Save privately` vs `Post to Feed`).

## 4. Trip Detail Visibility Toggle
- **Screens (direct):** `01M5ZDWD46H8F90P4R3H3GCXXK`, `01M5ZDQ5D0N2VMHATHHB3NCAT0`, `01MA6REVDF6YB4QRNM33MSQ5GF`, `01M5ZE90J8F8EEXEQ9VB0MMXX0`.
- **Takeaway → Waymark Mapping:** Owner-only `VISIBILITY` segmented toggle (`Only me` / `Followers` / `Everyone`) with in-flight disabled opacity, 1-line helper microcopy beneath, optimistic update + `<ErrorBanner>` rollback on failure, and cache invalidation across Activities, Feed, and Stories. Hidden/read-only for non-owners.
