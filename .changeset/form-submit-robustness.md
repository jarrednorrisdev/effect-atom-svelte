---
"effect-atom-svelte": patch
---

A form's submit always settles now. When the `RegistryProvider` holding the form is destroyed mid-submit (a dialog with its own provider, closed while it saves), `submit()` resolves as interrupted instead of rejecting with "registry is disposed", or hanging forever when an async check was still running; `validate()` resolves `false` there too. A `payload`, `mapError` or `Atom.fn` that throws ends the submit as a defect in `submitResult`, rather than leaving `submitting` true for good. And `useAtomSet`'s `promiseExit` mode resolves with `Exit.die` when the `Atom.fn` throws before returning its Effect, instead of rejecting.
