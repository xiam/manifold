// How many snapshots `keep = 7` holds over the first two weeks: a cetz-plot
// chart. Placed on manual/reference/storage.
#import "theme.typ": *
#import cetz-plot: plot
#show: figure-page

#cetz.canvas({
  import cetz.draw: *
  set-style(stroke: ink-stroke, axes: (stroke: ink-stroke, tick: (stroke: ink-stroke)), legend: (stroke: thin-stroke))
  plot.plot(
    size: (9, 4.5),
    x-label: [Days since the first run],
    y-label: [Snapshots kept],
    x-tick-step: 2,
    y-tick-step: 2,
    y-min: 0, y-max: 8,
    x-min: 0, x-max: 14,
    axis-style: "scientific",
    legend: "inner-south-east",
    {
      plot.add(
        range(0, 15).map(d => (d, calc.min(d + 1, 7))),
        mark: "o", mark-size: .12,
        style: (stroke: stroke-weight + palette.accent),
        mark-style: (fill: palette.accent, stroke: none),
        label: [`keep = 7`],
      )
      plot.add-hline(7, style: (stroke: (paint: palette.warn, thickness: thin-weight, dash: "dashed")))
    },
  )
})
