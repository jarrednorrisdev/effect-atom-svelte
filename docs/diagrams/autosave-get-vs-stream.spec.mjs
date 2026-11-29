// The autosave example on /effect-code ("Following an atom as a stream"): the same typing with an
// atom that reads the draft with get, and one that follows it with get.stream.
// Scenario: apps/demo/src/routes/effect-code/autosave.ts and autosave.svelte (600 ms debounce, a
// 1.5 second Drafts.save). The order of events was checked with the example itself and with a
// script in the registry: with get, a change interrupts the save in progress; with the stream,
// the save finishes and the drafts typed meanwhile collapse into the latest one.
//
// Build: node .claude/skills/explainer-diagram/scripts/build.mjs \
//   docs/diagrams/autosave-get-vs-stream.spec.mjs \
//   apps/demo/static/diagrams/autosave-get-vs-stream.html --glossary docs/diagrams/glossary.mjs

const screen = (v, badge, tone, live = false) => ({ v, badge, tone, live });

export default {
  meta: {
    title: "An autosave that reads the draft with get, or follows it as a stream",
    subtitle:
      'The same typing, step by step, with each version of the autosave on <a href="https://atom.jarrednorris.dev/effect-code#following-an-atom-as-a-stream">Atoms in Effect code</a>.',
    kicker: "Autosave · one pause, more typing, two saves",
    stripLabel: "What the note's status line says",
    beforeLabel: "With get",
    afterLabel: "With get.stream",
    verdict: {
      before: { tone: "bad", text: "the save of “hel” was cut off" },
      after: { tone: "ok", text: "“hel”, then “hello”, both saved" },
    },
  },

  primer: {
    title: "Before you start: the app, and the pieces involved",
    intro: [
      "Picture a notes app. The user types into a text box, and the app saves the note on its own whenever they stop typing for a moment, so there is no Save button. Under the box, a status line says <em>Saving “…”</em> while a save is on its way and <em>Saved “…”</em> once the server has it.",
      "Saving takes a while: here, 1.5 seconds, as a slow request would. So the user often starts typing again while a save is still going. That is the moment this diagram is about.",
      "The text box writes to an atom, <code>draftAtom</code>. A second atom does the saving: it waits for a pause of 600 milliseconds, then calls <code>Drafts.save</code>, a service that sends the note to the server. That second atom can be written two ways. <b>With get</b>, it reads the draft with <code>get</code>, and runs again on every change. <b>With get.stream</b>, it follows the draft as a stream, and runs once.",
    ],
    terms: [
      ["atom", "Here, <code>draftAtom</code> holds the note's text."],
      ["service", "Here, <code>Drafts</code>, whose <code>save</code> sends a note to the server."],
      ["runtime", "Here it provides <code>Drafts</code> to the autosave atom."],
      ["result", "The autosave atom's value: here, <code>saving</code> or <code>saved</code> and the text."],
      "get",
      ["fiber", "Here, the run of the autosave atom that is saving."],
      ["stream", "Each save here is a stream of two items: <code>saving</code>, then <code>saved</code>."],
      "getStream",
      "streamDebounce",
      "streamFlatMap",
    ],
  },

  lanes: [
    { id: "B", label: "Browser · the page and its atoms", phase: "Browser" },
    { id: "S", label: "Server · the save requests", phase: "Server" },
  ],

  boxes: [
    { id: "screen", lane: "B", kind: "screen", label: "the text box and its status line" },
    { id: "draft", lane: "B", kind: "store", label: "draftAtom", row: "value" },
    { id: "held", lane: "B", kind: "data", label: "Stream.debounce · the draft it keeps for later", text: "" },
    { id: "run", lane: "B", kind: "data", label: "the autosave atom · what its run is doing", text: "" },
    { id: "request", lane: "S", kind: "data", label: "Drafts.save · the request in flight", text: "" },
    { id: "stored", lane: "S", kind: "store", label: "the server's copy of the note", row: "note" },
  ],

  files: {
    component: {
      name: "autosave.svelte · simplified",
      lines: [
        "const draft = useAtom(draftAtom);",
        "const saved = useAtomValue(autosaveAtom);",
        "",
        "<textarea bind:value={draft.current} />",
        "{#if AsyncResult.isSuccess(saved.current)}",
        "  {@const { status, text } =",
        "    saved.current.value}",
        "  <p>{status}: “{text}”</p>",
        "{/if}",
      ],
    },
    withGet: {
      name: "autosave.ts · with get",
      lines: [
        "// Runs again on every change of draftAtom.",
        "const autosaveWithGetAtom = runtime.atom(",
        "  (get) => {",
        "    const text = get(draftAtom);",
        "    return Stream.fromEffect(",
        "      Effect.sleep(\"600 millis\")",
        "    ).pipe(Stream.flatMap(() => save(text)));",
        "  }",
        ");",
        "",
        "// \"saving\", then \"saved\" once the save is done",
        "const save = (text) =>",
        "  Stream.concat(",
        "    Stream.succeed({ status: \"saving\", text }),",
        "    Stream.fromEffect(",
        "      Drafts.use((d) => d.save(text)).pipe(",
        "        Effect.as({ status: \"saved\", text })",
        "      )",
        "    )",
        "  );",
      ],
    },
    withStream: {
      name: "autosave.ts · with get.stream",
      lines: [
        "// Runs once, and follows draftAtom.",
        "const autosaveAtom = runtime.atom((get) =>",
        "  get.stream(draftAtom, {",
        "    withoutInitialValue: true,",
        "  }).pipe(",
        "    Stream.debounce(\"600 millis\"),",
        "    Stream.flatMap(save)",
        "  )",
        ");",
        "",
        "// \"saving\", then \"saved\" once the save is done",
        "const save = (text) =>",
        "  Stream.concat(",
        "    Stream.succeed({ status: \"saving\", text }),",
        "    Stream.fromEffect(",
        "      Drafts.use((d) => d.save(text)).pipe(",
        "        Effect.as({ status: \"saved\", text })",
        "      )",
        "    )",
        "  );",
      ],
    },
  },

  steps: {
    shared: [
      {
        side: "B", file: "component", hl: [0, 3], active: ["screen", "draft"], frame: "nothing saved yet",
        set: {
          screen: screen("hel", "nothing saved yet"),
          draft: "“hel”",
          held: null,
          run: "waiting for a pause in typing",
          request: "none",
          stored: "—",
        },
        title: "The user types “hel” into the note",
        body: [
          "The text box is bound to {{atom|draftAtom}} through <code>useAtom</code>, so each key press writes the atom: “h”, “he”, “hel”.",
          "The autosave atom has seen the change and is waiting for a pause of 600 milliseconds before it saves. Nothing has gone to the server yet.",
        ],
        note: "Both versions behave the same while the user types without stopping.",
      },
    ],
    before: [
      {
        side: "B", file: "withGet", hl: [3, 4, 5, 6, 13, 15], active: ["run", "request", "screen"], frame: "Saving “hel”",
        set: {
          screen: screen("hel", "Saving “hel”", undefined, true),
          run: "saving “hel”",
          request: "save “hel” · 1.5 s",
        },
        title: "The user pauses: the save of “hel” starts",
        body: [
          "Each key press ran the atom's function again, because the function reads the draft with {{get}}, which makes <code>draftAtom</code> a parent. Each run starts with a 600 millisecond sleep, and the key press after it interrupted that sleep.",
          "The run started by the last key, “hel”, sleeps for the whole 600 milliseconds. Then it calls {{service|Drafts.save}} through <code>save(text)</code>, which first emits <code>saving</code>: the status line reads <em>Saving “hel”</em>.",
        ],
        note: "The request for “hel” is on its way and takes 1.5 seconds.",
      },
      {
        side: "B", file: "component", hl: [3], active: ["screen", "draft"], frame: "Saving “hel”",
        set: {
          screen: screen("hello", "Saving “hel”", undefined, true),
          draft: "“hello”",
        },
        title: "Half a second into the save, the user types “lo”",
        body: [
          "The text box writes “hell”, then “hello”, to <code>draftAtom</code>. The status line still says <em>Saving “hel”</em>: the request has not answered yet.",
        ],
        note: "draftAtom changed while its value was being saved.",
      },
      {
        side: "B", file: "withGet", hl: [1, 2, 3], active: ["run", "request", "stored"], frame: "Saving “hel”", bad: true,
        set: {
          run: { text: "run for “hel” interrupted", tone: "bad" },
          request: { text: "save “hel” · cut off", tone: "bad" },
          stored: { v: "unknown", tone: "bad" },
        },
        title: "The atom runs again, and the save of “hel” is interrupted",
        body: [
          "<code>draftAtom</code> is a parent of the autosave atom, so its change makes the registry run the atom's function again. Before the new run starts, the registry interrupts the old run's {{fiber}}, with the save inside it.",
          "The request had already gone out. Interrupting the fiber stops the browser waiting for the answer, but the server may or may not have received the note. The page can't tell which.",
        ],
        note: "The save of “hel” never finishes from the page's side.",
      },
      {
        side: "B", file: "withGet", hl: [3, 4, 5, 6], active: ["run", "request", "screen"], frame: "Saving “hello”",
        set: {
          screen: screen("hello", "Saving “hello”", undefined, true),
          run: "saving “hello”",
          request: "save “hello” · 1.5 s",
        },
        title: "The new run waits 600 milliseconds, then saves “hello”",
        body: [
          "The new run read “hello” with <code>get</code>. The user has stopped, so its sleep runs out and it sends “hello”: the status line reads <em>Saving “hello”</em>.",
          "Had the user kept typing in bursts shorter than the save, each burst would have cut off the save before it, and none would finish until they stopped for 2.1 seconds.",
        ],
        note: "Only a long pause lets a save finish.",
      },
      {
        side: "S", file: "withGet", hl: [15, 16], active: ["request", "stored", "screen", "run"], frame: "Saved “hello”",
        set: {
          screen: screen("hello", "Saved “hello”", "ok"),
          run: "done: the run has ended",
          request: "none",
          stored: { v: "“hello”", tone: "ok" },
        },
        title: "The save of “hello” finishes",
        body: [
          "The server answers, <code>save</code> emits <code>saved</code>, and the status line reads <em>Saved “hello”</em>. The run's stream has ended, so the atom's {{result|result}} is a <code>Success</code> that is no longer <code>waiting</code>.",
          "The note ends up saved, but one save was cut off on the way, and the page never learned whether it reached the server.",
        ],
        note: "Two saves started, one finished.",
      },
    ],
    after: [
      {
        side: "B", file: "withStream", hl: [2, 5, 6, 13, 15], active: ["run", "request", "screen"], frame: "Saving “hel”",
        set: {
          screen: screen("hel", "Saving “hel”", undefined, true),
          run: "saving “hel”",
          request: "save “hel” · 1.5 s",
        },
        title: "The user pauses: the save of “hel” starts",
        body: [
          "The atom's function ran once, when the page first read it. It follows the draft with {{getStream|get.stream}}, so each key press arrived as an item of a {{stream}}, not as a reason to run again.",
          "{{streamDebounce|Stream.debounce}} let the items through only after 600 quiet milliseconds: just “hel”. {{streamFlatMap|Stream.flatMap}} turned it into <code>save(\"hel\")</code>, which emits <code>saving</code> and calls {{service|Drafts.save}}.",
        ],
        note: "The request for “hel” is on its way and takes 1.5 seconds.",
      },
      {
        side: "B", file: "withStream", hl: [2, 5], active: ["screen", "draft", "held"], frame: "Saving “hel”",
        set: {
          screen: screen("hello", "Saving “hel”", undefined, true),
          draft: "“hello”",
          held: "“hello”",
        },
        title: "Half a second into the save, the user types “lo”",
        body: [
          "The text box writes “hell”, then “hello”, to <code>draftAtom</code>. Each change arrives as a new item of the stream. Nothing runs again: the atom's function ran once, and is still running.",
          "<code>Stream.flatMap</code> is busy with the save of “hel”, so it asks for no new item yet. <code>Stream.debounce</code> keeps the latest one, “hello”, for when it does: “hell” was replaced.",
        ],
        note: "The change waits for the save in progress, instead of cutting it off.",
      },
      {
        side: "S", file: "withStream", hl: [15, 16], active: ["request", "stored", "screen"], frame: "Saved “hel”",
        set: {
          screen: screen("hello", "Saved “hel”", "ok"),
          run: "saved “hel”, asking for the next item",
          request: "none",
          stored: { v: "“hel”", tone: "ok" },
        },
        title: "The save of “hel” finishes",
        body: [
          "The server answers. <code>save</code> emits <code>saved</code>, so the status line reads <em>Saved “hel”</em>, and the inner stream ends.",
          "The atom's {{result|result}} is a <code>Success</code> that stays <code>waiting</code>: the outer stream runs for as long as the atom is read. That is why the example shows progress from the items, not from <code>waiting</code>.",
        ],
        note: "The server has “hel”, and the page knows it.",
      },
      {
        side: "B", file: "withStream", hl: [5, 6, 13], active: ["held", "run", "request", "screen"], frame: "Saving “hello”",
        set: {
          screen: screen("hello", "Saving “hello”", undefined, true),
          held: "none: “hello” went to the save",
          run: "saving “hello”",
          request: "save “hello” · 1.5 s",
        },
        title: "<code>Stream.flatMap</code> asks for the next item: the save of “hello” starts",
        body: [
          "With the first save done, <code>Stream.flatMap</code> asks for another item. The debounce waits its 600 milliseconds again, then hands over the draft it kept, “hello”. The status line reads <em>Saving “hello”</em>.",
        ],
        note: "The drafts typed during a save collapse into one save of the latest.",
      },
      {
        side: "S", file: "withStream", hl: [15, 16], active: ["request", "stored", "screen", "run"], frame: "Saved “hello”",
        set: {
          screen: screen("hello", "Saved “hello”", "ok"),
          run: "saved “hello”, asking for the next item",
          request: "none",
          stored: { v: "“hello”", tone: "ok" },
        },
        title: "The save of “hello” finishes",
        body: [
          "The status line reads <em>Saved “hello”</em>. Both saves reached the server, one after the other, and the stream waits for the next change.",
        ],
        note: "Two saves started, two finished.",
      },
    ],
  },
};
