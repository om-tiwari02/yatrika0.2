# Technical Documentation & Engineering Specifications

<details>
<summary>Homepage artwork and generation prompts</summary>

The built-in imagegen tool generated both scenes. They are stored locally as WebP.

**`assets/valley.webp`**

Wide 16:9 full bleed atmospheric travel photograph for a Himalayan India landing page. An immense jagged snow-capped mountain range at golden sunrise catches peach light, turquoise river winding through layered misty pine ridges far below. Clean deep teal blue sky across upper third, few wispy clouds, peaks at 45% of height, deep shadow evergreen cliffs frame both sides. A slender rustic suspension footbridge crosses the distant gorge horizontally near lower middle. A dramatic elevated viewpoint and authentic fine film detail. No text, graphics, UI or watermark.

**`assets/bazaar.webp`**

Wide 16:9 cinematic editorial travel photo of a vibrant old Indian Himalayan hillside bazaar street at blue hour, deep teal shadows and amber lanterns, wooden carved buildings, stalls of richly colored spices and textiles lining both sides, strings of triangular flags across the top. Mountain peaks in the distance, slight haze, central vanishing point at dusk. Wide film composition. No lettering, logos, graphics, UI, or watermark.

</details>

**Project**: Bro Said He Knows A Spot (JHUKL)  
**Version**: 1.0.0  
**Target Environment**: Node.js v18+ | Express 5.x | Modern Standards-Compliant Browsers  

---

## 1. System Engineering & Architecture Overview

The system follows a lightweight, reactive Client-Server model with offline-first client resilience and RESTful backend synchronization.

```
+---------------------------------------------------------------------------------------------------+
|                                          FRONTEND ARCHITECTURE                                    |
|                                                                                                   |
|  +-------------------------+  +--------------------------+  +----------------------------------+  |
|  |     State Management    |  |     Hardware Sensors     |  |         UI Presentation          |  |
|  |  - localStorage Sync    |  |  - Web Speech API        |  |  - Tailwind CSS + CSS Variables  |  |
|  |  - User Session Tokens  |  |  - DeviceMotionEvent     |  |  - Obsidian Glassmorphism Panels |  |
|  |  - In-Memory Post Cache |  |  - HTML5 Geolocation     |  |  - Responsive Mobile Touch Layer |  |
|  |  - Segmented Timer Bars |  |  - MediaRecorder API     |  |  - Lenis Smooth Parallax Scroll  |  |
|  +------------+------------+  +-------------+------------+  +----------------+-----------------+  |
+---------------|-----------------------------|--------------------------------|--------------------+
                |                             |                                |
                +-----------------------------+--------------------------------+
                                              |
                                     HTTP / JSON REST API
                                              |
                                              v
+---------------------------------------------------------------------------------------------------+
|                                          BACKEND ARCHITECTURE                                     |
|                                                                                                   |
|  +---------------------------------------------------------------------------------------------+  |
|  |                                  Express 5.x REST Routing Layer                             |  |
|  |     /api/auth/*  |  /api/posts/*  |  /api/stories  |  /api/ai-planner  |  /api/businesses   |  |
|  +-----------------------------------------------+---------------------------------------------+  |
|                                                  |                                                |
|       +------------------------------------------+----------------------------------+             |
|       v                                          v                                  v             |
|  +--------------------------+  +------------------------------------+  +-----------------------+  |
|  |   AI Integrity Service   |  |      Travel Planner Engine         |  |   Hazard & Analytics  |  |
|  | - Heuristic image-marker checks  |  | - Groq Qwen 3.8 27B (Cloud)        |  | - India Coord Mapper  |  |
|  | - Anti-Promotion Heuristics | - Unverified AI recommendations       |  | - Risk Flag Aggregator|  |
|  +------------+-------------+  +-----------------+------------------+  +-----------+-----------+  |
|               |                                  |                                 |              |
|               +----------------------------------+---------------------------------+              |
|                                                  v                                                |
|                            +-------------------------------------------+                          |
|                            |         MongoDB GridFS Persistence         |                          |
|                            |                 (MongoDB GridFS)                 |                          |
|                            +-------------------------------------------+                          |
+---------------------------------------------------------------------------------------------------+
```

---

## 2. Frontend Modules & State Management

### 2.1 Social Feed Engine (`feed.js`)
The social feed engine is structured as an event-driven controller with in-memory caching and real-time server replication:

- **State Store**:
  - `currentUser`: A minimal tab-scoped `{ id, username }` pointer in `sessionStorage`; account details are fetched from MongoDB.
  - `allPosts`: Array of hydrated spot objects containing comments, like counters, save states, and AI trust evaluations.
  - `stories`: Array of 24-hour visual spot updates.
  - `activeStoryIndex`: Pointer tracking current playback position in the story viewer.
  - `storyTimer`: High-resolution interval tracking progress bar completion (5000ms duration with 50ms ticks).

- **Touch & Gesture Handling**:
  - Mobile double-tap detection uses a custom `touchend` timestamp delta comparator:
    ```javascript
    const currentTime = new Date().getTime();
    const tapLength = currentTime - lastTap;
    if (tapLength < 320 && tapLength > 0) {
      handleDoubleTapLike(postId, heartElement);
    }
    lastTap = currentTime;
    ```
  - Double-tap triggers a spring-animated CSS heart icon overlay while simultaneously dispatching an optimistic like increment to the UI and server.

