# Waymark UI Flow Map (Real-API Scope)

Light-mode Strava-inspired architecture using Waymark's existing Indigo Purple (`#5848CC`) accent and `mobile/src/theme/tokens.ts` — **zero backend changes** and **zero mock fallbacks**.

## Global Navigation (`FloatingTabBar.tsx`)
- `Feed` (`PulseScreen.tsx`) — subtle translucent fade top bar (`+`, `Search` | `Bell`), Stories strip (`/v1/pulse/stories`), vertical activity cards with 8pt dividers, full-bleed `RouteMapPreview`, kudos, comments, share. **No weekly streak card on Home.**
- `Explore` (`QuestsScreen.tsx`) — quest discovery, filters, and quest start.
- `Record` (center FAB → `CheckInModal.tsx`) — live GPS recording, checkpoint logging, `insufficient_trip_points` guard + `Discard draft`, `PostTripSheet.tsx` save flow (visibility + opt-in story toggle).
- `Squads` (`PartiesScreen.tsx`) — active parties backed by `/v1/parties`.
- `Profile` (`BoardScreen.tsx`) — subtle fade top bar (`+`, display name, `Sparkles`, `Settings`), identity header (`followers · following`, `Edit profile`, `Share profile`), 4 underline sub-tabs:
  - `Progress`: floating `This week` card (Distance, Points, Quests + 12-week chart) + floating `Streak` card with **in-card toggle** between `This month` (monthly dot matrix) and `This week` (7-day weekly dots).
  - `Activities`: full-fidelity `RouteMapPreview` cards opening `TripDetailModal.tsx` (owner-only visibility segmented toggle + `ShareStudioModal.tsx`).
  - `Gallery`: 3-column photo grid.
  - `More`: active quest progress, Trophy Case, `Export my data`, `Sign out`, `Delete account`.

## Core Flows
```mermaid
flowchart LR
  Splash["SplashScreen"] --> Auth["AuthScreen (Google/Apple/OTP)"]
  Auth --> Onboard["OnboardingScreen"]
  Onboard --> Feed["Feed (PulseScreen)"]
  Feed --> Record["Record (CheckInModal)"]
  Record --> Save["PostTripSheet (Visibility + Story opt-in)"]
  Save --> Feed
  Save --> Share["ShareStudioModal (PNG export)"]
  Feed --> Detail["TripDetailModal (Full route + visibility)"]
  Explore["Explore (QuestsScreen)"] --> Record
  Profile["Profile (BoardScreen)"] --> Progress["Progress (This week + Streak month/week toggle)"]
  Profile --> Activities["Activities (Full route cards)"]
  Activities --> Detail
```

## Explicitly Deferred (No Backend Yet)
Messages/DMs, Clubs, Challenges, Subscriptions/Paywall, Route Builder, HR/Bluetooth sensors, Gear tracking, Splits/Segments, Training Zones, and Guided Workouts.
