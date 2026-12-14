---
title: Nightly backup
description: A complete kestrel.toml that backs up two directories every night and keeps a week of snapshots.
related:
  - /manual/getting-started/configuring/#retention
  - /downloads/kestrel.example.toml
---

This example backs up documents and photos every night, and keeps the seven
newest snapshots of each.

## The configuration

Download the sample configuration below, save it as `kestrel.toml`, and edit
the paths.

```toml
[[job]]
name = "documents"
source = "~/Documents"
destination = "/mnt/backup/documents"
schedule = "daily at 02:00"
keep = 7
```

## Check it

```sh
kestrel doctor
kestrel run documents
```