- **Post Creation Wizard**:
  - Step 1: Client-side file reading with `FileReader.readAsDataURL` converting selected images to base64 strings. Real-time CSS filter selection (`contrast`, `brightness`, `sepia`, `saturate`) saved in `filter_css`.
  - Step 2: Spot title, location, category tagging, detailed description.
  - Step 3: Residency details (name, contact phone/booking, honest price & feedback).
  - Step 4: Route transit info (type, cost, directions) and local must-visit food recommendations.

### 2.2 Story Playback Engine
- Segments are dynamically constructed based on the active story list:
  ```html
  <div class="story-progress-segment">
    <div class="story-progress-fill" style="width: 100%;"></div>
  </div>
  ```
- Supports click-to-advance (right 70% of viewport) and click-to-reverse (left 30% of viewport).
- Long-press / mousedown pauses timer updates (`storyIsPaused = true`) and locks the active progress bar width until release.

### 2.3 Authentication & Creator Profiles (`auth.js`)
- Explorer and Creator profile modes share the same posting and community features.
- The Pro link checks format, checksum and uniqueness. Only the SHA-256 hash is stored. The simulated scan provides no biometric or identity verification.
---

## 3. Emergency Safety Suite (`sosEngine.js`)

Safety Mode needs an active browser and sensor permissions. Detection can miss distress or produce false alarms.

### 3.1 Signals and cancellation
- Browser or opt-in Groq transcripts are checked for distress phrases in English, Hindi and transliterated Hindi.
- The Web Audio analyser checks for sustained loud energy with a dominant frequency in a vocal range. It cannot identify the cause of a sound.
- A distress phrase or sustained signal starts the 10-second countdown. Motion contributes 35 points initially, then 15 for repeated shakes against a default threshold of 70.
- Cancel to discard the current trigger. Turning Safety Mode off stops the microphone, timers, motion listeners, recording and location watches.

### 3.2 Messaging and privacy
The feed stores up to three emergency numbers and optional verification receipts on this device. The SOS log contains alert metadata and optionally GPS coordinates. It excludes phone numbers and transcripts. The app opens a [WhatsApp draft](https://faq.whatsapp.com/5913398998672934) for the first saved number. Only the user can press Send in WhatsApp. No WhatsApp API credentials are required.

Optional automatic SMS requires an account and a configured provider. The server checks the channel, recipient, account and expiry of each verification receipt. The provider receives verified numbers and alert content including available text from the trigger and countdown. Duplicate alert IDs do not dispatch again. See [provider setup](UPGRADE.md).


---

## 4. AI & Data Analytics Services

### 4.1 Content Integrity Signals (`aiIntegrityService.js`)
- Applies heuristic checks to bounded image data and post text for selected embedded markers and promotional language.
- Metadata is reported unavailable when it cannot be inspected. A heuristic flag is not proof that an image is AI-generated, authentic, or manipulated.
- No C2PA validation, external model inference, or author-history verification is performed.
### 4.2 Travel Itinerary Planner (`travelPlannerService.js`)
- The server sends eligible choices to Groq using `qwen/qwen3.8-27b` by default. It validates item references and scheduling times, then fills in titles, sources and prices from the original posts.
- If scheduling fails, the planner builds a community itinerary from the same eligible items. An empty destination returns an explicit no-posts response.
### 4.3 Hazard & Tourism Heatmap (`dashboardService.js`)
- The dashboard opens with all destinations. Place and period filters apply to post counts, excerpts, exclusions, recency weights, advisory flags and map pins. The destination picker stays available across periods.
- **India Geographic Projection**:
  - Transforms real GPS latitude and longitude into normalized Cartesian percentages for canvas rendering:
    $$x = \frac{\text{lon} - 68}{97 - 68} \times 100\%$$
    $$y = \frac{37 - \text{lat}}{37 - 8} \times 100\%$$
  - Bounds: Longitude $68^\circ\text{E}$ to $97^\circ\text{E}$, Latitude $8^\circ\text{N}$ to $37^\circ\text{N}$.

---

## 5. UI/UX Design System & Tokens

The application employs an Obsidian Dark Glassmorphic design language engineered for outdoor readability and low battery consumption.

### CSS Tokens (`feed.css`, `styles.css`)
```css
:root {
  --bg-obsidian: #070c0a;
  --bg-surface: rgba(11, 18, 16, 0.75);
  --border-glass: rgba(255, 255, 255, 0.08);
  --accent-cyan: #38bdf8;
  --accent-cyan-hover: #7dd3fc;
  --accent-emerald: #10b981;
  --accent-rose: #f43f5e;
  --text-primary: #fdf1e1;
  --text-secondary: rgba(253, 241, 225, 0.65);
}
```

---

## 6. Security & Privacy Guarantees

1. **Creator Identity Status**:
   - The Pro badge represents a unique number link, with no government or biometric identity check.
2. **Heuristic Content Signals**:
   - Selected embedded markers and promotional wording can be flagged, but these checks do not authenticate media or prove that it is synthetic.
3. **Client-Side Media Processing**:
   - Image scaling and filter calculations occur locally in the client browser, reducing server compute loads.
4. **Emergency Privacy Boundaries**:
   - SOS sensors and microphone recording are only triggered when the user explicitly enables **Safety Mode Active** or triggers the emergency button.
