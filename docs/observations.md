# Observations and where this could go

Written from public material and from building this system. Each item says what I assumed, because some of these will be wrong.

**1. Adaptive control changes what "in window" means.** When a controller switches parameters at a tack or a gap, one window per procedure flags the intended switch or has to be wide enough to hide real drift. Comparing each state with its own window solves that, and needs the controller's state in the record. *Assumed:* the state is available after the weld.

**2. The most useful status may be "could not check".** The monitoring products I read about show limits exceeded. I found none that says what it did not see. In a shop that has to show its records to an inspector, a list of welds with missing evidence, on the day they were made, is worth more than finding the hole during an audit.

**3. Alerts need a budget.** If a rule flags 10 % of welds, people stop reading it. This system flags about 8 % of synthetic welds and shows which cell causes them, because the right answer to 90 flags from one cell is to fix the cell. The patterns on the start page do the same for software versions and procedures. Before any real-time alert I would agree with quality how many per shift they can act on.

**4. The loop is not closed until inspection results come back.** Decisions are recorded here, outcomes are not. One more field, "what did inspection find", would tell which rule earns its flags. It is also the ground truth a vision model needs.

**5. Repeated units make containment valuable.** Prefabricated skids repeat the same joint hundreds of times. When one weld turns out bad, the question is which others share its procedure, cell, software version and week. Patterns answer it for many flagged welds at once. Starting from a single bad weld, the filters for cell, procedure, software version and dates do, but there is no screen of its own for it.

**6. An audit package should be verifiable without the vendor.** The export is signed and carries a digest of the samples, so a customer can prove in five years that it is unchanged. Some customers will also ask where their data is stored, for example for controlled goods.

**7. The cheapest fault is the one before the first flag.** Patterns are found once some ten welds have left their limits. A worn part often moves a signal for days before that. Storing where in its window each signal was, per weld, would show the drift while every weld is still in window. *Assumed:* wear shows as a slow drift at all, and not as a sudden jump.

**What I would build next, in order:** a warning when a signal drifts towards its limit; inspection outcomes; a "find similar welds" view that starts from one bad weld; the wire batch in the record, so that patterns can name it; limits per pass type; a notification that respects an agreed budget.
