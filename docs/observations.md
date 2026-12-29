# Observations and where this could go

Written from public material and from building this system. Each item says what I assumed, because some of these will be wrong.

**1. Adaptive control changes what "in window" means.** When a controller switches parameters at a tack or a gap, one window per procedure flags the intended switch or has to be wide enough to hide real drift. Comparing each state with its own window solves that, and needs the controller's state in the record. *Assumed:* the state is available after the weld.

**2. The most useful status may be "could not check".** The monitoring products I read about show limits exceeded. I found none that says what it did not see. In a shop that has to show its records to an inspector, a list of welds with missing evidence, on the day they were made, is worth more than finding the hole during an audit.

**3. Alerts need a budget.** If a rule flags 10 % of welds, people stop reading it. This system flags about 8 % of synthetic welds and shows which cell causes them, because the right answer to 90 flags from one cell is to fix the cell. Before any real-time alert I would agree with quality how many per shift they can act on.

**4. The loop is not closed until inspection results come back.** Decisions are recorded here, outcomes are not. One more field, "what did inspection find", would tell which rule earns its flags. It is also the ground truth a vision model needs.

**5. Repeated units make containment valuable.** Prefabricated skids repeat the same joint hundreds of times. When one weld turns out bad, the question is which others share its procedure, cell, software version and week. The data model answers that today; the screen for it is not built.

**6. An audit package should be verifiable without the vendor.** The export is signed and carries a digest of the samples, so a customer can prove in five years that it is unchanged. Some customers will also ask where their data is stored, for example for controlled goods.

**What I would build next, in order:** inspection outcomes; a "find similar welds" view for containment; limits per pass type; a notification that respects an agreed budget.
