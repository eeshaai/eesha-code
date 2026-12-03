# Phase 2 · 6. Machines: run a command block on another computer

Status: built, behind the `phase2` feature flag. Not committed. Not yet tried on a real Vagrant box or a real Windows machine over SSH.

With the `phase2` flag off:

1. Settings has no Machines section, and the Run list of a command block shows only this computer's shells.
2. The server refuses a run on a machine and Test, and the reason names the flag.
3. Machines written in `~/.eesha/settings.json` stay there. A workspace that hides some keeps that list when it is saved.

## 1. What it is

1. A machine is another computer a command block can run on: a Vagrant box, a server you reach by SSH, a Docker container, a Windows server.
2. It shows in the Run list of every command block, after this computer's shells. You pick it there and press Run. What the command prints shows in the block, as it does for a local shell.
3. The AI does not run anything on a machine. It only writes command blocks. You choose where each one runs. So there is no permission card for machines.
4. Hooks, plan commands, worktree setup and background jobs still run on this computer only.

## 2. How to add one

1. In Settings › Machines, press Add a machine. Under Start from, pick SSH to Windows, SSH to Linux, Vagrant box or Docker container: it fills the shell, the command and the arguments. Put your host or container in place of HOST or CONTAINER, give it a name, and set the folders only if needed. Add writes it to settings.json and runs Test on it once. The window does not add a machine until a shell is picked.
   1. Edit opens the same window for a machine that is there. Save puts it back in the same place in settings.json, so the Run list keeps its order. It may get a new name.
   2. Test runs again on any machine. What it found shows under that machine: the machine's answer in green, or "Not reached" in red with what came back.
2. Or write it by hand in `~/.eesha/settings.json`:

```json
{
  "machines": {
    "Vagrant box": { "command": "vagrant", "args": ["ssh", "--no-tty", "-c", "bash -s"], "folder": "/vagrant", "hostFolder": "C:\\work\\box" },
    "devbox": { "command": "ssh", "args": ["devbox", "bash", "-s"] },
    "web container": { "command": "docker", "args": ["exec", "-i", "web", "sh", "-s"] },
    "qmdev": {
      "command": "ssh",
      "args": ["-o", "BatchMode=yes", "qmdev", "powershell", "-NoProfile", "-NonInteractive", "-Command", "-"],
      "shell": "powershell",
      "folder": "D:\\deploy"
    }
  }
}
```

3. The command is a program on this computer that opens a shell on the machine and reads what to run from its input.
4. `shell` says what that shell speaks:
   1. `sh` (the default) for a Linux or macOS machine. The program opens `sh` or `bash` there: `bash -s`, `sh -s`.
   2. `powershell` for a Windows machine. The program opens `powershell -NoProfile -NonInteractive -Command -` there (or `pwsh` with the same arguments). The machine needs Windows' OpenSSH server.
5. It must not ask for a password. Use an SSH key. `-o BatchMode=yes` makes `ssh` fail at once when the key does not work, instead of waiting for a password nobody can type.
6. It must not open a terminal on the machine. A terminal would echo the script back and never see where it ends. Vagrant needs `--no-tty`. Docker needs `-i` without `-t`. Plain `ssh host command` opens none.
7. `folder` is the folder on the machine the command block runs in: a full path in the machine's own form, `/srv/app` for sh, `D:\deploy` or `\\server\share` for powershell. With no folder, it runs in the folder the login starts in there (for SSH, the home folder).
8. `hostFolder` is where the program starts on this computer. Vagrant needs the folder with the Vagrantfile. With no host folder, it starts in your home folder. "Host" means this computer, the one Eesha Code runs on.
9. Test shows the machine's name, the user and the folder the command runs in, as the machine says them. It gives up after 60 seconds.
   1. sh: `echo "Reached $(uname -n) as $(id -un) in $(pwd)"`.
   2. powershell: `Write-Output "Reached $env:COMPUTERNAME as $env:USERNAME in $((Get-Location).Path)"`.

## 3. Rules

1. Machines live only in `~/.eesha/settings.json`. A workspace's `.eesha/settings.json` that sets `machines` is an error, the same as hooks. A machine runs a program on this computer, so a file that comes with a clone may not add one.
2. A name is 1 to 40 characters on one line. Two names may not differ only in letter case.
3. Each workspace can hide machines it does not use: Edit workspace › Machines. With none hidden, it shows all of them. A hidden name that is no longer in settings.json hides nothing. A machine renamed with Edit stays hidden: each workspace that hid it gets the new name.
4. A machine is never picked for you. A machine you pick holds for that block only: the next block starts on a shell of this computer, as before.
5. Run as admin is for this computer's shells only. It is hidden when a machine is picked.
6. A run on a machine has no folder picker. The command runs in the machine's `folder`, or in the login's start folder when it has none. Put a `cd` in the block if one block needs another.
7. When the machine's `folder` is not there, the command does not run. The block shows "The folder D:\deploy is not on qmdev. Check the machine's folder in settings.json." and exit code 1.

