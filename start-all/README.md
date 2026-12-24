# Start All

One desktop shortcut that starts every app in a list and opens each one when it is ready. For Windows, with Node 22.19 or newer. There is nothing to install.

## Set it up

1. Copy `apps.example.json` to a folder of your own, outside this repository. It holds your folder paths, so keep it private.
2. Put your apps in it.
3. Make the shortcut:

```powershell
powershell -ExecutionPolicy Bypass -File make-shortcut.ps1 -List C:\my-apps\apps.json -Name "Start All"
```

Or run it without a shortcut: `node start-all.mjs C:\my-apps\apps.json`

## What it does

- Starts the apps one after another, in the order of the list.
- Opens an app that is already on. It never starts a second copy.
- Leaves another program alone if it is using an app's address, and tells you.
- Carries on with the next app if one does not start. Each app's messages are in a `logs` folder beside your list.
- Closing the window stops the servers it started. Apps that were already on, window programs, and apps that a start script leaves running stay on.

## The list

| Field | What it is |
|---|---|
| `name` | What the window calls it |
| `start` | The program, then its arguments |
| `folder` | The folder to start it in. Optional |
| `url` | Its address. Only this computer is allowed |
| `expect` | Text that only this app answers with |
| `check` | Another path to ask, such as `/status`. Optional |
| `open` | `false` for an app with no page to look at. Optional |
| `wait` | Seconds to wait for it. 60 if left out |
| `process` | For a program with its own window: its file name, such as `App.exe`. Use this in place of `url` and `expect` |

The list decides which programs run, so only use a list you trust.

## Check it

`node --test start-all.test.mjs`
