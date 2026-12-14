// Why the newest snapshot always survives: a cetz Euler diagram with
// formulas. Placed on manual/getting-started/configuring.
#import "theme.typ": *
#show: figure-page

#cetz.canvas({
  import cetz.draw: *
  set-style(stroke: ink-stroke)
  // S: every snapshot in the destination. K: the ones `keep` keeps.
  // N: the newest. N lies inside K for every keep >= 1.
  rect((0, 0), (11, 5.6), radius: 0.25, fill: palette.paper)
  circle((6.9, 2.6), radius: (3.7, 2.3), fill: palette.accent-soft)
  circle((8.95, 2.6), radius: 1.25, fill: palette.ok-soft)
  content((0.35, 5.25), anchor: "north-west", [$S$: all $n$ snapshots])
  content((0.35, 4.35), anchor: "north-west", [deleted: $n - abs(K)$])
  content((5.15, 2.6), [$K$: kept \ $abs(K) = min(n, "keep")$])
  content((8.95, 2.6), [$N$: newest])
  content((5.5, -0.55), [$N subset.eq K subset.eq S$ #h(0.4em) for every $"keep" >= 1$])
})
