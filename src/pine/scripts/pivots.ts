// pivots.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("Pivots High Low", "Pivots HL", overlay = true, max_labels_count = 500)
highLeft = input.int(10, "Pivot high: bars left", minval = 1)
highRight = input.int(10, "Pivot high: bars right", minval = 1)
lowLeft = input.int(10, "Pivot low: bars left", minval = 1)
lowRight = input.int(10, "Pivot low: bars right", minval = 1)
highColor = input.color(#F23645, "High color")
lowColor = input.color(#089981, "Low color")
textColor = input.color(color.white, "Text color")
// A pivot is known only once the bars right of it are in: the label goes back to it.
ph = ta.pivothigh(highLeft, highRight)
if not na(ph)
    label.new(bar_index - highRight, ph, str.tostring(ph, format.mintick), style = label.style_label_down, color = highColor, textcolor = textColor)
pl = ta.pivotlow(lowLeft, lowRight)
if not na(pl)
    label.new(bar_index - lowRight, pl, str.tostring(pl, format.mintick), style = label.style_label_up, color = lowColor, textcolor = textColor)
`
