# Timesheet Manager

Timesheet Manager is a Windows desktop app for recording and reviewing weekly Jira and Service Desk work. It stores entries locally, generates text reports, and can use a local or cloud AI provider for optional assistance.

## Features

- Record work by ticket, description, date, and duration
- View weekly totals, daily totals, and logged or unlogged time
- Group entries and reorder them within a day
- Copy entries between days or weeks
- Search entries across the current week or the full saved history
- Schedule tasks and create recurring entries
- Mark entries as starred or logged
- Create Todo and Notes items with reminders
- Restore entries from TXT or JSON backups
- Generate, preview, copy, download, or print TXT reports
- Review ticket, type, and weekly statistics
- Switch between dark and light themes
- Use local Ollama or Claude, OpenAI, and Gemini providers for optional AI features

## Installation

Download `Timesheet-Manager-Setup-*.exe` from the [latest release](https://github.com/veera-bharath/Timesheet-Manager/releases/latest).

The installer is not code-signed. Windows SmartScreen may show **Windows protected your PC**. Choose **More info**, then **Run anyway** if you trust this release.

## Run from source

Requires Node.js and npm.

```powershell
git clone https://github.com/veera-bharath/Timesheet-Manager.git
cd Timesheet-Manager
npm install
npm run dev
```

## Build

```powershell
npm run build   # Build the Electron application
npm run pack    # Build the application into an unpacked directory
npm run dist    # Create the Windows NSIS installer
npm start       # Preview a completed build
```

The installer is written to `dist/`.

## AI setup

AI features are optional and disabled until configured in **Settings**.

- **Ollama:** choose Local, set the Ollama URL, and select an installed model.
- **Claude:** add an Anthropic API key.
- **OpenAI:** add an OpenAI API key.
- **Gemini:** add a Google API key and select a model.

API keys are stored by the app's Electron configuration. Do not commit keys or personal timesheet data to the repository.

## Data

Timesheet data is stored through Electron store. Use **Settings > Backup / Restore** to export or restore your data.

## License

ISC
