# Matchi 街 — Tokyo, between stations

Creative direction for the landing page and Matchi Agent  
**Status** · Design proposal, December 2026

> The moment to remember is when you change your mind and Tokyo changes with you.

A visitor tells Matchi about an ordinary week. They see which neighborhoods fit, challenge a recommendation and watch the shortlist change. By the time they open the Agent, they already know how to use it.

The visual journey moves from a skyline to a station, down to a shopping street and finally up to a rooftop. The visitor can start a conversation at any point. The full journey is for someone who wants to explore.

## What the experience can promise

**Today** — Matchi helps people choose neighborhoods across Tokyo’s 23 wards. Its Agent can gather preferences, compare areas, explain exclusions and explore changes to constraints. Quick search remains a direct route for a single destination. Rent figures are estimates for an area.

**Proposed design** — The interactive scenes, editable demonstration, animated handoffs and saved-place collection below are design ideas. Some require new UI state, artwork or data connections.

**Future tools** — Apartment and share-house discovery belong in the same conversation once Matchi can retrieve and verify listings. Until then, keep the public promise focused on choosing where to live.

## The page at a glance

| Scene | What changes on the current page | What the visitor does |
| --- | --- | --- |
| 01 · The city wakes up | Recompose the railway poster around the first question | Start a conversation or explore the city |
| 02 · Tell Matchi something complicated | Replace the three-step Shibuya explanation with an Agent demonstration | Give Matchi a messy brief and see what it asks next |
| 03 · Around the corner | Turn the shop illustration into a preference picker | Choose what belongs near home |
| 04 · The cost of ten minutes | Add a comparison that responds to a change of mind | Weigh a shorter journey against monthly savings |
| 05 · The lights come on | Replace the closing pitch with the actual composer | Start a personal search with chosen preferences intact |

Keep the recorded Shibuya funnel available under **How Quick search works**. Its counts explain one search. The main story should show how a conversation changes a decision.

## 01 · The city wakes up

> **Tokyo is big. Let’s make it yours.**  
> Tell Matchi about your week and find Tokyo neighborhoods that fit your commute, budget and daily life.  
> **Talk to Matchi**　 **Try an example**

Give the sky the upper half of the composition. Set the headline against clear sky, with a dense skyline below and a railway cutting across the foreground. Keep Quick search in the masthead. On phones, compose a separate crop that keeps the train, the headline and both actions visible.

**First visit.** Show the sky immediately. Over the first 600 ms, reveal the headline through a horizontal mask and settle the nearest buildings by a few pixels. The train crosses once after the text becomes readable. A crossing barrier lowers just before it arrives. The controls work from the first frame.

### The light switch — Behind the rooftops

Use the Tokyo skyline as a mask. As the sun sinks, a rooftop cuts into its lower edge, then a water tower hides the last sliver of gold. For a beat, the sky is empty. Across the city, the rim of the moon peeks over an apartment block and rises into the open sky.

| Timing | Day → Night | Night → Day |
| --- | --- | --- |
| 0–540 ms | The sun follows a shallow arc down behind the rooftops. Shadows lengthen. | The moon sinks behind the apartment block. Stars dim. |
| 540–710 ms | Both discs are hidden. A narrow band of amber lingers above the skyline as the first windows light up. | Both discs are hidden. A peach glow gathers where the sun will rise. |
| 710–1,250 ms | The moon rises on the opposite side and eases to rest. Windows light up in small clusters. | The sun rises along its original arc. Window lights fade as daylight reaches the street. |

**Artwork.** Keep the existing prints as the visual endpoints. Prepare clean skies with the original sun and moon removed, then place each disc and its glow on a separate layer behind the foreground buildings. Trace the roofline in the illustration’s coordinate system so the mask stays aligned on mobile crops. The buildings progressively hide each disc as it moves.

**Controls.** Update the theme button and interface contrast immediately. Drive both arcs and the sky colours from one reversible timeline. A second tap midway sends the scene back from its current position. Optionally let visitors drag the visible sun or moon to scrub the transition. Keep the button available throughout.

On page load, show the saved theme at rest. With reduced motion enabled, switch directly to the destination print.

**Cut to the next scene.** When someone selects **Try an example**, a close train passes across the foreground. One window frames the skyline, then reveals the same patch of Tokyo on a map. Its frame expands to the edges over roughly 700 ms. Keep the destination marker still through the final part of the cut. Ordinary scrolling reaches the same map without taking control of the scroll wheel.

## 02 · Tell Matchi something complicated

This is the centerpiece. Give the conversation one third of the desktop canvas and the map the rest. Start with a clearly labeled, replayable example. Show the whole request at once.

> I work in Shibuya three days a week. My partner lives near Ueno. I get home late, but I want a quiet street. I’d go a little farther if it meant paying less.

