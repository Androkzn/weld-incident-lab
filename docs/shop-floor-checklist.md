# Shop-floor validation checklist

What I would check beside a real cell before trusting this dashboard with real welds. Synthetic data can prove the software follows its rules. Only the floor can prove the rules are right.

**Before going**
- [ ] Safety induction, protective equipment and the shop's rules for being near a live cell are arranged with the site.
- [ ] A quality engineer and an operator know what is being tested and how long it takes.
- [ ] The cell's clock source, sample rate and list of measured parameters are written down.

**Does the record match the weld?**
- [ ] Stopwatch against record: start, end and duration of five welds.
- [ ] A reference meter against recorded current and voltage at three set points. Note where each is measured; long cables cost volts.
- [ ] Mark a tack, weld over it, and find it in the state timeline and in the clip at the same moment.
- [ ] Is the wire batch recorded per weld? Change a spool and compare its label with the next record.
- [ ] Film the arc start with a second camera to measure the offset between clip and telemetry.

**Does it fail honestly?**
- [ ] Unplug the network during a weld. The record must read "not verifiable" and show where.
- [ ] Plug it back in. The result is revised and the first one stays visible.
- [ ] Restart the edge computer in the middle of a weld.
- [ ] Weld with a procedure that is not linked.

**Do people agree with it?**
- [ ] A quality engineer sorts twenty welds without the tool, then with it. Compare, and discuss every difference.
- [ ] Ask the operator which flags they would have ignored, and why.
- [ ] Time from opening the queue to a decision, for five welds.
- [ ] Read the screen at arm's length, with gloves on, under shop lighting.

**After**
- [ ] Every disagreement becomes either a change to the rule with a test, or a line in the open assumptions.