## 4. What Eesha Code sends to a sh machine

The command block's text goes to the program's input inside a small wrapper script:

0. With a `folder`, the shell moves into it first. When it is not there, the shell says so and ends with code 1.
1. The block's text is saved to `/tmp/eesha-run-<number>.sh` on the machine, readable only by you. Windows line ends become Unix ones.
2. That file runs in its own process group when the machine has `setsid`, with its input closed. So a command that waits for input gets end-of-input at once instead of eating the rest of the wrapper.
3. A small watcher waits for the input from this computer to close. When it closes, the watcher ends the run's process group.
4. When the run ends, the file is deleted, and the program ends with the block's exit code. The block shows that code.
5. Everything after the saved text sits in one `{ }` block. GNU bash reads its input one byte at a time, so without it the watcher would read the wrapper's last lines and bash would hang.

Checked on GNU bash and dash (Debian), busybox sh, and Git Bash on Windows.

## 5. What Eesha Code sends to a powershell machine

1. One line of plain text. PowerShell reads `-Command -` input one line at a time, the way a console does, so a block of many lines sent as it is could be cut where a line looks complete.
2. The block's text, the folder and the message go in that line as base64 of their UTF-8. So the machine's code page cannot change them, and no quote in them can end a string.
3. With a `folder` that is not there, it says so and ends with code 1.
4. The block's text is saved to `eesha-run-<number>.ps1` in your temp folder on the machine, with the same lines a PowerShell of this computer gets: UTF-8 output, no progress bars, and the last program's exit code as the block's.
5. That file runs in a PowerShell of its own (the same program as the one the command opened), in the folder, with its input closed. So a command that asks for input gets no answer instead of hanging. What it prints goes straight back.
6. Meanwhile the first PowerShell reads its input from this computer. When it closes, it ends the block's PowerShell and everything that started (`taskkill /T`).
7. When the run ends, the file is deleted, and the program ends with the block's exit code.

Checked on Windows PowerShell 5.1 on this computer, started straight and through `cmd` the way Windows' SSH server starts a command: many lines, quotes, a here-string, text that is not ASCII, exit codes, a command that asks for input, the folder, a missing folder, and Stop (a program the block started was ended too).

## 6. Stop

1. Stop closes the program's input, then ends the program on this computer and everything it started.
2. On the machine, the closed input wakes the watcher, which ends the command and everything it started.
3. The block shows "Stopped" at once. It does not wait for the machine.

## 7. Limits

1. **No `setsid` on a sh machine** (macOS, Git Bash): Stop ends the script's own shell, but a program it started can keep running there.
2. **Not tried on a real machine yet.** Neither a Vagrant box (`vagrant` was not installed where this was built) nor a Windows machine over SSH (none could be reached from there). Press Test first.
3. **A sh machine needs** `sh` or `bash` and a `/tmp` you can write to. **A powershell machine needs** Windows' OpenSSH server (or another program that runs `powershell -Command -` there).
4. **A command that needs a terminal** (`sudo` asking for a password, `top`, an editor, `Read-Host`) will not work. Use `sudo -n`, or set up sudo without a password for the commands you run.
5. **After a normal end,** the sh watcher's `cat` stays until the connection closes, which happens straight away.
6. **A program the block leaves running that still writes to the block's output** keeps the connection open, so the block does not end until that program ends: `Start-Process -NoNewWindow` on Windows, `cmd &` without redirecting its output on sh. `Start-Process` without `-NoNewWindow` (checked), or `nohup cmd >/dev/null 2>&1 &` on sh, lets the block end at once.

## 8. Where the code is

| What | Where |
|---|---|
| Reading and checking `machines` in settings.json | `src/core/machines/machines.ts` |
| The wrapper scripts (sh and PowerShell), the run and Stop | `machineScript` and `CommandRuns.startOn` in `src/server/commands.ts` |
| The machines a workspace offers, and Test | `src/server/machines.ts` |
| Add, Edit and Remove on the settings page | `addMachine`, `editMachine`, `removeMachine` in `src/server/settingsPage.ts` |
| A workspace's hidden machines, and a rename | `checkHiddenMachines`, `renameHiddenMachine` in `src/server/workspaces.ts` |
| The Run list | `src/web/CommandBlock.tsx` |
| Settings › Machines | `src/web/MachinesSettings.tsx` |
| Edit workspace › Machines | `src/web/WorkspaceDialog.tsx` |

`machines` is in `resources/schemas/settings.schema.json`, so an editor that knows the schema checks it as you type, including that `folder` starts the way the machine's shell needs. The schema cannot check that `hostFolder` is a full path, that `folder` has no line break, or that two names differ in more than letter case; Eesha Code checks all three when it reads the file.
