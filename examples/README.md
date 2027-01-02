# Example: a belt-driven turntable

A small machine with 44 parts: a base plate, a stepper motor on its bracket, a spindle on two ball bearings, two pulleys and a belt, a
round table on a hub, a controller board on four standoffs, and the screws. It was drawn for this repository and is under the same
[licence](../LICENSE).

| File | What it is |
|---|---|
| `make_example.py` | draws the turntable and writes `turntable.step`. No CAD program is needed |
| `turntable_rules.json` | the rules that turn the first plan into a finished manual |
| `turntable.de.json` | the texts of the finished manual in German |

Make the manual, in PowerShell and in the folder of the repository:

```powershell
.venv\Scripts\python examples\make_example.py
.venv\Scripts\python tools\new_manual.py turntable examples\turntable.step
node player\serve.mjs --data work\turntable
```

Then give it the rules and plan again. An open page takes the new plan over by itself:

```powershell
Copy-Item examples\turntable_rules.json work\turntable\review\rules.json
.venv\Scripts\python tools\plan_steps.py work\turntable
```

What each rule changes, and why, is in
[Review and rules](../docs/review-and-rules.md#the-turntable-finished-with-rules).

For the manual in German as well, see [Languages](../docs/languages.md#try-it):

```powershell
node tools\translate.mjs --data work\turntable --lang de --import examples\turntable.de.json --add
```
