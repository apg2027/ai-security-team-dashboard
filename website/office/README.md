# Interactive Scylax Office

The room, furniture, agent portrait meshes, pets and monitor graphics in `scene.js`
are extracted from `app/office.js`. The website copy excludes the application's
router, live-state adapter, mission polling, chat controls and authenticated APIs.
It uses curated example workflows supplied by `tour.js`.

`three.module.js` and `OrbitControls.js` are the same local vendor files used by
the application. Preserve their upstream MIT copyright notices.

The scene is loaded only when the visitor enters 3D. Guided mode follows a
completion-driven timeline; Explore supports pointer and keyboard agent selection.
SOC (Watch → Relay → Proof), PHP (Scout → Patch → Proof), Kanban and Missions
run inside the room. Kanban keeps the same two task cards as they change owner
and move through Ready, Working, Review and Verified. Missions keeps three linked
steps, with Atlas coordinating and receiving Proof's verified briefing.
`workflows.js` owns the in-world desk displays, active-agent work state, evidence
packets and verification results. Each case takes 27 seconds, with two explicit
handoffs and a final verified state that retains unresolved approvals or scan gaps.
Missions uses the final hold to deliver the verified briefing from Proof to Atlas.
The hero guide runs all six workflows entirely in the Office and loops after the
last chat reply. Each 27-second workflow holds its completed result for 1.5 seconds
before the next begins. The global pause/replay controls govern the full sequence;
manual workflow controls keep the visitor in the Office.
Explore allows camera navigation while an active case continues. Pause, replay
and step selection apply to the same scene and respect reduced-motion preferences.
Galaxy Brain adds source-linked logs, connects three records to INC-241 and sends
the shared case to Relay and Proof. Agent chat shows a scripted question from the
visitor and replies from Watch, Relay, Proof and Atlas with avatar portraits.
The same timed content appears on desk displays and in accessible lists below
the scene. Both examples are explicitly illustrative and send no messages.
The parent tour pauses rendering offscreen and uses the existing film on WebGL,
module loading or graphics-context failure. The film can also be chosen manually.

To refresh the architectural scene, port the corresponding changes from
`app/office.js` while retaining the website lifecycle seams (`__officeTick`,
`__officeSuspended`, `__officePaused`, `initShowcaseOffice`, `disposeShowcaseOffice`).
Keep the first-frame readiness hook (`__officeDidRender`) and the website pin
positioning and accessibility changes when refreshing the scene.

The shared task-state model drives both the 3D board and the accessible task list.
Its tests cover stable task IDs, ownership, staged verification and replay:
`rtk proxy node --test website/tests/office-work-items.test.mjs`.
