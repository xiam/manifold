---
title: Quick start
description: Install Kestrel, write a first schedule, and take a snapshot in five minutes.
updatedDate: 2026-10-01
related:
  - /manual/getting-started/configuring/#schedules
  - /examples/nightly-backup/
  - ../../manual/getting-started/installing/
---

Kestrel is one command and one configuration file. This guide gets both in
place and takes a first snapshot.

## Install

Kestrel needs Node 22 or newer.

```sh
pnpm add --global kestrel-backup
kestrel --version
```

## Write a schedule

Create `kestrel.toml` in your home directory:

```toml
[[job]]
name = "documents"
source = "~/Documents"
destination = "/mnt/backup/documents"
schedule = "daily at 02:00"
```

## Take a snapshot now

```sh
kestrel run documents
```

Kestrel prints the snapshot name and how many files it copied. From now on it
runs the job on its schedule.
