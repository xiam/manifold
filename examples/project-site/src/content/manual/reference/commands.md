---
title: Command reference
description: Every kestrel command and its options.
---

## kestrel run

`kestrel run <job>` takes a snapshot of one job immediately.

## kestrel list

`kestrel list <job>` prints the job's snapshots, newest first.

## kestrel doctor

`kestrel doctor` checks the configuration file and every destination. For the
set $J$ of configured jobs it requires every $j \in J$ to keep at least one
snapshot:

$$
\forall j \in J : \; k_{j} \geq 1
$$

It refuses a destination with less free space $F_{d}$ than the jobs written to
it need, $F_{d} < \sum_{j \in J_{d}} k_{j} \, s_{j}$.

It reports a monthly cost estimate as plain text, such as $4 per month.

An escaped pair stays text too: \$4 and \$8.

`kestrel doctor --root $KESTREL_HOME` checks another configuration directory.
