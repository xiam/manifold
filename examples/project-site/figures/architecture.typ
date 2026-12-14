// The parts of Kestrel and what each reads or writes: a fletcher node-edge
// diagram. Placed on manual/reference/storage.
#import "theme.typ": *
#import fletcher: diagram, node, edge
#show: figure-page

#diagram(
  node-stroke: ink-stroke,
  edge-stroke: ink-stroke,
  node-fill: palette.accent-soft,
  node-corner-radius: 3pt,
  spacing: (14mm, 9mm),
  node((0, 0), [`kestrel.toml`], name: <config>, fill: palette.paper),
  node((1, 0), [Scheduler], name: <sched>),
  node((2, 0), [Job runner], name: <runner>),
  node((2, 1), [Source directory], name: <source>, fill: palette.ok-soft),
  node((3, 0), [Destination], name: <dest>, fill: palette.ok-soft),
  node((3, 1), [`kestrel.lock`], name: <lock>, fill: palette.warn-soft),
  edge(<config>, <sched>, "-|>", [reads]),
  edge(<sched>, <runner>, "-|>", [starts]),
  edge(<source>, <runner>, "-|>", [read], label-side: right),
  edge(<runner>, <dest>, "-|>", [snapshot]),
  edge(<dest>, <lock>, "--", [holds]),
)
