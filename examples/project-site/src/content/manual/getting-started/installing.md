---
title: Installing Kestrel
description: Supported platforms, the install command, and how to check the install.
related:
  - /guides/quick-start/#install
---

Kestrel is distributed as an npm package and runs anywhere Node 22 runs.

## Requirements

- Node 22 or newer.
- Write access to every backup destination.

## Install the command

```sh
pnpm add --global kestrel-backup
```

## Check the install

```sh
kestrel doctor
```

`kestrel doctor` reads your configuration file and reports each job it found.

A healthy install lists every job and says whether its destination is
writable:

![Output of kestrel doctor: two jobs found, and both destinations are writable](./images/doctor-output.png)

![](./images/rule.svg)

## Where snapshots go

Each run writes one directory to the job's destination, named after the time
it started. The lock file stops two runs of one job from overlapping:

![A destination directory that holds one directory per snapshot, oldest first, and a kestrel.lock file](./images/snapshot-layout.svg)

![](./images/rule.svg)
