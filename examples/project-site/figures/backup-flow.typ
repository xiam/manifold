// How one Kestrel job runs, as a flow chart: a fletcher diagram
// authored in Typst.
// Placed on manual/getting-started/configuring.
#import "theme.typ": *
#import fletcher: diagram, node, edge
#import fletcher.shapes: diamond, pill
#show: figure-page

#diagram(
  node-stroke: ink-stroke,
  edge-stroke: ink-stroke,
  node-fill: palette.accent-soft,
  node-corner-radius: 3pt,
  spacing: (12mm, 8mm),
  node((1, 0), [Schedule], name: <schedule>, shape: pill, fill: palette.paper),
  node((0, 1), [Source directory], name: <source>, fill: palette.ok-soft),
  node((1, 1), [Run the job], name: <job>),
  node((1, 2), [Destination], name: <dest>, fill: palette.ok-soft),
  node((1, 3), [More than `keep`?], name: <count>, shape: diamond, fill: palette.warn-soft),
  node((2, 3), [Delete the oldest snapshot], name: <prune>),
  node((1, 4), [Done], name: <done>, shape: pill, fill: palette.paper),
  edge(<schedule>, <job>, "-|>"),
  edge(<source>, <job>, "-|>", [read]),
  edge(<job>, <dest>, "-|>", [write a snapshot]),
  edge(<dest>, <count>, "-|>"),
  edge(<count>, <prune>, "-|>", [yes]),
  edge(<count>, <done>, "-|>", [no]),
  edge(<prune>, <done>, "-|>", corner: right),
)
