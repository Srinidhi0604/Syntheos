# Working on one shared Syntheos

Everyone on the team reads and writes the same workspace. Searches, library,
research sessions, dossiers and benchmark runs live in one place, on the host
machine, and show up for everybody. Nothing is per-person, so there is nothing
to sync and nothing to merge.

## On your PC

1. Install [Tailscale](https://tailscale.com/download) and sign in to the
   team's shared Tailscale account. Ask whoever set it up for those details.
1. Open the URL the host prints, `https://<host>.<tailnet>.ts.net`.
1. Sign in with the details in `DEMO_CREDENTIALS.local.md`.

That is all. No Java, no Docker, no copy of this repository, and no need to be
on the same Wi-Fi: Tailscale works from any network.

Presenting? See the [demo script](team-demo-script.md).

## On the host machine

```bash
tools/team-serve.sh
```

It loads `.env`, starts the three services, publishes the app on the tailnet
and prints the URL. Keep the window open, the machine awake and the charger
in. When it stops, the app is gone for everyone.

Check the setup without starting anything:

```bash
tools/team-serve.sh --check
```

## What to expect

- **Everyone sees the same thing.** The workspace store is per-instance, not
  per-account, so even a teammate who registers their own email lands in the
  same library and the same reports.
- **Pages do not refresh each other.** Reload before you edit something a
  teammate has open. Two people saving the same Protein Lab project at once
  gives the second one a conflict.
- **One AI budget.** The provider keys live on the host, so everybody's
  searches, folds and benchmark runs draw on the same account. Java Agnes
  spend is capped at $20 a month.
- **Back it up.** The host holds the only copy: run `tools/backup-data.sh`
  before a demo.