### Beat one — Matchi listens

As the message settles, underline **Shibuya**, **Ueno** and **quiet street** in sequence. Corresponding labels appear in a small editable brief. Shibuya and Ueno appear on the map, with distinct labels for work and visits. Keep unknowns visible. The visitor has said nothing about the maximum rent.

An example follow-up might be *“How much would you like to spend on rent each month?”* Let the visitor choose an example answer or open their own conversation. Use a recorded Agent turn for a scripted demo. In a live session, let the Agent choose its next question.

### Beat two — The map answers

Once enough information is available, show the returned shortlist. A single vermilion point identifies the leading area. Its name appears in Japanese and English with the most relevant reason for its position. Selecting another point updates the explanation in place.

Keep geography stable. A neighborhood stays at its coordinates as its rank changes. Use a fine outline for the previous selection so the visitor can find it again. Only shade a map of all qualifying areas when the data includes those individual areas.

### Beat three — Leave room for doubt

Offer **Why this area?** and **What ruled this one out?** Open the answer beside the selected point. Separate hard limits from softer preferences. If uncertainty could affect the recommendation, invite the visitor to answer the next useful question.

**Transition to street level.** The selected station name stays in place while the map recedes. The label becomes the sign above a shopping street entrance. Use an illustrated, representative street unless there is verified neighborhood-specific artwork. Avoid implying that the illustrated businesses exist at that station.

## 03 · What do you want around the corner?

Build one wide shōtengai scene with individual, selectable details. A striped awning, a parked bicycle and sagging power lines give the street a lived-in scale. Use a short row of text controls for the same choices, with a visible selection count.

| Selection | What happens in the illustration | What Matchi learns |
| --- | --- | --- |
| Groceries | A shutter lifts to reveal crates of vegetables | Grocery access matters |
| Green spaces | A gap between buildings opens onto a small park | Nearby green space matters |
| Late-night amenities | A shop sign lights up, followed by its windows | Places open late matter |
| Health services | A pharmacy door slides open | Clinics and pharmacies matter |

On hover, preview only a tiny detail. On selection, keep the change visible until the visitor deselects it. Show a check and text alongside colour. Tapping **Undo** reverses the action from its current position.

Keep citywide data coverage and limitations in **Explore our data**. When showing a local count, name the area and distance it covers. A citywide total should never read as a count near the selected home.

**On a phone**, let the street pan with a finger while the text choices remain within reach. A tap on a category brings its shop into view. Vertical page scrolling stays native.

**Transition to morning.** The illuminated shop window contains a small clock. Its horizontal sill aligns with the next scene’s time axis. A simple cut on that shared line moves us from the evening street to tomorrow’s commute.

## 04 · The cost of ten minutes

> **How much is ten minutes of your morning worth?**

Show two real candidates from the same search. Give each a horizontal strip of time ending at the same arrival time. Align the right edges so the earlier departure becomes immediately obvious.

```text
                     Leave home                         Arrive
Area A                      |──── walk ─── train ──────────| 08:30
Area B             |──── walk ─────── train ─── transfer ──| 08:30
```

The strips are schematic. Draw separate journey legs only when the route data supports them. With only total durations, show one continuous bar per area. Place estimated rent ranges beside the names. If the ranges overlap, show that uncertainty.

### The signature interaction — Change my mind

Offer a sample preference the visitor can apply to the demonstration.

> I’d travel another 15 minutes each way to save ¥20,000 a month.

1. **Immediately** — The sentence becomes an editable preference. Keep the previous shortlist visible while Matchi evaluates it.
2. **When results arrive** — The map stays fixed. Changed rows slide to their new positions over 220–280 ms. Keep the old leader outlined for comparison.
3. **After the change** — Explain the most important difference in one sentence grounded in the returned data. If the same area still leads, explain why it held its place.
4. **On Undo** — Remove that preference and restore the earlier comparison, including the selected area and map position.

Choose a recorded example with verified before-and-after results for the landing page. Never animate a ranking change just because the visitor pressed a button. A stated willingness to save money is a preference, not evidence that a particular saving exists.

**Transition to the rooftop.** Let the final line of the commute diagram meet the tracks in the closing illustration. As the visitor reaches the rooftop, a train crosses the far edge of the skyline once.

## 05 · The lights come on

> **Tell me about your week.**

A quiet rooftop at dusk. The largest object on screen is a working message field. Above it, show only preferences the visitor deliberately selected for themselves. Below it, keep **Use Quick search** available.

The example person’s job, partner, budget and destinations stay in the demo. Offer **Use this example as a starting point** as an explicit choice, with a preview of the details that will carry over.

**Send transition.** The composer moves into the Agent layout. The submitted text becomes the first message, the rooftop contracts into the header and the map takes the remaining space. Aim for 280–400 ms. Begin the request immediately. Preserve the draft and show a retry action if the connection fails.

