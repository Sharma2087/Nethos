# Copyright (c) 2026 Rahul Sharma and Nethos contributors
# SPDX-License-Identifier: MIT

"""Vector artwork. Curves, coordinates and line weights are in printer's points."""
from reportlab.lib.colors import HexColor

CORAL, BLUE, JADE = "#ff845d", "#7795ff", "#33d6ae"
NIGHT = "#141615"


def mark(c, x, y, size, dark=False):
    """Draw the three paths from the desktop mark. The origin is its lower left."""
    c.saveState()
    c.translate(x, y)
    c.scale(size / 28, size / 28)
    c.setLineCap(1)
    c.setLineWidth(3.4)
    for a, b, color in [(23,5,CORAL), (5,23,BLUE), (14,14,JADE)]:
        c.setStrokeColor(HexColor(color))
        c.bezier(2,a,12,a,16,b,26,b)
        c.setFillColor(HexColor("#fafaf6" if dark else "#20242e"))
        c.circle(2,a,2.3,fill=1,stroke=0)
        c.circle(26,b,2.3,fill=1,stroke=0)
    c.restoreState()
