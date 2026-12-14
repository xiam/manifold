// The states one Kestrel job run passes through: a state machine laid out
// by Graphviz (diagraph), with labels typeset by Typst.
// Placed on manual/getting-started/configuring.
#import "theme.typ": *
#show: figure-page

// The colours and line weights come from the theme (dot-defaults); only the
// layout is written here.
#diagraph.render(
  "digraph { rankdir=LR bgcolor=\"transparent\" " + dot-defaults + "
    node [shape=circle, fixedsize=true, width=0.95]
    edge [arrowsize=0.7]
    idle; running; pruning; done [shape=doublecircle]; failed
    idle -> running [label=\"schedule\"]
    running -> pruning [label=\"snapshot written\"]
    pruning -> done [label=\"n ≤ keep\"]
    pruning -> pruning [label=\"delete oldest\"]
    running -> failed [label=\"error\"]
    failed -> idle [label=\"next run\"]
  }",
  labels: (
    idle: [idle], running: [running], pruning: [pruning], done: [done], failed: [failed],
  ),
)