On mobile, keep the composer above the keyboard and the shortlist one tap away. Skip the large layout move when the keyboard is already open.

## Inside the Agent

### One conversation, a workspace that changes with the question

Keep the conversation and editable brief available as the adjacent view changes. Preserve the previous map position, selected neighborhood and comparison when returning. On phones, use one expandable sheet with a visible handle and explicit open and close controls.

| Moment | Workspace | Interaction |
| --- | --- | --- |
| Starting from scratch | Editable sentence | Select a station, time or budget inline, or write freely |
| Correcting an assumption | Personal brief | Show what was stated and what Matchi inferred. Let the user correct either |
| Exploring areas | Map and shortlist | Selecting a row highlights its pin and vice versa |
| Questioning a recommendation | Area guide | Show the strongest reason and the clearest compromise first |
| Comparing several areas | Rent versus commute plot | Select two points for a plain-language comparison and accessible table |
| Nothing fits | Constraint previews | Show the number of areas each change could unlock. Apply only on confirmation |
| Waiting for a result | Last usable view | Show a real activity label when available, otherwise use a simple busy state |

### A neighborhood guide worth saving

Lead with the bilingual neighborhood name and a useful fact. In the existing recorded Shibuya example, **Gohongi 五本木** has a 16-minute commute with no transfers. Let the score sit behind **Why it fits**.

Organize the detail view around a day. Morning shows the journey. The trip home shows errands. After dark shows measured late-night amenities. Sunday shows parks and dining. Leave gaps explicit where information is limited.

**Station stamp.** On a successful save, a small vermilion neighborhood stamp presses into the guide and settles in 250 ms. Keep the saved state readable as text. A collection of these stamps becomes the index of saved places. A later export could make a railway poster from a favorite area, omitting personal destinations, budgets and routines by default.

### Future chapter — From neighborhood to front door

Once listing tools are available, let someone ask *“Can you find a private room in a share house around here?”* The selected neighborhood remains visible while actual homes appear within it. Keep **Areas** and **Homes** available so the visitor can move back and forth.

- Show the listing source, last checked time, availability status and actual property imagery where available.
- Separate monthly rent, recurring fees and upfront costs. Keep unknown fees visible.
- For share houses, distinguish private rooms from shared rooms and describe shared facilities from listing evidence.
- If a listing disappears, preserve the person’s brief and offer to search again in the same area.

Keep this chapter out of the live demonstration until the Agent can retrieve those details. An area rent estimate cannot establish that a room is available.

## Motion and art direction

Use warm paper, railway ink and vermilion for decisions. Keep the existing day and night prints. Reserve large Japanese lettering for real place names. Let the illustrations carry atmosphere and give the working screens quieter surfaces, thin rules and aligned numerals.

| Interaction | Target timing | Treatment |
| --- | --- | --- |
| Press | 100–140 ms | Compress to 97%, release promptly |
| Station picker | 150–180 ms | Open from the selected word or field |
| Changed figure | 140–180 ms | Mask only the changed digits. Show the final value immediately to assistive technology |
| Map selection | 180–220 ms | Expand the pin into a station sign without moving the camera |
| Shortlist reorder | 220–280 ms | Preserve row identity and reverse cleanly when interrupted |
| Mobile sheet | 300–400 ms | Follow the finger, resist at boundaries, settle with little bounce |
| Train-window cut | About 700 ms | Play once on deliberate entry to the example |
| Sun and moon | 1,250 ms | Set behind the skyline, pause at twilight, then rise on the opposite side |

**Suggested tools.** Use the existing Motion dependency for shared elements, gestures and interruptible reordering. Use CSS for press states and masks, SVG for the street and route lines. Consider GSAP only if the train-window sequence needs a dedicated timeline. The design should still work with static art.

**Reduced motion and access.** Replace camera travel and moving scenery with instant state changes or short dissolves. Respect system motion preferences automatically. Make every map, drag and storefront action available through labeled controls. Keyboard actions respond immediately. Never block input while a sequence finishes.

## What to prototype first

Start with **one conversation, two shortlists and an Undo button**. Use the same recorded session before and after a preference change. Confirm that someone can explain what Matchi learned, why the result changed and how to reverse it. Then build the train-window entrance and the illustrated street around that interaction.

### Project references

- [Current product scope](../web/PRODUCT.md) and [visual identity](../web/DESIGN.md)
- [Landing page](../web/app/page.tsx) and [recorded Shibuya example](../web/app/components/landing/tokyo-localities.ts)
- [Agent tools](../api/src/agent/tools.ts), [recommendation actions](../api/src/agent/tool-engine.ts) and [reply checks](../api/src/agent/finalize-reply.ts)
