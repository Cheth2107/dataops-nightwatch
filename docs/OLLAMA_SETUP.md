# Run NightWatch with local Qwen

Install [Ollama for Windows](https://docs.ollama.com/windows). The
[`qwen2.5:7b` model](https://ollama.com/library/qwen2.5:7b) downloads about 4.7 GB.
NightWatch sends its Omega requests to the local Ollama server. This setup
requires no OpenAI API key or credits. Review the separate
[Tirion configuration](REMEDIATION.md) if you also plan to enable remediation.

With the standard Ollama app running, use PowerShell to download and list the
model:

```powershell
ollama pull qwen2.5:7b
ollama list
```

Set these entries in the project's ignored `.env` file:

```dotenv
OMEGA_MODEL=ollama:qwen2.5:7b
OLLAMA_HOST=http://127.0.0.1:11434
```

## Store the model on D:

If you want a separate server and model cache on D:, run this from the
NightWatch checkout. The separate port lets the standard Ollama app keep using
port 11434. Keep the PowerShell window open while using the server.

```powershell
$env:OLLAMA_MODELS = Join-Path (Get-Location) '.ollama\models'
$env:OLLAMA_HOST = '127.0.0.1:11435'
& "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe" serve
```

Run the pull in a second PowerShell window with the same port:

```powershell
$env:OLLAMA_HOST = '127.0.0.1:11435'
& "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe" pull qwen2.5:7b
```

Set `OLLAMA_HOST=http://127.0.0.1:11435` in `.env` for this setup. To check it
after a reboot, run the request below. If the server is offline, start it
again. Ollama reuses the model already on D:.

```powershell
Invoke-RestMethod http://127.0.0.1:11435/api/tags |
  Select-Object -ExpandProperty models |
  Select-Object name, size
```

## Verify a short run

From a fresh PowerShell window in the checkout, use a new SQLite file for
each check:

```powershell
$demoDatabase = "runs/ollama-demo-$((Get-Date).ToString('yyyyMMdd-HHmmss')).sqlite"
New-Item -ItemType Directory -Path runs -Force | Out-Null
npm run omega:demo -- live $demoDatabase 1000 1
npm run report -- --db $demoDatabase
npm run recovery:demo
```

Check the report for decisions from all five specialists. The recovery command
writes a separate `recovery-evidence.json` with the model, the checkpoint before
the stop, and the decisions after resume.

## Run a 30-minute trial

```powershell
npm run nightshift -- --trial --interval-minutes 10
```

The runner uses the local model for 30 real minutes and writes its evidence and
morning report to the printed `runs/live-trial-…` folder. Trial mode disables
Tirion proposals, GitHub draft publishing, and SonarQube collection. Use the
[overnight instructions](OVERNIGHT_RUN.md) for the qualifying shift.
